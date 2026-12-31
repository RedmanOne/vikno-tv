"use strict";

// Updates from GitHub. The "release" branch of the repository holds a
// version.json and the files it lists: the service and the portal pages.
// A newer build is downloaded in the background, every file is checked
// against its SHA-256, and loader.js starts it the next time the app starts.

const fs = require('fs');
const crypto = require('crypto');
const fetch = require('node-fetch');

// Tried in order. The second is a mirror of the same branch.
const SOURCES = [
    'https://raw.githubusercontent.com/__UPDATE_REPO__/release/',
    'https://cdn.jsdelivr.net/gh/__UPDATE_REPO__@release/'
];
// For trying an update on a PC: another place to look first.
if (process.env.VIKNO_UPDATE_SOURCE) SOURCES.unshift(process.env.VIKNO_UPDATE_SOURCE);
const FIRST_CHECK_MS = process.env.VIKNO_UPDATE_SOURCE ? 1000 : 20 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const HEALTHY_AFTER_MS = 60 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;
const SAFE_PATH = /^[\w.-]+(\/[\w.-]+)*$/;

// Filled in by loader.js. Without it (run on a PC for a check) updates are off.
const app = global.__vikno || null;

let ready = null;      // build number of an update waiting for the next start
let checking = false;

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        return null;
    }
}

function makeDirs(dir) {
    const parts = dir.split('/');
    for (let i = 2; i <= parts.length; i++) {
        const part = parts.slice(0, i).join('/');
        if (part && !fs.existsSync(part)) fs.mkdirSync(part);
    }
}

function removeDir(dir) {
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir).forEach((name) => {
        const full = dir + '/' + name;
        if (fs.statSync(full).isDirectory()) removeDir(full);
        else fs.unlinkSync(full);
    });
    fs.rmdirSync(dir);
}

function download(base, rel) {
    return fetch(base + rel, { timeout: REQUEST_TIMEOUT_MS }).then((res) => {
        if (!res.ok) throw new Error(rel + ': HTTP ' + res.status);
        return res.buffer();
    });
}

// Download every file of the build from one source into a new folder
function fetchBuild(base, manifest) {
    const dir = app.updatesDir + '/' + manifest.build;
    const temp = dir + '.part';
    removeDir(temp);
    makeDirs(temp);

    let chain = Promise.resolve();
    manifest.files.forEach((file) => {
        chain = chain.then(() => {
            if (!SAFE_PATH.test(file.path) || file.path.indexOf('..') !== -1) throw new Error('Bad path ' + file.path);
            return download(base, file.path);
        }).then((data) => {
            const hash = crypto.createHash('sha256').update(data).digest('hex');
            if (hash !== file.sha256) throw new Error(file.path + ' does not match its checksum');
            const target = temp + '/' + file.path;
            makeDirs(target.slice(0, target.lastIndexOf('/')));
            fs.writeFileSync(target, data);
        });
    });
    return chain.then(() => {
        if (!fs.existsSync(temp + '/service.js')) throw new Error('No service in the build');
        removeDir(dir);
        fs.renameSync(temp, dir);
        fs.writeFileSync(app.updatesDir + '/current.json',
            JSON.stringify({ version: manifest.version, build: manifest.build, loader: manifest.loader }));
        ready = manifest.build;
        console.log('Vikno: update ' + manifest.build + ' is ready for the next start');
    });
}

function wanted(manifest) {
    if (!manifest || !(manifest.build > app.build) || !Array.isArray(manifest.files)) return false;
    if (manifest.loader > app.loader) return false;   // needs a newer app: reinstall
    const bad = readJson(app.updatesDir + '/bad.json');
    if (bad && bad.build === manifest.build) return false;
    const current = readJson(app.updatesDir + '/current.json');
    if (current && current.build === manifest.build) {
        ready = manifest.build;
        return false;
    }
    return true;
}

function checkSource(index) {
    if (index >= SOURCES.length) return Promise.resolve();
    return download(SOURCES[index], 'version.json')
        .then((data) => {
            const manifest = JSON.parse(data.toString('utf8'));
            if (wanted(manifest)) return fetchBuild(SOURCES[index], manifest);
        })
        .catch((err) => {
            console.log('Vikno: update check failed at source ' + (index + 1) + ': ' + err.message);
            return checkSource(index + 1);
        });
}

function check() {
    if (checking) return;
    checking = true;
    checkSource(0).then(() => { checking = false; }, () => { checking = false; });
}

// Folders of builds that are neither running nor waiting
function tidy() {
    try {
        const current = readJson(app.updatesDir + '/current.json');
        fs.readdirSync(app.updatesDir).forEach((name) => {
            const full = app.updatesDir + '/' + name;
            if (!fs.statSync(full).isDirectory()) return;
            const build = parseInt(name, 10);
            if (/\.part$/.test(name) || (build !== app.build && !(current && build === current.build))) removeDir(full);
        });
    } catch (e) { }
}

function start() {
    if (!app || app.dev) return;   // a development build takes its files from the PC
    try {
        makeDirs(app.updatesDir);
    } catch (e) {
        return;
    }
    // This build has run long enough to count as working.
    setTimeout(() => {
        try { fs.unlinkSync(app.updatesDir + '/starting.json'); } catch (e) { }
        tidy();
    }, HEALTHY_AFTER_MS);
    setTimeout(check, FIRST_CHECK_MS);
    setInterval(check, CHECK_EVERY_MS);
}

function getState() {
    return {
        version: app ? app.version : 'dev',
        build: app ? app.build : 0,
        update: !!(app && app.update),
        ready: ready
    };
}

module.exports = { start, getState };
