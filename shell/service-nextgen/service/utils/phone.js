"use strict";

// Text input from a phone. The TV shows a QR code; the phone opens the page
// behind it and sends text, which lands in the page the TV is showing.
// The phone talks to its own small server: the rest of the service stays
// closed to the home network. The address in the QR code carries a key, so only
// someone who saw the TV screen can send. The key is made once and kept: a phone
// that scanned the code once can keep the page (on its home screen) and connect again.

const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const crypto = require('crypto');
const qrcode = require('qrcode-generator');
// The TV's old Node.js needs the old WebSocket library (as in index.js)
const WebSocket = process.version === 'v4.4.3' ? require('ws-old') : require('ws-new');

// One port serves the remote both plainly and over https (a phone's browser gives a page the
// microphone only over https): a single port is all a firewall has to let through
const PORT = 8178;
// A connection that starts with this byte is a TLS handshake
const TLS_FIRST_BYTE = 0x16;
const MAX_TEXT_BYTES = 4000;
const ANSWER_WAIT_MS = 5000;
const HOME_PAGE = ((global.__vikno && global.__vikno.pcHost) || 'http://127.0.0.1:8177') + '/portal/index.html';
// Remote buttons of the phone page and the key codes the TV's own remote sends
const KEY_CODES = {
    left: 37, up: 38, right: 39, down: 40, ok: 13, back: 10009, bar: 403, cursor: 404,
    playpause: 10252, rew: 412, ff: 417, chup: 427, chdown: 428
};
// Sends a key event to the page, as the TV's own remote does. phase: 'down', 'up', or 'press' (down now, up a moment later).
// OK on something that nothing handled clicks it, as the real key would.
const PRESS_KEY = '(function(c,p){var el=document.activeElement||document.body;' +
    'function ev(t){var e=new KeyboardEvent(t,{bubbles:true,cancelable:true});' +
    'Object.defineProperty(e,"keyCode",{get:function(){return c}});' +
    'Object.defineProperty(e,"which",{get:function(){return c}});el.dispatchEvent(e);return e}' +
    'if(p==="up"){ev("keyup");return}' +
    'var d=ev("keydown");if(c===13&&!d.defaultPrevented&&el!==document.body&&el.click)el.click();' +
    'if(p==="press")setTimeout(function(){ev("keyup")},60)})';
const store = require('./store.js');
const certificate = require('./cert.js');
const log = require('./log.js');

let key = store.getPhoneKey();
if (!key) {
    key = crypto.randomBytes(8).toString('hex');
    store.setPhoneKey(key);
}

let client = null;
let readPage = null;   // gives the phone page's file
let readIcon = null;   // gives the app icon
let server = null;

function quiet() { }

// The TV's address in the home network
function address() {
    const all = os.networkInterfaces();
    const names = Object.keys(all);
    for (let i = 0; i < names.length; i++) {
        for (let j = 0; j < all[names[i]].length; j++) {
            const entry = all[names[i]][j];
            if (entry.family === 'IPv4' && !entry.internal) return entry.address;
        }
    }
    return null;
}

// What the TV needs to draw the code: the address and the code's rows ("1" is a dark square)
function info() {
    const host = address();
    if (!host) return { error: 'Телевізор не підключено до мережі' };
    const url = 'http://' + host + ':' + PORT + '/?k=' + key;
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const size = qr.getModuleCount();
    const rows = [];
    for (let row = 0; row < size; row++) {
        let line = '';
        for (let col = 0; col < size; col++) line += qr.isDark(row, col) ? '1' : '0';
        rows.push(line);
    }
    return { url: url, rows: rows };
}

// The page asked for the code: hand it over
function show() {
    if (!client) return;
    client.Runtime.evaluate({ expression: 'window.__viknoPhone&&window.__viknoPhone(' + JSON.stringify(info()) + ')' }, quiet);
}

