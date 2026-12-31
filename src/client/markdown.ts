import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';
import { blocks, msg, t, toClipboard } from './lib.ts';
import { headingId, uniqueHeadingId } from '../shared/text.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NOTES: Record<string, string> = { NOTE: msg('Note'), TIP: msg('Tip'), IMPORTANT: msg('Important'), WARNING: msg('Warning'), CAUTION: msg('Caution') };

export interface RenderOptions { links?: Record<string, string | null>; filesFrom?: string; pageLink?: (id: string) => string }

/** Turns page text into safe HTML. Everything passes through a sanitizer at the end, whatever the page says. */
export function render(md: string, opts: RenderOptions = {}): string {
  const used = new Set<string>();
  const marked = new Marked({ gfm: true, breaks: true });
  marked.use({
    extensions: [
      {
        name: 'wiki', level: 'inline', start: (s) => s.indexOf('[['),
        tokenizer(src) { const m = /^\[\[([^\[\]|\n]{1,200})(?:\|([^\[\]\n]{1,200}))?\]\]/.exec(src); return m ? { type: 'wiki', raw: m[0], to: m[1]!.trim(), label: (m[2] ?? m[1])!.trim() } : undefined; },
        renderer(tok) {
          // A page can have a # in its title. Only when there is no such page, what follows the # is a heading.
          const to = String(tok.to);
          const [title, hash] = (opts.links?.[to.toLowerCase()] ? [to] : to.split('#')) as [string, string?];
          const id = opts.links?.[title.trim().toLowerCase()];
          return id ? `<a href="${opts.pageLink?.(id) ?? `/p/${id}`}${hash ? `#${esc(headingId(hash))}` : ''}">${esc(tok.label)}</a>` : `<a class="missing" data-create="${esc(title.trim())}" title="${esc(t('This page does not exist yet.'))}">${esc(tok.label)}</a>`;
        },
      },
      {
        name: 'mathBlock', level: 'block', start: (s) => s.indexOf('$$'),
        tokenizer(src) { const m = /^\$\$[ \t]*\n?((?:(?!\n[ \t]*\n)[\s\S])+?)\n?[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src); return m ? { type: 'mathBlock', raw: m[0], tex: m[1]!.trim() } : undefined; },
        renderer: (t) => `<div class="math" data-block="1">${esc(t.tex)}</div>`,
      },
      {
        name: 'math', level: 'inline', start: (s) => s.indexOf('$'),
        tokenizer(src) { const m = /^\$(?![\s$])((?:\\.|[^\\\n$])+?)(?<!\s)\$(?!\d)/.exec(src); return m ? { type: 'math', raw: m[0], tex: m[1]! } : undefined; },
        renderer: (t) => `<span class="math">${esc(t.tex)}</span>`,
      },
    ],
    renderer: {
      heading({ tokens, depth, text }: Tokens.Heading) {
        const id = uniqueHeadingId(text || 'section', used);
        
        
        
        const inner = this.parser.parseInline(tokens);
        return `<h${depth} id="s-${esc(id)}">${inner}<a class="anchor" href="#${esc(id)}" aria-label="${esc(t('Link to this heading'))}">#</a></h${depth}>`;
      },
      code({ text, lang }: Tokens.Code) {
        const name = /^[\w+#.-]+/.exec(lang ?? '')?.[0] ?? '';
        if (name === 'mermaid') return `<div class="mermaid-box"><pre class="mermaid-src">${esc(text)}</pre></div>`;
        return `<div class="code"><pre><code${name ? ` data-lang="${esc(name)}"` : ''}>${esc(text)}</code></pre></div>`;
      },
      blockquote({ tokens, raw }: Tokens.Blockquote) {
        const kind = /^ {0,3}> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(raw)?.[1]?.toUpperCase();
        if (!kind) return `<blockquote>${this.parser.parse(tokens)}</blockquote>`;
        const inner = this.parser.parse(tokens).replace(/^<p>\[![A-Za-z]+\]\s*(?:<br>)?/, '<p>').replace(/^<p>\s*<\/p>/, '');
        return `<div class="note note-${kind.toLowerCase()}"><strong>${t(NOTES[kind]!)}</strong>${inner}</div>`;
      },
      table({ header, rows }: Tokens.Table) {
        const cell = (c: Tokens.TableCell, tag: string) => `<${tag}${c.align ? ` class="${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        return `<div class="table"><table><thead><tr>${header.map((c) => cell(c, 'th')).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => cell(c, 'td')).join('')}</tr>`).join('')}</tbody></table></div>`;
      },
    },
  });
  const dirty = marked.parse(md, { async: false });
  const box: DocumentFragment = DOMPurify.sanitize(dirty, {
    RETURN_DOM_FRAGMENT: true, ADD_ATTR: ['target'],
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'dialog'],
    FORBID_ATTR: ['style'], ALLOW_DATA_ATTR: true, SANITIZE_NAMED_PROPS: false,
  })!;
  for (const i of box.querySelectorAll('input')) { if (i.type !== 'checkbox') { i.remove(); continue; } i.disabled = true; i.closest('li')?.classList.add('task'); }
  for (const a of box.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const href = a.getAttribute('href')!;
    if (/^https?:/i.test(href) && !href.startsWith(`${location.origin}/`)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; a.classList.add('out'); }
    const inner = /^\/p\/([a-z0-9]+)/.exec(href);
    if (inner && opts.pageLink) a.setAttribute('href', opts.pageLink(inner[1]!));
    if (opts.filesFrom && href.startsWith('/files/')) a.setAttribute('href', opts.filesFrom + href);
    if (/^\/files\//.test(href)) a.classList.add('file');
  }
  for (const m of box.querySelectorAll('img, video, audio, source')) {
    const src = m.getAttribute('src');
    if (opts.filesFrom && src?.startsWith('/files/')) m.setAttribute('src', opts.filesFrom + src);
    if (m.tagName === 'IMG') m.setAttribute('loading', 'lazy');
  }
  const holder = document.createElement('div');
  holder.append(box);
  return holder.innerHTML;
}

/** Sites whose players and boards can be shown inside a page. The server allows the same ones and no others. */
const PLAYERS: [name: string, address: RegExp, frame: (m: RegExpExecArray) => string][] = [
  ['YouTube', /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/, (m) => `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1`],
  ['Vimeo', /^https:\/\/(?:www\.)?vimeo\.com\/(\d+)/, (m) => `https://player.vimeo.com/video/${m[1]}?autoplay=1&dnt=1`],
  ['Loom', /^https:\/\/(?:www\.)?loom\.com\/share\/([0-9a-f]{32})/, (m) => `https://www.loom.com/embed/${m[1]}?autoplay=1`],
  ['Figma', /^https:\/\/(?:www\.)?figma\.com\/(?:file|design|proto|board)\/[\w-]+/, (m) => `https://www.figma.com/embed?embed_host=wikeep&url=${encodeURIComponent(m.input)}`],
  ['Google Docs', /^https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([\w-]+)/, (m) => `https://docs.google.com/${m[1]}/d/${m[2]}/preview`],
  ['Miro', /^https:\/\/miro\.com\/app\/board\/([\w=-]+)/, (m) => `https://miro.com/app/live-embed/${m[1]}/`],
  ['CodePen', /^https:\/\/codepen\.io\/([\w-]+)\/pen\/(\w+)/, (m) => `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`],
];
/** A link alone on its line becomes a frame, but only once the reader asks for it. Until then the other site hears nothing. */
function frames(el: HTMLElement) {
  for (const p of el.querySelectorAll<HTMLElement>('p')) {
    const a = p.childElementCount === 1 && p.firstElementChild instanceof HTMLAnchorElement ? p.firstElementChild : null;
    if (!a || p.textContent!.trim() !== a.textContent || !/^https?:/.test(a.textContent)) continue;
    const found = PLAYERS.map(([name, re, frame]) => { const m = re.exec(a.href); return m && { name, src: frame(m) }; }).find((x) => x);
    if (!found) continue;
    const box = document.createElement('div');
    box.className = 'frame';
    const show = document.createElement('button');
    show.type = 'button';
    show.textContent = t('Show from {0}', found.name);
    show.onclick = () => { const f = document.createElement('iframe'); f.src = found.src; f.title = found.name; f.allow = 'fullscreen; autoplay; clipboard-write; encrypted-media; picture-in-picture'; f.referrerPolicy = 'strict-origin-when-cross-origin'; f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation'); show.replaceWith(f); };
    p.replaceWith(box);
    box.append(show, a);
  }
}

let diagrams = 0;
/** Colors code and draws math and diagrams, loading each tool only when a page needs it. */
export async function enhance(el: HTMLElement, dark: boolean) {
  frames(el);
  for (const c of el.querySelectorAll<HTMLElement>('.code code[data-lang]')) {
    const b = blocks.get(c.dataset.lang!);
    if (!b) continue;
    const place = document.createElement('div');
    place.className = `plugin-block plugin-${c.dataset.lang}`;
    const text = c.textContent ?? '';
    c.closest('.code')!.replaceWith(place);
    void (async () => b.draw(place, text, { dark }))().catch((e) => { place.textContent = `${b.title}: ${String((e as Error).message)}`; place.classList.add('diagram-error'); });
  }
  const code = [...el.querySelectorAll<HTMLElement>('.code code')];
  for (const c of code) {
    const box = c.closest('.code')!;
    if (box.querySelector('.copy')) continue;
    const b = document.createElement('button');
    b.className = 'copy';
    b.type = 'button';
    b.textContent = t('Copy');
    b.onclick = async () => {
      if (await toClipboard(c.textContent ?? '')) { b.textContent = t('Copied'); setTimeout(() => { b.textContent = t('Copy'); }, 1500); } else { getSelection()?.selectAllChildren(c); b.textContent = t('Press Ctrl C'); }
    };
    box.append(b);
  }
  const jobs: Promise<unknown>[] = [];
  if (code.some((c) => c.dataset.lang)) {
    jobs.push(import('highlight.js/lib/common').then(({ default: hljs }) => {
      for (const c of code) if (c.dataset.lang && !c.dataset.done && hljs.getLanguage(c.dataset.lang)) { c.innerHTML = hljs.highlight(c.textContent ?? '', { language: c.dataset.lang, ignoreIllegals: true }).value; c.dataset.done = '1'; }
    }));
  }
  const math = [...el.querySelectorAll<HTMLElement>('.math:not([data-done])')];
  if (math.length) {
    jobs.push(import('./math.ts').then(({ katex }) => {
      for (const m of math) { const tex = m.textContent ?? ''; try { katex.render(tex, m, { displayMode: !!m.dataset.block, throwOnError: false, trust: false, maxExpand: 500 }); } catch { m.textContent = tex; } m.dataset.done = '1'; }
    }));
  }
  const boxes = [...el.querySelectorAll<HTMLElement>('.mermaid-box:not([data-done])')];
  if (boxes.length) {
    jobs.push(import('mermaid').then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral', fontFamily: 'inherit' });
      for (const b of boxes) {
        const src = b.querySelector('.mermaid-src')?.textContent ?? '';
        b.dataset.done = '1';
        try { b.innerHTML = (await mermaid.render(`diagram-${++diagrams}`, src)).svg; } catch (e) {
          document.getElementById(`ddiagram-${diagrams}`)?.remove();
          const p = document.createElement('p');
          p.className = 'diagram-error';
          p.textContent = t('This diagram has a mistake: {0}', String((e as Error).message).split('\n').slice(0, 2).join(' '));
          b.prepend(p);
        }
      }
    }));
  }
  await Promise.allSettled(jobs);
}
