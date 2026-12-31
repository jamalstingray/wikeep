import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { strToU8, zipSync } from 'fflate';
import { Db, LATEST, MIGRATIONS } from '../src/server/db.ts';
import { createApp } from '../src/server/app.ts';
import { claim } from '../src/server/lock.ts';
import { Typist, until, wiki } from './helpers.ts';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('never losing or repeating words', () => {
  it('keeps the text as it is when a tab loses its connection and comes back', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const page = await w.page(w.owner, { body: 'Hello there' });
    const tab = new Typist(w.base, page, w.owner.cookie);
    await tab.ready;
    // Nobody has typed yet, and nobody else has the page open.
    tab.stop();
    await tab.closed;
    await pause(50);
    tab.connect(w.base);
    await tab.ready;
    await pause(50);
    assert.equal(tab.text.toString(), 'Hello there');
    tab.text.insert(5, ' over');
    await until(async () => (await w.owner.get(`/pages/${page}`)).data.body === 'Hello over there', 'the edit to arrive once');
    tab.stop();
  });

  it('keeps typing in memory while the disk is full, says so, and stores it when there is room again', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const page = await w.page(w.owner, { body: 'Here' });
    const tab = new Typist(w.base, page, w.owner.cookie);
    await tab.ready;
    const { page_count } = w.db.raw.prepare('PRAGMA page_count').get() as any;
    w.db.raw.exec(`PRAGMA max_page_count = ${page_count + 1}`);
    const quiet = t.mock.method(console, 'error', () => {});
    tab.text.insert(4, ` is a lot of text. ${'word '.repeat(60_000)}`);
    await until(() => tab.trouble, 'the tab to be told');
    assert.equal(tab.saved, 0);
    assert.equal((await w.nobody.raw('/healthz')).status, 200);
    assert.deepEqual(await (await w.nobody.raw('/healthz')).json(), { ok: true, saving: false });
    // Whoever changes a page some other way is told, and the page does not pretend to have changed.
    const other = await w.owner.put(`/pages/${page}/body`, { body: 'x'.repeat(400_000) });
    assert.equal(other.status, 507);
    assert.match(other.data.error, /disk may be full/);
    assert.match(tab.text.toString(), /^Here is a lot of text/);
    // Everyone leaves. The words must survive that too.
    tab.stop();
    await tab.closed;
    w.db.raw.exec('PRAGMA max_page_count = 1000000');
    await until(async () => /^Here is a lot of text\. (word ){60000}$/.test((w.db.get<any>('SELECT x.body FROM pages p JOIN texts x ON x.n = p.n WHERE p.id = ?', page)).body), 'the words to be stored', 8000);
    assert.deepEqual(await (await w.nobody.raw('/healthz')).json(), { ok: true });
    quiet.mock.restore();
  });

  it('does not let one page that cannot be stored hold up the others', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const [bad, good] = [await w.page(w.owner), await w.page(w.owner)];
    const { n } = w.db.get<any>('SELECT n FROM pages WHERE id = ?', bad)!;
    w.db.raw.exec(`CREATE TRIGGER broken BEFORE UPDATE OF body ON texts WHEN new.n = ${n} BEGIN SELECT RAISE(ABORT, 'broken'); END`);
    t.mock.method(console, 'error', () => {});
    const tabs = [bad, good].map((p) => new Typist(w.base, p, w.owner.cookie));
    await Promise.all(tabs.map((x) => x.ready));
    for (const x of tabs) x.text.insert(0, 'words');
    await until(() => tabs[1]!.saved > 0, 'the good page to be stored');
    assert.equal(tabs[0]!.saved, 0);
    w.db.raw.exec('DROP TRIGGER broken');
    await until(() => tabs[0]!.saved > 0, 'the other one to be stored later', 8000);
    tabs.forEach((x) => x.stop());
  });

  it('never writes a deleted page over a new one', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const old = await w.page(w.owner, { body: 'old' });
    const tab = new Typist(w.base, old, w.owner.cookie);
    await tab.ready;
    // The page goes away while words are still on their way to the disk, and the new page gets its row number.
    tab.text.insert(0, 'late words ');
    await pause(20);
    w.db.run('DELETE FROM pages WHERE id = ?', old);
    const fresh = await w.page(w.owner, { body: 'new' });
    await pause(700);
    assert.equal((await w.owner.get(`/pages/${fresh}`)).data.body, 'new');
    tab.stop();
  });
});

