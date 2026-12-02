// Motor de bateria GM offline em Tone.js + mapeamento puro para smplr.DrumMachine.

import * as Tone from "tone";

export type DrumPieceKind =
  | "kick"
  | "rimshot"
  | "snare"
  | "clap"
  | "hihat-closed"
  | "hihat-open"
  | "tom-low"
  | "tom-mid"
  | "tom-high"
  | "crash"
  | "ride"
  | "tambourine"
  | "cowbell"
  | "conga"
  | "claves";

export type DrumVoice = {
  triggerAttackRelease: (notes: string[], duration: number, time?: number, velocity?: number) => unknown;
  triggerAttack: (notes: string[], time?: number, velocity?: number) => unknown;
  triggerRelease: (notes: string[], time?: number) => unknown;
  releaseAll: (time?: number) => unknown;
  dispose: () => void;
};

/** Mapa de prioridade de grupos de samples em `smplr.DrumMachine` para cada pitch GM (35..81). */
export const GM_TO_DRUM_MACHINE_GROUP: Record<number, string[]> = {
  35: ["kick"],
  36: ["kick"],
  37: ["rimshot", "rim", "snare"],
  38: ["snare"],
  39: ["clap", "snare"],
  40: ["snare"],
  41: ["tom-low", "tom-mid", "tom-high", "tom"],
  42: ["hihat-closed", "hi-hat closed", "hihat", "closed-hihat"],
  43: ["tom-low", "tom-mid", "tom-high", "tom"],
  44: ["hihat-closed", "hi-hat closed", "hihat", "closed-hihat"],
  45: ["tom-mid", "tom-low", "tom-high", "tom"],
  46: ["hihat-open", "hi-hat open", "open-hihat", "hihat"],
  47: ["tom-mid", "tom-low", "tom-high", "tom"],
  48: ["tom-high", "tom-mid", "tom-low", "tom"],
  49: ["crash", "cymbal"],
  50: ["tom-high", "tom-mid", "tom-low", "tom"],
  51: ["ride", "cymbal"],
  52: ["crash", "cymbal"],
  53: ["ride", "cymbal"],
  54: ["tambourine", "shaker", "cabasa", "maracas"],
  55: ["crash", "cymbal"],
  56: ["cowbell", "bell"],
  57: ["crash", "cymbal"],
  58: ["tambourine", "shaker", "cabasa", "maracas"],
  59: ["ride", "cymbal"],
  60: ["conga", "bongo", "perc", "tom"],
  61: ["conga", "bongo", "perc", "tom"],
  62: ["conga", "bongo", "perc", "tom"],
  63: ["conga", "bongo", "perc", "tom"],
  64: ["conga", "bongo", "perc", "tom"],
  65: ["conga", "bongo", "perc", "tom"],
  66: ["conga", "bongo", "perc", "tom"],
  67: ["cowbell", "bell"],
  68: ["cowbell", "bell"],
  69: ["tambourine", "shaker", "cabasa", "maracas"],
  70: ["tambourine", "shaker", "cabasa", "maracas"],
  71: ["claves", "clave", "rimshot", "rim"],
  72: ["claves", "clave", "rimshot", "rim"],
  73: ["tambourine", "shaker", "cabasa", "maracas"],
  74: ["tambourine", "shaker", "cabasa", "maracas"],
  75: ["clave", "claves", "rimshot", "rim"],
  76: ["clave", "claves", "rimshot", "rim"],
  77: ["clave", "claves", "rimshot", "rim"],
  78: ["tambourine", "shaker", "cabasa", "maracas"],
  79: ["tambourine", "shaker", "cabasa", "maracas"],
  80: ["cowbell", "bell"],
  81: ["cowbell", "bell"],
};

