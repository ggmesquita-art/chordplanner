import { describe, expect, it } from "vitest";
import { makeChord, isRest } from "./chords";
import {
  DEFAULT_DRUMS_INSTRUMENT,
  DEFAULT_DRUMS_MIDI_CHANNEL,
  DRUM_MAX_PITCH,
  DRUM_MIN_PITCH,
  DRUM_PIECES,
  DRUM_PIECES_BY_PITCH,
  drumPieceName,
  drumsEndBeat,
  makeDrumNote,
  normalizeDrums,
  sliceDrumsForPass,
  toggleDrumNote,
  upsertDrumNote,
  type DrumNote,
} from "./drums";
import { blockBeats, expandArrangement, expandRegion, makeSong } from "./song";
import { parseSongFile, sanitizeContent, serializeSongFile, toSongFile } from "../export/json";

describe("DRUM_PIECES e drumPieceName", () => {
  it("expõe as 16 peças principais no mapa GM e nomes fallback", () => {
    expect(DRUM_PIECES.length).toBe(16);
    expect(DRUM_PIECES_BY_PITCH.get(36)?.name).toBe("Kick");
    expect(DRUM_PIECES_BY_PITCH.get(38)?.name).toBe("Snare");
    expect(DRUM_PIECES_BY_PITCH.get(42)?.name).toBe("Closed HH");
    expect(DRUM_PIECES_BY_PITCH.get(46)?.name).toBe("Open HH");
    expect(DRUM_PIECES_BY_PITCH.get(49)?.name).toBe("Crash");
    expect(DRUM_PIECES_BY_PITCH.get(75)?.name).toBe("Claves");
    expect(drumPieceName(36)).toBe("Kick");
    expect(drumPieceName(60)).toBe("Perc 60");
  });
});

describe("makeDrumNote e drumsEndBeat", () => {
  it("limita pitch GM em [35, 81], início >= 0, duração em [0.125, 4] e velocity em [0.05, 1]", () => {
    const low = makeDrumNote(10, -2, 0.01, 0);
    expect(low.id.startsWith("d")).toBe(true);
    expect(low.pitch).toBe(DRUM_MIN_PITCH);
    expect(low.start).toBe(0);
    expect(low.duration).toBe(0.125);
    expect(low.velocity).toBe(0.05);

    const high = makeDrumNote(120, 3.5, 10, 2);
    expect(high.pitch).toBe(DRUM_MAX_PITCH);
    expect(high.duration).toBe(4);
    expect(high.velocity).toBe(1);

    expect(drumsEndBeat([low, high])).toBe(7.5);
    expect(drumsEndBeat(undefined)).toBe(0);
  });
});

describe("normalizeDrums, upsertDrumNote e toggleDrumNote", () => {
  it("permite polifonia simultânea de peças diferentes no mesmo start e deduplica mesmo pitch/start mantendo o último", () => {
    const kick = { ...makeDrumNote(36, 0, 0.25, 0.7), id: "k1" };
    const hh = { ...makeDrumNote(42, 0, 0.25, 0.6), id: "hh1" };
    const snare = { ...makeDrumNote(38, 1, 0.25, 0.8), id: "sn1" };
    const kickDup = { ...makeDrumNote(36, 0.00005, 0.25, 0.95), id: "k2" };
    const invalid: DrumNote[] = [
      { id: "bad1", pitch: 20, start: 0, duration: 0.25 },
      { id: "bad2", pitch: 36, start: -1, duration: 0.25 },
      { id: "bad3", pitch: 36, start: 0, duration: 0 },
    ];

    const norm = normalizeDrums([snare, kick, hh, kickDup, ...invalid]);
    expect(norm.map((n) => [n.id, n.pitch, n.start])).toEqual([
      ["hh1", 42, 0],
      ["k2", 36, 0.00005],
      ["sn1", 38, 1],
    ]);

    // No mesmo start exato, ordena por pitch crescente
    const sameStart = normalizeDrums([hh, kick]);
    expect(sameStart.map((n) => [n.id, n.pitch])).toEqual([
      ["k1", 36],
      ["hh1", 42],
    ]);
  });

  it("upsertDrumNote substitui por id ou mesmo (pitch, start) dentro de 1e-4", () => {
    const k = { ...makeDrumNote(36, 1, 0.25, 0.8), id: "k1" };
    const hh = { ...makeDrumNote(42, 1, 0.25, 0.7), id: "hh1" };
    const updated = upsertDrumNote([k, hh], { ...makeDrumNote(36, 1.00002, 0.5, 1), id: "k2" });
    expect(updated.map((n) => [n.id, n.pitch, n.duration])).toEqual([
      ["hh1", 42, 0.25],
      ["k2", 36, 0.5],
    ]);
  });

  it("toggleDrumNote adiciona se ausente e remove se já existir no mesmo pitch/start", () => {
    const step1 = toggleDrumNote([], 36, 0);
    expect(step1).toHaveLength(1);
    const step2 = toggleDrumNote(step1, 42, 0);
    expect(step2.map((n) => n.pitch)).toEqual([36, 42]);
    const step3 = toggleDrumNote(step2, 36, 0.00004);
    expect(step3.map((n) => n.pitch)).toEqual([42]);
  });
});

