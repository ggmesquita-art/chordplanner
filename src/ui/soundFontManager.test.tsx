// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { previewNotesMock } = vi.hoisted(() => ({
  previewNotesMock: vi.fn(async () => {}),
}));

vi.mock("../audio/engine", () => ({
  play: vi.fn(async () => {}),
  stop: vi.fn(),
  previewNotes: previewNotesMock,
  preload: vi.fn(),
  subscribeStatus: () => () => {},
  instrumentStatus: () => "ready",
  instrumentProgress: () => null,
  liveNoteOn: vi.fn(),
  liveNoteOff: vi.fn(),
  liveAllOff: vi.fn(),
}));

import { getInstalledSf2Banks, removeSf2Bank } from "../audio/sf2Store";
import { useStore } from "../state/store";
import { Header } from "./Header";
import { InstrumentPicker } from "./InstrumentPicker/InstrumentPicker";
import { SoundFontManager } from "./SoundFontManager/SoundFontManager";

function writeAscii(bytes: Uint8Array, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    bytes[offset + i] = text.charCodeAt(i);
  }
}

function makeSyntheticSf2Buffer(presets: { name: string; program: number; bank: number }[]): ArrayBuffer {
  const recordSize = 38;
  const totalRecords = presets.length + 1;
  const phdrSize = totalRecords * recordSize;
  const pdtaListSize = 4 + 8 + phdrSize;
  const totalSize = 12 + 8 + pdtaListSize;
  const buf = new ArrayBuffer(totalSize);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  writeAscii(bytes, 0, "RIFF");
  view.setUint32(4, totalSize - 8, true);
  writeAscii(bytes, 8, "sfbk");

  writeAscii(bytes, 12, "LIST");
  view.setUint32(16, pdtaListSize, true);
  writeAscii(bytes, 20, "pdta");

  writeAscii(bytes, 24, "phdr");
  view.setUint32(28, phdrSize, true);

  const all = [...presets, { name: "EOP", program: 0, bank: 0 }];
  all.forEach((p, idx) => {
    const off = 32 + idx * recordSize;
    writeAscii(bytes, off, p.name.slice(0, 20));
    view.setUint16(off + 20, p.program, true);
    view.setUint16(off + 22, p.bank, true);
  });

  return buf;
}

async function clearAllSf2Banks() {
  for (const bank of getInstalledSf2Banks()) {
    await removeSf2Bank(bank.id);
  }
}

beforeEach(async () => {
  useStore.getState().newSong();
  previewNotesMock.mockClear();
  await clearAllSf2Banks();
});

afterEach(async () => {
  cleanup();
  await clearAllSf2Banks();
});

