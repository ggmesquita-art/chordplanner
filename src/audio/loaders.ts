// Carregamento de instrumentos (DESIGN §5.1/§7): synths, samples do smplr, plano B
// FluidR3, cache, status/progresso e descarte LRU. Também é dono do bus master.

import "./toneContext";
import * as Tone from "tone";
import { okOnlyCache, type SampleStorage } from "./sampleCache";
import { DrumAbuse, DrumMachine, ElectricPiano, Mallet, Mellotron, Smolken, Soundfont, SplendidGrandPiano, Versilian } from "smplr";
import { createDrumSynthVoice, resolveDrumMachineGroup } from "./drumSynth";
import { getInstrumentDef, type InstrumentDef, type SmplrSource, type SynthPreset } from "./instruments";
import { initSf2Store, isSf2InstrumentId, parseSf2InstrumentId } from "./sf2Store";
import { createSf2Voice } from "./sf2Synth";
import { clearProgress, clearStatus, computeTrackGain, getMixState, pickEviction, reportProgress, setMixState, setStatus, subscribeMix, TRACK_BUSES, type MixerState, type TrackBus } from "./status";

export { pickEviction };

type RawVoice = {
  triggerAttackRelease: (notes: string[], duration: number, time?: number, velocity?: number) => unknown;
  /** Ataque sem duração definida (teclado MIDI): a nota soa até `triggerRelease`. */
  triggerAttack: (notes: string[], time?: number, velocity?: number) => unknown;
  triggerRelease: (notes: string[], time?: number) => unknown;
  releaseAll: (time?: number) => unknown;
};

export type Voice = RawVoice;

/** Limite de instrumentos sampleados em memória; synths têm teto próprio (são leves). */
export const MAX_SAMPLED = 8;
const MAX_SYNTHS = 8;
/** Sem resposta dos samples neste prazo, o carregamento conta como erro (cai no plano B/synth). */
export const LOAD_TIMEOUT_MS = 20_000;

// ——— Saída ————————————————————————————————————————————————————————————

let master: Tone.Gain | null = null;
let dryMasterNode: Tone.Gain | null = null;
let limiterNode: Tone.Limiter | null = null;

/** Bus master: EQ → compressor → reverb → limiter. Cola os timbres e evita clipping. */
export function output(): Tone.Gain {
  if (!master) {
    const limiter = new Tone.Limiter(-1).toDestination();
    limiterNode = limiter;
    const reverb = new Tone.Reverb({ decay: 3.2, preDelay: 0.02, wet: 0.2 });
    const comp = new Tone.Compressor({ threshold: -20, ratio: 3, attack: 0.01, release: 0.25 });
    const eq = new Tone.EQ3({ low: 0, mid: -1.5, high: 1.5, lowFrequency: 200, highFrequency: 4200 });
    master = new Tone.Gain(0.8);
    master.chain(eq, comp, reverb, limiter);
  }
  return master;
}

/** Bus seco (sem reverb longo): EQ → compressor → limiter, para bateria e bassline definidos. */
export function dryMaster(): Tone.Gain {
  if (!dryMasterNode) {
    output();
    const comp = new Tone.Compressor({ threshold: -20, ratio: 3, attack: 0.01, release: 0.25 });
    const eq = new Tone.EQ3({ low: 0, mid: -1.5, high: 1.5, lowFrequency: 200, highFrequency: 4200 });
    dryMasterNode = new Tone.Gain(0.8);
    dryMasterNode.chain(eq, comp, limiterNode!);
  }
  return dryMasterNode;
}

/** Entrada do limiter (depois do reverb): para o clique do metrônomo, que não deve ficar "molhado". */
export function limiterInput(): Tone.ToneAudioNode {
  output();
  return limiterNode!;
}

const busNodes: Partial<Record<TrackBus, Tone.Gain>> = {};

export function trackEffectiveGain(track: TrackBus): number {
  return computeTrackGain(getMixState(), track);
}

function applyBusGains(mix: MixerState) {
  for (const track of TRACK_BUSES) {
    const node = busNodes[track];
    if (node) node.gain.rampTo(computeTrackGain(mix, track), 0.02);
  }
}

subscribeMix(applyBusGains);

