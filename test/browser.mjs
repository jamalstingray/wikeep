// Runs the finished build in a real browser, as two people. Needs Chromium: set CHROMIUM=/path or install Google Chrome.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { chromium } from 'playwright-core';

const data = mkdtempSync(join(tmpdir(), 'wk-browser-'));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
let out = '';
const run = () => { out = ''; const p = spawn(process.execPath, ['dist/wikeep.js', '--port', '4699', '--data', data], { stdio: ['ignore', 'pipe', 'inherit'] }); p.stdout.on('data', (d) => { out += d; }); return p; };
const wait = async (ok, what, ms = 10_000) => { const end = Date.now() + ms; while (!(await ok())) { if (Date.now() > end) throw new Error(`Timed out: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
let server = run();
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chrome' });
const problems = [];
const person = async (opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1380, height: 860 }, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`error: ${e.stack ?? e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|404|409|ERR_CONNECTION|ERR_NETWORK|WebSocket|ERR_EMPTY|ERR_INCOMPLETE_CHUNKED|unload is not allowed/.test(m.text())) problems.push(`console: ${m.text()}`); });
  return page;
};
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
const steps = [];
const others = [];
const step = async (name, fn) => { const t = Date.now(); await fn(); steps.push(name); console.log(`  ok  ${name} (${Date.now() - t} ms)`); };

