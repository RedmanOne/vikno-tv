"use strict";

module.exports.onStart = function () {
    const log = require('./utils/log.js');
    log.install();
    console.log('Service started');
    const adbhost = require('adbhost');
    const express = require('express');
    const fetch = require('node-fetch');
    const path = require('path');
    const { readConfig, writeConfig } = require('./utils/configuration.js');
    const loadModules = require('./utils/moduleLoader.js');
    const startDebugging = require('./utils/debugger.js');
    const startService = require('./utils/serviceLauncher.js');
    const { PORT, getFile } = require('./utils/runtime.js');
    const store = require('./utils/store.js');
    const adblock = require('./utils/adblock.js');
    const video = require('./utils/video.js');
    const iptv = require('./utils/iptv.js');
    const phone = require('./utils/phone.js');
    const updater = require('./utils/updater.js');
    const urlLib = require('url');
    const { Connection, Events } = require('./utils/wsCommunication.js');
    let WebSocket;
    if (process.version === 'v4.4.3') {
        WebSocket = require('ws-old');
    } else {
        WebSocket = require('ws-new');
    }


    const app = express();
    let deviceIP;
    const isTizen3 = tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version').startsWith('3.0');

    // HTTP Proxy for modules 
    app.all('*', (req, res) => {
        if (req.url.indexOf('/relay?') === 0) {
            // Video for the player, fetched with the headers the site used
            return video.relay(req, res);
        } else if (req.url.indexOf('/api/') === 0) {
            // History and new bookmarks, for the home screen
            const parts = req.url.split('?');
            res.setHeader('Cache-Control', 'no-store');
            if (parts[0] === '/api/history') return res.json(store.getHistory());
            if (parts[0] === '/api/history/clear') { store.clearHistory(); return res.json([]); }
            if (parts[0] === '/api/history/remove') {
                try {
                    store.removeVisit(decodeURIComponent((parts[1] || '').replace(/^url=/, '')));
                } catch (e) { }
                return res.json(store.getHistory());
            }
            if (parts[0] === '/api/bookmarks/new') return res.json(store.takePending());
            if (parts[0] === '/api/bookmarks') return res.json(store.getBookmarks());
            if (parts[0] === '/api/bookmarks/remove') {
                try {
                    store.removeBookmark(decodeURIComponent((parts[1] || '').replace(/^url=/, '')));
                } catch (e) { }
                return res.json(store.getBookmarks());
            }
            if (parts[0] === '/api/adblock') return res.json(adblock.getState());
            const query = urlLib.parse(req.url, true).query;
            if (parts[0] === '/api/video') {
                if (query.list) {
                    // An IPTV channel: becomes a video the player can open
                    return iptv.channels(query.list).then(list => {
                        const index = Math.max(0, Math.min(list.channels.length - 1, +query.ch || 0));
                        const channel = list.channels[index];
                        const id = video.register(channel.url, channel.name, { list: String(query.list), channel: index, channels: list.channels.length });
                        res.json(video.info(id));
                    }).catch(err => res.status(502).send(err.message));
                }
                const found = video.info(query.id || '');
                return found ? res.json(found) : res.status(404).send('Not found');
            }
            if (parts[0] === '/api/phone') return res.json(phone.info());
            if (parts[0] === '/api/version') return res.json(updater.getState());
            if (parts[0] === '/api/log') return res.type('text/plain; charset=utf-8').send(log.read());
            if (parts[0] === '/api/iptv') return res.json(iptv.lists());
            if (parts[0] === '/api/iptv/add') {
                const lists = iptv.add(query.url, query.name);
                return lists ? res.json(lists) : res.status(400).send('Посилання має починатися з http:// або https://');
            }
            if (parts[0] === '/api/iptv/remove') return res.json(iptv.remove(query.id));
            if (parts[0] === '/api/iptv/channels') {
                return iptv.channels(query.id).then(list => res.json(list)).catch(err => res.status(502).send(err.message));
            }
            return res.status(404).send('Not found');
        } else if (req.url.indexOf('/portal/') === 0) {
            // The browser's own pages and assets
            let rel;
            try {
                rel = decodeURIComponent(req.url.split('?')[0].split('#')[0].replace('/portal/', ''));
            } catch (e) {
                return res.status(400).send('Bad request');
            }
            if (!rel) rel = 'index.html';
            getFile(rel)
                .then(data => {
                    res.setHeader('Cache-Control', 'no-cache');
                    res.type(path.extname(rel) || 'html');
                    res.send(data);
                })
                .catch(() => res.status(404).send('Not found: ' + rel));
        } else {
            res.send(deviceIP);
        }
    });

    const wsServer = new WebSocket.Server({ server: app.listen(PORT, (global.__vikno && global.__vikno.pcHost) ? "0.0.0.0" : "127.0.0.1") });

    // Text input from a phone has its own door to the home network
    phone.start(() => getFile('phone.html'), () => getFile('assets/vikno.png'));
    updater.start();

    let adbClient;
    let canLaunchInDebug = null;
    fetch('http://127.0.0.1:8001/api/v2/').then(res => res.json())
        .then(json => {
            canLaunchInDebug = (json.device.developerIP === '127.0.0.1' || json.device.developerIP === '1.0.0.127') && json.device.developerMode === '1';
        });
    const inDebug = {
        tizenDebug: false,
        webDebug: false,
        rwiDebug: false
    };

    const services = new Map();
    const queuedEvents = [];
    let modulesCache = null;

    const currentModule = {
        name: '',
        appPath: '',
        moduleType: '',
        packageType: '',
        serviceFile: ''
    };

    const appControlData = {
        module: null,
        args: null
    };

    loadModules().then(modules => {
        modulesCache = modules;
        const serviceModuleList = readConfig().autoLaunchServiceList;
        if (serviceModuleList.length > 0) {
            serviceModuleList.forEach(module => {
                const service = modules.find(m => m.name === module);
                if (service) startService(service, services);
            });
        }
    });


    function createAdbConnection(ip, mdl) {
        deviceIP = ip;
        if (adbClient) {
            if (!adbClient._stream) {
                adbClient._stream.removeAllListeners('connect');
                adbClient._stream.removeAllListeners('error');
                adbClient._stream.removeAllListeners('close');
            }
        }

        adbClient = adbhost.createConnection({ host: '127.0.0.1', port: 26101 });

        adbClient._stream.on('connect', () => {
            console.log('ADB connection established; asking the TV to start the browser in debug mode');
            //Launch app
            const tbPackageId = tizen.application.getAppInfo().packageId;
            const shellCmd = adbClient.createStream(`shell:0 debug ${tbPackageId}.Vikno${isTizen3 ? ' 0' : ''}`);
            shellCmd.on('data', function dataIncoming(data) {
                const dataString = data.toString();
                console.log('The TV answered the debug launch: ' + dataString.trim().slice(0, 120));
                if (dataString.includes('debug')) {
                    const port = Number(dataString.substr(dataString.indexOf(':') + 1, 6).replace(' ', ''));
                    startDebugging(port, queuedEvents, services, ip, mdl, inDebug, appControlData, false);
                    setTimeout(() => adbClient._stream.end(), 1000);
                }
            });
        });

        adbClient._stream.on('error', (e) => {
            console.log('ADB connection error. ' + e);
        });
        adbClient._stream.on('close', () => {
            console.log('ADB connection closed.');
        });
    }


    wsServer.on('connection', (ws) => {
        const wsConn = new Connection(ws);
        for (const event of queuedEvents) {
            wsConn.send(event);
            queuedEvents.splice(queuedEvents.indexOf(event), 1);
        }
        services.set('wsConn', wsConn);
        ws.on('message', (message) => {
            let msg;
            try {
                msg = JSON.parse(message)
            } catch (e) {
                return wsConn.send(wsConn.Event(Events.Error, `Invalid JSON: ${message}`));
            }

            const { type, payload } = msg;

            switch (type) {
                case Events.AppControlData: {
                    const moduleMetadata = [
                        payload.package.substring(0, payload.package.indexOf('/')),
                        payload.package.substring(payload.package.indexOf('/') + 1)
                    ];
                    const module = modulesCache.find(m => m.name === moduleMetadata[1]);

                    if (!module) {
                        return wsConn.send(wsConn.Event(Events.Error, 'App Control module not found.'));
                    }

                    appControlData.module = module;
                    appControlData.args = payload.args;

                    wsConn.send(wsConn.Event(Events.AppControlData, null));
                    break;
                }
                case Events.GetDebugStatus: {
                    wsConn.send(wsConn.Event(Events.GetDebugStatus, inDebug));
                    break;
                }
                case Events.CanLaunchInDebug: {
                    fetch('http://127.0.0.1:8001/api/v2/').then(res => res.json())
                        .then(json => {
                            canLaunchInDebug = (json.device.developerIP === '127.0.0.1' || json.device.developerIP === '1.0.0.127') && json.device.developerMode === '1';
                        });
                    wsConn.send(wsConn.Event(Events.CanLaunchInDebug, canLaunchInDebug));
                    break;
                }
                case Events.ReLaunchInDebug: {
                    setTimeout(() => {
                        createAdbConnection(payload.tvIP, currentModule);
                    }, 1000);
                    break;
                }
                case Events.GetModules: {
                    wsConn.isReady = true;
                    services.set('wsConn', wsConn);

                    if (payload) {
                        loadModules().then(modules => {
                            modulesCache = modules;
                            wsConn.send(wsConn.Event(Events.GetModules, modules));
                        });
                    } else wsConn.send(wsConn.Event(Events.GetModules, modulesCache));
                    break;
                }
                case Events.LaunchModule: {
                    const mdl = payload;
                    currentModule.fullName = mdl.fullName;
                    currentModule.name = mdl.name;
                    currentModule.appPath = mdl.appPath;
                    currentModule.moduleType = mdl.moduleType;
                    currentModule.packageType = mdl.packageType;
                    currentModule.serviceFile = mdl.serviceFile;

                    if (mdl.packageType === 'app') {
                        inDebug.webDebug = false;
                        inDebug.tizenDebug = false;
                    } else {
                        currentModule.mainFile = mdl.mainFile;
                        currentModule.tizenAppId = mdl.tizenAppId;
                        currentModule.evaluateScriptOnDocumentStart = mdl.evaluateScriptOnDocumentStart;
                    }

                    if (mdl.serviceFile) {
                        if (services.has(mdl.fullName)) {
                            if (services.get(mdl.fullName).hasCrashed) {
                                services.delete(mdl.fullName);
                                startService(mdl, services);
                            }
                        } else startService(mdl, services);
                    }
                    break;
                }
                case Events.StartService: {
                    const mdl = payload;
                    if (payload.serviceFile && services.has(mdl.fullName)) {
                        if (services.get(mdl.fullName).hasCrashed) {
                            services.delete(mdl.fullName);
                            startService(mdl, services);
                        }
                    } else startService(mdl, services);
                    break;
                }
                case Events.GetServiceStatuses: {
                    const serviceList = [];
                    for (const map of services) {
                        serviceList.push({
                            name: map[0],
                            hasCrashed: map[1].hasCrashed,
                            error: map[1].error
                        });
                    }
                    wsConn.send(wsConn.Event(Events.GetServiceStatuses, serviceList));
                    break;
                }
                case Events.ModuleAction: {
                    const { action, module } = payload;

                    const config = readConfig();
                    switch (action) {
                        case 'add': {
                            const index = config.modules.findIndex(m => m === module);
                            if (index === -1) {
                                config.modules.push(module);
                                writeConfig(config);
                            }
                            break;
                        }
                        case 'remove': {
                            const index = config.modules.findIndex(m => m === module);
                            if (index !== -1) {
                                config.modules.splice(index, 1);
                                writeConfig(config);
                            }
                            break;
                        }
                        case 'autolaunch': {
                            config.autoLaunchModule = module;
                            writeConfig(config);
                            break;
                        }
                        case 'autolaunchService': {
                            config.autoLaunchServiceList = module;
                            writeConfig(config);
                            break;
                        }
                    }
                    break;
                }
                // The app's start screen reports how long its steps took
                case Events.Log: {
                    console.log('start screen: ' + String(payload).slice(0, 300));
                    break;
                }
                case Events.Ready: {
                    wsConn.isReady = true;
                    services.set('wsConn', wsConn);
                    break;
                }
                default: {
                    wsConn.send(wsConn.Event(Events.Error, 'Invalid event type.'));
                    break;
                }
            }
        });
    });
}
