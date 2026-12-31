import '@fontsource-variable/inter';
import '@fontsource-variable/inter/wght-italic.css';
import './style.css';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { go, listen, loadMe, state, stopListening, t, toast, use } from './lib.ts';
import { PageView } from './page.tsx';
import { Notices, Sidebar, Trash, openPalette } from './shell.tsx';
import { Insights, Tasks, addBuiltIn } from './work.tsx';
import { Address, Care, Home, Join, Login, MustTwoStep, Reset, Settings, Setup, Shared, SmallBar, SpaceScreen } from './screens.tsx';
import { applyTheme } from './looks.ts';
import { Ask, LinkMap, PersonScreen, Present, Print } from './tools.tsx';
import { Overlay, Toast, close } from './ui.tsx';

function Screen({ path }: { path: string }) {
  const url = new URL(path, location.origin);
  const [, a, b, c] = url.pathname.split('/');
  if (a === 'p' && b) return <PageView key={b} id={b} />;
  const [title, view] = a === 'care' ? [t('Needs care'), <Care />] : a === 'notices' ? [t('Notices'), <Notices />] : a === 'tasks' ? [t('Tasks'), <Tasks />] : a === 'space' && b ? (c === 'trash' ? [t('Trash'), <Trash space={b} />] : c === 'insights' ? [t('Insights'), <Insights key={b} space={b} />] : [t('Space'), <SpaceScreen key={b} id={b} />]) : a === 'ask' ? [t('Ask'), <Ask key={url.search} first={url.searchParams.get('q') ?? ''} />] : a === 'map' && b ? [t('Map of links'), <LinkMap key={b} space={b} />] : a === 'person' && b ? [t('Person'), <PersonScreen key={b} id={b} />] : a === 'settings' ? [t('Settings'), <Settings tab={b ?? ''} />] : a === '' ? [t('Home'), <Home />] : [t('Not found'), <div class="sheet"><h1>{t('There is nothing here')}</h1><button type="button" onClick={() => go('/')}>{t('Go home')}</button></div>];
  return <><SmallBar title={title as string} /><Titled title={title as string} />{view}</>;
}
function Titled({ title }: { title: string }) { useEffect(() => { document.title = `${title} · ${state.me?.team ?? 'Wikeep'}`; }, [title]); return null; }

function App() {
  const me = use((s) => s.me);
  const path = use((s) => s.path);
  const online = use((s) => s.online);
  const outdated = use((s) => s.outdated);
  const signedIn = !!me && !me.setup && !me.signedOut && !me.mustTwoStep;
  useEffect(() => { if (signedIn) listen(); else stopListening(); }, [signedIn]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && state.me?.user) { e.preventDefault(); if (state.dialog) close(); else openPalette(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  useEffect(() => { document.querySelector('.main')?.scrollTo(0, 0); }, [path.split('?')[0]]);
  const url = new URL(path, location.origin);
  const [, a, b] = url.pathname.split('/');
  if (a === 's' && b) return <Shared id={b} page={url.searchParams.get('page') ?? ''} />;
  if (!me) return null;
  if (me.setup) return <Setup />;
  if (a === 'reset' && b) return <Reset token={b} />;
  if (a === 'address' && b) return <Address token={b} />;
  if (a === 'join' && b) return <Join token={b} />;
  if (me.signedOut) return <Login me={me} />;
  if (me.mustTwoStep) return <MustTwoStep me={me} />;
  if (a === 'print' && b) return <Print id={b} below={url.searchParams.has('below')} />;
  if (a === 'present' && b) return <Present id={b} />;
  return <><Sidebar /><main class="main">{!online && <div class="offline" role="status">{t('Connection lost. Trying again…')}</div>}{online && outdated && <div class="offline" role="status">{t('Wikeep was updated.')}{' '}<button type="button" class="link" onClick={() => location.reload()}>{t('Reload to use the new version')}</button></div>}<Screen path={path} /></main></>;
}

applyTheme();
addBuiltIn();
render(<><App /><Overlay /><Toast /></>, document.getElementById('app')!);
loadMe().catch((e) => { toast(e.message, { bad: true }); setTimeout(() => location.reload(), 5000); });
