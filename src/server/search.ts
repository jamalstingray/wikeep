import type { Access, Actor } from './core.ts';
import type { Db } from './db.ts';
import { type Hit, freshness, pageLinks, ranges, snippet } from '../shared/text.ts';
import * as report from './report.ts';

const quote = (w: string) => `"${w.replace(/"/g, '""')}"`;
const like = (w: string) => `%${w.replace(/[\\%_]/g, '\\$&')}%`;
const letters = (w: string) => [...w].length;

/** Works out the best rows first and only then reads their text, which can be long. `order` runs from small to large. */
const first = (order: string[], where: string, max: number, rest: string) => `WITH hits AS MATERIALIZED (SELECT p.n, ${order.map((o, i) => `${o} k${i}`).join(', ')} FROM pages_fts JOIN pages p ON p.n = pages_fts.rowid
  WHERE pages_fts MATCH ? AND ${where} ORDER BY ${order.map((_, i) => `k${i}`).join(', ')} LIMIT ${max}) ${rest} ORDER BY ${order.map((_, i) => `h.k${i}`).join(', ')}`;

/** Finds pages, and keeps what that needs in step with their text: the search index and the links between pages. */
export class Search {
  private timer: NodeJS.Timeout | undefined;
  private last = 0;
  /** Pages people are typing on, and when each may be indexed again. Large pages take longer, so they wait longer. */
  private resting = new Map<number, number>();
  /** Told about every page whose text was just read, for whoever needs something else from it. */
  indexed: (page: string, body: string) => void = () => {};
  constructor(private db: Db, private access: Access) {
    db.raw.function('nfc', { deterministic: true, directOnly: true }, (s) => String(s).normalize('NFC'));
  }

  /** Queue old pages once. Keep each entry searchable until its replacement is ready. */
  start() {
    this.db.tx(() => {
      if (this.db.setting('searchNfc')) return;
      this.db.raw.exec('INSERT OR IGNORE INTO to_index SELECT n FROM pages');
      this.db.setSetting('searchNfc', '1');
    });
    this.soon();
  }

  // ---------- the index ----------

