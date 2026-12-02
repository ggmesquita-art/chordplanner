// Motor puro e determinístico de aprimoramento musical por pista (Task 21).
// Guiado pela skill `.agents/skills/music-composition` + refinamento idiomático por instrumento.
// Módulo 100% puro, 100% offline, sem React/Tone e sem modular `velocity` para efeitos de DAW.

import {
  BASS_MAX_PITCH,
  BASS_MIN_DURATION,
  BASS_MIN_PITCH,
  normalizeBassMonophonic,
  type BassNote,
} from "../core/bassline";
import { isRest, type Chord, type QualityId, type VoicingId } from "../core/chords";
import { type ScaleContext } from "../core/diatonic";
import {
  DRUM_EPS,
  DRUM_MIN_DURATION,
  normalizeDrums,
  type DrumNote,
} from "../core/drums";
import { chordAtBeat } from "../core/harmonize";
import {
  MELODY_DEFAULT_HIGH,
  MELODY_DEFAULT_LOW,
  MELODY_EPS,
  MELODY_MAX_MIDI,
  MELODY_MIN_DURATION,
  MELODY_MIN_MIDI,
  normalizeMonophonic,
  type MelodyNote,
} from "../core/melody";
import {
  chordIntervals,
  conflictsWith,
  hasModifier,
  type Modifier,
} from "../core/modifiers";
import { mod12, type PitchClass } from "../core/pitch";
import type { Meter } from "../core/timeline";
import { getInstrument, hasInstrument } from "../audio/instruments";
import { buildOfflineBassline, buildOfflineDrums } from "./skillFallback";

export interface ImproveResult<T> {
  items: T[];
  summary: string;
}

export type InstrumentRefinementProfile =
  | "keys"
  | "plucked"
  | "strings-pad"
  | "wind"
  | "mallet"
  | "bass-electric"
  | "bass-acoustic"
  | "bass-synth"
  | "drums-acoustic"
  | "drums-electronic";

const CLEAN_VELOCITY = 0.85;
const EPS = 1e-6;

const PROFILE_LABEL_PT: Record<InstrumentRefinementProfile, string> = {
  keys: "Teclas (keys)",
  plucked: "Cordas dedilhadas (plucked)",
  "strings-pad": "Cordas/Pad/Synth (strings-pad)",
  wind: "Sopros (wind)",
  mallet: "Percussão melódica (mallet)",
  "bass-electric": "Baixo elétrico (bass-electric)",
  "bass-acoustic": "Contrabaixo acústico (bass-acoustic)",
  "bass-synth": "Baixo synth/808 (bass-synth)",
  "drums-acoustic": "Bateria acústica (drums-acoustic)",
  "drums-electronic": "Bateria eletrônica (drums-electronic)",
};

const clampInt = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, Math.round(v)));

const roundBeat = (v: number): number => Math.round(v * 10000) / 10000;

function fnvHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function deterministicId(prefix: string, seed: number, index: number, existingIds?: ReadonlySet<string>): string {
  let suffix = 0;
  let candidate = `${prefix}_${seed.toString(36)}_${index.toString(36)}`;
  while (existingIds?.has(candidate)) {
    suffix++;
    candidate = `${prefix}_${seed.toString(36)}_${index.toString(36)}_${suffix.toString(36)}`;
  }
  return candidate;
}

// ——— Resolução de Perfil por Instrumento ————————————————————————————————

export function resolveInstrumentProfile(instrumentId: string | undefined): InstrumentRefinementProfile {
  if (!instrumentId || !instrumentId.trim()) return "keys";
  const lower = instrumentId.trim().toLowerCase();
  const def = hasInstrument(instrumentId) ? getInstrument(instrumentId) : undefined;

  // 1. Bateria
  if (def?.isDrum || def?.category === "drums" || lower.includes("drum")) {
    const smplrKind = def?.source.smplr?.kind;
    if (
      smplrKind === "drum-machine" ||
      smplrKind === "drum-abuse" ||
      /(808|909|707|606|727|lm-?1|lm-?2|linn|rz1|mfb|cr-?78|cr-?8000|dmx|dx|drumulator|drumtraks|studio440|sds5|ddd1|rx5|dr110|electronic|synth)/.test(
        lower,
      )
    ) {
      return "drums-electronic";
    }
    return "drums-acoustic";
  }

  // 2. Baixo
  if (def?.isBass || lower.includes("bass") || lower === "contrabass") {
    if (/(contrabass|upright|acoustic-bass|smolken)/.test(lower) || def?.source.smplr?.kind === "smolken") {
      return "bass-acoustic";
    }
    if (def?.category === "synth" || /(synth-bass|reese|acid|808|sub)/.test(lower)) {
      return "bass-synth";
    }
    return "bass-electric";
  }

  // 3. Catálogo conhecido
  if (def) {
    switch (def.category) {
      case "keys":
        return "keys";
      case "plucked":
        return "plucked";
      case "bowed":
        return "strings-pad";
      case "wind":
        return "wind";
      case "mallet":
        return "mallet";
      case "sf2":
        if (/(piano|epiano|organ|clav|keys|harpsichord)/.test(lower)) return "keys";
        if (/(guitar|harp|banjo|ukulele|mandolin|lute|plucked)/.test(lower)) return "plucked";
        if (/(flute|sax|clar|oboe|bassoon|trumpet|tromb|horn|tuba|brass|wind)/.test(lower)) return "wind";
        if (/(marimba|vibra|xylo|glock|kalimba|bell|celesta|mallet)/.test(lower)) return "mallet";
        return "strings-pad";
      case "world":
        if (lower === "erhu") return "strings-pad";
        if (def.polyphony === "mono") return "wind";
        return "plucked";
      case "synth":
        if (/(fmkeys|lofi-keys|drawbar-organ|keys|piano|organ)/.test(lower)) return "keys";
        if (/(pluck|chiptune)/.test(lower)) return "plucked";
        if (/(bell)/.test(lower)) return "mallet";
        return "strings-pad";
    }
  }

  // 4. Heurística para IDs não cadastrados
  if (/(guitar|violao|harp|banjo|plucked|koto|sitar|oud)/.test(lower)) return "plucked";
  if (/(flute|sax|clar|oboe|trumpet|tromb|horn|tuba|brass|wind)/.test(lower)) return "wind";
  if (/(marimba|vibra|xylo|glock|kalimba|mallet|bell)/.test(lower)) return "mallet";
  if (/(string|pad|choir|cello|violin|viola|synth|sf2)/.test(lower)) return "strings-pad";
  return "keys";
}

// ——— 1. Aprimoramento de Acordes (`improveChords`) ————————————————————————

const MOD_7: Modifier = { kind: "ext", value: 7 };
const MOD_MAJ7: Modifier = { kind: "ext", value: "maj7" };
const MOD_9: Modifier = { kind: "ext", value: 9 };
const MOD_ADD9: Modifier = { kind: "add", value: 9 };
const MOD_SUS2: Modifier = { kind: "sus", value: 2 };

function addModifierSafe(mods: Modifier[], mod: Modifier): boolean {
  if (hasModifier(mods, mod)) return false;
  if (mods.some((existing) => conflictsWith(existing, mod))) return false;
  mods.push(mod);
  return true;
}

function isMinorContext(ctx: ScaleContext): boolean {
  const iv = new Set(ctx.scale.intervals);
  return iv.has(3) && !iv.has(4);
}

