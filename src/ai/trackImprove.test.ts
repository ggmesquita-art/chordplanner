import { describe, expect, it } from "vitest";
import {
  improveBassline,
  improveChords,
  improveDrums,
  improveMelody,
  resolveInstrumentProfile,
} from "./trackImprove";
import {
  BASS_EPS,
  BASS_MAX_PITCH,
  BASS_MIN_PITCH,
  makeBassNote,
} from "../core/bassline";
import { isRest, makeChord, makeRest } from "../core/chords";
import { scaleContext } from "../core/diatonic";
import { DRUM_EPS, makeDrumNote } from "../core/drums";
import { MELODY_EPS, MELODY_MAX_MIDI, MELODY_MIN_MIDI, makeMelodyNote } from "../core/melody";
import { conflictsWith } from "../core/modifiers";
import { mod12 } from "../core/pitch";
import type { Meter } from "../core/timeline";
import { getInstrument } from "../audio/instruments";

const METER_4_4: Meter = [4, 4];

describe("resolveInstrumentProfile", () => {
  it("resolve corretamente todos os 10 perfis de instrumento", () => {
    expect(resolveInstrumentProfile(undefined)).toBe("keys");
    expect(resolveInstrumentProfile("piano")).toBe("keys");
    expect(resolveInstrumentProfile("epiano")).toBe("keys");
    expect(resolveInstrumentProfile("guitar-nylon")).toBe("plucked");
    expect(resolveInstrumentProfile("guitar-clean")).toBe("plucked");
    expect(resolveInstrumentProfile("strings")).toBe("strings-pad");
    expect(resolveInstrumentProfile("synth-pad")).toBe("strings-pad");
    expect(resolveInstrumentProfile("sf2-custom-choir")).toBe("strings-pad");
    expect(resolveInstrumentProfile("flute")).toBe("wind");
    expect(resolveInstrumentProfile("tenor-sax")).toBe("wind");
    expect(resolveInstrumentProfile("vibraphone")).toBe("mallet");
    expect(resolveInstrumentProfile("marimba")).toBe("mallet");
    expect(resolveInstrumentProfile("electric-bass-finger")).toBe("bass-electric");
    expect(resolveInstrumentProfile("slap-bass")).toBe("bass-electric");
    expect(resolveInstrumentProfile("contrabass")).toBe("bass-acoustic");
    expect(resolveInstrumentProfile("contrabass-pizz")).toBe("bass-acoustic");
    expect(resolveInstrumentProfile("synth-bass")).toBe("bass-synth");
    expect(resolveInstrumentProfile("sub-808")).toBe("bass-synth");
    expect(resolveInstrumentProfile("drum-kit-studio")).toBe("drums-acoustic");
    expect(resolveInstrumentProfile("drum-808")).toBe("drums-electronic");
    expect(resolveInstrumentProfile("drum-tr909")).toBe("drums-electronic");
  });
});