  /** The database itself notes every page whose title or text changed, so nothing is missed, even after a crash. */
  private one(n: number) {
    const began = performance.now();
    const p = this.db.get<{ id: string; title: string; body: string }>('SELECT p.id, p.title, x.body FROM pages p JOIN texts x ON x.n = p.n WHERE p.n = ?', n);
    this.db.run('DELETE FROM pages_fts WHERE rowid = ?', n);
    if (p) {
      // The extra spaces and line ends let words of one or two letters be found at the very end too.
      const files = this.db.all<{ name: string }>('SELECT name FROM files WHERE page_id = ?', p.id).map((f) => f.name).join('\n');
      this.db.run('INSERT INTO pages_fts (rowid, title, body, files) VALUES (?, ?, ?, ?)',
        n, `${p.title.normalize('NFC')}  `, `${p.body.normalize('NFC')}\n\n`, files ? `${files.normalize('NFC')}\n\n` : '');
      const links = pageLinks(p.body).map((l) => [l.id ?? null, l.title ?? null, l.whole ?? null] as const);
      const had = this.db.all<{ a: string | null; b: string | null; c: string | null }>('SELECT to_id a, to_title b, whole c FROM links WHERE from_id = ? ORDER BY rowid', p.id);
      if (had.length !== links.length || had.some((h, i) => h.a !== links[i]![0] || h.b !== links[i]![1] || h.c !== links[i]![2])) {
        this.db.run('DELETE FROM links WHERE from_id = ?', p.id);
        for (const l of links) {
          this.db.run('INSERT INTO links VALUES (?, ?, ?, ?)', p.id, ...l);
          if (l[0]) this.db.run('INSERT OR IGNORE INTO gone SELECT ? WHERE NOT EXISTS (SELECT 1 FROM pages WHERE id = ?)', l[0], l[0]);
        }
      }
    }
    if (p) this.indexed(p.id, p.body);
    this.db.run('DELETE FROM to_index WHERE n = ?', n);
    if (this.resting.size > 5000) this.resting.clear();
    this.resting.set(n, Date.now() + Math.max(2000, (performance.now() - began) * 40));
  }
  /** Indexes one page straight away. Used for changes that are complete, unlike typing. */
  now(id: string) {
    const n = this.db.get<{ n: number }>('SELECT n FROM pages WHERE id = ?', id)?.n;
    if (n !== undefined) this.db.tx(() => this.one(n));
  }
  /** Indexes changed pages for a short while. True when nothing is left to do. */
  catchUp(ms = 40): boolean {
    const now = Date.now();
    const end = performance.now() + ms;
    for (const [n, at] of this.resting) if (at <= now) this.resting.delete(n);
    this.last = now;
    for (;;) {
      const rows = this.db.all<{ n: number }>('SELECT n FROM to_index WHERE n NOT IN (SELECT value FROM json_each(?)) LIMIT 50', JSON.stringify([...this.resting.keys()]));
      if (!rows.length) return !this.db.get('SELECT 1 FROM to_index LIMIT 1');
      let done = 0;
      this.db.tx(() => { for (const r of rows) { this.one(r.n); done++; if (performance.now() > end) break; } });
      if (performance.now() > end) return false;
      if (!done) return true;
    }
  }
  /** Indexes changed pages in the background, in short turns so nobody waits. */
  soon(ms = 2500) {
    if (this.timer && ms > 100) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      let left = true;
      try { left = !this.catchUp(); } catch (e) { report.problem(`Search is not up to date yet, and will be tried again. ${(e as Error).message}`); this.soon(30_000); return; }
      if (left) this.soon(this.db.get('SELECT 1 FROM to_index WHERE n NOT IN (SELECT value FROM json_each(?)) LIMIT 1', JSON.stringify([...this.resting.keys()])) ? 20 : 2500);
    }, ms);
    this.timer.unref();
  }
  /** Nobody is typing on this page any more, so index what they wrote. */
  settled(id: string) {
    const n = this.db.get<{ n: number }>('SELECT p.n FROM pages p JOIN to_index i ON i.n = p.n WHERE p.id = ?', id)?.n;
    if (n === undefined) return;
    this.resting.delete(n);
    this.soon(50);
  }
  /** Before searching, picks up what was typed a moment ago. */
  fresh() { if (Date.now() - this.last > 1000) try { this.catchUp(15); } catch { /* search with what there is */ } }
  stop() { clearTimeout(this.timer); }

  /** The index holds pieces of three characters. A shorter word is found as any piece that begins with it. */
  private short(word: string): string {
    const w = word.toLowerCase();
    const pieces = this.db.all<{ term: string }>('SELECT term FROM pages_vocab WHERE term >= ? AND term < ? LIMIT 1200', w, `${w}\u{10ffff}`).map((t) => quote(t.term));
    if (!pieces.length) return '';
    // One letter of an alphabet is on nearly every page, so only titles count.
    return `${letters(w) === 1 && !/\p{Script=Han}/u.test(w) ? 'title : ' : ''}(${pieces.join(' OR ')})`;
  }

  // ---------- finding ----------

  find(actor: Actor, q: string, opts: { space?: string; tag?: string; limit?: number } = {}) {
    const can = this.access.filter(actor.user);
    const limit = Math.min(Math.max(1, opts.limit ?? 20), 50);
    const text = q.normalize('NFC').trim().slice(0, 200);
    const words = [...new Set(text.split(/\s+/).filter(Boolean))].slice(0, 12);
    if (!this.access.spaces(actor.user).size || (!words.length && !opts.tag)) return [];

    const only = `p.trashed_at IS NULL AND ${can.sql}${opts.space ? ' AND p.space_id = ?' : ''}${opts.tag ? ' AND p.id IN (SELECT page_id FROM tags WHERE tag = ?)' : ''}`;
    const args = [...can.args, ...(opts.space ? [opts.space] : []), ...(opts.tag ? [opts.tag] : [])];
    const full = 'SELECT p.id, nfc(p.title) title, p.icon, x.body, p.space_id, p.parent_id, p.updated_at, s.name space_name, s.icon space_icon FROM hits h JOIN pages p ON p.n = h.n JOIN texts x ON x.n = h.n JOIN spaces s ON s.id = p.space_id';
    const title = ['-(nfc(p.title) = ? COLLATE NOCASE)', '-(instr(lower(nfc(p.title)), lower(?)) = 1)', '-(instr(lower(nfc(p.title)), lower(?)) > 0)'];
    let rows: any[] = [];
    if (words.length) {
      const long = words.every((w) => letters(w) >= 3);
      const match = words.map((w) => (letters(w) >= 3 ? quote(w) : this.short(w)));
      const best = (expression: string, order: string[], max: number, ...more: string[]) => this.db.all<any>(first(order, only, max, full), ...more, expression, ...args);
      if (match.every(Boolean)) rows = best(match.join(' AND '), [...title, long ? 'bm25(pages_fts, 8.0, 1.0, 2.0)' : '-p.updated_at'], limit, text, text, text);
      const all = [...text.toLowerCase().replace(/\s+/g, ' ')];
      if (!rows.length && all.length >= 5) {
        // Nothing matched exactly. Look for titles that share most of their three-letter pieces, which forgives typing mistakes.
        const pieces = [...new Set(all.slice(0, -2).map((_, i) => all.slice(i, i + 3).join('')))];
        rows = best(`title : (${pieces.map(quote).join(' OR ')})`, ['bm25(pages_fts, 8.0, 0.0, 0.0)'], 40)
          .filter((r) => pieces.filter((t) => r.title.toLowerCase().includes(t)).length >= Math.max(2, pieces.length * 0.4)).slice(0, 8);
      }
    } else rows = this.db.all(`WITH hits AS MATERIALIZED (SELECT p.n, p.updated_at k0 FROM pages p WHERE ${only} ORDER BY k0 DESC LIMIT ${limit}) ${full} ORDER BY h.k0 DESC`, ...args);
    /** The file that made a page match, such as "budget.xlsx", when neither its title nor its text holds the words. */
    const file = (id: string, title: string, body: string) => {
      const low = `${title}\n${body}`.toLowerCase();
      const only = words.find((w) => !low.includes(w.toLowerCase()));
      return only ? this.db.get<{ name: string }>("SELECT name FROM files WHERE page_id = ? AND nfc(name) LIKE ? ESCAPE '\\' ORDER BY name LIMIT 1", id, like(only))?.name ?? '' : '';
    };
    return rows.map((r) => {
      const body = (r.body as string).normalize('NFC');
      return {
        file: file(r.id, r.title, body),
        id: r.id as string, title: r.title as string, icon: r.icon as string, space: { id: r.space_id as string, name: r.space_name as string, icon: r.space_icon as string },
        parent: r.parent_id as string | null, updatedAt: r.updated_at as number,
        titleMarks: ranges(r.title, words), hit: snippet(body, words) as Hit,
      };
    });
  }

  /** Pages that bear on a question, best first, with the parts that matter. Any word may match, unlike in search. */
  related(actor: Actor, question: string, limit: number) {
    const can = this.access.filter(actor.user);
    const pieces = new Set<string>();
    // Marks belong to the letter before them. In Hindi, Bengali, Tamil or Thai they are the vowels.
    for (const token of question.normalize('NFC').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []) {
      const w = token.toLowerCase();
      const all = [...w];
      if (/^[A-Z]{2}$/.test(token)) pieces.add(w);
      else if (/^[a-z0-9]+$/.test(w)) {
        if (all.length >= 3 && !COMMON.has(w)) pieces.add(w.length > 5 ? w.replace(/(ing|ed|es|s)$/, '') : w);
      } else for (let i = 0; i + 3 <= all.length; i++) pieces.add(all.slice(i, i + 3).join(''));
    }
    if (!this.access.spaces(actor.user).size || !pieces.size) return [];
    const words = [...pieces].slice(0, 60);
    const long = words.filter((w) => letters(w) >= 3);
    const acronyms = words.filter((w) => letters(w) === 2);
    const visible = `p.trashed_at IS NULL AND p.is_template = 0 AND ${can.sql}`;
    const best = (expression: string, max: number, more = '', args: string[] = []) => this.db.all<any>(first(['bm25(pages_fts, 6.0, 1.0, 0.5)'], visible, max, `SELECT p.id, p.title, p.icon, x.body, p.review_days, p.checked_at, p.created_at, s.name space FROM hits h JOIN pages p ON p.n = h.n JOIN texts x ON x.n = h.n JOIN spaces s ON s.id = p.space_id ${more}`), expression, ...can.args, ...args);
    const rows = long.length ? best(long.map(quote).join(' OR '), limit) : [];
    // An acronym like HR is too short for the index, so look it up as a whole word: HR followed by anything but a letter or number.
    if (acronyms.length && rows.length < limit) {
      const ends = acronyms.flatMap((w) => this.db.all<{ term: string }>('SELECT term FROM pages_vocab WHERE term >= ? AND term < ?', w, `${w}\u{10ffff}`).map((t) => t.term).filter((t) => /[^\p{L}\p{N}]$/u.test(t)));
      const whole = acronyms.map(() => "(' ' || (p.title || ' ' || x.body) || ' ') GLOB ?").join(' OR ');
      const seen = new Set(rows.map((r) => r.id));
      if (ends.length) rows.push(...best(ends.map(quote).join(' OR '), 200, `WHERE ${whole}`, acronyms.map((w) => `*[^A-Za-z0-9]${w.toUpperCase()}[^A-Za-z0-9]*`)).filter((r) => !seen.has(r.id)).slice(0, limit - rows.length));
    }
    return rows.map((r) => ({ id: r.id as string, title: r.title as string, icon: r.icon as string, space: r.space as string, due: freshness(r).state === 'due', text: excerpt(r.body, words, 3500) }));
  }
}

