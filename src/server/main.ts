#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

declare const VERSION: string;

const HELP = `Wikeep ${VERSION}, a team wiki that runs as one small program.

  wikeep                      Start the wiki
  wikeep backup <folder>      Save a full copy. Safe while the wiki is running.
  wikeep restore <folder>     Go back to a copy. What is there now is kept aside.
  wikeep upload               Send the newest copy to your cloud storage
  wikeep download <folder>    Fetch the newest copy from your cloud storage. Add a day, like 2027-01-31, for an older one.
  wikeep check                Look for damage and missing files. Add --repair to mend what can be mended.
  wikeep export <folder>      Write every page as Markdown files
  wikeep password <email>     Set a new password for someone, and turn off their two-step sign-in
  wikeep owner <email>        Make someone the owner, for when the owner is gone

Options
  --port <number>    Port to listen on (default 4600)
  --host <address>   Address to listen on (default 127.0.0.1, this computer only)
  --data <folder>    Where to keep everything (default ~/.wikeep)
  --url <address>    The address people use, such as https://wiki.example.com
  --behind-proxy     Trust the visitor address that your proxy passes on
  --wifi             Private: let people in the same Wi-Fi or office network in
  --share            Public: get a link that works from anywhere on the internet. Needs cloudflared, a free program from Cloudflare.

Each option can also be set in the environment: WIKEEP_PORT, WIKEEP_HOST,
WIKEEP_DATA, WIKEEP_URL, WIKEEP_BEHIND_PROXY, WIKEEP_MAX_UPLOAD_MB.
There are more for running it on a server, such as WIKEEP_LOG, WIKEEP_METRICS_KEY
and WIKEEP_S3_BUCKET. See https://github.com/uniqueopensource/wikeep/blob/main/docs/run.md`;

function args(argv: string[]) {
  const words: string[] = [];
  const o: Record<string, string> = {};
  const take = ['port', 'host', 'data', 'url'];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('-')) { words.push(a); continue; }
    const [k, v] = a.replace(/^--?/, '').split(/=(.*)/s) as [string, string?];
    if (take.includes(k)) { const value = v ?? argv[++i]; if (!value) stop(`--${k} needs a value.`); o[k] = value!; }
    else if (['behind-proxy', 'share', 'wifi', 'repair', 'help', 'h', 'version', 'v'].includes(k)) o[k] = '1';
    else stop(`There is no option called ${a}. Run "wikeep --help" to see them all.`);
  }
  return { words, o };
}
function stop(message: string): never { console.error(message); process.exit(1); }

const { words, o } = args(process.argv.slice(2));
if (o.help || o.h || words[0] === 'help') { console.log(HELP); process.exit(0); }
if (o.version || o.v) { console.log(VERSION); process.exit(0); }

const [major, minor] = process.versions.node.split('.').map(Number) as [number, number];
if (major < 22 || (major === 22 && minor < 16)) stop(`Wikeep needs Node.js 22.16 or newer. This is ${process.versions.node}. Get a newer one from https://nodejs.org`);

// Node prints a notice that its built-in SQLite is new. It is not useful to people running a wiki.
const warn = process.emitWarning.bind(process);
process.emitWarning = ((w: any, ...rest: any[]) => { if (!/SQLite is an experimental/.test(String(w?.message ?? w))) (warn as any)(w, ...rest); }) as typeof process.emitWarning;

const { Db, LATEST } = await import('./db.ts');
const { createApp } = await import('./app.ts');
const { Access, goodPassword, hashPassword, log } = await import('./core.ts');
const { Files, backup, checkCopy, writeTree } = await import('./files.ts');
const { claim } = await import('./lock.ts');
const { Versions } = await import('./versions.ts');
const report = await import('./report.ts');

const env = process.env;
const data = resolve(o.data ?? env.WIKEEP_DATA ?? join(homedir(), '.wikeep'));
const command = words[0] ?? 'start';
if (command === 'start' && env.WIKEEP_LOG && !['json', 'text'].includes(env.WIKEEP_LOG)) stop('WIKEEP_LOG must be json or text.');
report.speakJson(command === 'start' && env.WIKEEP_LOG === 'json');
if (!['start', 'restore', 'download'].includes(command) && !existsSync(join(data, 'wiki.db'))) stop(`There is no wiki in ${data}. Use --data to point at the right folder.`);

