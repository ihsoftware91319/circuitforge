/**
 * Bridge between the in-app MQTT broker and a real MQTT broker (MQTT 3.1.1 over WebSockets),
 * so the simulated ESP32 can talk to real dashboards, phones and Node-RED flows.
 *
 * Everything published inside the simulator is forwarded to the real broker (under an optional
 * topic prefix), and messages arriving from the real broker are published into the simulator.
 */
import type { MqttBroker } from './mqtt';

export type BridgeStatus = 'off' | 'connecting' | 'connected' | 'error';
export interface BridgeConfig { url: string; prefix: string; username: string; password: string }

export const BROKER_PRESETS = [
  { name: 'HiveMQ public broker', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { name: 'EMQX public broker', url: 'wss://broker.emqx.io:8084/mqtt' },
  { name: 'Eclipse Mosquitto test broker', url: 'wss://test.mosquitto.org:8081' },
];

// ------------------------------------------------------------------ MQTT 3.1.1 packet coding
const enc = new TextEncoder(), dec = new TextDecoder();
const str = (s: string) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
function packet(type: number, body: number[]): Uint8Array {
  const len: number[] = [];
  let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
  return new Uint8Array([type, ...len, ...body]);
}
export const mqttPackets = {
  connect(clientId: string, user = '', pass = '', keepAlive = 60) {
    const flags = 0x02 | (user ? 0x80 : 0) | (user && pass ? 0x40 : 0);
    return packet(0x10, [...str('MQTT'), 4, flags, keepAlive >> 8, keepAlive & 255, ...str(clientId), ...(user ? str(user) : []), ...(user && pass ? str(pass) : [])]);
  },
  subscribe(id: number, filters: string[]) { return packet(0x82, [id >> 8, id & 255, ...filters.flatMap(f => [...str(f), 0])]); },
  unsubscribe(id: number, filters: string[]) { return packet(0xa2, [id >> 8, id & 255, ...filters.flatMap(f => str(f))]); },
  publish(topic: string, payload: string, retain: boolean) { return packet(0x30 | (retain ? 1 : 0), [...str(topic), ...enc.encode(payload)]); },
  puback(id: number) { return packet(0x40, [id >> 8, id & 255]); },
  ping() { return new Uint8Array([0xc0, 0]); },
  disconnect() { return new Uint8Array([0xe0, 0]); },
};

/** Splits a byte stream into MQTT packets. */
export class PacketReader {
  private buf = new Uint8Array(0);
  push(chunk: Uint8Array): { type: number; flags: number; body: Uint8Array }[] {
    const b = new Uint8Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length); this.buf = b;
    const out: { type: number; flags: number; body: Uint8Array }[] = [];
    for (;;) {
      if (this.buf.length < 2) break;
      let len = 0, mul = 1, i = 1;
      for (; i < this.buf.length && i <= 4; i++) { len += (this.buf[i] & 127) * mul; mul *= 128; if (!(this.buf[i] & 128)) break; }
      if (i >= this.buf.length || this.buf.length < i + 1 + len) break;
      out.push({ type: this.buf[0] >> 4, flags: this.buf[0] & 15, body: this.buf.slice(i + 1, i + 1 + len) });
      this.buf = this.buf.slice(i + 1 + len);
    }
    return out;
  }
}
const CONNACK_ERR: Record<number, string> = { 1: 'unsupported protocol version', 2: 'client ID rejected', 3: 'broker unavailable', 4: 'wrong username or password', 5: 'not authorised' };

// ------------------------------------------------------------------ the bridge
export class MqttBridge {
  status: BridgeStatus = 'off';
  message = '';
  sent = 0; received = 0;
  config: BridgeConfig = { url: BROKER_PRESETS[0].url, prefix: '', username: '', password: '' };
  listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private broker: MqttBroker | null = null;
  private now: () => number = () => 0;
  private reader = new PacketReader();
  private ping: ReturnType<typeof setInterval> | null = null;
  private pktId = 1;
  private remoteSubs = new Set<string>();
  private echo = new Map<string, number>();
  private unlisten: (() => void) | null = null;
  private wanted = false;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(private WS: typeof WebSocket = globalThis.WebSocket) {}

  /** Attach to the simulator's broker (called whenever a new simulation starts). */
  attach(broker: MqttBroker | null, now: () => number) {
    if (this.broker === broker) return;
    this.unlisten?.(); this.unlisten = null;
    this.broker?.disconnect('bridge');
    this.broker = broker; this.now = now;
    if (!broker) return;
    broker.connect('bridge', (topic, payload) => this.forward(topic, payload));
    broker.subscribe('bridge', '#');
    const l = () => this.syncSubs();
    broker.listeners.add(l);
    this.unlisten = () => broker.listeners.delete(l);
    this.syncSubs();
  }

  connect(cfg: Partial<BridgeConfig> = {}) {
    this.config = { ...this.config, ...cfg, prefix: normalizePrefix(cfg.prefix ?? this.config.prefix) };
    this.wanted = true;
    this.open();
  }
  disconnect() {
    this.wanted = false;
    if (this.retry) clearTimeout(this.retry);
    this.close();
    this.set('off', '');
  }