function chordProfileVoicing(profile: InstrumentRefinementProfile, variant: number): VoicingId {
  switch (profile) {
    case "keys":
      return variant % 2 === 0 ? "drop2" : "open";
    case "plucked":
      return variant % 2 === 0 ? "open" : "closed";
    case "strings-pad":
      return variant % 2 === 0 ? "open" : "quartal";
    case "wind":
    case "mallet":
      return variant % 2 === 0 ? "shell" : "drop2";
    default:
      return "drop2";
  }
}

function enrichChordModifiers(
  chord: Chord,
  ctx: ScaleContext,
  profile: InstrumentRefinementProfile,
  variant: number,
): { modifiers: Modifier[]; addedCount: number } {
  const mods: Modifier[] = chord.modifiers.map((m) => ({ ...m }));
  if (isRest(chord) || chord.quality === "5") {
    return { modifiers: mods, addedCount: 0 };
  }

  let added = 0;
  const rel = mod12(chord.root - ctx.tonic);
  const seventhMajPc = mod12(chord.root + 11);
  const seventhMinPc = mod12(chord.root + 10);
  const ninthPc = mod12(chord.root + 2);
  const hasDiatonicMaj7 = ctx.pcSet.has(seventhMajPc);
  const hasDiatonicMin7 = ctx.pcSet.has(seventhMinPc);
  const hasDiatonic9 = ctx.pcSet.has(ninthPc);

  const tryAdd = (m: Modifier) => {
    if (addModifierSafe(mods, m)) added++;
  };

  if (chord.quality === "maj") {
    if (rel === 7) {
      // Dominante V -> 7 (/ 9)
      tryAdd(MOD_7);
      if (profile === "keys" && hasDiatonic9) {
        tryAdd(MOD_9);
      } else if (profile === "plucked" && variant % 2 === 1 && !hasModifier(mods, MOD_7)) {
        tryAdd(MOD_SUS2);
      }
    } else if (rel === 0 || rel === 5 || rel === 8 || rel === 3) {
      // Tônica maior (I), subdominante (IV), bVI, bIII
      if (profile === "plucked") {
        if (variant % 2 === 0 && hasDiatonic9) tryAdd(MOD_ADD9);
        else if (hasDiatonicMaj7) tryAdd(MOD_MAJ7);
        else if (hasDiatonicMin7) tryAdd(MOD_7);
        else if (variant % 2 === 1) tryAdd(MOD_SUS2);
      } else {
        if (hasDiatonicMaj7) tryAdd(MOD_MAJ7);
        else if (hasDiatonicMin7) tryAdd(MOD_7);
        else if (hasDiatonic9) tryAdd(MOD_ADD9);

        if (profile === "keys" && hasDiatonic9) {
          // Em keys: add9 com maj7 ou ext 9 quando variante >= 1
          if (hasModifier(mods, MOD_MAJ7)) tryAdd(MOD_ADD9);
          else if (hasModifier(mods, MOD_7)) tryAdd(MOD_9);
        } else if (profile === "strings-pad" && rel === 0 && hasDiatonic9) {
          tryAdd(MOD_ADD9);
        }
      }
    } else {
      // Outro acorde maior (ex.: dominante secundária ou bVII)
      if (hasDiatonicMin7 || rel === 10 || rel === 2 || rel === 9 || rel === 4) {
        tryAdd(MOD_7);
      } else if (hasDiatonicMaj7) {
        tryAdd(MOD_MAJ7);
      }
    }
  } else if (chord.quality === "m") {
    // ii, iii, vi, i, iv, v -> m7 (+ 9 para keys no ii/i)
    if (hasDiatonicMin7 || rel === 2 || rel === 4 || rel === 9 || rel === 0 || rel === 5) {
      tryAdd(MOD_7);
    } else if (hasDiatonicMaj7) {
      tryAdd(MOD_MAJ7);
    }
    if (profile === "keys" && (rel === 2 || rel === 0) && hasDiatonic9 && !hasModifier(mods, MOD_MAJ7)) {
      tryAdd(MOD_9);
    } else if (profile === "plucked" && variant % 2 === 1 && (rel === 0 || rel === 9) && hasDiatonic9) {
      tryAdd(MOD_ADD9);
    }
  } else if (chord.quality === "dim") {
    // ii° -> iiø7 (m7b5 = dim + ext 7) quando 7ª menor está na escala
    if (hasDiatonicMin7 || rel === 2 || rel === 11) {
      tryAdd(MOD_7);
    }
  }

  return { modifiers: mods, addedCount: added };
}

function buildFunctionalFourBarChords(
  ctx: ScaleContext,
  profile: InstrumentRefinementProfile,
  variant: number,
  seed: number,
): Chord[] {
  const minor = isMinorContext(ctx);
  const v = ((variant % 3) + 3) % 3;

  const degRoot = (idx: number, fallbackOffset: number): PitchClass =>
    ctx.degrees[idx]?.root ?? mod12(ctx.tonic + fallbackOffset);
  const degQuality = (idx: number, fallback: QualityId): QualityId =>
    ctx.degrees[idx]?.primary ?? fallback;

  type Spec = { root: PitchClass; quality: QualityId; mods: Modifier[] };
  let specs: Spec[];

  if (minor) {
    const rI = degRoot(0, 0);
    const qI = degQuality(0, "m");
    const rII = degRoot(1, 2);
    const qII = degQuality(1, "dim");
    const rIII = degRoot(2, 3);
    const rIV = degRoot(3, 5);
    const qIV = degQuality(3, "m");
    const rV = mod12(ctx.tonic + 7);
    const rVI = degRoot(5, 8);
    const rVII = degRoot(6, 10);

    if (v === 0) {
      specs = [
        { root: rI, quality: qI, mods: [MOD_7] },
        { root: rVI, quality: "maj", mods: [MOD_MAJ7] },
        { root: rII, quality: qII, mods: [MOD_7] },
        { root: rV, quality: "maj", mods: [MOD_7] },
      ];
    } else if (v === 1) {
      specs = [
        { root: rI, quality: qI, mods: [MOD_7] },
        { root: rIV, quality: qIV, mods: [MOD_7] },
        { root: rVII, quality: "maj", mods: [MOD_7] },
        { root: rIII, quality: "maj", mods: [MOD_MAJ7] },
      ];
    } else {
      specs = [
        { root: rI, quality: qI, mods: [MOD_7] },
        { root: rVI, quality: "maj", mods: [MOD_MAJ7] },
        { root: rIV, quality: qIV, mods: [MOD_7] },
        { root: rV, quality: "maj", mods: [MOD_7] },
      ];
    }
  } else {
    const rI = degRoot(0, 0);
    const rII = degRoot(1, 2);
    const qII = degQuality(1, "m");
    const rIII = degRoot(2, 4);
    const qIII = degQuality(2, "m");
    const rIV = degRoot(3, 5);
    const rV = degRoot(4, 7);
    const rVI = degRoot(5, 9);
    const qVI = degQuality(5, "m");

    if (v === 0) {
      specs = [
        { root: rI, quality: "maj", mods: [MOD_MAJ7] },
        { root: rVI, quality: qVI, mods: [MOD_7] },
        { root: rII, quality: qII, mods: [MOD_7] },
        { root: rV, quality: "maj", mods: [MOD_7] },
      ];
    } else if (v === 1) {
      specs = [
        { root: rI, quality: "maj", mods: [MOD_MAJ7] },
        { root: rIV, quality: "maj", mods: [MOD_MAJ7] },
        { root: rII, quality: qII, mods: [MOD_7] },
        { root: rV, quality: "maj", mods: [MOD_7] },
      ];
    } else {
      specs = [
        { root: rIII, quality: qIII, mods: [MOD_7] },
        { root: rVI, quality: qVI, mods: [MOD_7] },
        { root: rII, quality: qII, mods: [MOD_7] },
        { root: rV, quality: "maj", mods: [MOD_7] },
      ];
    }
  }

  const voicing = chordProfileVoicing(profile, variant);
  return specs.map((sp, idx) => {
    const base: Chord = {
      id: deterministicId("imp_c", seed, idx),
      root: sp.root,
      quality: sp.quality,
      modifiers: sp.mods,
      voicing,
      duration: 4,
    };
    const enriched = enrichChordModifiers(base, ctx, profile, variant);
    return { ...base, modifiers: enriched.modifiers };
  });
}

