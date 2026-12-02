import { describe, expect, it } from "vitest";
import { classifyDrumPitch, resolveDrumMachineGroup } from "./drumSynth";
import { hasInstrument, isBassInstrument, isDrumInstrument } from "./instruments";
import { computeTrackGain, DEFAULT_MIXER, type MixerState } from "./status";

describe("classifyDrumPitch", () => {
  it("classifica toda a faixa principal de peças GM (35..81)", () => {
    expect(classifyDrumPitch(35)).toBe("kick");
    expect(classifyDrumPitch(36)).toBe("kick");
    expect(classifyDrumPitch(37)).toBe("rimshot");
    expect(classifyDrumPitch(38)).toBe("snare");
    expect(classifyDrumPitch(40)).toBe("snare");
    expect(classifyDrumPitch(39)).toBe("clap");
    expect(classifyDrumPitch(42)).toBe("hihat-closed");
    expect(classifyDrumPitch(44)).toBe("hihat-closed");
    expect(classifyDrumPitch(46)).toBe("hihat-open");
    expect(classifyDrumPitch(41)).toBe("tom-low");
    expect(classifyDrumPitch(43)).toBe("tom-low");
    expect(classifyDrumPitch(45)).toBe("tom-mid");
    expect(classifyDrumPitch(47)).toBe("tom-mid");
    expect(classifyDrumPitch(48)).toBe("tom-high");
    expect(classifyDrumPitch(50)).toBe("tom-high");
    expect(classifyDrumPitch(49)).toBe("crash");
    expect(classifyDrumPitch(57)).toBe("crash");
    expect(classifyDrumPitch(51)).toBe("ride");
    expect(classifyDrumPitch(53)).toBe("ride");
    expect(classifyDrumPitch(59)).toBe("ride");
    expect(classifyDrumPitch(54)).toBe("tambourine");
    expect(classifyDrumPitch(69)).toBe("tambourine");
    expect(classifyDrumPitch(70)).toBe("tambourine");
    expect(classifyDrumPitch(56)).toBe("cowbell");
    expect(classifyDrumPitch(60)).toBe("conga");
    expect(classifyDrumPitch(63)).toBe("conga");
    expect(classifyDrumPitch(64)).toBe("conga");
    expect(classifyDrumPitch(75)).toBe("claves");
  });
});

describe("resolveDrumMachineGroup", () => {
  it("faz match exato e fallback de grupo quando disponível", () => {
    expect(resolveDrumMachineGroup(36, ["kick", "snare", "hihat"])).toBe("kick");
    expect(resolveDrumMachineGroup(42, ["Kick", "Closed-HiHat"])).toBe("Closed-HiHat");
    // Clap (39) faz fallback para snare se clap não existir no kit
    expect(resolveDrumMachineGroup(39, ["kick", "snare"])).toBe("snare");
    // Open HH (46) faz fallback para hihat
    expect(resolveDrumMachineGroup(46, ["kick", "hihat"])).toBe("hihat");
  });

  it("retorna null quando nenhum grupo compatível existe", () => {
    expect(resolveDrumMachineGroup(56, ["kick", "snare", "hihat"])).toBeNull();
    expect(resolveDrumMachineGroup(49, [])).toBeNull();
  });
});

describe("computeTrackGain (mixer 4 buses)", () => {
  it("solo em drums silencia chords, melody e bass", () => {
    const mix: MixerState = {
      ...structuredClone(DEFAULT_MIXER),
      drums: { volume: 1.2, muted: false, solo: true },
    };
    expect(computeTrackGain(mix, "drums")).toBe(1.2);
    expect(computeTrackGain(mix, "chords")).toBe(0);
    expect(computeTrackGain(mix, "melody")).toBe(0);
    expect(computeTrackGain(mix, "bass")).toBe(0);
  });

  it("mute em bass silencia apenas bass", () => {
    const mix: MixerState = {
      ...structuredClone(DEFAULT_MIXER),
      bass: { volume: 1, muted: true, solo: false },
    };
    expect(computeTrackGain(mix, "bass")).toBe(0);
    expect(computeTrackGain(mix, "chords")).toBe(1);
    expect(computeTrackGain(mix, "melody")).toBe(1);
    expect(computeTrackGain(mix, "drums")).toBe(1);
  });

  it("trata defensivamente pista ausente no objeto de mix", () => {
    const partial = {
      chords: { volume: 0.8, muted: false, solo: false },
      melody: { volume: 0.9, muted: false, solo: false },
    } as unknown as MixerState;
    expect(computeTrackGain(partial, "drums")).toBe(1);
    expect(computeTrackGain(partial, "chords")).toBe(0.8);
  });
});

describe("catálogo de bateria e baixo", () => {
  it("reconhece os novos kits de bateria e baixos", () => {
    for (const id of ["drum-kit-studio", "drum-808", "drum-lm2", "drum-rz1"]) {
      expect(hasInstrument(id)).toBe(true);
      expect(isDrumInstrument(id)).toBe(true);
    }
    expect(isDrumInstrument("piano")).toBe(false);
    expect(isDrumInstrument("electric-bass-finger")).toBe(false);

    for (const id of ["electric-bass-finger", "electric-bass-pick", "fretless-bass", "slap-bass", "synth-bass", "synth-bass-1"]) {
      expect(hasInstrument(id)).toBe(true);
      expect(isBassInstrument(id)).toBe(true);
    }
  });
});
