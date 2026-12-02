// Bateria e percussão por bloco (GM Drum Map 35..81).
// Módulo puro (sem React nem Tone).

export const DRUM_MIN_PITCH = 35;
export const DRUM_MAX_PITCH = 81;
export const DRUM_MIN_DURATION = 0.125;
export const DRUM_MAX_DURATION = 4;
export const DRUM_EPS = 1e-4;
export const DEFAULT_DRUMS_INSTRUMENT = "drum-kit-studio";
export const DEFAULT_DRUMS_MIDI_CHANNEL = 10;

export interface DrumNote {
  id: string;
  /** Nota MIDI GM Drum Map inteira em [35..81]. */
  pitch: number;
  /** Posição em tempos dentro do bloco (>= 0). */
  start: number;
  /** Duração visual/MIDI em tempos (0.125..4). */
  duration: number;
  /** Intensidade opcional (0.05..1). */
  velocity?: number;
}

export interface DrumPiece {
  pitch: number;
  name: string;
  short: string;
  group: "kick" | "snare" | "hihat" | "tom" | "cymbal" | "perc";
}

/** Peças principais em ordem visual (topo = pratos/percussão aguda, base = bumbo). */
export const DRUM_PIECES: readonly DrumPiece[] = [
  { pitch: 75, name: "Claves", short: "CL", group: "perc" },
  { pitch: 63, name: "High Conga", short: "CG", group: "perc" },
  { pitch: 56, name: "Cowbell", short: "CB", group: "perc" },
  { pitch: 54, name: "Tambourine", short: "TB", group: "perc" },
  { pitch: 49, name: "Crash", short: "CR", group: "cymbal" },
  { pitch: 51, name: "Ride", short: "RD", group: "cymbal" },
  { pitch: 46, name: "Open HH", short: "OH", group: "hihat" },
  { pitch: 42, name: "Closed HH", short: "CH", group: "hihat" },
  { pitch: 44, name: "Pedal HH", short: "PH", group: "hihat" },
  { pitch: 39, name: "Clap", short: "CP", group: "snare" },
  { pitch: 38, name: "Snare", short: "SN", group: "snare" },
  { pitch: 37, name: "Rimshot", short: "RM", group: "snare" },
  { pitch: 50, name: "High Tom", short: "HT", group: "tom" },
  { pitch: 47, name: "Mid Tom", short: "MT", group: "tom" },
  { pitch: 45, name: "Low Tom", short: "LT", group: "tom" },
  { pitch: 36, name: "Kick", short: "KK", group: "kick" },
];

export const DRUM_PIECES_BY_PITCH: ReadonlyMap<number, DrumPiece> = new Map(
  DRUM_PIECES.map((piece) => [piece.pitch, piece]),
);

export function drumPieceName(pitch: number): string {
  const rounded = Math.round(pitch);
  return DRUM_PIECES_BY_PITCH.get(rounded)?.name ?? `Perc ${rounded}`;
}

let counter = 0;
export const newDrumNoteId = () => `d${Date.now().toString(36)}${(counter++).toString(36)}`;

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
const clampNum = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function makeDrumNote(pitch: number, start: number, duration = 0.25, velocity = 0.85): DrumNote {
  const note: DrumNote = {
    id: newDrumNoteId(),
    pitch: clampInt(Number.isFinite(pitch) ? pitch : 36, DRUM_MIN_PITCH, DRUM_MAX_PITCH),
    start: Math.max(0, Number.isFinite(start) ? start : 0),
    duration: clampNum(Number.isFinite(duration) ? duration : 0.25, DRUM_MIN_DURATION, DRUM_MAX_DURATION),
  };
  if (Number.isFinite(velocity)) {
    note.velocity = clampNum(velocity, 0.05, 1);
  }
  return note;
}

/** Tempo final (em tempos) da pista de bateria no bloco; 0 se vazia. */
export function drumsEndBeat(notes: readonly DrumNote[] | undefined): number {
  if (!notes?.length) return 0;
  let end = 0;
  for (const n of notes) end = Math.max(end, n.start + n.duration);
  return end;
}

function isValidDrumNote(n: DrumNote): boolean {
  return (
    Number.isFinite(n.pitch) &&
    n.pitch >= DRUM_MIN_PITCH &&
    n.pitch <= DRUM_MAX_PITCH &&
    Number.isFinite(n.start) &&
    n.start >= 0 &&
    Number.isFinite(n.duration) &&
    n.duration > 0
  );
}

