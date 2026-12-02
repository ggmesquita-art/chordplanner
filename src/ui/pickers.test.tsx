// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../audio/engine", () => ({
  play: vi.fn(async () => {}),
  stop: vi.fn(),
  previewNotes: vi.fn(async () => {}),
  preload: vi.fn(),
  subscribeStatus: () => () => {},
  instrumentStatus: () => "ready",
  instrumentProgress: () => null,
  liveNoteOn: vi.fn(),
  liveNoteOff: vi.fn(),
  liveAllOff: vi.fn(),
}));

import { SCALES } from "../core/scales";
import { useStore } from "../state/store";
import { InstrumentPicker } from "./InstrumentPicker/InstrumentPicker";
import { ScalePicker } from "./ScalePicker/ScalePicker";

beforeEach(() => useStore.getState().newSong());
afterEach(cleanup);

describe("ScalePicker por teclado", () => {
  it("digitar, ↓ e Enter escolhem a opção ativa; Esc fecha", () => {
    render(<ScalePicker />);
    fireEvent.click(screen.getByRole("button", { name: /Escala/ }));
    const input = screen.getByRole("combobox");
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "dor" } });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    expect(options[0].className).toContain("active");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const activeId = input.getAttribute("aria-activedescendant")!;
    expect(activeId).toBe(options[1].id);
    expect(document.getElementById(activeId)).toBeTruthy();
    const chosen = SCALES.find((sc) => sc.name === options[1].firstElementChild!.textContent)!.id;
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(useStore.getState().scaleId).toBe(chosen);
  });

  it("Esc fecha o popover", () => {
    render(<ScalePicker />);
    fireEvent.click(screen.getByRole("button", { name: /Escala/ }));
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("InstrumentPicker por teclado", () => {
  it("↓↓ + Enter trocam o instrumento global", () => {
    render(<InstrumentPicker />);
    const before = useStore.getState().song.instrument;
    fireEvent.click(screen.getByRole("button", { name: /Instrumento/ }));
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const active = document.getElementById(input.getAttribute("aria-activedescendant")!)!;
    expect(active.className).toContain("active");
    expect(active.getAttribute("role")).toBe("option");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useStore.getState().song.instrument).not.toBe(before);
  });

  it("filtra por texto ignorando acentos e exibe contador e estado vazio", () => {
    render(<InstrumentPicker />);
    fireEvent.click(screen.getByRole("button", { name: /Instrumento/ }));
    const search = screen.getByRole("combobox", { name: "Buscar instrumento" });

    fireEvent.change(search, { target: { value: "orgao" } });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options.some((opt) => opt.textContent?.includes("Órgão Hammond"))).toBe(true);
    expect(document.querySelector(".picker-count")?.textContent).toContain(`${options.length} instrumentos`);

    fireEvent.change(search, { target: { value: "zzzz-inexistente" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(document.querySelector(".picker-empty")?.textContent).toContain("Nenhum instrumento encontrado");
  });

  it("filtra por pill de categoria e restaura ao clicar em Todos", () => {
    render(<InstrumentPicker />);
    fireEvent.click(screen.getByRole("button", { name: /Instrumento/ }));

    const allBefore = screen.getAllByRole("option").length;
    const synthPill = screen.getByRole("button", { name: "Synth" });
    fireEvent.click(synthPill);

    expect(synthPill.className).toContain("active");
    const synthOptions = screen.getAllByRole("option");
    expect(synthOptions.length).toBeGreaterThan(0);
    expect(synthOptions.length).toBeLessThan(allBefore);
    expect(synthOptions.some((opt) => opt.textContent?.includes("Poly analógico"))).toBe(true);
    expect(synthOptions.some((opt) => opt.textContent?.includes("Piano de cauda"))).toBe(false);

    const todosPill = screen.getByRole("button", { name: "Todos" });
    fireEvent.click(todosPill);
    expect(todosPill.className).toContain("active");
    expect(screen.getAllByRole("option").length).toBe(allBefore);
  });

  it("oculta pills de categoria quando há apenas 1 categoria disponível (filter='drums')", () => {
    render(<InstrumentPicker filter="drums" />);
    fireEvent.click(screen.getByRole("button", { name: /Instrumento/ }));
    expect(document.querySelector(".picker-cats")).toBeNull();
  });
});
