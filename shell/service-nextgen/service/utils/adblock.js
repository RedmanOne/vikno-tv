"use strict";

// Ad blocking. The browser itself refuses requests to ad hosts: the service
// hands it the list through the debugger link. A small script that runs
// before each page's own scripts hides the empty boxes the ads leave behind.
// One switch for all sites, on from the start.

const store = require('./store.js');
// The starter list goes to the browser first, then the large one made from public filter lists.
const HOSTS = require('./adblockList.js').concat(require('./adblockListBig.js'));

// The list reaches the browser in portions, so a long list does not hold up the first page.
const PORTION = 200;
const PORTION_PAUSE_MS = 150;

const HIDE_SELECTORS = [
    'ins.adsbygoogle', '.adsbygoogle', '[id^="google_ads_iframe"]', '[id^="div-gpt-ad"]', '[id^="gpt-ad-"]',
    'iframe[src*="doubleclick.net"]', 'iframe[src*="googlesyndication.com"]', 'iframe[id^="aswift_"]',
    '[id^="yandex_rtb"]', '[id^="yandex_ad"]', '[id^="adfox_"]', '[id^="taboola-"]', '.trc_related_container',
    '.OUTBRAIN', '[id^="outbrain_widget"]', '[data-ad-slot]', '[data-ad-client]', '[id^="mgid_"]',
    '[id^="MarketGidComposite"]', '[class^="mgbox"]', '[id^="admixer_"]', 'amp-ad', 'amp-embed[type="taboola"]'
];

const EARLY_SCRIPT = '(function(){try{var s=document.createElement("style");s.id="vikno-adblock";' +
    's.textContent=' + JSON.stringify(HIDE_SELECTORS.join(',') + '{display:none!important}') + ';' +
    '(document.head||document.documentElement).appendChild(s);}catch(e){}})();';

let client = null;
let listSent = false;
let earlyScriptId = null;
let blockedOnPage = 0;
let sending = 0;   // grows with every new pass over the list; an older pass then stops

// Tell the browser to block (or stop blocking) every host of the list, a portion at a time.
function sendList(method) {
    const pass = ++sending;
    const target = client;
    let next = 0;
    (function portion() {
        if (pass !== sending || target !== client) return;
        const end = Math.min(next + PORTION, HOSTS.length);
        for (; next < end; next++) {
            target.send(method, { url: pattern(HOSTS[next]) }, quiet);
        }
        if (next < HOSTS.length) setTimeout(portion, PORTION_PAUSE_MS);
    })();
}

function quiet() { }

function toast(text) {
    if (!client) return;
    client.Runtime.evaluate({
        expression: 'window.TizenPortal&&window.TizenPortal.showToast&&window.TizenPortal.showToast(' + JSON.stringify(text) + ')'
    }, quiet);
}

function pattern(host) {
    return host.indexOf('/') === -1 ? host + '/' : host;
}

function apply() {
    if (!client) return;
    if (store.getAdblock().on) {
        if (!listSent) {
            listSent = true;
            sendList('Network.addBlockedURL');
        }
        if (earlyScriptId === null) {
            earlyScriptId = '';
            client.send('Page.addScriptToEvaluateOnLoad', { scriptSource: EARLY_SCRIPT }, (err, res) => {
                earlyScriptId = (!err && res && res.identifier) ? res.identifier : null;
            });
        }
    } else {
        if (listSent) {
            listSent = false;
            sendList('Network.removeBlockedURL');
        }
        if (earlyScriptId) client.send('Page.removeScriptToEvaluateOnLoad', { identifier: earlyScriptId }, quiet);
        earlyScriptId = null;
    }
}

// Called when the debugger link to the browser page is up.
function attach(newClient) {
    client = newClient;
    listSent = false;
    earlyScriptId = null;
    blockedOnPage = 0;

    client.on('Network.loadingFailed', (msg) => {
        if (msg.blockedReason === 'inspector') {
            blockedOnPage++;
            store.countBlocked();
        }
    });
    client.on('Page.frameNavigated', (msg) => {
        if (msg.frame && !msg.frame.parentId) blockedOnPage = 0;
    });
    client.on('disconnect', () => {
        if (client === newClient) client = null;
    });
    apply();
}

function toggle() {
    const on = !store.getAdblock().on;
    store.setAdblockOn(on);
    apply();
    toast(on ? 'Блокування реклами увімкнено' : 'Блокування реклами вимкнено');
}

function getState() {
    const state = store.getAdblock();
    return { on: state.on, total: state.total, page: blockedOnPage, hosts: HOSTS.length };
}

// Runs at the start of every page, with the browser's script for sites: hides the boxes ads leave behind.
// (The TV's browser accepts Page.addScriptToEvaluateOnLoad but does not run it.)
function forPage() {
    return store.getAdblock().on ? 'if(!document.getElementById("vikno-adblock")){' + EARLY_SCRIPT + '}' : '';
}

module.exports = { attach, toggle, getState, forPage };
