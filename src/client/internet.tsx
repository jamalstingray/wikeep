import { useState } from 'preact/hooks';
import { api, attempt, t, toast, tx, useLoad } from './lib.ts';
import { Copy, confirmThen } from './ui.tsx';

type Reach = 'here' | 'wifi' | 'internet';
interface State { reach: Reach; address: string; found: boolean; possible: boolean; always: boolean }
/** Who can reach a wiki that runs on somebody's own computer: nobody else, people in the same network, or people anywhere. */
export function Internet() {
  const { data: s, reload } = useLoad(() => api<State>('/admin/reach'), []);
  const [need, setNeed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!s?.possible) return null;
  const put = async (reach: Reach) => { setBusy(true); try { await api('/admin/reach', { method: 'PUT', body: { reach } }); toast(t('Saved')); } finally { setBusy(false); reload(); } };
  const choose = (reach: Reach) => {
    setNeed(false);
    if (reach !== 'internet') { void attempt(() => put(reach)); return; }
    if (!s.found) { setNeed(true); return; }
    confirmThen(t('Open the wiki to the internet?'), t('Anyone with the link can reach the sign-in page. What they do passes through Cloudflare on its way to this computer.'), t('Open it'), async () => { await put('internet'); return true; });
    reload();
  };
  const now = need ? 'internet' : s.reach;
  const option = (reach: Reach, title: string, more: string) => <label class="check"><input type="radio" name="reach" checked={now === reach} disabled={busy} onChange={() => choose(reach)} /><span>{title}<small>{more}</small></span></label>;
  return (
    <section><h2>{t('Who can reach the wiki')}</h2>
      <fieldset class="reach" key={`${s.reach} ${need}`}>
        {!s.always && option('here', t('Only this computer'), t('Nobody else can open it.'))}
        {option('wifi', t('Private: my network'), t('Everyone in the same Wi-Fi or office network. Nothing leaves it.'))}
        {option('internet', t('Public: the internet'), t('Anyone, on any network, with a link.'))}
      </fieldset>
      {need ? <>
        <p>{t('For this, Wikeep uses a free program from Cloudflare, which you install once.')}</p>
        <p>{tx('On Windows: {0}', <code>winget install Cloudflare.cloudflared</code>)}<br />{tx('On a Mac: {0}', <code>brew install cloudflared</code>)}</p>
        <p>{t('Then start Wikeep again in a new window.')} <a href="https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/" target="_blank" rel="noopener">{t('Other systems')}</a></p>
      </> : s.address && s.reach !== 'here' && <>
        <Copy text={s.address} label={t('Copy link')} />
        <p class="quiet">{s.reach === 'wifi' ? t('Only use this in a network you trust, because the connection is not encrypted. If Windows asks whether to allow it, choose Allow.') : t('The link works while Wikeep runs on this computer. You get a new one each time you open it.')}</p>
      </>}
      {s.reach !== 'here' && !need && <p class="quiet">{t('Everyone still has to sign in, and only invited people can join.')}</p>}
    </section>
  );
}
