// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { makeBassNote } from "../core/bassline";
import { makeChord, makeRest, type Chord } from "../core/chords";
import { makeMelodyNote } from "../core/melody";
import type { Modifier } from "../core/modifiers";
import { chordKind } from "../core/notation";
import { makeBlock, makeSong, type Song } from "../core/song";
import { songToAbc } from "./abc";
import { songToChordPro } from "./chordpro";
import { songToMusicXml } from "./musicxml";

const mk = (root: number, quality: Chord["quality"], duration: number, modifiers: Modifier[] = [], bass?: number): Chord => ({ ...makeChord(root, quality, duration), modifiers, ...(bass !== undefined ? { bass } : {}) });

function fixture(): Song {
  const song = makeSong();
  song.bpm = 100;
  const a = song.blocks[song.arrangement[0].blockId];
  a.name = 'Verso & <"A">';
  a.chords = [
    mk(0, "maj", 2, [], 4), // C/E
    mk(9, "m", 3, [{ kind: "ext", value: 7 }]), // Am7 cruza a barra (2..5)
    mk(7, "maj", 0.5, [], 11), // G/B (meio tempo)
    mk(7, "maj", 1.5, [{ kind: "ext", value: 9 }]), // G9
    mk(5, "maj", 1),
  ];
  a.ending = [mk(4, "maj", 4, [{ kind: "ext", value: 7 }, { kind: "alt", value: "b9" }])];
  song.arrangement[0].repeat = 2;
  const b = makeBlock("Refrão", 1, [mk(10, "maj", 3, [{ kind: "ext", value: 7 }]), mk(3, "maj", 3), mk(0, "m", 2, [{ kind: "ext", value: 7 }])]);
  b.meter = [3, 4];
  b.bpm = 120;
  b.key = { tonic: 3, scaleId: "major" };
  song.blocks[b.id] = b;
  song.arrangement.push({ id: "x", blockId: b.id, repeat: 1 });
  return song;
}

const bareSong = (chords: Chord[]) => {
  const song = makeSong();
  song.blocks[song.arrangement[0].blockId].chords = chords;
  return song;
};

