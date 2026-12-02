import { describe, expect, it, vi } from "vitest";
import {
  AIServerError,
  buildGenerationRequest,
  chordsToNoteEvents,
  createMusicAIClient,
  generationResultToBlockPatch,
  installedModelNames,
  parseChordSymbol,
  pickBassInstrument,
  pickDrumInstrument,
  planToChords,
  type AIHealthStatus,
  type GenerationResult,
} from "./client";
import { makeBassNote } from "../core/bassline";
import { makeChord } from "../core/chords";
import { scaleContext } from "../core/diatonic";
import { makeDrumNote } from "../core/drums";
import { makeMelodyNote } from "../core/melody";
import { makeBlock, makeSong } from "../core/song";

describe("parseChordSymbol", () => {
  it("interpreta cifras comuns, extensões, alterações, baixo invertido e N.C.", () => {
    expect(parseChordSymbol("C")).toEqual({ root: 0, quality: "maj", modifiers: [] });
    expect(parseChordSymbol("Am7")).toEqual({
      root: 9,
      quality: "m",
      modifiers: [{ kind: "ext", value: 7 }],
    });
    expect(parseChordSymbol("Cmaj7")).toEqual({
      root: 0,
      quality: "maj",
      modifiers: [{ kind: "ext", value: "maj7" }],
    });
    expect(parseChordSymbol("F#m7b5")).toEqual({
      root: 6,
      quality: "dim",
      modifiers: [{ kind: "ext", value: 7 }],
    });
    expect(parseChordSymbol("B♭maj7")).toEqual({
      root: 10,
      quality: "maj",
      modifiers: [{ kind: "ext", value: "maj7" }],
    });
    expect(parseChordSymbol("G/B")).toEqual({
      root: 7,
      quality: "maj",
      modifiers: [],
      bass: 11,
    });
    expect(parseChordSymbol("D°7")).toEqual({
      root: 2,
      quality: "dim",
      modifiers: [{ kind: "ext", value: 6 }],
    });
    expect(parseChordSymbol("Esus4")).toEqual({
      root: 4,
      quality: "sus4",
      modifiers: [],
    });
    expect(parseChordSymbol("N.C.")).toEqual({
      root: 0,
      quality: "maj",
      modifiers: [],
      rest: true,
    });
  });
});

describe("buildGenerationRequest", () => {
  it("monta payload estrito para harmonização de melodia com Camelot sincronizado", () => {
    const song = makeSong();
    song.bpm = 112;
    const block = makeBlock("Verso", 0);
    block.melody = [makeMelodyNote(69, 0, 1, 0.8), makeMelodyNote(72, 1, 1, 0.75)];

    const req = buildGenerationRequest({
      block,
      song,
      tonic: 9,
      scaleId: "minor",
      options: {
        mode: "harmonize",
        modelName: "expressive_medium",
        genre: "pop",
        stylePrompt: "Emotional synth pop",
        bars: 4,
        density: 6,
        polyphony: 4,
        noteDuration: 0.65,
        temperature: 1.0,
        useVelocity: true,
        useMicrotiming: false,
      },
    });

    expect(req.camelot_key).toBe("8A");
    expect(req.tonic_pc).toBe(9);
    expect(req.scale_id).toBe("minor");
    expect(req.bpm).toBe(112);
    expect(req.target_tracks).toEqual(["chords", "bass"]);
    expect(req.generate_melody).toBe(false);
    expect(req.inpaint_range).toBeNull();
    expect(req.input_tracks).toHaveLength(1);
    expect(req.input_tracks[0].role).toBe("melody");
    expect(req.input_tracks[0].notes).toHaveLength(2);
    expect(req.use_velocity).toBe(true);
    expect(req.use_microtiming).toBe(false);
  });

  it("monta payload para geração de melodia com acordes e cifras por compasso", () => {
    const song = makeSong();
    const block = makeBlock("Refrão", 1, [
      makeChord(0, "maj", 4),
      makeChord(7, "maj", 4),
    ]);

    const req = buildGenerationRequest({
      block,
      song,
      tonic: 0,
      scaleId: "major",
      options: {
        mode: "melody",
        modelName: "yellow_small",
        genre: "rock",
        stylePrompt: "Anthem chorus",
        bars: 4,
        density: 7,
        polyphony: 3,
        noteDuration: 0.5,
        temperature: 1.1,
        useVelocity: true,
        useMicrotiming: true,
      },
    });

    expect(req.camelot_key).toBe("8B");
    expect(req.target_tracks).toEqual(["melody"]);
    expect(req.generate_melody).toBe(true);
    expect(req.input_tracks).toHaveLength(1);
    expect(req.input_tracks[0].role).toBe("chords");
    expect(req.input_tracks[0].chord_symbols).toEqual(["C", "G", "G", "G"]);
    expect(req.input_tracks[0].notes.length).toBeGreaterThanOrEqual(6);
  });

  it("monta payload para inpainting com intervalo 0-indexed", () => {
    const song = makeSong();
    const block = makeBlock("Ponte", 2, [
      makeChord(2, "m", 4),
      makeChord(7, "maj", 4),
      makeChord(0, "maj", 4),
      makeChord(9, "m", 4),
    ]);
    block.melody = [makeMelodyNote(62, 0, 2)];

    const req = buildGenerationRequest({
      block,
      song,
      tonic: 0,
      scaleId: "major",
      options: {
        mode: "inpaint",
        modelName: "prism_medium",
        genre: "jazz",
        stylePrompt: "II-V-I bridge",
        bars: 4,
        density: 5,
        polyphony: 4,
        noteDuration: 0.7,
        temperature: 0.9,
        useVelocity: true,
        useMicrotiming: true,
        inpaintRange: { startBar: 1, endBar: 3, roles: ["chords", "melody"] },
      },
    });

    expect(req.inpaint_range).toEqual({
      start_bar: 1,
      end_bar: 3,
      roles: ["chords", "melody"],
    });
    expect(req.input_tracks).toHaveLength(2);
    expect(chordsToNoteEvents(block.chords, song.meter).length).toBe(12);
  });
});

