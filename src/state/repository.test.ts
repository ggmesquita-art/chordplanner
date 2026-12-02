// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MIXER } from "../audio/status";
import { makeSong } from "../core/song";
import { CURRENT_VERSION } from "../export/migrate";
import { DEFAULT_DOCK_PANELS, DEFAULT_TRACK_ORDER, LocalSongRepository, type Session } from "./repository";

const session = (over: Partial<Session> = {}): Session => ({
  version: CURRENT_VERSION,
  scaleId: "major",
  tonic: 0,
  accidentals: "auto",
  mode: "colorful",
  startWithSelected: false,
  soundOnClick: true,
  metronome: false,
  followScale: false,
  song: makeSong(),
  ...over,
});

describe("LocalSongRepository", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("sessão válida faz ida e volta; campos simples inválidos viram padrão", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem("chordplanner:session", JSON.stringify({ ...session(), mode: "x", metronome: "sim" }));
    const s = repo.loadSession()!;
    expect(s.mode).toBe("colorful");
    expect(s.metronome).toBe(false);
  });

  it("sessão com scaleId inexistente é descartada", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem("chordplanner:session", JSON.stringify(session({ scaleId: "nao-existe" })));
    expect(repo.loadSession()).toBeNull();
  });

  it("JSON de músicas corrompido: lista vazia e cópia preservada", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem("chordplanner:songs", "{quebrado");
    expect(repo.listSongs()).toEqual([]);
    expect(localStorage.getItem("chordplanner:songs.corrompido")).toBe("{quebrado");
  });

  it("saveSong devolve false quando setItem lança", () => {
    const repo = new LocalSongRepository();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("cota");
    });
    expect(repo.saveSong({ id: "a", name: "A", updatedAt: 1, scaleId: "major", tonic: 0, song: makeSong() })).toBe(false);
    expect(repo.saveSession(session())).toBe(false);
  });

  it("a primeira cópia do JSON corrompido não é sobrescrita por uma corrupção posterior", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem("chordplanner:songs", "{primeira");
    repo.listSongs();
    localStorage.setItem("chordplanner:songs", "{segunda");
    repo.listSongs();
    expect(localStorage.getItem("chordplanner:songs.corrompido")).toBe("{primeira");
  });

  it("lista de músicas com metadados adulterados não quebra: campos coagidos, escala desconhecida fica de fora", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem(
      "chordplanner:songs",
      JSON.stringify({
        a: { id: "a", name: { x: 1 }, updatedAt: "ontem", scaleId: "major", tonic: 99, song: makeSong() },
        b: { id: "b", name: "Outra", updatedAt: 5, scaleId: "nao-existe", tonic: 0, song: makeSong() },
        c: "lixo",
      }),
    );
    expect(repo.listSongs()).toEqual([{ id: "a", name: "Sem título", updatedAt: 0, scaleId: "major", tonic: null }]);
  });
});

describe("versão do formato", () => {
  beforeEach(() => localStorage.clear());

  it("sessão com versão futura ou inválida é descartada; v1 migra para versão atual", () => {
    const repo = new LocalSongRepository();
    for (const version of [CURRENT_VERSION + 1, 0, "1"]) {
      localStorage.setItem("chordplanner:session", JSON.stringify({ ...session(), version }));
      expect(repo.loadSession()).toBeNull();
    }
    localStorage.setItem("chordplanner:session", JSON.stringify({ ...session(), version: 1 }));
    expect(repo.loadSession()?.version).toBe(CURRENT_VERSION);
  });

  it("músicas salvas ganham version ao gravar; v1 migra para a versão atual", () => {
    const repo = new LocalSongRepository();
    const song = makeSong();
    expect(repo.saveSong({ id: "a", name: "A", updatedAt: 1, version: CURRENT_VERSION, scaleId: "major", tonic: 0, song })).toBe(true);
    expect(JSON.parse(localStorage.getItem("chordplanner:songs")!).a.version).toBe(CURRENT_VERSION);
    localStorage.setItem("chordplanner:songs", JSON.stringify({ b: { id: "b", name: "B", updatedAt: 2, scaleId: "major", tonic: 0, song }, c: { id: "c", name: "C", updatedAt: 3, version: 99, scaleId: "major", tonic: 0, song } }));
    expect(repo.loadSong("b")?.version).toBe(CURRENT_VERSION);
    expect(repo.loadSong("c")).toBeNull();
    expect(repo.listSongs().map((m) => m.id)).toEqual(["b"]);
  });
});

