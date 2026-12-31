import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { type Person, attempt, set, state, t, toast, toClipboard, use } from './lib.ts';

export const px = (n: number) => `${n}px`;
type IconNode = [string, Record<string, string | number | undefined>][];
export function Icon({ i, size = 18 }: { i: unknown; size?: number }) {
  return <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{(i as IconNode).map(([Tag, attrs], n) => { const T = Tag as any; return <T key={n} {...attrs} />; })}</svg>;
}
/** The Wikeep mark: a book with a ribbon. */
export function Mark({ size, light }: { size: number; light?: boolean }) {
  const [a, b] = light ? ['var(--ribbon)', 'var(--cloth)'] : ['var(--ink)', 'var(--page)'];
  return <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true"><path fill={a} d="M8 10a6 6 0 0 1 6-6h42v56H14a6 6 0 0 1-6-6z" /><path fill={b} d="M14 49h42v5H14a2.5 2.5 0 0 1 0-5zM36 4h10v26l-5-5-5 5z" /></svg>;
}
export function IconButton({ i, label, on, badge, ...rest }: { i: unknown; label: string; on?: boolean; badge?: number } & JSX.IntrinsicElements['button']) {
  return <button type="button" {...rest} class={`icon-button ${on ? 'on' : ''}`} aria-label={badge ? `${label} (${badge})` : label} aria-pressed={on} title={label}><Icon i={i} />{badge ? <span class="badge">{badge > 99 ? '99+' : badge}</span> : null}</button>;
}
export function Avatar({ who, size = 24 }: { who: Person | null; size?: number }) {
  if (!who) return <span class="avatar" style={{ width: px(size), height: px(size), background: '#77817e' }}>?</span>;
  const letters = who.name.split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase();
  return <span class="avatar" style={{ width: px(size), height: px(size), background: who.color, fontSize: px(size * 0.42) }} title={who.name}>{letters}</span>;
}
export const Emoji = ({ icon, fallback }: { icon: string; fallback?: ComponentChildren }) => <span class="emoji" aria-hidden="true">{icon || fallback}</span>;

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select, textarea, a[href]';
export function Dialog({ title, wide, children }: { title: string; wide?: boolean; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    (el.querySelector<HTMLElement>('[autofocus]') ?? el.querySelector<HTMLElement>(`.dialog-body :is(${FOCUSABLE})`) ?? el).focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); set({ dialog: null }); }
      if (e.key === 'Tab') {
        const all = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent);
        const [first, last] = [all[0], all.at(-1)];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); before?.focus?.(); };
  }, []);
  return (
    <div class="veil" onMouseDown={(e) => { if (e.target === e.currentTarget) set({ dialog: null }); }}>
      <div class={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <h2>{title}</h2>
        <div class="dialog-body">{children}</div>
      </div>
    </div>
  );
}
export const open = (dialog: ComponentChildren) => set({ dialog });
export const close = () => set({ dialog: null });
export function Overlay() { return <>{use((s) => s.dialog)}</>; }

export function confirmThen(title: string, text: string, action: string, run: () => Promise<unknown>) {
  open(
    <Dialog title={title}>
      <p>{text}</p>
      <div class="actions"><button type="button" class="plain" onClick={close}>{t('Cancel')}</button><button type="button" class="danger" autofocus onClick={async () => { if ((await attempt(run)) !== undefined) close(); }}>{action}</button></div>
    </Dialog>);
}

export function Toast() {
  const m = use((s) => s.toast);
  return <div class="toast-place" role="status" aria-live="polite">{m && <div class={`toast ${m.bad ? 'bad' : ''}`} key={m.id}>{m.text}{m.undo && <button type="button" onClick={() => { m.undo!(); set({ toast: null }); }}>{t('Undo')}</button>}</div>}</div>;
}

