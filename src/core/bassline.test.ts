import { describe, expect, it } from "vitest";
import {
  BASS_DEFAULT_HIGH,
  BASS_DEFAULT_LOW,
  BASS_MAX_PITCH,
  BASS_MIN_PITCH,
  DEFAULT_BASS_INSTRUMENT,
  DEFAULT_BASS_MIDI_CHANNEL,
  basslineEndBeat,
  makeBassNote,
  normalizeBassMonophonic,
  sliceBasslineForPass,
  snapBasslineToScale,
  transposeBassline,
  upsertBassNote,
} from "./bassline";
import { isRest, makeChord } from "./chords";
import { getScale } from "./scales";
import { blockBeats, expandArrangement, makeSong } from "./song";
import { parseSongFile, sanitizeContent, serializeSongFile, toSongFile } from "../export/json";

describe("makeBassNote e constantes", () => {
  it("limita pitch em [24, 64], início >= 0, duração em [0.25, 64] e velocity em [0.05, 1]", () => {
    expect(BASS_DEFAULT_LOW).toBe(28);
    expect(BASS_DEFAULT_HIGH).toBe(55);
    const low = makeBassNote(10, -4, 0.1, 0);
    expect(low.id.startsWith("bs")).toBe(true);
    expect(low.pitch).toBe(BASS_MIN_PITCH);
    expect(low.start).toBe(0);
    expect(low.duration).toBe(0.25);
    expect(low.velocity).toBe(0.05);

    const high = makeBassNote(90, 2, 120, 2);
    expect(high.pitch).toBe(BASS_MAX_PITCH);
    expect(high.duration).toBe(64);
    expect(high.velocity).toBe(1);

    expect(basslineEndBeat([low, high])).toBe(66);
    expect(basslineEndBeat(undefined)).toBe(0);
  });
});

describe("normalizeBassMonophonic e upsertBassNote", () => {
  it("garante monofonia encurtando nota anterior e descartando nota menor que 0.25", () => {
    const a = { ...makeBassNote(36, 0, 2), id: "b1" };
    const b = { ...makeBassNote(43, 1.5, 1), id: "b2" };
    const res = upsertBassNote([a], b);
    expect(res.map((n) => [n.id, n.start, n.duration])).toEqual([
      ["b1", 0, 1.5],
      ["b2", 1.5, 1],
    ]);

    const c = { ...makeBassNote(40, 0.125, 1), id: "b3" };
    expect(upsertBassNote([a], c).map((n) => n.id)).toEqual(["b3"]);

    const leftToRight = normalizeBassMonophonic([
      { ...makeBassNote(43, 1, 2), id: "n2" },
      { ...makeBassNote(36, 0, 3), id: "n1" },
    ]);
    expect(leftToRight.map((n) => [n.id, n.start, n.duration])).toEqual([
      ["n1", 0, 1],
      ["n2", 1, 2],
    ]);
  });
});

describe("transposeBassline, snapBasslineToScale e sliceBasslineForPass", () => {
  it("transposeBassline transpõe e faz clamp em [BASS_MIN_PITCH, BASS_MAX_PITCH]", () => {
    const notes = [makeBassNote(25, 0, 1), makeBassNote(40, 1, 1), makeBassNote(62, 2, 1)];
    expect(transposeBassline(notes, -5).map((n) => n.pitch)).toEqual([24, 35, 57]);
    expect(transposeBassline(notes, 5).map((n) => n.pitch)).toEqual([30, 45, 64]);
  });

  it("snapBasslineToScale encaixa cada nota na escala dentro de [24, 64]", () => {
    const major = getScale("major");
    // C maior: C(24,36), D(26,38), E(28,40), F(29,41), G(31,43)...
    // C#2 (37) -> empata entre C2(36) e D2(38), desce para 36; F#2(42) -> empata entre F2(41) e G2(43), desce para 41.
    const notes = [makeBassNote(37, 0, 1), makeBassNote(40, 1, 1), makeBassNote(42, 2, 1)];
    const snapped = snapBasslineToScale(notes, 0, major);
    expect(snapped.map((n) => n.pitch)).toEqual([36, 40, 41]);
  });

  it("sliceBasslineForPass recorta notas nas bordas mantendo start em coordenadas do bloco", () => {
    const notes = [makeBassNote(36, 0, 2), makeBassNote(43, 2, 3), makeBassNote(48, 6, 1)];
    const sliced = sliceBasslineForPass(notes, 1, 4);
    expect(sliced.map((n) => [n.pitch, n.start, n.duration])).toEqual([
      [36, 1, 1],
      [43, 2, 2],
    ]);
    expect(sliceBasslineForPass(undefined, 0, 4)).toEqual([]);
  });
});

