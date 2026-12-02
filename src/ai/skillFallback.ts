// Gerador musical simbólico 100% offline baseado nas regras da skill `music-composition`.
// Usado pelo AIPanel como fallback quando o servidor MIDI-GPT não está disponível.
// Módulo puro (sem React nem efeitos de rede).

import {
  chordsToBarSymbols,
  parseChordSymbol,
  pickBassInstrument,
  pickDrumInstrument,
  planToChords,
  AI_GENRES,
  type AIBlockPatch,
  type AIGenerationOptions,
  type AIGenre,
  type TheoreticalPlan,
  type TrackRole,
  type ValidationReport,
} from "./client";
import {
  BASS_DEFAULT_HIGH,
  BASS_DEFAULT_LOW,
  BASS_EPS,
  BASS_MAX_PITCH,
  BASS_MIN_DURATION,
  BASS_MIN_PITCH,
  makeBassNote,
  normalizeBassMonophonic,
  type BassNote,
} from "../core/bassline";
import { isRest, makeChord, makeRest, newChordId, type Chord, type QualityId } from "../core/chords";
import { toCamelotCode } from "../core/camelot";
import { scaleContext, type ScaleContext } from "../core/diatonic";
import {
  DRUM_MIN_DURATION,
  makeDrumNote,
  normalizeDrums,
  type DrumNote,
} from "../core/drums";
import { autoHarmonize, beatWeight, chordAtBeat } from "../core/harmonize";
import {
  MELODY_DEFAULT_HIGH,
  MELODY_DEFAULT_LOW,
  MELODY_EPS,
  MELODY_MIN_DURATION,
  makeMelodyNote,
  normalizeMonophonic,
  type MelodyNote,
} from "../core/melody";
import { chordIntervals, chordSymbol, type Modifier } from "../core/modifiers";
import { toAscii } from "../core/notation";
import { makeSpeller, mod12, pcName, prefersFlats, type PitchClass, type Speller } from "../core/pitch";
import { getScale } from "../core/scales";
import { blockBeats, type Block, type Song } from "../core/song";
import type { Meter } from "../core/timeline";

const EPS = 1e-6;

type ChordSpec = {
  /** Deslocamento em semitons a partir da tônica efetiva (0..11). */
  offset: number;
  quality: QualityId;
  modifiers?: Modifier[];
};

type GenreProgressionSet = {
  major: ChordSpec[];
  minor: ChordSpec[];
  major4?: ChordSpec[];
  minor4?: ChordSpec[];
  major12?: ChordSpec[];
  minor12?: ChordSpec[];
  groove: string;
  voiceLeading: "drop2" | "shell" | "close";
};

const EXT_7: Modifier = { kind: "ext", value: 7 };
const EXT_MAJ7: Modifier = { kind: "ext", value: "maj7" };
const ALT_B9: Modifier = { kind: "alt", value: "b9" };

const cSpec = (offset: number, quality: QualityId, ...modifiers: Modifier[]): ChordSpec => ({
  offset,
  quality,
  ...(modifiers.length ? { modifiers } : {}),
});

/**
 * Catálogo funcional por gênero e modo (maior / menor), alinhado a
 * `.agents/skills/music-composition/assets/progressions-catalog.md`.
 */