describe("retrocompatibilidade multitrack (Task 9)", () => {
  beforeEach(() => localStorage.clear());

  it("sanitiza trackOrder mantendo os 5 IDs únicos e completando faltantes", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem(
      "chordplanner:session",
      JSON.stringify({ ...session(), trackOrder: ["bassline", "drums", "bassline", "invalido"] }),
    );
    const loaded = repo.loadSession()!;
    expect(loaded.trackOrder).toEqual(["bassline", "drums", "arrangement", "melody", "chords"]);

    localStorage.setItem("chordplanner:session", JSON.stringify(session()));
    expect(repo.loadSession()!.trackOrder).toEqual([...DEFAULT_TRACK_ORDER]);
  });

  it("completa dockPanels antigos sem drums/bassline com true e preserva valores salvos", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem(
      "chordplanner:session",
      JSON.stringify({ ...session(), dockPanels: { arrangement: false, melody: true, progression: false } }),
    );
    expect(repo.loadSession()!.dockPanels).toEqual({
      arrangement: false,
      melody: true,
      progression: false,
      drums: true,
      bassline: true,
    });

    localStorage.setItem("chordplanner:session", JSON.stringify({ ...session(), dockPanels: null }));
    expect(repo.loadSession()!.dockPanels).toEqual(DEFAULT_DOCK_PANELS);
  });

  it("clamp timelineZoom em [32, 128] e aplica fallback 56", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem("chordplanner:session", JSON.stringify({ ...session(), timelineZoom: 10 }));
    expect(repo.loadSession()!.timelineZoom).toBe(32);

    localStorage.setItem("chordplanner:session", JSON.stringify({ ...session(), timelineZoom: 500 }));
    expect(repo.loadSession()!.timelineZoom).toBe(128);

    localStorage.setItem("chordplanner:session", JSON.stringify({ ...session(), timelineZoom: "abc" }));
    expect(repo.loadSession()!.timelineZoom).toBe(56);
  });

  it("preserva os 4 buses do mixer e completa drums/bass em sessões antigas", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem(
      "chordplanner:session",
      JSON.stringify({
        ...session(),
        mixer: { chords: { volume: 0.7, muted: true, solo: false }, melody: { volume: 1.2, muted: false, solo: true } },
      }),
    );
    const loaded = repo.loadSession()!;
    expect(loaded.mixer).toEqual({
      chords: { volume: 0.7, muted: true, solo: false },
      melody: { volume: 1.2, muted: false, solo: true },
      drums: DEFAULT_MIXER.drums,
      bass: DEFAULT_MIXER.bass,
    });
  });

  it("completa e clampa midi.drumsChannel (10) e midi.bassChannel (3) + visibilidade/grades", () => {
    const repo = new LocalSongRepository();
    localStorage.setItem(
      "chordplanner:session",
      JSON.stringify({
        ...session(),
        midi: { enabled: true, outputId: null, channel: 1, melodyChannel: 2, latencyMs: 0, muteBrowser: true, inputEnabled: false, inputId: null, inputThru: true, inputRecord: false, inputRecordTarget: "chords" },
      }),
    );
    const loaded = repo.loadSession()!;
    expect(loaded.midi?.drumsChannel).toBe(10);
    expect(loaded.midi?.bassChannel).toBe(3);
    expect(loaded.drumsVisible).toBe(true);
    expect(loaded.basslineVisible).toBe(true);
    expect(loaded.drumsGrid).toBe(0.25);
    expect(loaded.basslineGrid).toBe(0.5);

    localStorage.setItem(
      "chordplanner:session",
      JSON.stringify({
        ...session(),
        midi: { ...loaded.midi, drumsChannel: 99, bassChannel: 0 },
      }),
    );
    const clamped = repo.loadSession()!;
    expect(clamped.midi?.drumsChannel).toBe(16);
    expect(clamped.midi?.bassChannel).toBe(1);
  });
});