describe('history', () => {
  it('makes one version when two people type at the same time, with both names on it', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const sam = await w.invite('Sam Lee');
    const page = await w.page(w.owner, { body: '' });
    const [a, b] = [new Typist(w.base, page, w.owner.cookie), new Typist(w.base, page, sam.cookie)];
    await Promise.all([a.ready, b.ready]);
    for (let i = 0; i < 6; i++) { a.text.insert(0, 'a'); await pause(250); b.text.insert(b.text.length, 'b'); await pause(250); }
    await until(async () => (await w.owner.get(`/pages/${page}`)).data.body === 'aaaaaabbbbbb', 'all letters');
    await pause(500);
    const h = (await w.owner.get(`/pages/${page}/history`)).data;
    assert.equal(h.length, 1, JSON.stringify(h));
    assert.deepEqual([h[0].who.name, ...h[0].with.map((p: any) => p.name)], ['Olga Owner', 'Sam Lee']);
    // Someone who comes back later gets a version of their own.
    w.db.raw.exec('UPDATE revisions SET saved_at = saved_at - 60000, started_at = started_at - 60000');
    const mia = await w.invite('Mia');
    const c = new Typist(w.base, page, mia.cookie);
    await c.ready;
    c.text.insert(0, 'c');
    await until(async () => (await w.owner.get(`/pages/${page}/history`)).data.length === 2, 'a second version');
    for (const x of [a, b, c]) x.stop();
  });
});

describe('names in comments', () => {
  it('tells the person who was named, and not someone whose name starts the same', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const people = { sam: await w.invite('Sam'), samuel: await w.invite('Samuel'), lee: await w.invite('Sam Lee', 'member', 'lee@example.com') };
    const page = await w.page(w.owner);
    const told = async (body: string) => {
      w.db.raw.exec('DELETE FROM notices');
      await w.owner.post(`/pages/${page}/comments`, { body });
      return w.db.raw.prepare('SELECT u.name FROM notices n JOIN users u ON u.id = n.user_id ORDER BY u.name').all().map((x: any) => x.name);
    };
    assert.deepEqual(await told('@Samuel please look'), ['Samuel']);
    assert.deepEqual(await told('@sam please look'), ['Sam']);
    assert.deepEqual(await told('Ask @Sam Lee, or @Samuel.'), ['Sam Lee', 'Samuel']);
    assert.deepEqual(await told('@Samantha and sam@Samples.example'), []);
    void people;
  });
});