/** A button that opens a small list of actions. */
export function Menu({ label, icon, items, align = 'right' }: { label: string; icon: unknown; align?: 'left' | 'right'; items: ({ text: string; run: () => void; bad?: boolean; icon?: unknown } | null | false | undefined)[] }) {
  const [show, setShow] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!show) return;
    box.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const away = (e: Event) => { if (!box.current?.contains(e.target as globalThis.Node)) setShow(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [show]);
  const key = (e: KeyboardEvent) => {
    if (!show) return;
    const all = [...box.current!.querySelectorAll<HTMLElement>('[role=menuitem]')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(at + 1) % all.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); all[(at - 1 + all.length) % all.length]?.focus(); }
    if (e.key === 'Escape') { e.stopPropagation(); setShow(false); box.current?.querySelector('button')?.focus(); }
  };
  return (
    <div class="menu" ref={box} onKeyDown={key}>
      <button type="button" class="icon-button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={show} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShow(!show); }}><Icon i={icon} /></button>
      {show && <div class={`menu-list ${align}`} role="menu">{items.map((m, n) => m && <button type="button" key={n} role="menuitem" class={m.bad ? 'bad' : ''} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShow(false); m.run(); }}>{m.icon ? <Icon i={m.icon} size={16} /> : null}{m.text}</button>)}</div>}
    </div>
  );
}

/** Copies text and says so. If the browser does not allow it, the text appears in a field to copy by hand. */
export async function copy(text: string, done = t('Copied')) {
  if (await toClipboard(text)) toast(done);
  else open(<Dialog title={t('Press Ctrl C to copy')}><textarea class="codes" readOnly rows={8} aria-label={t('Text to copy')} onFocus={(e) => e.currentTarget.select()}>{text}</textarea></Dialog>);
}
export function Copy({ text, label = t('Copy') }: { text: string; label?: string }) {
  return (
    <div class="copy-line">
      <input readOnly value={text} aria-label={t('Text to copy')} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" class="primary" onClick={async (e) => { const i = e.currentTarget.previousElementSibling as HTMLInputElement; if (await toClipboard(text)) toast(t('Copied')); else { i.select(); toast(t('Press Ctrl C to copy')); } }}>{label}</button>
    </div>
  );
}

/** A form that shows its own error and stops double clicks. */
export function Form({ children, action, run, cancel }: { children: ComponentChildren; action: string; run: (data: Record<string, string>) => Promise<unknown>; cancel?: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (busy) return;
      setBusy(true);
      setError('');
      const data = Object.fromEntries(new FormData(e.currentTarget as HTMLFormElement)) as Record<string, string>;
      try { await run(data); } catch (x) { setError((x as Error).message); }
      setBusy(false);
    }}>
      {children}
      {error && <p class="error" role="alert">{error}</p>}
      <div class="actions">{cancel && <button type="button" class="plain" onClick={close}>{t('Cancel')}</button>}<button type="submit" class="primary" disabled={busy}>{action}</button></div>
    </form>
  );
}
export function Field({ label, hint, ...rest }: { label: string; hint?: string } & JSX.IntrinsicElements['input']) {
  return <label class="field"><span>{label}</span><input {...(rest as any)} />{hint && <small>{hint}</small>}</label>;
}
export function Choice({ label, name, options, value, hint, onChange }: { label: string; name: string; value?: string; hint?: string; options: [string, string][]; onChange?: (v: string) => void }) {
  return <label class="field"><span>{label}</span><select name={name} defaultValue={value} onChange={(e) => onChange?.(e.currentTarget.value)}>{options.map(([v, name]) => <option key={v} value={v} selected={v === value}>{name}</option>)}</select>{hint && <small>{hint}</small>}</label>;
}
export function Check({ label, name, hint, checked }: { label: string; name: string; hint?: string; checked?: boolean }) {
  return <label class="check"><input type="checkbox" name={name} value="1" defaultChecked={checked} /><span>{label}{hint && <small>{hint}</small>}</span></label>;
}

export function useDark(): boolean {
  const theme = use((s) => s.version['theme']);
  const [dark, setDark] = useState(() => isDark());
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'); const f = () => setDark(isDark()); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [theme]);
  return dark;
}
export const isDark = () => { const t = document.documentElement.dataset.theme; return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches); };
export const editable = (spaceId: string) => (state.me?.spaces.find((s) => s.id === spaceId)?.level ?? 0) >= 2;