describe("improveChords", () => {
  it("cria progressão funcional de 4 compassos quando entrada está vazia ou só com pausas (maior e menor)", () => {
    const cMajor = scaleContext(0, "major");
    const resMajor = improveChords([], cMajor, "piano", 0);
    expect(resMajor.items).toHaveLength(4);
    expect(resMajor.items.every((c) => !isRest(c))).toBe(true);
    expect(resMajor.items.reduce((s, c) => s + c.duration, 0)).toBe(16);
    expect(resMajor.items.some((c) => c.modifiers.length > 0)).toBe(true);
    expect(resMajor.summary).toContain("keys");

    const aMinor = scaleContext(9, "minor");
    const resMinor = improveChords([makeRest(8), makeRest(8)], aMinor, "epiano", 0);
    expect(resMinor.items).toHaveLength(4);
    expect(resMinor.items.reduce((s, c) => s + c.duration, 0)).toBe(16);
    expect(resMinor.items[0].root).toBe(9);
    expect(resMinor.items[0].quality).toBe("m");
  });

  it("enriquece acordes existentes, insere acordes de preparação e preserva soma exata de beats", () => {
    const cMajor = scaleContext(0, "major");
    const input = [
      makeChord(0, "maj", 4), // C
      makeChord(9, "m", 4), // Am
      makeChord(5, "maj", 4), // F
      makeChord(7, "maj", 4), // G
    ];
    const totalBefore = input.reduce((s, c) => s + c.duration, 0);

    const resKeys = improveChords(input, cMajor, "piano", 0);
    const totalAfter = resKeys.items.reduce((s, c) => s + c.duration, 0);

    expect(totalAfter).toBe(totalBefore);
    expect(resKeys.items.length).toBeGreaterThan(input.length);
    for (const chord of resKeys.items) {
      for (let i = 0; i < chord.modifiers.length; i++) {
        for (let j = i + 1; j < chord.modifiers.length; j++) {
          expect(conflictsWith(chord.modifiers[i], chord.modifiers[j])).toBe(false);
        }
      }
    }
  });

  it("aplica perfis distintos entre keys, plucked e strings-pad e varia por variant de forma determinística", () => {
    const cMajor = scaleContext(0, "major");
    const input = [
      makeChord(0, "maj", 4),
      makeChord(5, "maj", 4),
      makeChord(7, "maj", 4),
      makeChord(0, "maj", 4),
    ];

    const resKeys = improveChords(input, cMajor, "piano", 0);
    const resPlucked = improveChords(input, cMajor, "guitar-nylon", 0);
    const resStrings = improveChords(input, cMajor, "strings", 0);
    const resKeysV1 = improveChords(input, cMajor, "piano", 1);

    expect(resKeys.items[0].voicing).toBe("drop2");
    expect(resPlucked.items[0].voicing).toBe("open");
    expect(resStrings.items[0].voicing).toBe("open");
    // strings-pad fragmenta menos que keys
    expect(resStrings.items.length).toBeLessThan(resKeys.items.length);
    // plucked favorece add9/sus2 enquanto keys inclui 7/maj7 + 9
    expect(resPlucked.items[0].modifiers).not.toEqual(resKeys.items[0].modifiers);
    // variant altera o resultado determinístico
    expect(resKeysV1.items).not.toEqual(resKeys.items);
    // determinismo estrito
    expect(improveChords(input, cMajor, "piano", 0)).toEqual(resKeys);
  });
});

describe("improveMelody", () => {
  it("gera melodia em arco dentro da tessitura do instrumento quando entrada está vazia", () => {
    const cMajor = scaleContext(0, "major");
    const chords = [
      makeChord(0, "maj", 4),
      makeChord(9, "m", 4),
      makeChord(2, "m", 4),
      makeChord(7, "maj", 4),
    ];

    const piccoloRes = improveMelody([], chords, METER_4_4, cMajor, "piccolo", 0);
    const [picLo, picHi] = getInstrument("piccolo").range;
    const minPitch = Math.max(MELODY_MIN_MIDI, picLo);
    const maxPitch = Math.min(MELODY_MAX_MIDI, picHi);

    expect(piccoloRes.items.length).toBeGreaterThan(4);
    for (let i = 0; i < piccoloRes.items.length; i++) {
      const n = piccoloRes.items[i];
      expect(n.pitch).toBeGreaterThanOrEqual(minPitch);
      expect(n.pitch).toBeLessThanOrEqual(maxPitch);
      expect(cMajor.pcSet.has(mod12(n.pitch))).toBe(true);
      if (i > 0) {
        const prev = piccoloRes.items[i - 1];
        expect(prev.start + prev.duration).toBeLessThanOrEqual(n.start + MELODY_EPS);
      }
    }
  });

  it("adiciona complexidade em notas longas e gaps preservando velocity original", () => {
    const cMajor = scaleContext(0, "major");
    const chords = [
      makeChord(0, "maj", 4),
      makeChord(5, "maj", 4),
      makeChord(7, "maj", 4),
      makeChord(0, "maj", 4),
    ];
    const input = [
      makeMelodyNote(72, 0, 2, 0.61), // nota longa com velocity customizada
      makeMelodyNote(76, 4, 1, 0.73), // gap de 2 beats até a próxima
      makeMelodyNote(79, 7, 2, 0.91),
    ];

    const resKeys = improveMelody(input, chords, METER_4_4, cMajor, "piano", 0);
    expect(resKeys.items.length).toBeGreaterThan(input.length);

    // Velocities das notas originais preservadas exatamente nos starts originais
    const at0 = resKeys.items.find((n) => Math.abs(n.start - 0) < MELODY_EPS);
    const at4 = resKeys.items.find((n) => Math.abs(n.start - 4) < MELODY_EPS);
    const at7 = resKeys.items.find((n) => Math.abs(n.start - 7) < MELODY_EPS);
    expect(at0?.velocity).toBe(0.61);
    expect(at4?.velocity).toBe(0.73);
    expect(at7?.velocity).toBe(0.91);

    // Todas as notas na escala ou chord tones e monofônicas
    for (let i = 0; i < resKeys.items.length; i++) {
      const n = resKeys.items[i];
      expect(cMajor.pcSet.has(mod12(n.pitch))).toBe(true);
      if (i > 0) {
        expect(resKeys.items[i - 1].start + resKeys.items[i - 1].duration).toBeLessThanOrEqual(
          n.start + MELODY_EPS,
        );
      }
    }
  });

  it("diferencia wind (respiros), plucked e keys e varia com variant", () => {
    const cMajor = scaleContext(0, "major");
    const chords = [makeChord(0, "maj", 4), makeChord(5, "maj", 4), makeChord(7, "maj", 4)];
    const input = [
      makeMelodyNote(64, 0, 1.5, 0.8),
      makeMelodyNote(67, 3, 1.5, 0.8),
      makeMelodyNote(71, 6, 2.0, 0.8),
      makeMelodyNote(72, 10, 2.0, 0.8),
    ];

    const resWind = improveMelody(input, chords, METER_4_4, cMajor, "flute", 0);
    const resPlucked = improveMelody(input, chords, METER_4_4, cMajor, "guitar-clean", 0);
    const resPluckedV1 = improveMelody(input, chords, METER_4_4, cMajor, "guitar-clean", 1);

    // wind mantém mais respiros do que plucked
    expect(resWind.items.length).toBeLessThan(resPlucked.items.length);
    expect(resPluckedV1.items).not.toEqual(resPlucked.items);
    expect(improveMelody(input, chords, METER_4_4, cMajor, "flute", 0)).toEqual(resWind);
  });
});