const COMMON = new Set('all any new now off one out own per say see set two way yes and are but can did for get had has her him his how its may not our she the too use was who why you about above after again also been before being below between both cannot come could does doing done down each find from have having here into just know like made make many more most much must need only other over same should some such take tell than that their them then there these they this those through under until very want were what when where which while will with would your'.split(' '));

/** The parts of a long page that hold the most of these words, in their original order. */
export function excerpt(body: string, words: string[], max: number): string {
  if (body.length <= max) return body;
  const parts = body.split(/\n(?=#{1,6} |\n)/).flatMap((p) => p.match(/[\s\S]{1,900}/g) ?? []);
  const scored = parts.map((text, i) => { const low = text.toLowerCase(); return { text, i, score: words.reduce((n, w) => n + (low.includes(w) ? 1 : 0), 0) + (i === 0 ? 0.5 : 0) }; });
  const pick: typeof scored = [];
  let size = 0;
  for (const p of [...scored].sort((a, b) => b.score - a.score || a.i - b.i)) { if (size + p.text.length > max) continue; pick.push(p); size += p.text.length; }
  return pick.sort((a, b) => a.i - b.i).map((p, n) => (n && p.i !== pick[n - 1]!.i + 1 ? `[…]\n${p.text}` : p.text)).join('\n');
}
