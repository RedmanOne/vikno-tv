"use strict";

const CDP = require('chrome-remote-interface');
const fetch = require('node-fetch');
const { Events } = require('./wsCommunication.js');
const { readConfig } = require('./configuration.js');
const WebSocket = require('ws');

const { getRuntime } = require('./runtime.js');
const store = require('./store.js');
const adblock = require('./adblock.js');
const video = require('./video.js');
const settings = require('./settings.js');
const phone = require('./phone.js');

// The runtime keeps its own cache (see runtime.js).
const modulesCache = { get: () => undefined, set: () => {} };

function startDebugging(port, queuedEvents, clientConn, ip, mdl, inDebug, appControlData, isAnotherApp, attempts) {
    if (!attempts) attempts = 1;
    if (!isAnotherApp) inDebug.tizenDebug = true;
    try {
        CDP({ port, host: ip, local: true }, (client) => {
            console.log('Linked to the browser page on debug port ' + port);
            client.Runtime.enable();
            client.Debugger.enable();
            watchPages(client);

            client.on('Runtime.executionContextCreated', (msg) => {
                if (!mdl.evaluateScriptOnDocumentStart && mdl.name !== '') {
                    const cache = modulesCache.get(mdl.fullName);
                    const contextId = msg.context.id;
                    // The runtime goes into the page itself only. A frame inside the page (an advert,
                    // an embedded player) gets a few lines instead: a copy of the runtime in each one
                    // made pages with many frames freeze.
                    const inject = (runtime) => {
                        client.Runtime.evaluate({ expression: 'window.top===window', contextId: contextId, returnByValue: true }, (err, res) => {
                            const isPage = err || !res || !res.result || res.result.value !== false;
                            if (!isPage) return client.Runtime.evaluate({ expression: forFrame(), contextId: contextId });
                            client.Runtime.evaluate({ expression: EARLY, contextId: contextId });
                            client.Runtime.evaluate({ expression: forPage(runtime), contextId: contextId });
                        });
                    };
                    if (cache) {
                        inject(cache);
                    } else {
                        getRuntime().then(modFile => {
                            modulesCache.set(mdl.fullName, modFile);
                            inject(modFile);
                        }).catch(e => {
                            client.Runtime.evaluate({ expression: `alert("Failed to load module: '${mdl.fullName}'. Please relaunch TizenBrew to try again.")`, contextId: msg.context.id });
                        });
                    }
                } else if (mdl.name !== '' && mdl.evaluateScriptOnDocumentStart) {
                    const cache = modulesCache.get(mdl.fullName);
                    const clientConnection = clientConn.get('wsConn');
                    if (cache) {
                        client.Page.addScriptToEvaluateOnNewDocument({ expression: cache });
                        sendClientInformation(clientConn, clientConnection.Event(Events.LaunchModule, mdl.name));
                    } else {
                        getRuntime().then(modFile => {
                            modulesCache.set(mdl.fullName, modFile);
                            sendClientInformation(clientConn, clientConnection.Event(Events.LaunchModule, mdl.name));
                            client.Page.addScriptToEvaluateOnNewDocument({ expression: modFile });
                        }).catch(e => {
                            sendClientInformation(clientConn, clientConnection.Event(Events.LaunchModule, mdl.name));
                            client.Page.addScriptToEvaluateOnNewDocument({ expression: `alert("Failed to load module: '${mdl.fullName}'. Please relaunch TizenBrew to try again.")` });
                        });
                    }
                }
            });

            client.on('disconnect', () => {
                if (isAnotherApp) return;

                inDebug.tizenDebug = false;
                inDebug.webDebug = false;
                inDebug.rwiDebug = false;

                mdl.fullName = '';
                mdl.name = '';
                mdl.appPath = '';
                mdl.moduleType = '';
                mdl.packageType = '';
                mdl.serviceFile = '';
                mdl.mainFile = '';
            });

            if (!isAnotherApp) {
                const clientConnection = clientConn.get('wsConn');
                if (appControlData.module) {
                    const data = clientConnection.Event(Events.CanLaunchModules, {
                        type: 'appControl',
                        module: appControlData.module,
                        args: appControlData.args
                    });
                    sendClientInformation(clientConn, data);
                } else {
                    const config = readConfig();
                    if (config.autoLaunchModule) {
                        const data = clientConnection.Event(Events.CanLaunchModules, {
                            type: 'autolaunch',
                            module: config.autoLaunchModule
                        });

                        sendClientInformation(clientConn, data);

                    } else {
                        const data = clientConnection.Event(Events.CanLaunchModules, null);
                        sendClientInformation(clientConn, data);
                    }
                }
            }
            if (!isAnotherApp) inDebug.webDebug = true;
            appControlData = null;
        }).on('error', (err) => {
            console.log('No link to the browser page yet (try ' + attempts + '): ' + (err && err.message));
            if (attempts >= 45) {
                if (!isAnotherApp) {
                    clientConn.send(clientConn.Event(Events.Error, 'Failed to connect to the debugger'));
                    inDebug.tizenDebug = false;
                    return;
                } else return;
            }
            attempts++;
            setTimeout(() => startDebugging(port, queuedEvents, clientConn, ip, mdl, inDebug, appControlData, isAnotherApp, attempts), 250)
        });
    } catch (e) {
        if (attempts >= 45) {
            if (!isAnotherApp) {
                clientConn.send(clientConn.Event(Events.Error, 'Failed to connect to the debugger'));
                inDebug.tizenDebug = false;
                return;
            } else return;
        }
        attempts++;
        setTimeout(() => startDebugging(port, queuedEvents, clientConn, ip, mdl, inDebug, appControlData, isAnotherApp, attempts), 250)
        return;
    }
}

