import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import * as report from './report.ts';

/** A public address for a wiki that runs on somebody's own computer. The program "cloudflared" from Cloudflare makes the
 *  connection from the inside, so nothing has to be changed on the router. Wikeep uses it when it is installed, and never installs it. */
export class Tunnel {
  address = '';
  starting: Promise<string> | null = null;
  private child: ChildProcess | null = null;
  constructor(private program = process.env.WIKEEP_CLOUDFLARED || 'cloudflared') {}

  found(): boolean { return spawnSync(this.program, ['--version'], { windowsHide: true, timeout: 10_000 }).status === 0; }
  open(port: number): Promise<string> {
    if (this.address) return Promise.resolve(this.address);
    this.starting ??= this.start(port).finally(() => { this.starting = null; });
    return this.starting;
  }
  private start(port: number) {
    return new Promise<string>((done, fail) => {
      const p = spawn(this.program, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      this.child = p;
      let said = '';
      let address = '';
      const give = (why: string) => { clearTimeout(late); p.kill(); fail(new Error(why)); };
      const late = setTimeout(() => give('Cloudflare did not answer in time.'), 45_000);
      p.on('error', (e: NodeJS.ErrnoException) => give(e.code === 'ENOENT' ? 'The program cloudflared is not installed.' : e.message));
      p.stderr!.setEncoding('utf8').on('data', (d: string) => {
        if (this.address) return;
        said = (said + d).slice(-20_000);
        address ||= /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(said)?.[0] ?? '';
        // The address is known a moment before the connection stands.
        if (address && /Registered tunnel connection/i.test(said)) { clearTimeout(late); this.address = address; done(address); }
      });
      p.on('exit', () => {
        clearTimeout(late);
        const was = this.address;
        if (this.child === p) { this.child = null; this.address = ''; if (was) report.problem('The link for the internet stopped working. Open it again in Settings, under People.'); }
        fail(new Error(/ERR (.*)/.exec(said)?.[1]?.slice(0, 200) ?? 'cloudflared stopped.'));
      });
    });
  }
  close() { const p = this.child; this.child = null; this.address = ''; p?.kill(); }
}
