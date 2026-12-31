import { AtSign, ClipboardCheck, Crown, Download, Ellipsis, FileText, Import, KeyRound, Link2Off, LogOut, Menu as MenuIcon, Star, UserMinus, UserX, Users } from 'lucide';
import { useEffect, useRef, useState } from 'preact/hooks';
import { type Me, type Person, LANGUAGES, ago, api, attempt, count, day, exact, go, keep, loadMe, loadPlugins, loadTree, pagePath, set, state, t, toast, tx, use, useLoad } from './lib.ts';
import { Prose, type Suggestion, SuggestionCard } from './page.tsx';
import { askTemplate, link, newPage, newSpace } from './shell.tsx';
import { AutomaticAccounts, AwaySettings, Devices, LeftSpaces, MyData, RulesSettings } from './account.tsx';
import { Internet } from './internet.tsx';
import { LOOKS, applyTheme } from './looks.ts';
import { HealthSettings } from './health.tsx';
import { ChatSettings, ExtraSettings, Groups, SignInSettings, WikiSettings } from './admin.tsx';
import { Avatar, Check, Choice, Copy, Dialog, Emoji, Field, Form, Icon, Mark, Menu, close, confirmThen, copy, open, isDark } from './ui.tsx';

export function SmallBar({ title }: { title: string }) {
  return <header class="bar only-small"><button type="button" class="icon-button" aria-label={t('Open menu')} onClick={() => set({ menu: true })}><Icon i={MenuIcon} /></button><strong>{title}</strong></header>;
}
interface Item { id: string; title: string; icon: string; space: string; updatedAt: number; updatedVia: string; updatedBy: Person | null; owner: Person | null; fresh: { state: string; dueAt: number | null } }
const PageRow = ({ p, note }: { p: Item; note?: any }) => <a class="row" {...link(pagePath(p))}><Emoji icon={p.icon} fallback={<Icon i={FileText} />} /><span class="grow"><strong>{p.title}</strong><small>{note ?? <>{p.space}{p.updatedBy ? `, ${t(p.updatedVia === 'ai' ? 'changed by {0} using AI' : 'changed by {0}', p.updatedBy.name)}` : ''}</>}</small></span><time title={exact(p.updatedAt)}>{ago(p.updatedAt)}</time></a>;

export function Home() {
  const me = use((s) => s.me)!;
  const v = use((s) => s.version['home'] ?? 0);
  const { data, error } = useLoad(() => api<{ recent: Item[]; visited: Item[]; starred: Item[]; toRead: { id: string; title: string; icon: string; space: string; by: string }[] }>('/home'), [v]);
  const spaces = me.spaces.filter((s) => s.level >= 2);
  const first = spaces[0];
  return (
    <div class="sheet home">
      <p class="label">{t('Team wiki')}</p>
      <h1>{tx('Everything {0} knows.', <em>{me.team}</em>)}</h1>
      {first && <div class="start"><button type="button" class="primary" onClick={() => void newPage(first.id)}>{t('Write a page')}</button><button type="button" onClick={() => askTemplate(first.id)}>{t('Start from a template')}</button></div>}
      {error && <p class="error">{error.message}</p>}
      {!me.spaces.length && <p class="empty">{me.user.role === 'guest' ? t('You have not been added to a space yet. Ask the person who invited you.') : <>{t('There are no spaces yet.')}{' '}{me.rules.canMakeSpaces && <button type="button" class="link" onClick={newSpace}>{t('Create one')}</button>}</>}</p>}
      {data && data.toRead.length > 0 && <section><h2>{t('Please read')}</h2><div class="rows">{data.toRead.map((p) => <a class="row" key={p.id} {...link(pagePath(p))}><Emoji icon={p.icon} fallback={<Icon i={ClipboardCheck} />} /><span class="grow"><strong>{p.title}</strong><small>{p.by ? t('{0} asks you to read this', p.by) : p.space}</small></span></a>)}</div></section>}
      {data && <div class="columns">
        <section><h2>{t('Changed lately')}</h2><div class="rows">{data.recent.map((p) => <PageRow key={p.id} p={p} />)}</div></section>
        <div>
          {data.starred.length > 0 && <section><h2><Icon i={Star} size={16} />{t('Starred')}</h2><div class="rows">{data.starred.map((p) => <PageRow key={p.id} p={p} note={p.space} />)}</div></section>}
          {data.visited.length > 0 && <section><h2>{t('You opened')}</h2><div class="rows">{data.visited.map((p) => <PageRow key={p.id} p={p} note={p.space} />)}</div></section>}
        </div>
      </div>}
    </div>
  );
}

export function Care() {
  const v = use((s) => s.version['home'] ?? 0);
  const { data, error, reload } = useLoad(() => api<{ due: Item[]; broken: { id: string; title: string; icon: string; space: string; missing: string[] }[]; suggestions: Suggestion[] }>('/care'), [v]);
  const clean = data && !data.due.length && !data.broken.length && !data.suggestions.length;
  return (
    <div class="sheet">
      <h1>{t('Needs care')}</h1>
      <p class="lead">{t('Pages that are due for a check, links that go nowhere, and edits waiting for your answer.')}</p>
      {error && <p class="error">{error.message}</p>}
      {clean && <p class="empty">{t('Everything is in order. To have a page show up here on a schedule, open it and choose “Set up checks”.')}</p>}
      {data && data.suggestions.length > 0 && <section><h2>{t('Suggested edits')}</h2>{data.suggestions.map((g) => <SuggestionCard key={g.id} g={g} canEdit onDone={reload} />)}</section>}
      {data && data.due.length > 0 && <section><h2>{t('Due for a check')}</h2><div class="rows">{data.due.map((p) => <PageRow key={p.id} p={p} note={<><span class={`due-dot ${p.fresh.state}`} />{p.fresh.state === 'due' ? t('Was due') : t('Due')} {ago(p.fresh.dueAt!)}. {p.owner ? t('{0} looks after it.', p.owner.name) : t('No one looks after it.')}</>} />)}</div></section>}
      {data && data.broken.length > 0 && <section><h2>{t('Links that go nowhere')}</h2><div class="rows">{data.broken.map((b) => <a class="row" key={b.id} {...link(pagePath(b))}><Icon i={Link2Off} /><span class="grow"><strong>{b.title}</strong><small>{tx('Points to {0}', b.missing.map((m) => `“${m}”`).join(', '))}</small></span><small>{b.space}</small></a>)}</div></section>}
    </div>
  );
}

