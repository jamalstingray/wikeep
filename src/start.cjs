#!/usr/bin/env node
'use strict';
// The "wikeep" command. It runs in any Node.js of the last years, so it is written in plain, old JavaScript.
// Wikeep itself needs a newer one, for the database that is built in. Where it is too old, this fetches
// the right one from nodejs.org once, checks it, and keeps it for Wikeep alone. Nothing on the computer is changed.
const { createHash } = require('crypto');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const app = path.join(__dirname, 'wikeep.js');
const NODE = 'v24.24.0';
// From https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
const SUMS = {
  'linux-x64': 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937',
  'linux-arm64': 'b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8',
  'darwin-x64': '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
  'darwin-arm64': 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
  'win-x64': '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
  'win-arm64': 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
};
const windows = process.platform === 'win32';

function newEnough(version) { const v = version.replace(/^v/, '').split('.').map(Number); return v[0] > 22 || (v[0] === 22 && v[1] >= 16); }
function cache() {
  if (windows) return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'wikeep');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'wikeep');
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'wikeep');
}
function works(file) { const r = spawnSync(file, ['--version'], { encoding: 'utf8', windowsHide: true }); return r.status === 0 && r.stdout.trim() === NODE; }

function fetchFile(url, to) {
  // curl comes with Windows, Mac and most Linux systems, and knows about a company's proxy.
  const r = spawnSync('curl', ['-fL', '--retry', '2', '--connect-timeout', '20', process.stderr.isTTY ? '--progress-bar' : '-sS', '-o', to, url], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  if (r.status === 0) return Promise.resolve();
  return new Promise((done, fail) => {
    require('https').get(url, (res) => {
      if (res.statusCode !== 200) { res.resume(); fail(new Error('nodejs.org answered ' + res.statusCode)); return; }
      const out = fs.createWriteStream(to);
      res.on('error', fail); res.on('aborted', () => fail(new Error('the download was cut off')));
      out.on('error', fail); out.on('finish', () => done());
      res.pipe(out);
    }).on('error', fail);
  });
}

async function ownNode() {
  const system = (windows ? 'win' : process.platform) + '-' + process.arch;
  if (!SUMS[system]) throw new Error('there is none ready for ' + system);
  const dir = path.join(cache(), 'node-' + NODE + '-' + system);
  const file = path.join(dir, windows ? 'node.exe' : 'node');
  if (fs.existsSync(file) && works(file)) return file;
  console.error('Wikeep needs Node.js 22.16 or newer, and this is ' + process.versions.node + '.\nGetting Node.js ' + NODE.slice(1) + ' just for Wikeep, once. Your own Node.js stays as it is.');
  fs.mkdirSync(cache(), { recursive: true });
  const work = fs.mkdtempSync(path.join(cache(), 'new-'));
  try {
    const name = 'node-' + NODE + '-' + system;
    const pack = name + (windows ? '.zip' : '.tar.gz');
    await fetchFile('https://nodejs.org/dist/' + NODE + '/' + pack, path.join(work, pack));
    if (createHash('sha256').update(fs.readFileSync(path.join(work, pack))).digest('hex') !== SUMS[system]) throw new Error('the download is damaged');
    const inside = name + (windows ? '/node.exe' : '/bin/node');
    // The tar of Windows opens zip files. Another one that comes first in the path may not.
    const tar = windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const r = spawnSync(tar, ['-xf', pack, inside], { cwd: work, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error('it could not be unpacked. ' + String((r.error && r.error.message) || r.stderr || '').trim());
    if (!works(path.join(work, inside))) throw new Error('it does not run on this system');
    fs.mkdirSync(dir, { recursive: true });
    // Someone else may have been faster, and may be running it already.
    try { fs.renameSync(path.join(work, inside), file); } catch (e) { if (!works(file)) throw e; }
    return file;
  } finally { try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* it is only a leftover */ } }
}

if (newEnough(process.versions.node)) {
  process.argv[1] = app;
  import(pathToFileURL(app).href).catch((e) => { console.error(e); process.exit(1); });
} else {
  ownNode().then((node) => {
    const child = spawn(node, [app].concat(process.argv.slice(2)), { stdio: 'inherit' });
    // Ctrl+C reaches both. The wiki stores everything first, so wait for it.
    process.on('SIGINT', () => {});
    process.on('SIGTERM', () => child.kill('SIGTERM'));
    process.on('SIGHUP', () => child.kill('SIGHUP'));
    child.on('error', (e) => { console.error(e.message); process.exit(1); });
    child.on('exit', (code, signal) => process.exit(signal ? 1 : code));
  }, (e) => {
    console.error('Could not get Node.js: ' + e.message + '.\nInstall version 22.16 or newer from https://nodejs.org and try again.');
    process.exit(1);
  });
}