  private open() {
    this.close();
    const url = this.config.url.trim();
    if (!/^wss?:\/\//i.test(url)) { this.set('error', 'The broker address must start with wss:// (or ws:// for a broker on your own network).'); return; }
    if (typeof location !== 'undefined' && location.protocol === 'https:' && /^ws:/i.test(url)) { this.set('error', 'This page is served over HTTPS, so the browser only allows secure wss:// broker addresses.'); return; }
    this.set('connecting', `Connecting to ${hostOf(url)}…`);
    let ws: WebSocket;
    try { ws = new this.WS(url, ['mqtt']); } catch (e) { this.set('error', `Could not open ${url}: ${String((e as Error)?.message ?? e)}`); return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws; this.reader = new PacketReader(); this.remoteSubs.clear(); this.echo.clear();
    let opened = false;
    ws.onopen = () => {
      opened = true;
      ws.send(mqttPackets.connect(`protosim-${Math.random().toString(36).slice(2, 10)}`, this.config.username, this.config.password));
    };
    ws.onmessage = ev => {
      const data = typeof ev.data === 'string' ? enc.encode(ev.data) : new Uint8Array(ev.data as ArrayBuffer);
      for (const p of this.reader.push(data)) this.onPacket(p);
    };
    ws.onerror = () => { if (this.ws === ws) this.set('error', opened ? 'Connection to the broker failed.' : `Could not reach ${hostOf(url)}. Check the address and port (it must be the broker's WebSocket port, e.g. 8884 for HiveMQ), and that your network allows it.`); };
    ws.onclose = ev => {
      if (this.ws !== ws) return;
      this.ws = null; this.stopPing();
      if (this.status !== 'error') this.set('error', `The broker closed the connection${ev.reason ? `: ${ev.reason}` : ''}.`);
      if (this.wanted && opened) { this.message += ' Reconnecting in 5 s…'; this.emit(); this.retry = setTimeout(() => this.wanted && this.open(), 5000); }
    };
  }
  private close() {
    this.stopPing();
    const ws = this.ws; this.ws = null;
    if (ws) { try { if (ws.readyState === 1) ws.send(mqttPackets.disconnect()); ws.close(); } catch { /* ignore */ } }
  }
  private stopPing() { if (this.ping) clearInterval(this.ping); this.ping = null; }

  private onPacket(p: { type: number; flags: number; body: Uint8Array }) {
    if (p.type === 2) {                                         // CONNACK
      const rc = p.body[1];
      if (rc) { this.set('error', `The broker refused the connection: ${CONNACK_ERR[rc] ?? `code ${rc}`}.`); this.wanted = false; this.close(); return; }
      this.set('connected', `Connected to ${hostOf(this.config.url)}`);
      this.ping = setInterval(() => this.ws?.readyState === 1 && this.ws.send(mqttPackets.ping()), 30_000);
      this.syncSubs();
    } else if (p.type === 3) {                                  // PUBLISH
      const tl = (p.body[0] << 8) | p.body[1];
      const topic = dec.decode(p.body.slice(2, 2 + tl));
      const qos = (p.flags >> 1) & 3;
      let off = 2 + tl;
      if (qos) { const id = (p.body[off] << 8) | p.body[off + 1]; off += 2; if (qos === 1) this.ws?.send(mqttPackets.puback(id)); }
      const payload = dec.decode(p.body.slice(off));
      this.fromRemote(topic, payload, !!(p.flags & 1));
    }
  }

  /** a message published inside the simulator → the real broker */
  private forward(topic: string, payload: string) {
    if (this.status !== 'connected' || !this.ws) return;
    const remote = this.config.prefix + topic;
    const k = `${remote}\0${payload}`;
    this.echo.set(k, (this.echo.get(k) ?? 0) + 1);
    if (this.echo.size > 500) this.echo.clear();
    this.ws.send(mqttPackets.publish(remote, payload, false));
    this.sent++; this.emit();
  }
  /** a message from the real broker → the simulator */
  private fromRemote(remote: string, payload: string, retained: boolean) {
    const k = `${remote}\0${payload}`;
    const n = this.echo.get(k) ?? 0;
    if (n > 0) { if (n === 1) this.echo.delete(k); else this.echo.set(k, n - 1); return; }   // our own message coming back
    const pre = this.config.prefix;
    if (pre && !remote.startsWith(pre)) return;
    this.received++;
    this.broker?.publish('bridge', remote.slice(pre.length), payload, retained, this.now());
    this.emit();
  }

  /** Subscribe on the real broker to whatever the simulated devices subscribe to. */
  private syncSubs() {
    if (this.status !== 'connected' || !this.ws || !this.broker) return;
    const want = new Set<string>();
    if (this.config.prefix) want.add(`${this.config.prefix}#`);
    else for (const [id, c] of this.broker.clients) if (id !== 'bridge' && id !== 'dashboard') for (const f of c.subs) want.add(f);
    const add = [...want].filter(f => !this.remoteSubs.has(f));
    const drop = [...this.remoteSubs].filter(f => !want.has(f));
    if (add.length) { this.ws.send(mqttPackets.subscribe(this.nextId(), add)); add.forEach(f => this.remoteSubs.add(f)); }
    if (drop.length) { this.ws.send(mqttPackets.unsubscribe(this.nextId(), drop)); drop.forEach(f => this.remoteSubs.delete(f)); }
  }
  private nextId() { this.pktId = (this.pktId % 65535) + 1; return this.pktId; }
  private set(s: BridgeStatus, m: string) { this.status = s; this.message = m; this.emit(); }
  private emit() { for (const l of this.listeners) l(); }

  /** filters currently mirrored on the real broker (for the UI) */
  get subscriptions() { return [...this.remoteSubs]; }
}

export const normalizePrefix = (p: string) => { const t = p.trim().replace(/^\/+/, ''); return t && !t.endsWith('/') ? `${t}/` : t; };
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
export const randomPrefix = () => `protosim/${Math.random().toString(36).slice(2, 8)}/`;

/** one bridge for the whole app; it survives across simulation runs */
export const bridge = new MqttBridge();
