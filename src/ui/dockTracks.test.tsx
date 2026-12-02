// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPreviewNotes } = vi.hoisted(() => ({
  mockPreviewNotes: vi.fn(async () => {}),
}));

vi.mock("../audio/engine", () => ({
  play: vi.fn(async () => {}),
  stop: vi.fn(),
  previewNotes: mockPreviewNotes,
  preload: vi.fn(),
  subscribeStatus: () => () => {},
  instrumentStatus: () => "ready",
  instrumentProgress: () => null,
  liveNoteOn: vi.fn(),
  liveNoteOff: vi.fn(),
  liveAllOff: vi.fn(),
}));

import App from "../App";
import { makeBassNote } from "../core/bassline";
import { makeChord } from "../core/chords";
import { DRUM_PIECES, makeDrumNote } from "../core/drums";
import { makeMelodyNote } from "../core/melody";
import { mod12 } from "../core/pitch";
import { selectBlock, useStore } from "../state/store";
import { BasslineTrack } from "./Bassline/BasslineTrack";
import { DrumsTrack } from "./Drums/DrumsTrack";
import { Dock } from "./Layout/Dock";
import { MelodyTrack } from "./Melody/MelodyTrack";
import { BASS_ROW_H, DEFAULT_PX_PER_BEAT, DRUM_ROW_H } from "./Melody/timelineLayout";
import { Progression } from "./Progression/Progression";

function getDockSectionLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>(".dock > section")).map(
    (el) => el.getAttribute("aria-label") ?? "",
  );
}

beforeEach(() => {
  mockPreviewNotes.mockClear();
  const s = useStore.getState();
  s.newSong();
  s.setTonic(0);
  s.setScale("major");
  s.setMode("strict");
  s.setDock("full");
  s.setMelodyVisible(true);
  s.setDrumsVisible(true);
  s.setBasslineVisible(true);
  s.setDrumsGrid(0.5);
  s.setBasslineGrid(0.5);
  useStore.setState({
    dockPanels: { arrangement: true, melody: true, progression: true, drums: true, bassline: true },
    trackOrder: ["arrangement", "melody", "chords", "drums", "bassline"],
    timelineZoom: DEFAULT_PX_PER_BEAT,
    timelineFit: false,
  });
});

afterEach(cleanup);

