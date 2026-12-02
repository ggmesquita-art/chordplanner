import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { scaleContext } from "../../core/diatonic";
import { meterLabel } from "../../core/timeline";
import { buildPatchFromMidi, type MidiImportRole, type ParsedMidiFile } from "../../export/midiImport";
import { useStore } from "../../state/store";
import { stopPlayback } from "../hooks";

const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;

function midiLabel(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${oct}`;
}

const ROLE_OPTIONS: { value: MidiImportRole; label: string }[] = [
  { value: "chords", label: "Acordes" },
  { value: "melody", label: "Melodia" },
  { value: "bass", label: "Baixo" },
  { value: "drums", label: "Bateria" },
  { value: "ignore", label: "Ignorar" },
];

type ImportTarget = "current" | "new";

export function MidiImportModal({ parsed, onClose }: { parsed: ParsedMidiFile; onClose: () => void }) {
  const [roleByTrack, setRoleByTrack] = useState<Record<number, MidiImportRole>>(() =>
    Object.fromEntries(parsed.tracks.map((t) => [t.index, t.suggestedRole])),
  );
  const [target, setTarget] = useState<ImportTarget>("current");
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const hasActiveTrack = parsed.tracks.some((t) => (roleByTrack[t.index] ?? t.suggestedRole) !== "ignore");

  const onConfirm = () => {
    stopPlayback();
    const state = useStore.getState();
    const ctx = scaleContext(
      target === "new" ? 0 : (state.tonic ?? 0),
      target === "new" ? "major" : state.scaleId,
    );
    const patch = buildPatchFromMidi(parsed, roleByTrack, { ctx });

    if (target === "new") {
      state.newSong();
      useStore.getState().setBpm(patch.bpm);
      useStore.getState().setMeter(patch.meter);
    }

    const store = useStore.getState();
    store.applyAIGeneration({
      chords: patch.chords,
      melody: patch.melody,
      bassline: patch.bassline,
      drums: patch.drums,
    });

    if (patch.melody && patch.melody.length > 0) store.setMelodyVisible(true);
    if (patch.drums && patch.drums.length > 0) store.setDrumsVisible(true);
    if (patch.bassline && patch.bassline.length > 0) store.setBasslineVisible(true);

    onClose();
  };

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-label="Importar arquivo MIDI"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 560, width: "92vw" }}
      >
        <h3>Importar MIDI</h3>
        <p className="small muted" style={{ margin: "4px 0 12px" }}>
          <b>{parsed.filename}</b> · {parsed.bpm} BPM · {meterLabel(parsed.meter)} · {parsed.totalBars}{" "}
          {parsed.totalBars === 1 ? "compasso" : "compassos"} · {parsed.tracks.length}{" "}
          {parsed.tracks.length === 1 ? "pista" : "pistas"}
        </p>

        {parsed.tracks.length === 0 ? (
          <p className="muted small">Nenhuma pista com notas encontrada neste arquivo MIDI.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: "42vh", overflowY: "auto", marginBottom: 12 }}>
            {parsed.tracks.map((track) => {
              const role = roleByTrack[track.index] ?? track.suggestedRole;
              return (
                <div
                  key={track.index}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "6px 8px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.04)",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="small" style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {track.name}
                    </div>
                    <div className="small muted">
                      Canal {track.channel + 1} · {track.noteCount} {track.noteCount === 1 ? "nota" : "notas"} ·{" "}
                      {midiLabel(track.minPitch)}–{midiLabel(track.maxPitch)}
                    </div>
                  </div>
                  <select
                    aria-label={`Papel da pista ${track.name}`}
                    value={role}
                    onChange={(e) =>
                      setRoleByTrack((prev) => ({
                        ...prev,
                        [track.index]: e.target.value as MidiImportRole,
                      }))
                    }
                  >
                    {ROLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        )}

        <fieldset style={{ border: "none", padding: 0, margin: "0 0 14px", display: "flex", flexDirection: "column", gap: 6 }}>
          <legend className="small muted" style={{ marginBottom: 4 }}>
            Destino da importação
          </legend>
          <label className="small" style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input
              type="radio"
              name="midi-import-target"
              checked={target === "current"}
              onChange={() => setTarget("current")}
            />
            Bloco atual (com Desfazer)
          </label>
          <label className="small" style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input
              type="radio"
              name="midi-import-target"
              checked={target === "new"}
              onChange={() => setTarget("new")}
            />
            Nova música (aplica BPM e compasso)
          </label>
        </fieldset>

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={!hasActiveTrack} onClick={onConfirm}>
            Importar
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
