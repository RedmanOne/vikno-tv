// Makes the large ad blocking list from public filter lists.
//
//   node tools/build-adblock-list.mjs <folder with the downloaded lists> [most hosts]
//
// The folder holds, under these names:
//   adguard_uk.txt  https://filters.adtidy.org/extension/chromium/filters/23.txt   (AdGuard Ukrainian filter)
//   adguard_ru.txt  https://filters.adtidy.org/extension/chromium/filters/1.txt    (AdGuard Russian filter)
//   lowe.txt        https://pgl.yoyo.org/adservers/serverlist.php?hostformat=nohtml&showintro=0&mimetype=plaintext
//   easylist.txt    https://easylist.to/easylist/easylist.txt
//
// The TV's browser can only block by address, and every address in the list
// costs a little on every request, so the list is cut at a limit. The lists
// are taken in the order above: the regional ones first, EasyList fills what is left.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const DEFAULT_LIMIT = 4000;
const SOURCES = ['adguard_uk.txt', 'adguard_ru.txt', 'lowe.txt', 'easylist.txt'];
// "||host^" alone or with "$third-party": a rule that blocks a whole host on every site.
const HOST_RULE = /^\|\|([a-z0-9-]+(?:\.[a-z0-9-]+)+)\^(?:\$third-party)?$/;
const PLAIN_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const EXCEPTION = /^@@\|\|([a-z0-9.-]+)\^/;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serviceUtils = path.join(root, 'shell/service-nextgen/service/utils');
const [folder, limitText] = process.argv.slice(2);
if (!folder) {
  console.error('Usage: node tools/build-adblock-list.mjs <folder with the lists> [most hosts]');
  process.exit(1);
}
const limit = Number(limitText) || DEFAULT_LIMIT;

const starter = createRequire(import.meta.url)(path.join(serviceUtils, 'adblockList.js'));
const allowed = new Set();
const perSource = SOURCES.map(name => {
  const hosts = [];
  for (const raw of fs.readFileSync(path.join(folder, name), 'utf8').split(/\r?\n/)) {
    const line = raw.trim().toLowerCase();
    const exception = EXCEPTION.exec(line);
    if (exception) allowed.add(exception[1]);
    const rule = HOST_RULE.exec(line);
    if (rule) hosts.push(rule[1]);
    else if (name === 'lowe.txt' && PLAIN_HOST.test(line)) hosts.push(line);
  }
  return hosts;
});

// A host is already covered when the list has it or a parent of it:
// "example.com/" is found inside "ads.example.com/".
const taken = new Set(starter);
function covered(host) {
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (taken.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

const result = [];
const counts = [];
perSource.forEach((hosts, index) => {
  let added = 0;
  for (const host of hosts) {
    if (result.length >= limit) break;
    if (allowed.has(host) || covered(host)) continue;
    taken.add(host);
    result.push(host);
    added++;
  }
  counts.push(SOURCES[index] + ': ' + added + ' of ' + hosts.length);
});

const lines = [];
for (let i = 0; i < result.length; i += 6) {
  lines.push('    ' + result.slice(i, i + 6).map(h => "'" + h + "'").join(', '));
}
const text = '"use strict";\n\n' +
  '// Made by tools/build-adblock-list.mjs - do not edit by hand.\n' +
  '// Hosts from the AdGuard Ukrainian and Russian filters (GPL-3.0), Peter Lowe\'s list and EasyList\n' +
  '// (GPL-3.0 / CC BY-SA 3.0), on top of the starter list in adblockList.js.\n' +
  'module.exports = [\n' + lines.join(',\n') + '\n];\n';
fs.writeFileSync(path.join(serviceUtils, 'adblockListBig.js'), text);
console.log(counts.join('\n') + '\n' + result.length + ' hosts written (limit ' + limit + ')');