describe("sliceDrumsForPass", () => {
  it("filtra janela [fromBeat, toBeat), ajusta start - fromBeat e trunca duração", () => {
    const notes = [
      makeDrumNote(36, 0.5, 0.5), // antes de fromBeat -> fora
      makeDrumNote(38, 1, 0.5),
      makeDrumNote(42, 3.75, 0.5), // ultrapassa toBeat=4 -> trunca para 0.25
      makeDrumNote(49, 4, 0.5), // exatamente em toBeat -> fora
    ];
    const sliced = sliceDrumsForPass(notes, 1, 4);
    expect(sliced.map((n) => [n.pitch, n.start, n.duration])).toEqual([
      [38, 0, 0.5],
      [42, 2.75, 0.25],
    ]);
    expect(sliceDrumsForPass(undefined, 0, 4)).toEqual([]);
  });
});

describe("integração em expandArrangement e roundtrip JSON", () => {
  it("expande bateria com ending, padding e região", () => {
    const song = makeSong();
    song.bpm = 120;
    song.arrangement[0].repeat = 2;
    const block = song.blocks[song.arrangement[0].blockId];
    block.chords = [makeChord(0, "maj", 4), makeChord(7, "maj", 4)];
    block.drums = [
      makeDrumNote(36, 0, 0.25),
      makeDrumNote(38, 2, 0.25),
      makeDrumNote(42, 4, 0.25),
    ];
    block.drumsEnding = [makeDrumNote(49, 0, 1)];

    const ex = expandArrangement(song);
    const rep0 = ex.drumEvents.filter((d) => d.repetition === 0);
    const rep1 = ex.drumEvents.filter((d) => d.repetition === 1);
    expect(rep0.map((d) => [d.note.pitch, d.blockBeat, !!d.inEnding])).toEqual([
      [36, 0, false],
      [38, 2, false],
      [42, 4, false],
    ]);
    expect(rep1.map((d) => [d.note.pitch, d.blockBeat, !!d.inEnding])).toEqual([
      [36, 0, false],
      [38, 2, false],
      [49, 4, true],
    ]);
    expect(rep0[0].instrument).toBe(DEFAULT_DRUMS_INSTRUMENT);

    // Região no segundo acorde (4..8)
    const reg = expandRegion(song, 0, 1, 1);
    expect(reg.drumEvents.map((d) => [d.note.pitch, d.startBeat, d.blockBeat])).toEqual([[42, 0, 4]]);

    // Bloco somente com bateria gera padding
    const soloDrums = makeSong();
    soloDrums.bpm = 120;
    const b2 = soloDrums.blocks[soloDrums.arrangement[0].blockId];
    b2.drums = [makeDrumNote(36, 0, 0.25), makeDrumNote(38, 3.5, 0.5)];
    expect(blockBeats(b2)).toBe(4);
    const exSolo = expandArrangement(soloDrums);
    expect(exSolo.totalBars).toBe(1);
    expect(exSolo.events).toHaveLength(1);
    expect(exSolo.events[0].isPadding).toBe(true);
    expect(isRest(exSolo.events[0].chord)).toBe(true);
  });

  it("serializa e faz parse preservando drums, drumsEnding, drumsInstrument e drumsMidiChannel", () => {
    const song = makeSong();
    song.drumsInstrument = DEFAULT_DRUMS_INSTRUMENT;
    const block = Object.values(song.blocks)[0];
    block.chords = [makeChord(0, "maj", 4)];
    block.drumsInstrument = "drum-808";
    block.drumsMidiChannel = DEFAULT_DRUMS_MIDI_CHANNEL;
    block.drums = [makeDrumNote(36, 0, 0.25, 0.9), makeDrumNote(42, 0, 0.25, 0.7)];
    block.drumsEnding = [makeDrumNote(49, 0, 1, 1)];

    const file = toSongFile({ name: "Drums Test", scaleId: "major", tonic: 0, song });
    expect(parseSongFile(serializeSongFile(file))).toEqual(file);

    const raw = structuredClone(song) as unknown as { blocks: Record<string, Record<string, unknown>> };
    raw.blocks[block.id].drums = [
      { id: "d1", pitch: 36, start: 0, duration: 0.25 },
      { id: "bad", pitch: 120, start: 0, duration: 0.25 },
    ];
    raw.blocks[block.id].drumsInstrument = "kit-invalido";
    const sanitized = sanitizeContent({ scaleId: "major", tonic: 0, song: raw })!;
    expect(sanitized.song.blocks[block.id].drums?.map((d) => d.id)).toEqual(["d1"]);
    expect(sanitized.song.blocks[block.id].drumsInstrument).toBeUndefined();
  });
});
