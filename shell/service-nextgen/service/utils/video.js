"use strict";

// Finds playable video on the page that is open, the way the BrowseHere TV
// browser does: by watching what the page asks the network for, not by looking
// inside the page. Every find is checked (is it really video, how long, what
// size) before the page is told about it. The service also relays the video to
// the player with the same headers the site used, so servers that check where
// a request came from still answer.

const fetch = require('node-fetch');
const urlLib = require('url');

// Pages where looking for video is off: their own players are the way to watch.
const SKIP_PAGES = ['google.com', 'primevideo.com', 'amazon.com/Amazon-Video', 'disneyplus.com', 'dzen.ru',
    'messenger.com', 'instagram.com', 'tiktok.com', 'facebook.com', 'snapchat.com', 'twitter.com', 'x.com/',
    'vk.com', 'whatsapp.com', 'bilibili.com', 'bilibili.tv', 'youtube.com', 'netflix.com'];

const URL_PATTERN = /\.(mp4|mp4v|m4v|mkv|m3u8|mpd)(?:[?&#%;\/]|$)/g;
const HLS_MIMES = ['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'audio/mpegurl', 'audio/x-mpegurl'];
const FILE_MIMES = ['video/mp4', 'video/webm', 'video/x-matroska'];

const MIN_FILE_BYTES = 1024 * 1024;   // smaller files are previews and ads
const MIN_SECONDS = 10;               // shorter playlists are ads and intros
const PROBE_TIMEOUT_MS = 6000;
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const MAX_PARALLEL_PROBES = 2;
const MAX_REMEMBERED_REQUESTS = 400;
const DROPPED_HEADERS = ['range', 'cookie', 'accept-encoding', 'host', 'content-length', 'connection'];

let client = null;
let page = { url: '', title: '', skip: false };
let seen = {};
let acceptUsed = false;
let items = [];
let nextId = 1;
const byId = {};
let requests = {};
let requestOrder = [];
let queue = [];
let running = 0;

function typeFromUrl(url) {
    const lower = url.toLowerCase();
    let match, last = null;
    URL_PATTERN.lastIndex = 0;
    while ((match = URL_PATTERN.exec(lower))) last = match[1];
    if (!last) return null;
    if (last === 'm3u8') return 'hls';
    if (last === 'mpd') return 'dash';
    return 'file';
}

function header(headers, name) {
    if (!headers) return '';
    for (const key in headers) {
        if (key.toLowerCase() === name) return String(headers[key]);
    }
    return '';
}

function playbackHeaders(headers) {
    const out = {};
    for (const key in headers || {}) {
        if (DROPPED_HEADERS.indexOf(key.toLowerCase()) === -1 && key.charAt(0) !== ':') out[key] = headers[key];
    }
    return out;
}

// ---- Subtitles the page loads or offers ----

const SUBTITLE_URL = /\.(vtt|srt)(?:[?&#%;\/]|$)/i;
const MAX_SUBTITLES = 12;
const MAX_SUBTITLE_PAGES = 20;
const LANGUAGES = { uk: 'Українська', ukr: 'Українська', ua: 'Українська', en: 'English', eng: 'English',
    pl: 'Polski', pol: 'Polski', de: 'Deutsch', ger: 'Deutsch', deu: 'Deutsch', fr: 'Français', fre: 'Français', fra: 'Français',
    es: 'Español', spa: 'Español', it: 'Italiano', ita: 'Italiano', ru: 'Русский', rus: 'Русский' };
let subtitlesByPage = {};
let subtitlePages = [];

function languageName(code) {
    return LANGUAGES[String(code || '').toLowerCase().split('-')[0]] || '';
}

// A language written in the file's address, as in "film.uk.vtt" or "/subs/eng/film.srt"
function languageFromUrl(url) {
    const path = String(url).split(/[?#]/)[0].toLowerCase();
    const found = /(?:^|[._\-\/])([a-z]{2,3})(?:[._\-\/][^\/]*)?\.(?:vtt|srt)$/.exec(path);
    return found ? languageName(found[1]) : '';
}

function addSubtitle(url, headers, label, language) {
    if (!page.url || page.skip || !/^https?:\/\//i.test(url)) return;
    let list = subtitlesByPage[page.url];
    if (!list) {
        list = subtitlesByPage[page.url] = [];
        subtitlePages.push(page.url);
        if (subtitlePages.length > MAX_SUBTITLE_PAGES) delete subtitlesByPage[subtitlePages.shift()];
    }
    const known = list.filter(item => item.url === url)[0];
    const name = String(label || '').slice(0, 40) || languageName(language) || languageFromUrl(url);
    if (known) {
        if (name && !known.name) known.name = name;
        return;
    }
    if (list.length >= MAX_SUBTITLES) return;
    list.push({ url: url, headers: playbackHeaders(headers), name: name });
}

function subtitlesFor(item) {
    return (subtitlesByPage[item.pageUrl] || []).map((one, index) => ({
        label: one.name || 'Субтитри ' + (index + 1),
        src: '/relay?id=' + item.id + '&sub=' + index
    }));
}

// The player's browser reads WebVTT only; SubRip differs by the first line and the comma in times.
function toVtt(text) {
    text = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (/^WEBVTT/.test(text)) return text;
    return 'WEBVTT\n\n' + text.replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
}

function reset(url) {
    page = { url: url || '', title: '', skip: SKIP_PAGES.some(part => (url || '').indexOf(part) !== -1) };
    seen = {};
    acceptUsed = false;
    items = [];
    requests = {};
    requestOrder = [];
    queue = [];
}

function rememberRequest(id, url, headers) {
    requests[id] = { url: url, headers: headers };
    requestOrder.push(id);
    if (requestOrder.length > MAX_REMEMBERED_REQUESTS) delete requests[requestOrder.shift()];
}

function consider(url, type, headers, bytes) {
    if (page.skip || !type || !/^https?:\/\//i.test(url) || seen[url]) return;
    if (/^https?:\/\/127\.0\.0\.1[:\/]/.test(url)) return;
    seen[url] = true;
    queue.push({ url: url, type: type, headers: playbackHeaders(headers), bytes: bytes || 0, pageUrl: page.url });
    pump();
}

function pump() {
    while (running < MAX_PARALLEL_PROBES && queue.length) {
        const candidate = queue.shift();
        running++;
        probe(candidate)
            .then(info => { if (info) publish(candidate, info); })
            .catch(() => { })
            .then(() => { running--; pump(); });
    }
}

function getText(url, headers) {
    return fetch(url, { headers: headers, timeout: PROBE_TIMEOUT_MS, size: MAX_PLAYLIST_BYTES }).then(res => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
    });
}

// What a playlist says about itself. Exported for tests.
const MAX_HEIGHT = 1080;   // this TV shows nothing above it

// One quality out of a playlist that offers several: the best one up to 1080p (as BrowseHere picks),
// else the smallest. Returns { width, height, uri, line } or null when there is no picture at all.
function chooseVariant(lines) {
    let best = null;
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].indexOf('#EXT-X-STREAM-INF') !== 0) continue;
        const size = /RESOLUTION=(\d+)x(\d+)/i.exec(lines[i]);
        const codecs = /CODECS="([^"]*)"/i.exec(lines[i]);
        if (!size && codecs && !/avc|hvc|hev|vp0?9|av01/i.test(codecs[1])) continue; // sound only
        const rate = /[:,]BANDWIDTH=(\d+)/i.exec(lines[i]);
        let uri = '';
        for (let j = i + 1; j < lines.length; j++) {
            if (lines[j] && lines[j].charAt(0) !== '#') { uri = lines[j].trim(); break; }
        }
        const variant = { width: size ? +size[1] : 0, height: size ? +size[2] : 0, rate: rate ? +rate[1] : 0, uri: uri, line: i };
        if (!best) { best = variant; continue; }
        const fits = variant.height <= MAX_HEIGHT, bestFits = best.height <= MAX_HEIGHT;
        const bigger = variant.height > best.height || (variant.height === best.height && variant.rate > best.rate);
        if (fits && bestFits ? bigger : (fits && !bestFits) || (!fits && !bestFits && !bigger)) best = variant;
    }
    return best;
}

// The same playlist with one quality left in it. The TV's own switching between qualities makes
// the sound swell and fade, so the player is given nothing to switch between. Sound and subtitle
// tracks of the playlist stay; every address becomes a full one, since the text is served from here.
function pinMaster(text, baseUrl) {
    const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
    const best = chooseVariant(lines);
    if (!best || !best.uri) return null;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.indexOf('#EXT-X-I-FRAME-STREAM-INF') === 0) continue;
        if (line.indexOf('#EXT-X-STREAM-INF') === 0) {
            // Skip the entry together with its address, unless it is the chosen one
            let j = i + 1;
            while (j < lines.length && (!lines[j] || lines[j].charAt(0) === '#')) j++;
            if (i === best.line) out.push(line, urlLib.resolve(baseUrl, best.uri));
            i = j;
            continue;
        }
        out.push(line.charAt(0) === '#' ? line.replace(/URI="([^"]+)"/g, (all, uri) => 'URI="' + urlLib.resolve(baseUrl, uri) + '"') : line);
    }
    return out.join('\n');
}

function readHls(text) {
    if (text.replace(/^\uFEFF/, '').trim().indexOf('#EXTM3U') !== 0) return null;
    const lines = text.split(/\r?\n/);
    if (text.indexOf('#EXT-X-STREAM-INF') !== -1) {
        const best = chooseVariant(lines);
        return best ? { master: true, width: best.width, height: best.height, variant: best.uri } : null;
    }
    let seconds = 0, segments = 0, soundOnly = true;
    for (let i = 0; i < lines.length; i++) {
        const inf = /^#EXTINF:([\d.]+)/.exec(lines[i]);
        if (inf) { seconds += parseFloat(inf[1]); segments++; }
        else if (lines[i] && lines[i].charAt(0) !== '#' && !/\.(aac|mp3|m4a)(\?|$)/i.test(lines[i])) soundOnly = false;
    }
    if (!segments || soundOnly) return null;
    return { master: false, seconds: seconds, live: text.indexOf('#EXT-X-ENDLIST') === -1 };
}

function readDash(text) {
    if (text.indexOf('<MPD') === -1) return null;
    if (!/(mimeType|contentType)="video/i.test(text)) return null;
    let height = 0, width = 0;
    const re = /width="(\d+)"[^>]*height="(\d+)"|height="(\d+)"[^>]*width="(\d+)"/g;
    let m;
    while ((m = re.exec(text))) {
        const w = +(m[1] || m[4]), h = +(m[2] || m[3]);
        if (h > height) { height = h; width = w; }
    }
    const d = /mediaPresentationDuration="PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?"/.exec(text);
    const seconds = d ? (+(d[1] || 0)) * 3600 + (+(d[2] || 0)) * 60 + parseFloat(d[3] || 0) : 0;
    return { width: width, height: height, seconds: seconds, live: /type="dynamic"/.test(text) };
}

function probe(candidate) {
    if (candidate.type === 'hls') {
        return getText(candidate.url, candidate.headers).then(text => {
            const info = readHls(text);
            if (!info) return null;
            if (!info.master) {
                if (!info.live && info.seconds < MIN_SECONDS) return null;
                return { width: 0, height: 0, seconds: info.seconds, live: info.live };
            }
            const result = { width: info.width, height: info.height, seconds: 0, live: false, master: true };
            if (!info.variant) return result;
            return getText(urlLib.resolve(candidate.url, info.variant), candidate.headers).then(inner => {
                const media = readHls(inner);
                if (media && !media.master) {
                    if (!media.live && media.seconds < MIN_SECONDS) return null;
                    result.seconds = media.seconds;
                    result.live = media.live;
                }
                return result;
            }).catch(() => result);
        });
    }
    if (candidate.type === 'dash') {
        return getText(candidate.url, candidate.headers).then(readDash);
    }
    // A plain file: the size the server reported decides.
    if (candidate.bytes && candidate.bytes < MIN_FILE_BYTES) return Promise.resolve(null);
    if (candidate.bytes) return Promise.resolve({ width: 0, height: 0, seconds: 0, live: false });
    const headers = Object.assign({}, candidate.headers, { Range: 'bytes=0-1' });
    return fetch(candidate.url, { headers: headers, timeout: PROBE_TIMEOUT_MS }).then(res => {
        const mime = (res.headers.get('content-type') || '').toLowerCase();
        const range = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
        const total = range ? +range[1] : +(res.headers.get('content-length') || 0);
        if (res.body && res.body.destroy) res.body.destroy();
        if (!res.ok || mime.indexOf('text/') === 0) return null;
        if (total && total < MIN_FILE_BYTES) return null;
        return { width: 0, height: 0, seconds: 0, live: false };
    });
}

function label(item) {
    const kind = item.live ? 'Наживо' : (item.type === 'hls' ? 'M3U8' : item.type === 'dash' ? 'MPD' : 'MP4');
    return item.height ? item.height + 'p · ' + kind : kind;
}

function publish(candidate, info) {
    if (candidate.pageUrl !== page.url) return;
    const id = String(nextId++);
    const item = {
        id: id, url: candidate.url, type: candidate.type, headers: candidate.headers,
        pageUrl: page.url, title: page.title,
        width: info.width, height: info.height, seconds: Math.round(info.seconds || 0), live: !!info.live,
        bytes: candidate.bytes || 0, master: !!info.master
    };
    byId[id] = item;
    items.push(item);
    // Largest picture first, then longest
    items.sort((a, b) => (b.height - a.height) || (b.seconds - a.seconds));
    push();
}

// Where a video comes from, for the list: the server's name and the file's name
function sourceOf(url) {
    const parts = /^https?:\/\/([^\/:?#]+)[^?#]*?([^\/?#]*)(?:[?#]|$)/.exec(url || '');
    if (!parts) return '';
    let file = parts[2];
    try {
        file = decodeURIComponent(file);
    } catch (e) { }
    return parts[1].replace(/^www\./, '') + (file ? ' · ' + file.slice(0, 40) : '');
}

function publicList() {
    return items.map(item => ({
        id: item.id, label: label(item), seconds: item.seconds, live: item.live, title: item.title || page.title,
        source: sourceOf(item.url), megabytes: item.bytes ? Math.round(item.bytes / (1024 * 1024)) : 0
    }));
}

function push() {
    if (!client) return;
    client.Runtime.evaluate({
        expression: 'window.__viknoVideos&&window.__viknoVideos(' + JSON.stringify(publicList()) + ')'
    }, () => { });
}

const TRACKS_ON_PAGE = 'JSON.stringify([].slice.call(document.querySelectorAll("video track")).filter(function(t){' +
    'return t.src&&(!t.kind||t.kind==="subtitles"||t.kind==="captions")}).slice(0,12).map(function(t){return[t.src,t.label||"",t.srclang||""]}))';

function attach(newClient) {
    client = newClient;
    reset('');

    client.on('Page.frameNavigated', (msg) => {
        if (msg.frame && !msg.frame.parentId) reset(msg.frame.url);
    });
    client.on('Network.requestWillBeSent', (msg) => {
        if (page.skip || !msg.request) return;
        const url = msg.request.url;
        rememberRequest(msg.requestId, url, msg.request.headers);
        if (SUBTITLE_URL.test(url)) addSubtitle(url, msg.request.headers);
        let type = typeFromUrl(url);
        if (!type && !acceptUsed) {
            const accept = header(msg.request.headers, 'accept');
            if (/mpegurl/i.test(accept)) type = 'hls';
            else if (/video\/mp4|application\/mp4/i.test(accept)) type = 'file';
            if (type) acceptUsed = true;
        }
        // Playlists are checked at once; files wait for the server's answer, which tells the size.
        if (type === 'hls' || type === 'dash') consider(url, type, msg.request.headers, 0);
    });
    client.on('Network.responseReceived', (msg) => {
        if (page.skip || !msg.response) return;
        const res = msg.response;
        const mime = String(res.mimeType || '').toLowerCase();
        let type = null;
        if (HLS_MIMES.indexOf(mime) !== -1) type = 'hls';
        else if (mime === 'application/dash+xml') type = 'dash';
        else if (FILE_MIMES.indexOf(mime) !== -1) type = 'file';
        else if (typeFromUrl(res.url) === 'file' && mime.indexOf('text/') !== 0 && mime.indexOf('image/') !== 0) type = 'file';
        if (!type) return;
        const range = /\/(\d+)\s*$/.exec(header(res.headers, 'content-range'));
        const bytes = range ? +range[1] : +(header(res.headers, 'content-length') || 0);
        const sent = requests[msg.requestId];
        consider(res.url, type, sent ? sent.headers : res.requestHeaders, type === 'file' ? bytes : 0);
    });
    client.on('Page.loadEventFired', () => {
        client.Runtime.evaluate({ expression: 'document.title', returnByValue: true }, (err, res) => {
            if (!err && res && res.result && typeof res.result.value === 'string') {
                page.title = res.result.value;
                items.forEach(item => { if (!item.title) item.title = page.title; });
            }
            if (items.length) push();
        });
        // Subtitles the page's own player offers but has not loaded yet
        client.Runtime.evaluate({ expression: TRACKS_ON_PAGE, returnByValue: true }, (err, res) => {
            if (err || !res || !res.result || typeof res.result.value !== 'string') return;
            try {
                JSON.parse(res.result.value).forEach(track => addSubtitle(track[0], {}, track[1], track[2]));
            } catch (e) { }
        });
    });
    client.on('disconnect', () => {
        if (client === newClient) client = null;
    });
}

// A video that did not come from a page (an IPTV channel): gives it an id the player and the relay understand.
function register(url, title, extra) {
    const id = String(nextId++);
    byId[id] = Object.assign({
        id: id, url: url, type: typeFromUrl(url) || 'hls', headers: {}, pageUrl: '', title: title || '',
        width: 0, height: 0, seconds: 0, live: true
    }, extra || {});
    return id;
}

// The other videos found on the same page, for choosing quality in the player.
function siblings(id) {
    const item = byId[id];
    if (!item || !item.pageUrl) return [];
    const out = [];
    for (const key in byId) {
        if (byId[key].pageUrl === item.pageUrl) out.push({ id: key, label: label(byId[key]), seconds: byId[key].seconds, source: sourceOf(byId[key].url) });
    }
    return out;
}

// ---- Relay to the player ----

function info(id) {
    const item = byId[id];
    if (!item) return null;
    return {
        id: item.id, type: item.type, label: label(item), title: item.title || '', pageUrl: item.pageUrl,
        seconds: item.seconds, live: item.live, direct: item.url, relayed: '/relay?id=' + item.id,
        pinned: item.master ? '/relay?id=' + item.id + '&pin=1' : '',
        others: siblings(id), subtitles: subtitlesFor(item), list: item.list || '', channel: item.channel, channels: item.channels || 0
    };
}

function rewritePlaylist(text, baseUrl, id) {
    const through = (uri) => '/relay?id=' + id + '&u=' + encodeURIComponent(urlLib.resolve(baseUrl, uri));
    return text.split(/\r?\n/).map(line => {
        if (!line) return line;
        if (line.charAt(0) === '#') return line.replace(/URI="([^"]+)"/g, (all, uri) => 'URI="' + through(uri) + '"');
        return through(line.trim());
    }).join('\n');
}

// Answers /relay?id=..&pin=1: the video's playlist with one quality in it (see pinMaster).
function relayPinned(item, res) {
    fetch(item.url, { headers: Object.assign({}, item.headers), timeout: 15000 }).then(upstream => {
        return upstream.text().then(text => {
            const pinned = pinMaster(text, upstream.url || item.url);
            if (!pinned) return res.status(404).send('Not found');
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.send(pinned);
        });
    }).catch(err => {
        if (!res.headersSent) res.status(502).send('Relay failed: ' + err.message);
    });
}

// Answers /relay?id=..&sub=N: a subtitle file of the video's page, as WebVTT.
function relaySubtitle(item, index, res) {
    const one = (subtitlesByPage[item.pageUrl] || [])[+index];
    if (!one) return res.status(404).send('Not found');
    const headers = Object.assign({}, one.headers);
    if (!header(headers, 'referer') && item.pageUrl) headers.Referer = item.pageUrl;
    fetch(one.url, { headers: headers, timeout: 15000 }).then(upstream => upstream.text()).then(text => {
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(toVtt(text));
    }).catch(err => {
        if (!res.headersSent) res.status(502).send('Relay failed: ' + err.message);
    });
}

// Answers /relay?id=..[&u=..]: fetches for the player with the site's headers.
function relay(req, res) {
    const query = urlLib.parse(req.url, true).query;
    const item = byId[query.id];
    if (item && query.sub !== undefined) return relaySubtitle(item, query.sub, res);
    if (item && query.pin) return relayPinned(item, res);
    const target = query.u || (item && item.url);
    if (!item || !/^https?:\/\//i.test(target || '')) return res.status(404).send('Not found');

    const headers = Object.assign({}, item.headers);
    if (req.headers.range) headers.Range = req.headers.range;
    fetch(target, { headers: headers, timeout: 15000 }).then(upstream => {
        const mime = (upstream.headers.get('content-type') || '').toLowerCase();
        const isPlaylist = HLS_MIMES.indexOf(mime.split(';')[0]) !== -1 || /\.m3u8(\?|$)/i.test(target);
        res.status(upstream.status);
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (isPlaylist) {
            return upstream.text().then(text => {
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                res.send(rewritePlaylist(text, upstream.url || target, item.id));
            });
        }
        ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(name => {
            const value = upstream.headers.get(name);
            if (value) res.setHeader(name, value);
        });
        upstream.body.pipe(res);
        res.on('close', () => { if (upstream.body.destroy) upstream.body.destroy(); });
    }).catch(err => {
        if (!res.headersSent) res.status(502).send('Relay failed: ' + err.message);
    });
}

module.exports = { register, attach, info, relay, typeFromUrl, readHls, readDash, rewritePlaylist, publicList, toVtt, languageFromUrl, pinMaster };
