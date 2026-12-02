import { useEffect, useRef, useState } from "react";
import { keyLabel } from "../../core/view";
import { parseSongFile, SongFileError, type SongFile } from "../../export/json";
import { parseMidiFile, type ParsedMidiFile } from "../../export/midiImport";
import { selectDirty, useStore } from "../../state/store";
import { stopPlayback } from "../hooks";
import { SAVE_ERROR } from "../SharedLink";
import { usePopover } from "../usePopover";
import { MidiImportModal } from "./MidiImportModal";

const dateFmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Pede confirmação antes de descartar alterações não salvas. */
type Pending = { kind: "new" } | { kind: "open"; id: string; name: string } | { kind: "import"; file: SongFile } | null;

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export function FileMenu() {
  const songName = useStore((s) => s.songName);
  const songId = useStore((s) => s.songId);
  const dirty = useStore(selectDirty);
  const savedSongs = useStore((s) => s.savedSongs);
  const { saveSong, saveCopy, renameSong, newSong, openSong, deleteSong, loadExternal } = useStore.getState();
  const { open: menuOpen, setOpen: setMenuOpen, ref: menuRef } = usePopover();
  const { open: confirmOpen, setOpen: setConfirmOpen, ref: confirmRef } = usePopover();
  const [pending, setPending] = useState<Pending>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [flash, setFlash] = useState<"ok" | "error" | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [midiModal, setMidiModal] = useState<ParsedMidiFile | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const midiInput = useRef<HTMLInputElement>(null);

  /** Executa um salvamento e mostra o resultado; devolve se gravou. */
  const attempt = (fn: () => boolean): boolean => {
    const ok = fn();
    setFlash(ok ? "ok" : "error");
    setSaveFailed(!ok);
    return ok;
  };
  const save = () => attempt(() => useStore.getState().saveSong());

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1400);
    return () => clearTimeout(t);
  }, [flash]);

  // Ctrl/Cmd+S salva.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        const ok = useStore.getState().saveSong();
        setFlash(ok ? "ok" : "error");
        setSaveFailed(!ok);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new SongFileError("Arquivo grande demais.");
      request({ kind: "import", file: parseSongFile(await file.text()) });
    } catch (e) {
      setImportError(e instanceof SongFileError ? e.message : "Não foi possível ler o arquivo.");
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  const onImportMidi = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error("Arquivo grande demais.");
      const buffer = await file.arrayBuffer();
      const parsed = parseMidiFile(buffer, file.name);
      setMidiModal(parsed);
      setMenuOpen(false);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : "Não foi possível ler o arquivo MIDI.");
    }
    if (midiInput.current) midiInput.current.value = "";
  };

  const run = (p: NonNullable<Pending>) => {
    stopPlayback();
    if (p.kind === "new") newSong();
    else if (p.kind === "import") loadExternal(p.file);
    else openSong(p.id);
    setPending(null);
    setConfirmOpen(false);
    setMenuOpen(false);
    setImportError(null);
  };

  const request = (p: NonNullable<Pending>) => {
    if (!dirty) return run(p);
    setPending(p);
    setMenuOpen(false);
    setConfirmOpen(true);
  };

  return (
    <div className="file-menu">
      <div className="song-name">
        <input
          value={songName}
          onChange={(e) => !renameSong(e.target.value) && setSaveFailed(true)}
          onBlur={(e) => !e.target.value.trim() && !renameSong("Sem título") && setSaveFailed(true)}
          aria-label="Nome da música"
          size={Math.max(8, Math.min(26, songName.length + 1))}
        />
        <span className={`dirty ${dirty ? "on" : ""}`} title={dirty ? "Alterações não salvas" : songId ? "Salvo" : "Ainda não salvo"}>
          {flash === "ok" ? "✓" : flash === "error" ? "⚠" : dirty ? "●" : ""}
        </span>
      </div>

      <div className="picker" ref={confirmRef}>
        <button className="btn" onClick={() => request({ kind: "new" })} title="Nova música">
          ＋ Novo
        </button>
        {confirmOpen && pending && (
          <div className="popover confirm-pop" role="alertdialog" aria-label="Alterações não salvas">
            <p>
              <b>“{songName}”</b> tem alterações não salvas.
            </p>
            <div className="modal-actions">
              <button
                className="btn primary"
                onClick={() => {
                  if (attempt(saveSong)) run(pending);
                }}
              >
                Salvar e continuar
              </button>
              <button className="btn danger" onClick={() => run(pending)}>
                Descartar
              </button>
              <button className="btn" onClick={() => (setPending(null), setConfirmOpen(false))}>
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="picker">
        <button className={`btn ${dirty ? "primary" : ""}`} onClick={save} title="Salvar (Ctrl+S)">
          {flash === "ok" ? "✓ Salvo" : flash === "error" ? "⚠ Não salvou" : "💾 Salvar"}
        </button>
        {saveFailed && (
          <div className="popover confirm-pop" role="alert">
            <p>{SAVE_ERROR}</p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setSaveFailed(false)} aria-label="Dispensar">
                ✕
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="picker" ref={menuRef}>
        <button className="btn" onClick={() => (setMenuOpen(!menuOpen), setImportError(null))} aria-haspopup="true" aria-expanded={menuOpen}>
          Abrir ▾
        </button>
        {menuOpen && (
          <div className="popover songs-pop">
            <div className="group-title">Músicas salvas</div>
            <div className="songs-list" role="list">
              {!savedSongs.length && <div className="muted pad">Nenhuma música salva ainda. Use 💾 Salvar.</div>}
              {savedSongs.map((m) => (
                <div key={m.id} className={`song-row ${m.id === songId ? "active" : ""}`} role="listitem">
                  <button className="song-open" aria-current={m.id === songId ? "true" : undefined} onClick={() => m.id !== songId && request({ kind: "open", id: m.id, name: m.name })}>
                    <span className="song-title">{m.name}</span>
                    <span className="muted small">
                      {keyLabel(m.tonic, m.scaleId, "auto")} · {dateFmt.format(m.updatedAt)}
                    </span>
                  </button>
                  {confirmDelete === m.id ? (
                    <span className="confirm small">
                      <button className="btn danger" onClick={() => (deleteSong(m.id), setConfirmDelete(null))}>
                        Excluir
                      </button>
                      <button className="btn" onClick={() => setConfirmDelete(null)}>
                        ✕
                      </button>
                    </span>
                  ) : (
                    <button className="icon-btn danger" onClick={() => setConfirmDelete(m.id)} aria-label={`Excluir ${m.name}`} title="Excluir">
                      🗑
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="songs-foot">
              <button className="btn" onClick={() => (attempt(() => saveCopy(`${songName} (cópia)`)), setMenuOpen(false))}>
                Salvar como cópia
              </button>
              <button className="btn" onClick={() => fileInput.current?.click()}>
                Importar arquivo…
              </button>
              <button className="btn" onClick={() => midiInput.current?.click()}>
                Importar MIDI (.mid)
              </button>
              {importError && (
                <div className="warn-bar small" role="alert">
                  {importError}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Importar arquivo" onChange={(e) => void onImport(e.target.files?.[0])} />
      <input ref={midiInput} type="file" accept=".mid,.midi,audio/midi" hidden aria-label="Importar MIDI" onChange={(e) => void onImportMidi(e.target.files?.[0])} />
      {midiModal && <MidiImportModal parsed={midiModal} onClose={() => setMidiModal(null)} />}
    </div>
  );
}
