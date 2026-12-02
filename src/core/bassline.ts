// Bassline monofônica por bloco (MIDI 24..64 / C1..E4).
// Módulo puro (sem React nem Tone).

import { mod12, type PitchClass } from "./pitch";
import { pitchSet, type ScaleDef } from "./scales";

export const BASS_MIN_PITCH = 24; // C1
export const BASS_MAX_PITCH = 64; // E4
export const BASS_DEFAULT_LOW = 28; // E1
export const BASS_DEFAULT_HIGH = 55; // G3
export const BASS_MIN_DURATION = 0.25;
export const BASS_MAX_DURATION = 64;
export const BASS_EPS = 1e-6;
export const DEFAULT_BASS_INSTRUMENT = "electric-bass-finger";
export const DEFAULT_BASS_MIDI_CHANNEL = 3;

export interface BassNote {
  id: string;
  /** Nota MIDI inteira em [24..64] (C1..E4). */
  pitch: number;
  /** Posição em tempos dentro do bloco (>= 0). */
  start: number;
  /** Duração em tempos (0.25..64). */
  duration: number;
  /** Intensidade opcional (0.05..1). */
  velocity?: number;
}

let counter = 0;
export const newBassNoteId = () => `bs${Date.now().toString(36)}${(counter++).toString(36)}`;

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
const clampNum = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function makeBassNote(pitch: number, start: number, duration: number, velocity = 0.85): BassNote {
  const note: BassNote = {
    id: newBassNoteId(),
    pitch: clampInt(Number.isFinite(pitch) ? pitch : 36, BASS_MIN_PITCH, BASS_MAX_PITCH),
    start: Math.max(0, Number.isFinite(start) ? start : 0),
    duration: clampNum(Number.isFinite(duration) ? duration : 0.5, BASS_MIN_DURATION, BASS_MAX_DURATION),
  };
  if (Number.isFinite(velocity)) {
    note.velocity = clampNum(velocity, 0.05, 1);
  }
  return note;
}

/** Tempo final (em tempos) da bassline no bloco; 0 se vazia. */
export function basslineEndBeat(notes: readonly BassNote[] | undefined): number {
  if (!notes?.length) return 0;
  let end = 0;
  for (const n of notes) end = Math.max(end, n.start + n.duration);
  return end;
}

/**
 * Garante invariante monofônica (sem sobreposições) ordenada por `start`.
 * Quando `priorityId` é informado, a nota prioritária substitui notas cobertas por ela e
 * encurta a nota imediatamente anterior que invadir seu início.
 */
export function normalizeBassMonophonic(notes: readonly BassNote[], priorityId?: string): BassNote[] {
  const clean = notes.map((n) => ({
    ...n,
    pitch: clampInt(n.pitch, BASS_MIN_PITCH, BASS_MAX_PITCH),
    start: Math.max(0, n.start),
    duration: clampNum(n.duration, BASS_MIN_DURATION, BASS_MAX_DURATION),
  }));

  if (priorityId) {
    const pri = clean.find((n) => n.id === priorityId);
    if (pri) {
      const pStart = pri.start;
      const pEnd = pri.start + pri.duration;
      const out: BassNote[] = [pri];
      for (const e of clean) {
        if (e.id === priorityId) continue;
        if (e.start < pStart - BASS_EPS) {
          if (e.start + e.duration > pStart + BASS_EPS) {
            const trimmed = pStart - e.start;
            if (trimmed >= BASS_MIN_DURATION - BASS_EPS) out.push({ ...e, duration: trimmed });
          } else {
            out.push(e);
          }
        } else if (e.start < pEnd - BASS_EPS) {
          continue;
        } else {
          out.push(e);
        }
      }
      return out.sort((a, b) => a.start - b.start || (a.id === priorityId ? -1 : 1));
    }
  }

  const sorted = clean.sort((a, b) => a.start - b.start);
  const out: BassNote[] = [];
  for (const curr of sorted) {
    const prev = out[out.length - 1];
    if (prev && prev.start + prev.duration > curr.start + BASS_EPS) {
      const trimmed = curr.start - prev.start;
      if (trimmed >= BASS_MIN_DURATION - BASS_EPS) {
        out[out.length - 1] = { ...prev, duration: trimmed };
      } else {
        out.pop();
      }
    }
    out.push(curr);
  }
  return out;
}

/** Insere ou atualiza `incoming` aplicando a regra monofônica com prioridade para `incoming.id`. */
export function upsertBassNote(notes: readonly BassNote[], incoming: BassNote): BassNote[] {
  const exists = notes.some((n) => n.id === incoming.id);
  const next = exists ? notes.map((n) => (n.id === incoming.id ? incoming : n)) : [...notes, incoming];
  return normalizeBassMonophonic(next, incoming.id);
}

/** Transpõe todas as notas da bassline com clamp em `[BASS_MIN_PITCH, BASS_MAX_PITCH]`. */
export function transposeBassline(notes: readonly BassNote[], semitones: number): BassNote[] {
  if (!notes.length || semitones === 0) return notes.map((n) => ({ ...n }));
  return notes.map((n) => ({
    ...n,
    pitch: clampInt(n.pitch + semitones, BASS_MIN_PITCH, BASS_MAX_PITCH),
  }));
}

function snapBassPitchToScale(pitch: number, pcSet: ReadonlySet<PitchClass>): number {
  const p = clampInt(pitch, BASS_MIN_PITCH, BASS_MAX_PITCH);
  if (pcSet.has(mod12(p))) return p;
  for (let d = 1; d <= 12; d++) {
    if (p - d >= BASS_MIN_PITCH && pcSet.has(mod12(p - d))) return p - d;
    if (p + d <= BASS_MAX_PITCH && pcSet.has(mod12(p + d))) return p + d;
  }
  return p;
}

/** Encaixa cada nota no pitch da escala mais próximo dentro de `[BASS_MIN_PITCH, BASS_MAX_PITCH]`. */
export function snapBasslineToScale(notes: readonly BassNote[], tonic: PitchClass, scale: ScaleDef): BassNote[] {
  const pcSet = new Set(pitchSet(tonic, scale));
  return notes.map((n) => ({ ...n, pitch: snapBassPitchToScale(n.pitch, pcSet) }));
}

/** Recorta notas da bassline para a janela `[fromBeat, toBeat)`, mantendo `start` em coordenadas do bloco. */
export function sliceBasslineForPass(
  notes: readonly BassNote[] | undefined,
  fromBeat: number,
  toBeat: number,
): BassNote[] {
  if (!notes?.length) return [];
  const out: BassNote[] = [];
  for (const n of notes) {
    const s = Math.max(fromBeat, n.start);
    const e = Math.min(toBeat, n.start + n.duration);
    if (e - s > BASS_EPS) {
      out.push({ ...n, start: s, duration: e - s });
    }
  }
  return out;
}