function choosePreparationChord(
  current: Chord,
  next: Chord,
  ctx: ScaleContext,
  profile: InstrumentRefinementProfile,
  variant: number,
  seed: number,
  index: number,
  existingIds: ReadonlySet<string>,
): Chord {
  const voicing = chordProfileVoicing(profile, variant);
  const duration = current.duration - current.duration / 2;

  const secDomRoot = mod12(next.root + 7);
  const tritoneSubRoot = mod12(next.root + 1);
  const relIiRoot = mod12(next.root + 2);
  const relIiDeg = ctx.degrees.find((d) => d.root === relIiRoot);

  const strategy = (variant + index) % 3;

  // Estratégia 0 ou fallback: Dominante secundária V7/next (quando next não é diminuto e não repete root)
  if (
    strategy === 0 &&
    next.quality !== "dim" &&
    (secDomRoot !== current.root || current.quality !== "maj")
  ) {
    const base: Chord = {
      id: deterministicId("imp_c", seed, index, existingIds),
      root: secDomRoot,
      quality: "maj",
      modifiers: [MOD_7],
      voicing,
      duration,
    };
    const { modifiers } = enrichChordModifiers(base, ctx, profile, variant);
    return { ...base, modifiers };
  }

  // Estratégia 1: ii relativo ou passagem diatônica que prepara o próximo acorde
  if (strategy === 1 && relIiDeg && relIiDeg.primary && (relIiDeg.root !== current.root || relIiDeg.primary !== current.quality)) {
    const mods: Modifier[] = [];
    if (relIiDeg.primary === "m" || relIiDeg.primary === "dim") {
      addModifierSafe(mods, MOD_7);
    }
    const base: Chord = {
      id: deterministicId("imp_c", seed, index, existingIds),
      root: relIiDeg.root,
      quality: relIiDeg.primary,
      modifiers: mods,
      voicing,
      duration,
    };
    const enriched = enrichChordModifiers(base, ctx, profile, variant);
    return { ...base, modifiers: enriched.modifiers };
  }

  // Estratégia 2: SubV7 (substituto de trítono) se distinto do acorde atual, ou dominante secundária
  if (
    strategy === 2 &&
    next.quality !== "dim" &&
    tritoneSubRoot !== current.root &&
    (next.root === ctx.tonic || mod12(next.root - ctx.tonic) === 7 || mod12(next.root - ctx.tonic) === 5)
  ) {
    return {
      id: deterministicId("imp_c", seed, index, existingIds),
      root: tritoneSubRoot,
      quality: "maj",
      modifiers: [MOD_7],
      voicing,
      duration,
    };
  }

  // Fallback funcional: V7 do próximo acorde se diferente do atual, senão outro grau diatônico
  if (secDomRoot !== current.root && next.quality !== "dim") {
    return {
      id: deterministicId("imp_c", seed, index, existingIds),
      root: secDomRoot,
      quality: "maj",
      modifiers: [MOD_7],
      voicing,
      duration,
    };
  }

  const diatonicAlt =
    ctx.degrees.find(
      (d) =>
        d.primary &&
        d.primary !== "dim" &&
        d.root !== current.root &&
        d.root !== next.root,
    ) ?? ctx.degrees[4];

  const altRoot = diatonicAlt?.root ?? mod12(ctx.tonic + 7);
  const altQuality = diatonicAlt?.primary ?? "maj";
  const base: Chord = {
    id: deterministicId("imp_c", seed, index, existingIds),
    root: altRoot,
    quality: altQuality,
    modifiers: altQuality === "maj" || altQuality === "m" ? [MOD_7] : [],
    voicing,
    duration,
  };
  const enriched = enrichChordModifiers(base, ctx, profile, variant);
  return { ...base, modifiers: enriched.modifiers };
}

export function improveChords(
  chords: readonly Chord[],
  ctx: ScaleContext,
  instrumentId?: string,
  variant = 0,
): ImproveResult<Chord> {
  const profile = resolveInstrumentProfile(instrumentId);
  const v = Math.max(0, Math.floor(Number.isFinite(variant) ? variant : 0));
  const seed = fnvHash(`chords|${ctx.tonic}|${ctx.scale.id}|${profile}|${v}|${chords.map((c) => `${c.root}:${c.quality}:${c.duration}`).join(",")}`);

  if (chords.length === 0 || chords.every(isRest)) {
    const generated = buildFunctionalFourBarChords(ctx, profile, v, seed);
    return {
      items: generated,
      summary: `Progressão funcional de 4 compassos criada com extensões e voicing para ${PROFILE_LABEL_PT[profile]}.`,
    };
  }

  const existingIds = new Set(chords.map((c) => c.id));
  const targetVoicing = chordProfileVoicing(profile, v);
  const result: Chord[] = [];
  let extensionsAdded = 0;
  let passingChordsAdded = 0;
  const maxSplits = profile === "strings-pad" ? 1 : Number.POSITIVE_INFINITY;
  const minSplitDur = profile === "strings-pad" ? 6 : 4;

  for (let i = 0; i < chords.length; i++) {
    const chord = chords[i];
    if (isRest(chord)) {
      result.push({ ...chord, modifiers: [...chord.modifiers] });
      continue;
    }

    const enriched = enrichChordModifiers(chord, ctx, profile, v);
    extensionsAdded += enriched.addedCount;

    const next = i + 1 < chords.length ? chords[i + 1] : undefined;
    const canSplit =
      next !== undefined &&
      !isRest(next) &&
      chord.duration >= minSplitDur - EPS &&
      chord.duration / 2 >= 0.25 - EPS &&
      passingChordsAdded < maxSplits;

    if (canSplit && next) {
      const firstHalf = chord.duration / 2;
      const mainChord: Chord = {
        ...chord,
        modifiers: enriched.modifiers,
        voicing: targetVoicing,
        duration: firstHalf,
      };
      const prepChord = choosePreparationChord(
        chord,
        next,
        ctx,
        profile,
        v,
        seed,
        i,
        existingIds,
      );
      existingIds.add(prepChord.id);
      result.push(mainChord, prepChord);
      passingChordsAdded++;
    } else {
      result.push({
        ...chord,
        modifiers: enriched.modifiers,
        voicing: targetVoicing,
      });
    }
  }

  const parts: string[] = [];
  if (extensionsAdded > 0) parts.push(`${extensionsAdded} extensão(ões) harmônica(s)`);
  if (passingChordsAdded > 0) parts.push(`${passingChordsAdded} acorde(s) de preparação`);
  if (!parts.length) parts.push(`voicing ${targetVoicing} aplicado`);

  return {
    items: result,
    summary: `Harmonia aprimorada (${parts.join(" + ")}) com refinamento para ${PROFILE_LABEL_PT[profile]}.`,
  };
}

// ——— 2. Aprimoramento de Melodia (`improveMelody`) ————————————————————————

