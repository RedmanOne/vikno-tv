// Runs Vikno's service on this PC instead of on the TV, for development.
// The TV keeps "Host PC IP" set to this PC, so installing and trying need no switching.
//
//   node tools/pc-host.cjs [TV address] [this PC's address]
//
// It starts the app on the TV in debug mode, attaches to its browser and serves the portal
// files straight from portal/dist. Vikno's data (history and so on) then lives on the PC.
// For a look at the TV from the PC (this machine only):
//   POST http://127.0.0.1:8179/eval   body: JavaScript -> its value in the TV's page
//   GET  http://127.0.0.1:8179/shot   -> a PNG of the TV's page
//   POST http://127.0.0.1:8179/cdp    body: {"method": ..., "params": ...} -> any debugger command (real key presses, for one)
const { execFileSync } = require('child_process');
const http = require('http');
const os = require('os');
const path = require('path');

const TV = process.argv[2] || '192.168.0.185';
const SDB = process.env.SDB || 'D:/tizen-studio/tools/sdb.exe';
const APP_ID = 'VikNoTV001.Vikno';
const SERVICE_PORT = 8177;
const LOOK_PORT = 8179;
const root = path.dirname(__dirname);
const service = path.join(root, 'shell', 'service-nextgen', 'service');

function ownAddress() {
  const all = os.networkInterfaces();
  const prefix = TV.split('.').slice(0, 3).join('.') + '.';
  for (const name of Object.keys(all)) {
    for (const entry of all[name]) {
      if (entry.family === 'IPv4' && entry.address.indexOf(prefix) === 0) return entry.address;
    }
  }
  throw new Error('No address in the TV network; pass this PC address as the second argument');
}

const pcHost = 'http://' + (process.argv[3] || ownAddress()) + ':' + SERVICE_PORT;
global.__vikno = {
  version: 'pc', build: 0, dev: true, update: false, loader: 1,
  portalDir: path.join(root, 'portal', 'dist').replace(/\\/g, '/'),
  updatesDir: os.tmpdir().replace(/\\/g, '/') + '/viknoUpdate',
  pcHost: pcHost
};
// What the service asks the TV's system for
global.tizen = {
  systeminfo: { getCapability: () => '4.0' },
  application: { getAppInfo: () => ({ packageId: 'VikNoTV001' }) }
};
process.on('uncaughtException', (e) => console.log('(error: ' + (e.code || e.message) + ')'));
process.on('unhandledRejection', (e) => console.log('(rejected: ' + (e && (e.code || e.message)) + ')'));

require(path.join(service, 'index.js')).onStart();
const startDebugging = require(path.join(service, 'utils', 'debugger.js'));

const sdb = (...args) => execFileSync(SDB, ['-s', TV + ':26101', ...args], { encoding: 'utf8' });
execFileSync(SDB, ['connect', TV + ':26101'], { encoding: 'utf8' });

const home = pcHost + '/portal/index.html';
let starting = false;