describe("improveBassline", () => {
  it("constrói bassline sobre os acordes quando entrada está vazia", () => {
    const cMajor = scaleContext(0, "major");
    const chords = [makeChord(0, "maj", 4), makeChord(5, "maj", 4), makeChord(7, "maj", 4)];

    const res = improveBassline([], chords, METER_4_4, cMajor, "electric-bass-finger", 0);
    expect(res.items.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < res.items.length; i++) {
      const n = res.items[i];
      expect(n.pitch).toBeGreaterThanOrEqual(BASS_MIN_PITCH);
      expect(n.pitch).toBeLessThanOrEqual(BASS_MAX_PITCH);
      if (i > 0) {
        expect(res.items[i - 1].start + res.items[i - 1].duration).toBeLessThanOrEqual(
          n.start + BASS_EPS,
        );
      }
    }
  });

  it("enriquece notas longas com aproximação/quinta/oitava, preserva velocity e diferencia bass-acoustic vs bass-electric", () => {
    const cMajor = scaleContext(0, "major");
    const chords = [
      makeChord(0, "maj", 4),
      makeChord(5, "maj", 4),
      makeChord(7, "maj", 4),
    ];
    const input = [
      makeBassNote(36, 0, 4, 0.72), // C2 por 4 beats antes de F
      makeBassNote(41, 4, 4, 0.68), // F2 por 4 beats antes de G
      makeBassNote(43, 8, 4, 0.77), // G2 por 4 beats
    ];

    const resAcoustic = improveBassline(input, chords, METER_4_4, cMajor, "contrabass", 0);
    const resElectric = improveBassline(input, chords, METER_4_4, cMajor, "electric-bass-finger", 0);
    const resSynth = improveBassline(input, chords, METER_4_4, cMajor, "synth-bass", 0);
    const resElectricV1 = improveBassline(input, chords, METER_4_4, cMajor, "electric-bass-finger", 1);

    expect(resAcoustic.items.length).toBeGreaterThan(input.length);
    expect(resElectric.items.length).toBeGreaterThan(input.length);
    expect(resSynth.items.length).toBeGreaterThan(input.length);

    // Velocity original preservada nos inícios das notas originais
    expect(resAcoustic.items.find((n) => n.start === 0)?.velocity).toBe(0.72);
    expect(resAcoustic.items.find((n) => n.start === 4)?.velocity).toBe(0.68);
    expect(resElectric.items.find((n) => n.start === 8)?.velocity).toBe(0.77);

    // bass-acoustic faz walking em semínimas (duração 1)
    expect(resAcoustic.items.filter((n) => n.start < 4).map((n) => n.duration)).toEqual([1, 1, 1, 1]);
    // bass-electric usa salto de oitava (+12) em síncope
    expect(resElectric.items.some((n) => n.pitch === 36 + 12 && n.start === 1.5)).toBe(true);
    // bass-synth também gera perfil próprio
    expect(resSynth.items).not.toEqual(resAcoustic.items);
    expect(resElectricV1.items).not.toEqual(resElectric.items);
    expect(improveBassline(input, chords, METER_4_4, cMajor, "contrabass", 0)).toEqual(resAcoustic);
  });
});

