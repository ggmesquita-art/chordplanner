// Persistência atrás de uma interface: hoje localStorage; no futuro, um backend
// (contas/sync) pode implementar o mesmo contrato sem mexer no resto do app.

import { DEFAULT_MIXER, type MixerState, type TrackMix } from "../audio/status";
import type { AccidentalPref } from "../core/pitch";
import type { Song } from "../core/song";
import { GRIDS, type Grid } from "../core/timeline";
import { DEFAULT_MIDI, type MidiSettings } from "../audio/midi";
import { SCALES } from "../core/scales";
import { sanitizeContent } from "../export/json";
import { CURRENT_VERSION, migrate } from "../export/migrate";

export type RestrictionMode = "strict" | "colorful" | "free";
/** Tema da interface: "auto" segue o sistema. */
export type Theme = "auto" | "light" | "dark";

export type Session = {
  version: number;
  scaleId: string;
  tonic: number | null;
  accidentals: AccidentalPref;
  mode: RestrictionMode;
  startWithSelected: boolean;
  soundOnClick: boolean;
  metronome: boolean;
  followScale: boolean;
  countIn?: boolean;
  /** Grade de edição das durações de acordes (padrão: compasso). */
  grid?: Grid;
  /** Grade de edição das notas da melodia (padrão: ½ tempo). */
  melodyGrid?: Grid;
  /** Mostrar a faixa de melodia no dock. */
  melodyVisible?: boolean;
  /** Mixer ao vivo das pistas (Acordes/Baixo × Melodia). */
  mixer?: MixerState;
  /** Mostrar a lista por graus abaixo da roda. */
  showDegrees?: boolean;
  /** Tocar o acorde ao pousar o mouse numa fatia da roda. */
  soundOnHover?: boolean;
  /** Visualização do voicing no painel de modificadores. */
  instrumentView?: "keyboard" | "guitar";
  /** Topo: fixo (sempre visível) ou automático (faixa fina que expande ao passar o mouse). */
  topBar?: TopBarMode;
  /** Painel inferior (arranjo + progressão): completo ou compacto (sobreposto à roda). */
  dock?: DockMode;
  /** Estado expandido/recolhido individual das camadas do Dock. */
  dockPanels?: DockPanels;
  /** Modo compacto do piano roll da melodia. */
  melodyCompact?: boolean;
  /** Ajusta automaticamente a melodia e acordes à área visível quando exceder a largura do painel. */
  timelineFit?: boolean;
  /** Ordem das 5 pistas no Dock. */
  trackOrder?: TrackLaneId[];
  /** Mostrar a faixa de bateria no dock. */
  drumsVisible?: boolean;
  /** Mostrar a faixa de bassline no dock. */
  basslineVisible?: boolean;
  /** Grade de edição da bateria (padrão: 1/4 de tempo = 0.25). */
  drumsGrid?: Grid;
  /** Grade de edição da bassline (padrão: 1/2 tempo = 0.5). */
  basslineGrid?: Grid;
  /** Zoom horizontal compartilhado em px/tempo (32..128, padrão: 56). */
  timelineZoom?: number;
  theme?: Theme;
  midi?: MidiSettings;
  song: Song;
  /** Música salva associada à sessão (null = ainda não salva). */
  songId?: string | null;
  songName?: string;
  /** Hash do conteúdo no último salvamento, para detectar alterações. */
  savedHash?: string | null;
};

/** Conteúdo de uma música salva: tonalidade + arranjo. Preferências de UI ficam na sessão. */
export type SavedSong = {
  /** Versão do formato; ausente nas músicas gravadas antes da migração (= 1). */
  version?: number;
  id: string;
  name: string;
  updatedAt: number;
  scaleId: string;
  tonic: number | null;
  song: Song;
};

export type SavedSongMeta = Omit<SavedSong, "song">;

export interface SongRepository {
  /** `true` se o armazenamento realmente persiste (false = só memória). */
  readonly persistent: boolean;
  loadSession(): Session | null;
  /** Devolve `true` se persistiu. */
  saveSession(session: Session): boolean;
  clearSession(): void;
  listSongs(): SavedSongMeta[];
  loadSong(id: string): SavedSong | null;
  /** Devolve `true` se persistiu. */
  saveSong(song: SavedSong): boolean;
  deleteSong(id: string): void;
}

const KEY = "chordplanner:session";
const SONGS_KEY = "chordplanner:songs";
const CORRUPT_KEY = "chordplanner:songs.corrompido";

function readSongs(): Record<string, SavedSong> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(SONGS_KEY);
    const parsed: unknown = JSON.parse(raw ?? "{}");
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, SavedSong>;
    throw new Error("formato inesperado");
  } catch {
    // Guarda o texto bruto para que um salvamento posterior não destrua os dados sem deixar cópia.
    try {
      // Mantém a primeira cópia: uma corrupção posterior não pode apagar o que ainda dá para recuperar.
      if (raw && localStorage.getItem(CORRUPT_KEY) === null) localStorage.setItem(CORRUPT_KEY, raw);
    } catch {
      // sem espaço: nada a fazer
    }
    return {};
  }
}

