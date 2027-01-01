"use strict";

// What the browser remembers between launches: the pages that were opened
// (history) and the pages the person asked to keep while on a site, which the
// home screen then turns into bookmarks.

const fs = require('fs');
const os = require('os');

const TV_DIR = '/home/owner/share';
const FILE = (fs.existsSync(TV_DIR) ? TV_DIR : os.tmpdir()) + '/viknoData.json';
const MAX_HISTORY = 200;
const SAVE_DELAY_MS = 1500;

let data = null;
let saveTimer = null;

function load() {
    if (data) return data;
    try {
        data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch (e) {
        data = {};
    }
    if (!Array.isArray(data.history)) data.history = [];
    if (!Array.isArray(data.pending)) data.pending = [];
    if (!Array.isArray(data.bookmarks)) data.bookmarks = [];
    if (!data.adblock || typeof data.adblock !== 'object') data.adblock = {};
    if (typeof data.adblock.on !== 'boolean') data.adblock.on = true;
    if (typeof data.adblock.total !== 'number') data.adblock.total = 0;
    if (!data.settings || typeof data.settings !== 'object') data.settings = {};
    if (typeof data.settings.engine !== 'string') data.settings.engine = 'google';
    if (typeof data.settings.ua !== 'string') data.settings.ua = 'tv';
    if (typeof data.settings.ninja !== 'boolean') data.settings.ninja = false;
    if (!Array.isArray(data.iptv)) data.iptv = [];
    return data;
}

function save() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        fs.writeFile(FILE, JSON.stringify(data), (err) => {
            if (err) console.log('Vikno: could not save data: ' + err.message);
        });
    }, SAVE_DELAY_MS);
}

// The home screen passes a site its settings in a "tp=" part of the address.
// That part is ours, not the site's, so it is cut off before remembering.
function cleanUrl(url) {
    if (typeof url !== 'string') return null;
    if (!/^https?:\/\//i.test(url)) return null;
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url)) return null;
    // The browser's own pages when the service runs on a PC (tools/pc-host.cjs)
    if (global.__vikno && global.__vikno.pcHost && url.indexOf(global.__vikno.pcHost + '/') === 0) return null;
    let clean = url.replace(/([?&])(tp|crossnav)=[^&#]*&?/g, '$1').replace(/[?&]+(#|$)/, '$1');
    const hashAt = clean.indexOf('#');
    if (hashAt !== -1) {
        const hash = clean.slice(hashAt + 1).split('&').filter(part => !/^(tp|crossnav)=/.test(part)).join('&');
        clean = clean.slice(0, hashAt) + (hash ? '#' + hash : '');
    }
    return clean;
}

function addVisit(rawUrl, title) {
    const url = cleanUrl(rawUrl);
    if (!url) return;
    if (load().settings.ninja) return;   // "no history" mode
    const history = load().history;
    let oldTitle = '';
    for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].url === url) {
            oldTitle = history[i].title || '';
            history.splice(i, 1);
        }
    }
    history.unshift({ url: url, title: title || oldTitle, time: Date.now() });
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    save();
}

function setTitle(rawUrl, title) {
    const url = cleanUrl(rawUrl);
    if (!url || !title) return;
    const history = load().history;
    for (let i = 0; i < history.length; i++) {
        if (history[i].url === url) {
            if (history[i].title !== title) {
                history[i].title = String(title).slice(0, 200);
                save();
            }
            return;
        }
    }
}

function getHistory() {
    return load().history;
}

function removeVisit(url) {
    const d = load();
    d.history = d.history.filter(item => item.url !== url);
    save();
}

function clearHistory() {
    load().history = [];
    save();
}

function addPending(rawUrl, title) {
    const url = cleanUrl(rawUrl);
    if (!url) return;
    const pending = load().pending;
    if (pending.some(item => item.url === url)) return;
    pending.push({ url: url, title: String(title || '').slice(0, 200) });
    save();
}

// Bookmarks: the row at the bottom of the home screen.
function getBookmarks() {
    return load().bookmarks;
}

// Adds the page, or takes it out when it is there already. Says which: true for added.
function toggleBookmark(rawUrl, title) {
    const url = cleanUrl(rawUrl);
    if (!url) return null;
    const d = load();
    const had = d.bookmarks.some(item => item.url === url);
    if (had) d.bookmarks = d.bookmarks.filter(item => item.url !== url);
    else d.bookmarks.unshift({ url: url, title: String(title || '').slice(0, 200) });
    save();
    return !had;
}

function removeBookmark(url) {
    const d = load();
    d.bookmarks = d.bookmarks.filter(item => item.url !== url);
    save();
}

function takePending() {
    const d = load();
    const pending = d.pending;
    if (pending.length) {
        d.pending = [];
        save();
    }
    return pending;
}

function getAdblock() {
    return load().adblock;
}

function setAdblockOn(on) {
    load().adblock.on = !!on;
    save();
}

function countBlocked() {
    load().adblock.total++;
    save();
}

function getSettings() {
    return load().settings;
}

function setSetting(name, value) {
    load().settings[name] = value;
    save();
}

// The phone remote's key. Kept apart from the settings: those are handed to every site.
function getPhoneKey() {
    return load().phoneKey || '';
}

function setPhoneKey(key) {
    load().phoneKey = key;
    save();
}

// The certificate of the phone remote's https side: { key, cert, host, until }
function getPhoneCert() {
    return load().phoneCert || null;
}

function setPhoneCert(cert) {
    load().phoneCert = cert;
    save();
}

function getIptv() {
    return load().iptv;
}

function addIptv(url, name) {
    const d = load();
    let top = 0;
    d.iptv.forEach(item => { top = Math.max(top, +item.id || 0); });
    d.iptv.push({ id: String(top + 1), name: String(name).slice(0, 80), url: url });
    save();
    return d.iptv;
}

function removeIptv(id) {
    const d = load();
    d.iptv = d.iptv.filter(item => item.id !== id);
    save();
    return d.iptv;
}

module.exports = {
    getPhoneKey, getPhoneCert, setPhoneCert, getBookmarks, toggleBookmark, removeBookmark,
    setPhoneKey, getSettings, setSetting, getIptv, addIptv, removeIptv, getAdblock, setAdblockOn, countBlocked, cleanUrl, addVisit, setTitle, getHistory, removeVisit, clearHistory, addPending, takePending };
