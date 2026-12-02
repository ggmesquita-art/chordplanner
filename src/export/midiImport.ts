import { Midi } from "@tonejs/midi";
import type { BassNote } from "../core/bassline";
import {
  AI_PPQ,
  noteEventsToBassline,
  noteEventsToChords,
  noteEventsToDrums,
  noteEventsToMelody,
  ticksToBeats,
  type AINoteEvent,
} from "../core/camelot";
import type { Chord } from "../core/chords";
import type { ScaleContext } from "../core/diatonic";
import type { DrumNote } from "../core/drums";
import type { MelodyNote } from "../core/melody";
import type { Meter } from "../core/timeline";

export type MidiImportRole = "chords" | "melody" | "bass" | "drums" | "ignore";

export interface ParsedMidiTrack {
  index: number;
  name: string;
  channel: number; // 0-based (9 = canal 10 bateria)
  program: number;
  instrumentName: string;
  isPercussion: boolean;
  noteCount: number;
  minPitch: number;
  maxPitch: number;
  avgPolyphony: number;
  suggestedRole: MidiImportRole;
  events: AINoteEvent[]; // ja convertidos para AI_PPQ = 480
}

export interface ParsedMidiFile {
  filename: string;
  bpm: number;
  meter: Meter;
  ppq: number;
  totalBars: number;
  tracks: ParsedMidiTrack[];
}

export interface MidiImportPatch {
  chords?: Chord[];
  melody?: MelodyNote[];
  bassline?: BassNote[];
  drums?: DrumNote[];
  bpm: number;
  meter: Meter;
}

const ONSET_WINDOW_TICKS = 60;

function computeAvgPolyphony(sortedEvents: readonly AINoteEvent[]): number {
  if (sortedEvents.length === 0) return 0;
  let groups = 0;
  let groupStart = -Infinity;
  for (const ev of sortedEvents) {
    if (ev.start_tick - groupStart > ONSET_WINDOW_TICKS) {
      groups++;
      groupStart = ev.start_tick;
    }
  }
  return groups > 0 ? sortedEvents.length / groups : 1;
}

function suggestRole(
  channel: number,
  isPercussion: boolean,
  program: number,
  avgPolyphony: number,
  minPitch: number,
  maxPitch: number,
): MidiImportRole {
  if (channel === 9 || isPercussion) return "drums";
  if ((program >= 32 && program <= 39) || (avgPolyphony < 1.35 && maxPitch <= 62 && minPitch < 48)) {
    return "bass";
  }
  if (avgPolyphony >= 1.6) return "chords";
  return "melody";
}

function extractBpm(midi: Midi): number {
  const raw = midi.header.tempos?.[0]?.bpm;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 120;
  return Math.max(30, Math.min(260, Math.round(raw)));
}

function extractMeter(midi: Midi): Meter {
  for (const entry of midi.header.timeSignatures ?? []) {
    const ts = entry.timeSignature;
    if (Array.isArray(ts) && ts.length >= 2) {
      const num = Math.round(ts[0]);
      const den = Math.round(ts[1]);
      if (Number.isFinite(num) && num > 0 && Number.isFinite(den) && den > 0) {
        return [num, den];
      }
    }
  }
  return [4, 4];
}

export function parseMidiFile(buffer: ArrayBuffer, filename: string): ParsedMidiFile {
  if (!buffer || buffer.byteLength === 0) {
    throw new Error("Arquivo MIDI vazio.");
  }

  let midi: Midi;
  try {
    midi = new Midi(buffer);
  } catch {
    throw new Error("Arquivo MIDI inválido ou corrompido.");
  }

  const ppq = midi.header.ppq > 0 ? midi.header.ppq : AI_PPQ;
  const bpm = extractBpm(midi);
  const meter = extractMeter(midi);

  const tracks: ParsedMidiTrack[] = [];
  let maxEndTick = 0;

  midi.tracks.forEach((track, index) => {
    if (!track.notes || track.notes.length === 0) return;

    let minPitch = 127;
    let maxPitch = 0;
    const events: AINoteEvent[] = track.notes.map((n) => {
      const pitch = Math.max(0, Math.min(127, Math.round(n.midi)));
      if (pitch < minPitch) minPitch = pitch;
      if (pitch > maxPitch) maxPitch = pitch;

      const start_tick = Math.max(0, Math.round((n.ticks / ppq) * AI_PPQ));
      const duration_ticks = Math.max(30, Math.round((n.durationTicks / ppq) * AI_PPQ));
      const end_tick = start_tick + duration_ticks;
      if (end_tick > maxEndTick) maxEndTick = end_tick;

      const velocity = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
      return { pitch, start_tick, end_tick, velocity };
    });

    events.sort((a, b) => a.start_tick - b.start_tick || a.pitch - b.pitch);

    const channel = typeof track.channel === "number" && track.channel >= 0 ? track.channel : 0;
    const program = typeof track.instrument?.number === "number" ? track.instrument.number : 0;
    const isPercussion = Boolean(track.instrument?.percussion);
    const instrumentName = track.instrument?.name || (isPercussion ? "Percussion" : "Piano");
    const avgPolyphony = computeAvgPolyphony(events);
    const suggestedRole = suggestRole(channel, isPercussion, program, avgPolyphony, minPitch, maxPitch);

    tracks.push({
      index,
      name: track.name?.trim() || `Pista ${index + 1}`,
      channel,
      program,
      instrumentName,
      isPercussion,
      noteCount: events.length,
      minPitch,
      maxPitch,
      avgPolyphony,
      suggestedRole,
      events,
    });
  });

  const totalBeats = maxEndTick > 0 ? ticksToBeats(maxEndTick, meter, AI_PPQ) : 0;
  const totalBars = totalBeats > 0 ? Math.max(1, Math.ceil(totalBeats / meter[0])) : 0;

  return {
    filename,
    bpm,
    meter,
    ppq,
    totalBars,
    tracks,
  };
}

export function buildPatchFromMidi(
  parsed: ParsedMidiFile,
  roleByTrack: Record<number, MidiImportRole>,
  opts: { ctx: ScaleContext; quantizeBeats?: number },
): MidiImportPatch {
  const grouped: Record<Exclude<MidiImportRole, "ignore">, AINoteEvent[]> = {
    chords: [],
    melody: [],
    bass: [],
    drums: [],
  };

  for (const track of parsed.tracks) {
    const role = roleByTrack[track.index] ?? track.suggestedRole;
    if (role === "ignore") continue;
    grouped[role].push(...track.events);
  }

  for (const role of ["chords", "melody", "bass", "drums"] as const) {
    grouped[role].sort((a, b) => a.start_tick - b.start_tick || a.pitch - b.pitch);
  }

  const quantize = opts.quantizeBeats ?? 0.25;
  const patch: MidiImportPatch = {
    bpm: parsed.bpm,
    meter: parsed.meter,
  };

  if (grouped.chords.length > 0) {
    patch.chords = noteEventsToChords(grouped.chords, parsed.meter, parsed.meter[0], opts.ctx, AI_PPQ);
  }
  if (grouped.melody.length > 0) {
    patch.melody = noteEventsToMelody(grouped.melody, parsed.meter, quantize, AI_PPQ);
  }
  if (grouped.bass.length > 0) {
    patch.bassline = noteEventsToBassline(grouped.bass, AI_PPQ, quantize, parsed.meter);
  }
  if (grouped.drums.length > 0) {
    patch.drums = noteEventsToDrums(grouped.drums, AI_PPQ, quantize, parsed.meter);
  }

  return patch;
}
