import { describe, expect, it } from "vitest";
import {
  moveSelectedNotes,
  resizeSelectedNotes,
  selectNotesInRect,
  type TimedNoteLike,
} from "./multiResize";

const note = (id: string, pitch: number, start: number, duration: number): TimedNoteLike => ({
  id,
  pitch,
  start,
  duration,
});

describe("multiResize", () => {
  describe("resizeSelectedNotes", () => {
    it("modo group estica notas selecionadas proporcionalmente mantendo não selecionadas intactas", () => {
      const notes = [note("a", 60, 0, 1), note("b", 62, 1, 1), note("c", 64, 4, 1)];
      const res = resizeSelectedNotes(notes, new Set(["a", "b"]), 2, {
        mode: "group",
        grid: 0.25,
      });

      expect(res.map((n) => [n.id, n.start, n.duration])).toEqual([
        ["a", 0, 2],
        ["b", 2, 2],
        ["c", 4, 1],
      ]);
    });

    it("modo group preserva groupStart diferente de zero e respeita minDuration", () => {
      const notes = [note("a", 60, 2, 1), note("b", 62, 3, 1)];
      const stretched = resizeSelectedNotes(notes, new Set(["a", "b"]), 2, {
        mode: "group",
        grid: 0.25,
      });
      expect(stretched.map((n) => [n.start, n.duration])).toEqual([
        [2, 2],
        [4, 2],
      ]);

      const shrunk = resizeSelectedNotes(notes, new Set(["a", "b"]), -10, {
        mode: "group",
        grid: 0.25,
        minDuration: 0.5,
      });
      expect(shrunk.every((n) => n.duration >= 0.5)).toBe(true);
    });

    it("modo element altera apenas a duração de cada nota selecionada mantendo start", () => {
      const notes = [note("a", 60, 0, 1), note("b", 62, 1, 1), note("c", 64, 2, 1)];
      const res = resizeSelectedNotes(notes, new Set(["a", "b"]), 1, {
        mode: "element",
        grid: 0.25,
      });

      expect(res.map((n) => [n.id, n.start, n.duration])).toEqual([
        ["a", 0, 2],
        ["b", 1, 2],
        ["c", 2, 1],
      ]);
    });

    it("modo element respeita minDuration e maxDuration", () => {
      const notes = [note("a", 60, 0, 1)];
      const minRes = resizeSelectedNotes(notes, new Set(["a"]), -5, {
        mode: "element",
        grid: 0.25,
        minDuration: 0.5,
        maxDuration: 4,
      });
      expect(minRes[0].duration).toBe(0.5);

      const maxRes = resizeSelectedNotes(notes, new Set(["a"]), 10, {
        mode: "element",
        grid: 0.25,
        minDuration: 0.5,
        maxDuration: 4,
      });
      expect(maxRes[0].duration).toBe(4);
    });

    it("retorna cópia inalterada quando seleção é vazia ou deltaBeats é ~0", () => {
      const notes = [note("a", 60, 0, 1)];
      const r1 = resizeSelectedNotes(notes, new Set(), 2, { mode: "group", grid: 0.25 });
      const r2 = resizeSelectedNotes(notes, new Set(["a"]), 0, { mode: "element", grid: 0.25 });
      expect(r1).toEqual(notes);
      expect(r1).not.toBe(notes);
      expect(r2).toEqual(notes);
      expect(r2).not.toBe(notes);
    });
  });

  describe("moveSelectedNotes", () => {
    it("move notas em tempo e altura respeitando borda 0 em grupo e clamp de pitch", () => {
      const notes = [note("a", 38, 1, 1), note("b", 95, 2, 1), note("c", 60, 4, 1)];
      const res = moveSelectedNotes(notes, new Set(["a", "b"]), -5, 4, {
        minPitch: 36,
        maxPitch: 96,
        grid: 0.5,
      });

      // minStart = 1 -> grupo desloca no máximo -1, mantendo distância relativa (1 beat)
      expect(res.map((n) => [n.id, n.start, n.pitch])).toEqual([
        ["a", 0, 42],
        ["b", 1, 96],
        ["c", 4, 60],
      ]);
    });

    it("faz clamp inferior de pitch corretamente", () => {
      const notes = [note("a", 37, 0, 1)];
      const res = moveSelectedNotes(notes, new Set(["a"]), 1.5, -10, {
        minPitch: 36,
        maxPitch: 96,
        grid: 0.25,
      });
      expect(res[0]).toMatchObject({ start: 1.5, pitch: 36 });
    });
  });

  describe("selectNotesInRect", () => {
    it("seleciona notas que intersectam o retângulo e ignora bordas adjacentes", () => {
      const notes = [
        note("before", 60, 0, 1), // termina exatamente em 1
        note("hit1", 62, 1, 1),
        note("hit2", 64, 1.5, 2),
        note("after", 62, 3, 1), // começa exatamente em 3
        note("outPitch", 70, 1.5, 1),
      ];

      expect(
        selectNotesInRect(notes, {
          startMin: 1,
          startMax: 3,
          pitchMin: 60,
          pitchMax: 65,
        }),
      ).toEqual(["hit1", "hit2"]);
    });

    it("aceita coordenadas invertidas no retângulo", () => {
      const notes = [note("a", 60, 1, 1), note("b", 65, 2, 1)];
      expect(
        selectNotesInRect(notes, {
          startMin: 2.5,
          startMax: 0.5,
          pitchMin: 66,
          pitchMax: 59,
        }),
      ).toEqual(["a", "b"]);
    });
  });
});