function resolveMelodyRange(instrumentId?: string): [number, number] {
  if (!instrumentId) {
    return [MELODY_DEFAULT_LOW, MELODY_DEFAULT_HIGH];
  }
  const [rawLow, rawHigh] = getInstrument(instrumentId).range;
  const lo = Math.max(MELODY_MIN_MIDI, Math.min(MELODY_MAX_MIDI, rawLow));
  const hi = Math.max(MELODY_MIN_MIDI, Math.min(MELODY_MAX_MIDI, rawHigh));
  return lo <= hi ? [lo, hi] : [MELODY_MIN_MIDI, MELODY_MAX_MIDI];
}

function fitPitchIntoRange(pitch: number, lo: number, hi: number): number {
  let p = Math.round(pitch);
  while (p < lo && p + 12 <= hi) p += 12;
  while (p > hi && p - 12 >= lo) p -= 12;
  return clampInt(p, lo, hi);
}

function buildScalePoolInRange(ctx: ScaleContext, lo: number, hi: number): number[] {
  const pool: number[] = [];
  for (let m = lo; m <= hi; m++) {
    if (ctx.pcSet.has(mod12(m))) pool.push(m);
  }
  if (pool.length > 0) return pool;
  for (let m = lo; m <= hi; m++) pool.push(m);
  return pool;
}

function chordTonesInRange(
  chord: Chord | null,
  lo: number,
  hi: number,
): { all: number[]; guide: number[] } {
  if (!chord || isRest(chord)) return { all: [], guide: [] };
  const ivs = chordIntervals(chord);
  const allPcs = new Set<PitchClass>(ivs.map((iv) => mod12(chord.root + iv)));
  const guidePcs = new Set<PitchClass>(
    ivs
      .map(mod12)
      .filter((iv) => iv === 3 || iv === 4 || iv === 10 || iv === 11)
      .map((iv) => mod12(chord.root + iv)),
  );
  const all: number[] = [];
  const guide: number[] = [];
  for (let m = lo; m <= hi; m++) {
    const pc = mod12(m);
    if (allPcs.has(pc)) all.push(m);
    if (guidePcs.has(pc)) guide.push(m);
  }
  return { all, guide };
}

