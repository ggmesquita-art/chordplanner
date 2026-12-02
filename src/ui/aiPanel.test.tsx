// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

import { makeBassNote } from "../core/bassline";
import { makeChord } from "../core/chords";
import { selectBlock, useStore } from "../state/store";
import { AIPanel } from "./AIPanel/AIPanel";
import { Header } from "./Header";
import { TopBar } from "./Layout/TopBar";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const HEALTH_OK = {
  status: "ok",
  model_loaded: true,
  default_model: "expressive_medium",
  available_models: ["expressive_medium", "prism_medium", "yellow_medium", "yellow_small"],
  skill_loaded: true,
  device: "cuda",
};

beforeEach(() => {
  useStore.getState().newSong();
  useStore.getState().setTonic(9); // A
  useStore.getState().setScale("minor"); // Am -> 8A
  useStore.getState().addChord(9, "m");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AIPanel & integração com Header/TopBar/Store", () => {
  it("abre pelo botão do Header, exibe chave Camelot sincronizada e estado offline", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("ECONNREFUSED"));
    vi.stubGlobal("fetch", fetchMock);

    render(<Header />);
    const btn = screen.getByRole("button", { name: /IA Musical/i });
    await act(async () => fireEvent.click(btn));

    expect(screen.getByRole("dialog", { name: /IA Musical/i })).toBeTruthy();
    expect(screen.getByTestId("camelot-badge").textContent).toBe("8A");

    await waitFor(() => {
      expect(screen.getByText(/Servidor IA offline/i)).toBeTruthy();
    });

    // Vizinho relativo na roda Camelot (8A -> 8B = C Maior)
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Rel 8B/i })));
    expect(useStore.getState().tonic).toBe(0);
    expect(useStore.getState().scaleId).toBe("major");
    expect(screen.getByTestId("camelot-badge").textContent).toBe("8B");
  });

  it("abre também pela barra compacta do TopBar quando em modo auto", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(HEALTH_OK));
    vi.stubGlobal("fetch", fetchMock);
    useStore.setState({ topBar: "auto" });

    render(<TopBar />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "✨ IA" })));

    expect(screen.getByRole("dialog", { name: /IA Musical/i })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/Online · CUDA/i)).toBeTruthy();
    });
  });

  it("consulta o Plano Teórico (/plan) e aplica cifras ao bloco com Undo", async () => {
    const planPayload = {
      camelot_key: "8A",
      tonic_pc: 9,
      tonic_name: "A",
      scale_id: "minor",
      scale_pitches: [9, 11, 0, 2, 4, 5, 7],
      genre: "pop",
      total_bars: 4,
      chord_progression_per_bar: ["Am", "F", "C", "G"],
      voice_leading_style: "drop2",
      groove_style: "straight",
      target_roles_order: ["chords", "bass"],
      primer_python_code: "",
      theoretical_explanation: "Progressão i - VI - III - VII em Lá menor.",
    };

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      if (url.endsWith("/plan")) return jsonResponse(planPayload);
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Consultar Plano Teórico/i })));
    await waitFor(() => expect(screen.getByText(/Progressão i - VI - III - VII/i)).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Aplicar cifras do plano/i })));
    const chords = selectBlock(useStore.getState())!.chords;
    expect(chords.map((c) => c.root)).toEqual([9, 5, 0, 7]);

    act(() => useStore.getState().undo());
    expect(selectBlock(useStore.getState())!.chords).toHaveLength(1); // volta ao acorde tônico inicial
  });

  it("harmoniza melodia (/generate) atualizando acordes + baixo num único commit com Ctrl+Z", async () => {
    // Prepara melodia no bloco atual e limpa acordes
    act(() => {
      useStore.getState().setBlockChords([]);
      useStore.getState().upsertMelodyNote({ pitch: 69, start: 0, duration: 2, velocity: 0.85 });
      useStore.getState().upsertMelodyNote({ pitch: 72, start: 4, duration: 2, velocity: 0.8 });
    });

    const genResult = {
      success: true,
      message: "Generation completed successfully",
      bpm: 90,
      time_signature: [4, 4],
      camelot_key: "8A",
      tracks: [
        {
          role: "chords",
          program: 0,
          name: "Chords (AI)",
          notes: [
            { pitch: 57, start_tick: 0, end_tick: 1920, velocity: 85 },
            { pitch: 60, start_tick: 0, end_tick: 1920, velocity: 85 },
            { pitch: 64, start_tick: 0, end_tick: 1920, velocity: 85 },
            { pitch: 53, start_tick: 1920, end_tick: 3840, velocity: 85 },
            { pitch: 57, start_tick: 1920, end_tick: 3840, velocity: 85 },
            { pitch: 60, start_tick: 1920, end_tick: 3840, velocity: 85 },
          ],
          chord_symbols: [
            { symbol: "Am", root_pc: 9, quality: "minor", start_tick: 0, end_tick: 1920 },
            { symbol: "F", root_pc: 5, quality: "major", start_tick: 1920, end_tick: 3840 },
          ],
        },
        {
          role: "bass",
          program: 33,
          name: "Bass (AI)",
          notes: [{ pitch: 45, start_tick: 0, end_tick: 1920, velocity: 90 }],
          chord_symbols: [],
        },
      ],
      theoretical_plan: {
        camelot_key: "8A",
        tonic_pc: 9,
        tonic_name: "A",
        scale_id: "minor",
        scale_pitches: [9, 11, 0, 2, 4, 5, 7],
        genre: "pop",
        total_bars: 2,
        chord_progression_per_bar: ["Am", "F"],
        voice_leading_style: "close",
        groove_style: "straight",
        target_roles_order: ["chords", "bass"],
        primer_python_code: "",
        theoretical_explanation: "Harmonização modal",
      },
      validation_report: {
        is_valid: true,
        scale_adherence: 1,
        voice_leading_score: 0.9,
        out_of_scale_bars: [],
        warnings: [],
      },
      primer_midi_b64: null,
      generation_time_sec: 0.85,
      vram_used_mb: 120,
      model_used: "expressive_medium",
    };

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      if (url.endsWith("/generate")) {
        const body = JSON.parse(String(init?.body));
        expect(body.target_tracks).toEqual(["chords", "bass"]);
        expect(body.generate_melody).toBe(false);
        expect(body.input_tracks[0].role).toBe("melody");
        return jsonResponse(genResult);
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Harmonia" })));
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Bassline" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));

    await waitFor(() => {
      const b = selectBlock(useStore.getState())!;
      expect(b.chords.map((c) => [c.root, c.quality])).toEqual([
        [9, "m"],
        [5, "maj"],
      ]);
      expect(b.bassInstrument).toBe("electric-bass-finger");
    });

    // Um único undo restaura acordes vazios e remove bassInstrument
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Desfazer/i })));
    const reverted = selectBlock(useStore.getState())!;
    expect(reverted.chords).toEqual([]);
    expect(reverted.bassInstrument).toBeUndefined();
  });

  it("gera melodia (/generate) para o Piano Roll e executa inpainting (/inpaint)", async () => {
    act(() => {
      useStore.getState().setBlockChords([
        makeChord(9, "m", 4),
        makeChord(5, "maj", 4),
        makeChord(0, "maj", 4),
        makeChord(7, "maj", 4),
      ]);
    });

    let lastEndpoint = "";
    const capturedPayloads: Record<string, unknown>[] = [];

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      lastEndpoint = url;
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      capturedPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      if (url.endsWith("/generate")) {
        return jsonResponse({
          success: true,
          message: "ok",
          bpm: 90,
          time_signature: [4, 4],
          camelot_key: "8A",
          tracks: [
            {
              role: "melody",
              program: 0,
              name: "Melody (AI)",
              notes: [
                { pitch: 69, start_tick: 0, end_tick: 480, velocity: 95 },
                { pitch: 72, start_tick: 480, end_tick: 1440, velocity: 90 },
              ],
              chord_symbols: [],
            },
          ],
          theoretical_plan: null,
          validation_report: null,
          primer_midi_b64: null,
          generation_time_sec: 0.5,
          vram_used_mb: 0,
          model_used: "expressive_medium",
        });
      }
      if (url.endsWith("/inpaint")) {
        return jsonResponse({
          success: true,
          message: "ok",
          bpm: 90,
          time_signature: [4, 4],
          camelot_key: "8A",
          tracks: [
            {
              role: "chords",
              program: 0,
              name: "Chords (AI)",
              notes: [],
              chord_symbols: [
                { symbol: "Am", root_pc: 9, quality: "minor", start_tick: 0, end_tick: 1920 },
                { symbol: "Dm7", root_pc: 2, quality: "minor7", start_tick: 1920, end_tick: 3840 },
                { symbol: "G7", root_pc: 7, quality: "dominant7", start_tick: 3840, end_tick: 5760 },
                { symbol: "Am", root_pc: 9, quality: "minor", start_tick: 5760, end_tick: 7680 },
              ],
            },
            {
              role: "melody",
              program: 0,
              name: "Melody (AI)",
              notes: [{ pitch: 76, start_tick: 1920, end_tick: 2880, velocity: 100 }],
              chord_symbols: [],
            },
          ],
          theoretical_plan: null,
          validation_report: null,
          primer_midi_b64: null,
          generation_time_sec: 0.7,
          vram_used_mb: 0,
          model_used: "expressive_medium",
        });
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    // 1. Gerar Melodia
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Melodia" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));
    await waitFor(() => expect(lastEndpoint.endsWith("/generate")).toBe(true));

    expect(selectBlock(useStore.getState())!.melody?.map((n) => n.pitch)).toEqual([69, 72]);
    // Acordes preservados
    expect(selectBlock(useStore.getState())!.chords).toHaveLength(4);

    // 2. Inpainting de Compassos [2..3]
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: /Harmonia \/ Acordes/i })));
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Compassos específicos/i })));
    fireEvent.change(screen.getByLabelText("Compasso inicial"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Compasso final"), { target: { value: "3" } });

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));
    await waitFor(() => expect(lastEndpoint.endsWith("/inpaint")).toBe(true));

    expect(capturedPayloads[capturedPayloads.length - 1]?.inpaint_range).toEqual({
      start_bar: 1,
      end_bar: 3,
      roles: ["chords", "melody"],
    });
    expect(selectBlock(useStore.getState())!.chords[1]).toMatchObject({
      root: 2,
      quality: "m",
      modifiers: [{ kind: "ext", value: 7 }],
    });
    expect(selectBlock(useStore.getState())!.melody?.map((n) => n.pitch)).toEqual([76]);

    // Undo volta para estado antes do inpaint
    act(() => useStore.getState().undo());
    expect(selectBlock(useStore.getState())!.melody?.map((n) => n.pitch)).toEqual([69, 72]);
  });

  it("exibe fallback de erro amigável se o endpoint retornar HTTP 500", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      return jsonResponse({ detail: "Erro interno no motor" }, 500);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Erro interno no motor"));
  });

  it("inicia automaticamente o servidor via window.chordplannerAI ao abrir offline no desktop", async () => {
    let serverRunning = false;
    const bridge = {
      startServer: vi.fn(async () => {
        serverRunning = true;
        return {
          ok: true,
          running: true,
          starting: false,
          managed: true,
          pid: 4321,
          message: "Servidor iniciado",
        };
      }),
      stopServer: vi.fn(async () => {
        serverRunning = false;
        return {
          ok: true,
          running: false,
          starting: false,
          managed: false,
          pid: null,
          message: "Servidor parado",
        };
      }),
      getServerStatus: vi.fn(async () => ({
        ok: true,
        running: serverRunning,
        starting: false,
        managed: serverRunning,
        pid: serverRunning ? 4321 : null,
        message: serverRunning ? "Ativo" : "Parado",
      })),
    };
    vi.stubGlobal("chordplannerAI", bridge);

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        if (!serverRunning) throw new TypeError("ECONNREFUSED");
        return jsonResponse(HEALTH_OK);
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);

    await waitFor(() => expect(bridge.startServer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());
    expect(screen.getByRole("button", { name: /Parar servidor/i })).toBeTruthy();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Parar servidor/i })));
    await waitFor(() => expect(bridge.stopServer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(/Servidor IA offline/i)).toBeTruthy());
  });

  it("trata clique manual em Iniciar servidor quando missingPython/missingDeps é retornado e oferece Modo Skill", async () => {
    const bridge = {
      startServer: vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          running: false,
          starting: false,
          managed: false,
          pid: null,
          message: "Falha inicial",
        })
        .mockResolvedValueOnce({
          ok: false,
          running: false,
          starting: false,
          managed: false,
          pid: null,
          missingPython: true,
          missingDeps: true,
          message: "Python 3.10+ ou torch/midigpt ausentes",
        }),
      stopServer: vi.fn(),
      getServerStatus: vi.fn(),
    };
    vi.stubGlobal("chordplannerAI", bridge);

    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("ECONNREFUSED"));

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);

    await waitFor(() => expect(screen.getByRole("button", { name: /Iniciar servidor/i })).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Iniciar servidor/i })));

    await waitFor(() => {
      expect(screen.getByText(/Python \/ dependências do MIDI-GPT não encontrados/i)).toBeTruthy();
    });
    expect(screen.getByRole("region", { name: /Modo Skill sem IA/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Gerar via Skill \(sem IA\)/i })).toBeTruthy();
  });

  it("gera acordes, melodia e plano teórico via Skill (sem IA) quando offline com suporte a undo()", async () => {
    act(() => {
      useStore.getState().setBlockChords([]);
    });

    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("ECONNREFUSED"));

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Servidor IA offline/i)).toBeTruthy());

    // Consulta plano teórico offline
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Consultar Plano Teórico/i })));
    await waitFor(() =>
      expect(screen.getByText(/Modo offline, sem servidor MIDI-GPT/i)).toBeTruthy(),
    );
    expect(screen.getByRole("button", { name: /✓ Aplicar cifras do plano/i })).toBeTruthy();

    // Gera bloco completo via Skill (sem IA)
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar via Skill \(sem IA\)/i })));

    const generated = selectBlock(useStore.getState())!;
    expect(generated.chords.length).toBeGreaterThanOrEqual(4);
    expect((generated.melody ?? []).length).toBeGreaterThan(0);

    act(() => useStore.getState().undo());
    const reverted = selectBlock(useStore.getState())!;
    expect(reverted.chords).toEqual([]);
    expect(reverted.melody ?? []).toEqual([]);
  });

  it("exibe card de download do Hugging Face quando pesos estão ausentes, trata auth_required e habilita MIDI-GPT após download", async () => {
    let weightsDownloaded = false;
    let downloadCalls = 0;

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return jsonResponse({
          status: "ok",
          model_loaded: weightsDownloaded,
          default_model: "expressive_medium",
          available_models: [
            { name: "expressive_medium", loaded: weightsDownloaded, device: "cpu" },
          ],
          models_installed: weightsDownloaded ? ["expressive_medium"] : [],
          hf_repo: "Metacreation/MIDI-GPT",
          hf_authenticated: weightsDownloaded,
          skill_loaded: true,
          device: "cpu",
        });
      }
      if (url.endsWith("/models/download")) {
        downloadCalls += 1;
        const body = JSON.parse(String(init?.body)) as {
          model_name: string;
          hf_token: string | null;
          save_token: boolean;
        };
        if (downloadCalls === 1) {
          return jsonResponse({
            success: false,
            model_name: body.model_name,
            message: "Repositório gated requer token válido.",
            path: null,
            already_present: false,
            auth_required: true,
            repo_url: "https://huggingface.co/Metacreation/MIDI-GPT",
          });
        }
        expect(body.hf_token).toBe("hf_valid_token");
        expect(body.save_token).toBe(true);
        weightsDownloaded = true;
        return jsonResponse({
          success: true,
          model_name: body.model_name,
          message: "Pesos baixados com sucesso.",
          path: "/models/expressive_medium",
          already_present: false,
          auth_required: false,
          repo_url: "https://huggingface.co/Metacreation/MIDI-GPT",
        });
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);

    await waitFor(() =>
      expect(screen.getByRole("region", { name: /Download de pesos do Hugging Face/i })).toBeTruthy(),
    );

    const midiGptBtn = screen.getByRole("button", { name: /Gerar com MIDI-GPT/i }) as HTMLButtonElement;
    expect(midiGptBtn.disabled).toBe(true);
    expect(screen.getByRole("button", { name: /Gerar via Skill \(sem IA\)/i })).toBeTruthy();

    // Primeira tentativa sem token -> auth_required
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /Baixar pesos do Hugging Face/i })),
    );
    await waitFor(() => expect(screen.getByText(/Repositório gated \(401\/403\)/i)).toBeTruthy());

    // Segunda tentativa com token + salvar token -> sucesso e atualiza /health
    fireEvent.change(screen.getByLabelText("Token Hugging Face"), {
      target: { value: "hf_valid_token" },
    });
    fireEvent.click(screen.getByLabelText("Salvar token no Hugging Face"));

    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /Baixar pesos do Hugging Face/i })),
    );

    await waitFor(() => {
      expect(screen.queryByRole("region", { name: /Download de pesos do Hugging Face/i })).toBeNull();
    });
    const enabledMidiBtn = screen.getByRole("button", { name: /Gerar com MIDI-GPT/i }) as HTMLButtonElement;
    expect(enabledMidiBtn.disabled).toBe(false);
  });

  it("adota porta alternativa retornada por window.chordplannerAI quando 8765 está ocupada", async () => {
    const startServer = vi.fn().mockResolvedValue({
      ok: true,
      running: true,
      starting: false,
      managed: true,
      pid: 7777,
      port: 8766,
      url: "http://127.0.0.1:8766",
      message: "Servidor IA iniciado em 127.0.0.1:8766.",
    });
    const getServerStatus = vi.fn().mockResolvedValue({
      ok: true,
      running: false,
      starting: false,
      managed: false,
      pid: null,
      port: 8765,
      url: "http://127.0.0.1:8765",
      message: "Servidor IA parado.",
    });
    vi.stubGlobal("chordplannerAI", {
      startServer,
      stopServer: vi.fn(),
      getServerStatus,
    });

    const requestedUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "http://127.0.0.1:8765/health") {
        return jsonResponse({ error: "Rota não encontrada: /health" }, 404);
      }
      if (url === "http://127.0.0.1:8766/health") {
        return jsonResponse(HEALTH_OK);
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);

    await waitFor(() => expect(startServer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());
    expect(requestedUrls).toContain("http://127.0.0.1:8766/health");
  });

  it("seleciona automaticamente yellow_small quando apenas ele está instalado em CPU e preserva escolha manual", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return jsonResponse({
          status: "ok",
          model_loaded: true,
          default_model: "expressive_medium",
          available_models: [
            { name: "expressive_medium", loaded: false, device: "cpu" },
            { name: "yellow_small", loaded: true, device: "cpu" },
          ],
          models_installed: ["yellow_small"],
          hf_repo: "Metacreation/MIDI-GPT",
          hf_authenticated: false,
          skill_loaded: true,
          device: "cpu",
        });
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);

    await waitFor(() => expect(screen.getByText(/Online · CPU/i)).toBeTruthy());

    const modelSelect = screen.getByLabelText("Modelo") as HTMLSelectElement;
    expect(modelSelect.value).toBe("yellow_small");
    expect(screen.queryByRole("region", { name: /Download de pesos do Hugging Face/i })).toBeNull();
    const generateBtn = screen.getByRole("button", { name: /Gerar com MIDI-GPT/i }) as HTMLButtonElement;
    expect(generateBtn.disabled).toBe(false);

    // Escolha manual do usuário não deve ser sobrescrita ao atualizar /health
    fireEvent.change(modelSelect, { target: { value: "expressive_medium" } });
    expect(modelSelect.value).toBe("expressive_medium");
    expect(screen.getByRole("region", { name: /Download de pesos do Hugging Face/i })).toBeTruthy();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Atualizar/i })));
    await waitFor(() => expect(screen.getByText(/Online · CPU/i)).toBeTruthy());
    expect((screen.getByLabelText("Modelo") as HTMLSelectElement).value).toBe("expressive_medium");
  });

  it("gera bateria (/generate target_tracks=['drums'] e offline Skill) aplicando patch.drums, ativando drumsVisible e com Undo em 1 passo", async () => {
    act(() => {
      useStore.getState().setDrumsVisible(false);
    });

    const drumsResult = {
      success: true,
      message: "Drums generated",
      bpm: 90,
      time_signature: [4, 4],
      camelot_key: "8A",
      tracks: [
        {
          role: "drums",
          program: 0,
          name: "Drums (AI)",
          notes: [
            { pitch: 36, start_tick: 0, end_tick: 240, velocity: 105 },
            { pitch: 42, start_tick: 0, end_tick: 240, velocity: 85 },
            { pitch: 38, start_tick: 960, end_tick: 1200, velocity: 100 },
          ],
          chord_symbols: [],
        },
      ],
      theoretical_plan: null,
      validation_report: {
        is_valid: true,
        scale_adherence: 1,
        voice_leading_score: 1,
        out_of_scale_bars: [],
        warnings: [],
      },
      primer_midi_b64: null,
      generation_time_sec: 0.42,
      vram_used_mb: 90,
      model_used: "expressive_medium",
    };

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      if (url.endsWith("/generate")) {
        const body = JSON.parse(String(init?.body)) as { target_tracks: string[] };
        expect(body.target_tracks).toEqual(["drums"]);
        return jsonResponse(drumsResult);
      }
      return jsonResponse({}, 404);
    });

    const { unmount } = render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Bateria" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));

    await waitFor(() => {
      const b = selectBlock(useStore.getState())!;
      expect(b.drums?.length).toBe(3);
      expect(b.drums?.map((n) => n.pitch)).toEqual([36, 42, 38]);
    });
    expect(useStore.getState().drumsVisible).toBe(true);
    expect(screen.getByText(/3 hit\(s\) de bateria/i)).toBeTruthy();

    // Undo em 1 passo restaura bateria vazia
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Desfazer/i })));
    expect(selectBlock(useStore.getState())!.drums ?? []).toHaveLength(0);

    unmount();

    // Fluxo offline via Skill
    act(() => {
      useStore.getState().setDrumsVisible(false);
    });
    const offlineFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("ECONNREFUSED"));
    render(<AIPanel onClose={() => {}} fetchImpl={offlineFetch} />);
    await waitFor(() => expect(screen.getByText(/Servidor IA offline/i)).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Bateria" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar via Skill \(sem IA\)/i })));

    const afterSkill = selectBlock(useStore.getState())!;
    expect((afterSkill.drums ?? []).length).toBeGreaterThan(0);
    expect(useStore.getState().drumsVisible).toBe(true);
    expect(screen.getByText(/hit\(s\) de bateria/i)).toBeTruthy();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Desfazer/i })));
    expect(selectBlock(useStore.getState())!.drums ?? []).toHaveLength(0);
  });

  it("gera Bassline (/generate target_tracks=['bass']) e Bloco Completo aplicando bassTrack.notes em block.bassline e ativando basslineVisible", async () => {
    act(() => {
      useStore.getState().setBasslineVisible(false);
      useStore.getState().setDrumsVisible(false);
      useStore.getState().setBlockChords([makeChord(9, "m", 4), makeChord(5, "maj", 4)]);
    });

    const bassResponse = {
      success: true,
      message: "Bass generated",
      bpm: 90,
      time_signature: [4, 4],
      camelot_key: "8A",
      tracks: [
        {
          role: "bass",
          program: 33,
          name: "Bass (AI)",
          notes: [
            { pitch: 45, start_tick: 0, end_tick: 960, velocity: 92 },
            { pitch: 41, start_tick: 1920, end_tick: 2880, velocity: 90 },
          ],
          chord_symbols: [],
        },
      ],
      theoretical_plan: null,
      validation_report: {
        is_valid: true,
        scale_adherence: 1,
        voice_leading_score: 1,
        out_of_scale_bars: [],
        warnings: [],
      },
      primer_midi_b64: null,
      generation_time_sec: 0.55,
      vram_used_mb: 100,
      model_used: "expressive_medium",
    };

    const fullResponse = {
      ...bassResponse,
      tracks: [
        {
          role: "chords",
          program: 0,
          name: "Chords (AI)",
          notes: [
            { pitch: 57, start_tick: 0, end_tick: 1920, velocity: 85 },
            { pitch: 60, start_tick: 0, end_tick: 1920, velocity: 85 },
            { pitch: 64, start_tick: 0, end_tick: 1920, velocity: 85 },
          ],
          chord_symbols: [{ symbol: "Am", root_pc: 9, quality: "minor", start_tick: 0, end_tick: 1920 }],
        },
        {
          role: "melody",
          program: 0,
          name: "Melody (AI)",
          notes: [{ pitch: 69, start_tick: 0, end_tick: 960, velocity: 95 }],
          chord_symbols: [],
        },
        {
          role: "drums",
          program: 0,
          name: "Drums (AI)",
          notes: [{ pitch: 36, start_tick: 0, end_tick: 240, velocity: 100 }],
          chord_symbols: [],
        },
        {
          role: "bass",
          program: 33,
          name: "Bass (AI)",
          notes: [
            { pitch: 33, start_tick: 0, end_tick: 960, velocity: 90 },
            { pitch: 36, start_tick: 960, end_tick: 1920, velocity: 88 },
          ],
          chord_symbols: [],
        },
      ],
    };

    const requestedTargets: string[][] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      if (url.endsWith("/generate")) {
        const body = JSON.parse(String(init?.body)) as { target_tracks: string[] };
        requestedTargets.push(body.target_tracks);
        if (body.target_tracks.length === 1 && body.target_tracks[0] === "bass") {
          return jsonResponse(bassResponse);
        }
        return jsonResponse(fullResponse);
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    // 1) Atalho Só Bassline
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Bassline" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));

    await waitFor(() => {
      const b = selectBlock(useStore.getState())!;
      expect(b.bassline?.map((n) => n.pitch)).toEqual([45, 41]);
    });
    expect(requestedTargets[0]).toEqual(["bass"]);
    expect(useStore.getState().basslineVisible).toBe(true);
    expect(screen.getByText(/2 nota\(s\) de bassline/i)).toBeTruthy();

    // 2) Atalho Todas também aplica bassTrack.notes em block.bassline e exibe no feedback
    act(() => {
      useStore.getState().setBasslineVisible(false);
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Todas" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));

    await waitFor(() => {
      const b = selectBlock(useStore.getState())!;
      expect(b.bassline?.map((n) => n.pitch)).toEqual([33, 36]);
      expect(b.drums?.map((n) => n.pitch)).toEqual([36]);
    });
    expect(useStore.getState().basslineVisible).toBe(true);
    expect(useStore.getState().drumsVisible).toBe(true);
    expect(screen.getByText(/1 hit\(s\) de bateria, 2 nota\(s\) de bassline/i)).toBeTruthy();
  });

  it("isola cada uma das 4 faixas sem sobrescrever as demais e desabilita geração sem checkboxes marcados", async () => {
    act(() => {
      useStore.getState().setBlockChords([makeChord(9, "m", 4), makeChord(5, "maj", 4)]);
      useStore.getState().upsertMelodyNote({ pitch: 69, start: 0, duration: 1, velocity: 0.8 });
      useStore.getState().upsertBassNote(makeBassNote(33, 0, 2, 0.85));
      useStore.getState().toggleDrumNote(36, 0, 0.25, 0.9);
    });

    const echoedAllTracks = [
      {
        role: "chords",
        program: 0,
        name: "Chords",
        notes: [
          { pitch: 60, start_tick: 0, end_tick: 1920, velocity: 85 },
          { pitch: 64, start_tick: 0, end_tick: 1920, velocity: 85 },
          { pitch: 67, start_tick: 0, end_tick: 1920, velocity: 85 },
        ],
        chord_symbols: [{ symbol: "C", root_pc: 0, quality: "major", start_tick: 0, end_tick: 1920 }],
      },
      {
        role: "melody",
        program: 0,
        name: "Melody",
        notes: [{ pitch: 76, start_tick: 0, end_tick: 480, velocity: 95 }],
        chord_symbols: [],
      },
      {
        role: "bass",
        program: 33,
        name: "Bass",
        notes: [{ pitch: 41, start_tick: 0, end_tick: 960, velocity: 90 }],
        chord_symbols: [],
      },
      {
        role: "drums",
        program: 128,
        name: "Drums",
        notes: [{ pitch: 38, start_tick: 960, end_tick: 1200, velocity: 100 }],
        chord_symbols: [],
      },
    ];

    const capturedRequests: { target_tracks: string[]; input_tracks: { role: string }[] }[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      if (url.endsWith("/generate")) {
        capturedRequests.push(
          JSON.parse(String(init?.body)) as { target_tracks: string[]; input_tracks: { role: string }[] },
        );
        return jsonResponse({
          success: true,
          message: "ok",
          bpm: 120,
          time_signature: [4, 4],
          camelot_key: "8A",
          tracks: echoedAllTracks,
          theoretical_plan: null,
          validation_report: null,
          primer_midi_b64: null,
          generation_time_sec: 0.3,
          vram_used_mb: 0,
          model_used: "expressive_medium",
        });
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    // Desmarcar todas as faixas mostra aviso e desabilita geração
    for (const label of ["Harmonia / Acordes", "Melodia", "Bassline", "Bateria"]) {
      await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: label })));
    }
    expect(screen.getByText(/Selecione ao menos uma faixa/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Gerar com MIDI-GPT/i }) as HTMLButtonElement).disabled).toBe(true);

    // 1. Só Bateria -> preserva chords, melody, bassline
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Bateria" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));
    await waitFor(() => expect(selectBlock(useStore.getState())!.drums?.map((d) => d.pitch)).toEqual([38]));
    expect(capturedRequests.at(-1)?.target_tracks).toEqual(["drums"]);
    expect(capturedRequests.at(-1)?.input_tracks.map((t) => t.role)).toEqual(["chords", "melody", "bass"]);
    expect(selectBlock(useStore.getState())!.chords.map((c) => c.root)).toEqual([9, 5]);
    expect(selectBlock(useStore.getState())!.melody?.map((m) => m.pitch)).toEqual([69]);
    expect(selectBlock(useStore.getState())!.bassline?.map((b) => b.pitch)).toEqual([33]);

    // 2. Só Bassline -> preserva chords, melody, drums
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Bassline" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));
    await waitFor(() => expect(selectBlock(useStore.getState())!.bassline?.map((b) => b.pitch)).toEqual([41]));
    expect(capturedRequests.at(-1)?.target_tracks).toEqual(["bass"]);
    expect(selectBlock(useStore.getState())!.chords.map((c) => c.root)).toEqual([9, 5]);
    expect(selectBlock(useStore.getState())!.melody?.map((m) => m.pitch)).toEqual([69]);
    expect(selectBlock(useStore.getState())!.drums?.map((d) => d.pitch)).toEqual([38]);

    // 3. Só Melodia -> preserva chords, bassline, drums
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Melodia" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));
    await waitFor(() => expect(selectBlock(useStore.getState())!.melody?.map((m) => m.pitch)).toEqual([76]));
    expect(capturedRequests.at(-1)?.target_tracks).toEqual(["melody"]);
    expect(selectBlock(useStore.getState())!.chords.map((c) => c.root)).toEqual([9, 5]);
    expect(selectBlock(useStore.getState())!.bassline?.map((b) => b.pitch)).toEqual([41]);
    expect(selectBlock(useStore.getState())!.drums?.map((d) => d.pitch)).toEqual([38]);

    // 4. Só Harmonia -> preserva melody, bassline, drums
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Harmonia" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));
    await waitFor(() => expect(selectBlock(useStore.getState())!.chords.map((c) => c.root)).toEqual([0]));
    expect(capturedRequests.at(-1)?.target_tracks).toEqual(["chords"]);
    expect(selectBlock(useStore.getState())!.melody?.map((m) => m.pitch)).toEqual([76]);
    expect(selectBlock(useStore.getState())!.bassline?.map((b) => b.pitch)).toEqual([41]);
    expect(selectBlock(useStore.getState())!.drums?.map((d) => d.pitch)).toEqual([38]);
  });

  it("envia combinação customizada (Bassline + Bateria), harmonic_strictness, top_p, auto_repair e per_track_density", async () => {
    act(() => {
      useStore.getState().setBlockChords([makeChord(9, "m", 4), makeChord(5, "maj", 4)]);
      useStore.getState().upsertMelodyNote({ pitch: 69, start: 0, duration: 2 });
    });

    const capturedBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      if (url.endsWith("/generate")) {
        capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return jsonResponse({
          success: true,
          message: "ok",
          bpm: 120,
          time_signature: [4, 4],
          camelot_key: "8A",
          tracks: [
            {
              role: "bass",
              program: 33,
              name: "Bass",
              notes: [{ pitch: 45, start_tick: 0, end_tick: 960, velocity: 90 }],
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
          generation_time_sec: 0.4,
          vram_used_mb: 0,
          model_used: "expressive_medium",
        });
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    // Selecionar Bassline + Bateria
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Bassline" })));
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Bateria" })));

    // Ajustar Rigor Harmônico e Auto-reparo
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Criativo" })));
    await act(async () =>
      fireEvent.click(screen.getByRole("checkbox", { name: /Auto-verificar e corrigir/i })),
    );

    // Abrir gaveta Avançado / Por Pista
    await act(async () => fireEvent.click(screen.getByText("Avançado / Por Pista")));
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: /Usar densidade por pista/i })));
    fireEvent.change(screen.getByLabelText("Densidade Bateria"), { target: { value: "9" } });
    fireEvent.change(screen.getByLabelText("Top-P"), { target: { value: "0.86" } });
    fireEvent.change(screen.getByLabelText("Candidatos (Best-of-N)"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Seed"), { target: { value: "777" } });

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));

    await waitFor(() => expect(capturedBodies.length).toBe(1));
    const lastBody = capturedBodies[0];
    expect(lastBody.target_tracks).toEqual(["bass", "drums"]);
    expect((lastBody.input_tracks as { role: string }[]).map((t) => t.role)).toEqual(["chords", "melody"]);
    expect(lastBody.harmonic_strictness).toBe("creative");
    expect(lastBody.auto_repair).toBe(false);
    expect(lastBody.top_p).toBe(0.86);
    expect(lastBody.num_candidates).toBe(3);
    expect(lastBody.seed).toBe(777);
    expect(lastBody.per_track_density).toMatchObject({ drums: 9 });
  });

  it("exibe warnings, failed_bars, metrics_by_role, repair_summary e executa Refazer compassos fracos + Nova variação + Ajustar notas à escala", async () => {
    act(() => {
      useStore.getState().setBlockChords([
        makeChord(9, "m", 4),
        makeChord(5, "maj", 4),
        makeChord(0, "maj", 4),
        makeChord(7, "maj", 4),
      ]);
      // Nota fora de Am (C#5 = 73) para testar snap à escala
      useStore.getState().upsertMelodyNote({ pitch: 73, start: 0, duration: 2, velocity: 0.85 });
    });

    const capturedEndpoints: string[] = [];
    const capturedPayloads: Record<string, unknown>[] = [];

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/health")) return jsonResponse(HEALTH_OK);
      capturedEndpoints.push(url);
      capturedPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);

      if (url.endsWith("/generate")) {
        return jsonResponse({
          success: true,
          message: "ok",
          bpm: 120,
          time_signature: [4, 4],
          camelot_key: "8A",
          tracks: [
            {
              role: "melody",
              program: 0,
              name: "Melody",
              notes: [{ pitch: 73, start_tick: 1920, end_tick: 2880, velocity: 90 }],
              chord_symbols: [],
            },
          ],
          theoretical_plan: null,
          validation_report: {
            is_valid: false,
            scale_adherence: 0.72,
            voice_leading_score: 0.85,
            overall_score: 0.78,
            out_of_scale_bars: [1, 2],
            failed_bars: [1, 2],
            failed_roles: ["melody"],
            warnings: ["Compasso 2 e 3 com notas fora da escala de Am."],
            suggestions: ["Considere refazer os compassos 2–3 focando notas do acorde."],
            repair_applied: true,
            repair_summary: "Substituiu 1 nota dissonante na passagem",
            candidates_evaluated: 2,
            metrics_by_role: { melody: 0.78 },
          },
          primer_midi_b64: null,
          generation_time_sec: 0.6,
          vram_used_mb: 0,
          model_used: "expressive_medium",
        });
      }
      if (url.endsWith("/inpaint")) {
        return jsonResponse({
          success: true,
          message: "inpainted",
          bpm: 120,
          time_signature: [4, 4],
          camelot_key: "8A",
          tracks: [
            {
              role: "melody",
              program: 0,
              name: "Melody",
              notes: [{ pitch: 72, start_tick: 1920, end_tick: 2880, velocity: 90 }],
              chord_symbols: [],
            },
          ],
          theoretical_plan: null,
          validation_report: {
            is_valid: true,
            scale_adherence: 1.0,
            voice_leading_score: 0.94,
            overall_score: 0.96,
            out_of_scale_bars: [],
            failed_bars: [],
            failed_roles: [],
            warnings: [],
            suggestions: [],
            metrics_by_role: { melody: 0.96 },
          },
          primer_midi_b64: null,
          generation_time_sec: 0.35,
          vram_used_mb: 0,
          model_used: "expressive_medium",
        });
      }
      return jsonResponse({}, 404);
    });

    render(<AIPanel onClose={() => {}} fetchImpl={fetchMock} />);
    await waitFor(() => expect(screen.getByText(/Online · CUDA/i)).toBeTruthy());

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Só Melodia" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Gerar com MIDI-GPT/i })));

    await waitFor(() => expect(screen.getByText(/Score: 78%/i)).toBeTruthy());
    expect(screen.getByText(/Melodia: 78%/i)).toBeTruthy();
    expect(screen.getByText(/Auto-reparo aplicado: Substituiu 1 nota dissonante/i)).toBeTruthy();
    expect(screen.getByText(/Compasso 2 e 3 com notas fora da escala/i)).toBeTruthy();
    expect(screen.getByText(/Considere refazer os compassos 2–3/i)).toBeTruthy();
    expect(screen.getByText(/Compassos fracos:/i).textContent).toContain("2, 3");

    // 1. Ajustar notas à escala (C#5 = 73 -> C5 = 72 ou D5 = 74 em Am)
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Ajustar notas à escala/i })));
    const snappedPitch = selectBlock(useStore.getState())!.melody![0].pitch;
    expect(snappedPitch).not.toBe(73);

    // 2. Refazer compassos fracos -> chama /inpaint [start_bar: 1, end_bar: 3] em ["melody"]
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Refazer compassos fracos/i })));
    await waitFor(() => expect(capturedEndpoints.at(-1)?.endsWith("/inpaint")).toBe(true));
    expect(capturedPayloads.at(-1)?.inpaint_range).toEqual({
      start_bar: 1,
      end_bar: 3,
      roles: ["melody"],
    });
    expect(screen.getByText(/Score: 96%/i)).toBeTruthy();

    // 3. Nova variação -> envia novo seed não-nulo
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Nova variação/i })));
    await waitFor(() => expect(capturedPayloads.length).toBeGreaterThanOrEqual(3));
    expect(typeof capturedPayloads.at(-1)?.seed).toBe("number");
  });
});
