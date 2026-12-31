import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import * as report from './report.ts';

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
/** Addresses that belong to other programs on this computer, not to the Wi-Fi or cable. */
const MADE_UP = /vethernet|docker|br-|virbr|veth|vmnet|vmware|virtualbox|vbox|wsl|hyper-v|loopback|tailscale|zerotier|utun|tun|tap/i;

/** This computer's addresses in its own network, the likeliest first. */
export function nearby(all = networkInterfaces()): string[] {
  return Object.entries(all).flatMap(([name, list]) => (MADE_UP.test(name) ? [] : (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && PRIVATE.test(a.address)).map((a) => ({ name, at: a.address }))))
    .sort((a, b) => Number(/^(wi-?fi|wl|en0)/i.test(b.name)) - Number(/^(wi-?fi|wl|en0)/i.test(a.name))).map((a) => a.at);
}

/** Lets others in the same network in, while the wiki runs. A second door to the same wiki, so it can open and close without a restart. */
export class Network {
  private doors = new Map<string, Server>();
  private port = 0;
  private timer: NodeJS.Timeout | undefined;
  constructor(private from: Server, private look = nearby) {}

  get address() { const at = this.look().find((a) => this.doors.has(a)); return at ? `http://${at}:${this.port}` : ''; }
  async open(port: number) {
    this.port = port;
    await this.follow();
    if (!this.doors.size) throw new Error('This computer is not in a network right now.');
    // Joining another Wi-Fi gives this computer another address.
    this.timer ??= setInterval(() => void this.follow().catch((e) => report.problem(`The wiki cannot be reached in this network: ${e.message}`)), 15_000).unref();
  }
  private async follow() {
    const now = this.look();
    for (const [at, s] of this.doors) if (!now.includes(at)) { this.doors.delete(at); s.closeAllConnections(); s.close(); }
    for (const at of now) {
      if (this.doors.has(at)) continue;
      const s = createServer();
      for (const event of ['request', 'upgrade'] as const) for (const run of this.from.listeners(event)) s.on(event, run as any);
      s.requestTimeout = this.from.requestTimeout; s.headersTimeout = this.from.headersTimeout; s.keepAliveTimeout = this.from.keepAliveTimeout; s.timeout = this.from.timeout;
      await new Promise<void>((done, fail) => { s.once('error', fail); s.listen(this.port, at, () => { s.off('error', fail); s.on('error', () => {}); done(); }); });
      this.doors.set(at, s);
    }
  }
  close() {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const s of this.doors.values()) { s.closeAllConnections(); s.close(); }
    this.doors.clear();
  }
}
