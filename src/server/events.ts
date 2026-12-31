import type { ServerResponse } from 'node:http';
import type { Access, People } from './core.ts';
import type { Db } from './db.ts';
import type { Event, Pages } from './pages.ts';

/** Where the news goes: an answer that never ends, or a socket for connections that hold such answers back. */
export type Pipe = Pick<ServerResponse, 'writableLength'> & { write(text: string): unknown; end(): unknown; destroy(): unknown; on(event: 'close', run: () => void): unknown };
interface Stream { res: Pipe; user: string; session: string }
type Reach = ReturnType<Access['reach']>;
/** One thing to tell people. `who` says which wording someone gets, or nothing if it is not for them. */
interface Message { who: (r: Reach, user: string) => string; text: (wording: string) => string }

const BATCH = 60;
/** While someone types, others hear about that page this often. */
const TYPING = 2000;
const MAX_WAITING = 1024 * 1024;

/** Tells open browsers what changed. Changes are gathered for a moment, so a busy wiki sends a few messages and not thousands. */
export class Events {
  private streams = new Set<Stream>();
  private waiting: Event[] = [];
  private timer: NodeJS.Timeout | undefined;
  private told = new Map<string, number>();
  private pulse: NodeJS.Timeout;
  sent = 0;

  constructor(private db: Db, private access: Access, private people: People, private pages: Pages, private recheck: () => void) {
    this.pulse = setInterval(() => { for (const s of this.streams) this.write(s, ':\n\n'); }, 25_000);
    this.pulse.unref();
  }

  add(res: Pipe, user: string, session: string) {
    const s: Stream = { res, user, session };
    this.streams.add(s);
    res.on('close', () => this.streams.delete(s));
  }
  get open() { return this.streams.size; }
  /** How many different people have the wiki open. */
  get here() { return new Set([...this.streams].map((s) => s.user)).size; }
  drop(user: string, session?: string) { for (const s of [...this.streams]) if (s.user === user && (session === undefined || s.session === session)) { this.streams.delete(s); s.res.end(); } }

  emit(e: Event) {
    this.db.after(() => {
      // Losing access takes effect at once, not with the next batch.
      if (e.type === 'tree' || e.type === 'spaces') this.recheck();
      this.waiting.push(e);
      this.timer ??= setTimeout(() => this.send(), BATCH);
    });
  }

  private write(s: Stream, text: string) {
    // A browser that stopped reading would fill our memory. It reconnects and catches up by itself.
    if (s.res.writableLength > MAX_WAITING) { this.streams.delete(s); s.res.destroy(); return; }
    s.res.write(text);
    this.sent++;
  }

  private gather(): Message[] {
    const now = Date.now();
    const list = new Map<string, Message>();
    const trees = new Map<string, Set<string> | null>();
    const later: Event[] = [];
    const plain = (key: string, e: object, who: Message['who']) => { if (!list.has(key)) { const text = JSON.stringify(e); list.set(key, { who, text: () => text }); } };
    const sees = (r: Reach, space: string, guard?: string | null) => (r.spaces.has(space) && (!guard || r.views.has(guard)) ? '1' : '');
    const place = (page: string) => this.db.get<{ space_id: string; guard: string | null }>('SELECT space_id, guard FROM pages WHERE id = ?', page);
    if (this.told.size > 10_000) for (const [k, at] of this.told) if (now - at > TYPING) this.told.delete(k);
    for (const e of this.waiting) {
      if (e.type === 'spaces') plain('spaces', { type: 'spaces' }, () => '1');
      else if (e.type === 'notices') plain(`notices ${e.user}`, { type: 'notices' }, (_r, user) => (user === e.user ? '1' : ''));
      else if (e.type === 'suggestions') { const at = e.page ? place(e.page) : null; plain(`suggestions ${e.space} ${at?.guard}`, { type: 'suggestions', space: e.space }, (r) => sees(r, e.space, at?.guard)); }
      else if (e.type === 'tree') { const had = trees.get(e.space); trees.set(e.space, !e.pages || had === null ? null : new Set([...(had ?? []), ...e.pages])); } else {
        if (e.type === 'page') {
          if (list.has(`page ${e.page}`)) continue;
          if (now - (this.told.get(e.page) ?? 0) < TYPING) { later.push(e); continue; }
          this.told.set(e.page, now);
        }
        const at = place(e.page);
        if (at) plain(`${e.type} ${e.page}`, { type: e.type, space: at.space_id, page: e.page }, (r) => sees(r, at.space_id, at.guard));
      }
    }
    for (const [space, ids] of trees) {
      if (!ids || ids.size > 200) { plain(`tree ${space}`, { type: 'tree', space }, (r) => sees(r, space)); continue; }
      const now = new Map(this.pages.nodes(space, [...ids]).map((x) => [x.node.id, x]));
      const guards = [...new Set([...now.values()].map((x) => x.guard).filter((g) => g !== null))];
      list.set(`tree ${space}`, {
        // One wording for each set of limited pages that somebody can open.
        who: (r) => (r.spaces.has(space) ? `1${guards.map((g) => (r.views.has(g) ? '1' : '0')).join('')}` : ''),
        text: (w) => {
          const shown = [...now.values()].filter((x) => x.guard === null || w[guards.indexOf(x.guard) + 1] === '1').map((x) => x.node);
          const here = new Set(shown.map((n) => n.id));
          return JSON.stringify({ type: 'tree', space, set: shown, gone: [...ids].filter((id) => !here.has(id)) });
        },
      });
    }
    this.waiting = later.filter((e, i) => later.findIndex((x) => x.type === e.type && (x as any).page === (e as any).page) === i);
    return [...list.values()];
  }

  private send() {
    this.timer = undefined;
    const messages = this.gather();
    if (this.waiting.length) this.timer = setTimeout(() => this.send(), 500);
    if (!messages.length) return;
    const made = new Map<string, string>();
    const users = new Map<string, Stream[]>();
    for (const s of this.streams) { const l = users.get(s.user); if (l) l.push(s); else users.set(s.user, [s]); }
    for (const [id, streams] of users) {
      const user = this.people.byId(id);
      if (!user || user.disabled) { for (const s of streams) { this.streams.delete(s); s.res.end(); } continue; }
      const reach = this.access.reach(user);
      const wording = messages.map((m) => m.who(reach, id));
      const key = wording.join();
      let text = made.get(key);
      if (text === undefined) made.set(key, (text = messages.map((m, i) => (wording[i] ? `data: ${m.text(wording[i]!)}\n\n` : '')).join('')));
      if (text) for (const s of streams) this.write(s, text);
    }
  }

  stop() {
    clearInterval(this.pulse);
    clearTimeout(this.timer);
    for (const s of this.streams) s.res.end();
  }
}