function trackOutput(track: TrackBus = "chords"): Tone.Gain {
  if (!busNodes[track]) {
    const dest = track === "drums" || track === "bass" ? dryMaster() : output();
    busNodes[track] = new Tone.Gain(trackEffectiveGain(track)).connect(dest);
  }
  return busNodes[track]!;
}

export function setTrackMix(mix: MixerState) {
  setMixState(mix);
}

// ——— Instrumentos —————————————————————————————————————————————————————

const shifted = (notes: string[], shift?: number) => (shift ? notes.map((n) => Tone.Frequency(n).transpose(shift).toNote()) : notes);

/** Soma várias vozes (camadas), opcionalmente transpostas por semitons. */
function layer(...voices: [RawVoice, number?][]): RawVoice {
  return {
    triggerAttackRelease: (notes, dur, time, vel) => voices.forEach(([v, shift]) => v.triggerAttackRelease(shifted(notes, shift), dur, time, vel)),
    triggerAttack: (notes, time, vel) => voices.forEach(([v, shift]) => v.triggerAttack(shifted(notes, shift), time, vel)),
    triggerRelease: (notes, time) => voices.forEach(([v, shift]) => v.triggerRelease(shifted(notes, shift), time)),
    releaseAll: (time) => voices.forEach(([v]) => v.releaseAll(time)),
  };
}

type Fx = Tone.ToneAudioNode;
type Wire = <T extends Tone.PolySynth>(synth: T, ...effects: Fx[]) => T;

const chorus = (frequency = 1.2, depth = 0.5, wet = 0.4) => new Tone.Chorus({ frequency, delayTime: 3.5, depth, spread: 180, wet });

/** Cria o synth e devolve a voz com `dispose` (solta notas e descarta synths e efeitos). */
function createSynth(preset: SynthPreset, track: TrackBus = "chords"): Voice & { dispose: () => void } {
  if (preset === "drum-kit") {
    return createDrumSynthVoice(trackOutput(track));
  }
  const nodes: Fx[] = [];
  // Liga o synth numa cadeia de efeitos até o bus da pista. Efeitos com LFO já saem ligados.
  const fx: Wire = (synth, ...effects) => {
    for (const e of effects) if ("start" in e && typeof e.start === "function") (e as unknown as { start: () => void }).start();
    synth.chain(...effects, trackOutput(track));
    nodes.push(synth, ...effects);
    return synth;
  };
  const voice = buildSynth(preset, fx);
  return {
    triggerAttackRelease: (...args) => voice.triggerAttackRelease(...args),
    triggerAttack: (...args) => voice.triggerAttack(...args),
    triggerRelease: (...args) => voice.triggerRelease(...args),
    releaseAll: (time) => voice.releaseAll(time),
    dispose: () => {
      voice.releaseAll();
      nodes.forEach((n) => n.dispose());
    },
  };
}