describe("Dock com 5 pistas reordenáveis, Scroll Locked e Zoom Locked", () => {
  it("renderiza as 5 pistas na ordem padrão exata no DOM", () => {
    const { container } = render(<Dock />);

    expect(useStore.getState().trackOrder).toEqual(["arrangement", "melody", "chords", "drums", "bassline"]);
    expect(getDockSectionLabels(container)).toEqual(["Arranjo", "Melodia", "Progressão", "Bateria", "Bassline"]);

    const sections = Array.from(container.querySelectorAll<HTMLElement>(".dock > section"));
    for (let i = 0; i < sections.length - 1; i++) {
      const relation = sections[i].compareDocumentPosition(sections[i + 1]);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("reordena pistas para cima e para baixo (▲ / ▼) atualizando DOM, store e limites desabilitados", () => {
    const { container } = render(<Dock />);

    const moveArrUp = screen.getByRole("button", { name: "Mover Arranjo para cima" }) as HTMLButtonElement;
    const moveBassDown = screen.getByRole("button", { name: "Mover Bassline para baixo" }) as HTMLButtonElement;
    expect(moveArrUp.disabled).toBe(true);
    expect(moveBassDown.disabled).toBe(true);

    // Move Bateria para cima (troca com Progressão)
    fireEvent.click(screen.getByRole("button", { name: "Mover Bateria para cima" }));
    expect(useStore.getState().trackOrder).toEqual(["arrangement", "melody", "drums", "chords", "bassline"]);
    expect(getDockSectionLabels(container)).toEqual(["Arranjo", "Melodia", "Bateria", "Progressão", "Bassline"]);

    // Move Arranjo para baixo (troca com Melodia)
    fireEvent.click(screen.getByRole("button", { name: "Mover Arranjo para baixo" }));
    expect(useStore.getState().trackOrder).toEqual(["melody", "arrangement", "drums", "chords", "bassline"]);
    expect(getDockSectionLabels(container)).toEqual(["Melodia", "Arranjo", "Bateria", "Progressão", "Bassline"]);

    expect((screen.getByRole("button", { name: "Mover Melodia para cima" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Mover Arranjo para cima" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("reordena ▲/▼ pulando pistas ocultas e desabilita botão no topo visível", () => {
    act(() => {
      useStore.getState().setMelodyVisible(false);
    });
    const { container } = render(<Dock />);

    expect(getDockSectionLabels(container)).toEqual(["Arranjo", "Progressão", "Bateria", "Bassline"]);

    // Com Melodia oculta no meio, mover Acordes para cima troca direto com Arranjo em 1 clique
    fireEvent.click(screen.getByRole("button", { name: "Mover Acordes para cima" }));
    expect(useStore.getState().trackOrder).toEqual(["chords", "melody", "arrangement", "drums", "bassline"]);
    expect(getDockSectionLabels(container)).toEqual(["Progressão", "Arranjo", "Bateria", "Bassline"]);
    expect((screen.getByRole("button", { name: "Mover Acordes para cima" }) as HTMLButtonElement).disabled).toBe(true);

    // Com pista oculta antes da primeira visível, "Mover Acordes para cima" permanece desabilitado
    act(() => {
      useStore.getState().setTrackOrder(["melody", "chords", "arrangement", "drums", "bassline"]);
    });
    expect(getDockSectionLabels(container)).toEqual(["Progressão", "Arranjo", "Bateria", "Bassline"]);
    expect((screen.getByRole("button", { name: "Mover Acordes para cima" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("mantém Scroll Horizontal Locked entre Melodia, Acordes, Bateria e Bassline", () => {
    act(() => {
      useStore.getState().setBlockChords([makeChord(0, "maj", 4), makeChord(5, "maj", 4), makeChord(7, "maj", 4)]);
    });
    const { container } = render(<Dock />);

    const melodyScroll = container.querySelector(".melody-scroll") as HTMLDivElement;
    const timelineScroll = container.querySelector(".timeline-scroll") as HTMLDivElement;
    const drumsScroll = container.querySelector(".drums-scroll") as HTMLDivElement;
    const basslineScroll = container.querySelector(".bassline-scroll") as HTMLDivElement;

    melodyScroll.scrollLeft = 180;
    fireEvent.scroll(melodyScroll);
    expect(timelineScroll.scrollLeft).toBe(180);
    expect(drumsScroll.scrollLeft).toBe(180);
    expect(basslineScroll.scrollLeft).toBe(180);

    drumsScroll.scrollLeft = 92;
    fireEvent.scroll(drumsScroll);
    expect(melodyScroll.scrollLeft).toBe(92);
    expect(timelineScroll.scrollLeft).toBe(92);
    expect(basslineScroll.scrollLeft).toBe(92);
  });

  it("aplica Zoom Locked via botão (+), Ctrl+Wheel, botão (−) e Ctrl+0 em todas as pistas", () => {
    act(() => {
      useStore.getState().setBlockChords([makeChord(0, "maj", 4), makeChord(7, "maj", 4)]);
    });
    const { container } = render(<App />);

    const melodyCanvas = container.querySelector(".melody-canvas") as HTMLElement;
    const timelineTrack = container.querySelector(".timeline-track") as HTMLElement;
    const drumsCanvas = container.querySelector(".drums-canvas") as HTMLElement;
    const basslineCanvas = container.querySelector(".bassline-canvas") as HTMLElement;
    const drumsScroll = container.querySelector(".drums-scroll") as HTMLDivElement;

    expect(useStore.getState().timelineZoom).toBe(56);
    const initialWidth = melodyCanvas.style.width;
    expect(timelineTrack.style.width).toBe(initialWidth);
    expect(drumsCanvas.style.width).toBe(initialWidth);
    expect(basslineCanvas.style.width).toBe(initialWidth);

    // Zoom In (+)
    fireEvent.click(screen.getByRole("button", { name: "Aumentar zoom global" }));
    expect(useStore.getState().timelineZoom).toBe(76);
    const zoomedInWidth = melodyCanvas.style.width;
    expect(zoomedInWidth).not.toBe(initialWidth);
    expect(timelineTrack.style.width).toBe(zoomedInWidth);
    expect(drumsCanvas.style.width).toBe(zoomedInWidth);
    expect(basslineCanvas.style.width).toBe(zoomedInWidth);

    // Ctrl+Wheel Zoom In na pista de bateria
    fireEvent.wheel(drumsScroll, { deltaY: -120, ctrlKey: true });
    expect(useStore.getState().timelineZoom).toBe(100);
    const wheelWidth = melodyCanvas.style.width;
    expect(timelineTrack.style.width).toBe(wheelWidth);
    expect(drumsCanvas.style.width).toBe(wheelWidth);
    expect(basslineCanvas.style.width).toBe(wheelWidth);

    // Zoom Out (−)
    fireEvent.click(screen.getByRole("button", { name: "Diminuir zoom global" }));
    expect(useStore.getState().timelineZoom).toBe(76);
    expect(drumsCanvas.style.width).toBe(zoomedInWidth);
    expect(basslineCanvas.style.width).toBe(zoomedInWidth);

    // Ctrl+0 restaura zoom padrão (56px)
    fireEvent.keyDown(window, { key: "0", ctrlKey: true });
    expect(useStore.getState().timelineZoom).toBe(DEFAULT_PX_PER_BEAT);
    expect(melodyCanvas.style.width).toBe(initialWidth);
    expect(timelineTrack.style.width).toBe(initialWidth);
    expect(drumsCanvas.style.width).toBe(initialWidth);
    expect(basslineCanvas.style.width).toBe(initialWidth);
  });
});

describe("DrumsTrack & BasslineTrack", () => {
  it("DrumsTrack: clique adiciona hit GM com preview, toggle remove, preset popula, gerar cria groove e limpar esvazia", () => {
    act(() => {
      useStore.getState().setBlockChords([makeChord(0, "maj", 4), makeChord(5, "maj", 4)]);
    });
    const { container } = render(<DrumsTrack />);

    const canvas = screen.getByTestId("drums-canvas");
    canvas.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 896,
        height: DRUM_PIECES.length * DRUM_ROW_H,
      }) as DOMRect;

    const kickIdx = DRUM_PIECES.findIndex((p) => p.pitch === 36);
    expect(kickIdx).toBeGreaterThanOrEqual(0);

    // 1.0 tempo em pxPerBeat=56 -> x=58 (quantizado para 1.0 com drumsGrid=0.5)
    fireEvent.click(canvas, { clientX: 58, clientY: kickIdx * DRUM_ROW_H + 6 });
    const afterAdd = selectBlock(useStore.getState())!.drums ?? [];
    expect(afterAdd).toHaveLength(1);
    expect(afterAdd[0]).toMatchObject({ pitch: 36, start: 1 });
    expect(mockPreviewNotes).toHaveBeenCalledWith([36], expect.any(String), { seconds: 0.25, track: "drums" });

    // Clicar no hit existente faz toggle e remove
    const hitBtn = container.querySelector(".drum-hit") as HTMLElement;
    expect(hitBtn).toBeTruthy();
    fireEvent.click(hitBtn);
    expect(selectBlock(useStore.getState())!.drums ?? []).toHaveLength(0);

    // Aplicar preset rápido popula hits
    fireEvent.change(screen.getByRole("combobox", { name: "Preset rápido de bateria" }), {
      target: { value: "rock" },
    });
    expect((selectBlock(useStore.getState())!.drums ?? []).length).toBeGreaterThan(0);

    // Botão limpar remove todos
    fireEvent.click(screen.getByRole("button", { name: "Limpar bateria" }));
    expect(selectBlock(useStore.getState())!.drums ?? []).toHaveLength(0);

    // Botão ✨ Gerar Bateria gera groove
    fireEvent.click(screen.getByRole("button", { name: /Gerar Bateria/i }));
    expect((selectBlock(useStore.getState())!.drums ?? []).length).toBeGreaterThan(0);
  });

  it("BasslineTrack: exibe notas aplicadas pela IA, insere nota grave ao clicar, gera bassline alinhada aos acordes e limpa", () => {
    act(() => {
      useStore.getState().setBlockChords([makeChord(0, "maj", 4), makeChord(7, "maj", 4)]);
      useStore.getState().applyAIGeneration({
        bassline: [makeBassNote(36, 0, 2), makeBassNote(43, 4, 2)],
      });
    });

    const { container } = render(<BasslineTrack />);
    expect(container.querySelectorAll(".bassline-note")).toHaveLength(2);
    expect(screen.getByTestId("bassline-count").textContent).toBe("2 notas");

    // Limpar esvazia a pista
    fireEvent.click(screen.getByRole("button", { name: "Limpar bassline" }));
    expect(selectBlock(useStore.getState())!.bassline ?? []).toHaveLength(0);
    expect(screen.getByTestId("bassline-count").textContent).toBe("0 notas");

    // Clicar na grade insere nota na faixa grave com preview na pista bass
    const rowsCount = container.querySelectorAll(".bassline-axis-row").length;
    const canvas = screen.getByTestId("bassline-canvas");
    canvas.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 896,
        height: rowsCount * BASS_ROW_H,
      }) as DOMRect;

    fireEvent.click(canvas, { clientX: 60, clientY: Math.max(0, rowsCount - 2) * BASS_ROW_H + 4 });
    const inserted = selectBlock(useStore.getState())!.bassline ?? [];
    expect(inserted).toHaveLength(1);
    expect(inserted[0].pitch).toBeGreaterThanOrEqual(24);
    expect(inserted[0].pitch).toBeLessThanOrEqual(55);
    expect(mockPreviewNotes).toHaveBeenCalledWith([inserted[0].pitch], expect.any(String), {
      seconds: 0.35,
      track: "bass",
    });

    // Botão ✨ Gerar Bassline popula bassline alinhada aos acordes (C no compasso 1, G no compasso 2)
    fireEvent.click(screen.getByRole("button", { name: /Gerar Bassline/i }));
    const generated = selectBlock(useStore.getState())!.bassline ?? [];
    expect(generated.length).toBeGreaterThanOrEqual(2);
    expect(mod12(generated[0].pitch)).toBe(0); // C sobre Cmaj
    const bar2Note = generated.find((n) => n.start >= 4 - 1e-6);
    expect(bar2Note).toBeDefined();
    expect(mod12(bar2Note!.pitch)).toBe(7); // G sobre Gmaj
  });
});

describe("Wave 2: ✨ Improve por pista e Seleção Múltipla / Multi-Resize", () => {
  it("botão ✨ Improve aprimora Acordes, Melodia, Bassline e Bateria e undo() reverte cada um em 1 passo", () => {
    act(() => {
      const s = useStore.getState();
      s.setBlockChords([makeChord(0, "maj", 4), makeChord(7, "maj", 4)]);
      s.setBlockMelody([makeMelodyNote(60, 0, 2), makeMelodyNote(64, 2, 2)]);
      s.setBlockBassline([makeBassNote(36, 0, 4), makeBassNote(43, 4, 4)]);
      s.setDrumsNotes([makeDrumNote(36, 0, 0.25), makeDrumNote(38, 1, 0.25)]);
    });

    const initialBlock = selectBlock(useStore.getState())!;
    const origChords = structuredClone(initialBlock.chords);
    const origMelody = structuredClone(initialBlock.melody);
    const origBass = structuredClone(initialBlock.bassline);
    const origDrums = structuredClone(initialBlock.drums);

    render(
      <>
        <Progression />
        <MelodyTrack />
        <BasslineTrack />
        <DrumsTrack />
      </>,
    );

    // 1. Improve Acordes
    const pastBeforeChords = useStore.getState().past.length;
    fireEvent.click(screen.getByRole("button", { name: "Improve Acordes" }));
    expect(useStore.getState().past.length).toBe(pastBeforeChords + 1);
    const improvedChords = selectBlock(useStore.getState())!.chords;
    expect(improvedChords.length).toBeGreaterThan(origChords.length);
    act(() => useStore.getState().undo());
    expect(selectBlock(useStore.getState())!.chords).toEqual(origChords);

    // 2. Improve Melodia
    const pastBeforeMelody = useStore.getState().past.length;
    fireEvent.click(screen.getByRole("button", { name: "Improve Melodia" }));
    expect(useStore.getState().past.length).toBe(pastBeforeMelody + 1);
    const improvedMelody = selectBlock(useStore.getState())!.melody ?? [];
    expect(improvedMelody.length).toBeGreaterThan(origMelody!.length);
    act(() => useStore.getState().undo());
    expect(selectBlock(useStore.getState())!.melody).toEqual(origMelody);

    // 3. Improve Bassline
    const pastBeforeBass = useStore.getState().past.length;
    fireEvent.click(screen.getByRole("button", { name: "Improve Bassline" }));
    expect(useStore.getState().past.length).toBe(pastBeforeBass + 1);
    const improvedBass = selectBlock(useStore.getState())!.bassline ?? [];
    expect(improvedBass.length).toBeGreaterThan(origBass!.length);
    act(() => useStore.getState().undo());
    expect(selectBlock(useStore.getState())!.bassline).toEqual(origBass);

    // 4. Improve Bateria
    const pastBeforeDrums = useStore.getState().past.length;
    fireEvent.click(screen.getByRole("button", { name: "Improve Bateria" }));
    expect(useStore.getState().past.length).toBe(pastBeforeDrums + 1);
    const improvedDrums = selectBlock(useStore.getState())!.drums ?? [];
    expect(improvedDrums.length).toBeGreaterThan(origDrums!.length);
    act(() => useStore.getState().undo());
    expect(selectBlock(useStore.getState())!.drums).toEqual(origDrums);
  });

  it("MelodyTrack: Ctrl+Click seleciona múltiplas notas, alça redimensiona em grupo (sem Shift) e por elemento (com Shift), e Delete remove todas em 1 undo", () => {
    act(() => {
      const s = useStore.getState();
      s.setMelodyGrid(0.5);
      s.setBlockMelody([makeMelodyNote(60, 0, 2), makeMelodyNote(64, 4, 2)]);
    });

    const { container } = render(<MelodyTrack pxPerBeat={56} />);
    const getNoteEls = () => Array.from(container.querySelectorAll<HTMLElement>(".melody-note"));
    const [n1El, n2El] = getNoteEls();

    // Ctrl+Click nas 2 notas
    fireEvent.click(n1El, { ctrlKey: true });
    fireEvent.click(n2El, { ctrlKey: true });

    expect(getNoteEls().every((el) => el.classList.contains("selected") && el.getAttribute("aria-selected") === "true")).toBe(
      true,
    );
    expect(container.querySelector(".multi-sel-hint")?.textContent).toContain("2 selecionadas");

    // 1) Resize SEM Shift (modo "group": span 0..6 -> +3 beats (168px) -> scale 1.5x)
    const pastBeforeGroup = useStore.getState().past.length;
    const handleGroup = getNoteEls()[1].querySelector(".melody-note-resize") as HTMLElement;
    fireEvent.pointerDown(handleGroup, { button: 0, pointerType: "mouse", clientX: 200, shiftKey: false });
    fireEvent.pointerMove(handleGroup, { clientX: 368, shiftKey: false });
    fireEvent.pointerUp(handleGroup, { clientX: 368, shiftKey: false });

    expect(useStore.getState().past.length).toBe(pastBeforeGroup + 1);
    let current = selectBlock(useStore.getState())!.melody ?? [];
    expect(current.map((n) => [n.start, n.duration])).toEqual([
      [0, 3],
      [6, 3],
    ]);

    // Reverte o group resize com 1 undo
    act(() => useStore.getState().undo());
    current = selectBlock(useStore.getState())!.melody ?? [];
    expect(current.map((n) => [n.start, n.duration])).toEqual([
      [0, 2],
      [4, 2],
    ]);

    // Garante ambas selecionadas antes do resize por elemento
    const [r1El, r2El] = getNoteEls();
    fireEvent.click(r1El, { ctrlKey: true });
    if (!r2El.classList.contains("selected")) {
      fireEvent.click(r2El, { ctrlKey: true });
    }

    // 2) Resize COM Shift (modo "element": mantém starts [0, 4] e soma +1 beat (56px) na duração de cada)
    const pastBeforeElem = useStore.getState().past.length;
    const handleElem = getNoteEls()[1].querySelector(".melody-note-resize") as HTMLElement;
    fireEvent.pointerDown(handleElem, { button: 0, pointerType: "mouse", clientX: 200, shiftKey: true });
    fireEvent.pointerMove(handleElem, { clientX: 256, shiftKey: true });
    fireEvent.pointerUp(handleElem, { clientX: 256, shiftKey: true });

    expect(useStore.getState().past.length).toBe(pastBeforeElem + 1);
    current = selectBlock(useStore.getState())!.melody ?? [];
    expect(current.map((n) => [n.start, n.duration])).toEqual([
      [0, 3],
      [4, 3],
    ]);

    // 3) Delete remove ambas em 1 undo
    const pastBeforeDel = useStore.getState().past.length;
    fireEvent.keyDown(getNoteEls()[0], { key: "Delete" });
    expect(useStore.getState().past.length).toBe(pastBeforeDel + 1);
    expect(selectBlock(useStore.getState())!.melody ?? []).toHaveLength(0);

    act(() => useStore.getState().undo());
    expect(selectBlock(useStore.getState())!.melody ?? []).toHaveLength(2);
  });
});
