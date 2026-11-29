import { create } from 'zustand';
import { F_CPU, Simulator, type SimSnapshot } from './engine';
import { useStore } from '../store';
import { bridge } from './bridge';

export type RunStatus = 'stopped' | 'running' | 'paused';

interface Live {
  status: RunStatus;
  snap: SimSnapshot | null;
  serial: string;
  speed: number;
  realtime: number; // achieved speed relative to wall clock (1 = real time)
  pressed: Record<string, boolean>; // "partId:sub" -> held
  muted: boolean;
}

export const useLive = create<Live>(() => ({ status: 'stopped', snap: null, serial: '', speed: 1, realtime: 1, pressed: {}, muted: false }));

let sim: Simulator | null = null;
let raf = 0;
let lastT = 0;
let lastPub = 0;
let unsub: (() => void) | null = null;

export const getSim = () => sim;

// ---- buzzer audio (one voice: the first sounding buzzer)
let audio: { ctx: AudioContext; osc: OscillatorNode; gain: GainNode } | null = null;
function ensureAudio() {
  if (audio) { audio.ctx.resume().catch(() => {}); return; }
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'square'; gain.gain.value = 0; osc.connect(gain).connect(ctx.destination); osc.start();
    audio = { ctx, osc, gain };
  } catch { audio = null; }
}
function updateAudio(s: SimSnapshot | null) {
  if (!audio) return;
  const live = useLive.getState();
  const b = s && !live.muted && live.status === 'running' ? Object.values(s.parts).find(p => p.buzz && (p.freq ?? 0) > 20) : undefined;
  const t = audio.ctx.currentTime;
  if (b) { audio.osc.frequency.setTargetAtTime(Math.min(8000, b.freq! * live.speed), t, 0.01); audio.gain.gain.setTargetAtTime(0.03, t, 0.01); }
  else audio.gain.gain.setTargetAtTime(0, t, 0.01);
}
export function setMuted(m: boolean) { useLive.setState({ muted: m }); updateAudio(useLive.getState().snap); }

function frame(t: number) {
  if (!sim) return;
  const dt = Math.min(50, t - lastT || 16);
  lastT = t;
  const t0 = performance.now();
  sim.advance(dt);
  if (t - lastPub > 33) {
    lastPub = t;
    const s = sim.snapshot();
    const busy = performance.now() - t0;
    useLive.setState({ snap: s, serial: sim.serial, realtime: busy > dt * 1.05 ? Math.max(0.05, dt / busy) : 1 });
    updateAudio(s);
  }
  raf = requestAnimationFrame(frame);
}

function create_(): Simulator {
  const { project } = useStore.getState();
  const s = new Simulator(project, project.firmware.hex);
  s.speed = useLive.getState().speed;
  s.onSerial = () => { /* serial text is published from the frame loop */ };
  bridge.attach(s.broker, () => s.cycles / F_CPU);
  return s;
}

export function run() {
  ensureAudio();
  if (!sim) {
    sim = create_();
    useLive.setState({ serial: '', pressed: {} });
    unsub = useStore.subscribe((st, prev) => {
      if (st.project !== prev.project && sim) {
        // firmware changed -> reset CPU; schematic changed -> rebuild nets only
        if (st.project.firmware.hex !== prev.project.firmware.hex) sim.setHex(st.project.firmware.hex);
        sim.update(st.project);
      }
    });
  }
  if (useLive.getState().status === 'running') return;
  useLive.setState({ status: 'running' });
  lastT = performance.now();
  raf = requestAnimationFrame(frame);
}

export function pause() {
  cancelAnimationFrame(raf);
  updateAudio(null);
  if (sim) useLive.setState({ status: 'paused', snap: sim.snapshot(), serial: sim.serial });
}

export function stop() {
  cancelAnimationFrame(raf);
  updateAudio(null);
  unsub?.(); unsub = null;
  sim = null;
  bridge.attach(null, () => 0);
  useLive.setState({ status: 'stopped', snap: null, serial: '', pressed: {} });
}

export function reset() {
  if (!sim) return;
  sim.setHex(useStore.getState().project.firmware.hex);
  useLive.setState({ serial: '', pressed: {} });
  useLive.setState({ snap: sim.snapshot() });
}

export function setSpeed(x: number) {
  useLive.setState({ speed: x });
  if (sim) sim.speed = x;
}

export function press(id: string, sub: string, down: boolean) {
  useLive.setState(s => ({ pressed: { ...s.pressed, [`${id}:${sub}`]: down } }));
  sim?.setInput(id, sub, down);
  if (sim && useLive.getState().status !== 'running') useLive.setState({ snap: sim.snapshot() });
}

export function sendSerial(text: string) { sim?.sendSerial(text); }