describe("SoundFontManager + integração UI", () => {
  it("abre pelo Header e fecha com Esc", () => {
    render(<Header />);
    const btn = screen.getByRole("button", { name: /SF2/i });
    fireEvent.click(btn);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Bancos SoundFont2/i })).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("busca no Musical Artifacts, baixa/instala, lista em Meus Bancos SF2, toca preview e remove", async () => {
    const sf2Buf = makeSyntheticSf2Buffer([
      { name: "Warm Rhodes", program: 4, bank: 0 },
      { name: "Slap Bass", program: 36, bank: 0 },
      { name: "808 Kit", program: 0, bank: 128 },
    ]);

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/musical-artifacts/artifacts.json")) {
        return new Response(
          JSON.stringify([
            {
              id: 777,
              name: "Vintage Keys Pack",
              author: "SynthMaker",
              license: "CC0",
              tags: ["piano", "rhodes", "bass"],
              formats: ["sf2"],
              favorite_count: 42,
              downloads_count: 1200,
              file: "https://musical-artifacts.com/artifacts/777/vintage_keys.sf2",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/api/musical-artifacts-file")) {
        return new Response(sf2Buf, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<SoundFontManager onClose={onClose} onSelectInstrument={onSelect} fetchImpl={mockFetch} />);

    const searchInput = screen.getByPlaceholderText(/Buscar synths, pianos, baixos/i);
    fireEvent.change(searchInput, { target: { value: "rhodes" } });
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }));

    await waitFor(() => {
      expect(screen.getByText("Vintage Keys Pack")).toBeTruthy();
    });
    expect(screen.getByText("CC0").className).toContain("sf2-license");

    const installBtn = screen.getByRole("button", { name: /Baixar e instalar/i });
    fireEvent.click(installBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /✓ Instalado/i })).toBeTruthy();
    });

    // Troca para a aba Meus Bancos SF2 (1)
    const installedTab = screen.getByRole("tab", { name: /Meus Bancos SF2 \(1\)/i });
    fireEvent.click(installedTab);

    expect(screen.getByText("Vintage Keys Pack")).toBeTruthy();
    expect(screen.getByText(/3 presets/i)).toBeTruthy();

    // Abre <details> e testa preview + Usar
    const summary = screen.getByText(/Presets \(3\)/i);
    fireEvent.click(summary);

    const playRhodes = screen.getByRole("button", { name: "Ouvir Warm Rhodes" });
    fireEvent.click(playRhodes);
    expect(previewNotesMock).toHaveBeenCalledWith([60], "sf2:ma-777:0:4", {
      seconds: 0.8,
      track: "chords",
    });

    const usarBtns = screen.getAllByRole("button", { name: "Usar" });
    fireEvent.click(usarBtns[0]);
    expect(onSelect).toHaveBeenCalledWith("sf2:ma-777:0:4");

    // Remove o banco
    fireEvent.click(screen.getByRole("button", { name: /Remover/i }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Meus Bancos SF2 \(0\)/i })).toBeTruthy();
    });
  });

  it("exibe presets SF2 no InstrumentPicker com badge SF2, respeita filter e abre modal via + Bancos SF2", async () => {
    const sf2Buf = makeSyntheticSf2Buffer([
      { name: "Dream Pad SF2", program: 89, bank: 0 },
      { name: "Sub Bass SF2", program: 38, bank: 0 },
      { name: "Boom Bap Kit", program: 0, bank: 128 },
    ]);

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/musical-artifacts-file")) {
        return new Response(sf2Buf, { status: 200, headers: { "content-type": "application/octet-stream" } });
      }
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;

    const { downloadAndInstallArtifact } = await import("../audio/sf2Catalog");
    await downloadAndInstallArtifact(
      {
        id: 888,
        name: "Custom Bank",
        author: "Tester",
        description: "",
        license: "MIT",
        tags: [],
        formats: ["sf2"],
        favoriteCount: 1,
        fileUrl: "https://musical-artifacts.com/artifacts/888/custom.sf2",
      },
      { fetchImpl: mockFetch },
    );

    // Filter melodic: inclui Dream Pad SF2 e Sub Bass SF2, exclui Boom Bap Kit
    const { unmount } = render(<InstrumentPicker filter="melodic" />);
    fireEvent.click(screen.getByRole("button", { name: /Instrumento/ }));
    expect(screen.getByText(/Dream Pad SF2 \(Custom Bank\)/)).toBeTruthy();
    expect(screen.getByText(/Sub Bass SF2 \(Custom Bank\)/)).toBeTruthy();
    expect(screen.queryByText(/Boom Bap Kit \(Custom Bank\)/)).toBeNull();
    expect(document.querySelectorAll(".sf2-badge").length).toBeGreaterThanOrEqual(2);

    // Botão + Bancos SF2 abre o modal
    fireEvent.click(screen.getByRole("button", { name: /\+ Bancos SF2/i }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    unmount();

    // Filter drums: inclui apenas Boom Bap Kit dos SF2
    render(<InstrumentPicker filter="drums" />);
    fireEvent.click(screen.getByRole("button", { name: /Instrumento/ }));
    expect(screen.getByText(/Boom Bap Kit \(Custom Bank\)/)).toBeTruthy();
    expect(screen.queryByText(/Dream Pad SF2 \(Custom Bank\)/)).toBeNull();
  });
});