describe('updates', () => {
  /** A wiki as the first versions left it. */
  const old = (dir: string) => {
    const db = new DatabaseSync(join(dir, 'wiki.db'));
    for (const m of MIGRATIONS.slice(0, 2)) db.exec(m);
    db.exec(`PRAGMA user_version = 2;
      INSERT INTO settings VALUES ('team', 'Old team');
      INSERT INTO users (id, email, name, password, role, color, created_at) VALUES ('u1', 'o@example.com', 'Olga', 'none', 'owner', '#000000', 1);
      INSERT INTO spaces (id, name, created_at) VALUES ('s1', 'Team', 1);
      INSERT INTO space_members VALUES ('s1', 'u1', 'manage');
      INSERT INTO pages (id, space_id, position, title, body, created_by, updated_by, created_at, updated_at) VALUES ('aaaaaaaaaa', 's1', 1, 'Holidays', 'We get 30 days. See [this](/p/bbbbbbbbbb) and [[Nowhere]].', 'u1', 'u1', 1, 1), ('bbbbbbbbbb', 's1', 2, '会议', '', 'u1', 'u1', 1, 1), ('cccccccccc', 's1', 3, 'Gone soon', '', 'u1', 'u1', 1, 1);
      INSERT INTO links VALUES ('aaaaaaaaaa', 'bbbbbbbbbb', NULL), ('aaaaaaaaaa', 'zzzzzzzzzz', NULL), ('aaaaaaaaaa', NULL, 'Nowhere');
      INSERT INTO files VALUES ('ffffffffffffffff', 'bbbbbbbbbb', 'budget-2020.xlsx', 'application/octet-stream', 1, 'u1', 1);
      UPDATE pages SET body = 'Un the\u0301' WHERE id = 'cccccccccc';
      INSERT INTO files VALUES ('gggggggggggggggg', 'cccccccccc', 'cafe\u0301.txt', 'text/plain', 1, 'u1', 1);
      INSERT INTO comments (id, page_id, user_id, body, created_at) VALUES ('c1', 'aaaaaaaaaa', 'u1', 'Really?', 1);`);
    db.close();
  };
  it('brings data from the first versions along, after setting a copy aside', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'wk-old-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    new Db(dir).close(); // makes the folders
    for (const f of ['wiki.db', 'wiki.db-wal', 'wiki.db-shm']) rmSync(join(dir, f), { force: true });
    old(dir);
    assert.throws(() => new Db(dir, { update: 'refuse' }), /Start this version once/);
    const said: string[] = [];
    const db = new Db(dir, { say: (s) => said.push(s) });
    assert.match(said.join(), /A copy of how it was is kept in/);
    const copies = readdirSync(join(dir, 'backups', 'before-updates'));
    assert.equal(copies.length, 1);
    const before = new DatabaseSync(join(dir, 'backups', 'before-updates', copies[0]!));
    assert.equal((before.prepare("SELECT body FROM pages WHERE id = 'aaaaaaaaaa'").get() as any).body.slice(0, 15), 'We get 30 days.');
    before.close();
    assert.equal((db.raw.prepare('PRAGMA user_version').get() as any).user_version, LATEST);
    assert.deepEqual(db.raw.prepare('PRAGMA foreign_key_check').all(), []);
    const app = createApp(db, { publicDir: join(dir, 'none'), version: 'test' });
    const actor = { user: { id: 'u1', email: '', name: 'Olga', role: 'owner' as const, color: '', disabled: 0, created_at: 1 }, via: 'web' as const, scope: 'full' as const };
    assert.equal(app.pages.read(actor, 'aaaaaaaaaa').body, 'We get 30 days. See [this](/p/bbbbbbbbbb) and [[Nowhere]].');
    assert.deepEqual(app.pages.search(actor, '30 days').map((r) => r.title), ['Holidays']);
    assert.deepEqual(app.pages.search(actor, '会议').map((r) => r.title), ['会议']);
    assert.deepEqual(app.pages.search(actor, 'budget').map((r) => [r.title, r.file]), [['会议', 'budget-2020.xlsx']]);
    assert.deepEqual(app.pages.care(actor).broken.map((b) => b.missing.sort()), [['Nowhere', 'a deleted page']]);
    assert.equal(app.pages.comments(actor, 'aaaaaaaaaa').length, 1);
    app.pages.finder.catchUp(Infinity);
    assert.deepEqual(app.pages.search(actor, 'café').map((r) => [r.id, r.file]), [['cccccccccc', 'cafe\u0301.txt']]);
    assert.deepEqual(app.pages.search(actor, 'thé').map((r) => r.id), ['cccccccccc']);
    assert.equal(app.pages.read(actor, 'cccccccccc').body, 'Un the\u0301');
    app.pages.finder.start();
    assert.equal(db.get('SELECT 1 FROM to_index LIMIT 1'), undefined);
    await app.close();
    // Starting again changes nothing more.
    const again: string[] = [];
    new Db(dir, { say: (s) => again.push(s) }).close();
    assert.deepEqual(again, []);
  });
  it('leaves everything as it was when the update cannot be finished', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'wk-old-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    new Db(dir).close();
    for (const f of ['wiki.db', 'wiki.db-wal', 'wiki.db-shm']) rmSync(join(dir, f), { force: true });
    old(dir);
    const db = new DatabaseSync(join(dir, 'wiki.db'));
    db.exec('CREATE TABLE texts (surprise)'); // something the update does not expect
    db.close();
    assert.throws(() => new Db(dir), /already exists/);
    const after = new DatabaseSync(join(dir, 'wiki.db'));
    assert.equal((after.prepare('PRAGMA user_version').get() as any).user_version, 2);
    assert.equal((after.prepare("SELECT title FROM pages WHERE id = 'aaaaaaaaaa'").get() as any).title, 'Holidays');
    assert.equal((after.prepare("SELECT count(*) c FROM pages_fts WHERE pages_fts MATCH '\"days\"'").get() as any).c, 1);
    after.close();
  });
  it('lets one program at a time use a data folder', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'wk-lock-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const letGo = await claim(dir, 0);
    assert.ok(letGo);
    assert.equal(await claim(dir, 300), null);
    letGo();
    const next = await claim(dir, 0);
    assert.ok(next);
    next();
  });
});

