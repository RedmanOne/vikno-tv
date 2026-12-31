// Publishes an update: every TV with Vikno takes it at its next check.
//
//   node tools/release.mjs               build, then publish to the "release" branch on GitHub
//   node tools/release.mjs --keep-build  publish build/app as it is (after "node build.mjs")
//   node tools/release.mjs --no-push     only make the update folder (build/release), publish nothing
//
// The "release" branch holds nothing but the update: version.json, service.js and portal/.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Must match LOADER_VERSION in shell/service-nextgen/service/loader.js. Raise both when an
// update needs something only a reinstalled app has; older apps then leave the update alone.
const LOADER_VERSION = 1;
const BRANCH = 'release';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const app = join(root, 'build', 'app');
const stage = join(root, 'build', 'release');
const branchDir = join(root, 'build', 'release-branch');
const flags = process.argv.slice(2);
const git = (args, cwd = root) => execSync('git ' + args, { cwd, encoding: 'utf8' }).trim();

if (!flags.includes('--keep-build')) execSync('node build.mjs', { cwd: root, stdio: 'inherit' });

const serviceDir = join(app, 'service-nextgen', 'service', 'dist');
const info = JSON.parse(readFileSync(join(serviceDir, 'build.json'), 'utf8'));
if (info.dev) throw new Error('build/app is a development build; run "node build.mjs" without --dev first');

// 1. The update folder
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(join(serviceDir, 'main.js'), join(stage, 'service.js'));
cpSync(join(app, 'portal'), join(stage, 'portal'), { recursive: true });

function listFiles(dir, prefix = '') {
  return readdirSync(dir).flatMap(name => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full, prefix + name + '/') : [prefix + name];
  });
}
const files = listFiles(stage).sort().map(path => {
  const data = readFileSync(join(stage, path));
  return { path, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
});
writeFileSync(join(stage, 'version.json'),
  JSON.stringify({ version: info.version, build: info.build, loader: LOADER_VERSION, files }, null, 1) + '\n');
console.log(`Update ${info.version} build ${info.build}: ${files.length} files -> ${stage}`);
if (flags.includes('--no-push')) process.exit(0);

// 2. Put it on the release branch
const remoteHas = git(`ls-remote --heads origin ${BRANCH}`) !== '';
try { git(`worktree remove --force "${branchDir}"`); } catch { /* none yet */ }
rmSync(branchDir, { recursive: true, force: true });
if (remoteHas) {
  git(`fetch origin ${BRANCH}`);
  git(`worktree add --force -B ${BRANCH} "${branchDir}" origin/${BRANCH}`);
} else {
  git(`worktree add --force --detach "${branchDir}"`);
  git(`checkout --orphan ${BRANCH}`, branchDir);
}
for (const name of readdirSync(branchDir)) {
  if (name !== '.git') rmSync(join(branchDir, name), { recursive: true, force: true });
}
cpSync(stage, branchDir, { recursive: true });
// A text file changed by git on checkout would no longer match its checksum.
writeFileSync(join(branchDir, '.gitattributes'), '* -text\n');
git('add -A', branchDir);
if (git('status --porcelain', branchDir) === '') {
  console.log('Nothing new to publish.');
} else {
  git(`commit -m "Vikno ${info.version} build ${info.build}"`, branchDir);
  git(`push origin ${BRANCH}`, branchDir);
  console.log(`Published build ${info.build}. TVs take it at their next check (at start, then every 6 hours).`);
}
git(`worktree remove --force "${branchDir}"`);