function nearestFromPool(target: number, pool: readonly number[], avoid?: number): number {
  let best = pool[0] ?? target;
  let bestDist = Infinity;
  for (const p of pool) {
    if (avoid !== undefined && p === avoid && pool.length > 1) continue;
    const d = Math.abs(p - target);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

function diatonicStepBetween(
  fromPitch: number,
  toPitch: number,
  scalePool: readonly number[],
): number {
  const dir = toPitch >= fromPitch ? 1 : -1;
  const idx = scalePool.indexOf(fromPitch);
  if (idx >= 0) {
    const nextIdx = idx + dir;
    if (nextIdx >= 0 && nextIdx < scalePool.length) {
      return scalePool[nextIdx];
    }
  }
  const between = scalePool.filter((p) =>
    dir > 0 ? p > fromPitch && p < toPitch : p < fromPitch && p > toPitch,
  );
  if (between.length > 0) {
    return dir > 0 ? between[0] : between[between.length - 1];
  }
  return nearestFromPool(fromPitch + dir * 2, scalePool, fromPitch);
}

function diatonicNeighbor(
  pitch: number,
  preferUp: boolean,
  scalePool: readonly number[],
): number {
  const idx = scalePool.indexOf(pitch);
  if (idx >= 0) {
    if (preferUp && idx + 1 < scalePool.length) return scalePool[idx + 1];
    if (!preferUp && idx - 1 >= 0) return scalePool[idx - 1];
    if (idx + 1 < scalePool.length) return scalePool[idx + 1];
    if (idx - 1 >= 0) return scalePool[idx - 1];
  }
  return nearestFromPool(pitch + (preferUp ? 2 : -2), scalePool, pitch);
}

function generateArchMelody(
  chords: readonly Chord[],
  meter: Meter,
  ctx: ScaleContext,
  profile: InstrumentRefinementProfile,
  lo: number,
  hi: number,
  variant: number,
  seed: number,
): MelodyNote[] {
  const beatsPerBar = Math.max(1, meter[0]);
  const totalChordBeats = chords.reduce((s, c) => s + c.duration, 0);
  const totalBeats = totalChordBeats > 0 ? totalChordBeats : beatsPerBar * 4;
  const scalePool = buildScalePoolInRange(ctx, lo, hi);
  const centerPitch = Math.round((lo + hi) / 2);
  const archAmplitude = Math.max(3, Math.min(9, Math.floor((hi - lo) / 3)));

  // Padrões rítmicos idiomáticos por perfil
  const stepPattern: number[] =
    profile === "wind"
      ? [1.5, 1.0, 1.0] // deixa 0.5 de respiro no fim do compasso de 4 tempos
      : profile === "plucked" || profile === "mallet"
        ? [0.75, 0.75, 0.5, 1.0, 1.0]
        : [1.0, 1.0, 1.0, 1.0];

  const notes: MelodyNote[] = [];
  let cursor = 0;
  let patIdx = variant % stepPattern.length;
  let prevPitch = nearestFromPool(centerPitch, scalePool);
  let noteIdx = 0;

  while (cursor < totalBeats - EPS) {
    const rawStep = stepPattern[patIdx % stepPattern.length];
    const barEnd = (Math.floor(cursor / beatsPerBar + EPS) + 1) * beatsPerBar;
    const dur = roundBeat(Math.min(rawStep, barEnd - cursor, totalBeats - cursor));
    if (dur >= MELODY_MIN_DURATION - MELODY_EPS) {
      // Para sopros, mantém respiro no último meio tempo de frases de 2 compassos
      const inPhraseBreak =
        profile === "wind" &&
        Math.abs((cursor + dur) % (beatsPerBar * 2)) < EPS &&
        dur >= 1.0;
      const playDur = inPhraseBreak ? roundBeat(dur - 0.5) : dur;

      const progress = Math.min(1, cursor / Math.max(1, totalBeats));
      const archShift = (variant % 2 === 0 ? 1 : -1) * 2;
      const target =
        centerPitch +
        archShift +
        Math.round(archAmplitude * Math.sin(Math.PI * progress));

      const span = chordAtBeat(chords, cursor);
      const chordInfo = chordTonesInRange(span?.chord ?? null, lo, hi);
      const isStrong = Math.abs((cursor % beatsPerBar) - 0) < EPS || Math.abs((cursor % beatsPerBar) - 2) < EPS;

      let chosen: number;
      if (profile === "keys" || profile === "strings-pad") {
        const pool = isStrong && chordInfo.guide.length > 0
          ? chordInfo.guide
          : chordInfo.all.length > 0
            ? chordInfo.all
            : scalePool;
        chosen = nearestFromPool(target, pool, prevPitch);
      } else if (isStrong && chordInfo.all.length > 0) {
        chosen = nearestFromPool(target, chordInfo.all);
      } else {
        const stepped = diatonicStepBetween(prevPitch, target, scalePool);
        chosen = scalePool.includes(stepped) ? stepped : nearestFromPool(target, scalePool);
      }

      notes.push({
        id: deterministicId("imp_m", seed, noteIdx++),
        pitch: clampInt(chosen, lo, hi),
        start: roundBeat(cursor),
        duration: playDur,
        velocity: CLEAN_VELOCITY,
      });
      prevPitch = chosen;
    }
    cursor += dur;
    patIdx++;
  }

  return normalizeMonophonic(notes);
}

export function improveMelody(
  melody: readonly MelodyNote[],
  chords: readonly Chord[],
  meter: Meter,
  ctx: ScaleContext,
  instrumentId?: string,
  variant = 0,
): ImproveResult<MelodyNote> {
  const profile = resolveInstrumentProfile(instrumentId);
  const [lo, hi] = resolveMelodyRange(instrumentId);
  const v = Math.max(0, Math.floor(Number.isFinite(variant) ? variant : 0));
  const seed = fnvHash(
    `melody|${ctx.tonic}|${ctx.scale.id}|${profile}|${lo}-${hi}|${v}|${melody.map((n) => `${n.pitch}:${n.start}:${n.duration}`).join(",")}`,
  );

  if (melody.length === 0) {
    const generated = generateArchMelody(chords, meter, ctx, profile, lo, hi, v, seed);
    return {
      items: generated,
      summary: `Melodia em arco gerada na tessitura [${lo}..${hi}] com refinamento para ${PROFILE_LABEL_PT[profile]}.`,
    };
  }

  const scalePool = buildScalePoolInRange(ctx, lo, hi);
  const existingIds = new Set(melody.map((n) => n.id));
  // Preserva notas originais (ajustando oitava apenas se fora da tessitura do instrumento) e preserva velocity intacta.
  const baseNotes: MelodyNote[] = normalizeMonophonic(
    melody.map((n) => ({
      ...n,
      pitch: fitPitchIntoRange(n.pitch, lo, hi),
    })),
  );

  const out: MelodyNote[] = [];
  let addedNotes = 0;

  for (let i = 0; i < baseNotes.length; i++) {
    const curr = baseNotes[i];
    const next = i + 1 < baseNotes.length ? baseNotes[i + 1] : undefined;
    const endCurr = curr.start + curr.duration;

    // 1. Nota longa (>= 1.5 beats): inserir passagem diatônica, bordadura ou arpejo curto
    if (curr.duration >= 1.5 - MELODY_EPS) {
      const skipForBreath = profile === "wind" && (i + v) % 3 === 2;
      if (!skipForBreath) {
        const chordHere = chordAtBeat(chords, curr.start)?.chord ?? null;
        const chordInfo = chordTonesInRange(chordHere, lo, hi);

        if (profile === "plucked" || profile === "mallet") {
          // Subdivisão arpejada com síncope leve
          const firstDur = roundBeat(Math.max(0.5, curr.duration >= 2 ? curr.duration - 1.0 : 0.75));
          const rem = roundBeat(curr.duration - firstDur);
          if (rem >= MELODY_MIN_DURATION - MELODY_EPS) {
            out.push({ ...curr, duration: firstDur });
            if (rem >= 1.0 - MELODY_EPS) {
              const arp1 =
                chordInfo.all.length > 0
                  ? nearestFromPool(curr.pitch + ((v + i) % 2 === 0 ? 4 : 3), chordInfo.all, curr.pitch)
                  : diatonicNeighbor(curr.pitch, (v + i) % 2 === 0, scalePool);
              const arp2 = next
                ? diatonicStepBetween(arp1, next.pitch, scalePool)
                : diatonicNeighbor(arp1, false, scalePool);
              const d1 = roundBeat(rem * 0.5);
              const d2 = roundBeat(rem - d1);
              out.push({
                id: deterministicId("imp_m", seed, addedNotes++, existingIds),
                pitch: clampInt(arp1, lo, hi),
                start: roundBeat(curr.start + firstDur),
                duration: d1,
                velocity: CLEAN_VELOCITY,
              });
              if (d2 >= MELODY_MIN_DURATION - MELODY_EPS) {
                out.push({
                  id: deterministicId("imp_m", seed, addedNotes++, existingIds),
                  pitch: clampInt(arp2, lo, hi),
                  start: roundBeat(curr.start + firstDur + d1),
                  duration: d2,
                  velocity: CLEAN_VELOCITY,
                });
              }
            } else {
              const arp =
                chordInfo.all.length > 0
                  ? nearestFromPool(curr.pitch + 4, chordInfo.all, curr.pitch)
                  : diatonicNeighbor(curr.pitch, true, scalePool);
              out.push({
                id: deterministicId("imp_m", seed, addedNotes++, existingIds),
                pitch: clampInt(arp, lo, hi),
                start: roundBeat(curr.start + firstDur),
                duration: rem,
                velocity: CLEAN_VELOCITY,
              });
            }
            continue;
          }
        } else {
          // keys / strings-pad / wind: nota-guia, grau conjunto de passagem ou bordadura
          const mainDur = roundBeat(Math.max(0.5, curr.duration - (profile === "wind" ? 0.75 : 0.5)));
          const ornDur = roundBeat(curr.duration - mainDur);
          const ornStart = roundBeat(curr.start + mainDur);
          const actualOrnDur = profile === "wind" && ornDur >= 0.75 ? 0.5 : ornDur;

          if (actualOrnDur >= MELODY_MIN_DURATION - MELODY_EPS) {
            out.push({ ...curr, duration: mainDur });
            let ornPitch: number;
            if ((profile === "keys" || profile === "strings-pad") && chordInfo.guide.length > 0 && (i + v) % 2 === 1) {
              ornPitch = nearestFromPool(curr.pitch, chordInfo.guide, curr.pitch);
            } else if (next && Math.abs(next.pitch - curr.pitch) >= 2) {
              ornPitch = diatonicStepBetween(curr.pitch, next.pitch, scalePool);
            } else {
              ornPitch = diatonicNeighbor(curr.pitch, (v + i) % 2 === 0, scalePool);
            }
            out.push({
              id: deterministicId("imp_m", seed, addedNotes++, existingIds),
              pitch: clampInt(ornPitch, lo, hi),
              start: ornStart,
              duration: actualOrnDur,
              velocity: CLEAN_VELOCITY,
            });
            continue;
          }
        }
      }
    }

    out.push(curr);

    // 2. Gap entre notas (>= 1 beat): preencher com nota de ligação / bordadura (wind preserva respiros)
    if (next) {
      const gap = next.start - endCurr;
      if (gap >= 1.0 - MELODY_EPS) {
        const allowFill = profile === "wind" ? gap >= 2.0 && (i + v) % 2 === 0 : true;
        if (allowFill) {
          const fillStart =
            profile === "wind"
              ? roundBeat(endCurr + 0.5)
              : profile === "plucked" || profile === "mallet"
                ? roundBeat(endCurr + 0.5)
                : roundBeat(next.start - 0.5);
          const fillDur =
            profile === "wind"
              ? roundBeat(Math.min(0.5, next.start - fillStart - 0.5))
              : roundBeat(Math.min(0.5, next.start - fillStart));

          if (fillDur >= MELODY_MIN_DURATION - MELODY_EPS && fillStart >= endCurr - MELODY_EPS) {
            const chordAtGap = chordAtBeat(chords, fillStart)?.chord ?? null;
            const chordInfo = chordTonesInRange(chordAtGap, lo, hi);
            let fillPitch: number;
            if ((profile === "keys" || profile === "strings-pad") && chordInfo.guide.length > 0) {
              fillPitch = nearestFromPool(next.pitch, chordInfo.guide);
            } else if (Math.abs(next.pitch - curr.pitch) >= 2) {
              fillPitch = diatonicStepBetween(curr.pitch, next.pitch, scalePool);
            } else {
              fillPitch = diatonicNeighbor(curr.pitch, (v + i) % 2 === 0, scalePool);
            }
            out.push({
              id: deterministicId("imp_m", seed, addedNotes++, existingIds),
              pitch: clampInt(fillPitch, lo, hi),
              start: fillStart,
              duration: fillDur,
              velocity: CLEAN_VELOCITY,
            });
          }
        }
      }
    }
  }

  // Fallback caso a melodia só tenha notas curtas (< 1.5) sem gaps (>= 1.0): subdivide uma nota de >= 1 beat
  if (addedNotes === 0 && out.length > 0) {
    const candidateIdx = (v % out.length);
    const targetIdx = out.findIndex((n, idx) => idx >= candidateIdx && n.duration >= 1.0 - MELODY_EPS);
    const pickIdx = targetIdx >= 0 ? targetIdx : out.findIndex((n) => n.duration >= 1.0 - MELODY_EPS);
    if (pickIdx >= 0) {
      const target = out[pickIdx];
      const next = out[pickIdx + 1];
      const d1 = profile === "plucked" || profile === "mallet" ? 0.5 : roundBeat(target.duration * 0.5);
      const d2 = roundBeat(target.duration - d1);
      if (d1 >= MELODY_MIN_DURATION - MELODY_EPS && d2 >= MELODY_MIN_DURATION - MELODY_EPS) {
        const chordHere = chordAtBeat(chords, target.start)?.chord ?? null;
        const chordInfo = chordTonesInRange(chordHere, lo, hi);
        const ornPitch =
          (profile === "plucked" || profile === "mallet") && chordInfo.all.length > 0
            ? nearestFromPool(target.pitch + 4, chordInfo.all, target.pitch)
            : next && Math.abs(next.pitch - target.pitch) >= 2
              ? diatonicStepBetween(target.pitch, next.pitch, scalePool)
              : diatonicNeighbor(target.pitch, v % 2 === 0, scalePool);
        out.splice(
          pickIdx,
          1,
          { ...target, duration: d1 },
          {
            id: deterministicId("imp_m", seed, addedNotes++, existingIds),
            pitch: clampInt(ornPitch, lo, hi),
            start: roundBeat(target.start + d1),
            duration: d2,
            velocity: CLEAN_VELOCITY,
          },
        );
      }
    }
  }

  const normalized = normalizeMonophonic(out).map((n) => ({
    ...n,
    pitch: fitPitchIntoRange(n.pitch, lo, hi),
  }));

  return {
    items: normalized,
    summary: `Melodia enriquecida (+${addedNotes} nota(s) de condução/ornamento) na tessitura [${lo}..${hi}] para ${PROFILE_LABEL_PT[profile]}.`,
  };
}

// ——— 3. Aprimoramento de Bassline (`improveBassline`) —————————————————————

function pickBassPitchForPc(pc: PitchClass, target: number, lo = BASS_MIN_PITCH, hi = BASS_MAX_PITCH): number {
  const cleanPc = mod12(pc);
  let best = clampInt(36 + cleanPc, lo, hi);
  let bestDist = Infinity;
  for (let m = lo; m <= hi; m++) {
    if (mod12(m) === cleanPc) {
      const dist = Math.abs(m - target);
      if (dist < bestDist) {
        bestDist = dist;
        best = m;
      }
    }
  }
  return clampInt(best, lo, hi);
}

function chooseBassApproach(
  currentPitch: number,
  nextBassPc: PitchClass | null,
  ctx: ScaleContext,
  variant: number,
): number {
  if (nextBassPc === null) {
    const fifthUp = currentPitch + 7;
    const fifthDown = currentPitch - 5;
    if (variant % 2 === 0 && fifthUp <= BASS_MAX_PITCH) return fifthUp;
    if (fifthDown >= BASS_MIN_PITCH) return fifthDown;
    return clampInt(fifthUp, BASS_MIN_PITCH, BASS_MAX_PITCH);
  }
  const nextMidi = pickBassPitchForPc(nextBassPc, currentPitch, 28, 55);
  const candidates =
    variant % 2 === 0
      ? [nextMidi - 1, nextMidi - 2, nextMidi + 1, nextMidi + 2]
      : [nextMidi + 1, nextMidi + 2, nextMidi - 1, nextMidi - 2];

  // Prefere aproximação diatônica quando disponível, senão cromática ±1
  for (const c of candidates) {
    if (c >= BASS_MIN_PITCH && c <= BASS_MAX_PITCH && c !== nextMidi && ctx.pcSet.has(mod12(c))) {
      return c;
    }
  }
  const chromatic = variant % 2 === 0 ? nextMidi - 1 : nextMidi + 1;
  return clampInt(chromatic, BASS_MIN_PITCH, BASS_MAX_PITCH);
}

function nextChordChangeAfter(
  chords: readonly Chord[],
  beat: number,
): { end: number; nextBassPc: PitchClass | null } {
  let cursor = 0;
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i];
    const end = cursor + c.duration;
    if (beat >= cursor - EPS && beat < end - EPS) {
      for (let j = i + 1; j < chords.length; j++) {
        if (!isRest(chords[j])) {
          return { end, nextBassPc: mod12(chords[j].bass ?? chords[j].root) };
        }
      }
      return { end, nextBassPc: null };
    }
    cursor = end;
  }
  return { end: Infinity, nextBassPc: null };
}