function writeSongs(songs: Record<string, SavedSong>): boolean {
  try {
    localStorage.setItem(SONGS_KEY, JSON.stringify(songs));
    return true;
  } catch {
    // Sem armazenamento (modo privado, cota): a música continua só na sessão.
    return false;
  }
}

/** Versão de uma música salva (ausente = 1). */
const songVersion = (s: SavedSong) => (typeof s.version === "number" ? s.version : 1);

const SCALE_IDS = new Set(SCALES.map((s) => s.id));
const THEMES: Theme[] = ["auto", "light", "dark"];
export type TrackLaneId = "arrangement" | "melody" | "chords" | "drums" | "bassline";
export const DEFAULT_TRACK_ORDER: readonly TrackLaneId[] = ["arrangement", "melody", "chords", "drums", "bassline"];
const TRACK_LANE_SET = new Set<TrackLaneId>(DEFAULT_TRACK_ORDER);

export const TIMELINE_ZOOM_MIN = 32;
export const TIMELINE_ZOOM_MAX = 128;
export const DEFAULT_TIMELINE_ZOOM = 56;

export type TopBarMode = "pinned" | "auto";
export type DockMode = "full" | "compact";
export type DockPanels = {
  arrangement: boolean;
  melody: boolean;
  progression: boolean;
  drums: boolean;
  bassline: boolean;
};
export const DEFAULT_DOCK_PANELS: DockPanels = {
  arrangement: true,
  melody: true,
  progression: true,
  drums: true,
  bassline: true,
};
const MODES: RestrictionMode[] = ["strict", "colorful", "free"];
const ACCIDENTALS: AccidentalPref[] = ["auto", "sharp", "flat"];
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

function sanitizeTrackMix(raw: unknown, fallback: TrackMix): TrackMix {
  if (typeof raw !== "object" || raw === null) return { ...fallback };
  const r = raw as Record<string, unknown>;
  const vol = typeof r.volume === "number" && Number.isFinite(r.volume) ? Math.max(0, Math.min(1.5, r.volume)) : fallback.volume;
  return {
    volume: vol,
    muted: typeof r.muted === "boolean" ? r.muted : fallback.muted,
    solo: typeof r.solo === "boolean" ? r.solo : fallback.solo,
  };
}

function sanitizeMixer(raw: unknown): MixerState {
  if (typeof raw !== "object" || raw === null) return structuredClone(DEFAULT_MIXER);
  const r = raw as Record<string, unknown>;
  return {
    chords: sanitizeTrackMix(r.chords, DEFAULT_MIXER.chords),
    melody: sanitizeTrackMix(r.melody, DEFAULT_MIXER.melody),
    drums: sanitizeTrackMix(r.drums, DEFAULT_MIXER.drums),
    bass: sanitizeTrackMix(r.bass, DEFAULT_MIXER.bass),
  };
}

export function sanitizeTrackOrder(raw: unknown): TrackLaneId[] {
  const out: TrackLaneId[] = [];
  const seen = new Set<TrackLaneId>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && TRACK_LANE_SET.has(item as TrackLaneId) && !seen.has(item as TrackLaneId)) {
        const id = item as TrackLaneId;
        seen.add(id);
        out.push(id);
      }
    }
  }
  for (const id of DEFAULT_TRACK_ORDER) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function sanitizeTimelineZoom(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_TIMELINE_ZOOM;
  return Math.max(TIMELINE_ZOOM_MIN, Math.min(TIMELINE_ZOOM_MAX, raw));
}

function clampMidiChannel(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.min(16, Math.round(v))) : fallback;
}

function sanitizeMidi(raw: unknown): MidiSettings | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  return {
    ...DEFAULT_MIDI,
    ...(raw as Partial<MidiSettings>),
    channel: clampMidiChannel(r.channel, DEFAULT_MIDI.channel),
    melodyChannel: clampMidiChannel(r.melodyChannel, DEFAULT_MIDI.melodyChannel),
    drumsChannel: clampMidiChannel(r.drumsChannel, DEFAULT_MIDI.drumsChannel ?? 10),
    bassChannel: clampMidiChannel(r.bassChannel, DEFAULT_MIDI.bassChannel ?? 3),
  };
}

function sanitizeDockPanels(raw: unknown): DockPanels {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_DOCK_PANELS };
  const r = raw as Record<string, unknown>;
  return {
    arrangement: bool(r.arrangement, true),
    melody: bool(r.melody, true),
    progression: bool(r.progression, true),
    drums: bool(r.drums, true),
    bassline: bool(r.bassline, true),
  };
}

export class LocalSongRepository implements SongRepository {
  readonly persistent = true;