describe("improveDrums", () => {
  it("cria groove completo adaptado para drums-electronic vs drums-acoustic quando vazio", () => {
    const resAcoustic = improveDrums([], METER_4_4, 2, "drum-kit-studio", 0);
    const resElec = improveDrums([], METER_4_4, 2, "drum-808", 0);

    expect(resAcoustic.items.length).toBeGreaterThan(8);
    expect(resElec.items.length).toBeGreaterThan(8);
    // Eletrônico tem clap (39)
    expect(resElec.items.some((h) => h.pitch === 39)).toBe(true);
    expect(resElec.items).not.toEqual(resAcoustic.items);
  });

  it("aumenta complexidade preservando velocity existente, adicionando crash/virada e respeitando polifonia <= 4", () => {
    const input = [
      makeDrumNote(36, 0, 0.25, 0.91),
      makeDrumNote(38, 1, 0.25, 0.83),
      makeDrumNote(36, 2, 0.25, 0.89),
      makeDrumNote(38, 3, 0.25, 0.84),
      makeDrumNote(36, 4, 0.25, 0.92),
      makeDrumNote(38, 5, 0.25, 0.81),
      makeDrumNote(36, 6, 0.25, 0.9),
      makeDrumNote(38, 7, 0.25, 0.82),
    ];

    const resAcoustic = improveDrums(input, METER_4_4, 2, "drum-kit-studio", 0);
    const resElec = improveDrums(input, METER_4_4, 2, "drum-808", 0);
    const resAcousticV1 = improveDrums(input, METER_4_4, 2, "drum-kit-studio", 1);

    expect(resAcoustic.items.length).toBeGreaterThan(input.length);
    // Crash (49) no beat 0
    expect(resAcoustic.items.some((h) => h.pitch === 49 && Math.abs(h.start - 0) < DRUM_EPS)).toBe(true);
    // Hi-hat fechado (42) e aberto (46)
    expect(resAcoustic.items.some((h) => h.pitch === 42)).toBe(true);
    expect(resAcoustic.items.some((h) => h.pitch === 46)).toBe(true);
    // Virada de toms (50/47/45) no último compasso
    expect(resAcoustic.items.some((h) => h.pitch === 50 && h.start >= 7 - DRUM_EPS)).toBe(true);
    expect(resAcoustic.items.some((h) => h.pitch === 47 && h.start >= 7 - DRUM_EPS)).toBe(true);
    expect(resAcoustic.items.some((h) => h.pitch === 45 && h.start >= 7 - DRUM_EPS)).toBe(true);

    // Velocities originais preservadas
    expect(resAcoustic.items.find((h) => h.pitch === 36 && h.start === 0)?.velocity).toBe(0.91);
    expect(resAcoustic.items.find((h) => h.pitch === 38 && h.start === 1)?.velocity).toBe(0.83);
    expect(resAcoustic.items.find((h) => h.pitch === 36 && h.start === 4)?.velocity).toBe(0.92);

    // Polifonia física <= 4 hits simultâneos por onset
    const checkMaxPolyphony = (hits: typeof resAcoustic.items) => {
      let maxCount = 0;
      for (let i = 0; i < hits.length; i++) {
        const count = hits.filter((h) => Math.abs(h.start - hits[i].start) < DRUM_EPS).length;
        maxCount = Math.max(maxCount, count);
      }
      return maxCount;
    };
    expect(checkMaxPolyphony(resAcoustic.items)).toBeLessThanOrEqual(4);
    expect(checkMaxPolyphony(resElec.items)).toBeLessThanOrEqual(4);

    // Mesmo com entrada já com 5 hits simultâneos no beat 0, saída limita a <= 4
    const denseInput = [
      makeDrumNote(36, 0, 0.25, 0.9),
      makeDrumNote(38, 0, 0.25, 0.8),
      makeDrumNote(42, 0, 0.25, 0.7),
      makeDrumNote(54, 0, 0.25, 0.6),
      makeDrumNote(63, 0, 0.25, 0.6),
    ];
    const resDense = improveDrums(denseInput, METER_4_4, 1, "drum-kit-studio", 0);
    expect(checkMaxPolyphony(resDense.items)).toBeLessThanOrEqual(4);

    // Diferença de perfis, variant e determinismo
    expect(resElec.items.some((h) => h.pitch === 39)).toBe(true);
    expect(resAcousticV1.items).not.toEqual(resAcoustic.items);
    expect(improveDrums(input, METER_4_4, 2, "drum-kit-studio", 0)).toEqual(resAcoustic);
  });
});