export function improveBassline(
  bassline: readonly BassNote[],
  chords: readonly Chord[],
  meter: Meter,
  ctx: ScaleContext,
  instrumentId?: string,
  variant = 0,
): ImproveResult<BassNote> {
  const profile = resolveInstrumentProfile(instrumentId);
  const v = Math.max(0, Math.floor(Number.isFinite(variant) ? variant : 0));
  const seed = fnvHash(
    `bass|${ctx.tonic}|${ctx.scale.id}|${profile}|${v}|${bassline.map((n) => `${n.pitch}:${n.start}:${n.duration}`).join(",")}`,
  );

  if (bassline.length === 0) {
    if (chords.length > 0 && !chords.every(isRest)) {
      const genreForProfile =
        profile === "bass-acoustic" ? "jazz" : profile === "bass-synth" ? "electronic" : "funk";
      const built = buildOfflineBassline(chords, meter, ctx, genreForProfile, 6, seed).map((n, idx) => ({
        ...n,
        id: deterministicId("imp_b", seed, idx),
        velocity: CLEAN_VELOCITY,
      }));
      return {
        items: normalizeBassMonophonic(built),
        summary: `Bassline construída sobre os acordes com refinamento para ${PROFILE_LABEL_PT[profile]}.`,
      };
    }

    // Sem acordes e sem bassline: cria linha de 4 compassos na tônica
    const bpb = Math.max(1, meter[0]);
    const root = pickBassPitchForPc(ctx.tonic, 36, 28, 48);
    const fifth = clampInt(root + 7, BASS_MIN_PITCH, BASS_MAX_PITCH);
    const oct = clampInt(root + 12, BASS_MIN_PITCH, BASS_MAX_PITCH);
    const generated: BassNote[] = [];
    let idx = 0;
    for (let bar = 0; bar < 4; bar++) {
      const s = bar * bpb;
      if (profile === "bass-acoustic") {
        const third = pickBassPitchForPc(ctx.pcs[2] ?? mod12(ctx.tonic + 4), root + 3, 28, 52);
        const app = chooseBassApproach(root, ctx.tonic, ctx, v + bar);
        const walk = [root, third, fifth, app];
        for (let b = 0; b < bpb; b++) {
          generated.push({
            id: deterministicId("imp_b", seed, idx++),
            pitch: walk[b % walk.length],
            start: s + b,
            duration: 1,
            velocity: CLEAN_VELOCITY,
          });
        }
      } else if (profile === "bass-electric") {
        generated.push(
          { id: deterministicId("imp_b", seed, idx++), pitch: root, start: s, duration: 1.5, velocity: CLEAN_VELOCITY },
          { id: deterministicId("imp_b", seed, idx++), pitch: oct, start: s + 1.5, duration: 0.5, velocity: CLEAN_VELOCITY },
          { id: deterministicId("imp_b", seed, idx++), pitch: fifth, start: s + 2, duration: Math.max(0.5, bpb - 2), velocity: CLEAN_VELOCITY },
        );
      } else {
        const lowRoot = pickBassPitchForPc(ctx.tonic, 31, BASS_MIN_PITCH, 42);
        const lowOct = clampInt(lowRoot + 12, BASS_MIN_PITCH, BASS_MAX_PITCH);
        generated.push(
          { id: deterministicId("imp_b", seed, idx++), pitch: lowRoot, start: s, duration: Math.max(0.5, bpb - 0.5), velocity: CLEAN_VELOCITY },
          { id: deterministicId("imp_b", seed, idx++), pitch: lowOct, start: s + Math.max(0.5, bpb - 0.5), duration: 0.5, velocity: CLEAN_VELOCITY },
        );
      }
    }
    return {
      items: normalizeBassMonophonic(generated),
      summary: `Bassline base gerada na tônica com refinamento para ${PROFILE_LABEL_PT[profile]}.`,
    };
  }

  const existingIds = new Set(bassline.map((n) => n.id));
  const sorted = normalizeBassMonophonic(bassline);
  const out: BassNote[] = [];
  let addedNotes = 0;

  for (let i = 0; i < sorted.length; i++) {
    const note = sorted[i];
    const nextNote = i + 1 < sorted.length ? sorted[i + 1] : undefined;
    const { nextBassPc } = nextChordChangeAfter(chords, note.start);
    const targetNextPc = nextBassPc ?? (nextNote ? mod12(nextNote.pitch) : null);

    if (note.duration < 2 - EPS) {
      out.push(note);
      continue;
    }

    const activeChord = chordAtBeat(chords, note.start)?.chord ?? null;
    const fifthPitch =
      note.pitch + 7 <= BASS_MAX_PITCH
        ? note.pitch + 7
        : Math.max(BASS_MIN_PITCH, note.pitch - 5);
    const thirdPc = activeChord
      ? mod12(activeChord.root + (activeChord.quality === "m" || activeChord.quality === "dim" ? 3 : 4))
      : ctx.pcs[2] ?? mod12(ctx.tonic + 4);
    const thirdPitch = pickBassPitchForPc(thirdPc, note.pitch + 3, BASS_MIN_PITCH, BASS_MAX_PITCH);
    const approachPitch = chooseBassApproach(note.pitch, targetNextPc, ctx, v + i);

    if (profile === "bass-acoustic") {
      // Walking bass em semínimas (passos de 1 tempo)
      const steps = Math.max(2, Math.floor(note.duration + EPS));
      const walkChoices = [thirdPitch, fifthPitch, approachPitch];
      out.push({ ...note, duration: 1 });
      for (let s = 1; s < steps; s++) {
        const dur = s === steps - 1 ? roundBeat(note.duration - s) : 1;
        if (dur < BASS_MIN_DURATION - EPS) continue;
        const p = s === steps - 1 ? approachPitch : walkChoices[(s - 1 + v) % walkChoices.length];
        out.push({
          id: deterministicId("imp_b", seed, addedNotes++, existingIds),
          pitch: clampInt(p, BASS_MIN_PITCH, BASS_MAX_PITCH),
          start: roundBeat(note.start + s),
          duration: dur,
          velocity: CLEAN_VELOCITY,
        });
      }
    } else if (profile === "bass-electric") {
      // Baixo elétrico: salto de oitava (+12) e síncope na colcheia antes do tempo 3 / 1
      const octPitch =
        note.pitch + 12 <= BASS_MAX_PITCH ? note.pitch + 12 : fifthPitch;
      if (note.duration >= 3 - EPS) {
        const syncPos = 1.5;
        const tailLen = 0.5;
        const midStart = syncPos + 0.5;
        const midDur = roundBeat(note.duration - tailLen - midStart);
        out.push({ ...note, duration: syncPos });
        out.push({
          id: deterministicId("imp_b", seed, addedNotes++, existingIds),
          pitch: clampInt(octPitch, BASS_MIN_PITCH, BASS_MAX_PITCH),
          start: roundBeat(note.start + syncPos),
          duration: 0.5,
          velocity: CLEAN_VELOCITY,
        });
        if (midDur >= BASS_MIN_DURATION - EPS) {
          out.push({
            id: deterministicId("imp_b", seed, addedNotes++, existingIds),
            pitch: clampInt(fifthPitch, BASS_MIN_PITCH, BASS_MAX_PITCH),
            start: roundBeat(note.start + midStart),
            duration: midDur,
            velocity: CLEAN_VELOCITY,
          });
        }
        out.push({
          id: deterministicId("imp_b", seed, addedNotes++, existingIds),
          pitch: clampInt(approachPitch, BASS_MIN_PITCH, BASS_MAX_PITCH),
          start: roundBeat(note.start + note.duration - tailLen),
          duration: tailLen,
          velocity: CLEAN_VELOCITY,
        });
      } else {
        // 2..2.99 beats: colcheia antes do fim em oitava ou aproximação
        const leadDur = roundBeat(note.duration - 0.5);
        const tailPitch = (v + i) % 2 === 0 ? octPitch : approachPitch;
        out.push({ ...note, duration: leadDur });
        out.push({
          id: deterministicId("imp_b", seed, addedNotes++, existingIds),
          pitch: clampInt(tailPitch, BASS_MIN_PITCH, BASS_MAX_PITCH),
          start: roundBeat(note.start + leadDur),
          duration: 0.5,
          velocity: CLEAN_VELOCITY,
        });
      }
    } else {
      // bass-synth: graves firmes + pulo de oitava curto no contratempo
      const octPitch =
        note.pitch + 12 <= BASS_MAX_PITCH ? note.pitch + 12 : fifthPitch;
      const tailLen = 0.5;
      const headDur = roundBeat(note.duration - tailLen);
      out.push({ ...note, duration: headDur });
      const tailPitch =
        (v + i) % 3 === 2 && targetNextPc !== null ? approachPitch : octPitch;
      out.push({
        id: deterministicId("imp_b", seed, addedNotes++, existingIds),
        pitch: clampInt(tailPitch, BASS_MIN_PITCH, BASS_MAX_PITCH),
        start: roundBeat(note.start + headDur),
        duration: tailLen,
        velocity: CLEAN_VELOCITY,
      });
    }
  }

  return {
    items: normalizeBassMonophonic(out),
    summary: `Bassline aprimorada (+${addedNotes} nota(s) de condução/aproximação) para ${PROFILE_LABEL_PT[profile]}.`,
  };
}

