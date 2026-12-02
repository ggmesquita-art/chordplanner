import { Midi } from "@tonejs/midi";
import { describe, expect, it } from "vitest";
import { scaleContext } from "../core/diatonic";
import { buildPatchFromMidi, parseMidiFile, type MidiImportRole } from "./midiImport";

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe("midiImport", () => {
  it("detecta 4 pistas (acordes, melodia, baixo GM 33, bateria canal 10) e converte em patch", () => {
    const midi = new Midi();
    const ppq = midi.header.ppq; // 480 por padrao
    midi.header.setTempo(128);
    midi.header.timeSignatures = [{ ticks: 0, timeSignature: [4, 4] }];
    midi.header.update();

    // 1. Acordes polifonicos (Cmaj7 no compasso 1, Fmaj7 no compasso 2)
    const chordsTrack = midi.addTrack();
    chordsTrack.name = "Piano";
    chordsTrack.channel = 0;
    chordsTrack.instrument.number = 0;
    for (const pitch of [60, 64, 67, 71]) {
      chordsTrack.addNote({ midi: pitch, ticks: 0, durationTicks: ppq * 4, velocity: 0.8 });
    }
    for (const pitch of [65, 69, 72, 76]) {
      chordsTrack.addNote({ midi: pitch, ticks: ppq * 4, durationTicks: ppq * 4, velocity: 0.8 });
    }

    // 2. Melodia monofonica
    const melodyTrack = midi.addTrack();
    melodyTrack.name = "Flauta";
    melodyTrack.channel = 1;
    melodyTrack.instrument.number = 73;
    melodyTrack.addNote({ midi: 72, ticks: 0, durationTicks: ppq, velocity: 0.85 });
    melodyTrack.addNote({ midi: 74, ticks: ppq, durationTicks: ppq, velocity: 0.85 });
    melodyTrack.addNote({ midi: 76, ticks: ppq * 2, durationTicks: ppq * 2, velocity: 0.9 });

    // 3. Baixo GM 33 (Electric Bass Finger)
    const bassTrack = midi.addTrack();
    bassTrack.name = "Baixo";
    bassTrack.channel = 2;
    bassTrack.instrument.number = 33;
    bassTrack.addNote({ midi: 36, ticks: 0, durationTicks: ppq * 2, velocity: 0.8 });
    bassTrack.addNote({ midi: 41, ticks: ppq * 4, durationTicks: ppq * 2, velocity: 0.8 });

    // 4. Bateria canal 10 (0-based = 9)
    const drumsTrack = midi.addTrack();
    drumsTrack.name = "Bateria";
    drumsTrack.channel = 9;
    drumsTrack.addNote({ midi: 36, ticks: 0, durationTicks: Math.round(ppq / 2), velocity: 0.9 });
    drumsTrack.addNote({ midi: 38, ticks: ppq, durationTicks: Math.round(ppq / 2), velocity: 0.85 });
    drumsTrack.addNote({ midi: 42, ticks: ppq * 2, durationTicks: Math.round(ppq / 2), velocity: 0.7 });

    const buffer = toArrayBuffer(midi.toArray());
    const parsed = parseMidiFile(buffer, "arranjo.mid");

    expect(parsed.filename).toBe("arranjo.mid");
    expect(parsed.bpm).toBe(128);
    expect(parsed.meter).toEqual([4, 4]);
    expect(parsed.totalBars).toBe(2);
    expect(parsed.tracks).toHaveLength(4);

    expect(parsed.tracks[0].suggestedRole).toBe("chords");
    expect(parsed.tracks[1].suggestedRole).toBe("melody");
    expect(parsed.tracks[2].suggestedRole).toBe("bass");
    expect(parsed.tracks[3].suggestedRole).toBe("drums");

    const roleByTrack: Record<number, MidiImportRole> = Object.fromEntries(
      parsed.tracks.map((t) => [t.index, t.suggestedRole]),
    );

    const patch = buildPatchFromMidi(parsed, roleByTrack, {
      ctx: scaleContext(0, "major"),
    });

    expect(patch.bpm).toBe(128);
    expect(patch.meter).toEqual([4, 4]);
    expect(patch.chords).toBeDefined();
    expect(patch.chords!.length).toBeGreaterThanOrEqual(2);
    expect(patch.chords![0].root).toBe(0); // C
    expect(patch.chords![1].root).toBe(5); // F

    expect(patch.melody).toBeDefined();
    expect(patch.melody!.map((n) => n.pitch)).toEqual([72, 74, 76]);

    expect(patch.bassline).toBeDefined();
    expect(patch.bassline!.map((n) => n.pitch)).toEqual([36, 41]);

    expect(patch.drums).toBeDefined();
    expect(patch.drums!.map((n) => n.pitch)).toEqual([36, 38, 42]);
  });

  it("rejeita buffer vazio ou arquivo MIDI invalido com erro claro", () => {
    expect(() => parseMidiFile(new ArrayBuffer(0), "vazio.mid")).toThrow(/vazio/i);
    const junk = new TextEncoder().encode("not a midi file").buffer;
    expect(() => parseMidiFile(junk, "lixo.mid")).toThrow(/inválido/i);
  });
});