try {
  await wait(() => /setup\?code=/.test(out), 'server start');
  const link = /http:\S+setup\?code=\S+/.exec(out)[0];
  const olga = await person();
  const base = 'http://localhost:4699';
  let shared;

  await step('sets up a new wiki', async () => {
    await olga.goto(link);
    await shot(olga, 'setup');
    await olga.getByLabel('Team name').fill('Northwind');
    await olga.getByLabel('Your name').fill('Olga Moreau');
    await olga.getByLabel('Email').fill('olga@example.com');
    await olga.getByLabel('Password').fill('correct horse battery');
    await olga.getByRole('button', { name: 'Create the wiki' }).click();
    await olga.getByRole('heading', { name: /Everything Northwind/ }).waitFor();
    await olga.getByRole('link', { name: 'Writing a page' }).first().waitFor();
  });
  await step('shows a page with code, a table and a diagram', async () => {
    await olga.locator('.side').getByRole('link', { name: 'Writing a page' }).click();
    await olga.locator('.mermaid-box svg').waitFor();
    await olga.locator('.hljs-keyword').first().waitFor();
    assert.equal(await olga.locator('.prose table tbody tr').count(), 4);
    await shot(olga, 'page');
  });
  await step('formats selected text with the keyboard and the mouse', async () => {
    await olga.getByRole('button', { name: 'Add a page to Team' }).click({ force: true });
    await olga.getByLabel('Page title').fill('Release checklist');
    await olga.getByLabel('Page title').press('Enter');
    const editor = olga.locator('.cm-content');
    await editor.click();
    const tabMode = process.platform === 'darwin' ? 'Shift+Alt+m' : 'Control+m'; // Let Tab move focus instead of indenting in CodeMirror.
    await olga.keyboard.press(tabMode);
    const toolbar = olga.getByRole('toolbar', { name: 'Text style' });
    const tools = [['Bold', '**word**'], ['Italic', '*word*'], ['Strikethrough', '~~word~~'], ['Code', '`word`'], ['Link', '[word](https://)']];
    for (const action of ['Enter', 'Space', 'click']) {
      for (const [i, [name, expected]] of tools.entries()) {
        await olga.keyboard.insertText('word');
        await olga.keyboard.press('ControlOrMeta+a');
        const button = toolbar.getByRole('button', { name });
        await button.waitFor();
        if (action === 'click') await button.click();
        else {
          for (let n = 0; n <= i; n++) await olga.keyboard.press('Tab');
          assert.ok(await button.evaluate((el) => el === document.activeElement), name);
          await olga.keyboard.press(action);
        }
        await wait(async () => await editor.textContent() === expected, `${name} via ${action}`);
        assert.equal(await olga.evaluate(() => getSelection().toString()), name === 'Link' ? 'https://' : 'word');
        await olga.keyboard.press('ControlOrMeta+a');
        await olga.keyboard.press('Backspace');
      }
    }
    await olga.keyboard.press(tabMode);
  });
  await step('writes a page, and it saves by itself', async () => {
    await olga.keyboard.type('Read this **before** every release.\n\n');
    await olga.keyboard.type('/task');
    await olga.locator('.cm-tooltip-autocomplete').waitFor();
    await olga.waitForTimeout(150);
    await olga.keyboard.press('Enter');
    await olga.keyboard.type('Tests pass\nChangelog written');
    await olga.keyboard.press('Enter');
    await olga.keyboard.press('Enter');
    await olga.keyboard.type('See [[Writ');
    await olga.locator('.cm-tooltip-autocomplete li', { hasText: 'Writing a page' }).waitFor();
    await olga.waitForTimeout(150);
    await olga.keyboard.press('Enter');
    await olga.locator('.status.saved').waitFor();
    assert.equal(await olga.locator('.cm-tick').count(), 2);
    const typed = await olga.evaluate(() => fetch(`/api/pages/${location.pathname.split('/')[2]}`).then((r) => r.json()));
    assert.match(typed.body, /^Read this \*\*before\*\* every release\.\n\n- \[ \] Tests pass\n- \[ \] Changelog written\n\nSee \[Writing a page\]\(\/p\/\w+\)/);
    await shot(olga, 'editor');
  });
  const url = new URL(olga.url()).pathname;
  const mia = await person();
  await step('invites a second person', async () => {
    await olga.goto(`${base}/settings/people`);
    await olga.getByRole('button', { name: 'Create invite' }).click();
    const invite = await olga.getByLabel('Text to copy').inputValue();
    await mia.goto(invite);
    await mia.getByLabel('Your name').fill('Mia Tanaka');
    await mia.getByLabel('Email').fill('mia@example.com');
    await mia.getByLabel('Password').fill('correct horse battery');
    await mia.getByRole('button', { name: 'Join' }).click();
    await mia.getByRole('heading', { name: /Everything Northwind/ }).waitFor();
    await shot(mia, 'home');
  });
  await step('lets two people write on one page and see each other', async () => {
    await olga.goto(`${base}${url}?edit`);
    await mia.goto(`${base}${url}?edit`);
    await Promise.all([olga.locator('.cm-content').waitFor(), mia.locator('.cm-content').waitFor()]);
    await mia.locator('.cm-content').click();
    await mia.keyboard.press('Control+End');
    await mia.keyboard.type('\nMia was here');
    await olga.locator('.cm-line', { hasText: 'Mia was here' }).waitFor();
    await olga.locator('.cm-ySelectionInfo', { hasText: 'Mia Tanaka' }).waitFor({ state: 'attached' });
    await olga.locator('.cm-line', { hasText: 'Read this' }).click();
    await olga.keyboard.press('End');
    await olga.keyboard.type(' Always.');
    await mia.locator('.cm-line', { hasText: 'Always.' }).waitFor();
    await olga.locator('.avatars .avatar').first().waitFor();
    await shot(olga, 'together');
  });
  await step('keeps typed words when the server is killed, and sends them when it is back', async () => {
    const gone = new Promise((r) => server.once('exit', r));
    server.kill('SIGKILL');
    await gone;
    await olga.locator('.status.offline').waitFor();
    await olga.keyboard.type(' Typed while offline.');
    server = run();
    await wait(() => /is running/.test(out), 'server restart');
    await olga.locator('.status.saved').waitFor({ timeout: 15_000 });
    await mia.locator('.cm-line', { hasText: 'Typed while offline.' }).waitFor({ timeout: 15_000 });
    assert.ok(!/setup\?code/.test(out), 'the wiki survived');
    const body = await olga.evaluate((id) => fetch(`/api/pages/${id}`).then((r) => r.json()).then((p) => p.body), url.split('/')[2]);
    assert.ok(body.includes('Always. Typed while offline.') && body.includes('Mia was here'), body);
    assert.equal(body.split('Always.').length, 2, 'nothing is doubled');
  });
  await step('stamps a page as correct', async () => {
    await olga.getByRole('button', { name: 'Done' }).click();
    await olga.getByRole('button', { name: 'Set up checks' }).click();
    await olga.getByLabel('Who looks after it').selectOption({ label: 'Mia Tanaka' });
    await olga.getByLabel('How often to check it').selectOption({ label: 'Every 3 months' });
    await olga.getByRole('button', { name: 'Save' }).click();
    await olga.getByText('Mia Tanaka looks after this').waitFor();
    await olga.getByRole('button', { name: 'Still correct' }).click();
    await olga.locator('.stamp').waitFor();
    await shot(olga, 'stamped');
  });
  await step('adds two tags to a page and keeps both after a reload', async () => {
    await olga.getByRole('button', { name: 'Add tag' }).click();
    await olga.getByLabel('New tag').fill('release');
    await olga.getByLabel('New tag').press('Enter');
    await olga.locator('.tags .tag', { hasText: '#release' }).waitFor();
    await olga.getByRole('button', { name: 'Add tag' }).click();
    await olga.getByLabel('New tag').fill('ops');
    await olga.getByLabel('New tag').press('Enter');
    await olga.locator('.tags .tag', { hasText: '#ops' }).waitFor();
    assert.equal(await olga.locator('.tags .tag', { hasText: '#release' }).count(), 1);
    await olga.reload();
    await olga.locator('.tags').waitFor();
    assert.deepEqual((await olga.locator('.tags .tag').allTextContents()).sort(), ['#ops', '#release']);
  });
  await step('comments on selected words', async () => {
    await mia.getByRole('button', { name: 'Done' }).click();
    for (const action of ['Enter', 'Space', 'click']) {
      await mia.locator('.selectable .prose').getByText('before', { exact: true }).dblclick();
      const comment = mia.locator('.bubble.one');
      await comment.waitFor();
      if (action === 'click') await comment.click();
      else await comment.press(action);
      await comment.waitFor({ state: 'hidden' });
      assert.equal(await mia.locator('.say blockquote').textContent(), 'before');
      if (action !== 'click') await mia.getByRole('button', { name: 'Remove quote' }).click();
    }
    await mia.getByRole('textbox', { name: 'Comment' }).fill('Is this right, @Olga Moreau?');
    await mia.getByRole('button', { name: 'Comment', exact: true }).click();
    await mia.locator('.thread').waitFor();
    await olga.locator('.side-link .badge').waitFor();
    await shot(mia, 'comments');
  });
  await step('reviews an edit suggested by AI', async () => {
    const id = url.split('/')[2];
    await olga.evaluate(async (page) => {
      const post = (p, body, h = {}) => fetch(p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }).then((r) => r.json());
      const { key } = await post('/api/keys', { name: 'Test', scope: 'suggest' });
      window.answer = await fetch('/mcp', { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'edit_page', arguments: { page_id: page, edits: [{ find: 'Tests pass', replace: 'All tests pass on the release branch' }], note: 'Say which branch' } } }) }).then((r) => r.json());
    }, id);
    await olga.getByRole('button', { name: '1 suggested edit' }).click();
    await olga.locator('.suggestion ins').first().waitFor();
    await shot(olga, 'suggestion');
    await olga.getByRole('button', { name: 'Accept' }).click();
    await olga.locator('.prose', { hasText: 'All tests pass on the release branch' }).waitFor();
  });
  await step('ticks a task without opening the editor', async () => {
    await olga.locator('.prose li.task input').first().check();
    await wait(() => olga.evaluate((id) => fetch(`/api/pages/${id}`).then((r) => r.json()).then((p) => p.body.includes('- [x] All tests pass')), url.split('/')[2]), 'tick stored');
    await olga.locator('.prose li.task input').first().uncheck();
    await wait(() => olga.evaluate((id) => fetch(`/api/pages/${id}`).then((r) => r.json()).then((p) => p.body.includes('- [ ] All tests pass')), url.split('/')[2]), 'untick stored');
  });
  await step('shows history and goes back', async () => {
    await olga.getByRole('button', { name: 'History' }).click();
    await olga.locator('.panel .row', { hasText: 'Accepted a suggestion' }).click();
    await olga.locator('.diff').waitFor();
    await shot(olga, 'history');
    await olga.getByRole('button', { name: 'Close' }).last().click();
    await olga.locator('.panel .row').last().click();
    await olga.locator('.diff').waitFor();
    await olga.getByRole('button', { name: 'Go back to this version' }).click();
    await olga.locator('.paper .prose', { hasText: 'All tests pass on the release branch' }).waitFor({ state: 'detached' });
  });
  await step('searches as you type', async () => {
    await olga.keyboard.press('Control+k');
    await olga.getByRole('combobox', { name: 'Search pages' }).fill('changelog');
    await olga.locator('.palette mark').first().waitFor();
    await shot(olga, 'search');
    await olga.keyboard.press('Enter');
    await olga.getByRole('heading', { name: 'Release checklist' }).waitFor();
  });
  await step('uploads a picture by pasting', async () => {
    await olga.getByRole('button', { name: 'Edit', exact: true }).click();
    await olga.locator('.cm-content').waitFor();
    await olga.locator('.cm-content').click();
    await olga.keyboard.press('Control+End');
    await olga.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 300; c.height = 90; const g = c.getContext('2d'); g.fillStyle = '#f0b429'; g.fillRect(0, 0, 300, 90);
      const blob = await new Promise((r) => c.toBlob(r));
      const d = new DataTransfer(); d.items.add(new File([blob], 'image.png', { type: 'image/png' }));
      document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    });
    await olga.locator('.cm-content').getByText('picture-').or(olga.locator('.cm-img')).first().waitFor();
    await olga.locator('.status.saved').waitFor();
    await olga.getByRole('button', { name: 'Done' }).click();
    await wait(() => olga.evaluate(() => (document.querySelector('.prose img')?.naturalWidth ?? 0) === 300), 'picture shows');
  });
  await step('never runs code that someone puts in a page', async () => {
    await olga.evaluate(async (id) => fetch(`/api/pages/${id}/body`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: '<img src=x onerror="window.bad=1"><script>window.bad=2</script><svg onload="window.bad=3"></svg>\n\n[click](javascript:window.bad=4) <a href="javascript:window.bad=5">x</a>\n\n```mermaid\nflowchart LR\n  A["<img src=x onerror=window.bad=6>"] --> B\n  click B "javascript:window.bad=7"\n```\n\n$\\href{javascript:window.bad=8}{x}$\n\n<iframe src="javascript:parent.bad=9"></iframe><form action="https://evil.example"><button>Go</button></form>' }) }), url.split('/')[2]);
    await olga.locator('.mermaid-box svg').waitFor();
    for (const a of await olga.locator('.prose a').all()) await a.click({ timeout: 500, force: true, noWaitAfter: true }).catch(() => {});
    await olga.waitForTimeout(400);
    assert.equal(await olga.evaluate(() => window.bad), undefined);
    assert.equal(await olga.locator('.prose :is(script, iframe, form, button:not(.copy))').count(), 0);
    problems.splice(0, problems.length, ...problems.filter((p) => !/Content Security Policy|Refused to/.test(p)));
  });
  await step('shares a page with someone outside', async () => {
    await olga.goto(`${base}/`);
    await olga.locator('.side').getByRole('link', { name: 'Keeping pages true' }).click();
    await olga.getByRole('button', { name: 'Share' }).click();
    await olga.getByRole('button', { name: 'Create public link' }).click();
    shared = await olga.getByLabel('Text to copy').nth(1).inputValue();
    await shot(olga, 'share');
    const outside = await person();
    await outside.goto(shared);
    await outside.getByRole('heading', { name: 'Keeping pages true' }).waitFor();
    await shot(outside, 'public');
    await outside.goto(`${base}/`);
    await outside.getByRole('heading', { name: /Sign in to Northwind/ }).waitFor();
  });
  await step('drags a page inside another', async () => {
    await olga.goto(`${base}/`);
    const side = olga.locator('.side');
    await side.locator('.leaf', { hasText: 'Working with AI' }).dragTo(side.locator('.leaf', { hasText: 'Writing a page' }), { targetPosition: { x: 80, y: 20 } });
    await side.locator('li li .leaf', { hasText: 'Working with AI' }).waitFor();
  });
  await step('sorts pages with the keyboard alone, and says where they are now', async () => {
    await olga.goto(`${base}/`);
    const top = async () => (await olga.locator('.side .space > ul > li > .leaf .name').allInnerTexts());
    await olga.locator('.side .leaf', { hasText: 'Meeting notes' }).waitFor();
    const was = await top();
    const more = olga.getByRole('button', { name: 'More for Meeting notes' });
    const choose = async (name) => {
      await olga.keyboard.press('Enter');
      const item = olga.getByRole('menuitem', { name, exact: true });
      await item.waitFor();
      for (let i = 0; i < 9 && !(await item.evaluate((el) => el === document.activeElement)); i++) await olga.keyboard.press('ArrowDown');
      await olga.keyboard.press('Enter');
    };
    const swapped = (list, a, b) => list.map((x) => (x === a ? b : x === b ? a : x));
    const at = was.indexOf('Meeting notes');
    await more.focus();
    await choose('Move up');
    const said = olga.locator('[role=status]', { hasText: /“Meeting notes” is now number \d of \d/ });
    await said.waitFor();
    await wait(() => more.evaluate((el) => el === document.activeElement), 'the focus to come back');
    assert.deepEqual(await top(), swapped(was, was[at - 1], 'Meeting notes'));
    await shot(olga, 'move-up');
    await choose('Move down');
    await wait(async () => (await top()).join() === was.join(), 'the old order');
    await wait(() => more.evaluate((el) => el === document.activeElement), 'the focus to come back');
    await olga.reload();
    await olga.locator('.side .leaf', { hasText: 'Meeting notes' }).waitFor();
    assert.deepEqual(await top(), was, 'and the server knows');
    // The first page cannot go up, and the last one cannot go down.
    await olga.getByRole('button', { name: `More for ${was[0]}` }).focus();
    await olga.keyboard.press('Enter');
    await olga.getByRole('menuitem', { name: 'Move down' }).waitFor();
    assert.equal(await olga.getByRole('menuitem', { name: 'Move up' }).count(), 0);
    await olga.keyboard.press('Escape');
  });
  await step('limits a page to some people, and others see that at once', async () => {
    const seen = (page) => page.locator('.side .leaf', { hasText: 'Release checklist' });
    await mia.goto(`${base}/`);
    await seen(mia).waitFor();
    await olga.goto(`${base}${url}`);
    const choose = async () => { await olga.getByRole('button', { name: 'More', exact: true }).click(); await olga.getByRole('menuitem', { name: 'Who can open it' }).click(); };
    await choose();
    await olga.getByLabel('Only some people can open it').check();
    await shot(olga, 'limits');
    await olga.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await seen(mia).waitFor({ state: 'detached' });
    await olga.locator('.side .leaf', { hasText: 'Release checklist' }).locator('.lock-mark').waitFor();
    await mia.goto(`${base}${url}`);
    await mia.getByRole('heading', { name: 'We could not find that page' }).waitFor();
    await mia.goto(`${base}/`);
    // Let her read it, and nothing more.
    await olga.getByRole('button', { name: 'Only some people can open this page' }).click();
    await olga.getByLabel('Add someone').selectOption({ label: 'Mia Tanaka' });
    await olga.getByLabel('What Mia Tanaka can do').selectOption({ label: 'Can read' });
    await shot(olga, 'limits-people');
    await olga.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await seen(mia).click();
    await mia.getByRole('heading', { name: 'Release checklist' }).waitFor();
    assert.equal(await mia.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
    await mia.getByRole('button', { name: 'Only some people can open this page' }).click();
    await mia.getByRole('dialog').getByText('Can read').waitFor();
    await mia.keyboard.press('Escape');
    await choose();
    await olga.getByLabel(/^Everyone who can open/).check();
    await olga.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await mia.getByRole('button', { name: 'Edit', exact: true }).waitFor();
  });
  // A stand-in for a chat app, and for a service that writes answers.
  const said = [];
  const called = [];
  const outside = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.url === '/chat') { said.push(JSON.parse(body)); res.end('ok'); return; }
    if (req.url === '/program') { called.push({ headers: req.headers, body }); res.end('ok'); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const w of ['Run all the tests on the release branch ', '[1], then write ', 'the **changelog**.']) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  others.push(outside);
  await new Promise((r) => outside.listen(4698, r));
  const send = (path, body, method = 'POST') => olga.evaluate(async ([p, b, m]) => { const r = await fetch(`/api${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return r.json(); }, [path, body, method]);
  const make = (title, body) => olga.evaluate(async ([t, b]) => { const post = (p, x) => fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(x) }).then((r) => r.json()); const space = (await fetch('/api/me').then((r) => r.json())).spaces[0].id; return (await post('/api/pages', { space, title: t, body: b })).id; }, [title, body]);

  await step('makes a key that ends by itself, and shows when', async () => {
    await olga.goto(`${base}/settings/ai`);
    await olga.getByLabel('Name', { exact: true }).fill('For a month');
    await olga.getByLabel('It stops working').selectOption({ label: 'After 30 days' });
    await olga.getByRole('button', { name: 'Create key' }).click();
    await olga.getByRole('button', { name: 'Done' }).click();
    const day = await olga.evaluate(() => new Date(Date.now() + 30 * 86_400_000).toLocaleDateString('en', { day: 'numeric', month: 'short' }));
    assert.match(await olga.locator('.row', { hasText: 'For a month' }).innerText(), new RegExp(`Ends .*${day}`));
    assert.match(await olga.locator('.row', { hasText: 'Test' }).innerText(), /No end date/);
    await shot(olga, 'keys');
  });
  await step('changes settings, and tells a chat app about a new page', async () => {
    for (const [tab, name] of [['wiki', 'At a glance'], ['chat', 'Send news to chat'], ['signin', 'Single sign-on'], ['extras', 'Ask the wiki'], ['people', 'Groups'], ['health', 'Details']]) {
      await olga.goto(`${base}/settings/${tab}`);
      await olga.getByRole('heading', { name, exact: true }).waitFor();
      if (tab === 'wiki') { await olga.getByLabel('Send the copy every day').check(); await olga.getByLabel('Bucket').waitFor(); }
      if (shots) { await olga.waitForTimeout(300); const h = await olga.evaluate(() => document.querySelector('.main .sheet').scrollHeight); await olga.setViewportSize({ width: 1380, height: Math.min(3200, h + 60) }); await shot(olga, `settings-${tab}`); await olga.setViewportSize({ width: 1380, height: 860 }); }
    }
    await olga.goto(`${base}/settings/extras`);
    await olga.getByLabel('Service address').fill('http://localhost:4698/v1');
    await olga.getByLabel('Model').fill('test-model');
    await olga.getByRole('button', { name: 'Save' }).first().click();
    await olga.locator('.side').getByRole('link', { name: 'Ask' }).waitFor();
    await olga.goto(`${base}/settings/chat`);
    await olga.getByLabel('Where').selectOption({ label: 'Mattermost' });
    await olga.getByLabel('Name').fill('#docs');
    await olga.getByLabel('Webhook address').fill('http://localhost:4698/chat');
    await olga.getByRole('button', { name: 'Add', exact: true }).click();
    await olga.locator('.row', { hasText: '#docs' }).waitFor();
    await olga.getByRole('button', { name: 'Test' }).click();
    await wait(() => said.some((m) => /Olga Moreau/.test(m.text)), 'chat message');
    await olga.locator('.row', { hasText: '#docs' }).getByRole('button', { name: 'Edit' }).click();
    const dialog = olga.getByRole('dialog', { name: 'Edit #docs' });
    assert.equal(await dialog.getByLabel('New webhook address').inputValue(), '', 'the old address is not shown');
    await dialog.getByLabel('Name').fill('#news');
    await dialog.getByLabel('A comment').uncheck();
    await shot(olga, 'edit-chat');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await olga.locator('.row', { hasText: '#news' }).getByRole('button', { name: 'Edit' }).click();
    assert.equal(await olga.getByRole('dialog').getByLabel('A comment').isChecked(), false);
    assert.equal(await olga.getByRole('dialog').getByLabel('A new page').isChecked(), true);
    await olga.keyboard.press('Escape');
    await olga.goto(`${base}/settings/people`);
    await olga.getByLabel('Group name').fill('Finance');
    await olga.getByRole('button', { name: 'Create group' }).click();
    await olga.getByLabel('Add someone to Finance').selectOption({ label: 'Mia Tanaka' });
    await olga.locator('.chips .tag', { hasText: 'Mia Tanaka' }).waitFor();
  });
  await step('finds things in the activity list, and saves them as a file', async () => {
    await olga.goto(`${base}/settings/activity`);
    const rows = olga.locator('.table tbody tr');
    await rows.filter({ hasText: 'Created an invite' }).first().waitFor();
    await olga.locator('select[name=action]').selectOption({ label: 'Joined' });
    await olga.waitForFunction(() => [...document.querySelectorAll('.table tbody tr')].every((r) => r.cells[2].textContent === 'Joined'));
    await olga.locator('select[name=who]').selectOption({ label: 'Mia Tanaka' });
    await olga.waitForFunction(() => document.querySelectorAll('.table tbody tr').length === 1);
    const today = await olga.evaluate(() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); });
    await olga.getByLabel('Until').fill(today);
    await olga.getByLabel('From').fill(today);
    await olga.waitForTimeout(300);
    assert.equal(await rows.count(), 1, 'today counts');
    await shot(olga, 'activity');
    const [file] = await Promise.all([olga.waitForEvent('download'), olga.getByRole('link', { name: 'Save as a CSV file' }).click()]);
    assert.equal(file.suggestedFilename(), 'activity.csv');
    const saved = readFileSync(await file.path(), 'utf8');
    assert.match(saved, /^\ufeffWhen,Who,What,Details,Address\r\n"[^"]+","Mia Tanaka","person\.joined",[^\n]+\r\n$/);
    await olga.getByLabel('Until').fill('2020-01-01');
    await olga.getByLabel('From').fill('');
    await olga.getByText('Nothing matches this.').waitFor();
  });
  await step('answers a question from the pages', async () => {
    await olga.goto(`${base}/ask`);
    await olga.getByLabel('Your question').fill('What do I do before a release?');
    await olga.getByLabel('Your question').press('Enter');
    await olga.locator('.ask .prose strong', { hasText: 'changelog' }).waitFor();
    await olga.locator('.cited a').first().waitFor();
    await shot(olga, 'ask');
  });
  let rich;
  await step('draws charts, boards and tables with plugins', async () => {
    rich = await make('Spring launch', ['What we ship in April.', '', '---', '', '## Sign-ups', '', '```chart', 'type: bar', 'January: 120', 'February: 180', 'March: 260', '```', '', '---', '', '## Who does what', '', '```board', '# To do', '- Write the emails @Mia', '- Book the room', '# Doing', '- Record the demo', '# Done', '- [x] Pick the date', '```', '', '---', '', '## Costs', '', '```csv', 'Item,Cost', 'Room,450', 'Food,300', '```', '', '```mermaid', 'flowchart LR', '  Plan --> Build --> Launch', '```'].join('\n'));
    await olga.goto(`${base}/p/${rich}`);
    await olga.locator('.plugin-block svg').first().waitFor();
    await olga.locator('.mermaid-box svg').waitFor();
    await olga.getByText('Record the demo').waitFor();
    await olga.locator('.plugin-block td', { hasText: '450' }).waitFor();
    if (shots) { await olga.setViewportSize({ width: 1380, height: 1900 }); await shot(olga, 'plugins'); await olga.setViewportSize({ width: 1380, height: 860 }); }
  });
  await step('marks people and tags on a board, and leaves email addresses alone', async () => {
    const marked = await olga.evaluate(async () => {
      const el = document.createElement('div');
      const cards = ['Ask @Mia Tanaka, @mia tanaka and @Mia Tanakas', 'Mail mia@example.com, or @Mia Nobody', 'Learn C# for #launch_2 at 10#30', '(@Olga) #\u0909\u0924\u094d\u0924\u0930 @ #'];
      (await import('/plugins/board/client.js')).default({ block: (_name, plugin) => plugin.draw(el, `# To do\n- ${cards.join('\n- ')}`) });
      for (let i = 0; i < 50 && !el.innerHTML.includes('@Mia Tanaka<'); i++) await new Promise((r) => setTimeout(r, 100));
      const got = [...el.querySelectorAll('.card')];
      return { marks: got.map((c) => [...c.querySelectorAll('small')].map((s) => s.textContent)), same: got.every((c, i) => c.textContent === cards[i]) };
    });
    assert.deepEqual(marked.marks, [['@Mia Tanaka', '@mia tanaka', '@Mia'], ['@Mia'], ['#launch_2'], ['@Olga', '#\u0909\u0924\u094d\u0924\u0930']]);
    assert.ok(marked.same, 'the text of a card stays as it was');
  });
  await step('keeps times in chart labels and colons in the title', async () => {
    const label = await olga.evaluate(async () => {
      const el = document.createElement('div');
      (await import('/plugins/chart/client.js')).default({ block: (_name, plugin) => {
        plugin.draw(el, 'title: Lunch: a survey\n10:30: 5\nJan: 5\nFeb: 5, 7');
      } });
      return el.querySelector('svg').getAttribute('aria-label');
    });
    assert.equal(label, 'Lunch: a survey: 10:30 5; Jan 5; Feb 5, 7');
  });
  await step('sorts CSV prices using the number convention in each column', async () => {
    const prices = ['Item;Comma decimal;Dot decimal;Ambiguous column;Mixed column', 'Ambiguous;1,234;1,234;1,234;1,234',
      'Large;1.234,56;1,234.56;2,345;1.234,56', 'Whole;100;100;100;100', 'Fraction;99,50;99.50;99;99,50',
      'Text;quote 10;quote 10;quote 10;quote 10', 'Credit;-5;-5;-5;1,234.56', 'Blank;;;;', 'Text again;quote 2;quote 2;quote 2;quote 2'];
    const { sorted, aligned } = await olga.evaluate(async (text) => {
      const el = document.createElement('div');
      (await import('/plugins/csv/client.js')).default({ block: (_name, plugin) => plugin.draw(el, text) });
      const items = () => [...el.querySelectorAll('tbody tr td:first-child')].map((td) => td.textContent);
      const aligned = [...el.querySelectorAll('tbody td:last-child.right')].map((td) => td.textContent);
      const sorted = [...el.querySelectorAll('th button')].slice(1).map((button) => {
        button.click();
        const ascending = items();
        button.click();
        return [ascending, items()];
      });
      return { sorted, aligned };
    }, prices.join('\n'));
    const comma = ['Blank', 'Credit', 'Ambiguous', 'Fraction', 'Whole', 'Large', 'Text again', 'Text'];
    const dot = ['Blank', 'Credit', 'Fraction', 'Whole', 'Ambiguous', 'Large', 'Text again', 'Text'];
    assert.deepEqual(sorted.slice(0, 3), [comma, dot, dot].map((order) => [order, [...order].reverse()]));
    assert.deepEqual(sorted[3], [
      ['Blank', 'Fraction', 'Whole', 'Ambiguous', 'Large', 'Credit', 'Text again', 'Text'],
      ['Text', 'Text again', 'Large', 'Credit', 'Ambiguous', 'Whole', 'Fraction', 'Blank'],
    ]);
    assert.deepEqual(aligned, ['1,234', '1.234,56', '100', '99,50', '1,234.56']);
  });
  await step('asks about ambiguous thousands in charts and keeps separate values', async () => {
    const labels = await olga.evaluate(async () => {
      let draw;
      (await import('/plugins/chart/client.js')).default({ block: (_name, plugin) => { draw = plugin.draw; } });
      return ['12, 9', '12,9', '1, 200', '1 200', '1,200', '1,200,000'].map((value) => {
        const el = document.createElement('div');
        try { draw(el, `Sales: ${value}`); } catch (e) { return e.message; }
        return el.querySelector('svg').getAttribute('aria-label');
      });
    });
    assert.deepEqual(labels.slice(0, 4), ['Chart: Sales 12, 9', 'Chart: Sales 12, 9', 'Chart: Sales 1, 200', 'Chart: Sales 1200']);
    for (const hint of labels.slice(4)) assert.match(hint, /"1200" for one number or "1, 200" for two/);
  });
  await step('reads the numbers in a chart, also with words around them', async () => {
    const values = { '12 people': '12', '3 Employees': '3', '40 €': '40', '-$5': '-5', '1 200 km2': '1200', '3 e2e tests': '3', '1e3': '1000', '-5': '-5', '2.5': '2.5', '12, 9 people': '12, 9' };
    const wrong = ['none', '12 (3 new)', '5-7 people', '10:30', '1.2.3'];
    const [read, errors] = await olga.evaluate(async ([values, wrong]) => {
      let draw;
      (await import('/plugins/chart/client.js')).default({ block: (_name, plugin) => { draw = plugin.draw; } });
      const label = (value) => { const el = document.createElement('div'); draw(el, `Jan: 1\nFeb: ${value}`); return el.querySelector('svg').getAttribute('aria-label').split('; Feb ')[1]; };
      const error = (value) => { try { return label(value); } catch (e) { return e.message; } };
      return [values.map(label), wrong.map(error)];
    }, [Object.keys(values), wrong]);
    assert.deepEqual(read, Object.values(values));
    assert.deepEqual(errors, wrong.map((v) => `Every value must be a number. Check this line: "Feb: ${v}"`));
    await olga.goto(`${base}/p/${await make('Team', ['```chart', 'Sales: 12 people', '```', '', '```chart', 'Sales: 12 people', 'Support: some', '```'].join('\n'))}`);
    await olga.getByRole('img', { name: 'Chart: Sales 12' }).waitFor();
    await olga.getByText('Check this line: "Support: some"').waitFor();
    await shot(olga, 'chart-words');
  });
  await step('shows a page as slides', async () => {
    await olga.goto(`${base}/present/${rich}`, { waitUntil: 'commit' });
    await olga.keyboard.press('ArrowRight').catch(() => {}); // an impatient presenter
    await olga.locator('.present').waitFor();
    await olga.keyboard.press('Home');
    await olga.locator('.present.only-title').waitFor();
    await shot(olga, 'slide-1');
    await olga.keyboard.press('ArrowRight');
    await olga.keyboard.press('ArrowRight');
    await olga.locator('.slide .plugin-block svg').waitFor();
    await olga.getByText('3 / 5').waitFor();
    await shot(olga, 'slide-3');
    await olga.keyboard.press('Escape');
    await olga.getByRole('heading', { name: 'Spring launch' }).first().waitFor();
  });
  await step('goes back a slide on a phone, and with the keyboard', async () => {
    const state = await olga.context().storageState();
    const phone = await person({ viewport: { width: 390, height: 844 }, storageState: state, hasTouch: true, isMobile: true });
    const id = await make('Three slides', 'One\n\n---\n\n[Two](https://example.com)\n\n---\n\nThree');
    const on = (page, n) => page.getByText(`${n} / 4`, { exact: true }).waitFor();
    const back = phone.getByRole('button', { name: 'Previous slide' });
    const next = phone.getByRole('button', { name: 'Next slide' });
    await phone.goto(`${base}/present/${id}`);
    await on(phone, 1);
    assert.equal(await phone.locator('.present .controls').evaluate((el) => getComputedStyle(el).opacity), '1', 'visible without a mouse');
    assert.ok(await back.isDisabled());
    await back.tap({ force: true });
    await phone.locator('.slide').tap();
    await on(phone, 2);
    await next.tap();
    await on(phone, 3);
    await shot(phone, 'slides-phone');
    const [opened] = await Promise.all([phone.context().waitForEvent('page'), phone.getByRole('link', { name: 'Two' }).tap()]);
    await opened.close();
    await on(phone, 3);
    await back.tap();
    await on(phone, 2);
    for (let n = 3; n <= 4; n++) { await next.tap(); await on(phone, n); }
    assert.ok(await next.isDisabled());
    await phone.context().close();

    await olga.goto(`${base}/present/${id}`);
    await on(olga, 1);
    await olga.getByRole('button', { name: 'Next slide' }).click();
    await olga.keyboard.press('Space');
    await on(olga, 3);
    await olga.getByRole('button', { name: 'Previous slide' }).focus();
    await olga.keyboard.press('Enter');
    await on(olga, 2);
    await olga.getByRole('button', { name: 'Close' }).focus();
    await olga.keyboard.press('Enter');
    await olga.getByRole('heading', { name: 'Three slides' }).first().waitFor();
  });
  await step('makes a PDF of a page and the pages inside it', async () => {
    const inside = await make('Room plan', 'Chairs in rows.\n\nBack to [the launch](/p/' + rich + ').');
    await send(`/pages/${inside}/move`, { space: await olga.evaluate(() => fetch('/api/me').then((r) => r.json()).then((m) => m.spaces[0].id)), parent: rich });
    await olga.goto(`${base}/print/${rich}?below`);
    await wait(() => olga.evaluate(() => document.documentElement.dataset.ready === '1'), 'ready to print', 20_000);
    assert.equal(await olga.locator('.print article').count(), 2);
    const pdf = await olga.pdf({ preferCSSPageSize: true, format: 'A4', printBackground: true });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    if (shots) writeFileSync(join(shots, 'page.pdf'), pdf);
  });
  await step('finds the words of a comment across bold text, links and paragraphs', async () => {
    const id = await make('Forms', ['# Before you start', '', 'Please send the **signed form** to the [office](https://example.com) with `form.pdf`.', '', 'It takes *two* days.', '', '- Bring your key'].join('\n'));
    const quotes = {
      'send the signed form to the office': ['Please send the signed form to the office with form.pdf.'],
      'office with form.pdf. It takes two days': ['Please send the signed form to the office with form.pdf.', 'It takes two days.'],
      'the **signed form** to': ['Please send the signed form to the office with form.pdf.'],
      'Before you start Please send': ['Before you start#', 'Please send the signed form to the office with form.pdf.'],
      'It takes two days. Bring your key and': [],
      'signed letter': [],
    };
    await olga.evaluate(async ([id, quotes]) => { for (const quote of quotes) await fetch(`/api/pages/${id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: 'Here', quote }) }); }, [id, Object.keys(quotes)]);
    await olga.goto(`${base}/p/${id}`);
    await olga.getByRole('button', { name: /^Comments/ }).click();
    for (const [quote, blocks] of Object.entries(quotes)) {
      await wait(async () => !(await olga.locator('.flash, .toast').count()), 'the last search to fade');
      await olga.locator('.thread blockquote', { hasText: quote }).click();
      if (blocks.length) assert.deepEqual(await olga.locator('.flash').allTextContents(), blocks, quote);
      else await olga.getByText('Those words are no longer on the page.').waitFor();
    }
  });
  await step('draws a picture, and changes it later', async () => {
    await olga.goto(`${base}/p/${rich}?edit`);
    const draw = async () => {
      await olga.locator('.draw canvas.interactive').waitFor({ timeout: 20_000 });
      await olga.waitForTimeout(400);
      await olga.keyboard.press('r');
      const b = await olga.locator('.draw canvas.interactive').boundingBox();
      const n = await olga.evaluate(() => (window.drawn = (window.drawn ?? 0) + 1));
      await olga.mouse.move(b.x + 300 * n, b.y + 250);
      await olga.mouse.down();
      await olga.mouse.move(b.x + 300 * n + 200, b.y + 380, { steps: 6 });
      await olga.mouse.up();
      await shot(olga, `drawing-${n}`);
      await olga.locator('.draw-bar').getByRole('button', { name: 'Done' }).click();
      await olga.locator('.draw').waitFor({ state: 'detached' });
    };
    await olga.locator('.cm-content').click();
    await olga.keyboard.press('Control+End');
    await olga.keyboard.type('\n\n/draw');
    await olga.locator('.cm-tooltip-autocomplete li', { hasText: 'Drawing' }).waitFor();
    await olga.waitForTimeout(150);
    await olga.keyboard.press('Enter');
    await draw();
    await olga.locator('.cm-drawing img').waitFor();
    const first = await olga.locator('.cm-drawing img').getAttribute('src');
    await olga.locator('.cm-drawing').hover();
    await olga.getByRole('button', { name: 'Edit drawing' }).click({ force: true });
    await draw();
    await wait(async () => (await olga.locator('.cm-drawing img').getAttribute('src')) !== first, 'new drawing');
    await olga.locator('.status.saved').waitFor();
    const svg = await olga.evaluate(() => fetch(document.querySelector('.cm-drawing img').src).then((r) => r.text()));
    assert.equal((svg.match(/<rect|<path/g) ?? []).length >= 2, true);
  });
  await step('copies on a plain http address, where the browser offers no clipboard', async () => {
    const http = await person({ storageState: await olga.context().storageState() });
    await http.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'clipboard', { value: undefined }); });
    const id = await make('Copy me', 'Some **text**\n\n```\nnpm start\n```');
    await http.goto(`${base}/p/${id}`);
    const pick = async (name) => { await http.getByRole('button', { name: 'More', exact: true }).click(); await http.getByRole('menuitem', { name }).click(); };
    const pasted = async () => { const box = http.getByRole('textbox', { name: 'Comment' }); await box.fill(''); await box.press('ControlOrMeta+v'); return box.inputValue(); };
    await http.getByRole('button', { name: 'Comments' }).click();
    await pick('Copy link');
    await http.getByText('Link copied').waitFor();
    assert.equal(await pasted(), `${base}/p/${id}`);
    await pick('Copy as Markdown');
    await http.getByText('Copied', { exact: true }).waitFor();
    assert.equal(await pasted(), '# Copy me\n\nSome **text**\n\n```\nnpm start\n```');
    await http.locator('.code .copy').click();
    await http.locator('.code .copy', { hasText: 'Copied' }).waitFor();
    assert.equal((await pasted()).trim(), 'npm start');
    // And if the old way is not allowed either, the text is there to copy by hand.
    await http.evaluate(() => { document.execCommand = () => false; });
    await pick('Copy link');
    const field = http.getByRole('dialog', { name: 'Press Ctrl C to copy' }).getByRole('textbox', { name: 'Text to copy' });
    assert.equal(await field.inputValue(), `${base}/p/${id}`);
    // The box selects its text a moment after it appears.
    await wait(async () => (await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))) === `${base}/p/${id}`, 'the link to be selected');
    await shot(http, 'copy-by-hand');
    await http.context().close();
  });
  await step('shows the map of links, a person, and who reacted', async () => {
    const space = await olga.evaluate(() => fetch('/api/me').then((r) => r.json()).then((m) => m.spaces[0].id));
    await olga.goto(`${base}/map/${space}`);
    await olga.locator('.map canvas').waitFor();
    await olga.waitForTimeout(1500);
    await shot(olga, 'map');
    // Where the map has something on it, and the middle of one page's dot, from the pixels it drew.
    const drawn = (who) => who.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const el = document.querySelector('.map canvas');
      const { width: w, height: h, data } = el.getContext('2d').getImageData(0, 0, el.width, el.height);
      const q = el.width / el.clientWidth;
      const ink = (x, y) => data[(y * w + x) * 4 + 3] > 0;
      let [left, right, top, bottom] = [w, 0, h, 0];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(x, y)) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
      let dot = null;
      const r = Math.round(3 * q);
      for (let y = r; y < h - r && !dot; y++) for (let x = r; x < w - r && !dot; x++) { let full = true; for (let i = -r; i <= r && full; i++) for (let j = -r; j <= r && full; j++) full = data[((y + i) * w + x + j) * 4 + 3] === 255; if (full) dot = { x: x / q, y: y / q }; }
      const box = el.getBoundingClientRect();
      return { x: left / q, y: top / q, wide: (right - left) / q, high: (bottom - top) / q, dot: dot && { x: dot.x + box.x, y: dot.y + box.y } };
    });
    // The pages push each other apart for a few seconds first. Wait until the picture stays the same.
    const settled = (who) => wait(() => who.evaluate(async () => { const el = document.querySelector('.map canvas'); const was = el.toDataURL(); await new Promise((r) => setTimeout(r, 200)); return el.toDataURL() === was; }), 'the map to come to rest', 20_000);
    await settled(olga);
    const start = await drawn(olga);
    await olga.getByRole('button', { name: 'Smaller' }).click();
    const small = await drawn(olga);
    assert.ok(small.wide < start.wide * 0.95, `smaller: ${start.wide} to ${small.wide}`);
    await olga.locator('.map canvas').focus();
    await olga.keyboard.press('+');
    const again = await drawn(olga);
    assert.ok(Math.abs(again.wide - start.wide) < 6, `the same again: ${start.wide} to ${again.wide}`);
    await olga.keyboard.press('-');
    const before = await drawn(olga);
    await olga.keyboard.press('ArrowRight');
    await olga.keyboard.press('ArrowDown');
    const after = await drawn(olga);
    assert.deepEqual([Math.round(before.x - after.x), Math.round(before.y - after.y)], [60, 60]);
    for (let i = 0; i < 12; i++) await olga.keyboard.press('ArrowRight');
    await olga.getByRole('button', { name: 'Whole map' }).click();
    const all = await drawn(olga);
    const size = await olga.locator('.map canvas').boundingBox();
    assert.ok(all.x > 0 && all.y > 0 && all.x + all.wide < size.width - 1 && all.y + all.high < size.height - 1, 'everything fits');
    await shot(olga, 'map-all');
    // Dragging a page moves it, and a click opens it.
    await olga.mouse.move(all.dot.x, all.dot.y);
    await olga.mouse.down();
    await olga.mouse.move(all.dot.x - 40, all.dot.y - 30, { steps: 4 });
    await olga.mouse.up();
    assert.match(olga.url(), /\/map\//, 'dragging opens nothing');
    await settled(olga);
    await olga.getByRole('button', { name: 'Whole map' }).click();
    const { dot } = await drawn(olga);
    await olga.mouse.click(dot.x, dot.y);
    await olga.waitForURL(/\/p\//);
    // Two fingers on a phone.
    const touch = await person({ viewport: { width: 390, height: 844 }, storageState: await olga.context().storageState(), hasTouch: true, isMobile: true });
    await touch.goto(`${base}/map/${space}`);
    await touch.locator('.map canvas').waitFor();
    await settled(touch);
    const last = await touch.getByRole('button', { name: 'Whole map' }).boundingBox();
    assert.ok(last.y + last.height <= 844, 'the buttons are on the screen');
    const one = await drawn(touch);
    const wire = await touch.context().newCDPSession(touch);
    const box = await touch.locator('.map canvas').boundingBox();
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    const fingers = (type, apart) => wire.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: cx - apart, y: cy, id: 1 }, { x: cx + apart, y: cy, id: 2 }] });
    await fingers('touchStart', 100);
    for (const apart of [90, 80, 70, 60, 50]) await fingers('touchMove', apart);
    await fingers('touchEnd');
    const two = await drawn(touch);
    assert.ok(two.high < one.high * 0.75, `two fingers: ${one.high} to ${two.high}`);
    assert.match(touch.url(), /\/map\//, 'and no page opens');
    await shot(touch, 'map-phone');
    await touch.context().close();
    await mia.goto(`${base}${url}`);
    await mia.getByRole('button', { name: /Comments/ }).first().click();
    await mia.getByRole('button', { name: 'Add a reaction' }).first().click();
    await mia.getByRole('button', { name: '🎉' }).click();
    await mia.locator('.reactions button.mine', { hasText: '🎉 1' }).waitFor();
    await mia.getByRole('button', { name: 'Add a reaction' }).first().click();
    await mia.getByRole('button', { name: 'Another emoji' }).click();
    await mia.getByRole('textbox', { name: 'Another emoji' }).fill('🚀');
    await mia.getByRole('textbox', { name: 'Another emoji' }).press('Enter');
    await mia.locator('.reactions button.mine', { hasText: '🚀 1' }).waitFor();
    await shot(mia, 'reaction');
    await olga.goto(`${base}${url}`);
    await olga.getByRole('button', { name: /Comments/ }).first().click();
    await olga.locator('.reactions button', { hasText: '🚀 1' }).click();
    await olga.locator('.reactions button.mine', { hasText: '🚀 2' }).waitFor();
    await mia.goto(`${base}/`);
    const who = await olga.evaluate(() => fetch('/api/me').then((r) => r.json()).then((m) => m.user.id));
    await olga.goto(`${base}/person/${who}`);
    await olga.getByRole('heading', { name: 'Olga Moreau' }).waitFor();
    await shot(olga, 'person');
  });
  await step('brings in a web page file', async () => {
    const space = await olga.evaluate(() => fetch('/api/me').then((r) => r.json()).then((m) => m.spaces[0].id));
    await olga.goto(`${base}/space/${space}`);
    await olga.locator('input[type=file][multiple]').setInputFiles({ name: 'Old intranet.html', mimeType: 'text/html', buffer: Buffer.from('<html><head><title>Office map</title></head><body><h1>Office map</h1><table><tr><td>Floor</td><td>Team</td></tr><tr><td>1</td><td>Sales</td></tr></table><script>window.bad=1</script></body></html>') });
    await olga.locator('.side').getByRole('link', { name: 'Office map' }).waitFor();
    await shot(olga, 'space');
  });
  await step('keeps files with the same name apart, with their pictures', async () => {
    const png = (color) => Buffer.concat([Buffer.from('iVBORw0KGgo=', 'base64'), Buffer.from(color)]);
    const word = (text, color) => Buffer.from(zipSync({
      '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      'word/_rels/document.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="p1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.png"/></Relationships>'),
      'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="p1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`),
      'word/media/a.png': png(color),
    }));
    const file = (name, buffer) => ({ name, mimeType: 'application/octet-stream', buffer });
    await olga.locator('input[type=file][multiple]').setInputFiles([
      file('Budget.docx', word('Word one', 'red')), file('budget.docx', word('Word two', 'blue')),
      file('Budget.html', Buffer.from('<title>Budget</title><p>Web page</p>')), file('BUDGET.md', Buffer.from('Markdown')),
    ]);
    await olga.locator('.side').getByRole('link', { name: 'BUDGET 4' }).waitFor();
    const pages = await olga.evaluate(async () => {
      const get = (path) => fetch(path).then((r) => r.json());
      const { spaces } = await get('/api/me');
      const found = (await get(`/api/spaces/${spaces[0].id}/tree`)).filter((p) => /^budget/i.test(p.title));
      return Promise.all(found.map(async (p) => {
        const { body } = await get(`/api/pages/${p.id}`);
        const picture = /\]\((\/files\/[^)]+)\)/.exec(body)?.[1];
        return [p.title, body.replace(/!\[.*/s, '').trim(), picture ? (await (await fetch(picture)).text()).slice(-4).replace(/\W/g, '') : ''];
      }));
    });
    assert.deepEqual(pages.sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })), [['Budget', 'Word one', 'red'], ['budget 2', 'Word two', 'blue'], ['Budget 3', 'Web page', ''], ['BUDGET 4', 'Markdown', '']]);
  });
  await step('chooses a person to mention with the keyboard', async () => {
    const id = await make('Mentions', 'Text');
    await olga.goto(`${base}/p/${id}`);
    await olga.getByRole('button', { name: /^Comments/ }).click();
    const box = olga.getByRole('textbox', { name: 'Comment' });
    const options = olga.getByRole('listbox', { name: 'People' }).getByRole('option');
    const chosen = () => box.evaluate((el) => { const o = document.getElementById(el.getAttribute('aria-activedescendant')); return o?.getAttribute('aria-selected') === 'true' ? o.lastChild.textContent : null; });
    await box.pressSequentially('Hi @m');
    await options.first().waitFor();
    const names = await options.evaluateAll((all) => all.map((o) => o.lastChild.textContent));
    assert.ok(names.length > 1, `more than one person: ${names}`);
    await shot(olga, 'mention');
    assert.equal(await chosen(), names[0]);
    await box.press('ArrowDown');
    assert.equal(await chosen(), names[1]);
    await box.press('ArrowUp');
    await box.press('ArrowUp');
    assert.equal(await chosen(), names.at(-1), 'goes around');
    // An input method uses the same keys to choose letters.
    await box.evaluate((el) => { for (const key of ['ArrowDown', 'Enter', 'Escape']) el.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true })); });
    assert.equal(await chosen(), names.at(-1));
    await box.press('Enter');
    assert.equal(await box.inputValue(), `Hi @${names.at(-1)} `);
    await box.pressSequentially('and @m');
    await box.press('Tab');
    assert.equal(await box.inputValue(), `Hi @${names.at(-1)} and @${names[0]} `);
    await box.pressSequentially('@m');
    await options.first().waitFor();
    await box.press('Escape');
    await options.first().waitFor({ state: 'detached' });
    await box.press('Enter');
    assert.ok((await box.inputValue()).endsWith('@m\n'), 'Enter is a new line again');
    await box.pressSequentially('@m');
    await options.first().waitFor();
    await box.press('ControlOrMeta+Enter');
    await olga.locator('.thread').waitFor();
    assert.equal(await box.inputValue(), '');
  });
  await step('signs in with a second step', async () => {
    await mia.goto(`${base}/settings`);
    await shot(mia, 'settings-you');
    await mia.getByRole('button', { name: 'Turn on', exact: true }).click();
    await mia.locator('.qr svg').waitFor();
    await shot(mia, 'two-step');
    const key = await mia.getByLabel('Text to copy').inputValue();
    const code = (step = 0) => {
      const bits = [...key.replace(/\s/g, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
      const secret = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
      const n = Buffer.alloc(8);
      n.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + step));
      const h = createHmac('sha1', secret).update(n).digest();
      return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
    };
    await mia.getByLabel('Code from the app').fill(code());
    await mia.getByLabel('Current password').last().fill('correct horse battery');
    await mia.locator('.dialog').getByRole('button', { name: 'Turn on' }).click();
    const [recovery] = (await mia.locator('.codes').innerText()).split('\n');
    await mia.getByRole('button', { name: 'Sign out' }).click();
    await mia.getByLabel('Email').fill('mia@example.com');
    await mia.getByLabel('Password').fill('correct horse battery');
    await mia.getByRole('button', { name: 'Sign in' }).click();
    await shot(mia, 'code');
    await mia.getByLabel('Code from your authenticator app').fill(recovery);
    await mia.getByRole('button', { name: 'Sign in' }).click();
    await mia.getByRole('heading', { name: /Everything Northwind/ }).waitFor();
  });
  await step('lists tasks, asks people to read a page, takes a suggestion, and lists pages', async () => {
    const { user, spaces } = await (await olga.request.get(`${base}/api/me`)).json();
    const space = spaces[0].id;
    const top = (await send('/pages', { space, title: 'Moving house', body: `- [ ] Book the van @${user.name} 2020-01-02\n\n\`\`\`pages\nsort: title\n\`\`\`\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ` })).id;
    await send('/pages', { space, parent: top, title: 'Packing list', body: 'Boxes' });
    await olga.goto(`${base}/p/${top}`);
    await olga.locator('.page-list a', { hasText: 'Packing list' }).waitFor();
    await olga.getByRole('button', { name: 'Show from YouTube' }).waitFor();
    assert.equal(await olga.locator('iframe').count(), 0, 'the other site hears nothing until asked');
    await olga.getByRole('button', { name: 'More', exact: true }).click();
    await olga.getByRole('menuitem', { name: 'Ask people to read this' }).click();
    await shot(olga, 'ask-to-read');
    await olga.getByRole('dialog').getByRole('button', { name: 'Ask', exact: true }).click();
    await olga.getByText(/have confirmed that they read this/).waitFor();
    await shot(olga, 'page-asked');
    await olga.getByRole('button', { name: 'More', exact: true }).click();
    await olga.getByRole('menuitem', { name: 'Suggest an edit' }).click();
    await olga.getByRole('dialog').getByLabel('Text').fill('A better text');
    await olga.getByRole('dialog').getByRole('button', { name: 'Send suggestion' }).click();
    await olga.getByText('1 suggested edit waiting for review').waitFor();
    await olga.goto(`${base}/tasks`);
    const row = olga.locator('.row', { hasText: 'Book the van' });
    await row.waitFor();
    await shot(olga, 'tasks');
    await row.getByRole('checkbox').click();
    await row.waitFor({ state: 'detached' });
    assert.match((await (await olga.request.get(`${base}/api/pages/${top}`)).json()).body, /^- \[x\] Book the van/);
    await olga.goto(`${base}/space/${space}/insights`);
    await olga.getByRole('heading', { name: 'Forgotten' }).waitFor();
    await shot(olga, 'insights');
  });
  await step('has twelve looks', async () => {
    await olga.goto(`${base}/settings`);
    await olga.locator('.look').first().waitFor();
    assert.equal(await olga.locator('.look').count(), 12);
    await shot(olga, 'looks');
    const seen = new Set();
    for (const look of ['white', 'sand', 'rose', 'ocean', 'mint', 'black', 'night', 'dim', 'plum', 'forest']) {
      await olga.locator('.look', { has: olga.locator(`xpath=self::*[@data-look="${look}"]`) }).click();
      assert.equal(await olga.evaluate(() => document.documentElement.dataset.look), look);
      await olga.goto(base);
      await olga.locator('.side').waitFor();
      seen.add(await olga.evaluate(() => `${getComputedStyle(document.body).backgroundColor} ${getComputedStyle(document.querySelector('.side')).backgroundColor}`));
      await shot(olga, `look-${look}`);
      await olga.goto(`${base}/settings`);
    }
    assert.equal(seen.size, 10, 'every look has its own colors');
    await olga.getByLabel('Light or dark, same as this device').check();
    assert.equal(await olga.evaluate(() => document.documentElement.dataset.look), undefined);
    await olga.goto(`${base}/settings/people`);
    await olga.getByRole('heading', { name: 'Who can reach the wiki' }).waitFor();
    await olga.getByLabel(/^Public: the internet/).click();
    await olga.getByText('winget install').waitFor();
    await shot(olga, 'internet');
  });
  await step('hears the news over a socket, for connections that hold back long answers', async () => {
    const two = await olga.context().newPage();
    const sockets = [];
    two.on('websocket', (x) => sockets.push(x.url()));
    await two.addInitScript(() => localStorage.setItem('wk:news', JSON.stringify('socket')));
    await two.goto(base);
    await two.locator('.side .leaf').first().waitFor();
    assert.ok(sockets.some((u) => u.endsWith('/api/stream')), 'the socket is used');
    const { spaces } = await (await two.request.get(`${base}/api/me`)).json();
    await send('/pages', { space: spaces[0].id, title: 'Heard over a socket' });
    await two.locator('.side .leaf', { hasText: 'Heard over a socket' }).waitFor();
    await two.evaluate(() => localStorage.removeItem('wk:news'));
    await two.close();
  });
  await step('moves in from Confluence and Notion', async () => {
    const { spaces } = await (await olga.request.get(`${base}/api/me`)).json();
    const space = spaces[0].id;
    const bring = async (name, files) => { await olga.goto(`${base}/space/${space}`); await olga.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/zip', buffer: Buffer.from(zipSync(files)) }); await olga.getByText(/^Imported \d+ page/).waitFor(); };
    const find = async (title) => { const tree = await (await olga.request.get(`${base}/api/spaces/${space}/tree`)).json(); const n = tree.find((p) => p.title === title); assert.ok(n, `no page called ${title}`); return (await olga.request.get(`${base}/api/pages/${n.id}`)).json(); };
    const html = (title, main) => strToU8(`<html><head><title>Eng : ${title}</title></head><body><h1 id="title-heading"><span id="title-text">Eng : ${title}</span></h1><div id="main-content" class="wiki-content">${main}</div><div id="footer">Document generated by Confluence</div></body></html>`);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await bring('confluence.zip', {
      'ENG/index.html': strToU8('<html><body><ul><li><a href="Handbook_1.html">Eng handbook</a><ul><li><a href="Deploy-(prod)_2.html">Deploy (prod)</a></li></ul></li></ul></body></html>'),
      'ENG/Handbook_1.html': html('Eng handbook', '<p>See <a href="Deploy-(prod)_2.html">how to deploy</a>.</p><p><img src="attachments/1/9.png?width=300"></p>'),
      'ENG/Deploy-(prod)_2.html': html('Deploy (prod)', '<table><tbody><tr><td><p>Step</p></td><td><p>Who</p></td></tr><tr><td><p>Build</p></td><td><p>Sam</p></td></tr></tbody></table><pre class="syntaxhighlighter-pre" data-syntaxhighlighter-params="brush: bash; gutter: false">make all</pre><p>Back to the <a href="Handbook_1.html">handbook</a></p>'),
      'ENG/attachments/1/9.png': png,
    });
    const [top, inside] = [await find('Eng handbook'), await find('Deploy (prod)')];
    assert.equal(inside.parent, top.id);
    assert.ok(top.body.includes(`[how to deploy](/p/${inside.id})`), top.body);
    assert.match(top.body, /!\[\]\(\/files\//);
    assert.ok(inside.body.includes(`/p/${top.id})`) && /\| Build \| Sam \|/.test(inside.body) && inside.body.includes('```bash\nmake all\n```') && !/generated by/.test(inside.body), inside.body);
    const id = 'a'.repeat(32), row = 'b'.repeat(32);
    await bring('notion.zip', { 'Export-Part-1.zip': zipSync({ [`Clients ${id}.csv`]: strToU8('\ufeffName,City\nAcme,Oslo'), [`Clients ${id}_all.csv`]: strToU8('Name\nAll'), [`Clients ${id}/Acme ${row}.md`]: strToU8('# Acme\n\nCity: Oslo') }) });
    const [clients, acme] = [await find('Clients'), await find('Acme')];
    assert.equal(acme.parent, clients.id);
    assert.equal(clients.body.trim(), '```csv\nName,City\nAcme,Oslo\n```');
  });
  await step('asks everyone for a second step, lists devices, and forgets someone who left', async () => {
    const totp = (key) => { const bits = [...key.replace(/\s/g, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''); const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(n).digest(); return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0'); };
    const setUp = async (page, button) => {
      await page.getByRole('button', { name: button, exact: true }).click();
      await page.getByLabel('Code from the app').fill(totp(await page.getByLabel('Text to copy').inputValue()));
      await page.getByRole('dialog').getByLabel('Current password').fill('correct horse battery');
      await page.getByRole('dialog').getByRole('button', { name: 'Turn on' }).click();
      await page.getByRole('button', { name: 'I saved them' }).click();
    };
    await olga.goto(`${base}/settings`);
    await olga.locator('.row', { hasText: 'This device' }).waitFor();
    await olga.getByRole('button', { name: 'Change address' }).click();
    await olga.getByLabel('New email address').fill('olga.moreau@example.com');
    await olga.getByRole('dialog').getByLabel('Current password').fill('correct horse battery');
    await olga.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await olga.getByText('olga.moreau@example.com').first().waitFor();
    await setUp(olga, 'Turn on');
    await olga.goto(`${base}/settings/signin`);
    await olga.getByLabel(/^Everyone needs two-step sign-in/).check();
    await shot(olga, 'rules');
    await olga.getByRole('button', { name: 'Save' }).first().click();
    await olga.getByText('Saved').waitFor();
    // Someone new can do nothing but set it up.
    const { link } = await send('/invites', { role: 'member' });
    const noor = await person();
    await noor.goto(link);
    await noor.getByLabel('Your name').fill('Noor Haddad');
    await noor.getByLabel('Email').fill('noor@example.com');
    await noor.getByLabel('Password').fill('correct horse battery');
    await noor.getByRole('button', { name: 'Join' }).click();
    await noor.getByRole('heading', { name: 'One more step' }).waitFor();
    await shot(noor, 'must-two-step');
    assert.equal(await noor.locator('.side').count(), 0);
    await setUp(noor, 'Set it up');
    await noor.getByRole('heading', { name: /Everything Northwind/ }).waitFor();
    // She leaves, and asks to be forgotten.
    await olga.goto(`${base}/settings/people`);
    const row = olga.locator('.row', { hasText: 'Noor Haddad' });
    await row.getByRole('button', { name: 'More for Noor Haddad' }).click();
    await shot(olga, 'person-menu');
    await olga.getByRole('menuitem', { name: 'Remove' }).click();
    await olga.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await noor.getByRole('heading', { name: /Sign in to/ }).waitFor();
    await row.getByRole('button', { name: 'More for Noor Haddad' }).click();
    await olga.getByRole('menuitem', { name: 'Forget this person' }).click();
    await olga.getByRole('dialog').getByRole('button', { name: 'Forget this person' }).click();
    await row.waitFor({ state: 'detached' });
    await noor.close();
    await olga.goto(`${base}/settings/signin`);
    await olga.getByRole('button', { name: 'Switch on', exact: true }).click();
    await olga.getByText('Copy this key now.').waitFor();
    await shot(olga, 'automatic-accounts');
    await olga.getByLabel(/^Everyone needs two-step sign-in/).uncheck();
    await olga.getByRole('button', { name: 'Save' }).first().click();
    await olga.getByText('Saved').waitFor();
  });
  await step('runs the examples in the docs', async () => {
    const code = (file, lang) => [...readFileSync(`docs/${file}.md`, 'utf8').replaceAll('\r\n', '\n').matchAll(new RegExp('^```' + lang + '\\n([\\s\\S]*?)^```', 'gm'))].map((m) => m[1]);
    // A plugin with a block, and one with an action
    const [stars, words] = code('plugins', 'js');
    for (const [about, js] of [[JSON.parse(code('plugins', 'json')[0]), stars], [{ id: 'words', name: 'Words', about: '', version: '1', author: '' }, words]]) {
      const zip = Buffer.from(zipSync({ 'plugin.json': strToU8(JSON.stringify(about)), 'client.js': strToU8(js) })).toString('base64');
      await olga.evaluate(async ([z, id]) => { const r = await fetch('/api/plugins', { method: 'POST', body: Uint8Array.from(atob(z), (c) => c.charCodeAt(0)) }); if (!r.ok) throw new Error(await r.text()); await fetch(`/api/plugins/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"on":true}' }); }, [zip, about.id]);
    }
    const id = await make('Reviews', 'One two three\n\n```stars\n4\n```\n\n```stars\nnine\n```');
    // Plugins often arrive after the page does. Make sure of it here.
    await olga.route('**/plugins/*/client.js*', async (r) => { await new Promise((f) => setTimeout(f, 600)); await r.continue(); });
    await olga.goto(`${base}/p/${id}`);
    await olga.getByText('★★★★☆').waitFor();
    await olga.getByText('Write a number from 0 to 5.').waitFor();
    await olga.locator('.bar .menu > button').click();
    await olga.getByRole('menuitem', { name: 'Count words' }).click();
    await olga.locator('.toast', { hasText: /\d+ words/ }).waitFor();
    // The API example, run as it is written
    const { key } = await send('/keys', { name: 'Docs', scope: 'write' });
    const script = code('api', 'js')[0].replace('https://wiki.example.com', base).replace("'Engineering'", "'Team'");
    await new Function('process', `return (async () => { ${script} })()`)({ env: { WIKI_KEY: key } });
    await olga.locator('.side').getByRole('link', { name: 'Release 2.4' }).waitFor();
    // The webhook check
    const hook = await send('/hooks', { kind: 'webhook', name: 'Program', url: 'http://localhost:4698/program', space: null, events: ['created'] });
    await send(`/hooks/${hook.id}/test`, {});
    await wait(() => called.length === 1, 'webhook call');
    const isReal = new Function('createHmac', 'timingSafeEqual', `${code('email-and-chat', 'js')[0].replace(/^import.*$/m, '')} return isReal;`)(createHmac, timingSafeEqual);
    assert.equal(isReal(called[0].headers, called[0].body, hook.secret), true);
    assert.equal(isReal(called[0].headers, `${called[0].body} `, hook.secret), false);
    assert.deepEqual(Object.keys(JSON.parse(called[0].body)), Object.keys(JSON.parse(code('email-and-chat', 'json')[0])));
  });
  await step('links to a page with an awkward title', async () => {
    const target = await make('Notes in C:\\old\\', 'Hello from the odd one.');
    await olga.goto(`${base}/p/${await make('Where to look', 'Start:')}?edit`);
    await olga.locator('.cm-content').click();
    await olga.keyboard.press('Control+End');
    await olga.keyboard.type(' [[Notes in');
    await olga.locator('.cm-tooltip-autocomplete li', { hasText: 'Notes in C:' }).waitFor();
    await olga.waitForTimeout(150);
    await olga.keyboard.press('Enter');
    await olga.locator('.status.saved').waitFor();
    await olga.getByRole('button', { name: 'Done' }).click();
    const a = olga.locator('.paper a', { hasText: 'Notes in C:\\old\\' });
    await a.waitFor();
    assert.equal(await a.getAttribute('href'), `/p/${target}`);
  });
  await step('opens a page with a # in its title, and still leads to a heading', async () => {
    const guide = await make('C# guide', 'Curly brackets.');
    const handbook = await make('Handbook', '## Holidays');
    await olga.goto(`${base}/p/${await make('Languages', '[[C# guide]] and [[Handbook#Holidays]] and [[Lost#One]]')}`);
    await olga.locator('.paper a', { hasText: 'C# guide' }).waitFor();
    assert.deepEqual(await olga.locator('.paper .prose a').evaluateAll((all) => all.map((a) => a.getAttribute('href') ?? a.dataset.create)), [`/p/${guide}`, `/p/${handbook}#holidays`, 'Lost']);
  });
  await step('speaks other languages', async () => {
    const state = await olga.context().storageState();
    for (const [lang, home, all] of [['de-DE', 'Start', /Alles, was Northwind/], ['ja-JP', 'ホーム', /Northwind/], ['hi-IN', 'होम', /Northwind/], ['pt-BR', 'Início', /Northwind/], ['zh-CN', '首页', /Northwind/], ['es-MX', 'Inicio', /Northwind/], ['fr-FR', 'Accueil', /Northwind/]]) {
      const page = await person({ storageState: state, locale: lang });
      await page.goto(`${base}/`);
      await page.locator('.side').getByRole('link', { name: home, exact: true }).waitFor();
      await page.getByRole('heading', { name: all }).waitFor();
      await shot(page, `home-${lang.slice(0, 2)}`);
      await page.goto(`${base}/settings/signin`);
      await page.locator('.main h2').first().waitFor();
      await shot(page, `signin-${lang.slice(0, 2)}`);
      await page.goto(`${base}${url}`);
      await page.locator('.paper h1').waitFor();
      assert.ok(await page.evaluate(() => { const m = document.querySelector('.main'); return m.scrollWidth <= m.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1; }), `${lang}: nothing sticks out sideways`);
      await shot(page, `page-${lang.slice(0, 2)}`);
      await page.close();
    }
  });
  await step('works on a phone, and in the dark', async () => {
    const state = await olga.context().storageState();
    const phone = await person({ viewport: { width: 390, height: 844 }, storageState: state, colorScheme: 'dark', hasTouch: true, isMobile: true });
    await phone.goto(`${base}/`);
    await phone.getByRole('button', { name: 'Open menu' }).click();
    await phone.locator('.side.showing').waitFor();
    await shot(phone, 'phone-menu');
    await phone.locator('.side').getByRole('link', { name: 'Writing a page' }).click();
    await phone.locator('.mermaid-box svg').waitFor();
    await shot(phone, 'phone-page');
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'nothing sticks out sideways');
    const night = await person({ storageState: state, colorScheme: 'dark' });
    await night.goto(`${base}/care`);
    await night.getByRole('heading', { name: 'Needs care' }).waitFor();
    await night.locator('.side').getByRole('link', { name: 'Writing a page' }).click();
    await night.locator('.mermaid-box svg').waitFor();
    await shot(night, 'dark');
    for (const [p, h] of [['/settings', 'Settings'], ['/settings/ai', 'Settings'], ['/settings/activity', 'Settings'], ['/notices', 'Notices']]) { await night.goto(base + p); await night.getByRole('heading', { name: h, exact: true }).waitFor(); await shot(night, `dark${p.replaceAll('/', '-')}`); }
  });
  assert.deepEqual(problems, []);
  console.log(`\nAll ${steps.length} steps passed.`);
} catch (e) {
  console.error(`\nFailed after "${steps.at(-1)}":\n${e.stack}`);
  if (problems.length) console.error(problems.join('\n'));
  if (shots) for (const [n, c] of browser.contexts().entries()) await c.pages()[0]?.screenshot({ path: join(shots, `fail-${n}.png`) }).catch(() => {});
  process.exitCode = 1;
} finally {
  others.forEach((o) => { o.closeAllConnections(); o.close(); });
  await browser.close();
  server.kill('SIGTERM');
  await new Promise((r) => server.once('exit', r));
  rmSync(data, { recursive: true, force: true });
}