function buildSynth(preset: SynthPreset, fx: Wire): RawVoice {
  switch (preset) {
    case "pad": {
      // Supersaw lento com filtro que abre devagar + camada suave uma oitava acima.
      const body = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 5, spread: 38 },
        filter: { type: "lowpass", rolloff: -24, Q: 0.8 },
        filterEnvelope: { attack: 1.4, decay: 2, sustain: 0.6, release: 3, baseFrequency: 220, octaves: 3.2 },
        envelope: { attack: 0.9, decay: 1, sustain: 0.85, release: 3 },
        volume: -22,
      });
      const air = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "fattriangle", count: 3, spread: 20 },
        envelope: { attack: 1.2, decay: 1, sustain: 0.7, release: 3 },
        volume: -30,
      });
      const auto = new Tone.AutoFilter({ frequency: 0.08, baseFrequency: 600, octaves: 2.5, wet: 0.5 });
      return layer([fx(body, auto, chorus(0.6, 0.7, 0.5))], [fx(air, chorus(0.9, 0.6, 0.5)), 12]);
    }
    case "pluck": {
      // Envelope de filtro rápido (o "plink") + eco pingue-pongue discreto.
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 2, spread: 14 },
        filter: { type: "lowpass", rolloff: -24, Q: 2 },
        filterEnvelope: { attack: 0.001, decay: 0.28, sustain: 0.05, release: 0.4, baseFrequency: 350, octaves: 4.4 },
        envelope: { attack: 0.002, decay: 0.7, sustain: 0.05, release: 0.6 },
        volume: -18,
      });
      return fx(s, new Tone.PingPongDelay({ delayTime: "8n.", feedback: 0.22, wet: 0.16 }), chorus(1.5, 0.3, 0.25));
    }
    case "lead": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 2, spread: 12 },
        filter: { type: "lowpass", rolloff: -24, Q: 1.5 },
        filterEnvelope: { attack: 0.02, decay: 0.5, sustain: 0.5, release: 0.6, baseFrequency: 500, octaves: 3 },
        envelope: { attack: 0.01, decay: 0.3, sustain: 0.8, release: 0.5 },
        volume: -22,
      });
      return fx(s, new Tone.Vibrato({ frequency: 5, depth: 0.06 }), new Tone.FeedbackDelay({ delayTime: "8n", feedback: 0.2, wet: 0.12 }));
    }
    case "bell": {
      const a = new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 3.01,
        modulationIndex: 12,
        envelope: { attack: 0.001, decay: 2.2, sustain: 0, release: 2.2 },
        modulationEnvelope: { attack: 0.002, decay: 0.6, sustain: 0, release: 0.6 },
        volume: -18,
      });
      const b = new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 7.02,
        modulationIndex: 4,
        envelope: { attack: 0.001, decay: 1.2, sustain: 0, release: 1.2 },
        volume: -30,
      });
      return layer([fx(a, chorus(0.8, 0.4, 0.3))], [fx(b, chorus(0.8, 0.4, 0.3))]);
    }
    case "stab": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 4, spread: 30 },
        filter: { type: "lowpass", rolloff: -24, Q: 2.5 },
        filterEnvelope: { attack: 0.001, decay: 0.2, sustain: 0.1, release: 0.2, baseFrequency: 400, octaves: 3.6 },
        envelope: { attack: 0.003, decay: 0.3, sustain: 0.1, release: 0.25 },
        volume: -22,
      });
      return fx(s, new Tone.Distortion({ distortion: 0.12, wet: 0.3 }), chorus(2, 0.4, 0.3));
    }
    case "fmkeys": {
      // Piano elétrico em FM: ataque com "tine" e corpo que decai.
      const s = new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 1,
        modulationIndex: 3.2,
        oscillator: { type: "sine" },
        modulation: { type: "sine" },
        envelope: { attack: 0.003, decay: 1.8, sustain: 0.25, release: 1.2 },
        modulationEnvelope: { attack: 0.002, decay: 0.35, sustain: 0.1, release: 0.8 },
        volume: -14,
      });
      return fx(s, new Tone.Tremolo({ frequency: 4.5, depth: 0.25, spread: 180 }), chorus(0.9, 0.5, 0.35));
    }
    case "supersaw": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 7, spread: 45 },
        filter: { type: "lowpass", rolloff: -12, Q: 0.7 },
        filterEnvelope: { attack: 0.01, decay: 0.8, sustain: 0.7, release: 1, baseFrequency: 900, octaves: 2.5 },
        envelope: { attack: 0.01, decay: 0.5, sustain: 0.8, release: 0.9 },
        volume: -26,
      });
      return fx(s, chorus(0.7, 0.6, 0.45), new Tone.PingPongDelay({ delayTime: "8n", feedback: 0.2, wet: 0.12 }));
    }
    case "gamelan": {
      // Metalofone aproximado: dois parciais FM inarmônicos com decaimento longo.
      const a = new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 2.76,
        modulationIndex: 6,
        envelope: { attack: 0.001, decay: 3, sustain: 0, release: 3 },
        modulationEnvelope: { attack: 0.001, decay: 0.9, sustain: 0.1, release: 1 },
        volume: -16,
      });
      const b = new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 5.4,
        modulationIndex: 2,
        envelope: { attack: 0.001, decay: 1.4, sustain: 0, release: 1.4 },
        volume: -28,
      });
      return layer([fx(a, chorus(0.3, 0.3, 0.3))], [fx(b)]);
    }
    case "synth-bass": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 2, spread: 10 },
        filter: { type: "lowpass", rolloff: -24, Q: 2.2 },
        filterEnvelope: { attack: 0.002, decay: 0.22, sustain: 0.25, release: 0.3, baseFrequency: 110, octaves: 3.2 },
        envelope: { attack: 0.003, decay: 0.25, sustain: 0.75, release: 0.2 },
        volume: -14,
      });
      return fx(s);
    }
    case "reese-bass": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 3, spread: 28 },
        filter: { type: "lowpass", rolloff: -24, Q: 1.5 },
        filterEnvelope: { attack: 0.02, decay: 0.4, sustain: 0.65, release: 0.4, baseFrequency: 95, octaves: 2.6 },
        envelope: { attack: 0.01, decay: 0.3, sustain: 0.85, release: 0.25 },
        volume: -16,
      });
      return fx(s, new Tone.Distortion({ distortion: 0.16, wet: 0.24 }), chorus(0.45, 0.5, 0.35));
    }
    case "acid-bass": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "sawtooth" },
        filter: { type: "lowpass", rolloff: -24, Q: 6.5 },
        filterEnvelope: { attack: 0.002, decay: 0.24, sustain: 0.08, release: 0.15, baseFrequency: 120, octaves: 4.2 },
        envelope: { attack: 0.002, decay: 0.28, sustain: 0.35, release: 0.14 },
        volume: -14,
      });
      return fx(s, new Tone.Distortion({ distortion: 0.25, wet: 0.28 }));
    }
    case "sub-808": {
      const sub = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "sine" },
        filter: { type: "lowpass", rolloff: -12, Q: 0.6 },
        filterEnvelope: { attack: 0.001, decay: 0.12, sustain: 0.4, release: 0.4, baseFrequency: 80, octaves: 2 },
        envelope: { attack: 0.002, decay: 0.85, sustain: 0.45, release: 0.45 },
        volume: -10,
      });
      const overtone = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "triangle" },
        envelope: { attack: 0.002, decay: 0.35, sustain: 0.1, release: 0.2 },
        volume: -24,
      });
      return layer([fx(sub)], [fx(overtone)]);
    }
    case "lofi-keys": {
      const s = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "triangle" },
        envelope: { attack: 0.006, decay: 1.3, sustain: 0.35, release: 0.9 },
        volume: -14,
      });
      return fx(s, new Tone.Filter({ type: "lowpass", frequency: 2400 }), new Tone.Vibrato({ frequency: 3.2, depth: 0.045 }), chorus(0.7, 0.4, 0.3));
    }
    case "dream-pad": {
      const body = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "fattriangle", count: 4, spread: 32 },
        envelope: { attack: 1.1, decay: 1.2, sustain: 0.85, release: 3.2 },
        volume: -20,
      });
      const shimmer = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "sine" },
        envelope: { attack: 1.5, decay: 1.4, sustain: 0.75, release: 3.5 },
        volume: -27,
      });
      const auto = new Tone.AutoFilter({ frequency: 0.06, baseFrequency: 500, octaves: 2.2, wet: 0.45 });
      return layer(
        [fx(body, auto, chorus(0.5, 0.6, 0.45), new Tone.PingPongDelay({ delayTime: "4n", feedback: 0.25, wet: 0.2 }))],
        [fx(shimmer, chorus(0.8, 0.5, 0.4)), 12],
      );
    }
    case "warm-brass": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 3, spread: 16 },
        filter: { type: "lowpass", rolloff: -24, Q: 1.1 },
        filterEnvelope: { attack: 0.09, decay: 0.4, sustain: 0.55, release: 0.4, baseFrequency: 240, octaves: 3.1 },
        envelope: { attack: 0.08, decay: 0.3, sustain: 0.8, release: 0.45 },
        volume: -19,
      });
      return fx(s, chorus(0.8, 0.35, 0.3));
    }
    case "drawbar-organ": {
      const fundamental = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "sine" },
        envelope: { attack: 0.005, decay: 0.1, sustain: 0.9, release: 0.08 },
        volume: -16,
      });
      const octave = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "sine" },
        envelope: { attack: 0.005, decay: 0.1, sustain: 0.85, release: 0.08 },
        volume: -21,
      });
      const twelfth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "sine" },
        envelope: { attack: 0.005, decay: 0.1, sustain: 0.75, release: 0.08 },
        volume: -26,
      });
      return layer(
        [fx(fundamental, new Tone.Tremolo({ frequency: 5.5, depth: 0.28, spread: 180 }), chorus(1.2, 0.4, 0.35))],
        [fx(octave, chorus(1.2, 0.4, 0.3)), 12],
        [fx(twelfth), 19],
      );
    }
    case "arp-pluck": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "sawtooth" },
        filter: { type: "lowpass", rolloff: -24, Q: 2.2 },
        filterEnvelope: { attack: 0.001, decay: 0.14, sustain: 0.02, release: 0.15, baseFrequency: 400, octaves: 4.5 },
        envelope: { attack: 0.001, decay: 0.28, sustain: 0, release: 0.2 },
        volume: -16,
      });
      return fx(s, new Tone.PingPongDelay({ delayTime: "16n", feedback: 0.2, wet: 0.18 }));
    }
    case "chiptune": {
      const s = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "square" },
        envelope: { attack: 0.001, decay: 0.18, sustain: 0.35, release: 0.05 },
        volume: -20,
      });
      return fx(s, new Tone.PingPongDelay({ delayTime: "16n", feedback: 0.12, wet: 0.1 }));
    }
    case "cinematic-strings": {
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 5, spread: 34 },
        filter: { type: "lowpass", rolloff: -24, Q: 0.8 },
        filterEnvelope: { attack: 0.45, decay: 1, sustain: 0.7, release: 1.6, baseFrequency: 320, octaves: 2.8 },
        envelope: { attack: 0.45, decay: 0.8, sustain: 0.85, release: 1.8 },
        volume: -22,
      });
      return fx(s, chorus(0.7, 0.55, 0.45));
    }
    case "poly":
    default: {
      // Poly analógico quente: 3 serras desafinadas, filtro com envelope, chorus estéreo.
      const s = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: "fatsawtooth", count: 3, spread: 18 },
        filter: { type: "lowpass", rolloff: -24, Q: 1 },
        filterEnvelope: { attack: 0.005, decay: 0.7, sustain: 0.35, release: 1.2, baseFrequency: 280, octaves: 3.4 },
        envelope: { attack: 0.006, decay: 0.5, sustain: 0.6, release: 1.3 },
        volume: -20,
      });
      return fx(s, chorus(1.1, 0.55, 0.45));
    }
  }
}