// The browser's own pages (served by this service) stay without the script made for sites: the home
// screen loads it by itself - a second copy made every key press count twice - and the player and
// IPTV pages drive the remote themselves.
// Runs in a site before the runtime, which is large and takes about a second to start on the TV:
// the page is given its 1280 width at once, so it is not first drawn small and then redrawn.
// A site's own viewport line, read later, would win, so the width is set again until the runtime takes over.
const EARLY = '(function(){if(location.port==="8177"&&/^\\/portal\\//.test(location.pathname))return;' +
    'if(window.__viknoEarly)return;window.__viknoEarly=1;var n=0;' +
    'function lock(){var r=document.documentElement,h=document.head||r;if(!h)return;' +
    'var all=document.querySelectorAll("meta[name=viewport]"),w="width=1280, user-scalable=no";' +
    'if(!all.length){var m=document.createElement("meta");m.name="viewport";m.setAttribute("content",w);h.appendChild(m)}' +
    'for(var i=0;i<all.length;i++)if(all[i].getAttribute("content")!==w)all[i].setAttribute("content",w);' +
    'r.classList.add("tp-site-width")}' +
    'lock();var t=setInterval(function(){if(window.TizenPortal||++n>60){clearInterval(t);return}lock()},100)})()';

function forPage(runtime) {
    return settings.forPage() + adblock.forPage() + 'if(!(location.port==="8177"&&/^\\/portal\\//.test(location.pathname))){' + runtime + '\n}';
}

// What a frame inside a page gets instead of the runtime: the advert-hiding styles, and the remote's
// keys passed up to the page - when the frame has the focus (after a click in it) the page would
// otherwise never see the arrows, and the cursor would stop.
const FRAME_KEYS = '(function(){if(window.__viknoFrame)return;window.__viknoFrame=1;' +
    'var K={37:1,38:1,39:1,40:1,13:1,10009:1,403:1,404:1,405:1,406:1,427:1,428:1,10252:1,412:1,417:1,415:1,19:1,413:1};' +
    'function pass(e){if(!K[e.keyCode]||!e.isTrusted)return;' +
    'var t=e.target,n=t&&t.tagName;if((n==="INPUT"||n==="TEXTAREA"||(t&&t.isContentEditable))&&e.keyCode!==10009&&(e.keyCode<403||e.keyCode>406))return;' +
    'e.preventDefault();e.stopImmediatePropagation();' +
    'try{window.top.postMessage({__viknoKey:{type:e.type,keyCode:e.keyCode,repeat:!!e.repeat}},"*")}catch(x){}}' +
    'window.addEventListener("keydown",pass,true);window.addEventListener("keyup",pass,true)})();';

function forFrame() {
    return adblock.forPage() + FRAME_KEYS;
}

// The cursor's presses go to the page as real mouse events: they reach inside frames and
// players, which made-up events from a script cannot.
const MOUSE_TYPES = { mousePressed: 1, mouseReleased: 1, mouseMoved: 1 };

function sendMouse(client, message) {
    const x = Number(message.x), y = Number(message.y);
    if (!MOUSE_TYPES[message.type] || !isFinite(x) || !isFinite(y)) return;
    const held = message.type !== 'mouseMoved' || message.held;
    client.send('Input.dispatchMouseEvent', {
        type: message.type, x: Math.round(x), y: Math.round(y),
        button: held ? 'left' : 'none', clickCount: message.type === 'mouseMoved' ? 0 : 1
    }, () => { });
}