  loadSession(): Session | null {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return null;
      const p = JSON.parse(raw) as Record<string, unknown> | null;
      if (!p || typeof p.version !== "number") return null;
      const migrated = migrate(p, p.version);
      if (!migrated) return null;
      const content = sanitizeContent(migrated.data);
      if (!content) return null;
      return {
        version: CURRENT_VERSION,
        ...content,
        accidentals: ACCIDENTALS.find((a) => a === p.accidentals) ?? "auto",
        mode: MODES.find((m) => m === p.mode) ?? "colorful",
        startWithSelected: bool(p.startWithSelected, false),
        soundOnClick: bool(p.soundOnClick, true),
        metronome: bool(p.metronome, false),
        followScale: bool(p.followScale, false),
        countIn: bool(p.countIn, false),
        grid: GRIDS.find((g) => g === p.grid) ?? "bar",
        melodyGrid: GRIDS.find((g) => g === p.melodyGrid) ?? 0.5,
        melodyVisible: bool(p.melodyVisible, true),
        mixer: sanitizeMixer(p.mixer),
        showDegrees: bool(p.showDegrees, true),
        soundOnHover: bool(p.soundOnHover, false),
        instrumentView: p.instrumentView === "guitar" ? "guitar" : "keyboard",
        topBar: p.topBar === "auto" ? "auto" : "pinned",
        dock: p.dock === "compact" ? "compact" : "full",
        dockPanels: sanitizeDockPanels(p.dockPanels),
        melodyCompact: bool(p.melodyCompact, false),
        timelineFit: bool(p.timelineFit, false),
        trackOrder: sanitizeTrackOrder(p.trackOrder),
        drumsVisible: bool(p.drumsVisible, true),
        basslineVisible: bool(p.basslineVisible, true),
        drumsGrid: GRIDS.find((g) => g === p.drumsGrid) ?? 0.25,
        basslineGrid: GRIDS.find((g) => g === p.basslineGrid) ?? 0.5,
        timelineZoom: sanitizeTimelineZoom(p.timelineZoom),
        theme: THEMES.find((t) => t === p.theme) ?? "auto",
        midi: sanitizeMidi(p.midi),
        songId: typeof p.songId === "string" ? p.songId : null,
        songName: typeof p.songName === "string" ? p.songName : undefined,
        savedHash: typeof p.savedHash === "string" || p.savedHash === null ? p.savedHash : undefined,
      };
    } catch {
      return null;
    }
  }

  saveSession(session: Session): boolean {
    try {
      localStorage.setItem(KEY, JSON.stringify(session));
      return true;
    } catch {
      // Armazenamento indisponível (modo privado, cota): segue sem persistir.
      return false;
    }
  }

  clearSession(): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // ignora
    }
  }

  listSongs(): SavedSongMeta[] {
    // Metadados coagidos: um registro adulterado não pode quebrar a lista "Abrir".
    return Object.entries(readSongs())
      .filter(([, s]) => typeof s === "object" && s !== null && typeof s.scaleId === "string" && SCALE_IDS.has(s.scaleId) && migrate(s, songVersion(s)))
      .map(([key, s]) => ({
        id: typeof s.id === "string" ? s.id : key,
        name: typeof s.name === "string" ? s.name : "Sem título",
        updatedAt: typeof s.updatedAt === "number" && Number.isFinite(s.updatedAt) ? s.updatedAt : 0,
        scaleId: s.scaleId,
        tonic: typeof s.tonic === "number" && Number.isInteger(s.tonic) && s.tonic >= 0 && s.tonic <= 11 ? s.tonic : null,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  loadSong(id: string): SavedSong | null {
    const stored = readSongs()[id];
    const migrated = stored ? migrate(stored, songVersion(stored)) : null;
    const content = migrated ? sanitizeContent(migrated.data) : null;
    if (!stored || !content) return null;
    return {
      version: CURRENT_VERSION,
      id: typeof stored.id === "string" ? stored.id : id,
      name: typeof stored.name === "string" ? stored.name : "Sem título",
      updatedAt: typeof stored.updatedAt === "number" ? stored.updatedAt : 0,
      ...content,
    };
  }

  saveSong(song: SavedSong): boolean {
    return writeSongs({ ...readSongs(), [song.id]: song });
  }

  deleteSong(id: string): void {
    const songs = readSongs();
    delete songs[id];
    writeSongs(songs);
  }
}

/** Repositório em memória (testes, ou quando não há armazenamento). */
export class MemorySongRepository implements SongRepository {
  readonly persistent = false;
  private session: Session | null = null;
  private songs = new Map<string, SavedSong>();
  loadSession() {
    return this.session;
  }
  saveSession(session: Session) {
    this.session = session;
    return true;
  }
  clearSession() {
    this.session = null;
  }
  listSongs() {
    return [...this.songs.values()].map(({ song: _song, ...meta }) => meta).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  loadSong(id: string) {
    return this.songs.get(id) ?? null;
  }
  saveSong(song: SavedSong) {
    this.songs.set(song.id, structuredClone(song));
    return true;
  }
  deleteSong(id: string) {
    this.songs.delete(id);
  }
}

const storageAvailable = (() => {
  try {
    return typeof localStorage !== "undefined" && typeof localStorage.getItem === "function";
  } catch {
    return false;
  }
})();

export const repository: SongRepository = storageAvailable ? new LocalSongRepository() : new MemorySongRepository();
