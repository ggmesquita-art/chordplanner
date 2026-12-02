import { buildOfflineDrums } from "../../ai/skillFallback";
import type { DrumNote } from "../../core/drums";
import type { Meter } from "../../core/timeline";

export type DrumPresetId =
  | "pop"
  | "rock"
  | "jazz"
  | "bossa"
  | "lofi"
  | "funk"
  | "electronic"
  | "trap";

export interface DrumPreset {
  id: DrumPresetId;
  label: string;
  genre: string;
  density: number;
}

export const DRUM_PRESETS: readonly DrumPreset[] = [
  { id: "pop", label: "Pop", genre: "pop", density: 5 },
  { id: "rock", label: "Rock", genre: "rock", density: 6 },
  { id: "jazz", label: "Jazz", genre: "jazz", density: 5 },
  { id: "bossa", label: "Bossa", genre: "bossa", density: 5 },
  { id: "lofi", label: "Lo-Fi / Boom-Bap", genre: "lofi", density: 5 },
  { id: "funk", label: "Funk", genre: "funk", density: 6 },
  { id: "electronic", label: "House / EDM", genre: "electronic", density: 6 },
  { id: "trap", label: "Trap", genre: "trap", density: 6 },
];

/** Gera um groove GM determinístico para o preset selecionado delegando ao gerador simbólico offline. */
export function buildDrumPreset(presetId: DrumPresetId | string, bars: number, meter: Meter): DrumNote[] {
  const preset = DRUM_PRESETS.find((p) => p.id === presetId) ?? DRUM_PRESETS[0];
  return buildOfflineDrums(Math.max(1, bars), meter, preset.genre, preset.density, false);
}