describe("generationResultToBlockPatch", () => {
  it("converte notas de tríade via noteEventsToChords e usa chord_symbols/plan como fallback sem tríade", () => {
    const result: GenerationResult = {
      success: true,
      message: "ok",
      bpm: 120,
      time_signature: [4, 4],
      camelot_key: "8B",
      tracks: [
        {
          role: "chords",
          program: 0,
          name: "Chords (AI)",
          notes: [
            // Compasso 0: tríade completa de C (C4, E4, G4)
            { pitch: 60, start_tick: 0, end_tick: 1920, velocity: 85 },
            { pitch: 64, start_tick: 0, end_tick: 1920, velocity: 85 },
            { pitch: 67, start_tick: 0, end_tick: 1920, velocity: 85 },
            // Compasso 1: apenas 1 nota (sem tríade -> deve cair no chord_symbols "Am7")
            { pitch: 57, start_tick: 1920, end_tick: 3840, velocity: 80 },
            // Compasso 2: vazio (sem notas -> deve cair no theoretical_plan "Fmaj7")
          ],
          chord_symbols: [
            { symbol: "C", root_pc: 0, quality: "major", start_tick: 0, end_tick: 1920 },
            { symbol: "Am7", root_pc: 9, quality: "minor7", start_tick: 1920, end_tick: 3840 },
          ],
        },
        {
          role: "bass",
          program: 33,
          name: "Bass (AI)",
          notes: [{ pitch: 36, start_tick: 0, end_tick: 960, velocity: 90 }],
          chord_symbols: [],
        },
        {
          role: "melody",
          program: 0,
          name: "Melody (AI)",
          notes: [
            { pitch: 72, start_tick: 0, end_tick: 480, velocity: 100 },
            { pitch: 74, start_tick: 480, end_tick: 960, velocity: 95 },
          ],
          chord_symbols: [],
        },
      ],
      theoretical_plan: {
        camelot_key: "8B",
        tonic_pc: 0,
        tonic_name: "C",
        scale_id: "major",
        scale_pitches: [0, 2, 4, 5, 7, 9, 11],
        genre: "pop",
        total_bars: 4,
        chord_progression_per_bar: ["C", "Am7", "Fmaj7", "G7"],
        voice_leading_style: "drop2",
        groove_style: "straight",
        target_roles_order: ["chords", "bass", "melody"],
        primer_python_code: "def build_primer(): ...",
        theoretical_explanation: "I - vi7 - IVmaj7 - V7",
      },
      validation_report: {
        is_valid: true,
        scale_adherence: 1,
        voice_leading_score: 0.92,
        out_of_scale_bars: [],
        warnings: [],
      },
      primer_midi_b64: null,
      generation_time_sec: 1.2,
      vram_used_mb: 0,
      model_used: "expressive_medium",
    };

    const patch = generationResultToBlockPatch(result, {
      mode: "full",
      meter: [4, 4],
      scaleCtx: scaleContext(0, "major"),
      syncKey: true,
    });

    expect(patch.chords).toHaveLength(4);
    expect(patch.chords![0]).toMatchObject({ root: 0, quality: "maj" });
    expect(patch.chords![1]).toMatchObject({ root: 9, quality: "m", modifiers: [{ kind: "ext", value: 7 }] });
    expect(patch.chords![2]).toMatchObject({ root: 5, quality: "maj", modifiers: [{ kind: "ext", value: "maj7" }] });
    expect(patch.chords![3]).toMatchObject({ root: 7, quality: "maj", modifiers: [{ kind: "ext", value: 7 }] });

    expect(patch.melody).toHaveLength(2);
    expect(patch.melody![0]).toMatchObject({ pitch: 72, start: 0, duration: 1 });
    expect(patch.melody![1]).toMatchObject({ pitch: 74, start: 1, duration: 1 });
    expect(patch.bassline).toHaveLength(1);
    expect(patch.bassline![0]).toMatchObject({ pitch: 36, start: 0, duration: 2 });
    expect(patch.bassInstrument).toBe("electric-bass-finger");
    expect(patch.tonic).toBe(0);
    expect(patch.scaleId).toBe("major");
  });

  it("suporta modos drums, bass, targetRoles, includeDrums e input_tracks de bateria/baixo", () => {
    const song = makeSong();
    const block = makeBlock("Groove", 0, [makeChord(0, "maj", 4), makeChord(5, "maj", 4)]);
    block.bassline = [makeBassNote(36, 0, 2), makeBassNote(41, 4, 2)];
    block.drums = [makeDrumNote(36, 0, 0.25), makeDrumNote(38, 1, 0.25)];
    block.melody = [makeMelodyNote(72, 0, 1)];

    const reqDrums = buildGenerationRequest({
      block,
      song,
      tonic: 0,
      scaleId: "major",
      options: {
        mode: "drums",
        modelName: "yellow_small",
        genre: "trap",
        stylePrompt: "Trap 808",
        bars: 4,
        density: 7,
        polyphony: 3,
        noteDuration: 0.5,
        temperature: 1.0,
        useVelocity: true,
        useMicrotiming: false,
      },
    });
    expect(reqDrums.target_tracks).toEqual(["drums"]);
    expect(reqDrums.generate_melody).toBe(false);
    expect(reqDrums.input_tracks.map((t) => t.role)).toEqual(["chords", "bass", "melody"]);

    const reqBass = buildGenerationRequest({
      block,
      song,
      tonic: 0,
      scaleId: "major",
      options: {
        mode: "bass",
        modelName: "expressive_medium",
        genre: "funk",
        stylePrompt: "Funk pocket",
        bars: 4,
        density: 6,
        polyphony: 2,
        noteDuration: 0.5,
        temperature: 0.9,
        useVelocity: true,
        useMicrotiming: true,
      },
    });
    expect(reqBass.target_tracks).toEqual(["bass"]);
    expect(reqBass.input_tracks.map((t) => t.role)).toEqual(["chords", "melody", "drums"]);

    const reqFullWithDrums = buildGenerationRequest({
      block,
      song,
      tonic: 0,
      scaleId: "major",
      options: {
        mode: "full",
        modelName: "expressive_medium",
        genre: "rock",
        stylePrompt: "Arena rock",
        includeDrums: true,
        density: 6,
        polyphony: 4,
        noteDuration: 0.6,
        temperature: 1.0,
        useVelocity: true,
        useMicrotiming: false,
      },
    });
    expect(reqFullWithDrums.target_tracks).toEqual(["chords", "bass", "drums", "melody"]);

    const reqCustomRoles = buildGenerationRequest({
      block,
      song,
      tonic: 0,
      scaleId: "major",
      options: {
        mode: "full",
        modelName: "expressive_medium",
        genre: "pop",
        stylePrompt: "Custom",
        targetRoles: ["drums", "bass"],
        density: 5,
        polyphony: 3,
        noteDuration: 0.5,
        temperature: 1.0,
        useVelocity: true,
        useMicrotiming: true,
      },
    });
    expect(reqCustomRoles.target_tracks).toEqual(["drums", "bass"]);
    expect(reqCustomRoles.generate_melody).toBe(false);
    expect(reqCustomRoles.input_tracks.map((t) => t.role)).toEqual(["chords", "melody"]);
  });

  it("envia contexto completo em input_tracks para geração isolada de qualquer faixa e novos controles", () => {
    const song = makeSong();
    const block = makeBlock("Completo", 0, [makeChord(0, "maj", 4), makeChord(7, "maj", 4)]);
    block.melody = [makeMelodyNote(72, 0, 1)];
    block.bassline = [makeBassNote(36, 0, 2)];
    block.drums = [makeDrumNote(36, 0, 0.25)];

    const cases: { target: ["chords"] | ["melody"] | ["bass"] | ["drums"]; expectedInputs: string[]; genMel: boolean }[] = [
      { target: ["chords"], expectedInputs: ["melody", "bass", "drums"], genMel: false },
      { target: ["melody"], expectedInputs: ["chords", "bass", "drums"], genMel: true },
      { target: ["bass"], expectedInputs: ["chords", "melody", "drums"], genMel: false },
      { target: ["drums"], expectedInputs: ["chords", "melody", "bass"], genMel: false },
    ];

    for (const c of cases) {
      const req = buildGenerationRequest({
        block,
        song,
        tonic: 0,
        scaleId: "major",
        options: {
          mode: "custom",
          modelName: "expressive_medium",
          genre: "pop",
          stylePrompt: "Isolated",
          bars: 4,
          density: 5,
          polyphony: 4,
          noteDuration: 0.6,
          temperature: 1.0,
          useVelocity: true,
          useMicrotiming: true,
          targetRoles: [...c.target, ...c.target],
          harmonicStrictness: "strict",
          topP: 0.88,
          topK: 40,
          numCandidates: 3,
          autoRepair: false,
          remixStrength: 0.35,
          perTrackDensity: { drums: 9, chords: 2 },
        },
      });
      expect(req.target_tracks).toEqual(c.target);
      expect(req.generate_melody).toBe(c.genMel);
      expect(req.input_tracks.map((t) => t.role)).toEqual(c.expectedInputs);
      expect(req.harmonic_strictness).toBe("strict");
      expect(req.top_p).toBe(0.88);
      expect(req.top_k).toBe(40);
      expect(req.num_candidates).toBe(3);
      expect(req.auto_repair).toBe(false);
      expect(req.remix_strength).toBe(0.35);
      expect(req.per_track_density).toEqual({ drums: 9, chords: 2 });
      expect(req.density.drums).toBe(9);
      expect(req.density.chords).toBe(2);
    }
  });

  it("garante isolamento estrito em generationResultToBlockPatch com requestedRoles mesmo quando result contém todas as faixas", () => {
    const fullResult: GenerationResult = {
      success: true,
      message: "ok",
      bpm: 120,
      time_signature: [4, 4],
      camelot_key: "8B",
      tracks: [
        {
          role: "chords",
          program: 0,
          name: "Chords",
          notes: [
            { pitch: 60, start_tick: 0, end_tick: 1920, velocity: 80 },
            { pitch: 64, start_tick: 0, end_tick: 1920, velocity: 80 },
            { pitch: 67, start_tick: 0, end_tick: 1920, velocity: 80 },
          ],
          chord_symbols: [{ symbol: "C", root_pc: 0, quality: "major", start_tick: 0, end_tick: 1920 }],
        },
        {
          role: "melody",
          program: 0,
          name: "Melody",
          notes: [{ pitch: 72, start_tick: 0, end_tick: 480, velocity: 90 }],
          chord_symbols: [],
        },
        {
          role: "bass",
          program: 33,
          name: "Bass",
          notes: [{ pitch: 36, start_tick: 0, end_tick: 960, velocity: 90 }],
          chord_symbols: [],
        },
        {
          role: "drums",
          program: 128,
          name: "Drums",
          notes: [{ pitch: 36, start_tick: 0, end_tick: 240, velocity: 100 }],
          chord_symbols: [],
        },
      ],
      theoretical_plan: null,
      validation_report: null,
      primer_midi_b64: null,
      generation_time_sec: 0.5,
      vram_used_mb: 0,
      model_used: "expressive_medium",
    };

    const drumsPatch = generationResultToBlockPatch(fullResult, {
      mode: "custom",
      meter: [4, 4],
      scaleCtx: scaleContext(0, "major"),
      requestedRoles: ["drums"],
    });
    expect(drumsPatch.drums).toHaveLength(1);
    expect(drumsPatch.chords).toBeUndefined();
    expect(drumsPatch.melody).toBeUndefined();
    expect(drumsPatch.bassline).toBeUndefined();

    const melodyPatch = generationResultToBlockPatch(fullResult, {
      mode: "custom",
      meter: [4, 4],
      scaleCtx: scaleContext(0, "major"),
      requestedRoles: ["melody"],
    });
    expect(melodyPatch.melody).toHaveLength(1);
    expect(melodyPatch.chords).toBeUndefined();
    expect(melodyPatch.bassline).toBeUndefined();
    expect(melodyPatch.drums).toBeUndefined();

    const chordsPatch = generationResultToBlockPatch(fullResult, {
      mode: "custom",
      meter: [4, 4],
      scaleCtx: scaleContext(0, "major"),
      requestedRoles: ["chords"],
    });
    expect(chordsPatch.chords).toHaveLength(1);
    expect(chordsPatch.melody).toBeUndefined();
    expect(chordsPatch.bassline).toBeUndefined();
    expect(chordsPatch.drums).toBeUndefined();

    const bassPatch = generationResultToBlockPatch(fullResult, {
      mode: "custom",
      meter: [4, 4],
      scaleCtx: scaleContext(0, "major"),
      requestedRoles: ["bass"],
    });
    expect(bassPatch.bassline).toHaveLength(1);
    expect(bassPatch.chords).toBeUndefined();
    expect(bassPatch.melody).toBeUndefined();
    expect(bassPatch.drums).toBeUndefined();
  });

  it("conecta drumsTrack.notes, bassTrack.notes, pickDrumInstrument e faz merge de inpaint para baixo e bateria", () => {
    expect(pickBassInstrument(33, "jazz")).toBe("contrabass-pizz");
    expect(pickBassInstrument(33, "electronic")).toBe("synth-bass");
    expect(pickBassInstrument(33, "pop")).toBe("electric-bass-finger");
    expect(pickBassInstrument(34, "pop")).toBe("electric-bass-pick");
    expect(pickBassInstrument(35, "pop")).toBe("fretless-bass");
    expect(pickBassInstrument(36, "pop")).toBe("slap-bass");
    expect(pickDrumInstrument("trap")).toBe("drum-808");
    expect(pickDrumInstrument("rock")).toBe("drum-kit-studio");

    const existingBass = [
      makeBassNote(36, 0, 2, 0.85),  // compasso 0 (preservado)
      makeBassNote(43, 4, 2, 0.85),  // compasso 1 (substituído)
      makeBassNote(40, 12, 2, 0.85), // compasso 3 (preservado)
    ];
    const existingDrums = [
      makeDrumNote(36, 0, 0.25, 0.9),   // compasso 0 (preservado)
      makeDrumNote(38, 5, 0.25, 0.85),  // compasso 1 (substituído)
      makeDrumNote(42, 13, 0.25, 0.7),  // compasso 3 (preservado)
    ];

    const inpaintResult: GenerationResult = {
      success: true,
      message: "ok",
      bpm: 120,
      time_signature: [4, 4],
      camelot_key: "8B",
      tracks: [
        {
          role: "bass",
          program: 33,
          name: "Bass (AI)",
          notes: [
            { pitch: 41, start_tick: 1920, end_tick: 2880, velocity: 95 }, // beat 4..6 (compasso 1)
            { pitch: 38, start_tick: 0, end_tick: 480, velocity: 80 },     // fora da janela -> deve ser ignorado no merge
          ],
          chord_symbols: [],
        },
        {
          role: "drums",
          program: 128,
          name: "Drums (AI)",
          notes: [
            { pitch: 36, start_tick: 1920, end_tick: 2040, velocity: 100 }, // beat 4
            { pitch: 46, start_tick: 2400, end_tick: 2520, velocity: 90 },  // beat 5
          ],
          chord_symbols: [],
        },
      ],
      theoretical_plan: {
        camelot_key: "8B",
        tonic_pc: 0,
        tonic_name: "C",
        scale_id: "major",
        scale_pitches: [0, 2, 4, 5, 7, 9, 11],
        genre: "trap",
        total_bars: 4,
        chord_progression_per_bar: ["C", "F", "G", "C"],
        voice_leading_style: "close",
        groove_style: "trap",
        target_roles_order: ["bass", "drums"],
        primer_python_code: "",
        theoretical_explanation: "",
      },
      validation_report: null,
      primer_midi_b64: null,
      generation_time_sec: 0.4,
      vram_used_mb: 0,
      model_used: "expressive_medium",
    };

    const patch = generationResultToBlockPatch(inpaintResult, {
      mode: "inpaint",
      meter: [4, 4],
      scaleCtx: scaleContext(0, "major"),
      inpaintRange: { startBar: 1, endBar: 3, roles: ["bass", "drums"] },
      existingBassline: existingBass,
      existingDrums,
    });

    expect(patch.bassInstrument).toBe("synth-bass");
    expect(patch.drumsInstrument).toBe("drum-808");
    expect(patch.bassline?.map((n) => [n.pitch, n.start])).toEqual([
      [36, 0],
      [41, 4],
      [40, 12],
    ]);
    expect(patch.drums?.map((n) => [n.pitch, n.start])).toEqual([
      [36, 0],
      [36, 4],
      [46, 5],
      [42, 13],
    ]);
  });

  it("gera IDs distintos ao dividir nota longa de bassline que cruza toda a janela de inpaint", () => {
    const longNote = makeBassNote(36, 0, 12, 0.85);
    const inpaintResult: GenerationResult = {
      success: true,
      message: "ok",
      bpm: 120,
      time_signature: [4, 4],
      camelot_key: "8B",
      tracks: [
        {
          role: "bass",
          program: 33,
          name: "Bass (AI)",
          notes: [{ pitch: 43, start_tick: 1920, end_tick: 3840, velocity: 90 }], // beat 4..8 (compasso 1)
          chord_symbols: [],
        },
      ],
      theoretical_plan: {
        camelot_key: "8B",
        tonic_pc: 0,
        tonic_name: "C",
        scale_id: "major",
        scale_pitches: [0, 2, 4, 5, 7, 9, 11],
        genre: "pop",
        total_bars: 3,
        chord_progression_per_bar: ["C", "G", "C"],
        voice_leading_style: "close",
        groove_style: "straight",
        target_roles_order: ["bass"],
        primer_python_code: "",
        theoretical_explanation: "",
      },
      validation_report: null,
      primer_midi_b64: null,
      generation_time_sec: 0.2,
      vram_used_mb: 0,
      model_used: "expressive_medium",
    };

    const patch = generationResultToBlockPatch(inpaintResult, {
      mode: "inpaint",
      meter: [4, 4],
      scaleCtx: scaleContext(0, "major"),
      inpaintRange: { startBar: 1, endBar: 2, roles: ["bass"] }, // janela [4, 8)
      existingBassline: [longNote],
    });

    const bass = patch.bassline ?? [];
    expect(bass.map((n) => [n.pitch, n.start, n.duration])).toEqual([
      [36, 0, 4],
      [43, 4, 4],
      [36, 8, 4],
    ]);
    const ids = bass.map((n) => n.id);
    expect(new Set(ids).size).toBe(3);
    expect(bass[0].id).toBe(longNote.id);
    expect(bass[2].id).not.toBe(longNote.id);
  });

  it("converte plano teórico em acordes mesmo sem geração neural", () => {
    const chords = planToChords(
      {
        camelot_key: "8A",
        tonic_pc: 9,
        tonic_name: "A",
        scale_id: "minor",
        scale_pitches: [9, 11, 0, 2, 4, 5, 7],
        genre: "pop",
        total_bars: 4,
        chord_progression_per_bar: ["Am", "F", "C", "G"],
        voice_leading_style: "close",
        groove_style: "straight",
        target_roles_order: ["chords"],
        primer_python_code: "",
        theoretical_explanation: "",
      },
      [4, 4],
    );
    expect(chords.map((c) => [c.root, c.quality])).toEqual([
      [9, "m"],
      [5, "maj"],
      [0, "maj"],
      [7, "maj"],
    ]);
  });
});