// Starts the app on the TV in debug mode and takes over its browser
function launch() {
  starting = true;
  // A running copy would keep its debug port: stop it first (by package, the TV refuses the app id here)
  // The link to the TV drops when the TV sleeps: make it again first
  try { execFileSync(SDB, ['connect', TV], { encoding: 'utf8' }); } catch (e) { /* the launch below reports it */ }
  try { sdb('shell', '0', 'kill', APP_ID.split('.')[0]); } catch (e) { /* was not running */ }
  const launched = sdb('shell', '0', 'debug', APP_ID);
  const port = Number((/port:\s*(\d+)/.exec(launched) || [])[1]);
  if (!port) throw new Error('The TV did not start the app in debug mode: ' + launched.trim());
  console.log('Vikno runs on the TV, browser debug port ' + port + '; service at ' + pcHost);

  const site = { name: 'vikno', fullName: 'vikno', evaluateScriptOnDocumentStart: false };
  global.__vikno.client = null;
  startDebugging(port, [], new Map(), TV, site, {}, {}, true);

  // Leave the app's own start screen (it waits for the service on the TV) for the home screen served from here
  const opening = setInterval(() => {
    const client = global.__vikno.client;
    if (!client) return;
    clearInterval(opening);
    starting = false;
    client.on('disconnect', () => {
      if (global.__vikno.client === client) global.__vikno.client = null;
      console.log('The app on the TV closed; waiting for it to be opened again');
    });
    // Pressing the app's icon while it runs (or the TV bringing it to the front) reloads its own
    // start screen, which would wait for ever for a service on the TV: go back to the home screen
    client.on('Page.frameNavigated', (msg) => {
      if (msg.frame && !msg.frame.parentId && /^file:/.test(msg.frame.url || '')) {
        console.log('The app showed its own start screen; opening the home screen again');
        client.Page.navigate({ url: home }, () => { });
      }
    });
    // A start in debug mode can leave the app behind the TV's menu: bring it to the front.
    // That reloads the start screen, which the handler above turns into the home screen.
    try {
      sdb('shell', '0', 'execute', APP_ID);
      // If the app was in front already nothing reloads: open the home screen anyway
      setTimeout(() => client.Page.navigate({ url: home }, () => console.log('Home screen opened: ' + home)), 1500);
    } catch (e) {
      console.log('(could not bring the app to the front: ' + e.message.trim() + ')');
      client.Page.navigate({ url: home }, () => console.log('Home screen opened: ' + home));
    }
  }, 500);
}
// Taking over closes the app first. If starting it again fails, the TV is left with nothing
// open - to the person that looks like a crash - so the start is tried again a few times.
const LAUNCH_TRIES = 4;
const LAUNCH_RETRY_MS = 2500;
const ATTACH_WAIT_MS = 30000;

function takeOver(triesLeft) {
  try {
    launch();
  } catch (e) {
    starting = false;
    console.log('(could not start the app: ' + e.message.trim() + '; tries left: ' + (triesLeft - 1) + ')');
    if (triesLeft > 1) {
      starting = true;
      setTimeout(() => takeOver(triesLeft - 1), LAUNCH_RETRY_MS);
    }
    return;
  }
  // Started, but the browser page never linked up: start it once more
  setTimeout(() => {
    if (!starting || global.__vikno.client) return;
    console.log('(the app started but its page did not link up; starting it again)');
    starting = false;
    if (triesLeft > 1) takeOver(triesLeft - 1);
  }, ATTACH_WAIT_MS);
}
takeOver(LAUNCH_TRIES);

// Vikno opened from the TV's own menu starts its service on the TV, which cannot work while
// the TV's "Host PC IP" points here. That service answers on the phone remote's port: seeing
// it while no browser is attached means the app was just opened by hand, so it is taken over.
setInterval(() => {
  if (starting || global.__vikno.client) return;
  const probe = http.get({ host: TV, port: 8178, path: '/', timeout: 1500 }, (res) => {
    res.resume();
    if (starting || global.__vikno.client) return;
    console.log('Vikno was opened on the TV; taking it over');
    takeOver(LAUNCH_TRIES);
  });
  probe.on('timeout', () => probe.destroy());
  probe.on('error', () => { });
}, 3000);

http.createServer((req, res) => {
  const client = global.__vikno.client;
  if (!client) { res.writeHead(503); return res.end('not attached'); }
  if (req.url === '/shot') {
    return client.send('Page.captureScreenshot', {}, (err, out) => {
      if (err || !out || !out.data) { res.writeHead(500); return res.end(String(err ? JSON.stringify(out) : 'no picture')); }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.from(out.data, 'base64'));
    });
  }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.url === '/cdp') {
      // Any debugger command: {"method": "...", "params": {...}}
      let command;
      try { command = JSON.parse(body); } catch (e) { res.writeHead(400); return res.end('bad JSON'); }
      return client.send(command.method, command.params || {}, (err, out) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(err ? { error: out } : out));
      });
    }
    client.Runtime.evaluate({ expression: body, returnByValue: true }, (err, out) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(err ? { error: out } : (out.exceptionDetails ? { exception: out.exceptionDetails } : out.result)));
    });
  });
}).listen(LOOK_PORT, '127.0.0.1');
