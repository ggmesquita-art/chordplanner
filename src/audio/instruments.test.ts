import { describe, expect, it } from "vitest";
import {
  getDrumAbuseMachineNames,
  getDrumAbuseMachinePack,
  getDrumMachineNames,
  getElectricPianoNames,
  getMalletNames,
  getMellotronNames,
  getSoundfontNames,
} from "smplr";
import { resolveDrumMachineGroup } from "./drumSynth";
import {
  BASS_INSTRUMENT_IDS,
  DRUM_INSTRUMENT_IDS,
  INSTRUMENTS,
  hasInstrument,
  isBassInstrument,
  isDrumInstrument,
} from "./instruments";

const ORIGINAL_65_IDS = [
  "synth-poly",
  "synth-pad",
  "synth-pluck",
  "synth-lead",
  "synth-bell",
  "synth-stab",
  "synth-fmkeys",
  "synth-supersaw",
  "synth-bass",
  "synth-bass-1",
  "piano",
  "epiano",
  "cp80",
  "organ",
  "pipe-organ",
  "harpsichord",
  "celesta",
  "guitar-nylon",
  "guitar-steel",
  "guitar-clean",
  "guitar-od",
  "harp",
  "banjo",
  "strings",
  "violin",
  "cello",
  "contrabass",
  "contrabass-pizz",
  "electric-bass-finger",
  "electric-bass-pick",
  "fretless-bass",
  "slap-bass",
  "tenor-sax",
  "clarinet",
  "flute",
  "brass",
  "harmonica",
  "accordion",
  "vibraphone",
  "marimba",
  "xylophone",
  "glockenspiel",
  "kalimba",
  "steel-drum",
  "tubular-bells",
  "sitar",
  "koto",
  "shamisen",
  "shakuhachi",
  "bagpipe",
  "shehnai",
  "dulcimer",
  "pan-flute",
  "oud",
  "qanun",
  "santur",
  "cimbalom",
  "guzheng",
  "erhu",
  "ney",
  "gamelan",
  "drum-kit-studio",
  "drum-808",
  "drum-lm2",
  "drum-rz1",
] as const;

describe("catálogo expandido de instrumentos", () => {
  it("possui >= 170 instrumentos com IDs únicos e tessituras válidas", () => {
    expect(INSTRUMENTS.length).toBeGreaterThanOrEqual(170);
    const ids = new Set(INSTRUMENTS.map((i) => i.id));
    expect(ids.size).toBe(INSTRUMENTS.length);
    for (const i of INSTRUMENTS) {
      expect(i.range[0], i.id).toBeLessThan(i.range[1]);
    }
  });

  it("preserva todos os 65 IDs originais sem remoção ou renomeação", () => {
    expect(ORIGINAL_65_IDS).toHaveLength(65);
    for (const id of ORIGINAL_65_IDS) {
      expect(hasInstrument(id), id).toBe(true);
    }
  });

  it("cobre todos os 128 instrumentos GM do Soundfont sem lacunas", () => {
    const gmNames = new Set(getSoundfontNames());
    expect(gmNames.size).toBe(128);
    const covered = new Set(
      INSTRUMENTS.filter((i) => i.engine === "sampler" && !i.approximates && !i.isDrum && i.source.gm).map((i) => i.source.gm!),
    );
    for (const name of gmNames) {
      expect(covered.has(name), `GM ausente: ${name}`).toBe(true);
    }
  });

  it("valida todos os nomes de fontes smplr e fallbacks GM contra o smplr real", () => {
    const soundfontSet = new Set(getSoundfontNames());
    const mellotronSet = new Set(getMellotronNames());
    const epSet = new Set(getElectricPianoNames());
    const malletSet = new Set(getMalletNames());
    const drumMachineSet = new Set(getDrumMachineNames());
    const drumAbuseSet = new Set(getDrumAbuseMachineNames());

    for (const inst of INSTRUMENTS) {
      if (inst.engine !== "sampler") continue;
      expect(inst.source.gm, `${inst.id} sem fallback gm`).toBeTruthy();
      expect(soundfontSet.has(inst.source.gm!), `${inst.id} gm inválido: ${inst.source.gm}`).toBe(true);

      const src = inst.source.smplr;
      expect(src, `${inst.id} sem source.smplr`).toBeTruthy();
      if (!src) continue;

      switch (src.kind) {
        case "soundfont":
          expect(soundfontSet.has(src.name), `${inst.id} soundfont inválido: ${src.name}`).toBe(true);
          break;
        case "mellotron":
          expect(mellotronSet.has(src.name), `${inst.id} mellotron inválido: ${src.name}`).toBe(true);
          break;
        case "electric-piano":
          expect(epSet.has(src.name), `${inst.id} electric-piano inválido: ${src.name}`).toBe(true);
          break;
        case "mallet":
          expect(malletSet.has(src.name), `${inst.id} mallet inválido: ${src.name}`).toBe(true);
          break;
        case "drum-machine":
          expect(drumMachineSet.has(src.name), `${inst.id} drum-machine inválido: ${src.name}`).toBe(true);
          break;
        case "drum-abuse":
          expect(drumAbuseSet.has(src.name), `${inst.id} drum-abuse inválido: ${src.name}`).toBe(true);
          expect(getDrumAbuseMachinePack(src.name), `${inst.id} sem pack DrumAbuse`).toBeTruthy();
          break;
      }
    }
  });

  it("mantém isDrumInstrument, isBassInstrument, DRUM_INSTRUMENT_IDS e BASS_INSTRUMENT_IDS coerentes", () => {
    const drumExpected = INSTRUMENTS.filter((i) => i.category === "drums").map((i) => i.id);
    expect(DRUM_INSTRUMENT_IDS).toEqual(drumExpected);
    for (const id of DRUM_INSTRUMENT_IDS) {
      expect(isDrumInstrument(id), id).toBe(true);
      expect(isBassInstrument(id), id).toBe(false);
    }

    const expectedBass = [
      "synth-bass",
      "reese-bass",
      "acid-bass",
      "sub-808",
      "synth-bass-1",
      "synth-bass-2",
      "contrabass-pizz",
      "electric-bass-finger",
      "electric-bass-pick",
      "fretless-bass",
      "slap-bass",
      "slap-bass-2",
      "contrabass",
    ];
    expect(new Set(BASS_INSTRUMENT_IDS)).toEqual(new Set(expectedBass));
    for (const id of BASS_INSTRUMENT_IDS) {
      expect(isBassInstrument(id), id).toBe(true);
      expect(isDrumInstrument(id), id).toBe(false);
    }
  });

  it("mapeia grupos reais de DrumAbuse (Hi-Hat Closed, Hi-Hat Open, Rim, Cabasa)", () => {
    const tr909Groups = ["Clap", "Crash", "Hi-Hat Closed", "Hi-Hat Open", "Kick", "Ride", "Rim", "Snare", "Tom"];
    expect(resolveDrumMachineGroup(36, tr909Groups)).toBe("Kick");
    expect(resolveDrumMachineGroup(37, tr909Groups)).toBe("Rim");
    expect(resolveDrumMachineGroup(38, tr909Groups)).toBe("Snare");
    expect(resolveDrumMachineGroup(42, tr909Groups)).toBe("Hi-Hat Closed");
    expect(resolveDrumMachineGroup(46, tr909Groups)).toBe("Hi-Hat Open");
    expect(resolveDrumMachineGroup(54, ["Cabasa", "Kick"])).toBe("Cabasa");
  });
});