/**
 * Normaliza hits de bateria preservando polifonia (vários `pitch` no mesmo `start`).
 * Ordena por `start`, depois `pitch`, remove inválidos e deduplica mesmo `pitch` dentro
 * de `DRUM_EPS` (`1e-4`) do mesmo `start` mantendo o último.
 */
export function normalizeDrums(notes: readonly DrumNote[]): DrumNote[] {
  const indexed: { note: DrumNote; idx: number }[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (!isValidDrumNote(n)) continue;
    const clean: DrumNote = {
      ...n,
      pitch: clampInt(n.pitch, DRUM_MIN_PITCH, DRUM_MAX_PITCH),
      start: Math.max(0, n.start),
      duration: clampNum(n.duration, DRUM_MIN_DURATION, DRUM_MAX_DURATION),
    };
    if (n.velocity !== undefined && Number.isFinite(n.velocity)) {
      clean.velocity = clampNum(n.velocity, 0.05, 1);
    } else {
      delete clean.velocity;
    }
    indexed.push({ note: clean, idx: i });
  }

  indexed.sort((a, b) => a.note.start - b.note.start || a.note.pitch - b.note.pitch || a.idx - b.idx);

  const lastByPitch = new Map<number, { note: DrumNote; idx: number }>();
  const kept: { note: DrumNote; idx: number }[] = [];

  for (const item of indexed) {
    const prev = lastByPitch.get(item.note.pitch);
    if (prev && Math.abs(item.note.start - prev.note.start) < DRUM_EPS) {
      if (item.idx > prev.idx) {
        const pos = kept.indexOf(prev);
        if (pos >= 0) kept[pos] = item;
        lastByPitch.set(item.note.pitch, item);
      }
    } else {
      kept.push(item);
      lastByPitch.set(item.note.pitch, item);
    }
  }

  return kept
    .map((k) => k.note)
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Adiciona ou substitui hit com mesmo `id` ou mesmo `(pitch, start)` dentro de `DRUM_EPS`. */
export function upsertDrumNote(notes: readonly DrumNote[], incoming: DrumNote): DrumNote[] {
  const pitch = Math.round(incoming.pitch);
  const filtered = notes.filter(
    (n) => n.id !== incoming.id && !(Math.round(n.pitch) === pitch && Math.abs(n.start - incoming.start) < DRUM_EPS),
  );
  return normalizeDrums([...filtered, incoming]);
}

/** Alterna um hit de bateria em `(pitch, start)`: remove se existir dentro de `DRUM_EPS`, senão adiciona. */
export function toggleDrumNote(
  notes: readonly DrumNote[],
  pitch: number,
  start: number,
  duration = 0.25,
  velocity = 0.85,
): DrumNote[] {
  const p = clampInt(Number.isFinite(pitch) ? pitch : 36, DRUM_MIN_PITCH, DRUM_MAX_PITCH);
  const s = Math.max(0, Number.isFinite(start) ? start : 0);
  const exists = notes.some((n) => Math.round(n.pitch) === p && Math.abs(n.start - s) < DRUM_EPS);
  if (exists) {
    return normalizeDrums(notes.filter((n) => !(Math.round(n.pitch) === p && Math.abs(n.start - s) < DRUM_EPS)));
  }
  return normalizeDrums([...notes, makeDrumNote(p, s, duration, velocity)]);
}

const SLICE_EPS = 1e-6;

/**
 * Recorta hits de bateria para a janela `[fromBeat, toBeat)`:
 * filtra `start >= fromBeat - 1e-6 && start < toBeat - 1e-6`, ajusta `start - fromBeat`
 * e trunca `duration` caso ultrapasse `toBeat`.
 */
export function sliceDrumsForPass(notes: readonly DrumNote[] | undefined, fromBeat: number, toBeat: number): DrumNote[] {
  if (!notes?.length || toBeat <= fromBeat) return [];
  const out: DrumNote[] = [];
  for (const n of notes) {
    if (n.start >= fromBeat - SLICE_EPS && n.start < toBeat - SLICE_EPS) {
      const clampedStart = Math.max(fromBeat, n.start);
      const end = Math.min(toBeat, n.start + n.duration);
      const dur = end - clampedStart;
      if (dur > SLICE_EPS) {
        out.push({
          ...n,
          start: Math.max(0, n.start - fromBeat),
          duration: dur,
        });
      }
    }
  }
  return out;
}