// ——— 4. Aprimoramento de Bateria (`improveDrums`) ——————————————————————————

const GM_KICK = 36;
const GM_RIM = 37;
const GM_SNARE = 38;
const GM_CLAP = 39;
const GM_CHH = 42;
const GM_LOW_TOM = 45;
const GM_OHH = 46;
const GM_MID_TOM = 47;
const GM_CRASH = 49;
const GM_HIGH_TOM = 50;
const GM_RIDE = 51;
const GM_TAMB = 54;
const GM_CONGA = 63;

function drumPriority(pitch: number): number {
  switch (Math.round(pitch)) {
    case GM_KICK:
      return 100;
    case GM_SNARE:
      return 95;
    case GM_CLAP:
    case GM_RIM:
      return 85;
    case GM_CRASH:
    case GM_RIDE:
      return 80;
    case GM_CHH:
    case GM_OHH:
      return 75;
    case GM_HIGH_TOM:
    case GM_MID_TOM:
    case GM_LOW_TOM:
      return 70;
    default:
      return 50;
  }
}

function enforceDrumPolyphonyLimit(
  notes: readonly DrumNote[],
  originalIds: ReadonlySet<string>,
  maxSimultaneous = 4,
): DrumNote[] {
  const normalized = normalizeDrums(notes);
  const out: DrumNote[] = [];
  let i = 0;

  while (i < normalized.length) {
    const start = normalized[i].start;
    const group: DrumNote[] = [];
    while (i < normalized.length && Math.abs(normalized[i].start - start) < DRUM_EPS) {
      group.push(normalized[i]);
      i++;
    }
    if (group.length <= maxSimultaneous) {
      out.push(...group);
    } else {
      const ranked = [...group].sort((a, b) => {
        const origDiff = Number(originalIds.has(b.id)) - Number(originalIds.has(a.id));
        if (origDiff !== 0) return origDiff;
        return drumPriority(b.pitch) - drumPriority(a.pitch);
      });
      out.push(...ranked.slice(0, maxSimultaneous));
    }
  }

  return normalizeDrums(out);
}