/** Resolve o primeiro grupo disponível em uma `DrumMachine` para um pitch GM; null se ausente. */
export function resolveDrumMachineGroup(pitch: number, availableGroups: readonly string[]): string | null {
  const candidates = GM_TO_DRUM_MACHINE_GROUP[Math.round(pitch)];
  if (!candidates || availableGroups.length === 0) return null;
  const byLower = new Map<string, string>();
  for (const g of availableGroups) {
    const low = g.toLowerCase();
    if (!byLower.has(low)) byLower.set(low, g);
  }
  for (const cand of candidates) {
    const found = byLower.get(cand.toLowerCase());
    if (found) return found;
  }
  return null;
}

/** Classifica qualquer nota GM de bateria/percussão (35..81) em uma peça sintetizável. */
export function classifyDrumPitch(pitch: number): DrumPieceKind {
  const p = Math.round(pitch);
  if (p <= 36) return "kick";
  if (p === 37) return "rimshot";
  if (p === 38 || p === 40) return "snare";
  if (p === 39) return "clap";
  if (p === 41 || p === 43) return "tom-low";
  if (p === 42 || p === 44) return "hihat-closed";
  if (p === 45 || p === 47) return "tom-mid";
  if (p === 46) return "hihat-open";
  if (p === 48 || p === 50) return "tom-high";
  if (p === 49 || p === 52 || p === 55 || p === 57) return "crash";
  if (p === 51 || p === 53 || p === 59) return "ride";
  if (p === 54 || p === 58 || p === 69 || p === 70 || p === 73 || p === 74 || p === 78 || p === 79) return "tambourine";
  if (p === 56 || p === 67 || p === 68 || p === 80 || p === 81) return "cowbell";
  if (p >= 60 && p <= 66) return "conga";
  if (p === 71 || p === 72 || p === 75 || p === 76 || p === 77) return "claves";
  return "conga";
}

function toMidiInt(note: string): number {
  const midi = Tone.Frequency(note).toMidi();
  return Number.isFinite(midi) ? Math.round(midi) : 36;
}