describe("MusicXML", () => {
  const xml = songToMusicXml(fixture(), { title: "Teste & <cia>" });
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const parts = [...doc.getElementsByTagName("part")];

  it("é XML bem-formado, com título e rehearsal escapados", () => {
    expect(doc.getElementsByTagName("parsererror").length).toBe(0);
    expect(doc.getElementsByTagName("work-title")[0].textContent).toBe("Teste & <cia>");
    expect(xml).toContain("<!DOCTYPE score-partwise");
    expect([...doc.getElementsByTagName("rehearsal")].map((e) => e.textContent)).toEqual(['Verso & <"A">', 'Verso & <"A"> (2)', "Refrão"]);
  });

  it("soma das durações de cada compasso = capacidade (ambas as partes)", () => {
    expect(parts.length).toBe(2);
    for (const part of parts) {
      let divisions = 0;
      let beats = 4;
      let beatType = 4;
      const measures = [...part.getElementsByTagName("measure")];
      expect(measures.length).toBe(7); // 2 + 2 (casa 2) + 3 (Refrão, 3/4)
      for (const m of measures) {
        divisions = Number(m.getElementsByTagName("divisions")[0]?.textContent ?? divisions);
        beats = Number(m.getElementsByTagName("beats")[0]?.textContent ?? beats);
        beatType = Number(m.getElementsByTagName("beat-type")[0]?.textContent ?? beatType);
        const sum = [...m.getElementsByTagName("note")].filter((n) => !n.getElementsByTagName("chord").length).reduce((acc, n) => acc + Number(n.getElementsByTagName("duration")[0].textContent), 0);
        expect(sum).toBe((beats * divisions * 4) / beatType);
      }
    }
  });

  it("acorde que atravessa a barra vira nota ligada (tie start/stop)", () => {
    const [m1, m2] = [...parts[0].getElementsByTagName("measure")];
    const ties = (m: Element) => [...m.getElementsByTagName("tie")].map((t) => t.getAttribute("type"));
    expect(ties(m1).filter((t) => t === "start").length).toBe(4); // Am7: 4 notas
    expect(ties(m2).filter((t) => t === "stop").length).toBe(4);
    expect(m2.getElementsByTagName("tied").length).toBeGreaterThan(0);
  });

  it("harmony: root/alter, kind, text, bass e degree", () => {
    const h = [...doc.getElementsByTagName("harmony")].map((e) => ({
      step: e.getElementsByTagName("root-step")[0].textContent,
      alter: e.getElementsByTagName("root-alter")[0]?.textContent ?? null,
      kind: e.getElementsByTagName("kind")[0].textContent,
      text: e.getElementsByTagName("kind")[0].getAttribute("text"),
      bass: e.getElementsByTagName("bass-step")[0]?.textContent ?? null,
      degrees: [...e.getElementsByTagName("degree")].map((d) => `${d.getElementsByTagName("degree-value")[0].textContent}/${d.getElementsByTagName("degree-alter")[0].textContent}/${d.getElementsByTagName("degree-type")[0].textContent}`),
    }));
    expect(h[0]).toMatchObject({ step: "C", kind: "major", bass: "E" });
    expect(h[1]).toMatchObject({ step: "A", kind: "minor-seventh", text: "m7" });
    expect(h[2]).toMatchObject({ step: "G", bass: "B" });
    expect(h[3]).toMatchObject({ step: "G", kind: "dominant-ninth", text: "9" });
    const e7 = h.find((x) => x.step === "E");
    expect(e7).toMatchObject({ kind: "dominant", degrees: ["9/-1/add"] });
    expect(h.find((x) => x.step === "B")).toMatchObject({ alter: "-1", kind: "dominant", text: "7" });
  });

  it("armadura, compasso e andamento mudam no bloco com tom próprio", () => {
    const measures = [...parts[0].getElementsByTagName("measure")];
    expect(measures[0].getElementsByTagName("fifths")[0].textContent).toBe("0");
    const m5 = measures[4];
    expect(m5.getElementsByTagName("fifths")[0].textContent).toBe("-3");
    expect(m5.getElementsByTagName("mode")[0].textContent).toBe("major");
    expect(m5.getElementsByTagName("beats")[0].textContent).toBe("3");
    expect([...doc.getElementsByTagName("sound")].map((e) => e.getAttribute("tempo"))).toEqual(["100", "120"]);
  });

  it("pausa preenche o compasso incompleto e meio tempo vira colcheia", () => {
    const m7 = [...parts[0].getElementsByTagName("measure")][6];
    expect(m7.getElementsByTagName("rest").length).toBe(1);
    expect(xml).toContain("<type>eighth</type>"); // G/B: meio tempo
  });

  it("acidentes na grafia técnica: Bb7 em Mib usa notas da armadura; E7(b9) pede ♯ explícito", () => {
    const notes = (m: Element) => [...m.getElementsByTagName("note")].map((n) => `${n.getElementsByTagName("step")[0]?.textContent}${n.getElementsByTagName("alter")[0]?.textContent ?? ""}`);
    const measures = [...parts[0].getElementsByTagName("measure")];
    expect(notes(measures[4])).toEqual(["B-1", "D", "F", "A-1"]);
    expect(measures[4].getElementsByTagName("accidental").length).toBe(0);
    expect(notes(measures[3])).toEqual(["E", "G1", "B", "D", "F"]);
    expect(measures[3].getElementsByTagName("accidental")[0].textContent).toBe("sharp");
  });
});