describe("createMusicAIClient", () => {
  it("consulta /health, /plan, /generate, /inpaint e trata erros HTTP e offline", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "ok",
            model_loaded: true,
            default_model: "expressive_medium",
            available_models: ["expressive_medium", "yellow_small"],
            skill_loaded: true,
            device: "cpu",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Campo inválido" }), { status: 422 }),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const client = createMusicAIClient("http://127.0.0.1:8765", fetchMock);
    const health = await client.checkHealth();
    expect(health.status).toBe("ok");
    expect(health.available_models).toContain("expressive_medium");

    const req = buildGenerationRequest({
      block: makeBlock("A", 0),
      song: makeSong(),
      tonic: 0,
      scaleId: "major",
      options: {
        mode: "full",
        modelName: "expressive_medium",
        genre: "pop",
        stylePrompt: "Pop",
        density: 5,
        polyphony: 4,
        noteDuration: 0.6,
        temperature: 1.0,
        useVelocity: true,
        useMicrotiming: true,
      },
    });

    await expect(client.createPlan(req)).rejects.toThrow(AIServerError);
    await expect(client.generate(req)).rejects.toThrow(/Servidor IA local indisponível/);
  });

  it("normaliza modelos instalados em installedModelNames (string[], AIModelInfo[] e models_installed)", () => {
    expect(installedModelNames(null)).toEqual([]);
    expect(installedModelNames(undefined)).toEqual([]);

    const fromStrings: AIHealthStatus = {
      status: "ok",
      model_loaded: false,
      default_model: "expressive_medium",
      available_models: ["expressive_medium", "yellow_small", "expressive_medium"],
      skill_loaded: true,
      device: "cpu",
    };
    expect(installedModelNames(fromStrings)).toEqual(["expressive_medium", "yellow_small"]);

    const fromObjects: AIHealthStatus = {
      status: "ok",
      model_loaded: true,
      default_model: "expressive_medium",
      available_models: [
        { name: "expressive_medium", size_mb: 1800, loaded: true, device: "cuda" },
        { name: "prism_medium", size_mb: 1600, loaded: false },
      ],
      skill_loaded: true,
      device: "cuda",
    };
    expect(installedModelNames(fromObjects)).toEqual(["expressive_medium", "prism_medium"]);

    const withExplicitInstalled: AIHealthStatus = {
      status: "ok",
      model_loaded: false,
      default_model: "expressive_medium",
      available_models: [{ name: "expressive_medium" }, { name: "yellow_small" }],
      models_installed: ["yellow_small"],
      hf_repo: "Metacreation/MIDI-GPT",
      hf_authenticated: false,
      skill_loaded: true,
      device: "cpu",
    };
    expect(installedModelNames(withExplicitInstalled)).toEqual(["yellow_small"]);

    const noneInstalled: AIHealthStatus = {
      ...withExplicitInstalled,
      models_installed: [],
    };
    expect(installedModelNames(noneInstalled)).toEqual([]);
  });

  it("chama POST /models/download via client.downloadModel", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          model_name: "expressive_medium",
          message: "Modelo baixado com sucesso",
          path: "/models/expressive_medium",
          already_present: false,
          auth_required: false,
          repo_url: "https://huggingface.co/Metacreation/MIDI-GPT",
        }),
        { status: 200 },
      ),
    );

    const client = createMusicAIClient("http://127.0.0.1:8765", fetchMock);
    const res = await client.downloadModel({
      model_name: "expressive_medium",
      hf_token: "hf_secret",
      save_token: true,
    });

    expect(res.success).toBe(true);
    expect(res.model_name).toBe("expressive_medium");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/models/download",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          model_name: "expressive_medium",
          hf_token: "hf_secret",
          save_token: true,
        }),
      }),
    );
  });
});
