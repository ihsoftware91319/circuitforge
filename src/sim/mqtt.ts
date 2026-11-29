// A tiny in-app MQTT broker: the simulated ESP32 and the IoT panel both talk to it.
export interface MqttMessage { t: number; from: string; topic: string; payload: string; retained: boolean }

/** MQTT topic filter match with + and # wildcards. */
export function topicMatches(filter: string, topic: string): boolean {
  const f = filter.split('/'), t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

export class MqttBroker {
  log: MqttMessage[] = [];
  retained = new Map<string, string>();
  clients = new Map<string, { subs: Set<string>; deliver: (topic: string, payload: string) => void }>();
  listeners = new Set<() => void>();

  connect(id: string, deliver: (topic: string, payload: string) => void) { this.clients.set(id, { subs: new Set(), deliver }); this.changed(); }
  disconnect(id: string) { this.clients.delete(id); this.changed(); }
  subscribe(id: string, filter: string) {
    const c = this.clients.get(id);
    if (!c) return false;
    c.subs.add(filter);
    for (const [topic, payload] of this.retained) if (topicMatches(filter, topic)) c.deliver(topic, payload);
    this.changed();
    return true;
  }
  publish(from: string, topic: string, payload: string, retained: boolean, t: number) {
    if (retained) { if (payload === '') this.retained.delete(topic); else this.retained.set(topic, payload); }
    this.log.push({ t, from, topic, payload, retained });
    if (this.log.length > 500) this.log.splice(0, 100);
    for (const [id, c] of this.clients) if (id !== from && [...c.subs].some(f => topicMatches(f, topic))) c.deliver(topic, payload);
    this.changed();
  }
  /** latest value per topic, for the dashboard */
  latest(): { topic: string; payload: string; t: number }[] {
    const m = new Map<string, { topic: string; payload: string; t: number }>();
    for (const e of this.log) m.set(e.topic, { topic: e.topic, payload: e.payload, t: e.t });
    return [...m.values()].sort((a, b) => a.topic.localeCompare(b.topic));
  }
  private changed() { for (const l of this.listeners) l(); }
}