export function improveDrums(
  drums: readonly DrumNote[],
  meter: Meter,
  totalBars: number,
  instrumentId?: string,
  variant = 0,
): ImproveResult<DrumNote> {
  const profile = resolveInstrumentProfile(instrumentId);
  const v = Math.max(0, Math.floor(Number.isFinite(variant) ? variant : 0));
  const beatsPerBar = Math.max(1, meter[0]);
  const bars = Math.max(1, Math.round(Number.isFinite(totalBars) ? totalBars : 1));
  const seed = fnvHash(
    `drums|${meter[0]}/${meter[1]}|${bars}|${profile}|${v}|${drums.map((d) => `${d.pitch}:${d.start}`).join(",")}`,
  );

  if (drums.length === 0) {
    const genre =
      profile === "drums-electronic"
        ? v % 2 === 0
          ? "electronic"
          : "trap"
        : v % 2 === 0
          ? "pop"
          : "rock";
    const built = buildOfflineDrums(bars, meter, genre, 6, false, seed).map((hit, idx) => ({
      ...hit,
      id: deterministicId("imp_d", seed, idx),
      velocity: CLEAN_VELOCITY,
    }));
    // Garante crash no tempo 0 e polifonia <= 4
    if (!built.some((h) => h.pitch === GM_CRASH && h.start < DRUM_EPS)) {
      built.push({
        id: deterministicId("imp_d", seed, built.length),
        pitch: GM_CRASH,
        start: 0,
        duration: 0.5,
        velocity: CLEAN_VELOCITY,
      });
    }
    const limited = enforceDrumPolyphonyLimit(built, new Set<string>(), 4);
    return {
      items: limited,
      summary: `Groove de ${bars} compasso(s) criado para ${PROFILE_LABEL_PT[profile]}.`,
    };
  }

  const original = normalizeDrums(drums);
  const originalIds = new Set(original.map((h) => h.id));
  const existingIds = new Set(originalIds);
  const out: DrumNote[] = [...original];
  let newIdx = 0;

  const hasHitNear = (pitch: number, beat: number): boolean =>
    out.some((h) => Math.round(h.pitch) === pitch && Math.abs(h.start - beat) < DRUM_EPS);

  const countAt = (beat: number): number =>
    out.filter((h) => Math.abs(h.start - beat) < DRUM_EPS).length;

  const tryAddHit = (pitch: number, beat: number, duration = 0.25): boolean => {
    const b = roundBeat(beat);
    if (b < 0 || b >= bars * beatsPerBar - DRUM_EPS) return false;
    if (hasHitNear(pitch, b)) return false;
    if (countAt(b) >= 4) return false;
    const id = deterministicId("imp_d", seed, newIdx++, existingIds);
    existingIds.add(id);
    out.push({
      id,
      pitch,
      start: b,
      duration: Math.max(DRUM_MIN_DURATION, duration),
      velocity: CLEAN_VELOCITY,
    });
    return true;
  };

  // 1. Crash (49) no beat 0
  tryAddHit(GM_CRASH, 0, 0.5);

  const compound = meter[1] === 8 && beatsPerBar % 3 === 0 && beatsPerBar > 3;
  const backbeats = compound
    ? Array.from({ length: Math.floor(beatsPerBar / 6) }, (_, k) => k * 6 + 3)
    : beatsPerBar >= 4
      ? [1, 3]
      : beatsPerBar >= 2
        ? [1]
        : [];

  for (let barIdx = 0; barIdx < bars; barIdx++) {
    const barStart = barIdx * beatsPerBar;
    const isLastBar = barIdx === bars - 1;
    const fillStart = barStart + Math.max(1, beatsPerBar - 1);

    // 2. Subdivisões de hi-hat fechado (42) e aberto (46) antes da virada
    const openPos =
      v % 2 === 0
        ? barStart + Math.max(0.5, beatsPerBar - 0.5)
        : barStart + Math.min(1.5, Math.max(0.5, beatsPerBar - 0.5));

    for (let off = 0; off < beatsPerBar - DRUM_EPS; off += 0.5) {
      const abs = barStart + off;
      // Evita competir diretamente dentro do fill do último compasso
      if (isLastBar && abs >= fillStart - DRUM_EPS) continue;
      if (Math.abs(abs - openPos) < DRUM_EPS) {
        tryAddHit(GM_OHH, abs, 0.25);
      } else if (!hasHitNear(GM_RIDE, abs) && !hasHitNear(GM_OHH, abs)) {
        tryAddHit(GM_CHH, abs, 0.25);
      }
    }

    // 3. Clap (39) / Rimshot (37) / Percussão (54 Tambourine / 63 Conga)
    for (const bb of backbeats) {
      const abs = barStart + bb;
      if (profile === "drums-electronic") {
        tryAddHit(GM_CLAP, abs, 0.25);
      } else {
        tryAddHit(v % 2 === 0 ? GM_TAMB : GM_RIM, abs, 0.25);
      }
    }
    if (beatsPerBar >= 4 && !(isLastBar && barStart + 2.5 >= fillStart)) {
      const percPitch = profile === "drums-electronic" ? GM_TAMB : GM_CONGA;
      const percBeat = barStart + (v % 2 === 0 ? 1.5 : 2.5);
      tryAddHit(percPitch, percBeat, 0.25);
    }

    // 4. Variação sincopada de Kick (36) nos compassos pares (1-based -> barIdx % 2 === 1, ou barIdx === 0 se 1 compasso)
    if (barIdx % 2 === 1 || bars === 1) {
      const syncKickBeat =
        beatsPerBar >= 4
          ? barStart + (v % 2 === 0 ? 2.5 : 1.5)
          : beatsPerBar >= 3
            ? barStart + 1.5
            : barStart + 0.5;
      if (!(isLastBar && syncKickBeat >= fillStart - DRUM_EPS)) {
        tryAddHit(GM_KICK, syncKickBeat, 0.25);
      }
    }
  }

  // 5. Virada curta de toms (50/47/45) + snare (38) nos últimos tempos do último compasso
  const lastFillStart = (bars - 1) * beatsPerBar + Math.max(1, beatsPerBar - 1);
  tryAddHit(GM_HIGH_TOM, lastFillStart, 0.25);
  tryAddHit(GM_MID_TOM, lastFillStart + 0.25, 0.25);
  tryAddHit(GM_LOW_TOM, lastFillStart + 0.5, 0.25);
  tryAddHit(GM_SNARE, lastFillStart + 0.75, 0.25);

  const finalNotes = enforceDrumPolyphonyLimit(out, originalIds, 4);
  const addedCount = Math.max(0, finalNotes.length - original.length);

  return {
    items: finalNotes,
    summary: `Bateria aprimorada (+${addedCount} hit(s): chimbal, percussão, kick sincopado, crash e virada) para ${PROFILE_LABEL_PT[profile]}.`,
  };
}