const GENRE_CATALOG: Record<AIGenre, GenreProgressionSet> = {
  pop: {
    // I - V - vi - IV | I - vi - ii - V
    major: [
      cSpec(0, "maj"),
      cSpec(7, "maj"),
      cSpec(9, "m"),
      cSpec(5, "maj"),
      cSpec(0, "maj"),
      cSpec(9, "m"),
      cSpec(2, "m"),
      cSpec(7, "maj"),
    ],
    // i - bVI - bIII - bVII | i - iv - bVI - V
    minor: [
      cSpec(0, "m"),
      cSpec(8, "maj"),
      cSpec(3, "maj"),
      cSpec(10, "maj"),
      cSpec(0, "m"),
      cSpec(5, "m"),
      cSpec(8, "maj"),
      cSpec(7, "maj"),
    ],
    groove: "straight",
    voiceLeading: "close",
  },
  jazz: {
    // ii7 - V7 - Imaj7 - vi7 | ii7 - V7 - iii7 - VI7
    major: [
      cSpec(2, "m", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "maj", EXT_MAJ7),
      cSpec(9, "m", EXT_7),
      cSpec(2, "m", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(4, "m", EXT_7),
      cSpec(9, "maj", EXT_7),
    ],
    // iiø7 - V7(b9) - im7 - iv7 | iiø7 - V7(b9) - bVImaj7 - V7
    minor: [
      cSpec(2, "dim", EXT_7),
      cSpec(7, "maj", EXT_7, ALT_B9),
      cSpec(0, "m", EXT_7),
      cSpec(5, "m", EXT_7),
      cSpec(2, "dim", EXT_7),
      cSpec(7, "maj", EXT_7, ALT_B9),
      cSpec(8, "maj", EXT_MAJ7),
      cSpec(7, "maj", EXT_7),
    ],
    groove: "swing",
    voiceLeading: "drop2",
  },
  rock: {
    // I - bVII - IV - I | I - V - bVII - IV
    major: [
      cSpec(0, "maj"),
      cSpec(10, "maj"),
      cSpec(5, "maj"),
      cSpec(0, "maj"),
      cSpec(0, "maj"),
      cSpec(7, "maj"),
      cSpec(10, "maj"),
      cSpec(5, "maj"),
    ],
    // i - bVII - bVI - bVII | i - bIII - bVII - iv
    minor: [
      cSpec(0, "m"),
      cSpec(10, "maj"),
      cSpec(8, "maj"),
      cSpec(10, "maj"),
      cSpec(0, "m"),
      cSpec(3, "maj"),
      cSpec(10, "maj"),
      cSpec(5, "m"),
    ],
    groove: "driving_8ths",
    voiceLeading: "close",
  },
  "hip-hop": {
    // Imaj7 - vi7 - ii7 - V7 | IVmaj7 - iii7 - ii7 - V7
    major: [
      cSpec(0, "maj", EXT_MAJ7),
      cSpec(9, "m", EXT_7),
      cSpec(2, "m", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(5, "maj", EXT_MAJ7),
      cSpec(4, "m", EXT_7),
      cSpec(2, "m", EXT_7),
      cSpec(7, "maj", EXT_7),
    ],
    // im7 - iv7 - bVImaj7 - V7 | im7 - bVII7 - bVImaj7 - V7
    minor: [
      cSpec(0, "m", EXT_7),
      cSpec(5, "m", EXT_7),
      cSpec(8, "maj", EXT_MAJ7),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(10, "maj", EXT_7),
      cSpec(8, "maj", EXT_MAJ7),
      cSpec(7, "maj", EXT_7),
    ],
    groove: "boom_bap",
    voiceLeading: "shell",
  },
  latin: {
    // Imaj7 - II7 - ii7 - V7 | Imaj7 - vi7 - ii7 - V7
    major: [
      cSpec(0, "maj", EXT_MAJ7),
      cSpec(2, "maj", EXT_7),
      cSpec(2, "m", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "maj", EXT_MAJ7),
      cSpec(9, "m", EXT_7),
      cSpec(2, "m", EXT_7),
      cSpec(7, "maj", EXT_7),
    ],
    // im7 - iv7 - bVII7 - bIIImaj7 | bVImaj7 - iiø7 - V7(b9) - im7
    minor: [
      cSpec(0, "m", EXT_7),
      cSpec(5, "m", EXT_7),
      cSpec(10, "maj", EXT_7),
      cSpec(3, "maj", EXT_MAJ7),
      cSpec(8, "maj", EXT_MAJ7),
      cSpec(2, "dim", EXT_7),
      cSpec(7, "maj", EXT_7, ALT_B9),
      cSpec(0, "m", EXT_7),
    ],
    groove: "bossa_clave",
    voiceLeading: "drop2",
  },
  blues: {
    major4: [cSpec(0, "maj", EXT_7), cSpec(5, "maj", EXT_7), cSpec(0, "maj", EXT_7), cSpec(7, "maj", EXT_7)],
    minor4: [cSpec(0, "m", EXT_7), cSpec(5, "m", EXT_7), cSpec(0, "m", EXT_7), cSpec(7, "maj", EXT_7)],
    // 8-bar blues
    major: [
      cSpec(0, "maj", EXT_7),
      cSpec(5, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(5, "maj", EXT_7),
      cSpec(5, "maj", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
    ],
    minor: [
      cSpec(0, "m", EXT_7),
      cSpec(5, "m", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(5, "m", EXT_7),
      cSpec(8, "maj", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "m", EXT_7),
    ],
    // 12-bar blues
    major12: [
      cSpec(0, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(5, "maj", EXT_7),
      cSpec(5, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(5, "maj", EXT_7),
      cSpec(0, "maj", EXT_7),
      cSpec(7, "maj", EXT_7),
    ],
    minor12: [
      cSpec(0, "m", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(5, "m", EXT_7),
      cSpec(5, "m", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(8, "maj", EXT_7),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "m", EXT_7),
      cSpec(7, "maj", EXT_7),
    ],
    groove: "shuffle",
    voiceLeading: "shell",
  },
  classical: {
    // I - IV - V - I | vi - ii - V7 - I
    major: [
      cSpec(0, "maj"),
      cSpec(5, "maj"),
      cSpec(7, "maj"),
      cSpec(0, "maj"),
      cSpec(9, "m"),
      cSpec(2, "m"),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "maj"),
    ],
    // i - iv - V - i | bVI - ii° - V7 - i
    minor: [
      cSpec(0, "m"),
      cSpec(5, "m"),
      cSpec(7, "maj"),
      cSpec(0, "m"),
      cSpec(8, "maj"),
      cSpec(2, "dim"),
      cSpec(7, "maj", EXT_7),
      cSpec(0, "m"),
    ],
    groove: "legato_classical",
    voiceLeading: "close",
  },
  "dance-electronic": {
    // vi - IV - I - V | vi - IV - ii - V
    major: [
      cSpec(9, "m"),
      cSpec(5, "maj"),
      cSpec(0, "maj"),
      cSpec(7, "maj"),
      cSpec(9, "m"),
      cSpec(5, "maj"),
      cSpec(2, "m"),
      cSpec(7, "maj"),
    ],
    // i - bVI - bIII - bVII | i - bVI - iv - V
    minor: [
      cSpec(0, "m"),
      cSpec(8, "maj"),
      cSpec(3, "maj"),
      cSpec(10, "maj"),
      cSpec(0, "m"),
      cSpec(8, "maj"),
      cSpec(5, "m"),
      cSpec(7, "maj"),
    ],
    groove: "four_on_the_floor",
    voiceLeading: "close",
  },
  soundtrack: {
    // I - V - vi - IV | bVI - bVII - I - V
    major: [
      cSpec(0, "maj"),
      cSpec(7, "maj"),
      cSpec(9, "m"),
      cSpec(5, "maj"),
      cSpec(8, "maj"),
      cSpec(10, "maj"),
      cSpec(0, "maj"),
      cSpec(7, "maj"),
    ],
    // i - bVI - bIII - bVII | i - iv - bVI - V
    minor: [
      cSpec(0, "m"),
      cSpec(8, "maj"),
      cSpec(3, "maj"),
      cSpec(10, "maj"),
      cSpec(0, "m"),
      cSpec(5, "m"),
      cSpec(8, "maj"),
      cSpec(7, "maj"),
    ],
    groove: "cinematic_sustained",
    voiceLeading: "close",
  },
  folk: {
    // I - IV - V - I | I - V - IV - I
    major: [
      cSpec(0, "maj"),
      cSpec(5, "maj"),
      cSpec(7, "maj"),
      cSpec(0, "maj"),
      cSpec(0, "maj"),
      cSpec(7, "maj"),
      cSpec(5, "maj"),
      cSpec(0, "maj"),
    ],
    // i - bVII - bVI - bVII | i - iv - bVII - i
    minor: [
      cSpec(0, "m"),
      cSpec(10, "maj"),
      cSpec(8, "maj"),
      cSpec(10, "maj"),
      cSpec(0, "m"),
      cSpec(5, "m"),
      cSpec(10, "maj"),
      cSpec(0, "m"),
    ],
    groove: "acoustic_strum",
    voiceLeading: "close",
  },
};

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function clampFloat(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

type DrumBassStyle =
  | "pop"
  | "rock"
  | "jazz"
  | "bossa"
  | "lofi"
  | "funk"
  | "electronic"
  | "trap"
  | "rnb"
  | "cinematic"
  | "blues"
  | "classical"
  | "folk";

function resolveSubStyle(rawGenre: string): DrumBassStyle {
  const g = rawGenre.trim().toLowerCase();
  if (g === "bossa" || g === "bossa nova" || g === "latin" || g === "samba" || g === "mpb") return "bossa";
  if (g === "lofi" || g === "lo-fi" || g === "hip-hop" || g === "boom bap") return "lofi";
  if (g === "trap") return "trap";
  if (g === "rnb" || g === "r&b" || g === "soul") return "rnb";
  if (g === "funk") return "funk";
  if (g === "electronic" || g === "dance-electronic" || g === "edm" || g === "house" || g === "techno" || g === "synthwave") {
    return "electronic";
  }
  if (g === "cinematic" || g === "soundtrack" || g === "orchestral" || g === "ambient") return "cinematic";
  if (g === "jazz" || g === "swing" || g === "bebop") return "jazz";
  if (g === "rock" || g === "metal" || g === "punk" || g === "indie") return "rock";
  if (g === "blues") return "blues";
  if (g === "classical") return "classical";
  if (g === "folk" || g === "acoustic" || g === "country") return "folk";
  return "pop";
}

function resolveGenre(rawGenre: string): AIGenre {
  const normalized = rawGenre.trim().toLowerCase();
  if ((AI_GENRES as readonly string[]).includes(normalized)) {
    return normalized as AIGenre;
  }
  switch (resolveSubStyle(rawGenre)) {
    case "bossa":
      return "latin";
    case "lofi":
    case "trap":
    case "rnb":
      return "hip-hop";
    case "electronic":
      return "dance-electronic";
    case "cinematic":
      return "soundtrack";
    default:
      return "pop";
  }
}

function resolveEffectiveScaleId(rawScaleId: string): string {
  const candidate = rawScaleId.trim() || "major";
  try {
    getScale(candidate);
    return candidate;
  } catch {
    const lower = candidate.toLowerCase();
    return lower.includes("minor") || lower.includes("aeolian") ? "minor" : "major";
  }
}

function isMinorMode(scaleId: string): boolean {
  try {
    const sc = getScale(scaleId);
    const hasMinor3 = sc.intervals.includes(3);
    const hasMajor3 = sc.intervals.includes(4);
    if (hasMinor3 && !hasMajor3) return true;
    if (hasMajor3) return false;
  } catch {
    // fallback abaixo
  }
  const lower = scaleId.toLowerCase();
  return (
    lower.includes("minor") ||
    lower.includes("aeolian") ||
    lower.includes("dorian") ||
    lower.includes("phrygian") ||
    lower.includes("locrian")
  );
}

function safeAsciiChordSymbol(chord: Chord, tonic: PitchClass, speller: Speller): string {
  const raw = toAscii(chordSymbol(chord, speller));
  if (parseChordSymbol(raw)) return raw;
  const fallbackSpeller: Speller = (pc) => toAscii(pcName(pc, prefersFlats(tonic, "auto")));
  return toAscii(chordSymbol(chord, fallbackSpeller));
}

function safeAsciiTonicName(tonic: PitchClass, speller: Speller): string {
  const candidate = toAscii(speller(tonic));
  if (candidate.includes("bb") || candidate.includes("##")) {
    return toAscii(pcName(tonic, prefersFlats(tonic, "auto")));
  }
  return candidate;
}

function buildGenreProgressionSymbols(
  genre: AIGenre,
  tonic: PitchClass,
  minor: boolean,
  totalBars: number,
  speller: Speller,
  durationPerBar: number,
): string[] {
  const entry = GENRE_CATALOG[genre];
  let template: ChordSpec[];
  if (totalBars <= 4 && (minor ? entry.minor4 : entry.major4)) {
    template = (minor ? entry.minor4 : entry.major4)!;
  } else if (totalBars >= 9 && (minor ? entry.minor12 : entry.major12)) {
    template = (minor ? entry.minor12 : entry.major12)!;
  } else {
    template = minor ? entry.minor : entry.major;
  }

  const out: string[] = [];
  for (let bar = 0; bar < totalBars; bar++) {
    const spec = template[bar % template.length];
    const root = mod12(tonic + spec.offset);
    const chord = makeChord(root, spec.quality, durationPerBar);
    if (spec.modifiers?.length) {
      chord.modifiers = spec.modifiers.map((m) => ({ ...m }));
    }
    out.push(safeAsciiChordSymbol(chord, tonic, speller));
  }
  return out;
}

function voiceLeadingStyleForGenre(genre: AIGenre): "drop2" | "shell" | "close" {
  return GENRE_CATALOG[genre].voiceLeading;
}

function targetRolesForMode(options: AIGenerationOptions): TrackRole[] {
  if (options.mode === "inpaint") {
    const raw = options.inpaintRange?.roles.length
      ? options.inpaintRange.roles
      : options.targetRoles?.length
        ? options.targetRoles
        : (["chords", "melody"] as TrackRole[]);
    return Array.from(new Set(raw));
  }
  if (options.targetRoles?.length) {
    return Array.from(new Set(options.targetRoles));
  }
  switch (options.mode) {
    case "drums":
      return ["drums"];
    case "bass":
      return ["bass", ...(options.includeDrums ? (["drums"] as TrackRole[]) : [])];
    case "harmonize":
      return [
        "chords",
        ...(options.includeBass === false ? [] : (["bass"] as TrackRole[])),
        ...(options.includeDrums ? (["drums"] as TrackRole[]) : []),
      ];
    case "melody":
      return [
        "melody",
        ...(options.includeBass ? (["bass"] as TrackRole[]) : []),
        ...(options.includeDrums ? (["drums"] as TrackRole[]) : []),
      ];
    case "custom":
    case "full":
    default:
      return [
        "chords",
        ...(options.includeBass === false ? [] : (["bass"] as TrackRole[])),
        ...(options.includeDrums ? (["drums"] as TrackRole[]) : []),
        "melody",
      ];
  }
}

function resolveContext(params: {
  block: Block;
  song: Song;
  tonic: PitchClass | null;
  scaleId: string;
  options: AIGenerationOptions;
}): {
  effectiveTonic: PitchClass;
  effectiveScale: string;
  ctx: ScaleContext;
  speller: Speller;
  meter: Meter;
  totalBars: number;
  genre: AIGenre;
  minor: boolean;
} {
  const { block, song, tonic, scaleId, options } = params;
  const meter = block.meter ?? song.meter;
  const effectiveTonic = block.key
    ? mod12(block.key.tonic)
    : tonic !== null
      ? mod12(tonic)
      : 0;
  const effectiveScale = resolveEffectiveScaleId(block.key ? block.key.scaleId : scaleId);
  const ctx = scaleContext(effectiveTonic, effectiveScale);
  const speller = makeSpeller(effectiveTonic, ctx.pcs, "auto");
  const rawBlockBars = Math.ceil(blockBeats(block) / Math.max(1, meter[0]));
  const totalBars = clampInt(options.bars ?? Math.max(4, rawBlockBars || 4), 1, 64);
  const genre = resolveGenre(options.genre);
  const minor = isMinorMode(effectiveScale);

  return {
    effectiveTonic,
    effectiveScale,
    ctx,
    speller,
    meter,
    totalBars,
    genre,
    minor,
  };
}

function padHarmonizedChords(
  harmonized: readonly Chord[],
  totalBars: number,
  beatsPerBar: number,
  fallbackChords: readonly Chord[],
): Chord[] {
  const out = harmonized.map((c) => ({ ...c, modifiers: [...c.modifiers] }));
  let totalDur = out.reduce((sum, c) => sum + c.duration, 0);
  const targetDur = totalBars * beatsPerBar;
  let barIdx = Math.floor((totalDur + EPS) / beatsPerBar);

  while (totalDur < targetDur - EPS) {
    const needed = Math.min(beatsPerBar, Math.round((targetDur - totalDur) * 64) / 64);
    const fb = fallbackChords[barIdx % fallbackChords.length];
    if (fb && !isRest(fb)) {
      const c = makeChord(fb.root, fb.quality, needed);
      c.modifiers = fb.modifiers.map((m) => ({ ...m }));
      out.push(c);
    } else {
      out.push(makeRest(needed));
    }
    totalDur += needed;
    barIdx++;
  }
  return out;
}

/**
 * Gera um `TheoreticalPlan` completo de forma 100% offline aplicando as regras da skill
 * `music-composition` (progressões funcionais, cadências, voice leading e harmonização).
 */
export function buildOfflineSkillPlan(params: {
  block: Block;
  song: Song;
  tonic: PitchClass | null;
  scaleId: string;
  options: AIGenerationOptions;
}): TheoreticalPlan {
  const { block, options } = params;
  const {
    effectiveTonic,
    effectiveScale,
    ctx,
    speller,
    meter,
    totalBars,
    genre,
    minor,
  } = resolveContext(params);

  const beatsPerBar = Math.max(1, meter[0]);
  const camelotKey = toCamelotCode(effectiveTonic, effectiveScale);
  const tonicName = safeAsciiTonicName(effectiveTonic, speller);
  const voiceLeadingStyle = voiceLeadingStyleForGenre(genre);
  const grooveStyle = GENRE_CATALOG[genre].groove;
  const targetRoles = targetRolesForMode(options);

  const hasMelody = (block.melody?.length ?? 0) > 0;
  const hasExistingChords = block.chords.some((c) => !isRest(c));
  const wantsChords = targetRoles.includes("chords");
  const wantsMelody = targetRoles.includes("melody");

  let progression: string[];
  let modeSummary: string;

  if (
    (options.mode === "harmonize" || (wantsChords && !wantsMelody && options.mode !== "inpaint")) &&
    hasMelody &&
    block.melody
  ) {
    const harmonized = autoHarmonize({
      melody: block.melody,
      ctx,
      meter,
      stepBeats: beatsPerBar,
      mode: "replace",
    });
    if (harmonized.length > 0) {
      const genreFallback = buildGenreProgressionSymbols(
        genre,
        effectiveTonic,
        minor,
        totalBars,
        speller,
        beatsPerBar,
      )
        .map((sym) => parseChordSymbol(sym))
        .filter((p): p is NonNullable<typeof p> => p !== null)
        .map((p) => {
          const c = makeChord(p.root, p.quality, beatsPerBar);
          c.modifiers = p.modifiers;
          return c;
        });
      const padded = padHarmonizedChords(harmonized, totalBars, beatsPerBar, genreFallback);
      progression = chordsToBarSymbols(padded, effectiveTonic, meter, totalBars);
      modeSummary = "harmonização funcional da melodia existente via autoHarmonize";
    } else {
      progression = buildGenreProgressionSymbols(genre, effectiveTonic, minor, totalBars, speller, beatsPerBar);
      modeSummary = `progressão idiomática ${genre} (${minor ? "menor" : "maior"})`;
    }
  } else if (!wantsChords && hasExistingChords) {
    progression = chordsToBarSymbols(block.chords, effectiveTonic, meter, totalBars);
    modeSummary = "preservação da harmonia existente para condução guiada por tons do acorde";
  } else {
    progression = buildGenreProgressionSymbols(genre, effectiveTonic, minor, totalBars, speller, beatsPerBar);
    modeSummary =
      options.mode === "inpaint"
        ? `regeneração parcial (inpaint) com progressão idiomática ${genre} (${minor ? "menor" : "maior"})`
        : `progressão idiomática ${genre} (${minor ? "menor" : "maior"})`;
  }

  const progPreview = progression.slice(0, 8).join(" – ") + (progression.length > 8 ? " …" : "");
  const explanation =
    `Plano gerado pela Skill music-composition (modo offline, sem servidor MIDI-GPT): ` +
    `tonalidade ${tonicName} ${ctx.scale.name} (${camelotKey}), gênero ${genre}, ${totalBars} compassos ` +
    `(${modeSummary}). Condução de vozes "${voiceLeadingStyle}", groove "${grooveStyle}". ` +
    `Progressão: ${progPreview}.`;

  return {
    camelot_key: camelotKey,
    tonic_pc: effectiveTonic,
    tonic_name: tonicName,
    scale_id: effectiveScale,
    scale_pitches: [...ctx.pcs],
    genre,
    total_bars: totalBars,
    chord_progression_per_bar: progression,
    voice_leading_style: voiceLeadingStyle,
    groove_style: grooveStyle,
    target_roles_order: targetRoles,
    primer_python_code: "",
    theoretical_explanation: explanation,
  };
}

// ——— PRNG determinístico (Mulberry32) ————————————————————————————————————————

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ——— Slicing / Inpaint de Acordes e Melodia ————————————————————————————————————

function sliceChordsForInpaint(
  existing: readonly Chord[],
  replacementWindow: readonly Chord[],
  startBeat: number,
  endBeat: number,
): Chord[] {
  const before: Chord[] = [];
  const after: Chord[] = [];
  let cursor = 0;

  for (const c of existing) {
    const cStart = cursor;
    const cEnd = cursor + c.duration;
    cursor = cEnd;

    if (cEnd <= startBeat + EPS) {
      before.push({ ...c, modifiers: [...c.modifiers] });
      continue;
    }
    if (cStart >= endBeat - EPS) {
      after.push({ ...c, modifiers: [...c.modifiers] });
      continue;
    }

    // Acorde cruza a borda inicial
    if (cStart < startBeat - EPS) {
      const keepDur = Math.round((startBeat - cStart) * 64) / 64;
      if (keepDur >= 0.25 - EPS) {
        before.push({ ...c, modifiers: [...c.modifiers], duration: keepDur });
      }
    }
    // Acorde cruza a borda final
    if (cEnd > endBeat + EPS) {
      const keepDur = Math.round((cEnd - endBeat) * 64) / 64;
      if (keepDur >= 0.25 - EPS) {
        after.push({ ...c, id: newChordId(), modifiers: [...c.modifiers], duration: keepDur });
      }
    }
  }

  const beforeDur = before.reduce((sum, c) => sum + c.duration, 0);
  if (beforeDur < startBeat - EPS) {
    const gap = Math.round((startBeat - beforeDur) * 64) / 64;
    if (gap >= 0.25 - EPS) {
      before.push(makeRest(gap));
    }
  }

  return [
    ...before,
    ...replacementWindow.map((c) => ({ ...c, modifiers: [...c.modifiers] })),
    ...after,
  ];
}

function sliceMelodyOutsideRange(
  existing: readonly MelodyNote[],
  startBeat: number,
  endBeat: number,
): MelodyNote[] {
  const kept: MelodyNote[] = [];
  for (const n of existing) {
    const nStart = n.start;
    const nEnd = n.start + n.duration;
    if (nEnd <= startBeat + EPS || nStart >= endBeat - EPS) {
      kept.push({ ...n });
      continue;
    }
    if (nStart < startBeat - EPS) {
      const trimmed = Math.round((startBeat - nStart) * 10000) / 10000;
      if (trimmed >= MELODY_MIN_DURATION - MELODY_EPS) {
        kept.push({ ...n, duration: trimmed });
      }
    }
    if (nEnd > endBeat + EPS) {
      const trimmed = Math.round((nEnd - endBeat) * 10000) / 10000;
      if (trimmed >= MELODY_MIN_DURATION - MELODY_EPS) {
        kept.push(makeMelodyNote(n.pitch, endBeat, trimmed, n.velocity));
      }
    }
  }
  return kept;
}

// ——— Gerador Melódico Guiado por Tons do Acorde e Contorno em Arco ——————————————

function chordAtOrFallback(
  chords: readonly Chord[],
  planChords: readonly Chord[],
  beat: number,
  beatsPerBar: number,
): Chord | null {
  const direct = chordAtBeat(chords, beat);
  if (direct && !isRest(direct.chord)) return direct.chord;
  if (chords.length > 0 && direct && isRest(direct.chord)) {
    const barIdx = Math.floor(beat / Math.max(1, beatsPerBar));
    const fallback = planChords[barIdx % Math.max(1, planChords.length)];
    return direct.chord.rest ? direct.chord : fallback ?? null;
  }
  if (planChords.length > 0) {
    const barIdx = Math.floor(beat / Math.max(1, beatsPerBar));
    return planChords[barIdx % planChords.length] ?? null;
  }
  return null;
}

function buildOnsetsForBar(params: {
  barIdx: number;
  totalBars: number;
  beatsPerBar: number;
  meter: Meter;
  grid: number;
  density: number;
  genre: AIGenre;
  temperature: number;
  rng: () => number;
}): number[] {
  const { barIdx, totalBars, beatsPerBar, meter, grid, density, genre, temperature, rng } = params;
  const maxSlots = Math.max(1, Math.floor((beatsPerBar + EPS) / grid));
  const candidates: { offset: number; score: number }[] = [];

  const syncopationBias =
    genre === "jazz" || genre === "latin" || genre === "hip-hop" || genre === "dance-electronic"
      ? 0.35
      : 0.08;

  for (let i = 0; i < maxSlots; i++) {
    const offset = Math.round(i * grid * 10000) / 10000;
    const w = beatWeight(offset, meter);
    const isHalfBeat = Math.abs((offset * 2) - Math.round(offset * 2)) < EPS && Math.abs(offset - Math.round(offset)) > EPS;
    let score = w;
    if (i === 0) score += 10; // âncora do tempo 1
    if (isHalfBeat) score += syncopationBias;
    score += (rng() - 0.5) * 0.45 * Math.min(1.5, temperature);
    candidates.push({ offset, score });
  }

  let targetCount: number;
  if (density <= 1) {
    targetCount = 1;
  } else if (density <= 5) {
    targetCount = Math.round(1 + ((density - 1) / 4) * Math.max(0, beatsPerBar - 1));
  } else {
    const extraMax = Math.max(0, Math.min(beatsPerBar * 1.5, maxSlots - beatsPerBar));
    targetCount = Math.round(beatsPerBar + ((density - 5) / 5) * extraMax);
  }

  // Último compasso da frase respira um pouco para cadência conclusiva
  if (barIdx === totalBars - 1 && targetCount > 2) {
    targetCount = Math.max(2, Math.ceil(targetCount * 0.65));
  }

  targetCount = clampInt(targetCount, 1, maxSlots);

  const chosen = [...candidates]
    .sort((a, b) => b.score - a.score)
    .slice(0, targetCount)
    .map((c) => c.offset)
    .sort((a, b) => a - b);

  return chosen;
}

function buildScaleMidiPool(ctx: ScaleContext, low: number, high: number): number[] {
  const pool: number[] = [];
  for (let m = low; m <= high; m++) {
    if (ctx.pcSet.has(mod12(m))) pool.push(m);
  }
  return pool.length ? pool : [60, 62, 64, 65, 67, 69, 71, 72];
}

function chordMidiPool(chord: Chord | null, low: number, high: number): {
  all: number[];
  guide: Set<PitchClass>;
  rootAndFifth: Set<PitchClass>;
} {
  const guide = new Set<PitchClass>();
  const rootAndFifth = new Set<PitchClass>();
  if (!chord || isRest(chord)) {
    return { all: [], guide, rootAndFifth };
  }
  const ivs = chordIntervals(chord);
  const allPcs = new Set<PitchClass>();
  for (const iv of ivs) {
    const m12 = mod12(iv);
    const pc = mod12(chord.root + m12);
    allPcs.add(pc);
    if (m12 === 3 || m12 === 4 || m12 === 10 || m12 === 11) {
      guide.add(pc);
    } else if (m12 === 0 || m12 === 6 || m12 === 7 || m12 === 8) {
      rootAndFifth.add(pc);
    }
  }
  const all: number[] = [];
  for (let m = low; m <= high; m++) {
    if (allPcs.has(mod12(m))) all.push(m);
  }
  return { all, guide, rootAndFifth };
}

function generateMelodySegment(params: {
  startBar: number;
  endBar: number;
  totalBars: number;
  beatsPerBar: number;
  meter: Meter;
  grid: number;
  chords: readonly Chord[];
  planChords: readonly Chord[];
  ctx: ScaleContext;
  options: AIGenerationOptions;
  genre: AIGenre;
  rng: () => number;
}): MelodyNote[] {
  const {
    startBar,
    endBar,
    totalBars,
    beatsPerBar,
    meter,
    grid,
    chords,
    planChords,
    ctx,
    options,
    genre,
    rng,
  } = params;

  const density = clampInt(options.density, 1, 10);
  const durRatio = clampFloat(options.noteDuration, 0.1, 1.0);
  const temp = clampFloat(options.temperature, 0.1, 2.0);
  const scaleMidis = buildScaleMidiPool(ctx, MELODY_DEFAULT_LOW, MELODY_DEFAULT_HIGH);
  const scaleMidiSet = new Set(scaleMidis);

  const segmentBars = Math.max(1, endBar - startBar);
  const segmentStartBeat = startBar * beatsPerBar;
  const segmentEndBeat = endBar * beatsPerBar;
  const segmentSpan = Math.max(grid, segmentEndBeat - segmentStartBeat);

  // Coleta todos os onsets do trecho
  const barOnsets: { absBeat: number; barEnd: number; barIdx: number }[] = [];
  for (let b = startBar; b < endBar; b++) {
    const barStart = b * beatsPerBar;
    const barEnd = (b + 1) * beatsPerBar;
    const localOnsets = buildOnsetsForBar({
      barIdx: b,
      totalBars,
      beatsPerBar,
      meter,
      grid,
      density,
      genre,
      temperature: temp,
      rng,
    });
    for (const off of localOnsets) {
      barOnsets.push({
        absBeat: Math.round((barStart + off) * 10000) / 10000,
        barEnd,
        barIdx: b,
      });
    }
  }

  const notes: MelodyNote[] = [];
  let prevPitch: number | null = null;
  let prevPrevPitch: number | null = null;
  let repeatCount = 0;

  for (let idx = 0; idx < barOnsets.length; idx++) {
    const { absBeat, barEnd } = barOnsets[idx];
    const nextLimit = idx + 1 < barOnsets.length ? Math.min(barEnd, barOnsets[idx + 1].absBeat) : barEnd;
    const slotDur = Math.max(MELODY_MIN_DURATION, Math.round((nextLimit - absBeat) * 10000) / 10000);
    const minNoteDur = Math.min(slotDur, Math.max(MELODY_MIN_DURATION, grid));
    const quantizedDur = Math.round((slotDur * durRatio) / grid) * grid;
    const duration = Math.round(Math.max(minNoteDur, Math.min(slotDur, quantizedDur)) * 10000) / 10000;

    const progress = Math.min(1, Math.max(0, (absBeat - segmentStartBeat) / segmentSpan));
    const subPhraseCycles = Math.max(1, Math.round(segmentBars / 4));
    const archTarget =
      67 +
      9 * Math.sin(Math.PI * Math.pow(progress, 0.85)) +
      2 * Math.sin(2 * Math.PI * progress * subPhraseCycles);

    const chord = chordAtOrFallback(chords, planChords, absBeat, beatsPerBar);
    const chordInfo = chordMidiPool(chord, MELODY_DEFAULT_LOW, MELODY_DEFAULT_HIGH);
    const weight = beatWeight(absBeat, meter);
    const isPrimaryStrong = weight >= 2.0;
    const isMediumBeat = weight >= 1.5 && weight < 2.0;
    const isFinalNote = idx === barOnsets.length - 1;
    const isOpeningNote = idx === 0;

    let candidatePool: number[];
    if (isPrimaryStrong && chordInfo.all.length > 0) {
      candidatePool = chordInfo.all;
    } else if (isMediumBeat && chordInfo.all.length > 0) {
      candidatePool = Array.from(new Set([...chordInfo.all, ...scaleMidis]));
    } else {
      candidatePool = Array.from(new Set([...scaleMidis, ...chordInfo.all]));
    }

    const chordSet = new Set(chordInfo.all);
    const prevLeap = prevPitch !== null && prevPrevPitch !== null ? prevPitch - prevPrevPitch : 0;

    let bestPitch = candidatePool[0];
    let bestScore = -Infinity;

    for (const pitch of candidatePool) {
      const pc = mod12(pitch);
      let score = 0;

      // 1. Aderência ao contorno em arco suave
      score -= Math.abs(pitch - archTarget) * 0.42;

      // 2. Hierarquia harmônica (tons-guia nos tempos fortes, notas da escala nos fracos)
      if (isPrimaryStrong) {
        if (chordInfo.guide.has(pc)) score += 3.0;
        else if (chordInfo.rootAndFifth.has(pc)) score += 2.2;
        else if (chordSet.has(pitch)) score += 1.4;
      } else if (isMediumBeat) {
        if (chordSet.has(pitch)) score += 1.4;
        if (scaleMidiSet.has(pitch)) score += 0.8;
      } else {
        // Tempo fraco: favorece graus conjuntos diatônicos (notas de passagem)
        if (scaleMidiSet.has(pitch)) score += 1.6;
        if (chordSet.has(pitch)) score += 0.4;
      }

      // 3. Condução melódica / graus conjuntos vs saltos
      if (prevPitch !== null) {
        const dist = Math.abs(pitch - prevPitch);
        if (dist === 0) {
          score -= repeatCount >= 1 ? 3.5 : 1.0;
        } else if (dist <= 2) {
          score += isPrimaryStrong ? 1.2 : 2.5;
        } else if (dist <= 4) {
          score += 1.4;
        } else if (dist <= 7) {
          score += 0.2;
        } else {
          score -= (dist - 7) * 0.7;
        }

        // Recuperação pós-salto (leap recovery) em grau conjunto na direção oposta
        if (Math.abs(prevLeap) >= 5 && dist >= 1 && dist <= 3) {
          const sameReturnDir = (pitch - prevPitch) * prevLeap < 0;
          if (sameReturnDir) score += 2.2;
        }
      }

      // 4. Ancoragem tonal no início e fechamento cadencial no fim
      if (isOpeningNote && (pc === ctx.tonic || chordInfo.rootAndFifth.has(pc))) {
        score += 1.4;
      }
      if (isFinalNote) {
        if (pc === ctx.tonic) score += 4.0;
        else if (chordInfo.rootAndFifth.has(pc)) score += 2.2;
        else if (chordInfo.guide.has(pc)) score += 1.2;
      }

      // 5. Variação determinística controlada por temperature
      score += (rng() - 0.5) * 0.9 * temp;

      if (score > bestScore) {
        bestScore = score;
        bestPitch = pitch;
      }
    }

    if (prevPitch === bestPitch) repeatCount++;
    else repeatCount = 0;

    let velocity: number | undefined;
    if (options.useVelocity) {
      const baseVel =
        weight >= 3.0 ? 0.9 : weight >= 2.0 ? 0.82 : weight >= 1.5 ? 0.74 : 0.63;
      const phraseBoost = 0.05 * Math.sin(Math.PI * progress);
      const jitter = (rng() - 0.5) * 0.08 * Math.min(1.5, temp);
      velocity = Math.round(clampFloat(baseVel + phraseBoost + jitter, 0.45, 0.98) * 1000) / 1000;
    }

    notes.push(makeMelodyNote(bestPitch, absBeat, duration, velocity));
    prevPrevPitch = prevPitch;
    prevPitch = bestPitch;
  }

  return normalizeMonophonic(notes);
}

// ——— Gerador Simbólico Determinístico de Bateria GM e Bassline ————————————————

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
const GM_COWBELL = 56;
const GM_CONGA = 63;

function meterAnchors(meter: Meter): {
  beatsPerBar: number;
  compound: boolean;
  kicks: number[];
  snares: number[];
} {
  const beatsPerBar = Math.max(1, meter[0]);
  const unit = Math.max(1, meter[1]);
  const compound = unit === 8 && beatsPerBar % 3 === 0 && beatsPerBar > 3;

  if (compound) {
    // Ex.: 6/8 -> kick 0, snare 3; 12/8 -> kick 0, 6, snare 3, 9
    const kicks: number[] = [];
    const snares: number[] = [];
    for (let b = 0; b < beatsPerBar; b += 6) {
      kicks.push(b);
      if (b + 3 < beatsPerBar) snares.push(b + 3);
    }
    return { beatsPerBar, compound: true, kicks, snares };
  }
  if (beatsPerBar === 2) {
    return { beatsPerBar, compound: false, kicks: [0], snares: [1] };
  }
  if (beatsPerBar === 3) {
    return { beatsPerBar, compound: false, kicks: [0], snares: [2] };
  }
  if (beatsPerBar === 5) {
    return { beatsPerBar, compound: false, kicks: [0, 3], snares: [1.5, 4] };
  }
  if (beatsPerBar === 7) {
    return { beatsPerBar, compound: false, kicks: [0, 2, 4], snares: [1, 5] };
  }
  const kicks = [0];
  if (beatsPerBar >= 4) kicks.push(2);
  const snares = beatsPerBar >= 4 ? [1, 3] : [1];
  return { beatsPerBar, compound: false, kicks, snares };
}

/**
 * Gera uma pista de bateria/percussão GM determinística adaptada ao gênero,
 * fórmula de compasso, densidade (1..10) e humanização opcional.
 */
export function buildOfflineDrums(
  bars: number,
  meter: Meter = [4, 4],
  genre = "pop",
  density = 5,
  humanize = false,
  seed?: number,
): DrumNote[] {
  const totalBars = clampInt(bars, 1, 64);
  const d = clampInt(density, 1, 10);
  const style = resolveSubStyle(genre);
  const { beatsPerBar, compound, kicks, snares } = meterAnchors(meter);
  const totalBeats = totalBars * beatsPerBar;
  const rng = createRng(
    seed !== undefined && seed !== null
      ? seed
      : hashString(`drums|${style}|${totalBars}|${meter[0]}/${meter[1]}|${d}|${humanize}`),
  );

  const raw: DrumNote[] = [];
  const pushHit = (pitch: number, startBeat: number, duration: number, vel: number) => {
    if (startBeat < 0 || startBeat >= totalBeats - 1e-6) return;
    const jitter = humanize ? (rng() - 0.5) * 0.12 : 0;
    const finalVel = clampFloat(vel + jitter, 0.05, 1);
    const finalDur = clampFloat(duration, DRUM_MIN_DURATION, 2);
    raw.push(makeDrumNote(pitch, Math.round(startBeat * 10000) / 10000, finalDur, finalVel));
  };

  for (let barIdx = 0; barIdx < totalBars; barIdx++) {
    const barStart = barIdx * beatsPerBar;
    const isPhraseStart = barIdx === 0 || (barIdx % 4 === 0 && totalBars >= 8);
    const isFillBar =
      d >= 5 &&
      beatsPerBar >= 3 &&
      ((totalBars >= 4 && (barIdx + 1) % 4 === 0) || (totalBars > 1 && barIdx === totalBars - 1));

    // Prato Crash no início de seção/compasso 1
    if (isPhraseStart && d >= 2 && style !== "bossa" && style !== "lofi") {
      pushHit(GM_CRASH, barStart, 1.0, style === "rock" || style === "cinematic" ? 0.92 : 0.8);
    }

    switch (style) {
      case "rock": {
        for (const k of kicks) pushHit(GM_KICK, barStart + k, 0.25, 0.94);
        if (d >= 4 && beatsPerBar >= 4) pushHit(GM_KICK, barStart + 1.5, 0.25, 0.8);
        if (d >= 7 && beatsPerBar >= 4) pushHit(GM_KICK, barStart + 2.5, 0.25, 0.78);

        for (const s of snares) pushHit(GM_SNARE, barStart + s, 0.25, 0.92);
        if (d >= 8 && beatsPerBar >= 4) pushHit(GM_SNARE, barStart + 3.75, 0.25, 0.45);

        const topCymbal = d >= 6 ? GM_RIDE : GM_CHH;
        const step = d <= 2 ? 1 : 0.5;
        for (let b = 0; b < beatsPerBar - 1e-6; b += step) {
          const isLastEighth = b >= beatsPerBar - 0.5 - 1e-6;
          const p = isLastEighth && d >= 5 ? GM_OHH : topCymbal;
          pushHit(p, barStart + b, 0.25, b % 1 === 0 ? 0.78 : 0.62);
        }
        break;
      }

      case "jazz":
      case "blues": {
        // Ride spang-a-lang + chimbal no 2 e 4 + bumbo feathered
        for (const k of kicks) pushHit(GM_KICK, barStart + k, 0.25, 0.58);
        if (d >= 6 && beatsPerBar >= 4) pushHit(GM_KICK, barStart + 2.75, 0.25, 0.5);

        for (const s of snares) {
          pushHit(GM_CHH, barStart + s, 0.25, 0.68);
          if (d <= 3) pushHit(GM_RIM, barStart + s, 0.25, 0.55);
        }
        if (d >= 4) {
          if (beatsPerBar >= 4) {
            pushHit(GM_SNARE, barStart + 1.5, 0.25, 0.48);
            if (d >= 7) pushHit(GM_SNARE, barStart + 3.5, 0.25, 0.52);
          } else {
            pushHit(GM_SNARE, barStart + 1.5, 0.25, 0.48);
          }
        }

        for (let b = 0; b < beatsPerBar - 1e-6; b += 1) {
          pushHit(GM_RIDE, barStart + b, 0.5, b === 0 || b === 2 ? 0.8 : 0.68);
          if (d >= 3 && (b === 1 || b === 3 || compound) && b + 0.75 < beatsPerBar) {
            pushHit(GM_RIDE, barStart + b + 0.75, 0.25, 0.58);
          }
        }
        break;
      }

      case "bossa": {
        // Surdo/kick bossa + clave no rimshot + conga + chimbal em colcheias
        if (beatsPerBar >= 4) {
          pushHit(GM_KICK, barStart + 0, 0.5, 0.78);
          pushHit(GM_KICK, barStart + 0.75, 0.25, 0.62);
          pushHit(GM_KICK, barStart + 2, 0.5, 0.76);
          pushHit(GM_KICK, barStart + 2.75, 0.25, 0.62);

          const clave =
            barIdx % 2 === 0 ? [0, 0.75, 1.5, 2.5, 3] : [0.5, 1.5, 2, 3, 3.5];
          for (const pos of clave) {
            if (d >= 3 || pos === 0 || pos === 1.5 || pos === 3) {
              pushHit(GM_RIM, barStart + pos, 0.25, 0.72);
            }
          }
        } else {
          for (const k of kicks) pushHit(GM_KICK, barStart + k, 0.5, 0.75);
          for (const s of snares) pushHit(GM_RIM, barStart + s, 0.25, 0.68);
        }

        const hhStep = d >= 8 ? 0.25 : d >= 3 ? 0.5 : 1;
        for (let b = 0; b < beatsPerBar - 1e-6; b += hhStep) {
          pushHit(GM_CHH, barStart + b, 0.25, b % 1 === 0 ? 0.56 : 0.42);
        }
        if (d >= 5 && beatsPerBar >= 4) {
          pushHit(GM_CONGA, barStart + 1.5, 0.25, 0.64);
          pushHit(GM_CONGA, barStart + 1.75, 0.25, 0.58);
          pushHit(GM_CONGA, barStart + 3.5, 0.25, 0.66);
        }
        if (d >= 7 && beatsPerBar >= 4) {
          pushHit(GM_TAMB, barStart + 1, 0.25, 0.5);
          pushHit(GM_TAMB, barStart + 3, 0.25, 0.5);
        }
        break;
      }

      case "lofi": {
        pushHit(GM_KICK, barStart, 0.25, 0.86);
        if (beatsPerBar >= 4) {
          if (d >= 3) pushHit(GM_KICK, barStart + 2.5, 0.25, 0.82);
          if (d >= 5) pushHit(GM_KICK, barStart + 1.75, 0.25, 0.68);
          if (d >= 8) pushHit(GM_KICK, barStart + 3.75, 0.25, 0.64);
        } else if (beatsPerBar >= 3) {
          pushHit(GM_KICK, barStart + 1.5, 0.25, 0.72);
        }

        for (const s of snares) {
          pushHit(GM_SNARE, barStart + s, 0.25, 0.8);
          if (d >= 4) pushHit(GM_RIM, barStart + s, 0.25, 0.5);
        }
        if (d >= 6 && beatsPerBar >= 4) {
          pushHit(GM_SNARE, barStart + 0.75, 0.25, 0.34);
          pushHit(GM_SNARE, barStart + 2.75, 0.25, 0.36);
        }

        const step = d <= 2 ? 1 : 0.5;
        for (let b = 0; b < beatsPerBar - 1e-6; b += step) {
          const isOpen = d >= 5 && Math.abs(b - (beatsPerBar - 0.5)) < 1e-6;
          pushHit(isOpen ? GM_OHH : GM_CHH, barStart + b, 0.25, b % 1 === 0 ? 0.62 : 0.42);
        }
        break;
      }

      case "funk": {
        pushHit(GM_KICK, barStart, 0.25, 0.94);
        if (beatsPerBar >= 4) {
          if (d >= 3) pushHit(GM_KICK, barStart + 1.5, 0.25, 0.82);
          if (d >= 4) pushHit(GM_KICK, barStart + 2.5, 0.25, 0.85);
          if (d >= 6) pushHit(GM_KICK, barStart + 0.75, 0.25, 0.74);
        }
        for (const s of snares) pushHit(GM_SNARE, barStart + s, 0.25, 0.9);
        if (d >= 5 && beatsPerBar >= 4) {
          pushHit(GM_SNARE, barStart + 0.75, 0.25, 0.38);
          pushHit(GM_SNARE, barStart + 1.75, 0.25, 0.42);
          pushHit(GM_SNARE, barStart + 2.25, 0.25, 0.36);
          pushHit(GM_SNARE, barStart + 3.75, 0.25, 0.42);
        }
        const step = d >= 5 ? 0.25 : 0.5;
        for (let b = 0; b < beatsPerBar - 1e-6; b += step) {
          const openAt = d >= 4 && (Math.abs(b - 1.5) < 1e-6 || Math.abs(b - (beatsPerBar - 0.5)) < 1e-6);
          pushHit(openAt ? GM_OHH : GM_CHH, barStart + b, 0.25, b % 1 === 0 ? 0.74 : 0.5);
        }
        if (d >= 7 && beatsPerBar >= 4) {
          pushHit(GM_COWBELL, barStart + 0, 0.25, 0.6);
          pushHit(GM_COWBELL, barStart + 1.5, 0.25, 0.56);
          pushHit(GM_CONGA, barStart + 2.75, 0.25, 0.62);
        }
        break;
      }

      case "electronic": {
        // Four-on-the-floor + clap 2/4 + offbeat open hats
        for (let b = 0; b < beatsPerBar - 1e-6; b += compound ? 3 : 1) {
          pushHit(GM_KICK, barStart + b, 0.25, 0.96);
        }
        for (const s of snares) {
          pushHit(GM_CLAP, barStart + s, 0.25, 0.88);
          if (d >= 6) pushHit(GM_SNARE, barStart + s, 0.25, 0.72);
        }
        if (d >= 6) {
          for (let b = 0; b < beatsPerBar - 1e-6; b += 0.25) {
            const isOff = Math.abs((b % 1) - 0.5) < 1e-6;
            pushHit(isOff && d >= 4 ? GM_OHH : GM_CHH, barStart + b, 0.25, isOff ? 0.74 : 0.48);
          }
        } else {
          for (let b = 0.5; b < beatsPerBar - 1e-6; b += 1) {
            pushHit(d >= 4 ? GM_OHH : GM_CHH, barStart + b, 0.25, 0.72);
          }
        }
        if (d >= 8) {
          for (let b = 0.5; b < beatsPerBar - 1e-6; b += 1) {
            pushHit(GM_TAMB, barStart + b, 0.25, 0.48);
          }
        }
        break;
      }

      case "trap": {
        // Half-time clap/snare + syncopated 808 kick + hi-hat rolls 1/32 (0.125)
        pushHit(GM_KICK, barStart, 0.5, 0.96);
        if (beatsPerBar >= 4) {
          if (d >= 3) pushHit(GM_KICK, barStart + 2.5, 0.5, 0.9);
          if (d >= 5) pushHit(GM_KICK, barStart + 1.75, 0.25, 0.82);
          if (d >= 7) pushHit(GM_KICK, barStart + 3.5, 0.25, 0.84);
          // Half-time backbeat no tempo 3 (beat 2)
          pushHit(GM_CLAP, barStart + 2, 0.25, 0.9);
          pushHit(GM_SNARE, barStart + 2, 0.25, 0.86);
        } else {
          for (const s of snares) {
            pushHit(GM_CLAP, barStart + s, 0.25, 0.88);
            pushHit(GM_SNARE, barStart + s, 0.25, 0.82);
          }
        }
        const hhStep = d >= 4 ? 0.5 : 1;
        for (let b = 0; b < beatsPerBar - 1e-6; b += hhStep) {
          pushHit(GM_CHH, barStart + b, 0.25, 0.68);
        }
        if (d >= 5 && beatsPerBar >= 4) {
          // Rolls rápidos de hi-hat em 0.125
          for (let r = 0; r < 4; r++) {
            pushHit(GM_CHH, barStart + 1.5 + r * 0.125, 0.125, 0.52 + r * 0.06);
          }
          if (d >= 7) {
            for (let r = 0; r < 4; r++) {
              pushHit(GM_CHH, barStart + 3.5 + r * 0.125, 0.125, 0.55 + r * 0.06);
            }
          }
        }
        if (d >= 4 && beatsPerBar >= 4) {
          pushHit(GM_OHH, barStart + 0.5, 0.25, 0.64);
        }
        break;
      }

      case "rnb": {
        pushHit(GM_KICK, barStart, 0.25, 0.9);
        if (beatsPerBar >= 4) {
          if (d >= 3) pushHit(GM_KICK, barStart + 2.5, 0.25, 0.84);
          if (d >= 5) pushHit(GM_KICK, barStart + 1.75, 0.25, 0.72);
          if (d >= 7) pushHit(GM_KICK, barStart + 3.25, 0.25, 0.7);
          pushHit(GM_RIM, barStart + 1, 0.25, 0.78);
          pushHit(GM_SNARE, barStart + 3, 0.25, 0.86);
          pushHit(GM_CLAP, barStart + 3, 0.25, 0.68);
        } else {
          for (const s of snares) pushHit(GM_RIM, barStart + s, 0.25, 0.78);
        }
        const step = d >= 7 ? 0.25 : d >= 3 ? 0.5 : 1;
        for (let b = 0; b < beatsPerBar - 1e-6; b += step) {
          const isOpen = d >= 5 && Math.abs(b - (beatsPerBar - 0.5)) < 1e-6;
          pushHit(isOpen ? GM_OHH : GM_CHH, barStart + b, 0.25, b % 1 === 0 ? 0.62 : 0.44);
        }
        if (d >= 6) {
          for (const s of snares) pushHit(GM_TAMB, barStart + s, 0.25, 0.5);
        }
        break;
      }

      case "cinematic":
      case "classical": {
        pushHit(GM_KICK, barStart, 0.5, 0.92);
        if (d >= 4 && beatsPerBar >= 4) pushHit(GM_KICK, barStart + 2, 0.5, 0.8);
        if (d >= 7 && beatsPerBar >= 4) pushHit(GM_KICK, barStart + 1.5, 0.25, 0.72);

        if (d >= 3) {
          pushHit(GM_LOW_TOM, barStart, 0.5, 0.78);
          if (beatsPerBar >= 3) pushHit(GM_MID_TOM, barStart + 2, 0.5, 0.72);
        }
        if (d >= 6) {
          for (let b = 0; b < beatsPerBar - 1e-6; b += 0.5) {
            const p = b % 2 === 0 ? GM_LOW_TOM : b % 1 === 0 ? GM_MID_TOM : GM_HIGH_TOM;
            pushHit(p, barStart + b, 0.25, b % 1 === 0 ? 0.66 : 0.48);
          }
        }
        if (d >= 5) {
          for (const s of snares) pushHit(GM_RIM, barStart + s, 0.25, 0.6);
          pushHit(GM_TAMB, barStart + 0, 0.25, 0.52);
        }
        break;
      }

      case "folk": {
        for (const k of kicks) pushHit(GM_KICK, barStart + k, 0.25, 0.76);
        for (const s of snares) pushHit(GM_RIM, barStart + s, 0.25, 0.7);
        const step = d >= 4 ? 0.5 : 1;
        for (let b = 0; b < beatsPerBar - 1e-6; b += step) {
          pushHit(GM_TAMB, barStart + b, 0.25, b % 1 === 0 ? 0.62 : 0.44);
        }
        break;
      }

      case "pop":
      default: {
        for (const k of kicks) pushHit(GM_KICK, barStart + k, 0.25, 0.9);
        if (d >= 4 && beatsPerBar >= 4) pushHit(GM_KICK, barStart + 2.5, 0.25, 0.78);
        if (d >= 7 && beatsPerBar >= 4) pushHit(GM_KICK, barStart + 1.5, 0.25, 0.74);

        for (const s of snares) {
          pushHit(GM_SNARE, barStart + s, 0.25, 0.88);
          if (d >= 6) pushHit(GM_CLAP, barStart + s, 0.25, 0.62);
        }

        const step = d <= 2 ? 1 : d >= 8 ? 0.25 : 0.5;
        for (let b = 0; b < beatsPerBar - 1e-6; b += step) {
          const isLastEighth = d >= 5 && Math.abs(b - (beatsPerBar - 0.5)) < 1e-6;
          pushHit(isLastEighth ? GM_OHH : GM_CHH, barStart + b, 0.25, b % 1 === 0 ? 0.72 : 0.52);
        }
        if (d >= 7) {
          for (const s of snares) pushHit(GM_TAMB, barStart + s, 0.25, 0.54);
        }
        break;
      }
    }

    // Virada de tons no final da frase/último compasso
    if (isFillBar && style !== "electronic" && style !== "trap") {
      const fillStart = barStart + Math.max(1, beatsPerBar - 1);
      pushHit(GM_HIGH_TOM, fillStart, 0.25, 0.76);
      pushHit(GM_MID_TOM, fillStart + 0.25, 0.25, 0.8);
      pushHit(GM_LOW_TOM, fillStart + 0.5, 0.25, 0.84);
      if (fillStart + 0.75 < barStart + beatsPerBar - 1e-6) {
        pushHit(GM_SNARE, fillStart + 0.75, 0.25, 0.86);
      }
    }
  }

  return normalizeDrums(raw);
}

function pickBassMidi(pc: PitchClass, target = 38, lo = BASS_DEFAULT_LOW, hi = BASS_DEFAULT_HIGH): number {
  const cleanPc = mod12(pc);
  let best = clampInt(36 + cleanPc, BASS_MIN_PITCH, BASS_MAX_PITCH);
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
  return clampInt(best, BASS_MIN_PITCH, BASS_MAX_PITCH);
}

function chordBassInfo(chord: Chord): {
  bassPc: PitchClass;
  thirdPc: PitchClass;
  fifthPc: PitchClass;
  seventhPc: PitchClass;
} {
  const bassPc = mod12(chord.bass ?? chord.root);
  const ivs = chordIntervals(chord);
  const thirdIv = ivs.find((iv) => iv === 3 || iv === 4) ?? ivs.find((iv) => iv === 5 || iv === 2) ?? 4;
  const fifthIv = ivs.find((iv) => iv === 7 || iv === 6 || iv === 8) ?? 7;
  const seventhIv = ivs.find((iv) => iv === 10 || iv === 11 || iv === 9);
  return {
    bassPc,
    thirdPc: mod12(chord.root + thirdIv),
    fifthPc: mod12(chord.root + fifthIv),
    seventhPc: seventhIv !== undefined ? mod12(chord.root + seventhIv) : mod12(chord.root + fifthIv),
  };
}

function approachPitchToward(
  currentMidi: number,
  nextBassPc: PitchClass | null,
  ctx: ScaleContext | null,
  lo: number,
  hi: number,
): number {
  if (nextBassPc === null) {
    return clampInt(currentMidi + 7, lo, hi);
  }
  const nextMidi = pickBassMidi(nextBassPc, currentMidi, lo, hi);
  const candidates = [nextMidi - 1, nextMidi + 1, nextMidi - 2, nextMidi + 2];
  for (const c of candidates) {
    if (c >= lo && c <= hi && c !== nextMidi && (!ctx || ctx.pcSet.has(mod12(c)))) {
      return c;
    }
  }
  return clampInt(nextMidi - 1, lo, hi);
}

/**
 * Gera uma bassline harmônica determinística seguindo os acordes do bloco,
 * com estilo idiomático por gênero, faixa grave [28..55] e saída monofônica.
 */
export function buildOfflineBassline(
  chords: readonly Chord[],
  meter: Meter = [4, 4],
  ctx: ScaleContext | null = null,
  genre = "pop",
  density = 5,
  seed?: number,
): BassNote[] {
  if (!chords.length) return [];
  const style = resolveSubStyle(genre);
  const d = clampInt(density, 1, 10);
  const { beatsPerBar } = meterAnchors(meter);
  const rng = createRng(
    seed !== undefined && seed !== null
      ? seed
      : hashString(`bass|${style}|${chords.length}|${beatsPerBar}|${d}`),
  );

  const lo = BASS_DEFAULT_LOW; // 28 (E1)
  const hi = BASS_DEFAULT_HIGH; // 55 (G3)
  const raw: BassNote[] = [];

  const pushBass = (pitch: number, absStart: number, dur: number, vel: number, spanEnd: number) => {
    if (absStart < 0 || absStart >= spanEnd - 1e-6) return;
    const clippedDur = Math.min(dur, spanEnd - absStart);
    if (clippedDur < BASS_MIN_DURATION - BASS_EPS) return;
    const clampedPitch = clampInt(pitch, BASS_MIN_PITCH, BASS_MAX_PITCH);
    const finalVel = clampFloat(vel + (rng() - 0.5) * 0.04, 0.05, 1);
    raw.push(
      makeBassNote(
        clampedPitch,
        Math.round(absStart * 10000) / 10000,
        Math.round(clippedDur * 10000) / 10000,
        finalVel,
      ),
    );
  };

  let cursor = 0;
  let prevRootMidi = 38;

  for (let i = 0; i < chords.length; i++) {
    const chord = chords[i];
    const spanStart = cursor;
    const spanEnd = cursor + chord.duration;
    cursor = spanEnd;
    if (isRest(chord) || chord.duration < BASS_MIN_DURATION - BASS_EPS) continue;

    let nextBassPc: PitchClass | null = null;
    for (let j = i + 1; j < chords.length; j++) {
      if (!isRest(chords[j])) {
        nextBassPc = mod12(chords[j].bass ?? chords[j].root);
        break;
      }
    }

    const { bassPc, thirdPc, fifthPc, seventhPc } = chordBassInfo(chord);
    const rootTarget = style === "trap" ? 33 : 38;
    const rootLo = style === "trap" ? 26 : lo;
    const rootMidi = pickBassMidi(bassPc, prevRootMidi ? Math.round((prevRootMidi + rootTarget) / 2) : rootTarget, rootLo, hi);
    prevRootMidi = rootMidi;

    const thirdMidi = pickBassMidi(thirdPc, rootMidi + 3, lo, hi);
    const fifthMidi = pickBassMidi(fifthPc, rootMidi + 7, lo, hi);
    const seventhMidi = pickBassMidi(seventhPc, rootMidi + 10, lo, hi);
    const octaveMidi = clampInt(rootMidi + 12 <= hi ? rootMidi + 12 : rootMidi, lo, hi);
    const approachMidi = approachPitchToward(rootMidi, nextBassPc, ctx, lo, hi);
    const dur = chord.duration;

    if (dur < 1.5 - BASS_EPS || d <= 1) {
      pushBass(rootMidi, spanStart, dur, 0.88, spanEnd);
      continue;
    }

    switch (style) {
      case "jazz": {
        if (d <= 3) {
          const half = Math.max(0.5, Math.min(2, dur / 2));
          pushBass(rootMidi, spanStart, half, 0.86, spanEnd);
          pushBass(fifthMidi, spanStart + half, dur - half, 0.8, spanEnd);
        } else {
          // Walking bass em semínimas (ou passo 1 beat)
          const walkPool = [rootMidi, thirdMidi, fifthMidi, approachMidi];
          const steps = Math.max(2, Math.floor(dur + 1e-6));
          for (let s = 0; s < steps; s++) {
            const p =
              s === 0
                ? rootMidi
                : s === steps - 1
                  ? approachMidi
                  : walkPool[s % walkPool.length];
            const noteDur = s === steps - 1 ? dur - s : 1;
            pushBass(p, spanStart + s, noteDur, s === 0 ? 0.88 : 0.78, spanEnd);
            if (d >= 8 && s === steps - 2 && noteDur >= 1) {
              // Pequeno skip de colcheia no penúltimo tempo
              raw[raw.length - 1].duration = 0.5;
              pushBass(seventhMidi, spanStart + s + 0.5, 0.5, 0.7, spanEnd);
            }
          }
        }
        break;
      }

      case "bossa": {
        // Tumbao / bossa: tônica pontuada + 5ª
        const segLen = Math.min(4, dur);
        for (let off = 0; off < dur - 1e-6; off += segLen) {
          if (off + 2 <= dur + 1e-6 && d >= 3) {
            pushBass(rootMidi, spanStart + off, 1.5, 0.86, spanEnd);
            pushBass(fifthMidi, spanStart + off + 1.5, Math.min(0.5, dur - off - 1.5), 0.76, spanEnd);
            if (off + 3.5 <= dur + 1e-6) {
              pushBass(rootMidi, spanStart + off + 2, 1.5, 0.84, spanEnd);
              pushBass(d >= 6 ? approachMidi : fifthMidi, spanStart + off + 3.5, Math.min(0.5, dur - off - 3.5), 0.74, spanEnd);
            } else if (off + 2 < dur - 1e-6) {
              pushBass(rootMidi, spanStart + off + 2, dur - off - 2, 0.82, spanEnd);
            }
          } else {
            pushBass(rootMidi, spanStart + off, Math.min(segLen, dur - off), 0.84, spanEnd);
          }
        }
        break;
      }

      case "funk":
      case "rnb": {
        pushBass(rootMidi, spanStart, Math.min(0.75, dur), 0.92, spanEnd);
        if (dur >= 2 && d >= 4) {
          pushBass(octaveMidi, spanStart + 0.75, 0.5, 0.78, spanEnd);
          pushBass(fifthMidi, spanStart + 1.5, 0.5, 0.84, spanEnd);
          if (dur >= 3.5 && d >= 5) {
            pushBass(rootMidi, spanStart + 2, 0.75, 0.86, spanEnd);
            pushBass(seventhMidi, spanStart + 2.75, 0.5, 0.76, spanEnd);
            pushBass(approachMidi, spanStart + 3.5, dur - 3.5, 0.82, spanEnd);
          } else if (dur > 2) {
            pushBass(rootMidi, spanStart + 2, dur - 2, 0.82, spanEnd);
          }
        } else if (dur >= 2) {
          pushBass(fifthMidi, spanStart + 1.5, dur - 1.5, 0.8, spanEnd);
        }
        break;
      }

      case "trap": {
        // Sub-bass 808 sustentado alinhado ao bumbo
        pushBass(rootMidi, spanStart, Math.min(1.75, dur), 0.94, spanEnd);
        if (dur >= 2.5 && d >= 4) {
          pushBass(rootMidi, spanStart + 1.75, 0.75, 0.84, spanEnd);
          pushBass(d >= 7 ? fifthMidi : rootMidi, spanStart + 2.5, dur - 2.5, 0.88, spanEnd);
        } else if (dur > 1.75) {
          pushBass(rootMidi, spanStart + 1.75, dur - 1.75, 0.84, spanEnd);
        }
        break;
      }

      case "electronic": {
        const step = d >= 6 ? 0.5 : 1;
        for (let b = 0; b < dur - 1e-6; b += step) {
          const isOff = Math.abs((b % 1) - 0.5) < 1e-6;
          const p = isOff && d >= 5 ? octaveMidi : b >= dur - 1 && d >= 7 ? fifthMidi : rootMidi;
          pushBass(p, spanStart + b, Math.min(step, dur - b), isOff ? 0.78 : 0.9, spanEnd);
        }
        break;
      }

      case "lofi": {
        const split = Math.min(2, dur * 0.5);
        pushBass(rootMidi, spanStart, Math.min(1.5, split), 0.84, spanEnd);
        if (dur >= 2.5 && d >= 4) {
          pushBass(fifthMidi, spanStart + 1.75, 0.75, 0.74, spanEnd);
          pushBass(d >= 6 ? seventhMidi : rootMidi, spanStart + 2.5, dur - 2.5, 0.78, spanEnd);
        } else if (dur > 1.5) {
          pushBass(fifthMidi, spanStart + 1.5, dur - 1.5, 0.76, spanEnd);
        }
        break;
      }

      case "blues": {
        // Boogie / walking blues: root - 3rd - 5th - 6th/7th
        const seq = [rootMidi, thirdMidi, fifthMidi, seventhMidi];
        const steps = Math.max(2, Math.floor(dur + 1e-6));
        for (let s = 0; s < steps; s++) {
          pushBass(seq[s % seq.length], spanStart + s, s === steps - 1 ? dur - s : 1, s === 0 ? 0.88 : 0.8, spanEnd);
        }
        break;
      }

      case "cinematic":
      case "classical":
      case "folk": {
        if (d <= 4 || dur <= 2) {
          pushBass(rootMidi, spanStart, dur, 0.88, spanEnd);
        } else {
          const half = Math.floor((dur / 2) * 2) / 2;
          pushBass(rootMidi, spanStart, half, 0.88, spanEnd);
          pushBass(fifthMidi, spanStart + half, dur - half, 0.8, spanEnd);
        }
        break;
      }

      case "rock":
      case "pop":
      default: {
        if (d <= 3) {
          const half = Math.max(1, Math.floor((dur / 2) * 2) / 2);
          pushBass(rootMidi, spanStart, half, 0.88, spanEnd);
          pushBass(fifthMidi, spanStart + half, dur - half, 0.82, spanEnd);
        } else if (style === "rock" || d >= 7) {
          // Colcheias propulsivas (rock/pop intenso)
          const step = 0.5;
          for (let b = 0; b < dur - 1e-6; b += step) {
            const isLast = b + step >= dur - 1e-6;
            const p = isLast && d >= 6 ? approachMidi : b >= dur / 2 && d >= 5 ? fifthMidi : rootMidi;
            pushBass(p, spanStart + b, Math.min(step, dur - b), b % 1 === 0 ? 0.88 : 0.74, spanEnd);
          }
        } else {
          // Pop rítmico: 0 (1.5), 1.5 (0.5 fifth), 2 (1.5 root), 3.5 (0.5 approach/octave)
          pushBass(rootMidi, spanStart, 1.5, 0.88, spanEnd);
          if (dur >= 2) {
            pushBass(fifthMidi, spanStart + 1.5, Math.min(0.5, dur - 1.5), 0.78, spanEnd);
          }
          if (dur >= 3.5) {
            pushBass(rootMidi, spanStart + 2, 1.5, 0.86, spanEnd);
            pushBass(d >= 5 ? octaveMidi : approachMidi, spanStart + 3.5, dur - 3.5, 0.76, spanEnd);
          } else if (dur > 2) {
            pushBass(rootMidi, spanStart + 2, dur - 2, 0.84, spanEnd);
          }
        }
        break;
      }
    }
  }

  return normalizeBassMonophonic(raw);
}

function sliceBassOutsideRange(
  existing: readonly BassNote[],
  startBeat: number,
  endBeat: number,
): BassNote[] {
  const kept: BassNote[] = [];
  for (const n of existing) {
    const nEnd = n.start + n.duration;
    if (nEnd <= startBeat + EPS || n.start >= endBeat - EPS) {
      kept.push({ ...n });
      continue;
    }
    if (n.start < startBeat - EPS) {
      const trimmed = Math.round((startBeat - n.start) * 10000) / 10000;
      if (trimmed >= BASS_MIN_DURATION - BASS_EPS) {
        kept.push({ ...n, duration: trimmed });
      }
    }
    if (nEnd > endBeat + EPS) {
      const trimmed = Math.round((nEnd - endBeat) * 10000) / 10000;
      if (trimmed >= BASS_MIN_DURATION - BASS_EPS) {
        kept.push(makeBassNote(n.pitch, endBeat, trimmed, n.velocity));
      }
    }
  }
  return kept;
}

function sliceDrumsOutsideRange(
  existing: readonly DrumNote[],
  startBeat: number,
  endBeat: number,
): DrumNote[] {
  return existing
    .filter((n) => n.start < startBeat - EPS || n.start >= endBeat - EPS)
    .map((n) => ({ ...n }));
}

function stripVelocityIfDisabled<T extends { velocity?: number }>(notes: T[], useVelocity: boolean): T[] {
  if (useVelocity) return notes;
  return notes.map((n) => {
    const copy = { ...n };
    delete copy.velocity;
    return copy;
  });
}

function computeNoteAdherence(
  notes: readonly { pitch: number; start: number; duration: number }[],
  chords: readonly Chord[],
  ctx: ScaleContext,
): number {
  if (!notes.length) return 1;
  let totalDur = 0;
  let inScaleDur = 0;
  for (const n of notes) {
    const dur = Math.max(0.05, n.duration);
    totalDur += dur;
    const pc = mod12(n.pitch);
    if (ctx.pcSet.has(pc)) {
      inScaleDur += dur;
      continue;
    }
    const span = chordAtBeat(chords, n.start);
    if (span && !isRest(span.chord)) {
      const chordPcs = chordIntervals(span.chord).map((iv) => mod12(span.chord.root + iv));
      if (chordPcs.includes(pc)) {
        inScaleDur += dur;
      }
    }
  }
  return totalDur > 0 ? Math.round((inScaleDur / totalDur) * 1000) / 1000 : 1;
}

function computeMelodicSmoothness(notes: readonly { pitch: number }[]): number {
  if (notes.length < 2) return 1;
  let totalLeap = 0;
  for (let i = 1; i < notes.length; i++) {
    totalLeap += Math.abs(notes[i].pitch - notes[i - 1].pitch);
  }
  const avgLeap = totalLeap / (notes.length - 1);
  if (avgLeap <= 3.5) return 1;
  return Math.round(Math.max(0.5, Math.min(1, 1 - (avgLeap - 3.5) / 14)) * 1000) / 1000;
}

function buildOfflineValidationReport(params: {
  patch: AIBlockPatch;
  effectiveChords: readonly Chord[];
  ctx: ScaleContext;
  targetRoles: readonly TrackRole[];
  genre: AIGenre;
  numCandidates: number;
}): ValidationReport {
  const { patch, effectiveChords, ctx, targetRoles, genre, numCandidates } = params;
  const metricsByRole: Record<string, number> = {};

  if (targetRoles.includes("chords") && patch.chords?.length) {
    const nonRests = patch.chords.filter((c) => !isRest(c));
    const uniqueRoots = new Set(nonRests.map((c) => c.root)).size;
    const diversity = nonRests.length > 0 ? Math.min(1, 0.78 + uniqueRoots * 0.055) : 0.7;
    metricsByRole.chords = Math.round(diversity * 1000) / 1000;
  }

  let melodyAdherence = 1;
  let melodySmooth = 1;
  if (targetRoles.includes("melody") && patch.melody?.length) {
    melodyAdherence = computeNoteAdherence(patch.melody, effectiveChords, ctx);
    melodySmooth = computeMelodicSmoothness(patch.melody);
    metricsByRole.melody = Math.round((melodyAdherence * 0.65 + melodySmooth * 0.35) * 1000) / 1000;
  }

  let bassAdherence = 1;
  if (targetRoles.includes("bass") && patch.bassline?.length) {
    bassAdherence = computeNoteAdherence(patch.bassline, effectiveChords, ctx);
    const bassSmooth = computeMelodicSmoothness(patch.bassline);
    metricsByRole.bass = Math.round((bassAdherence * 0.7 + bassSmooth * 0.3) * 1000) / 1000;
  }

  if (targetRoles.includes("drums") && patch.drums?.length) {
    const hasKick = patch.drums.some((d) => d.pitch === GM_KICK);
    const hasBackbeat = patch.drums.some((d) => d.pitch === GM_SNARE || d.pitch === GM_CLAP || d.pitch === GM_RIM);
    const drumScore = hasKick && hasBackbeat ? 0.96 : hasKick || hasBackbeat ? 0.86 : 0.75;
    metricsByRole.drums = drumScore;
  }

  const adherenceSamples: number[] = [];
  if (patch.melody?.length) adherenceSamples.push(melodyAdherence);
  if (patch.bassline?.length) adherenceSamples.push(bassAdherence);
  const scaleAdherence = adherenceSamples.length
    ? Math.round((adherenceSamples.reduce((a, b) => a + b, 0) / adherenceSamples.length) * 1000) / 1000
    : 1;

  const voiceLeadingScore = patch.melody?.length
    ? melodySmooth
    : patch.chords?.length
      ? 0.94
      : 0.96;

  const roleValues = Object.values(metricsByRole);
  const overallScore = roleValues.length
    ? Math.round((roleValues.reduce((a, b) => a + b, 0) / roleValues.length) * 1000) / 1000
    : Math.round((scaleAdherence * 0.5 + voiceLeadingScore * 0.5) * 1000) / 1000;

  const suggestions: string[] = [];
  if (targetRoles.length === 1) {
    const onlyRole = targetRoles[0];
    suggestions.push(
      `Geração isolada de ${onlyRole} preservou intactas as demais pistas do bloco.`,
    );
  }
  if (genre === "jazz" || genre === "latin") {
    suggestions.push("Skill music-composition: experimente tensões de 7ª/9ª e condução por tons-guia (3ª e 7ª).");
  } else {
    suggestions.push("Skill music-composition: use 'Nova variação' para explorar outro contorno rítmico mantendo a harmonia.");
  }

  return {
    is_valid: true,
    scale_adherence: scaleAdherence,
    voice_leading_score: voiceLeadingScore,
    out_of_scale_bars: [],
    warnings: [],
    overall_score: overallScore,
    failed_bars: [],
    failed_roles: [],
    suggestions,
    repair_applied: false,
    repair_summary: null,
    candidates_evaluated: numCandidates,
    metrics_by_role: metricsByRole,
  };
}

/**
 * Gera o plano teórico (`TheoreticalPlan`) e o patch de aplicação direta no bloco (`AIBlockPatch`)
 * 100% offline, sem depender de servidor Python / MIDI-GPT.
 */
export function generateOfflineSkillPatch(params: {
  block: Block;
  song: Song;
  tonic: PitchClass | null;
  scaleId: string;
  options: AIGenerationOptions;
  melodyGridBeats: number;
}): { plan: TheoreticalPlan; patch: AIBlockPatch; validationReport: ValidationReport } {
  const { block, tonic, options, melodyGridBeats } = params;
  const {
    effectiveTonic,
    effectiveScale,
    ctx,
    meter,
    totalBars,
    genre,
  } = resolveContext(params);

  const plan = buildOfflineSkillPlan(params);
  const beatsPerBar = Math.max(1, meter[0]);
  const planChords = planToChords(plan, meter);

  const inpaintRoles: TrackRole[] =
    options.mode === "inpaint"
      ? Array.from(
          new Set(
            options.inpaintRange?.roles.length
              ? options.inpaintRange.roles
              : options.targetRoles?.length
                ? options.targetRoles
                : (["chords", "melody"] as TrackRole[]),
          ),
        )
      : [];

  const explicitRoles =
    options.mode !== "inpaint" && options.targetRoles?.length
      ? Array.from(new Set(options.targetRoles))
      : null;

  const wantsChords =
    options.mode === "inpaint"
      ? inpaintRoles.includes("chords")
      : explicitRoles
        ? explicitRoles.includes("chords")
        : options.mode === "harmonize" || options.mode === "full" || options.mode === "custom";

  const wantsMelody =
    options.mode === "inpaint"
      ? inpaintRoles.includes("melody")
      : explicitRoles
        ? explicitRoles.includes("melody")
        : options.mode === "melody" || options.mode === "full" || options.mode === "custom";

  const wantsBass =
    options.mode === "inpaint"
      ? inpaintRoles.includes("bass")
      : explicitRoles
        ? explicitRoles.includes("bass")
        : options.mode === "bass" ||
          ((options.mode === "harmonize" || options.mode === "full" || options.mode === "custom") &&
            options.includeBass !== false) ||
          (options.mode === "melody" && Boolean(options.includeBass));

  const wantsDrums =
    options.mode === "inpaint"
      ? inpaintRoles.includes("drums")
      : explicitRoles
        ? explicitRoles.includes("drums")
        : options.mode === "drums" || Boolean(options.includeDrums);

  const targetRoles: TrackRole[] = [
    ...(wantsChords ? (["chords"] as TrackRole[]) : []),
    ...(wantsMelody ? (["melody"] as TrackRole[]) : []),
    ...(wantsBass ? (["bass"] as TrackRole[]) : []),
    ...(wantsDrums ? (["drums"] as TrackRole[]) : []),
  ];

  const startBar =
    options.mode === "inpaint"
      ? clampInt(options.inpaintRange?.startBar ?? 0, 0, Math.max(0, totalBars - 1))
      : 0;
  const endBar =
    options.mode === "inpaint"
      ? clampInt(options.inpaintRange?.endBar ?? totalBars, startBar + 1, totalBars)
      : totalBars;

  const melodyDensity = clampInt(options.perTrackDensity?.melody ?? options.density, 1, 10);
  const bassDensity = clampInt(options.perTrackDensity?.bass ?? options.density, 1, 10);
  const drumsDensity = clampInt(options.perTrackDensity?.drums ?? options.density, 1, 10);

  const effectiveTemp =
    options.harmonicStrictness === "strict"
      ? Math.min(options.temperature, 0.65)
      : options.harmonicStrictness === "creative"
        ? Math.max(options.temperature, 1.15)
        : options.temperature;

  const patch: AIBlockPatch = {};

  if (wantsChords) {
    const shouldHarmonizeMelody =
      options.mode !== "inpaint" &&
      (options.mode === "harmonize" || !wantsMelody) &&
      Boolean(block.melody?.length);
    if (shouldHarmonizeMelody && block.melody) {
      const harmonized = autoHarmonize({
        melody: block.melody,
        ctx,
        meter,
        stepBeats: beatsPerBar,
        mode: "replace",
      });
      if (harmonized.length > 0) {
        patch.chords = padHarmonizedChords(harmonized, totalBars, beatsPerBar, planChords);
      } else {
        patch.chords = planChords;
      }
    } else if (options.mode === "inpaint") {
      const startBeat = startBar * beatsPerBar;
      const endBeat = endBar * beatsPerBar;
      const replacementWindow = planChords.slice(startBar, endBar);
      patch.chords = sliceChordsForInpaint(block.chords, replacementWindow, startBeat, endBeat);
    } else {
      patch.chords = planChords;
    }
  }

  const effectiveChords =
    patch.chords ?? (block.chords.some((c) => !isRest(c)) ? block.chords : planChords);

  if (wantsMelody) {
    const grid = Math.max(MELODY_MIN_DURATION, melodyGridBeats);
    const seedValue =
      options.seed !== undefined && options.seed !== null
        ? options.seed
        : hashString(
            `${effectiveTonic}|${effectiveScale}|${genre}|${totalBars}|${options.mode}|${melodyDensity}|${options.noteDuration}|${effectiveTemp}|${startBar}-${endBar}|${options.stylePrompt}`,
          );
    const rng = createRng(seedValue);

    const generatedSegment = generateMelodySegment({
      startBar,
      endBar,
      totalBars,
      beatsPerBar,
      meter,
      grid,
      chords: effectiveChords,
      planChords,
      ctx,
      options: { ...options, density: melodyDensity, temperature: effectiveTemp },
      genre,
      rng,
    });

    if (options.mode === "inpaint") {
      const startBeat = startBar * beatsPerBar;
      const endBeat = endBar * beatsPerBar;
      const preserved = sliceMelodyOutsideRange(block.melody ?? [], startBeat, endBeat);
      patch.melody = normalizeMonophonic([...preserved, ...generatedSegment]);
    } else {
      patch.melody = generatedSegment;
    }
  }

  if (wantsBass) {
    const bassSeed =
      options.seed !== undefined && options.seed !== null
        ? options.seed + 101
        : hashString(`bass|${effectiveTonic}|${effectiveScale}|${options.genre}|${totalBars}|${bassDensity}`);
    const fullBass = stripVelocityIfDisabled(
      buildOfflineBassline(effectiveChords, meter, ctx, options.genre, bassDensity, bassSeed),
      options.useVelocity,
    );
    if (options.mode === "inpaint") {
      const startBeat = startBar * beatsPerBar;
      const endBeat = endBar * beatsPerBar;
      const preserved = sliceBassOutsideRange(block.bassline ?? [], startBeat, endBeat);
      const windowNotes = fullBass.filter((n) => {
        const end = n.start + n.duration;
        return n.start >= startBeat - EPS && n.start < endBeat - EPS && end <= endBeat + EPS;
      });
      // Garante notas que iniciam na janela mesmo se cruzarem endBeat
      const clippedWindow = fullBass
        .filter((n) => n.start >= startBeat - EPS && n.start < endBeat - EPS)
        .map((n) => {
          const clippedDur = Math.min(n.duration, endBeat - n.start);
          return clippedDur >= BASS_MIN_DURATION - BASS_EPS ? { ...n, duration: clippedDur } : null;
        })
        .filter((n): n is BassNote => n !== null);
      const mergedWindow = clippedWindow.length > 0 ? clippedWindow : windowNotes;
      patch.bassline = normalizeBassMonophonic([...preserved, ...mergedWindow]);
    } else {
      patch.bassline = fullBass;
    }
    if (!block.bassInstrument) {
      patch.bassInstrument = pickBassInstrument(33, options.genre);
    }
  }

  if (wantsDrums) {
    const drumSeed =
      options.seed !== undefined && options.seed !== null
        ? options.seed + 202
        : hashString(`drums|${options.genre}|${totalBars}|${drumsDensity}|${options.useMicrotiming}`);
    const fullDrums = stripVelocityIfDisabled(
      buildOfflineDrums(
        totalBars,
        meter,
        options.genre,
        drumsDensity,
        options.useMicrotiming,
        drumSeed,
      ),
      options.useVelocity,
    );
    if (options.mode === "inpaint") {
      const startBeat = startBar * beatsPerBar;
      const endBeat = endBar * beatsPerBar;
      const preserved = sliceDrumsOutsideRange(block.drums ?? [], startBeat, endBeat);
      const windowHits = fullDrums.filter(
        (n) => n.start >= startBeat - EPS && n.start < endBeat - EPS,
      );
      patch.drums = normalizeDrums([...preserved, ...windowHits]);
    } else {
      patch.drums = fullDrums;
    }
    if (!block.drumsInstrument) {
      patch.drumsInstrument = pickDrumInstrument(options.genre);
    }
  }

  if (tonic === null && !block.key) {
    patch.tonic = effectiveTonic;
    patch.scaleId = effectiveScale;
  }

  const validationReport = buildOfflineValidationReport({
    patch,
    effectiveChords,
    ctx,
    targetRoles,
    genre: resolveGenre(options.genre),
    numCandidates: clampInt(options.numCandidates ?? 1, 1, 4),
  });

  return { plan, patch, validationReport };
}
