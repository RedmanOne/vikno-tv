"use strict";

// Choices that hold on every site: search engine, how sites see the TV
// (as a TV, a computer or a phone), and whether history is kept.
// Sites cannot share browser storage with each other, so these live here and
// are handed to each page together with the injected script.

const fetch = require('node-fetch');
const store = require('./store.js');

const USER_AGENTS = {
    tv: '',   // the TV's own
    desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    mobile: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
};

const SUGGEST_URL = 'https://suggestqueries.google.com/complete/search?client=firefox&q=';
const SUGGEST_TIMEOUT_MS = 3000;
const MAX_SUGGESTIONS = 6;

let client = null;

function quiet() { }

function applyUserAgent() {
    if (!client) return;
    const agent = USER_AGENTS[store.getSettings().ua] || '';
    client.send('Network.setUserAgentOverride', { userAgent: agent }, quiet);
}

function attach(newClient) {
    client = newClient;
    client.on('disconnect', () => {
        if (client === newClient) client = null;
    });
    if (store.getSettings().ua !== 'tv') applyUserAgent();
}

// Script text that gives a page the current choices.
function forPage() {
    // Where the service is: on the TV itself, or on a computer while the browser is run from one
    const host = (global.__vikno && global.__vikno.pcHost) || 'http://127.0.0.1:8177';
    return 'window.__viknoHost=' + JSON.stringify(host) + ';window.__viknoSettings=' + JSON.stringify(store.getSettings()) + ';';
}

function set(name, value) {
    if (name === 'engine' && typeof value === 'string') store.setSetting('engine', value.slice(0, 20));
    else if (name === 'ua' && USER_AGENTS.hasOwnProperty(value)) store.setSetting('ua', value);
    else if (name === 'ninja') store.setSetting('ninja', !!value);
    else return;

    if (!client) return;
    client.Runtime.evaluate({ expression: forPage() }, quiet);
    if (name === 'ua') {
        applyUserAgent();
        client.send('Page.reload', {}, quiet);
    }
}

function suggest(query) {
    if (!client || typeof query !== 'string' || !query.trim()) return;
    fetch(SUGGEST_URL + encodeURIComponent(query), { timeout: SUGGEST_TIMEOUT_MS })
        .then(res => res.json())
        .then(data => {
            const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1].slice(0, MAX_SUGGESTIONS) : [];
            if (client) {
                client.Runtime.evaluate({
                    expression: 'window.__viknoSuggest&&window.__viknoSuggest(' + JSON.stringify(query) + ',' + JSON.stringify(list) + ')'
                }, quiet);
            }
        })
        .catch(quiet);
}

module.exports = { attach, forPage, set, suggest, USER_AGENTS };