// How many times a search that Google refused is asked for again.
const SEARCH_RETRIES = 5;

// Message a site's injected script sends through the page console.
const SIGNAL = '__vikno__:';

// Remembers every page the person opens, and listens for requests from the
// injected script. Both go through the debugger link, so a site's own
// security rules cannot block them.
function watchPages(client) {
    let lastSignal = '';
    let mainFrame = '';
    // For tools/pc-host.cjs, which looks at the TV's page through this link
    if (global.__vikno) global.__vikno.client = client;

    function onConsoleText(text) {
        if (typeof text !== 'string' || text.indexOf(SIGNAL) !== 0) return;
        // The same line can arrive through both console events.
        if (text === lastSignal) return;
        lastSignal = text;
        let message;
        try {
            message = JSON.parse(text.slice(SIGNAL.length));
        } catch (e) {
            return;
        }
        if (message.action === 'bookmark') {
            // The star: into the bookmarks row, or out of it when the page is there already
            const added = store.toggleBookmark(message.url, message.title);
            const text = added === null ? 'Цю сторінку не можна додати' : (added ? 'Додано в закладки' : 'Прибрано із закладок');
            client.Runtime.evaluate({ expression: 'window.TizenPortal&&window.TizenPortal.showToast?window.TizenPortal.showToast(' + JSON.stringify(text) + '):window.__viknoNote&&window.__viknoNote(' + JSON.stringify(text) + ')' }, () => { });
        }
        // A tile on the home screen; the home screen takes it when it opens next
        if (message.action === 'tile') store.addPending(message.url, message.title);
        if (message.action === 'title') store.setTitle(message.url, message.title);
        if (message.action === 'adblock-toggle') adblock.toggle();
        if (message.action === 'setting') settings.set(message.name, message.value);
        if (message.action === 'suggest') settings.suggest(message.query);
        if (message.action === 'phone') phone.show();
        if (message.action === 'mouse') sendMouse(client, message);
    }

    try {
        client.Page.enable();
        client.on('Page.frameNavigated', (msg) => {
            if (msg.frame && !msg.frame.parentId) {
                mainFrame = msg.frame.id;
                store.addVisit(msg.frame.url, '');
            }
        });
        // Google now and then refuses an ordinary search from the TV's browser with a 403 page and
        // answers the same address properly when asked again (measured on the TV: roughly every
        // third request, at random). Asking again here, as soon as the refusal arrives, keeps the
        // error page off the screen.
        let refused = { url: '', count: 0 };
        client.on('Network.responseReceived', (msg) => {
            const response = msg.response;
            if (msg.type !== 'Document' || !response || response.status !== 403) return;
            if (!/^https:\/\/www\.google\.[a-z.]+\/search\?/.test(response.url)) return;
            if (mainFrame && msg.frameId !== mainFrame) return;
            if (refused.url !== response.url) refused = { url: response.url, count: 0 };
            if (refused.count >= SEARCH_RETRIES) return;
            refused.count++;
            client.Page.navigate({ url: response.url }, () => { });
        });
        client.on('Page.loadEventFired', () => {
            client.Runtime.evaluate({ expression: 'JSON.stringify([location.href, document.title])', returnByValue: true }, (err, res) => {
                if (err || !res || !res.result || typeof res.result.value !== 'string') return;
                try {
                    const page = JSON.parse(res.result.value);
                    store.setTitle(page[0], page[1]);
                } catch (e) { }
            });
        });
        client.on('Runtime.consoleAPICalled', (msg) => {
            if (msg.args && msg.args[0]) onConsoleText(msg.args[0].value);
        });
        client.on('Console.messageAdded', (msg) => {
            if (msg.message) onConsoleText(msg.message.text);
        });
        client.Console.enable();
        // Ad blocking and video finding both need the browser to report its network activity.
        // The service never reads response bodies, so the browser need not keep them.
        client.send('Network.enable', { maxTotalBufferSize: 65536, maxResourceBufferSize: 32768 }, () => { });
        adblock.attach(client);
        video.attach(client);
        settings.attach(client);
        phone.attach(client);
    } catch (e) {
        console.log('Vikno: page watching is off: ' + e.message);
    }
}

function sendClientInformation(clientConn, data) {
    const clientConnection = clientConn.get('wsConn');
    if ((clientConnection && clientConnection.connection && (clientConnection.connection.readyState !== WebSocket.OPEN && !clientConnection.isReady)) || !clientConnection) {
        return setTimeout(() => sendClientInformation(clientConn, data), 50);
    }
    setTimeout(() => {
        clientConnection.send(data);
    }, 500);
}

module.exports = startDebugging;