if (command === 'start') {
  const port = Number(o.port ?? env.WIKEEP_PORT ?? env.PORT ?? 4600);
  if (!Number.isInteger(port) || port < 0 || port > 65535) stop('The port must be a number from 0 to 65535.');
  const host = o.host ?? env.WIKEEP_HOST ?? '127.0.0.1';
  const publicUrl = o.url ?? env.WIKEEP_URL;
  if (publicUrl && !/^https?:\/\/[^/]+\/?$/.test(publicUrl)) stop('--url must look like https://wiki.example.com, with nothing after the name.');
  const upload = Number(env.WIKEEP_MAX_UPLOAD_MB ?? 50);
  if (!(upload > 0)) stop('WIKEEP_MAX_UPLOAD_MB must be a number above 0.');
  if ((o.share || o.wifi) && publicUrl) stop('Use --url without --wifi and --share. A wiki with its own address does not need them.');
  if (o.share && o.wifi) stop('Choose --wifi for your own network, or --share for the internet.');
  const letGo = await claim(data);
  if (!letGo) stop(`Another Wikeep is already using ${data}. Stop that one first, or use --data to keep a second wiki in its own folder.`);
  let db: InstanceType<typeof Db>;
  try { db = new Db(data, { say: report.info }); } catch (e) { stop((e as Error).message); }
  const app = createApp(db, { publicDir: join(dirname(fileURLToPath(import.meta.url)), 'public'), version: VERSION, publicUrl, trustProxy: !!(o['behind-proxy'] ?? env.WIKEEP_BEHIND_PROXY), maxUploadMb: upload, program: process.argv[1], reader: new URL('./reader.js', import.meta.url), metricsKey: env.WIKEEP_METRICS_KEY, logRequests: !!env.WIKEEP_LOG_REQUESTS });
  app.server.on('error', (e: NodeJS.ErrnoException) => stop(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try: wikeep --port ${port + 1}` : e.message));
  app.server.listen(port, host, () => {
    const at = app.server.address() as { port: number };
    const base = publicUrl?.replace(/\/+$/, '') ?? `http://${host === '0.0.0.0' || host === '::' || host === '127.0.0.1' ? 'localhost' : host}:${at.port}`;
    report.greet(`\n  Wikeep ${VERSION} is running.\n`, { version: VERSION, node: process.versions.node, address: base });
    if (app.needsSetup()) report.greet(`  Open this link to set it up:\n  ${base}/setup?code=${app.setupCode}\n`);
    else report.greet(`  Open ${base}\n`);
    report.greet(`  Everything is kept in ${data}\n  Press Ctrl+C to stop.\n`);
    const to = o.share ? 'internet' : o.wifi || (!publicUrl && db.setting('reach') === 'wifi') ? 'wifi' : '';
    if (to) app.setReach(to).then(
      ({ address }) => { if (address) report.greet(to === 'wifi' ? `  Others in your network can open\n  ${address}\n` : `  Public, on any network:\n  ${address}\n  Invite people in Settings, under People. The link works until you stop Wikeep.\n`, { address }); },
      (e) => report.problem(`${(e as Error).message}${to === 'internet' && !app.tunnel.found() ? ' Get it with "winget install Cloudflare.cloudflared" on Windows or "brew install cloudflared" on a Mac, open a new window, and start Wikeep again.' : ''}`));
  });

  let closing = false;
  const close = (code: number) => {
    if (closing) process.exit(code || 1);
    closing = true;
    // Saving comes first. If the rest takes too long, go anyway.
    const late = setTimeout(() => process.exit(code), 10_000);
    late.unref();
    void app.close().then(() => letGo(), (e) => report.problem('Stopping did not go as it should.', e)).finally(() => process.exit(code));
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => close(0));
  // After an error nobody expected, the safest thing is to store what people typed and start fresh. Docker and systemd start it again by themselves.
  process.on('uncaughtException', (e) => {
    report.problem('Wikeep ran into a problem and has to stop. Everything typed so far is being stored.', e);
    try { app.live.saveNow(); } catch { /* close() says so */ }
    close(1);
  });
  process.on('unhandledRejection', (e) => report.problem('Something did not work, and the wiki carries on.', e));
} else if (command === 'restore') {
  const from = resolve(words[1] ?? stop('Say which copy to go back to: wikeep restore <folder>'));
  if (!existsSync(join(from, 'wiki.db'))) stop(`There is no copy in ${from}. A copy is a folder with a wiki.db file in it.`);
  if (from === data) stop('That folder is the wiki itself, not a copy.');
  let made: ReturnType<typeof checkCopy>;
  try { made = checkCopy(from); } catch (e) { stop(`That copy cannot be used. ${(e as Error).message}`); }
  if (made.version > LATEST) stop('That copy was made by a newer version of Wikeep. Update Wikeep first.');
  const letGo = await claim(data, 2000);
  if (!letGo) stop('The wiki is running. Stop it first, then run this again.');
  const aside = join(data, `before-restore-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}`);
  const parts = ['wiki.db', 'wiki.db-wal', 'wiki.db-shm', 'files', 'plugins'];
  // Everything is copied next to the old data first, so a full disk or a power cut in the middle changes nothing.
  const next = join(data, 'restoring');
  rmSync(next, { recursive: true, force: true });
  mkdirSync(next, { recursive: true });
  try { for (const p of parts) if (existsSync(join(from, p))) cpSync(join(from, p), join(next, p), { recursive: true, preserveTimestamps: true }); } catch (e) { rmSync(next, { recursive: true, force: true }); stop(`Nothing was changed. The copy could not be read, or the disk is full. ${(e as Error).message}`); }
  if (existsSync(join(data, 'wiki.db'))) { mkdirSync(aside); for (const p of parts) if (existsSync(join(data, p))) renameSync(join(data, p), join(aside, p)); }
  for (const p of parts) if (existsSync(join(next, p))) renameSync(join(next, p), join(data, p));
  rmSync(next, { recursive: true, force: true });
  letGo();
  const about = (() => { try { return ` from ${new Date(JSON.parse(readFileSync(join(from, 'about.json'), 'utf8')).made).toLocaleString()}`; } catch { return ''; } })();
  console.log(`Done. The wiki is back to the copy${about}, with ${made.pages} pages and ${made.files.length} files.${existsSync(aside) ? `\nWhat was there before is in ${aside}` : ''}\nStart Wikeep as usual.`);
} else if (command === 'download') {
  if (!words[1]) stop('Say where to put the copy: wikeep download <folder>');
  const dir = resolve(words[1]!);
  if (existsSync(join(dir, 'wiki.db'))) stop(`${dir} already holds a wiki or a copy. Choose a new folder.`);
  const { Faraway, awayFromEnv } = await import('./away.ts');
  let from = awayFromEnv(env);
  if (!from && existsSync(join(data, 'wiki.db'))) { const db = new Db(data, { readOnly: true }); from = db.json('away', null); db.close(); }
  if (!from?.bucket) stop('Say where your copies are: set WIKEEP_S3_BUCKET, WIKEEP_S3_KEY and WIKEEP_S3_SECRET, and WIKEEP_S3_ENDPOINT if it is not at Amazon.');
  try {
    const c = await new Faraway(from!).fetch(dir, words[2], console.log);
    const made = checkCopy(dir);
    console.log(`Fetched the copy from ${new Date(c.made).toLocaleString()}, with ${made.pages} pages and ${made.files.length} files, and checked that it can be read.\nTo go back to it: wikeep restore ${dir}`);
  } catch (e) { stop((e as Error).message); }
} else {
  const db = (() => { try { return new Db(data, { update: command === 'backup' || command === 'upload' ? 'leave' : 'refuse' }); } catch (e) { return stop((e as Error).message); } })();
  try {
    if (command === 'backup') {
      if (!words[1]) stop('Say where to put the copy: wikeep backup <folder>');
      const r = backup(db, resolve(words[1]!));
      console.log(`Saved a copy of ${r.pages} pages and ${r.files} files to ${resolve(words[1]!)}, and checked that it can be read.\nTo go back to it: wikeep restore ${resolve(words[1]!)}`);
    } else if (command === 'upload') {
      const { Copies } = await import('./copies.ts');
      const copies = new Copies(db);
      if (!copies.away.on) stop('No cloud storage is set up. Do that in Settings, under Wiki.');
      const r = await copies.sendNewest(console.log);
      console.log(`Sent the copy from ${r.name}, with ${r.files} new files.`);
    } else if (command === 'export') {
      if (!words[1]) stop('Say where to put the files: wikeep export <folder>');
      const dir = resolve(words[1]!);
      mkdirSync(dir, { recursive: true });
      const files = new Files(db, new Access(db));
      let count = 0;
      const used = new Set<string>();
      for (const s of db.all<any>('SELECT id, name FROM spaces ORDER BY position')) {
        let name = s.name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').trim() || 'Space';
        if (used.has(name.toLowerCase())) name += ` ${s.id}`;
        used.add(name.toLowerCase());
        count += await writeTree(db, files, s.id, join(dir, name));
      }
      console.log(`Wrote ${count} pages to ${dir}`);
    } else if (command === 'check') {
      const problems: string[] = [];
      const say = (ok: boolean, good: string, bad: string) => { console.log(`  ${ok ? 'ok   ' : 'WRONG'} ${ok ? good : bad}`); if (!ok) problems.push(bad); };
      console.log(`Checking ${data}\n`);
      const whole = db.raw.prepare('PRAGMA integrity_check(5)').all().map((r: any) => r.integrity_check).join('. ');
      say(whole === 'ok', 'The database is whole', `The database is damaged: ${whole}. Go back to a copy with "wikeep restore".`);
      const loose = db.raw.prepare('PRAGMA foreign_key_check').all().length;
      say(!loose, 'Everything in it fits together', `${loose} entries point at something that is gone`);
      const files = new Files(db, new Access(db));
      const { spare, missing } = files.check();
      say(!missing.length, 'Every file on every page is there', `${missing.length} files are missing from the disk: ${missing.slice(0, 10).map((f) => `${f.name} on “${f.page}”`).join(', ')}${missing.length > 10 ? ' and more' : ''}. Copy them from the files folder of a backup.`);
      say(!spare.length, 'No files are left over', `${spare.length} files belong to no page${o.repair ? ' and are now removed' : '. They only take up room.'}`);
      if (o.repair && spare.length) { files.remove(spare); problems.pop(); }
      const broken = db.get<any>("SELECT 1 FROM sqlite_master WHERE name = 'packs'") ? new Versions(db).broken() : 0;
      say(!broken, 'Every old version can be read', `${broken} packs of old versions are damaged. Go back to a copy with "wikeep restore".`);
      let index = true;
      try { db.raw.exec("INSERT INTO pages_fts (pages_fts) VALUES ('integrity-check')"); } catch { index = false; }
      const [pages, found] = [db.get<any>('SELECT count(*) c FROM pages').c, db.get<any>('SELECT count(*) c FROM pages_fts_docsize').c];
      const waiting = db.get<any>('SELECT count(*) c FROM to_index').c;
      const fine = index && Math.abs(pages - found) <= waiting;
      say(fine || !!o.repair, fine ? 'Search knows every page' : 'Search did not know every page. It learns them again the next time the wiki starts.', 'Search does not know every page. Run "wikeep check --repair".');
      if (!fine && o.repair) db.tx(() => { db.raw.exec("INSERT INTO pages_fts (pages_fts) VALUES ('delete-all'); INSERT OR IGNORE INTO to_index SELECT n FROM pages"); });
      console.log(problems.length ? '' : '\nAll is well.');
      if (problems.length) process.exitCode = 1;
    } else if (command === 'owner') {
      const user = db.get<any>('SELECT id, name, email, role, disabled FROM users WHERE email = ?', words[1] ?? '');
      if (!user) stop('No one has that email address.');
      if (user.role === 'owner') stop(`${user.name} already is the owner.`);
      db.tx(() => {
        db.run("UPDATE users SET role = 'admin' WHERE role = 'owner'");
        db.run("UPDATE users SET role = 'owner', disabled = 0 WHERE id = ?", user.id);
        log(db, null, 'owner.changed', `${user.email}, on the server`);
      });
      console.log(`${user.name} is the owner now. The owner before is an admin.`);
    } else if (command === 'password') {
      const user = db.get<any>('SELECT id, email FROM users WHERE email = ?', words[1] ?? '');
      if (!user) stop('No one has that email address.');
      const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
      process.stdout.write(`New password for ${user.email}: `);
      const [line] = await Promise.race([new Promise<string[]>((r) => rl.once('line', (l) => r([l]))), new Promise<string[]>((r) => rl.once('close', () => r([''])))]);
      rl.close();
      let password = '';
      try { password = goodPassword(line); } catch (e) { stop((e as Error).message); }
      db.run('UPDATE users SET password = ?, disabled = 0, totp = NULL WHERE id = ?', await hashPassword(password), user.id);
      db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
      log(db, null, 'password.reset', user.email);
      console.log('Done. They are signed out everywhere and can sign in with the new password.');
    } else stop(`There is no command called "${command}". Run "wikeep --help" to see them all.`);
  } catch (e) { stop((e as Error).message); } finally { db.close(); }
}