describe('large jobs', () => {
  it('imports thousands of pages without making anyone wait, and shows them all at once', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const files = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`Notes/${i % 30}/${i}.md`, strToU8(`# Note ${i}\n\nSee [[${(i + 1) % 3000}]]. ${'Some words to fill the page. '.repeat(20)}`)]));
    const zip = zipSync(files, { level: 1 });
    const before = (await w.owner.get(`/spaces/${w.team}/tree`)).data.length;
    const { data: { job } } = await w.owner.raw(`/api/spaces/${w.team}/import?later`, { method: 'POST', body: zip as Uint8Array<ArrayBuffer> }).then(async (r) => ({ data: await r.json() as any }));
    let slowest = 0;
    let state: any;
    const sizes = new Set<number>();
    do {
      const began = performance.now();
      sizes.add((await w.owner.get(`/spaces/${w.team}/tree`)).data.length);
      slowest = Math.max(slowest, performance.now() - began);
      state = (await w.owner.get(`/jobs/${job}`)).data;
      assert.ok(state.done <= state.total);
    } while (!state.ended);
    assert.deepEqual(state.result, { pages: 3030, files: 0, skipped: [] });
    assert.ok([...sizes].every((s) => s === before || s === before + 3030), `half an import was visible: ${[...sizes]}`);
    assert.ok(slowest < 1000, `someone waited ${Math.round(slowest)} ms`);
    // Search learns them in the background.
    await until(async () => (await w.owner.get(`/search?q=${encodeURIComponent('Note 2999')}`)).data.length > 0, 'search to know the last page', 15_000);
    const other = await w.invite('Sam');
    assert.equal((await other.get(`/jobs/${job}`)).status, 404);
  });
  it('clears away an import that was cut off', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const into = w.app.pages.beginBatch({ user: (await w.owner.get('/me')).data.user, via: 'import', scope: 'full' }, 'import test', w.team, null);
    into.add({ id: 'halfhalfha', parent: null, title: 'Half', icon: '', tags: ['x'] });
    into.fill('halfhalfha', 'Half', 'text');
    assert.equal((await w.owner.get('/pages/halfhalfha')).data.trashedAt > 0, true);
    assert.ok(!(await w.owner.get(`/spaces/${w.team}/tree`)).data.some((p: any) => p.id === 'halfhalfha'));
    assert.ok(!(await w.owner.get(`/spaces/${w.team}/trash`)).data.some((p: any) => p.id === 'halfhalfha'));
    w.app.pages.dropBatch(); // what happens at every start
    assert.equal((await w.owner.get('/pages/halfhalfha')).status, 404);
  });
  it('leaves nothing behind when an import fails halfway', async (t) => {
    const w = await wiki();
    t.after(w.stop);
    const rows = (table: string) => (w.db.raw.prepare(`SELECT count(*) c FROM ${table}`).get() as any).c;
    const count = () => [rows('pages'), rows('files'), rows('revisions'), readdirSync(join(w.dir, 'files')).length, readdirSync(join(w.dir, 'tmp')).length];
    const was = count();
    const zip = zipSync({ 'a.md': strToU8('![x](pic.png)'), 'pic.png': strToU8('picture'), 'b.md': strToU8('hello') }, { level: 0 });
    w.db.raw.exec("CREATE TRIGGER broken BEFORE INSERT ON texts WHEN new.body = 'hello' BEGIN SELECT RAISE(ABORT, 'broken'); END");
    t.mock.method(console, 'error', () => {});
    assert.equal((await w.owner.raw(`/api/spaces/${w.team}/import`, { method: 'POST', body: zip as Uint8Array<ArrayBuffer> })).status, 500);
    assert.deepEqual(count(), was);
  });
  it('writes an upload to disk as it comes in, and keeps nothing of one that is too large or cut off', async (t) => {
    const w = await wiki({ maxUploadMb: 1 });
    t.after(w.stop);
    const page = await w.page(w.owner);
    const send = (body: any, more: object = {}) => w.owner.raw(`/api/pages/${page}/files?name=a.bin`, { method: 'POST', body, ...more });
    assert.equal((await send(Buffer.alloc(900_000, 1))).status, 200);
    assert.equal((await send(Buffer.alloc(1_100_000))).status, 413);
    assert.equal((await send(new Uint8Array())).status, 400);
    // No length is given up front, so it can only be noticed on the way.
    const endless = new ReadableStream({ async pull(c) { c.enqueue(new Uint8Array(200_000)); await pause(1); } });
    await send(endless, { duplex: 'half' }).then((r) => assert.equal(r.status, 413), () => {});
    const stop = new AbortController();
    const slow = new ReadableStream({ async pull(c) { c.enqueue(new Uint8Array(1000)); await pause(20); } });
    setTimeout(() => stop.abort(), 100);
    await assert.rejects(send(slow, { duplex: 'half', signal: stop.signal }));
    await until(() => readdirSync(join(w.dir, 'files')).length === 1, 'the pieces to be cleared away');
    assert.ok(existsSync(join(w.dir, 'files')));
  });
});