// Where plain text goes when the page on screen has no text handler of its own
function pageFor(text) {
    if (/^https?:\/\//i.test(text)) return text;
    if (/^[^\s]+\.[^\s]{2,}$/.test(text)) return 'http://' + text;
    return 'https://www.google.com/search?q=' + encodeURIComponent(text);
}

// Give the text to the page on screen.
// mode 'type' mirrors it into the field that has focus; 'send' is final: Enter in the field, or open it.
// Answers 'field', 'search', or 'none' (mode 'type' and no field has focus).
function deliver(text, mode, done) {
    if (!client) return done(null);
    let answered = false;
    const finish = (where) => {
        if (answered) return;
        answered = true;
        done(where);
    };
    setTimeout(() => finish(null), ANSWER_WAIT_MS);
    client.Runtime.evaluate({
        expression: 'window.__viknoPhoneText?window.__viknoPhoneText(' + JSON.stringify(text) + ',' + JSON.stringify(mode) + '):""',
        returnByValue: true
    }, (err, res) => {
        const where = (!err && res && res.result) ? res.result.value : '';
        if (where === 'field' || where === 'search' || mode !== 'send') return finish(where || 'none');
        client.Page.navigate({ url: pageFor(text) }, quiet);
        finish('search');
    });
}

function run(expression) {
    if (client) client.Runtime.evaluate({ expression: expression }, quiet);
}

function number(value) {
    return typeof value === 'number' && isFinite(value) ? Math.round(value * 10) / 10 : 0;
}

// One message from the phone remote
function onRemote(socket, raw) {
    let msg;
    try {
        msg = JSON.parse(String(raw));
    } catch (e) {
        return;
    }
    if (!msg || !client) return;
    if (msg.t === 'move') run('window.__viknoRemote&&__viknoRemote("move",' + number(msg.dx) + ',' + number(msg.dy) + ')');
    else if (msg.t === 'tap') run('window.__viknoRemote&&__viknoRemote("tap")');
    else if (msg.t === 'scroll') run('window.__viknoRemote?__viknoRemote("scroll",0,' + number(msg.dy) + '):window.scrollBy(0,' + number(msg.dy) * 4 + ')');
    else if (msg.t === 'key') {
        if (msg.up && (msg.name === 'home' || msg.name === 'zoomin' || msg.name === 'zoomout')) return;
        if (msg.name === 'home') client.Page.navigate({ url: HOME_PAGE }, quiet);
        else if (msg.name === 'zoomin' || msg.name === 'zoomout') run('window.__viknoZoom&&__viknoZoom(' + (msg.name === 'zoomin' ? 1 : -1) + ')');
        else if (KEY_CODES[msg.name]) run(PRESS_KEY + '(' + KEY_CODES[msg.name] + ',"' + (msg.up ? 'up' : (msg.down ? 'down' : 'press')) + '")');
    } else if (msg.t === 'text' && typeof msg.text === 'string' && msg.text.length <= MAX_TEXT_BYTES) {
        deliver(msg.text, msg.enter ? 'send' : 'type', (where) => {
            try {
                socket.send(JSON.stringify({ t: 'text', where: where || 'none', enter: !!msg.enter }));
            } catch (e) { }
        });
    }
}

function answer(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
}

function onRequest(req, res) {
    const parts = req.url.split('?');
    const hasKey = ('&' + (parts[1] || '') + '&').indexOf('&k=' + key + '&') !== -1;

    // What a phone needs to keep the remote on its home screen as an app
    if (req.method === 'GET' && parts[0] === '/manifest.json' && hasKey) {
        return answer(res, 200, {
            name: 'Vikno — пульт', short_name: 'Vikno', start_url: '/?k=' + key, display: 'standalone',
            background_color: '#10141e', theme_color: '#10141e',
            icons: [{ src: '/icon.png', sizes: '512x512', type: 'image/png' }]
        });
    }
    // The service's log, for finding out why the browser closed
    if (req.method === 'GET' && parts[0] === '/log' && hasKey) {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(log.read());
    }
    if (req.method === 'GET' && parts[0] === '/icon.png') {
        return readIcon().then((data) => {
            res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
            res.end(data);
        }).catch(() => {
            res.writeHead(404);
            res.end();
        });
    }
    // The plain page asks this to learn whether the phone already lets the https side through
    if (req.method === 'GET' && parts[0] === '/ping') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        return res.end();
    }
    if (req.method === 'GET' && parts[0] === '/') {
        return readPage().then((data) => {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(data);
        }).catch(() => {
            res.writeHead(404);
            res.end();
        });
    }
    if (req.method === 'POST' && parts[0] === '/send') {
        if (!hasKey) return answer(res, 403, { ok: false, error: 'key' });
        const chunks = [];
        let size = 0;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size <= MAX_TEXT_BYTES) chunks.push(chunk);
        });
        req.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8').trim();
            if (!text || size > MAX_TEXT_BYTES) return answer(res, 400, { ok: false, error: 'text' });
            deliver(text, 'send', (where) => {
                if (where) answer(res, 200, { ok: true, where: where });
                else answer(res, 503, { ok: false, error: 'tv' });
            });
        });
        return;
    }
    res.writeHead(404);
    res.end();
}

// Called once at service start. getPage() and getIcon() resolve with the phone page's file and the app icon.
function start(getPage, getIcon) {
    if (server) return;
    readPage = getPage;
    readIcon = getIcon;
    server = http.createServer(onRequest);
    server.on('error', quiet);
    addSockets(server);
    let secure = null;
    try {
        secure = https.createServer(ownCertificate(), onRequest);
        secure.on('error', quiet);
        addSockets(secure);
    } catch (err) {
        console.log('Vikno: voice from the phone is off: ' + err.message);
    }
    // Neither server listens itself: the first byte of each connection tells which one it is for
    const front = net.createServer((socket) => {
        socket.on('error', quiet);
        socket.once('data', (first) => {
            socket.pause();
            const target = (first[0] === TLS_FIRST_BYTE && secure) ? secure : server;
            socket.unshift(first);
            target.emit('connection', socket);
            process.nextTick(() => socket.resume());
        });
    });
    front.on('error', (err) => console.log('Vikno: phone input is off: ' + err.message));
    front.listen(PORT, '0.0.0.0');
}

// The kept certificate, or a new one when there is none, it ends soon, or the address changed
function ownCertificate() {
    const host = address() || '127.0.0.1';
    let cert = store.getPhoneCert();
    if (!cert || cert.host !== host || cert.until - Date.now() < 30 * certificate.DAY_MS) {
        cert = certificate.make(host);
        store.setPhoneCert(cert);
    }
    return { key: cert.key, cert: cert.cert };
}

function addSockets(anyServer) {
    // The remote (touchpad, buttons, live typing) talks over a WebSocket; the key is checked as it connects.
    const sockets = new WebSocket.Server({
        server: anyServer,
        verifyClient: (info) => {
            const parts = info.req.url.split('?');
            return parts[0] === '/ws' && ('&' + (parts[1] || '') + '&').indexOf('&k=' + key + '&') !== -1;
        }
    });
    sockets.on('connection', (socket) => {
        socket.on('message', (raw) => onRemote(socket, raw));
        socket.on('error', quiet);
        try {
            socket.send(JSON.stringify({ t: 'hello' }));
        } catch (e) { }
    });
    sockets.on('error', quiet);
}

// Called when the debugger link to the browser page is up.
function attach(newClient) {
    client = newClient;
    client.on('disconnect', () => {
        if (client === newClient) client = null;
    });
}

module.exports = { start, attach, show, info, deliver };
