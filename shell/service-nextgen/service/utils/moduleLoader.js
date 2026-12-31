"use strict";

const { BROWSER } = require('./configuration.js');
const { PORT } = require('./runtime.js');

// One built-in module: the browser shipped inside this package.
function loadModules() {
    return Promise.resolve([{
        fullName: BROWSER,
        appName: 'Vikno',
        version: '__APP_VERSION__',
        name: 'browser',
        appPath: 'http://127.0.0.1:' + PORT + '/portal/index.html',
        keys: [
            'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
            'MediaFastForward', 'MediaRewind', 'MediaTrackNext', 'MediaTrackPrevious',
            'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue'
        ],
        moduleType: 'builtin',
        packageType: 'mods',
        description: '',
        mainFile: 'tizenportal.js',
        evaluateScriptOnDocumentStart: false
    }]);
}

module.exports = loadModules;