describe("chordKind", () => {
  const k = (c: Chord) => chordKind(c);
  it("mapeia qualidades e extensões", () => {
    expect(k(mk(0, "m", 4, [{ kind: "ext", value: "maj7" }])).kind).toBe("major-minor");
    expect(k(mk(0, "dim", 4, [{ kind: "ext", value: 7 }])).kind).toBe("half-diminished");
    expect(k(mk(0, "dim", 4, [{ kind: "ext", value: 6 }])).kind).toBe("diminished-seventh");
    expect(k(mk(0, "aug", 4)).kind).toBe("augmented");
    expect(k(mk(0, "sus4", 4)).kind).toBe("suspended-fourth");
    expect(k(mk(0, "sus2", 4)).kind).toBe("suspended-second");
    expect(k(mk(0, "maj", 4, [{ kind: "ext", value: 6 }])).kind).toBe("major-sixth");
    expect(k(mk(0, "m", 4, [{ kind: "ext", value: 6 }])).kind).toBe("minor-sixth");
    expect(k(mk(0, "maj", 4, [{ kind: "ext", value: "maj7" }, { kind: "ext", value: 9 }])).kind).toBe("major-ninth");
    expect(k(mk(0, "m", 4, [{ kind: "ext", value: 11 }])).kind).toBe("minor-11th");
    expect(k(mk(0, "maj", 4, [{ kind: "ext", value: 13 }])).kind).toBe("dominant-13th");
    expect(k(mk(0, "5", 4)).kind).toBe("power");
  });
  it("graus para o que o kind não cobre", () => {
    expect(k(mk(0, "maj", 4, [{ kind: "ext", value: 7 }, { kind: "alt", value: "#11" }])).degrees).toEqual([{ value: 11, alter: 1, type: "add" }]);
    expect(k(mk(0, "maj", 4, [{ kind: "ext", value: 9 }, { kind: "alt", value: "#9" }])).degrees).toEqual([{ value: 9, alter: 1, type: "alter" }]);
    expect(k(mk(0, "maj", 4, [{ kind: "add", value: 9 }, { kind: "omit", value: 5 }])).degrees).toEqual([
      { value: 9, alter: 0, type: "add" },
      { value: 5, alter: 0, type: "subtract" },
    ]);
    expect(k(mk(0, "maj", 4, [{ kind: "sus", value: 4 }, { kind: "ext", value: 7 }])).degrees).toEqual([{ value: 7, alter: -1, type: "add" }]);
  });
});

