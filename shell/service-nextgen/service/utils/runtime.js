"use strict";

// Serves the browser's own files: the portal page and the script that is
// injected into every site. They ship inside the package (the "portal"
// folder). A development build first asks the PC at DEV_URL, so a new
// build of the portal can be tried without reinstalling the app.

const fs = require('fs');
const fetch = require('node-fetch');

const PORT = 8177;
const DEV_URL = '__DEV_URL__';
const DEV_TIMEOUT_MS = 1500;
const DEV_CACHE_MS = 5000;
// After the PC fails to answer, use the packaged files for this long
// before asking it again, so a switched-off PC does not slow every page.
const DEV_RETRY_MS = 60000;

let devDownUntil = 0;

// loader.js says where the portal files of the running build are. Without it
// (a run on a PC) they sit beside the bundled service: service-nextgen/service/dist.
const PORTAL_DIR = (global.__vikno && global.__vikno.portalDir) || [__dirname, '..', '..', '..', 'portal'].join('/');

function readLocal(rel) {
    return new Promise((resolve, reject) => {
        fs.readFile(PORTAL_DIR + '/' + rel, (err, data) => err ? reject(err) : resolve(data));
    });
}

// When the service runs on a PC (tools/pc-host.cjs), the TV reaches it at the PC's address,
// so that address replaces the TV-local one in every page and script handed out.
const TV_LOCAL = 'http://127.0.0.1:' + PORT;
const PC_HOST = (global.__vikno && global.__vikno.pcHost) || '';

function getFile(rel) {
    if (!PC_HOST || !/\.(html|js)$/.test(rel)) return getFileAsIs(rel);
    return getFileAsIs(rel).then(data => Buffer.from(data.toString('utf8').split(TV_LOCAL).join(PC_HOST), 'utf8'));
}

function getFileAsIs(rel) {
    if (rel.indexOf('..') !== -1) return Promise.reject(new Error('Bad path'));
    if (!DEV_URL || Date.now() < devDownUntil) return readLocal(rel);
    return fetch(DEV_URL + '/' + rel, { timeout: DEV_TIMEOUT_MS })
        .then(res => {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.buffer();
        })
        .catch(() => {
            devDownUntil = Date.now() + DEV_RETRY_MS;
            return readLocal(rel);
        });
}


let runtimeText = null;
let runtimeTime = 0;

function getRuntime() {
    const fresh = (DEV_URL || PC_HOST) ? (Date.now() - runtimeTime < DEV_CACHE_MS) : true;
    if (runtimeText !== null && fresh) return Promise.resolve(runtimeText);
    return getFile('tizenportal.js').then(buf => {
        runtimeText = buf.toString('utf8');
        runtimeTime = Date.now();
        return runtimeText;
    });
}

module.exports = {
    PORT,
    getFile,
    getRuntime
};
