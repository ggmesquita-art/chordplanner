import * as Tone from "tone";
import { MIDIControllers } from "spessasynth_core";
import { WorkletSynthesizer } from "spessasynth_lib";
import type { Voice } from "./loaders";
import { loadSf2BankBuffer } from "./sf2Store";
import type { TrackBus } from "./status";

export interface Sf2VoiceRef {
  bankId: string;
  bank: number;
  program: number;
}

interface TrackSynthEntry {
  ctx: AudioContext;
  synth: WorkletSynthesizer;
  loadedBanks: Set<string>;
  loadingBanks: Map<string, Promise<void>>;
  freeChannels: number[];
  nextExtraChannel: number;
  bankGeneration: number;
}

const workletReady = new WeakMap<object, Promise<void>>();
const trackSynths = new Map<TrackBus, TrackSynthEntry>();
const trackInitPromises = new Map<TrackBus, Promise<TrackSynthEntry>>();

function resolveWorkletUrl(): string {
  if (typeof window !== "undefined" && window.location?.href) {
    return new URL("./spessasynth_processor.min.js", window.location.href).href;
  }
  return "./spessasynth_processor.min.js";
}

async function ensureWorkletLoaded(ctx: AudioContext): Promise<void> {
  if (!ctx.audioWorklet) {
    throw new Error("AudioWorklet indisponível neste navegador ou contexto.");
  }
  let p = workletReady.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(resolveWorkletUrl()).catch((err: unknown) => {
      workletReady.delete(ctx);
      throw err;
    });
    workletReady.set(ctx, p);
  }
  await p;
}

async function getTrackSynth(track: TrackBus, sinkNode: AudioNode): Promise<TrackSynthEntry> {
  const toneCtx = Tone.getContext();
  const ctx = toneCtx.rawContext as unknown as AudioContext;
  const existing = trackSynths.get(track);
  if (existing && existing.ctx === ctx) {
    return existing;
  }
  if (existing && existing.ctx !== ctx) {
    try {
      existing.synth.destroy();
    } catch {
      // ignora erro ao descartar contexto antigo
    }
    trackSynths.delete(track);
    trackInitPromises.delete(track);
  }

  let pending = trackInitPromises.get(track);
  if (!pending) {
    pending = (async () => {
      await ensureWorkletLoaded(ctx);
      const synth = new WorkletSynthesizer(ctx, {
        eventsEnabled: false,
        convolverMode: false,
        audioNodeCreators: {
          worklet: (_c, name, options) =>
            toneCtx.createAudioWorkletNode(name, options as AudioWorkletNodeOptions) as unknown as AudioWorkletNode,
        },
      });
      await synth.isReady;
      synth.connect(sinkNode);
      const entry: TrackSynthEntry = {
        ctx,
        synth,
        loadedBanks: new Set(),
        loadingBanks: new Map(),
        freeChannels: Array.from({ length: 16 }, (_, i) => i),
        nextExtraChannel: 16,
        bankGeneration: 0,
      };
      trackSynths.set(track, entry);
      return entry;
    })().catch((err: unknown) => {
      trackInitPromises.delete(track);
      throw err;
    });
    trackInitPromises.set(track, pending);
  }
  return pending;
}

async function ensureBankLoaded(entry: TrackSynthEntry, bankId: string): Promise<void> {
  if (entry.loadedBanks.has(bankId)) return;
  const inflight = entry.loadingBanks.get(bankId);
  if (inflight) {
    await inflight;
    return;
  }
  const p = (async () => {
    const buffer = await loadSf2BankBuffer(bankId);
    if (!buffer) {
      throw new Error(`Banco SF2 "${bankId}" não encontrado no armazenamento local.`);
    }
    await entry.synth.soundBankManager.addSoundBank(buffer.slice(0), bankId, 0);
    entry.loadedBanks.add(bankId);
    entry.bankGeneration += 1;
  })().finally(() => {
    entry.loadingBanks.delete(bankId);
  });
  entry.loadingBanks.set(bankId, p);
  await p;
}

