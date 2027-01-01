"use strict";

// A log file of what the service did: start-up steps, errors, and the reason it stopped.
// The TV keeps its own logs closed, so this is the only record of a crash.
// Read it at /api/log on the TV itself, or at /log on the phone remote's address (with its key).

const fs = require('fs');
const os = require('os');

const TV_DIR = '/home/owner/share';
const FILE = (fs.existsSync(TV_DIR) ? TV_DIR : os.tmpdir()) + '/viknoLog.txt';
const MAX_BYTES = 300 * 1024;   // the file is cut back to half of this when it grows past it

let installed = false;

function two(n) {
    return (n < 10 ? '0' : '') + n;
}

function stamp() {
    const d = new Date();
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' +
        two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) + '.' + ('00' + d.getMilliseconds()).slice(-3);
}

function text(value) {
    if (value instanceof Error) return value.stack || value.message;
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value);
    } catch (e) {
        return String(value);
    }
}

// Written at once, so the last line before a crash is not lost
function write(line) {
    try {
        fs.appendFileSync(FILE, stamp() + ' ' + line + '\n');
    } catch (e) { }
}

function trim() {
    try {
        if (fs.statSync(FILE).size <= MAX_BYTES) return;
        const all = fs.readFileSync(FILE, 'utf8');
        const kept = all.slice(all.length - MAX_BYTES / 2);
        fs.writeFileSync(FILE, kept.slice(kept.indexOf('\n') + 1));
    } catch (e) { }
}

function read() {
    try {
        return fs.readFileSync(FILE, 'utf8');
    } catch (e) {
        return '';
    }
}

// Called once, first thing at service start
function install() {
    if (installed) return;
    installed = true;
    trim();
    const info = global.__vikno || {};
    write('==== service start: build ' + info.build + (info.update ? ' (update)' : '') + ', node ' + process.version);

    // Everything the service prints also goes to the file
    ['log', 'error', 'warn'].forEach((name) => {
        const original = console[name];
        console[name] = function () {
            write([].slice.call(arguments).map(text).join(' '));
            return original.apply(console, arguments);
        };
    });

    process.on('uncaughtException', (err) => {
        write('CRASH: ' + text(err));
        process.exit(1);
    });
    process.on('unhandledRejection', (err) => write('unhandled rejection: ' + text(err)));
    process.on('exit', (code) => write('service stopped, code ' + code));
}

module.exports = { install, write, read };
