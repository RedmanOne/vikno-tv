"use strict";

// The browser is the only module and always starts by itself,
// so there is no config file to read or write.
const BROWSER = 'builtin/browser';

function readConfig() {
    return {
        modules: [BROWSER],
        autoLaunchServiceList: [],
        autoLaunchModule: BROWSER
    };
}

function writeConfig() {}

module.exports = {
    BROWSER,
    readConfig,
    writeConfig
};