/** Soma (em semibreves) de cada compasso de uma voz ABC, seguindo M:/L: do cabeçalho e inline. */
function abcBarSums(abc: string, voice: "V:1" | "V:2") {
  const lines = abc.split("\n");
  let meter = lines.find((l) => l.startsWith("M:"))!.slice(2).split("/").map(Number);
  const unit = Number(lines.find((l) => l.startsWith("L:1/"))!.slice(4));
  const sums: { sum: number; meter: number[] }[] = [];
  let current = "";
  for (const line of lines) {
    if (line.startsWith("V:")) current = line.slice(0, 3);
    else if (current === voice && !/^[A-Z%]:|^%%/.test(line)) {
      let text = line.replace(/"[^"]*"/g, "");
      for (const f of text.matchAll(/\[M:(\d+)\/(\d+)\]/g)) meter = [Number(f[1]), Number(f[2])];
      text = text.replace(/\[[KMQ]:[^\]]*\]/g, "");
      for (const bar of text.split(/\|\]?/).map((b) => b.trim()).filter(Boolean)) {
        let sum = 0;
        for (const t of bar.matchAll(/(\[[^\]]+\]|[=^_]*[A-Ga-gz][,']*)(\d*)-?/g)) sum += (t[2] ? Number(t[2]) : 1) / unit;
        sums.push({ sum, meter: [...meter] });
      }
    }
  }
  return sums;
}

describe("ABC", () => {
  const abc = songToAbc(fixture(), { title: "Teste" });
  it("cabeçalho, símbolos, ligadura, anotação de bloco e mudanças inline", () => {
    expect(abc).toMatch(/^X:1\nT:Teste\nM:4\/4\nL:1\/8\nQ:1\/4=100\n/);
    expect(abc).toContain("K:C\n");
    expect(abc).toContain('"C/E"[CEG]4');
    expect(abc).toContain('"Am7"[A,CEG]4- | [A,CEG]2'); // ligadura através da barra
    expect(abc).toContain('"G/B"[G,B,D]'); // meio tempo = 1 unidade de colcheia
    expect(abc).toContain('"G9"[G,B,DFA]3');
    expect(abc).toContain('"E7(b9)"[E^GBdf]8');
    expect(abc).toContain("[K:Eb][M:3/4][Q:1/4=120]");
    expect(abc).toContain('"^Refrão"');
    expect(abc).toContain("z2 |]");
  });
  it("soma das durações de cada compasso = capacidade (duas vozes)", () => {
    for (const v of ["V:1", "V:2"] as const) {
      const bars = abcBarSums(abc, v);
      expect(bars.length).toBe(7);
      for (const b of bars) expect(b.sum).toBeCloseTo(b.meter[0] / b.meter[1], 9);
    }
  });
});

describe("ChordPro", () => {
  const cho = songToChordPro(fixture(), undefined, { title: "Teste" });
  it("diretivas, seções, repetição ×N e casa 2", () => {
    expect(cho).toContain("{title: Teste}");
    expect(cho).toContain("{tempo: 100}\n{time: 4/4}");
    expect(cho).toContain('{start_of_verse: Verso & <"A"> ×2}');
    expect(cho).toContain("|: [C/E] . [Am7] . | 1. . [G/B]~[G9] . [F] :| 2. [E7(b9)] . . . |");
    expect(cho).toContain("{key: Eb}\n{tempo: 120}\n{time: 3/4}");
    expect(cho).toContain("| [Bb7] . . | [Eb] . . | [Cm7] . . |");
    expect(cho.match(/\{end_of_verse\}/g)?.length).toBe(2);
  });
  it("repetição sem casa 2 e inversão de grafia por bloco", () => {
    const song = bareSong([mk(10, "maj", 4), mk(0, "maj", 4)]);
    song.arrangement[0].repeat = 3;
    const out = songToChordPro(song, () => (pc) => ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"][pc]);
    expect(out).toContain("|: [Bb] . . . | [C] . . . :|");
    expect(out).toContain("×3");
  });
});

describe("correções da revisão", () => {
  it("ChordPro: chaves e quebras de linha no título não fecham a diretiva", () => {
    const out = songToChordPro(bareSong([mk(0, "maj", 4)]), undefined, { title: "Song {live}\nX" });
    expect(out.split("\n")[0]).toBe("{title: Song live X}");
  });

  it("MusicXML: Ré dórico sai com mode dorian (fifths 0 + minor seria Lá menor)", () => {
    const xml = songToMusicXml(bareSong([mk(2, "m", 4)]), { keyFor: () => ({ tonic: 2, scaleId: "dorian" }) });
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("fifths")[0].textContent).toBe("0");
    expect(doc.getElementsByTagName("mode")[0].textContent).toBe("dorian");
  });
});

function melodyFixture(): Song {
  const song = makeSong();
  song.bpm = 110;
  song.melodyInstrument = "flute";
  const a = song.blocks[song.arrangement[0].blockId];
  a.name = "Tema";
  a.key = { tonic: 5, scaleId: "major" }; // F maior (1 bemol: B♭)
  a.chords = [makeChord(5, "maj", 2), makeRest(1.75), makeChord(0, "maj", 0.25), makeChord(5, "maj", 4)];
  a.melody = [
    makeMelodyNote(70, 0, 1.5), // Bb4
    makeMelodyNote(69, 1.5, 0.25), // semicolcheia A4
    makeMelodyNote(67, 2, 2), // G4 sobre N.C.
    makeMelodyNote(65, 4, 2), // F4
  ];
  a.melodyEnding = [makeMelodyNote(77, 0, 4)]; // F5 na casa 2
  song.arrangement[0].repeat = 2;

  const solo = makeBlock("SoloMel", 1, []);
  solo.melody = [makeMelodyNote(60, 0, 4)];
  song.blocks[solo.id] = solo;
  song.arrangement.push({ id: "solo", blockId: solo.id, repeat: 1 });
  return song;
}

describe("Etapa 6: Melodia, N.C. e 0.25 tempo nos exportadores", () => {
  it("MusicXML com melodia gera 3 partes (P1 Melodia, P2 Acordes, P3 Baixo), <kind>none</kind> e 16th", () => {
    const xml = songToMusicXml(melodyFixture(), { title: "Melodia v4" });
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("parsererror").length).toBe(0);

    const partNames = [...doc.getElementsByTagName("part-name")].map((p) => p.textContent);
    expect(partNames).toEqual(["Melodia", "Acordes", "Baixo"]);

    const parts = [...doc.getElementsByTagName("part")];
    expect(parts).toHaveLength(3);
    for (const part of parts) {
      let divisions = 0;
      let beats = 4;
      let beatType = 4;
      const measures = [...part.getElementsByTagName("measure")];
      expect(measures).toHaveLength(5); // 2 + 2 (casa 2) + 1 (bloco só de melodia)
      for (const m of measures) {
        divisions = Number(m.getElementsByTagName("divisions")[0]?.textContent ?? divisions);
        beats = Number(m.getElementsByTagName("beats")[0]?.textContent ?? beats);
        beatType = Number(m.getElementsByTagName("beat-type")[0]?.textContent ?? beatType);
        const sum = [...m.getElementsByTagName("note")]
          .filter((n) => !n.getElementsByTagName("chord").length)
          .reduce((acc, n) => acc + Number(n.getElementsByTagName("duration")[0].textContent), 0);
        expect(sum).toBe((beats * divisions * 4) / beatType);
      }
    }

    // B♭4 em F maior na P1 sai grafado como step B, alter -1
    const firstNote = parts[0].getElementsByTagName("measure")[0].getElementsByTagName("note")[0];
    expect(firstNote.getElementsByTagName("step")[0].textContent).toBe("B");
    expect(firstNote.getElementsByTagName("alter")[0].textContent).toBe("-1");
    expect(xml).toContain("<type>16th</type>");
    expect(xml).toContain('<kind text="N.C.">none</kind>');
    // Último compasso da 2ª passada usa melodyEnding (F5)
    const p1Measures = [...parts[0].getElementsByTagName("measure")];
    expect(p1Measures[3].getElementsByTagName("octave")[0].textContent).toBe("5");
  });

  it("ABC com melodia emite 3 vozes, L:1/16 e 'N.C.' com soma exata por compasso", () => {
    const abc = songToAbc(melodyFixture(), { title: "ABC v4" });
    expect(abc).toContain("L:1/16\n");
    expect(abc).toContain("%%score {1 | 2 | 3}");
    expect(abc).toContain('V:1 clef=treble name="Melodia"');
    expect(abc).toContain('V:2 clef=treble name="Acordes"');
    expect(abc).toContain('V:3 clef=bass name="Baixo"');
    expect(abc).toContain('"N.C."');
    const lines = abc.split("\n");
    const unit = Number(lines.find((l) => l.startsWith("L:1/"))!.slice(4));
    for (const v of ["V:1", "V:2", "V:3"] as const) {
      let current = "";
      const sums: number[] = [];
      for (const line of lines) {
        if (line.startsWith("V:")) current = line.slice(0, 3);
        else if (current === v && !/^[A-Z%]:|^%%/.test(line)) {
          const text = line.replace(/"[^"]*"/g, "").replace(/\[[KMQ]:[^\]]*\]/g, "");
          for (const bar of text.split(/\|\]?/).map((b) => b.trim()).filter(Boolean)) {
            let sum = 0;
            for (const t of bar.matchAll(/(\[[^\]]+\]|[=^_]*[A-Ga-gz][,']*)(\d*)-?/g)) sum += (t[2] ? Number(t[2]) : 1) / unit;
            sums.push(sum);
          }
        }
      }
      expect(sums).toHaveLength(5);
      for (const s of sums) expect(s).toBeCloseTo(1, 9);
    }
  });

  it("ChordPro emite [N.C.], sub-tempos 0.25 e bloco só de melodia", () => {
    const cho = songToChordPro(melodyFixture(), undefined, { title: "CHO v4" });
    expect(cho).toContain("[F] . [N.C.] .~[C]");
    expect(cho).toContain("{start_of_verse: SoloMel}");
    expect(cho).toContain("| [N.C.] . . . |");

    const song = bareSong([mk(0, "maj", 4)]);
    song.blocks[song.arrangement[0].blockId].melody = [makeMelodyNote(64, 0, 8)];
    expect(songToChordPro(song, undefined, { title: "Ext" })).toContain("| [C] . . . | [N.C.] . . . |");
  });
});

function basslineFixture(withMelody = false): Song {
  const song = makeSong();
  song.bpm = 120;
  const a = song.blocks[song.arrangement[0].blockId];
  a.name = "Groove";
  a.chords = [mk(0, "maj", 4), mk(7, "maj", 4)];
  a.bassline = [
    makeBassNote(36, 0, 1.5), // C2 (semínima pontuada) + pausa de colcheia em 1.5..2
    makeBassNote(43, 2, 0.5), // G2 (colcheia)
    makeBassNote(40, 2.5, 2), // E2 (atravessa a barra: 1.5 no comp. 1 + 0.5 no comp. 2)
  ];
  if (withMelody) {
    a.melody = [makeMelodyNote(72, 0, 4)];
  }

  const b = makeBlock("Legado", 1, [mk(9, "m", 4)]);
  song.blocks[b.id] = b;
  song.arrangement.push({ id: "leg", blockId: b.id, repeat: 1 });
  return song;
}

describe("Task 13: Bassline explícita em MusicXML e ABC", () => {
  it("MusicXML: emite notas rítmicas, pausas e ligadura na parte de Baixo e fallback legado em bloco sem bassline", () => {
    const xml = songToMusicXml(basslineFixture(), { title: "Bass XML" });
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("parsererror").length).toBe(0);

    const parts = [...doc.getElementsByTagName("part")];
    expect(parts).toHaveLength(2);
    const bassMeasures = [...parts[1].getElementsByTagName("measure")];
    expect(bassMeasures).toHaveLength(3);

    // Soma de durações exata em todos os compassos do Baixo
    let divisions = 0;
    for (const m of bassMeasures) {
      divisions = Number(m.getElementsByTagName("divisions")[0]?.textContent ?? divisions);
      const sum = [...m.getElementsByTagName("note")]
        .filter((n) => !n.getElementsByTagName("chord").length)
        .reduce((acc, n) => acc + Number(n.getElementsByTagName("duration")[0].textContent), 0);
      expect(sum).toBe(4 * divisions);
    }

    // Compasso 1: C2, pausa, G2, E2 (com tie start)
    const m1Notes = [...bassMeasures[0].getElementsByTagName("note")];
    expect(m1Notes[0].getElementsByTagName("step")[0].textContent).toBe("C");
    expect(m1Notes[0].getElementsByTagName("octave")[0].textContent).toBe("2");
    expect(m1Notes[1].getElementsByTagName("rest").length).toBe(1);
    expect(m1Notes[2].getElementsByTagName("step")[0].textContent).toBe("G");
    expect(m1Notes[3].getElementsByTagName("step")[0].textContent).toBe("E");
    expect(m1Notes[3].getElementsByTagName("tie")[0].getAttribute("type")).toBe("start");

    // Compasso 2: E2 (tie stop) + pausas fechando o compasso
    const m2Notes = [...bassMeasures[1].getElementsByTagName("note")];
    expect(m2Notes[0].getElementsByTagName("step")[0].textContent).toBe("E");
    expect(m2Notes[0].getElementsByTagName("tie")[0].getAttribute("type")).toBe("stop");
    expect(m2Notes.slice(1).every((n) => n.getElementsByTagName("rest").length === 1)).toBe(true);

    // Compasso 3 (bloco sem bassline): fallback legado para fundamental de Am
    const m3Notes = [...bassMeasures[2].getElementsByTagName("note")];
    expect(m3Notes).toHaveLength(1);
    expect(m3Notes[0].getElementsByTagName("step")[0].textContent).toBe("A");
    expect(m3Notes[0].getElementsByTagName("rest").length).toBe(0);
  });

  it("ABC: emite voz de Baixo com bassline explícita, pausas, ligadura e soma exata por compasso", () => {
    const abc = songToAbc(basslineFixture(), { title: "Bass ABC" });
    expect(abc).toContain("L:1/8\n");
    for (const v of ["V:1", "V:2"] as const) {
      const bars = abcBarSums(abc, v);
      expect(bars).toHaveLength(3);
      for (const b of bars) expect(b.sum).toBeCloseTo(b.meter[0] / b.meter[1], 9);
    }
    expect(abc).toContain("C,,3 z G,, E,,3- | E,,");
    expect(abc).toContain("A,,8 |]");
  });

  it("ABC e MusicXML com melodia + bassline colocam bassline explícita na parte/voz 3 (Baixo)", () => {
    const song = basslineFixture(true);
    const xml = songToMusicXml(song, { title: "Full" });
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const parts = [...doc.getElementsByTagName("part")];
    expect(parts).toHaveLength(3);
    const p3m1 = parts[2].getElementsByTagName("measure")[0];
    expect(p3m1.getElementsByTagName("step")[0].textContent).toBe("C");
    expect(p3m1.getElementsByTagName("rest").length).toBe(1);

    const abc = songToAbc(song, { title: "Full ABC" });
    expect(abc).toContain('V:3 clef=bass name="Baixo"');
    expect(abc).toContain("C,,3 z G,, E,,3-");
  });
});
