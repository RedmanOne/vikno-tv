// Builds the Vikno package folder (build/app), ready for signing and install.
//   node build.mjs                             release build
//   node build.mjs --dev http://<PC IP>:8765   also asks the PC for portal files first
//   node build.mjs --keep-service             reuse the service built last time (it takes minutes)
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const portal = join(root, 'portal');
const shell = join(root, 'shell');
const service = join(shell, 'service-nextgen', 'service');
const out = join(root, 'build', 'app');

const devIndex = process.argv.indexOf('--dev');
const devUrl = devIndex === -1 ? '' : (process.argv[devIndex + 1] || '').replace(/\/+$/, '');
if (devIndex !== -1 && !/^http:\/\/[\w.:-]+$/.test(devUrl)) {
  throw new Error('--dev needs an address such as http://192.168.0.10:8765');
}
const version = readFileSync(join(shell, 'config.xml'), 'utf8').match(/<widget[^>]* version="([^"]+)"/)[1];

// GitHub repository the app updates itself from ("owner/name"), and this build's number:
// the app takes an update only when its number is higher.
const updateRepo = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).updateRepo;
const now = new Date();
const two = n => String(n).padStart(2, '0');
const build = Number(String(now.getUTCFullYear()).slice(2) + two(now.getUTCMonth() + 1) + two(now.getUTCDate()) +
  two(now.getUTCHours()) + two(now.getUTCMinutes()));

const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'inherit' });

function replaceIn(file, pairs) {
  let text = readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`${from} not found in ${file}`);
    text = text.split(from).join(to);
  }
  writeFileSync(file, text);
}

// 1. Portal: page + the script injected into sites
run('npm run build', portal);

// 2. Service: transpile for the TV's old Node.js, then bundle into one file
const keepService = process.argv.includes('--keep-service') && existsSync(join(service, 'dist', 'index.js'));
if (!keepService) {
  rmSync(join(service, 'transpiled'), { recursive: true, force: true });
  rmSync(join(service, 'dist'), { recursive: true, force: true });
  run('npx babel . --out-dir transpiled --copy-files', service);
  replaceIn(join(service, 'transpiled', 'utils', 'runtime.js'), [['__DEV_URL__', devUrl]]);
  replaceIn(join(service, 'transpiled', 'utils', 'moduleLoader.js'), [['__APP_VERSION__', version]]);
  replaceIn(join(service, 'transpiled', 'utils', 'updater.js'), [['__UPDATE_REPO__', updateRepo]]);
  rmSync(join(service, 'transpiled', 'loader.js'), { force: true });
  run(`node "${join(root, 'node_modules', '@vercel', 'ncc', 'dist', 'ncc', 'cli.js')}" build transpiled/index.js -o dist`, service);
  rmSync(join(service, 'transpiled'), { recursive: true, force: true });
}

// 3. Assemble the package folder
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'portal', 'assets'), { recursive: true });
for (const file of ['config.xml', 'icon.png', 'LICENSE']) cpSync(join(shell, file), join(out, file));
cpSync(join(shell, 'ui'), join(out, 'ui'), { recursive: true });
// The package starts loader.js (as index.js); the bundled service sits beside it as main.js.
const serviceOut = join(out, 'service-nextgen', 'service', 'dist');
mkdirSync(serviceOut, { recursive: true });
cpSync(join(service, 'dist', 'index.js'), join(serviceOut, 'main.js'));
cpSync(join(service, 'loader.js'), join(serviceOut, 'index.js'));
writeFileSync(join(serviceOut, 'build.json'), JSON.stringify({ version, build, dev: !!devUrl }));
for (const file of ['index.html', 'player.html', 'iptv.html', 'phone.html', 'tizenportal.js']) cpSync(join(portal, 'dist', file), join(out, 'portal', file));
for (const file of ['favicon.ico', 'logo.svg', 'vikno.png']) cpSync(join(portal, 'dist', 'assets', file), join(out, 'portal', 'assets', file));

console.log(`Vikno ${version} build ${build} ${devUrl ? 'dev build, portal from ' + devUrl : 'release build'} -> ${out}`);
