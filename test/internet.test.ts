import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import WebSocket from 'ws';
import { nearby } from '../src/server/network.ts';
import { Tunnel } from '../src/server/tunnel.ts';
import { wiki } from './helpers.ts';

const NAME = 'quiet-river-stone.trycloudflare.com';
/** Stands in for cloudflared: says what the real one says, and stays until it is stopped. */
function pretend(script: string) {
  const dir = mkdtempSync(join(tmpdir(), 'wk-cf-'));
  const file = join(dir, 'cloudflared');
  writeFileSync(file, `#!${process.execPath}\nif (process.argv[2] === '--version') { console.log('cloudflared version 1'); process.exit(0); }\n${script}`);
  chmodSync(file, 0o755);
  return { file, gone: () => rmSync(dir, { recursive: true, force: true }) };
}
const GOOD = `console.error('INF Requesting new quick Tunnel on trycloudflare.com... see https://api.trycloudflare.com');\nconsole.error('INF |  https://${NAME}  |');\nsetTimeout(() => console.error('INF Registered tunnel connection connIndex=0'), 50);\nsetInterval(() => {}, 1000);`;

describe('a link for the internet', { skip: process.platform === 'win32' }, () => {
  it('is only for the owner to open, makes links that work outside, and stops working when closed', async (t) => {
    const cf = pretend(GOOD);
    const w = await wiki({ tunnel: new Tunnel(cf.file) });
    t.after(async () => { await w.stop(); cf.gone(); });
    const admin = await w.invite('Ann', 'admin');
    for (const r of [await admin.get('/admin/reach'), await admin.put('/admin/reach', { reach: 'internet' })]) assert.equal(r.status, 403);
    assert.deepEqual((await w.owner.get('/admin/reach')).data, { reach: 'here', address: '', found: true, possible: true, always: false });
    assert.equal((await w.owner.put('/admin/reach', { reach: 'internet' })).data.address, `https://${NAME}`);
    const invite = (await w.owner.post('/invites', { role: 'member', many: true })).data.link as string;
    assert.ok(invite.startsWith(`https://${NAME}/join/`), 'even when it was made on this computer');

    const port = Number(new URL(w.base).port);
    const afar = (method: string, path: string, headers: Record<string, string>, body?: object) => new Promise<{ status: number; headers: any }>((done, fail) => {
      const r = request({ host: '127.0.0.1', port, method, path, headers: { host: NAME, 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9', 'content-type': 'application/json', ...headers } }, (res) => { res.resume(); done({ status: res.statusCode!, headers: res.headers }); });
      r.on('error', fail); r.end(body && JSON.stringify(body));
    });
    const token = invite.split('/').pop();
    // Several people join with the same link.
    let cookie = '';
    for (const name of ['Bo', 'Cy']) {
      const r = await afar('POST', `/api/invite/${token}`, { origin: `https://${NAME}` }, { name, email: `${name}@example.com`, password: w.password });
      assert.equal(r.status, 200);
      cookie = String(r.headers['set-cookie']);
      assert.match(cookie, /Secure/i);
    }
    assert.equal((await afar('POST', '/api/logout', { origin: 'https://evil.example', cookie: cookie.split(';')[0]! })).status, 403, 'other sites still cannot act for someone');
    assert.equal((await w.owner.get('/admin/health')).data.checks.some((c: any) => c.id === 'proxy'), false);
    const ips = JSON.stringify(w.db.raw.prepare("SELECT ip FROM activity WHERE action = 'person.joined'").all());
    assert.ok(ips.includes('203.0.113.9'), 'limits count each visitor on their own');

    await w.owner.put('/admin/reach', { reach: 'here' });
    assert.equal((await w.owner.get('/admin/reach')).data.address, '');
    assert.ok(!(await w.owner.post('/invites', { role: 'member' })).data.link.includes(NAME));
    assert.equal((await w.owner.post('/invites', { role: 'admin', many: true })).status, 400);
  });

  it('believes nobody who only claims to come from there', async (t) => {
    const cf = pretend(GOOD);
    const w = await wiki({ tunnel: new Tunnel(cf.file) });
    t.after(async () => { await w.stop(); cf.gone(); });
    await w.nobody.raw('/api/login', { method: 'POST', headers: { 'cf-connecting-ip': '198.51.100.7', 'content-type': 'application/json' }, body: '{"email":"x@example.com","password":"wrong wrong wrong"}' });
    assert.ok(!JSON.stringify(w.db.raw.prepare('SELECT ip FROM activity').all()).includes('198.51.100.7'));
  });

  it('says what is wrong', async (t) => {
    const w = await wiki({ tunnel: new Tunnel(join(tmpdir(), 'no-such-program')) });
    t.after(w.stop);
    assert.equal((await w.owner.get('/admin/reach')).data.found, false);
    assert.match((await w.owner.put('/admin/reach', { reach: 'internet' })).data.error, /not installed/);
    const cf = pretend("console.error('ERR failed to request quick Tunnel: no route'); process.exit(1);");
    t.after(cf.gone);
    await assert.rejects(new Tunnel(cf.file).open(1), /failed to request quick Tunnel/);
  });
});

it('opens to the own network and closes again, without a restart', { skip: process.platform === 'darwin' }, async (t) => {
  // 127.0.0.2 plays the part of this computer's address in the Wi-Fi.
  let at = ['127.0.0.2'];
  const w = await wiki({ nearby: () => at });
  t.after(w.stop);
  const port = new URL(w.base).port;
  const near = `http://127.0.0.2:${port}`;
  const answers = () => fetch(`${near}/healthz`).then((r) => r.status, () => 0);
  assert.equal(await answers(), 0);
  const now = (await w.owner.put('/admin/reach', { reach: 'wifi' })).data;
  assert.deepEqual([now.reach, now.address], ['wifi', near]);
  assert.equal(await answers(), 200);
  assert.ok((await w.owner.post('/invites', { role: 'member' })).data.link.startsWith(`${near}/join/`), 'not a link with localhost in it');
  const page = await w.page(w.owner, { title: 'Near' });
  await new Promise((done, fail) => { const s = new WebSocket(`${near.replace('http', 'ws')}/live/${page}`, { headers: { origin: near, cookie: w.owner.cookie } }); s.on('open', () => { s.close(); done(null); }); s.on('error', fail); });
  assert.equal(w.db.setting('reach'), 'wifi', 'remembered for the next start');
  await w.owner.put('/admin/reach', { reach: 'here' });
  assert.equal(await answers(), 0);
  at = [];
  assert.match((await w.owner.put('/admin/reach', { reach: 'wifi' })).data.error, /not in a network/);
  assert.equal((await w.owner.put('/admin/reach', { reach: 'moon' })).status, 400);
});
it('finds the address in the Wi-Fi and not that of other programs', () => {
  const a = (address: string, internal = false) => [{ address, family: 'IPv4', internal }] as any;
  assert.deepEqual(nearby({ 'vEthernet (WSL)': a('172.20.0.1'), Ethernet: a('192.168.1.9'), 'Wi-Fi': a('192.168.1.5'), lo: a('127.0.0.1', true), docker0: a('172.17.0.1'), ppp: a('203.0.113.4') }), ['192.168.1.5', '192.168.1.9']);
});

it('sends news over a socket too, only to people who are signed in', async (t) => {
  const w = await wiki();
  t.after(w.stop);
  const open = (headers: Record<string, string>) => new WebSocket(`${w.base.replace('http', 'ws')}/api/stream`, { headers });
  for (const headers of [{ origin: w.base }, { origin: 'https://evil.example', cookie: w.owner.cookie }]) await assert.rejects(new Promise((done, fail) => { const s = open(headers as any); s.on('open', done); s.on('error', fail); }));
  const s = open({ origin: w.base, cookie: w.owner.cookie });
  await new Promise((r) => s.on('open', r));
  const heard = new Promise<string>((r) => s.on('message', (m) => { if (String(m).includes('"tree"')) r(String(m)); }));
  await w.page(w.owner, { title: 'Fresh news' });
  assert.match(await heard, /^data: .*Fresh news/m);
  const closed = new Promise((r) => s.on('close', r));
  await w.owner.post('/logout');
  await closed;
});