// ——— Samples: smplr (principal) e FluidR3 via Tone.Sampler (plano B) ————————————

const GM_BASE = "https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/";
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

/** Amostras a cada terça menor dentro da tessitura; o Sampler transpõe o resto. */
function sampleUrls(def: InstrumentDef): Record<number, string> {
  const urls: Record<number, string> = {};
  const lo = Math.max(21, def.range[0] - 3);
  const hi = Math.min(108, def.range[1] + 3);
  for (let m = lo; m <= hi; m++) {
    const pc = m % 12;
    if (pc % 3 !== 0) continue;
    urls[m] = `${FLAT_NAMES[pc]}${Math.floor(m / 12) - 1}.mp3`;
  }
  return urls;
}

type SmplrInstrument = ReturnType<typeof Soundfont> | Mellotron | DrumMachine | DrumAbuse;

type Loaded = {
  id: string;
  instId: string;
  voice: Voice;
  sampled: boolean;
  lastUsed: number;
  disposed: boolean;
  /** Recursos próprios (synth, instância do smplr ou Sampler). A voz de reserva é compartilhada e não entra. */
  release?: () => void;
};

/** Rejeita se a promessa não resolver em `ms` (carregamento de samples sem resposta). */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`sem resposta em ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Plano B: banco FluidR3 em mp3, carregado pelo Tone.Sampler. */
function loadGmSampler(def: InstrumentDef, entry: Loaded, track: TrackBus) {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fail = () => {
    if (settled || entry.disposed) return;
    settled = true;
    clearTimeout(timer);
    entry.release?.();
    entry.release = undefined;
    setStatus(entry.instId, "error");
  };
  const sampler = new Tone.Sampler({
    urls: sampleUrls(def),
    baseUrl: `${GM_BASE}${def.source.gm}-mp3/`,
    release: def.envelope === "decay" ? 1.2 : 0.6,
    volume: -6,
    onload: () => {
      if (settled || entry.disposed) return;
      settled = true;
      clearTimeout(timer);
      entry.voice = sampler;
      setStatus(entry.instId, "ready");
    },
    onerror: fail,
  }).connect(trackOutput(track));
  entry.release = () => {
    settled = true;
    clearTimeout(timer);
    sampler.dispose();
  };
  timer = setTimeout(fail, LOAD_TIMEOUT_MS);
}

const smplrSinks: Partial<Record<TrackBus, AudioNode>> = {};
/** Entrada nativa ligada ao bus da pista no Tone: os samples do smplr passam pelo ganho de pista + EQ/comp/reverb. */
function sink(track: TrackBus = "chords"): AudioNode {
  if (!smplrSinks[track]) {
    const gain = Tone.getContext().createGain();
    Tone.connect(gain, trackOutput(track));
    smplrSinks[track] = gain as unknown as AudioNode;
  }
  return smplrSinks[track]!;
}

let storage: SampleStorage | null | undefined;
/**
 * Cache API (só em contexto seguro: https ou localhost) evita baixar os samples de novo. No app de
 * desktop (app://) o processo principal já serve os samples do disco: sem cópia duplicada aqui.
 */
function sampleStorage(): SampleStorage | undefined {
  if (storage === undefined) {
    const usable = typeof window !== "undefined" && window.isSecureContext && "caches" in window && location.protocol !== "app:";
    storage = usable ? okOnlyCache("chordplanner-samples") : null;
  }
  return storage ?? undefined;
}

function createSmplr(src: SmplrSource, onLoadProgress: (p: { loaded: number; total: number }) => void, track: TrackBus): SmplrInstrument {
  // Mesmo AudioContext do Tone: os tempos do Transport valem para o smplr.
  const ctx = Tone.getContext().rawContext as unknown as AudioContext;
  const common = { destination: sink(track), storage: sampleStorage(), onLoadProgress };
  switch (src.kind) {
    case "grand-piano":
      return SplendidGrandPiano(ctx, { ...common, decayTime: 0.6 });
    case "electric-piano":
      return ElectricPiano(ctx, { ...common, instrument: src.name });
    case "mallet":
      return Mallet(ctx, { ...common, instrument: src.name });
    case "smolken":
      return Smolken(ctx, { ...common, instrument: src.name });
    case "versilian":
      return Versilian(ctx, { ...common, instrument: src.name });
    case "soundfont":
      return Soundfont(ctx, { ...common, instrument: src.name, kit: "MusyngKite" });
    case "mellotron":
      return Mellotron(ctx, { ...common, instrument: src.name });
    case "drum-machine":
      return DrumMachine(ctx, { ...common, instrument: src.name });
    case "drum-abuse":
      return DrumAbuse(ctx, { ...common, source: { kind: "machine", machine: src.name } });
  }
}

function drumMachineVoice(inst: DrumMachine | DrumAbuse, fallbackDrum: Voice): Voice {
  const vel = (v: number) => Math.max(1, Math.round(v * 127));
  const groups = inst.getGroupNames();
  let openHatStop: ((time?: number) => void) | null = null;
  const trigger = (notes: string[], duration: number, time?: number, velocity = 0.8, withDuration = true) => {
    for (const n of notes) {
      const midi = Math.round(Tone.Frequency(n).toMidi());
      const group = resolveDrumMachineGroup(midi, groups);
      if (midi === 42 || midi === 44) {
        openHatStop?.(time);
        openHatStop = null;
        fallbackDrum.triggerRelease([Tone.Frequency(46, "midi").toNote()], time);
      }
      if (group) {
        const stopFn = inst.start({ note: group, velocity: vel(velocity), time });
        if (midi === 46) openHatStop = stopFn;
      } else if (withDuration) {
        fallbackDrum.triggerAttackRelease([n], duration, time, velocity);
      } else {
        fallbackDrum.triggerAttack([n], time, velocity);
      }
    }
  };
  return {
    triggerAttackRelease: (notes, duration, time, velocity = 0.8) => trigger(notes, duration, time, velocity, true),
    triggerAttack: (notes, time, velocity = 0.8) => trigger(notes, 0.25, time, velocity, false),
    triggerRelease: (notes, time) => {
      for (const n of notes) {
        if (Math.round(Tone.Frequency(n).toMidi()) === 46) {
          openHatStop?.(time);
          openHatStop = null;
        }
      }
      fallbackDrum.triggerRelease(notes, time);
    },
    releaseAll: (time) => {
      openHatStop?.(time);
      openHatStop = null;
      inst.stop();
      fallbackDrum.releaseAll(time);
    },
  };
}

function smplrVoice(inst: ReturnType<typeof Soundfont>): Voice {
  const vel = (v: number) => Math.max(1, Math.round(v * 127));
  // Notas sem duração (teclado MIDI): o smplr devolve a função que as solta.
  const held = new Map<number, (time?: number) => void>();
  return {
    triggerAttackRelease: (notes, duration, time, velocity = 0.8) => {
      for (const n of notes) inst.start({ note: Tone.Frequency(n).toMidi(), velocity: vel(velocity), time, duration });
    },
    triggerAttack: (notes, time, velocity = 0.8) => {
      for (const n of notes) {
        const midi = Tone.Frequency(n).toMidi();
        held.get(midi)?.(time);
        held.set(midi, inst.start({ note: midi, velocity: vel(velocity), time }));
      }
    },
    triggerRelease: (notes, time) => {
      for (const n of notes) {
        const midi = Tone.Frequency(n).toMidi();
        held.get(midi)?.(time);
        held.delete(midi);
      }
    },
    releaseAll: () => {
      held.clear();
      inst.stop();
    },
  };
}

const loaded = new Map<string, Loaded>();

const fallbackVoices: Partial<Record<TrackBus, Voice>> = {};
/** Synth que toca no lugar de um instrumento ainda carregando (ou que falhou). Compartilhado por pista. */
export const fallback = (track: TrackBus = "chords"): Voice =>
  (fallbackVoices[track] ??= track === "drums" ? createDrumSynthVoice(trackOutput("drums")) : createSynth("poly", track));

/** Solta as notas de todos os instrumentos carregados (e do synth de reserva). */
export function releaseAllVoices() {
  loaded.forEach((l) => l.voice.releaseAll());
  for (const track of TRACK_BUSES) fallbackVoices[track]?.releaseAll();
}

// ——— Descarte (LRU) ———

/** Instrumentos "em uso": os do play() em andamento e o último tocado em preview. */
let playingIds = new Set<string>();
let previewId: string | null = null;
export const pinPlaying = (ids: Iterable<string>) => void (playingIds = new Set(ids));
export const pinPreview = (id: string | null) => void (previewId = id);

function disposeKey(key: string) {
  const entry = loaded.get(key);
  if (!entry) return;
  entry.disposed = true;
  loaded.delete(key);
  try {
    entry.release?.();
  } catch (err) {
    console.warn(`falha ao descartar ${key}`, err);
  }
  entry.release = undefined;
  if (![...loaded.values()].some((e) => e.instId === entry.instId)) clearStatus(entry.instId);
}

/** Descarta um instrumento (e sua cópia em qualquer pista): solta as notas e libera nós/instância. */
export function disposeInstrument(id: string) {
  if (TRACK_BUSES.some((t) => t !== "chords" && id.startsWith(`${t}:`))) {
    disposeKey(id);
    return;
  }
  for (const track of TRACK_BUSES) {
    disposeKey(instrumentCacheKey(id, track));
  }
}

function evictExcess(keep: string) {
  const inUse = new Set([...playingIds, keep]);
  if (previewId) inUse.add(previewId);
  const all = [...loaded].map(([id, e]) => ({ id, lastUsed: e.lastUsed, sampled: e.sampled }));
  const sampled = pickEviction(all, inUse, MAX_SAMPLED);
  // Synths têm teto próprio: contam como "sampled" só nesta segunda passada.
  const synths = pickEviction(
    all.filter((e) => !e.sampled).map((e) => ({ ...e, sampled: true })),
    inUse,
    MAX_SYNTHS,
  );
  [...sampled, ...synths].forEach(disposeKey);
}

let clock = 0;

export const instrumentCacheKey = (id: string, track: TrackBus = "chords") => (track === "chords" ? id : `${track}:${id}`);

export function ensureInstrument(id: string, track: TrackBus = "chords"): Loaded {
  const key = instrumentCacheKey(id, track);
  const existing = loaded.get(key);
  if (existing) {
    existing.lastUsed = ++clock;
    return existing;
  }
  const def = getInstrumentDef(id);
  if (def.engine === "synth" && !isSf2InstrumentId(id)) {
    const voice = createSynth(def.source.preset ?? "poly", track);
    const entry: Loaded = { id: key, instId: id, voice, sampled: false, lastUsed: ++clock, disposed: false, release: voice.dispose };
    loaded.set(key, entry);
    evictExcess(key);
    setStatus(id, "ready");
    return entry;
  }
  const sf2Ref = def.source.sf2 ?? (isSf2InstrumentId(id) ? parseSf2InstrumentId(id) : null);
  if (sf2Ref) {
    const entry: Loaded = { id: key, instId: id, voice: fallback(track), sampled: true, lastUsed: ++clock, disposed: false };
    loaded.set(key, entry);
    evictExcess(key);
    setStatus(id, "loading");
    void withTimeout(
      initSf2Store().then(() => (entry.disposed ? null : createSf2Voice(sf2Ref, track, sink(track)))),
      LOAD_TIMEOUT_MS,
    ).then(
      (voice) => {
        if (!voice || entry.disposed) {
          voice?.dispose();
          return;
        }
        entry.voice = voice;
        entry.release = voice.dispose;
        clearProgress(id);
        setStatus(id, "ready");
      },
      (err: unknown) => {
        if (entry.disposed) return;
        console.warn(`SF2 falhou para ${def.name}; usando fallback`, err);
        clearProgress(id);
        setStatus(id, "error");
      },
    );
    return entry;
  }
  // Enquanto os samples carregam, um synth toca no lugar.
  const entry: Loaded = { id: key, instId: id, voice: fallback(track), sampled: true, lastUsed: ++clock, disposed: false };
  loaded.set(key, entry);
  evictExcess(key);
  setStatus(id, "loading");

  // Progresso do smplr só vale enquanto ele é a tentativa em curso (callbacks tardios são ignorados).
  let smplrActive = true;
  const fallBackToGm = () => {
    if (entry.disposed) return;
    smplrActive = false;
    clearProgress(id);
    entry.release?.(); // descarta a instância do smplr que falhou
    entry.release = undefined;
    if (def.source.gm) loadGmSampler(def, entry, track);
    else setStatus(id, "error");
  };
  if (!def.source.smplr) {
    fallBackToGm();
    return entry;
  }
  const isDrumSmplr = def.source.smplr.kind === "drum-machine" || def.source.smplr.kind === "drum-abuse";
  try {
    const inst = createSmplr(def.source.smplr, (p) => void (smplrActive && reportProgress(id, p)), track);
    if (isDrumSmplr) {
      const drumInst = inst as DrumMachine | DrumAbuse;
      const drumFallback = createDrumSynthVoice(trackOutput(track));
      entry.release = () => {
        drumInst.dispose();
        drumFallback.dispose();
      };
      withTimeout(drumInst.ready, LOAD_TIMEOUT_MS).then(
        () => {
          if (entry.disposed) return;
          entry.voice = drumMachineVoice(drumInst, drumFallback);
          clearProgress(id);
          setStatus(id, "ready");
        },
        (err: unknown) => {
          smplrActive = false;
          if (entry.disposed) return;
          console.warn(`smplr bateria falhou para ${def.name}; usando synth de bateria`, err);
          drumInst.dispose();
          clearProgress(id);
          entry.voice = drumFallback;
          entry.release = () => drumFallback.dispose();
          setStatus(id, "ready");
        },
      );
      return entry;
    }
    const melodicInst = inst as ReturnType<typeof Soundfont>;
    entry.release = () => melodicInst.dispose();
    withTimeout(melodicInst.ready, LOAD_TIMEOUT_MS).then(
      () => {
        if (entry.disposed) return;
        entry.voice = smplrVoice(melodicInst);
        clearProgress(id);
        setStatus(id, "ready");
      },
      (err: unknown) => {
        if (entry.disposed) return;
        console.warn(`smplr falhou para ${def.name}; usando FluidR3`, err);
        fallBackToGm();
      },
    );
  } catch (err) {
    if (isDrumSmplr) {
      smplrActive = false;
      console.warn(`smplr bateria indisponível para ${def.name}; usando synth de bateria`, err);
      clearProgress(id);
      const drumFallback = createDrumSynthVoice(trackOutput(track));
      entry.voice = drumFallback;
      entry.release = () => drumFallback.dispose();
      setStatus(id, "ready");
      return entry;
    }
    console.warn(`smplr indisponível para ${def.name}; usando FluidR3`, err);
    fallBackToGm();
  }
  return entry;
}

/** Pré-carrega um instrumento (ex.: ao selecioná-lo). */
export function preload(id: string, track?: TrackBus) {
  ensureInstrument(id, track ?? "chords");
}