describe("integração em expandArrangement e roundtrip JSON", () => {
  it("expande bassline com ending e padding", () => {
    const song = makeSong();
    song.bpm = 120;
    song.arrangement[0].repeat = 2;
    const block = song.blocks[song.arrangement[0].blockId];
    block.chords = [makeChord(0, "maj", 4), makeChord(7, "maj", 4)];
    block.bassline = [makeBassNote(36, 0, 2), makeBassNote(43, 4, 2)];
    block.basslineEnding = [makeBassNote(31, 0, 4)];

    const ex = expandArrangement(song);
    const rep0 = ex.bassEvents.filter((e) => e.repetition === 0);
    const rep1 = ex.bassEvents.filter((e) => e.repetition === 1);
    expect(rep0.map((e) => [e.note.pitch, e.blockBeat, !!e.inEnding])).toEqual([
      [36, 0, false],
      [43, 4, false],
    ]);
    expect(rep1.map((e) => [e.note.pitch, e.blockBeat, !!e.inEnding])).toEqual([
      [36, 0, false],
      [31, 4, true],
    ]);
    expect(rep0[0].instrument).toBe(DEFAULT_BASS_INSTRUMENT);

    // Bloco somente com bassline gera padding
    const soloBass = makeSong();
    soloBass.bpm = 60;
    const b2 = soloBass.blocks[soloBass.arrangement[0].blockId];
    b2.bassline = [makeBassNote(36, 0, 4)];
    expect(blockBeats(b2)).toBe(4);
    const exSolo = expandArrangement(soloBass);
    expect(exSolo.totalBars).toBe(1);
    expect(exSolo.totalSec).toBeCloseTo(4);
    expect(exSolo.events[0].isPadding).toBe(true);
    expect(isRest(exSolo.events[0].chord)).toBe(true);
  });

  it("serializa e faz parse preservando bassline, basslineEnding, bassInstrument e bassMidiChannel", () => {
    const song = makeSong();
    song.bassInstrument = DEFAULT_BASS_INSTRUMENT;
    const block = Object.values(song.blocks)[0];
    block.chords = [makeChord(0, "maj", 4)];
    block.bassInstrument = "synth-bass";
    block.bassMidiChannel = DEFAULT_BASS_MIDI_CHANNEL;
    block.bassline = [makeBassNote(36, 0, 2, 0.9), makeBassNote(43, 2, 2, 0.8)];
    block.basslineEnding = [makeBassNote(31, 0, 4, 0.85)];

    const file = toSongFile({ name: "Bass Test", scaleId: "major", tonic: 0, song });
    expect(parseSongFile(serializeSongFile(file))).toEqual(file);

    const raw = structuredClone(song) as unknown as { blocks: Record<string, Record<string, unknown>> };
    raw.blocks[block.id].bassline = [
      { id: "bs1", pitch: 36, start: 0, duration: 2 },
      { id: "bs2", pitch: 43, start: 1, duration: 2 },
      { id: "bad", pitch: 99, start: 3, duration: 1 },
    ];
    const sanitized = sanitizeContent({ scaleId: "major", tonic: 0, song: raw })!;
    expect(sanitized.song.blocks[block.id].bassline?.map((n) => [n.id, n.start, n.duration])).toEqual([
      ["bs1", 0, 1],
      ["bs2", 1, 2],
    ]);
  });
});