/** Waits for a long job on the server, and says how far it is. */
async function finished<T>(job: string, say: (part: number) => void): Promise<T> {
  for (let wait = 150; ; wait = Math.min(wait * 1.5, 1500)) {
    await new Promise((r) => setTimeout(r, wait));
    const j = await api<{ done: number; total: number; ended: boolean; result?: T; error?: string }>(`/jobs/${job}`);
    if (j.error) throw new Error(t(j.error));
    if (j.ended) return j.result!;
    if (j.total) say(Math.floor((j.done / j.total) * 100));
  }
}

// ---------- one space ----------
export function SpaceScreen({ id }: { id: string }) {
  const s = use((x) => x.me!.spaces.find((y) => y.id === id));
  const me = use((x) => x.me!.user);
  const rules = use((x) => x.me!.rules);
  const { data: members, reload } = useLoad(() => api<(Person & { role: string; team: string })[]>(`/spaces/${id}/members`), [id]);
  const { data: people } = useLoad(() => api<(Person & { role: string })[]>('/people'), []);
  const { data: spaceGroups, reload: reloadGroups } = useLoad(() => api<{ id: string; name: string; role: string; size: number }[]>(`/spaces/${id}/groups`), [id]);
  const { data: allGroups } = useLoad(() => api<{ id: string; name: string }[]>('/groups'), []);
  const groupRole = async (g: string, role: string | null) => { await attempt(() => api(`/spaces/${id}/groups/${g}`, { method: 'PUT', body: { role } })); reloadGroups(); void loadMe(); };
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  if (!s) return <div class="sheet"><h1>{t('We could not find that space')}</h1><a class="button" {...link('/')}>{t('Go home')}</a></div>;
  const manage = s.level === 3;
  const setRole = async (user: string, role: string | null) => { await attempt(() => api(`/spaces/${id}/members/${user}`, { method: 'PUT', body: { role } })); reload(); void loadMe(); };
  const roles: [string, string][] = [['view', t('Can read')], ['edit', t('Can edit')], ['manage', t('Can manage')]];
  const outside = people?.filter((p) => !members?.some((m) => m.id === p.id)) ?? [];
  return (
    <div class="sheet" key={id}>
      <h1><Emoji icon={s.icon} /> {s.name}</h1>
      {s.about && <p class="lead">{s.about}</p>}
      {manage && <section><h2>{t('About this space')}</h2>
        <Form action={t('Save')} run={async (d) => { await api(`/spaces/${id}`, { method: 'PATCH', body: { name: d.name, icon: d.icon, about: d.about } }); await loadMe(); toast(t('Saved')); }}>
          <div class="pair"><Field label={t('Icon')} name="icon" defaultValue={s.icon} maxLength={8} class="tiny" /><Field label={t('Name')} name="name" defaultValue={s.name} required maxLength={60} /></div>
          <Field label={t('What it is for')} name="about" defaultValue={s.about} maxLength={200} />
        </Form></section>}
      <section><h2>{t('Who can open it')}</h2>
        {manage ? <Choice key={`${s.private}${s.teamRole}`} label={t('Everyone in the team')} name="team" value={s.private ? 'none' : s.teamRole} options={[['edit', t('Can read and edit')], ['view', t('Can read only')], ['none', t('Cannot see it (private)')]]} hint={t('Guests only see spaces they are added to.')} onChange={async (v) => { await attempt(() => api(`/spaces/${id}`, { method: 'PATCH', body: v === 'none' ? { private: true } : { private: false, teamRole: v } }), t('Saved')); void loadMe(); reload(); }} />
          : <p>{s.private ? t('This is a private space.') : t(s.teamRole === 'edit' ? 'Everyone in the team can read and edit it.' : 'Everyone in the team can read it.')}</p>}
        {spaceGroups && spaceGroups.length > 0 && <div class="rows">{spaceGroups.map((g) => <div class="row" key={g.id}><Icon i={Users} /><span class="grow"><strong>{g.name}</strong><small>{count(g.size, 'Group of {0} person', 'Group of {0} people')}</small></span>{manage ? <><select aria-label={t('What {0} can do', g.name)} value={g.role} onChange={(e) => void groupRole(g.id, e.currentTarget.value)}>{roles.map(([v, label]) => <option key={v} value={v} selected={v === g.role}>{label}</option>)}</select><button type="button" class="plain" onClick={() => void groupRole(g.id, null)}>{t('Remove')}</button></> : <small>{roles.find(([v]) => v === g.role)?.[1]}</small>}</div>)}</div>}
        <div class="rows">{members?.map((m) => <div class="row" key={m.id}><Avatar who={m} size={30} /><span class="grow"><strong>{m.name}</strong>{m.team === 'guest' && <small>{t('Guest')}</small>}</span>
          {manage ? <><select aria-label={t('What {0} can do', m.name)} value={m.role} onChange={(e) => void setRole(m.id, e.currentTarget.value)}>{roles.filter(([v]) => m.team !== 'guest' || v !== 'manage').map(([v, label]) => <option key={v} value={v} selected={v === m.role}>{label}</option>)}</select><button type="button" class="plain" onClick={() => void setRole(m.id, null)}>{t('Remove')}</button></> : <small>{roles.find(([v]) => v === m.role)?.[1]}</small>}</div>)}</div>
        {manage && outside.length > 0 && <label class="field"><span>{t('Add someone')}</span><select value="" onChange={(e) => { const v = e.currentTarget.value; e.currentTarget.value = ''; if (v) void setRole(v, 'edit'); }}><option value="">{t('Choose a person')}</option>{outside.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        {manage && allGroups && allGroups.length > (spaceGroups?.length ?? 0) && <label class="field"><span>{t('Add a group')}</span><select value="" onChange={(e) => { const v = e.currentTarget.value; e.currentTarget.value = ''; if (v) void groupRole(v, 'edit'); }}><option value="">{t('Choose a group')}</option>{allGroups.filter((g) => !spaceGroups?.some((x) => x.id === g.id)).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}
      </section>
      <section><h2>{t('Bring pages in or take them out')}</h2>
        {s.level >= 2 && <><p>{t('Import the zip you get from Confluence (as HTML) or Notion (as Markdown), any zip of Markdown, or Word, HTML and Markdown files. Folders become pages with pages inside, and links and pictures keep working.')}</p>
          <input ref={file} type="file" multiple accept=".zip,.docx,.html,.htm,.md,.txt" hidden onChange={async (e) => {
            const list = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = '';
            const f = list[0];
            if (!f) return;
            setBusy(t('Importing {0}…', f.name));
            const r = await attempt(async () => {
              const convert = await import('./convert.ts');
              const { job } = await api<{ job: string }>(`/spaces/${id}/import?later`, { raw: list.length === 1 && /\.zip$/i.test(f.name) ? await convert.mendZip(f) : await convert.toZip(list) });
              return finished<{ pages: number; files: number }>(job, (part) => setBusy(t('Importing… {0}%', part)));
            });
            setBusy('');
            if (r) { toast(count(r.pages, 'Imported {0} page', 'Imported {0} pages')); void loadTree(id); }
          }} />
          <button type="button" disabled={!!busy} onClick={() => file.current?.click()}><Icon i={Import} size={16} />{busy || t('Import files')}</button>{' '}</>}
        {(manage || rules.exports === 'readers') && <a class="button" href={`/api/spaces/${id}/export`} download><Icon i={Download} size={16} />{t('Export as Markdown')}</a>}
      </section>
      {manage && <section><h2>{t('Delete this space')}</h2><p>{t('This deletes every page in it, with their history and files. It cannot be undone.')}</p>
        <button type="button" class="danger" onClick={() => open(<Dialog title={t('Delete “{0}”?', s.name)}><Form action={t('Delete space')} cancel run={async (d) => { await api(`/spaces/${id}`, { method: 'DELETE', body: { name: d.name } }); close(); await loadMe(); go('/'); toast(t('Space deleted')); }}><Field label={t('Type {0} to confirm', s.name)} name="name" required autocomplete="off" autofocus /></Form></Dialog>)}>{t('Delete space')}</button></section>}
      <p class="quiet">{tx('You are signed in as {0}.', me.name)}</p>
    </div>
  );
}

// ---------- settings ----------
const ROLES = (): Record<string, string> => ({ owner: t('Owner'), admin: t('Admin'), member: t('Member'), guest: t('Guest') });
export function Settings({ tab }: { tab: string }) {
  const me = use((s) => s.me)!;
  const admin = me.user.role === 'owner' || me.user.role === 'admin';
  const tabs: [string, string][] = [['', t('You')], ['ai', t('AI and keys')], ...(admin ? [['people', t('People')], ['wiki', t('Wiki')], ['chat', t('Chat apps')]] as [string, string][] : []), ...(me.user.role === 'owner' ? [['signin', t('Sign-in')], ['extras', t('Add-ons')]] as [string, string][] : []), ...(admin ? [['activity', t('Activity')], ['health', t('Health')]] as [string, string][] : [])];
  return (
    <div class="sheet">
      <h1>{t('Settings')}</h1>
      <nav class="tabs" aria-label={t('Settings')}>{tabs.map(([k, label]) => <a key={k} aria-current={k === tab ? 'page' : undefined} {...link(k ? `/settings/${k}` : '/settings')}>{label}</a>)}</nav>
      {tab === 'ai' ? <Keys me={me} /> : tab === 'people' && admin ? <><Folks me={me} />{me.user.role === 'owner' && <LeftSpaces />}<Groups /></> : tab === 'wiki' && admin ? <><WikiSettings />{me.user.role === 'owner' && <AwaySettings />}</> : tab === 'chat' && admin ? <ChatSettings me={me} /> : tab === 'signin' && me.user.role === 'owner' ? <><RulesSettings me={me} /><SignInSettings me={me} /><AutomaticAccounts /></> : tab === 'extras' && me.user.role === 'owner' ? <ExtraSettings /> : tab === 'activity' && admin ? <Activity /> : tab === 'health' && admin ? <HealthSettings me={me} /> : <You me={me} />}
    </div>
  );
}
const changeAddress = (me: Me) => open(
  <Dialog title={t('Change address')}>
    {me.canMail && <p>{t('We send a link to the new address. It counts once you open that link.')}</p>}
    <Form action={me.canMail ? t('Send the link') : t('Save')} cancel run={async (d) => { const { moved } = await api<{ moved: boolean }>('/me/email', { body: { email: d.email, password: d.password } }); close(); await loadMe(); toast(moved ? t('Saved') : t('Sent. Look in your inbox.')); }}>
      <Field label={t('New email address')} name="email" type="email" required autocomplete="email" autofocus />
      {me.user.hasPassword && <Field label={t('Current password')} name="password" type="password" required autocomplete="current-password" />}
    </Form>
  </Dialog>);
/** Where the link in the email goes. A button, because some mail programs open every link by themselves. */
export function Address({ token }: { token: string }) {
  const [email, setEmail] = useState('');
  return <Door title={t('Confirm your address')}>{email ? <><p>{tx('From now on your address is {0}.', <strong>{email}</strong>)}</p><a class="button" href="/">{t('Open the wiki')}</a></> : <Form action={t('Use this address')} run={async () => { setEmail((await api<{ email: string }>(`/address/${token}`, { method: 'POST' })).email); }}><p>{t('Your account moves to the address this link was sent to.')}</p></Form>}</Door>;
}
function You({ me }: { me: Me }) {
  const [theme, setTheme] = useState(keep.get<string>('theme', ''));
  return (
    <>
      <section><h2>{t('Your name')}</h2><Form action={t('Save')} run={async (d) => { await api('/me', { method: 'PATCH', body: { name: d.name, color: d.color } }); await loadMe(); toast(t('Saved')); }}><div class="pair"><Field label={t('Color')} name="color" type="color" defaultValue={me.user.color} class="tiny" /><Field label={t('Name')} name="name" defaultValue={me.user.name} required maxLength={60} /></div></Form>
        <p class="quiet">{me.user.email} {(me.canMail || me.user.role === 'owner' || me.user.role === 'admin') && <button type="button" class="link" onClick={() => changeAddress(me)}>{t('Change address')}</button>}</p></section>
      <section><h2>{t('Look')}</h2><Looks value={theme} onChange={(v) => { setTheme(v); keep.set('theme', v); applyTheme(); }} /><Choice label={t('Language')} name="lang" value={me.user.lang} options={[['', t('Same as this browser')], ...Object.entries(LANGUAGES)]} onChange={async (v) => { await attempt(() => api('/me', { method: 'PATCH', body: { lang: v } })); location.reload(); }} /></section>
      {me.canMail && <section><h2>{t('Email')}</h2><label class="check"><input type="checkbox" checked={me.user.emailNotices} onChange={async (e) => { await attempt(() => api('/me', { method: 'PATCH', body: { emailNotices: e.currentTarget.checked } }), t('Saved')); void loadMe(); }} /><span>{t('Email me about notices I have not seen')}<small>{t('Sent a few minutes later, all in one email.')}</small></span></label></section>}
      {me.user.hasPassword && <section><h2>{t('Password')}</h2><Form action={t('Change password')} run={async (d) => { await api('/me', { method: 'PATCH', body: { current: d.current, password: d.password } }); toast(t('Password changed. Other devices are signed out.')); }}><Field label={t('Current password')} name="current" type="password" required autocomplete="current-password" /><Field label={t('New password')} name="password" type="password" required minLength={10} autocomplete="new-password" hint={t('At least 10 characters.')} /></Form></section>}
      <TwoStep me={me} />
      <Links />
      <Devices />
      <MyData />
      <p class="quiet">{`Wikeep ${me.version}`}</p>
    </>
  );
}
/** The one thing someone can do on a wiki where everyone needs a second step, until they have one. */
export function MustTwoStep({ me }: { me: Me }) {
  return (
    <Door title={t('One more step')}>
      <p>{tx('{0} asks everyone for a code from their phone as well as a password. It takes a minute to set up.', me.team)}</p>
      <TwoStep me={me} alone />
      <button type="button" class="link" onClick={async () => { await attempt(() => api('/logout', { method: 'POST' })); location.href = '/'; }}>{t('Sign out')}</button>
    </Door>
  );
}
function TwoStep({ me, alone }: { me: Me; alone?: boolean }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  if (!me.user.hasPassword && !me.user.byPassword) return null;
  const Start = () => {
    const { data } = useLoad(() => api<{ key: string; uri: string }>('/me/two-step/start', { method: 'POST' }), []);
    const [qr, setQr] = useState('');
    useEffect(() => { if (data) void import('uqr').then(({ renderSVG }) => setQr(renderSVG(data.uri, { border: 1 }))); }, [data]);
    return (
      <Dialog title={t('Turn on two-step sign-in')}>
        <p>{t('Scan this with an authenticator app, such as Google Authenticator, 1Password or Aegis.')}</p>
        <div class="qr" dangerouslySetInnerHTML={{ __html: qr }} />
        {data && <><p class="quiet">{t('Cannot scan it? Type this key into the app instead:')}</p><Copy text={data.key} />
          <Form action={t('Turn on')} cancel run={async (d) => { const r = await api<{ codes: string[] }>('/me/two-step', { body: { key: data.key, code: d.code, password: d.password } }); setCodes(r.codes); close(); if (!alone) void loadMe(); }}><Field label={t('Code from the app')} name="code" required inputMode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" />{me.user.hasPassword && <Field label={t('Current password')} name="password" type="password" required autocomplete="current-password" />}</Form></>}
      </Dialog>
    );
  };
  return (
    <section>{!alone && <h2>{t('Two-step sign-in')}</h2>}
      {codes ? <><p><strong>{t('Save these recovery codes now.')}</strong>{' '}{t('Each one lets you in once if you lose your phone. They are not shown again.')}</p><pre class="codes">{codes.join('\n')}</pre><button type="button" onClick={() => void copy(codes.join('\n'))}>{t('Copy codes')}</button> <button type="button" onClick={() => { setCodes(null); if (alone) void loadMe(); }}>{t('I saved them')}</button></>
        : me.user.twoStep ? <><p>{t('On. You need a code from your phone to sign in with your password.')}</p><button type="button" onClick={() => open(<Dialog title={t('Turn off two-step sign-in?')}><Form action={t('Turn off')} cancel run={async (d) => { await api('/me/two-step', { method: 'DELETE', body: { password: d.password } }); close(); void loadMe(); }}>{me.user.hasPassword && <Field label={t('Current password')} name="password" type="password" required autocomplete="current-password" />}</Form></Dialog>)}>{t('Turn off')}</button></>
          : <>{!alone && <p>{t('Ask for a code from your phone as well as your password.')}</p>}<button type="button" class={alone ? 'primary' : ''} onClick={() => open(<Start />)}>{alone ? t('Set it up') : t('Turn on')}</button></>}
    </section>
  );
}
function Links() {
  const { data, reload } = useLoad(() => api<{ id: string; name: string; on: boolean }[]>('/me/links'), []);
  if (!data?.length) return null;
  return <section><h2>{t('Other ways to sign in')}</h2><div class="rows">{data.map((l) => <div class="row" key={l.id}><Icon i={KeyRound} /><span class="grow"><strong>{l.name}</strong><small>{l.on ? t('Connected') : t('Not connected')}</small></span>{l.on ? <button type="button" class="plain" onClick={async () => { await attempt(() => api(`/me/links/${l.id}`, { method: 'DELETE' })); reload(); }}>{t('Disconnect')}</button> : <a class="button" href={`/api/sso/${l.id}`}>{t('Connect')}</a>}</div>)}</div></section>;
}
function Looks({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const card = (name: string, base: 'light' | 'dark', label: string) => <label class="look" key={name} data-theme={base} data-look={name}><input type="radio" name="look" checked={value === name} onChange={() => onChange(name)} /><i><b /></i><span>{label}</span></label>;
  return <><label class="check"><input type="checkbox" checked={!value} onChange={(e) => onChange(e.currentTarget.checked ? '' : isDark() ? 'dark' : 'light')} /><span>{t('Light or dark, same as this device')}</span></label><fieldset class="looks" aria-label={t('Colors')}>{LOOKS().map((l) => card(...l))}</fieldset></>;
}

const SCOPES = (): Record<string, string> => ({ read: t('Read pages'), suggest: t('Read, and suggest edits'), write: t('Read and write') });
function Keys({ me }: { me: Me }) {
  const { data, reload } = useLoad(() => api<any[]>('/keys'), []);
  const [key, setKey] = useState('');
  const url = `${me.base}/mcp`;
  return (
    <>
      <section><h2>{t('Connect an AI tool')}</h2>
        <p>{t('AI tools that support MCP can search and read this wiki for you, with exactly the access you have. Create a key for each tool.')}</p>
        {key ? <>
          <p><strong>{t('Copy this key now.')}</strong>{' '}{t('It is not shown again.')}</p><Copy text={key} label={t('Copy key')} />
          <h3>{t('Claude Code')}</h3><Copy text={`claude mcp add --transport http wiki ${url} --header "Authorization: Bearer ${key}"`} label={t('Copy command')} />
          <h3>{t('Cursor, VS Code and others')}</h3><p>{tx('Add a server with this address, and the key as a header named {0} with the value {1} and then the key.', <code>Authorization</code>, <code>Bearer</code>)}</p><Copy text={url} label={t('Copy address')} />
          <button type="button" onClick={() => setKey('')}>{t('Done')}</button>
        </> : <Form action={t('Create key')} run={async (d) => { const r = await api<{ key: string }>('/keys', { body: { name: d.name, scope: d.scope, days: Number(d.days) || null } }); setKey(r.key); reload(); }}>
          <Field label={t('Name')} name="name" required maxLength={60} placeholder={t('Claude on my laptop')} />
          <Choice label={t('What it may do')} name="scope" value="suggest" options={[['read', SCOPES().read!], ['suggest', t('{0} (a person approves each one)', SCOPES().suggest)], ['write', t('{0} (changes happen at once)', SCOPES().write)]]} />
          <Choice label={t('It stops working')} name="days" options={[['', t('Never')], ['30', t('After 30 days')], ['90', t('After 90 days')], ['365', t('After a year')]]} />
        </Form>}
      </section>
      {data && data.length > 0 && <section><h2>{t('Your keys')}</h2><div class="rows">{data.map((k) => <div class="row" key={k.id}><Icon i={KeyRound} /><span class="grow"><strong>{k.name}</strong><small>{SCOPES()[k.scope]}. {k.used ? t('Last used {0}.', ago(k.used)) : t('Not used yet.')} {k.ends ? (k.ends > Date.now() ? <span title={exact(k.ends)}>{t('Ends {0}.', day(k.ends))}</span> : <span class="error">{t('It ended {0} and no longer works.', day(k.ends))}</span>) : t('No end date.')}</small></span><button type="button" class="plain bad" onClick={() => confirmThen(t('Remove “{0}”?', k.name), t('The tool using it loses access straight away.'), t('Remove key'), async () => { await api(`/keys/${k.id}`, { method: 'DELETE' }); reload(); return true; })}>{t('Remove')}</button></div>)}</div></section>}
    </>
  );
}
function Folks({ me }: { me: Me }) {
  const { data, reload } = useLoad(() => api<any[]>('/people'), []);
  const { data: invites, reload: reloadInvites } = useLoad(() => api<any[]>('/invites'), []);
  const [made, setMade] = useState('');
  const [sent, setSent] = useState('');
  const [many, setMany] = useState(false);
  const owner = me.user.role === 'owner';
  const change = async (id: string, body: object) => { await attempt(() => api(`/people/${id}`, { method: 'PATCH', body }), t('Saved')); reload(); };
  const forget = (p: any) => confirmThen(t('Forget {0}?', p.name), t('Their name, address, sign-ins and activity are deleted. What they wrote stays, by “Former member”. It cannot be undone.'), t('Forget this person'), async () => { await api(`/people/${p.id}`, { method: 'DELETE' }); reload(); return true; });
  const handOver = (p: any) => open(
    <Dialog title={t('Make {0} the owner?', p.name)}>
      <p>{t('They can then change every setting, and you become an admin. Only they can give it back.')}</p>
      <Form action={t('Hand over the wiki')} cancel run={async (d) => { await api(`/people/${p.id}/owner`, { body: { password: d.password } }); close(); await loadMe(); reload(); toast(t('{0} is the owner now', p.name)); }}>{me.user.hasPassword && <Field label={t('Current password')} name="password" type="password" required autocomplete="current-password" />}</Form>
    </Dialog>);
  return (
    <>
      {owner && <Internet />}
      <section><h2>{t('Invite someone')}</h2>
        {made ? <><p>{sent ? t('Sent to {0}. You can also give them this link yourself.', sent) : many ? t('Anyone with this link can join, for 7 days. Cancel it below to stop that.') : t('Send this link to one person. It works once, for 7 days.')}</p><Copy text={made} label={t('Copy link')} /><button type="button" onClick={() => setMade('')}>{t('Invite someone else')}</button></>
          : <Form action={t('Create invite')} run={async (d) => { const r = await api<{ link: string; sent: string }>('/invites', { body: { role: d.role, email: d.email || undefined, many: !!d.many } }); setSent(r.sent); setMany(!!d.many); setMade(r.link); reloadInvites(); }}>{me.canMail && <Field label={t('Email the invite to')} name="email" type="email" placeholder="sam@example.com" hint={t('Leave empty to get a link instead.')} />}<Choice label={t('They join as')} name="role" value="member" options={[['member', t('Member: sees every open space')], ['guest', t('Guest: sees only spaces you add them to')], ...(owner ? [['admin', t('Admin: can also manage people and spaces')] as [string, string]] : [])]} /><Check label={t('Many people can join with the same link')} name="many" /></Form>}
        {invites && invites.length > 0 && <div class="rows">{invites.map((i) => <div class="row" key={i.id}><Icon i={Users} /><span class="grow"><strong>{i.many ? t('Link for many people: {0}', ROLES()[i.role]!) : t('Unused invite: {0}', ROLES()[i.role]!)}</strong><small>{tx('Made by {0}, ends {1}', i.by, ago(i.expires))}</small></span><button type="button" class="plain bad" onClick={async () => { await attempt(() => api(`/invites/${i.id}`, { method: 'DELETE' })); reloadInvites(); }}>{t('Cancel')}</button></div>)}</div>}
      </section>
      <section><h2>{data ? count(data.filter((p) => !p.disabled).length, '{0} person', '{0} people') : t('People')}</h2><div class="rows">{data?.map((p) => <div class={`row ${p.disabled ? 'off' : ''}`} key={p.id}><Avatar who={p} size={30} /><span class="grow"><strong><a class="name-link" {...link(`/person/${p.id}`)}>{p.name}</a></strong><small>{p.email}{p.disabled ? t(', removed') : p.twoStep ? t(', two-step sign-in') : ''}</small></span>
        {p.role === 'owner' || p.id === me.user.id || (p.role === 'admin' && !owner) ? <small>{ROLES()[p.role]}</small> : p.disabled ? <><button type="button" onClick={() => void change(p.id, { disabled: false })}>{t('Let back in')}</button><Menu label={t('More for {0}', p.name)} icon={Ellipsis} items={[{ text: t('Forget this person'), icon: UserX, bad: true, run: () => forget(p) }]} /></> : <>
          <select aria-label={t('Role for {0}', p.name)} value={p.role} onChange={(e) => void change(p.id, { role: e.currentTarget.value })}>{['admin', 'member', 'guest'].filter((r) => r !== 'admin' || owner).map((r) => <option key={r} value={r} selected={r === p.role}>{ROLES()[r]}</option>)}</select>
          <Menu label={t('More for {0}', p.name)} icon={Ellipsis} items={[
            { text: t('Sign out everywhere'), icon: LogOut, run: () => void attempt(() => api(`/people/${p.id}/signout`, { method: 'POST' }), t('Signed out')) },
            !me.canMail && (owner || p.role !== 'admin') && { text: t('Change address'), icon: AtSign, run: () => open(<Dialog title={t('Change address')}><Form action={t('Save')} cancel run={async (d) => { await api(`/people/${p.id}`, { method: 'PATCH', body: { email: d.email } }); close(); reload(); toast(t('Saved')); }}><Field label={t('New email address')} name="email" type="email" required defaultValue={p.email} autocomplete="off" autofocus /></Form></Dialog>) },
            owner && p.role !== 'guest' && { text: t('Make them the owner'), icon: Crown, run: () => handOver(p) },
            { text: t('Remove'), icon: UserMinus, bad: true, run: () => confirmThen(t('Remove {0}?', p.name), t('They are signed out at once and their keys stop working. What they wrote stays.'), t('Remove'), async () => { await change(p.id, { disabled: true }); return true; }) },
          ]} /></>}</div>)}</div></section>
      <section><h2>{t('Team name')}</h2><Form action={t('Save')} run={async (d) => { await api('/team', { method: 'PATCH', body: { name: d.name } }); await loadMe(); toast(t('Saved')); }}><Field label={t('Name')} name="name" defaultValue={me.team} required maxLength={60} /></Form></section>
    </>
  );
}
const DID = (): Record<string, string> => ({
  login: t('Signed in'), 'login.failed': t('Failed sign-in'), 'person.joined': t('Joined'), 'person.role': t('Changed a role'), 'person.removed': t('Removed a person'), 'person.returned': t('Let a person back in'), 'invite.created': t('Created an invite'), reach: t('Changed who can reach the wiki'),
  'key.created': t('Created a key'), 'key.removed': t('Removed a key'), 'space.created': t('Created a space'), 'space.private': t('Made a space private'), 'space.open': t('Opened a space to the team'), 'space.deleted': t('Deleted a space'), 'space.member': t('Changed who can open a space'), 'space.exported': t('Exported a space'), 'space.imported': t('Imported pages'),
  'share.created': t('Created a public link'), 'share.removed': t('Turned off a public link'), 'page.erased': t('Deleted a page forever'), 'page.limits': t('Changed who can open a page'), 'owner.changed': t('Changed the owner'), 'device.out': t('Signed out a device'), 'person.out': t('Signed someone out everywhere'), 'person.email': t('Changed an address'), 'person.erased': t('Forgot a person'), 'space.adopted': t('Took over a private space'), 'version.deleted': t('Deleted an old version'), 'page.asked': t('Asked people to read a page'), 'password.changed': t('Changed their password'), 'twostep.on': t('Turned on two-step sign-in'), 'twostep.off': t('Turned off two-step sign-in'), 'signin.linked': t('Connected another way to sign in'), 'settings.changed': t('Changed a setting'),
  'group.created': t('Created a group'), 'group.deleted': t('Deleted a group'), 'group.member': t('Changed who is in a group'), 'hook.created': t('Added a chat app'), 'hook.changed': t('Changed a chat app'), 'hook.removed': t('Removed a chat app'), 'plugin.added': t('Added a plugin'), 'plugin.removed': t('Removed a plugin'), 'plugin.on': t('Switched on a plugin'), 'plugin.off': t('Switched off a plugin'), 'password.reset': t('Password reset on the server'),
});
function Activity() {
  const [f, setF] = useState({ who: '', action: '', from: '', to: '' });
  const [older, setOlder] = useState<any[]>([]);
  const [end, setEnd] = useState(false);
  const { data: people } = useLoad(() => api<any[]>('/people'), []);
  // Days are meant as the person sees them on their own clock, and the last one counts too.
  const start = (day: string, plus = 0) => { const [y, m, d] = day.split('-').map(Number) as [number, number, number]; return String(new Date(y, m - 1, d + plus).getTime()); };
  const q = new URLSearchParams(Object.entries({ who: f.who, action: f.action, from: f.from && start(f.from), to: f.to && start(f.to, 1) }).filter(([, v]) => v)).toString();
  const { data: first, error } = useLoad(() => api<any[]>(`/activity?${q}`), [q]);
  const now = useRef(q);
  now.current = q;
  const change = (part: Partial<typeof f>) => { setF({ ...f, ...part }); setOlder([]); setEnd(false); };
  const data = first && [...first, ...older];
  const more = async () => { const rows = await attempt(() => api<any[]>(`/activity?${q}${q ? '&' : ''}before=${data!.at(-1).id}`)); if (rows && now.current === q) { setOlder([...older, ...rows]); setEnd(rows.length < 300); } };
  return <section><p>{t('Sign-ins and changes to access. Edits are in each page’s history.')}</p>
    <div class="pair">
      <Choice label={t('Who')} name="who" value={f.who} onChange={(who) => change({ who })} options={[['', t('Everyone')], ...(people ?? []).map((p) => [p.id, p.name] as [string, string])]} />
      <Choice label={t('What')} name="action" value={f.action} onChange={(action) => change({ action })} options={[['', t('Everything')], ...Object.entries(DID()).sort((a, b) => a[1].localeCompare(b[1]))]} />
    </div>
    <div class="pair">
      <Field label={t('From')} name="from" type="date" value={f.from} max={f.to || undefined} onChange={(e) => change({ from: e.currentTarget.value })} />
      <Field label={t('Until')} name="to" type="date" value={f.to} min={f.from || undefined} onChange={(e) => change({ to: e.currentTarget.value })} />
    </div>
    <p><a class="button" href={`/api/activity/csv?${q}`} download="activity.csv"><Icon i={Download} size={16} />{t('Save as a CSV file')}</a></p>
    {error && <p class="error">{error.message}</p>}
    {data?.length === 0 && <p class="quiet">{t('Nothing matches this.')}</p>}
    <div class="table"><table><thead><tr><th>{t('When')}</th><th>{t('Who')}</th><th>{t('What')}</th><th>{t('Details')}</th><th>{t('Address')}</th></tr></thead><tbody>{data?.map((a) => <tr key={a.id}><td title={exact(a.at)}>{ago(a.at)}</td><td>{a.who ?? ''}</td><td>{DID()[a.action] ?? a.action}</td><td>{a.detail}</td><td>{a.ip}</td></tr>)}</tbody></table></div>
    {first && first.length >= 300 && !end && <button type="button" class="spaced" onClick={() => void more()}>{t('Show older entries')}</button>}</section>;
}

// ---------- before signing in ----------
function Door({ title, children }: { title: any; children: any }) {
  return <main class="door"><div class="door-card"><Mark size={38} /><h1>{title}</h1>{children}</div></main>;
}
const start = async () => { await loadMe(); };
const said = (() => { const m = /(?:^|; )wk_say=([^;]*)/.exec(document.cookie)?.[1]; if (m) document.cookie = 'wk_say=; Path=/; Max-Age=0'; return m ? decodeURIComponent(m) : ''; })();
export function Login({ me }: { me: Me }) {
  const [first, setFirst] = useState<Record<string, string> | null>(null);
  const [forgot, setForgot] = useState('');
  const title = <>{tx('Sign in to {0}', <em>{me.team}.</em>)}</>;
  if (forgot) return <Door title={t('Set a new password')}>{forgot === 'sent' ? <p>{t('If that address has an account here, an email is on its way. The link in it works for one hour.')}</p> : <Form action={t('Email me a link')} run={async (d) => { await api('/forgot', { body: d }); setForgot('sent'); }}><Field label={t('Email')} name="email" type="email" required autocomplete="username" autofocus /></Form>}<button type="button" class="link" onClick={() => setForgot('')}>{t('Back to sign in')}</button></Door>;
  if (first) return <Door title={t('One more step')}><Form action={t('Sign in')} run={async (d) => { await api('/login', { body: { ...first, code: d.code } }); await start(); }}><Field label={t('Code from your authenticator app')} name="code" required autofocus autocomplete="one-time-code" hint={t('Lost your phone? Type one of your recovery codes.')} /></Form><button type="button" class="link" onClick={() => setFirst(null)}>{t('Back')}</button></Door>;
  return (
    <Door title={title}>
      {said && <p class="error" role="alert">{t(said)}</p>}
      {me.ways!.map((w) => <a class="button wide" key={w.id} href={`/api/sso/${w.id}`}>{t('Continue with {0}', w.name)}</a>)}
      {me.ways!.length > 0 && <p class="or"><span>{t('or')}</span></p>}
      <Form action={t('Sign in')} run={async (d) => { const r = await api<{ needCode?: boolean }>('/login', { body: d }); if (r.needCode) setFirst(d); else await start(); }}><Field label={me.directory ? t('Email or work name') : t('Email')} name="email" {...(me.directory ? { type: 'text' as const } : { type: 'email' as const })} required autocomplete="username" autofocus={!me.ways!.length} /><Field label={t('Password')} name="password" type="password" required autocomplete="current-password" /></Form>
      {me.canReset ? <button type="button" class="link" onClick={() => setForgot('ask')}>{t('Forgot your password?')}</button> : <p class="quiet">{t('Forgot it? Whoever runs this wiki can set a new one.')}</p>}
    </Door>
  );
}
export function Reset({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  return <Door title={t('Set a new password')}>{done ? <><p>{t('Your new password is set. You are signed out everywhere else.')}</p><a class="button" href="/">{t('Go to sign in')}</a></> : <Form action={t('Save password')} run={async (d) => { await api(`/reset/${token}`, { body: { password: d.password } }); setDone(true); }}><Field label={t('New password')} name="password" type="password" required minLength={10} autocomplete="new-password" hint={t('At least 10 characters.')} autofocus /></Form>}</Door>;
}
export function Setup() {
  const code = new URLSearchParams(location.search).get('code') ?? '';
  return <Door title={<>{tx('Set up your {0}', <em>wiki.</em>)}</>}>{!code && <p>{t('Open the full link shown in the window where Wikeep is running. It has a code that proves this wiki is yours.')}</p>}
    <Form action={t('Create the wiki')} run={async (d) => { await api('/setup', { body: d }); go('/', true); await start(); }}>
      {code ? <input type="hidden" name="code" value={code} /> : <Field label={t('Setup code')} name="code" required autocomplete="off" />}
      <Field label={t('Team name')} name="team" required maxLength={60} autofocus placeholder={t('Northwind')} /><Field label={t('Your name')} name="name" required maxLength={60} autocomplete="name" /><Field label={t('Email')} name="email" type="email" required autocomplete="username" /><Field label={t('Password')} name="password" type="password" required minLength={10} autocomplete="new-password" hint={t('At least 10 characters.')} />
    </Form></Door>;
}
export function Join({ token }: { token: string }) {
  const { data, error } = useLoad(() => api<{ team: string; from: string }>(`/invite/${token}`), [token]);
  if (error) return <Door title={t('This invite does not work')}><p>{error.message}</p><a class="button" href="/">{t('Go to sign in')}</a></Door>;
  if (!data) return null;
  return <Door title={<>{tx('Join {0}', <em>{data.team}.</em>)}</>}><p>{tx('{0} invited you.', data.from)}</p><Form action={t('Join')} run={async (d) => { await api(`/invite/${token}`, { body: d }); go('/', true); await start(); }}><Field label={t('Your name')} name="name" required maxLength={60} autocomplete="name" autofocus /><Field label={t('Email')} name="email" type="email" required autocomplete="username" /><Field label={t('Password')} name="password" type="password" required minLength={10} autocomplete="new-password" hint={t('At least 10 characters.')} /></Form></Door>;
}

// ---------- public links ----------
export function Shared({ id, page }: { id: string; page: string }) {
  const { data, error, reload } = useLoad(() => api<any>(`/shared/${id}${page ? `?page=${page}` : ''}`), [id, page]);
  useEffect(() => { if (data) { document.title = data.page.title; void loadPlugins(data); } }, [data]);
  if (error?.status === 401) return <Door title={t('This page needs a password')}><Form action={t('Open page')} run={async (d) => { await api(`/shared/${id}`, { body: d }); reload(); }}><Field label={t('Password')} name="password" type="password" required autofocus autocomplete="off" /></Form></Door>;
  if (error) return <Door title={t('This link does not work')}><p>{error.message}</p></Door>;
  if (!data) return null;
  const walk = (parent: string | null): any => { const kids = data.tree.filter((x: any) => x.parent === parent); return kids.length ? <ul>{kids.map((x: any) => <li key={x.id}><a aria-current={x.id === data.page.id ? 'page' : undefined} {...link(`/s/${id}${x.id === data.root ? '' : `?page=${x.id}`}`)}><Emoji icon={x.icon} />{x.title}</a>{walk(x.id)}</li>)}</ul> : null; };
  const inside = new Set(data.tree.map((x: any) => x.id));
  return (
    <div class="shared">
      <header><strong>{data.team}</strong></header>
      <div class="shared-grid">{data.tree.length > 1 && <nav aria-label={t('Pages')}>{walk(null)}</nav>}
        <main class="paper"><h1 class="title">{data.page.icon && <Emoji icon={data.page.icon} />}{data.page.title}</h1><p class="byline">{tx('Updated {0}', day(data.page.updatedAt))}</p><Prose key={data.page.id} body={data.page.body} filesFrom={`/s/${id}`} pageLink={(p) => (inside.has(p) ? `/s/${id}?page=${p}` : `/p/${p}`)} /></main></div>
      <footer>{tx('Made with {0}', <a href="https://github.com/uniqueopensource/wikeep" rel="noopener">{t('Wikeep')}</a>)}</footer>
    </div>
  );
}
export { state };
