"use strict";

// The service's entry point. It is the only code that changes solely by
// reinstalling the app: everything else can arrive as an update from GitHub.
//
// It starts the newest service it has: the one inside the package (main.js)
// or a downloaded update (see utils/updater.js), kept with its portal files in
//   <updates folder>/<build number>/service.js and portal/...
// An update that fails to start three times in a row is given up for good.
//
// Plain old JavaScript: this file is not transpiled and runs on the TV as it is.

var fs = require('fs');
var os = require('os');

var TV_SHARE = '/home/owner/share';
var FAILED_STARTS_ALLOWED = 3;
// Updates say which loader they need; a higher number needs a reinstall.
var LOADER_VERSION = 1;

var updatesDir = (fs.existsSync(TV_SHARE) ? TV_SHARE : os.tmpdir()) + '/viknoUpdate';
var packagedDir = __dirname;

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        return null;
    }
}

function writeJson(file, value) {
    try {
        fs.writeFileSync(file, JSON.stringify(value));
    } catch (e) { }
}

function packaged() {
    var info = readJson(packagedDir + '/build.json') || { version: '0', build: 0 };
    return {
        version: info.version,
        build: info.build,
        dev: !!info.dev,
        update: false,
        file: packagedDir + '/main.js',
        portalDir: [packagedDir, '..', '..', '..', 'portal'].join('/')
    };
}

// The downloaded update, when there is one that is newer than the package and has not kept failing
function downloaded(own) {
    var current = readJson(updatesDir + '/current.json');
    if (!current || !(current.build > own.build) || current.loader > LOADER_VERSION || own.dev) return null;
    var dir = updatesDir + '/' + current.build;
    if (!fs.existsSync(dir + '/service.js')) return null;

    var starts = readJson(updatesDir + '/starting.json');
    var failed = starts && starts.build === current.build ? starts.count : 0;
    if (failed >= FAILED_STARTS_ALLOWED) {
        writeJson(updatesDir + '/bad.json', { build: current.build });
        return null;
    }
    // Counted now; the service clears it once it has run well for a while.
    writeJson(updatesDir + '/starting.json', { build: current.build, count: failed + 1 });
    return {
        version: current.version,
        build: current.build,
        dev: false,
        update: true,
        file: dir + '/service.js',
        portalDir: dir + '/portal'
    };
}

function load(choice) {
    global.__vikno = {
        version: choice.version,
        build: choice.build,
        dev: choice.dev,
        update: choice.update,
        loader: LOADER_VERSION,
        portalDir: choice.portalDir,
        updatesDir: updatesDir
    };
    return require(choice.file);
}

var own = packaged();
var update = downloaded(own);
var service;
try {
    service = load(update || own);
} catch (e) {
    console.log('Vikno: the update did not load, using the packaged service: ' + e.message);
    service = load(own);
}

module.exports = service;