function allocateChannel(entry: TrackSynthEntry): number {
  const ch = entry.freeChannels.shift();
  if (ch !== undefined) return ch;
  const extra = entry.nextExtraChannel++;
  entry.synth.addNewChannel();
  return extra;
}

function noteToMidi(note: string): number {
  const midi = Math.round(Tone.Frequency(note).toMidi());
  return Math.max(0, Math.min(127, Number.isFinite(midi) ? midi : 60));
}

function toVelocity(velocity = 0.8): number {
  return Math.max(1, Math.min(127, Math.round(velocity * 127)));
}

export async function createSf2Voice(
  ref: Sf2VoiceRef,
  track: TrackBus,
  sinkNode: AudioNode,
): Promise<Voice & { dispose: () => void }> {
  const entry = await getTrackSynth(track, sinkNode);
  await ensureBankLoaded(entry, ref.bankId);

  const channel = allocateChannel(entry);
  const heldNotes = new Set<number>();
  let disposed = false;
  let appliedGen = -1;

  const ensurePresetSelected = () => {
    if (disposed) return;
    const manager = entry.synth.soundBankManager;
    if (entry.loadedBanks.size > 1 && manager.priorityOrder[0] !== ref.bankId) {
      manager.priorityOrder = [ref.bankId, ...manager.priorityOrder.filter((id) => id !== ref.bankId)];
      entry.bankGeneration += 1;
    }
    if (appliedGen === entry.bankGeneration) return;
    const isDrum = ref.bank >= 128;
    const bankMSB = isDrum ? Math.max(0, ref.bank - 128) & 127 : ref.bank & 127;
    entry.synth.midiChannels[channel]?.setDrums(isDrum);
    entry.synth.controllerChange(channel, MIDIControllers.bankSelect, bankMSB);
    entry.synth.controllerChange(channel, MIDIControllers.bankSelectLSB, 0);
    entry.synth.programChange(channel, ref.program & 127);
    appliedGen = entry.bankGeneration;
  };

  ensurePresetSelected();

  const releaseAll = (time?: number) => {
    const t = Math.max(entry.synth.currentTime, time ?? entry.synth.currentTime);
    for (const midi of heldNotes) {
      entry.synth.noteOff(channel, midi, { time: t });
    }
    heldNotes.clear();
    entry.synth.controllerChange(channel, MIDIControllers.allNotesOff, 0, { time: t });
  };

  return {
    triggerAttackRelease: (notes, duration, time, velocity = 0.8) => {
      if (disposed) return;
      ensurePresetSelected();
      const t0 = Math.max(entry.synth.currentTime, time ?? entry.synth.currentTime);
      const t1 = t0 + Math.max(0.01, duration);
      const vel = toVelocity(velocity);
      for (const n of notes) {
        const midi = noteToMidi(n);
        entry.synth.noteOn(channel, midi, vel, { time: t0 });
        entry.synth.noteOff(channel, midi, { time: t1 });
      }
    },
    triggerAttack: (notes, time, velocity = 0.8) => {
      if (disposed) return;
      ensurePresetSelected();
      const t0 = Math.max(entry.synth.currentTime, time ?? entry.synth.currentTime);
      const vel = toVelocity(velocity);
      for (const n of notes) {
        const midi = noteToMidi(n);
        heldNotes.add(midi);
        entry.synth.noteOn(channel, midi, vel, { time: t0 });
      }
    },
    triggerRelease: (notes, time) => {
      if (disposed) return;
      const t0 = Math.max(entry.synth.currentTime, time ?? entry.synth.currentTime);
      for (const n of notes) {
        const midi = noteToMidi(n);
        heldNotes.delete(midi);
        entry.synth.noteOff(channel, midi, { time: t0 });
      }
    },
    releaseAll,
    dispose: () => {
      if (disposed) return;
      releaseAll();
      disposed = true;
      entry.freeChannels.push(channel);
    },
  };
}