/** Cria um sintetizador GM completo de bateria e percussão conectado ao bus de destino. */
export function createDrumSynthVoice(dest: Tone.ToneAudioNode): DrumVoice {
  const bus = new Tone.Gain(0.95).connect(dest);
  const disposables: Tone.ToneAudioNode[] = [bus];
  const trackNode = <T extends Tone.ToneAudioNode>(node: T): T => {
    disposables.push(node);
    return node;
  };

  // Monotonicidade estrita por voz (Tone.Synth monofônico falha se time <= previousStartTime).
  const lastTimes = new Map<object, number>();
  const monoTime = (voice: object, requested?: number): number => {
    const base = requested !== undefined && Number.isFinite(requested) ? requested : Tone.now();
    const prev = lastTimes.get(voice) ?? -Infinity;
    const safe = base > prev ? base : prev + 0.0005;
    lastTimes.set(voice, safe);
    return safe;
  };

  const kick = trackNode(
    new Tone.MembraneSynth({
      pitchDecay: 0.045,
      octaves: 6,
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.28, sustain: 0, release: 0.12 },
      volume: -2,
    }),
  ).connect(bus);

  const snareTone = trackNode(
    new Tone.MembraneSynth({
      pitchDecay: 0.025,
      octaves: 2.5,
      oscillator: { type: "triangle" },
      envelope: { attack: 0.001, decay: 0.11, sustain: 0, release: 0.05 },
      volume: -8,
    }),
  ).connect(bus);

  const snareFilter = trackNode(new Tone.Filter({ type: "bandpass", frequency: 2400, Q: 0.8 })).connect(bus);
  const snareNoise = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.05 },
      volume: -10,
    }),
  ).connect(snareFilter);

  const rimTone = trackNode(
    new Tone.MembraneSynth({
      pitchDecay: 0.01,
      octaves: 1.5,
      oscillator: { type: "triangle" },
      envelope: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.02 },
      volume: -9,
    }),
  ).connect(bus);

  const rimFilter = trackNode(new Tone.Filter({ type: "highpass", frequency: 3200 })).connect(bus);
  const rimNoise = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.015 },
      volume: -16,
    }),
  ).connect(rimFilter);

  const clapFilter = trackNode(new Tone.Filter({ type: "bandpass", frequency: 1200, Q: 1.6 })).connect(bus);
  const clap = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.006, decay: 0.14, sustain: 0, release: 0.05 },
      volume: -8,
    }),
  ).connect(clapFilter);

  const hatFilter = trackNode(new Tone.Filter({ type: "highpass", frequency: 7000 })).connect(bus);
  const closedHat = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 },
      volume: -14,
    }),
  ).connect(hatFilter);

  const openHat = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.28, sustain: 0.04, release: 0.09 },
      volume: -13,
    }),
  ).connect(hatFilter);

  const tomLow = trackNode(
    new Tone.MembraneSynth({
      pitchDecay: 0.04,
      octaves: 3,
      envelope: { attack: 0.001, decay: 0.26, sustain: 0, release: 0.08 },
      volume: -6,
    }),
  ).connect(bus);

  const tomMid = trackNode(
    new Tone.MembraneSynth({
      pitchDecay: 0.035,
      octaves: 2.8,
      envelope: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.08 },
      volume: -7,
    }),
  ).connect(bus);

  const tomHigh = trackNode(
    new Tone.MembraneSynth({
      pitchDecay: 0.03,
      octaves: 2.5,
      envelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.07 },
      volume: -7,
    }),
  ).connect(bus);

  const crashFilter = trackNode(new Tone.Filter({ type: "bandpass", frequency: 5400, Q: 0.6 })).connect(bus);
  const crashNoise = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.002, decay: 0.9, sustain: 0, release: 0.25 },
      volume: -13,
    }),
  ).connect(crashFilter);

  const crashPing = trackNode(
    new Tone.FMSynth({
      harmonicity: 3.17,
      modulationIndex: 14,
      envelope: { attack: 0.001, decay: 0.35, sustain: 0, release: 0.15 },
      modulationEnvelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.1 },
      volume: -22,
    }),
  ).connect(bus);

  const rideFilter = trackNode(new Tone.Filter({ type: "highpass", frequency: 5800 })).connect(bus);
  const rideNoise = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.45, sustain: 0, release: 0.12 },
      volume: -16,
    }),
  ).connect(rideFilter);

  const ridePing = trackNode(
    new Tone.FMSynth({
      harmonicity: 2.41,
      modulationIndex: 10,
      envelope: { attack: 0.001, decay: 0.42, sustain: 0, release: 0.14 },
      modulationEnvelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.08 },
      volume: -18,
    }),
  ).connect(bus);

  const cowbell = trackNode(
    new Tone.FMSynth({
      harmonicity: 1.48,
      modulationIndex: 6,
      oscillator: { type: "square" },
      envelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.05 },
      modulationEnvelope: { attack: 0.001, decay: 0.1, sustain: 0, release: 0.04 },
      volume: -14,
    }),
  ).connect(bus);

  const tambFilter = trackNode(new Tone.Filter({ type: "highpass", frequency: 9000 })).connect(bus);
  const tambourine = trackNode(
    new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.08, sustain: 0, release: 0.03 },
      volume: -15,
    }),
  ).connect(tambFilter);

  const conga = trackNode(
    new Tone.MembraneSynth({
      pitchDecay: 0.025,
      octaves: 1.8,
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.05 },
      volume: -8,
    }),
  ).connect(bus);

  const claves = trackNode(
    new Tone.Synth({
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.015 },
      volume: -11,
    }),
  ).connect(bus);

  const triggerPiece = (midi: number, duration: number, time?: number, velocity = 0.85) => {
    const vel = Math.max(0.05, Math.min(1, Number.isFinite(velocity) ? velocity : 0.85));
    const kind = classifyDrumPitch(midi);
    switch (kind) {
      case "kick":
        kick.triggerAttackRelease("C1", Math.max(0.08, Math.min(0.4, duration)), monoTime(kick, time), vel);
        break;
      case "snare":
        snareTone.triggerAttackRelease("E2", 0.08, monoTime(snareTone, time), vel * 0.85);
        snareNoise.triggerAttackRelease(0.14, monoTime(snareNoise, time), vel);
        break;
      case "rimshot":
        rimTone.triggerAttackRelease("A3", 0.04, monoTime(rimTone, time), vel);
        rimNoise.triggerAttackRelease(0.03, monoTime(rimNoise, time), vel * 0.65);
        break;
      case "clap":
        clap.triggerAttackRelease(0.13, monoTime(clap, time), vel);
        break;
      case "hihat-closed": {
        const chokeTime = monoTime(openHat, time);
        openHat.triggerRelease(chokeTime);
        closedHat.triggerAttackRelease(0.045, monoTime(closedHat, time), vel);
        break;
      }
      case "hihat-open":
        openHat.triggerAttackRelease(Math.max(0.15, Math.min(0.4, duration)), monoTime(openHat, time), vel);
        break;
      case "tom-low":
        tomLow.triggerAttackRelease("G2", 0.24, monoTime(tomLow, time), vel);
        break;
      case "tom-mid":
        tomMid.triggerAttackRelease("B2", 0.2, monoTime(tomMid, time), vel);
        break;
      case "tom-high":
        tomHigh.triggerAttackRelease("D3", 0.18, monoTime(tomHigh, time), vel);
        break;
      case "crash":
        crashNoise.triggerAttackRelease(0.85, monoTime(crashNoise, time), vel);
        crashPing.triggerAttackRelease("C#5", 0.3, monoTime(crashPing, time), vel * 0.7);
        break;
      case "ride":
        rideNoise.triggerAttackRelease(0.4, monoTime(rideNoise, time), vel * 0.75);
        ridePing.triggerAttackRelease("F#5", 0.35, monoTime(ridePing, time), vel * 0.85);
        break;
      case "tambourine":
        tambourine.triggerAttackRelease(0.075, monoTime(tambourine, time), vel);
        break;
      case "cowbell":
        cowbell.triggerAttackRelease("G#4", 0.16, monoTime(cowbell, time), vel);
        break;
      case "conga": {
        const note = midi >= 63 ? "E3" : midi >= 62 ? "C3" : "A2";
        conga.triggerAttackRelease(note, 0.15, monoTime(conga, time), vel);
        break;
      }
      case "claves":
        claves.triggerAttackRelease("D#6", 0.035, monoTime(claves, time), vel);
        break;
    }
  };

  return {
    triggerAttackRelease: (notes, duration, time, velocity = 0.85) => {
      for (const n of notes) triggerPiece(toMidiInt(n), duration, time, velocity);
    },
    triggerAttack: (notes, time, velocity = 0.85) => {
      for (const n of notes) triggerPiece(toMidiInt(n), 0.25, time, velocity);
    },
    triggerRelease: (notes, time) => {
      const hasOpen = notes.some((n) => classifyDrumPitch(toMidiInt(n)) === "hihat-open");
      if (hasOpen) openHat.triggerRelease(monoTime(openHat, time));
    },
    releaseAll: (time) => {
      const t = time ?? Tone.now();
      openHat.triggerRelease(monoTime(openHat, t));
      closedHat.triggerRelease(monoTime(closedHat, t));
      snareNoise.triggerRelease(monoTime(snareNoise, t));
      crashNoise.triggerRelease(monoTime(crashNoise, t));
      rideNoise.triggerRelease(monoTime(rideNoise, t));
    },
    dispose: () => {
      lastTimes.clear();
      for (const node of disposables) node.dispose();
    },
  };
}
