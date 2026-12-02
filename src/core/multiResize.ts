// Operações puras em lote sobre notas selecionadas (redimensionamento, movimento e seleção marquee).

export interface TimedNoteLike {
  id: string;
  pitch: number;
  start: number;
  duration: number;
  velocity?: number;
}

const EPS = 1e-6;
const DEFAULT_MIN_DURATION = 0.25;
const DEFAULT_MAX_DURATION = 64;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const quantize = (v: number, grid: number): number => (grid > 0 ? Math.round(v / grid) * grid : v);

/**
 * Redimensiona as notas em `selectedIds`:
 * - `mode === "group"`: escala início e duração proporcionalmente em torno de `groupStart`.
 * - `mode === "element"`: mantém o `start` de cada nota e soma `deltaBeats` à duração.
 */
export function resizeSelectedNotes<T extends TimedNoteLike>(
  notes: readonly T[],
  selectedIds: ReadonlySet<string>,
  deltaBeats: number,
  opts: { mode: "group" | "element"; grid: number; minDuration?: number; maxDuration?: number },
): T[] {
  if (selectedIds.size === 0 || Math.abs(deltaBeats) < EPS) {
    return notes.map((n) => ({ ...n }));
  }

  const minDur = Math.max(EPS, opts.minDuration ?? DEFAULT_MIN_DURATION);
  const maxDur = Math.max(minDur, opts.maxDuration ?? DEFAULT_MAX_DURATION);
  const grid = opts.grid;

  if (opts.mode === "element") {
    return notes.map((n) => {
      if (!selectedIds.has(n.id)) return { ...n };
      const duration = clamp(quantize(n.duration + deltaBeats, grid), minDur, maxDur);
      return { ...n, duration };
    });
  }

  let groupStart = Infinity;
  let groupEnd = -Infinity;
  for (const n of notes) {
    if (!selectedIds.has(n.id)) continue;
    if (n.start < groupStart) groupStart = n.start;
    if (n.start + n.duration > groupEnd) groupEnd = n.start + n.duration;
  }

  if (!Number.isFinite(groupStart) || !Number.isFinite(groupEnd)) {
    return notes.map((n) => ({ ...n }));
  }

  const span = Math.max(minDur, groupEnd - groupStart);
  const newGroupEnd = Math.max(groupStart + minDur, groupEnd + deltaBeats);
  const scale = (newGroupEnd - groupStart) / span;

  return notes.map((n) => {
    if (!selectedIds.has(n.id)) return { ...n };
    const rawStart = groupStart + (n.start - groupStart) * scale;
    const rawDur = n.duration * scale;
    const start = Math.max(0, quantize(rawStart, grid));
    const duration = clamp(quantize(rawDur, grid), minDur, maxDur);
    return { ...n, start, duration };
  });
}

/**
 * Move todas as notas selecionadas em tempo (`start >= 0`, impedindo o grupo de cruzar `< 0`)
 * e em altura (`pitch` clampado em `[minPitch, maxPitch]`).
 */
export function moveSelectedNotes<T extends TimedNoteLike>(
  notes: readonly T[],
  selectedIds: ReadonlySet<string>,
  deltaBeats: number,
  deltaPitch: number,
  opts: { minPitch: number; maxPitch: number; grid?: number },
): T[] {
  if (selectedIds.size === 0) {
    return notes.map((n) => ({ ...n }));
  }

  let minStart = Infinity;
  for (const n of notes) {
    if (!selectedIds.has(n.id)) continue;
    if (n.start < minStart) minStart = n.start;
  }

  if (!Number.isFinite(minStart)) {
    return notes.map((n) => ({ ...n }));
  }

  const effectiveDeltaBeats = Math.max(deltaBeats, -minStart);
  const grid = opts.grid ?? 0;

  return notes.map((n) => {
    if (!selectedIds.has(n.id)) return { ...n };
    const start = Math.max(0, quantize(n.start + effectiveDeltaBeats, grid));
    const pitch = clamp(Math.round(n.pitch + deltaPitch), opts.minPitch, opts.maxPitch);
    return { ...n, start, pitch };
  });
}

/**
 * Retorna os IDs das notas cujo intervalo `[start, start + duration]` intersecta
 * `[startMin, startMax]` e cujo `pitch` está em `[pitchMin, pitchMax]`.
 */
export function selectNotesInRect<T extends TimedNoteLike>(
  notes: readonly T[],
  rect: { startMin: number; startMax: number; pitchMin: number; pitchMax: number },
): string[] {
  const sMin = Math.min(rect.startMin, rect.startMax);
  const sMax = Math.max(rect.startMin, rect.startMax);
  const pMin = Math.min(rect.pitchMin, rect.pitchMax);
  const pMax = Math.max(rect.pitchMin, rect.pitchMax);
  const pointQuery = Math.abs(sMax - sMin) < EPS;

  const ids: string[] = [];
  for (const n of notes) {
    if (n.pitch < pMin || n.pitch > pMax) continue;
    const end = n.start + n.duration;
    const intersects = pointQuery
      ? n.start <= sMin && end >= sMin
      : end > sMin && n.start < sMax;
    if (intersects) ids.push(n.id);
  }
  return ids;
}
