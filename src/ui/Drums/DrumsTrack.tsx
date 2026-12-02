import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { buildOfflineDrums } from "../../ai/skillFallback";
import { improveDrums } from "../../ai/trackImprove";
import { previewNotes } from "../../audio/engine";
import { getInstrumentDef } from "../../audio/instruments";
import {
  DEFAULT_DRUMS_INSTRUMENT,
  DEFAULT_DRUMS_MIDI_CHANNEL,
  DRUM_EPS,
  DRUM_MAX_DURATION,
  DRUM_MAX_PITCH,
  DRUM_MIN_DURATION,
  DRUM_MIN_PITCH,
  DRUM_PIECES,
  DRUM_PIECES_BY_PITCH,
  drumPieceName,
  type DrumNote,
  type DrumPiece,
} from "../../core/drums";
import { resizeSelectedNotes, selectNotesInRect } from "../../core/multiResize";
import { blockChordBeats, blockMeter, endingCut } from "../../core/song";
import { gridBeats, snapDuration, type Grid } from "../../core/timeline";
import { useStore } from "../../state/store";
import { InstrumentPicker } from "../InstrumentPicker/InstrumentPicker";
import { useBlock } from "../hooks";
import { TrackMixControls } from "../Melody/TrackMixControls";
import {
  DEFAULT_PX_PER_BEAT,
  DRUM_ROW_H,
  GRID_LABEL,
  LANE_GUTTER_PX,
  laneTotalBeats,
  snapStartBeat,
} from "../Melody/timelineLayout";
import { buildDrumPreset, DRUM_PRESETS, type DrumPresetId } from "./drumPresets";

const EMPTY: DrumNote[] = [];
const DRUM_GRIDS: readonly Grid[] = [0.25, 0.5, 1];

export interface DrumsTrackProps {
  pxPerBeat?: number;
  totalBeats?: number;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  onScrollSync?: (scrollLeft: number) => void;
  needleRef?: React.RefObject<HTMLDivElement | null>;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}

function renderOrderButtons(
  onMoveUp?: () => void,
  onMoveDown?: () => void,
  canMoveUp = false,
  canMoveDown = false,
) {
  if (!onMoveUp && !onMoveDown) return null;
  return (
    <span className="track-order-btns" role="group" aria-label="Reordenar pista Bateria">
      <button
        type="button"
        className="icon-btn tiny track-order-btn"
        aria-label="Mover Bateria para cima"
        title="Mover Bateria para cima"
        disabled={!canMoveUp || !onMoveUp}
        onClick={onMoveUp}
      >
        ▲
      </button>
      <button
        type="button"
        className="icon-btn tiny track-order-btn"
        aria-label="Mover Bateria para baixo"
        title="Mover Bateria para baixo"
        disabled={!canMoveDown || !onMoveDown}
        onClick={onMoveDown}
      >
        ▼
      </button>
    </span>
  );
}

type DrumResizeDrag = {
  id: string;
  pointerId: number;
  el: HTMLElement;
  startX: number;
  origDuration: number;
  duration: number;
  moved: boolean;
  multi?: {
    baseNotes: DrumNote[];
    selectedSnapshot: Set<string>;
    primaryId: string;
    lastDeltaBeats: number;
    shiftKey: boolean;
  };
};

type MarqueeBox = { left: number; top: number; width: number; height: number };

type MarqueeState = {
  pointerId: number;
  el: HTMLElement;
  startX: number;
  startY: number;
  rectLeft: number;
  rectTop: number;
  rectWidth: number;
  rectHeight: number;
  active: boolean;
  additive: boolean;
  box: MarqueeBox | null;
};

/** Pista de Bateria / Percussão GM (Drum Roll 35..81) alinhada à linha do tempo do bloco. */
export function DrumsTrack({
  pxPerBeat = DEFAULT_PX_PER_BEAT,
  totalBeats,
  scrollRef,
  onScrollSync,
  needleRef,
  onZoomIn,
  onZoomOut,
  collapsed,
  onToggleCollapse,
  onMoveUp,
  onMoveDown,
  canMoveUp = false,
  canMoveDown = false,
}: DrumsTrackProps) {
  const block = useBlock();
  const song = useStore((s) => s.song);
  const editEnding = useStore((s) => s.editEnding);
  const drumsGrid = useStore((s) => s.drumsGrid);
  const expandedInStore = useStore((s) => s.dockPanels.drums);
  const isCollapsed = collapsed ?? !expandedInStore;
  const selectedDrumNoteId = useStore((s) => s.selectedDrumNoteId);
  const soundOnClick = useStore((s) => s.soundOnClick);
  const midiDrumsChannel = useStore((s) => s.midi.drumsChannel ?? DEFAULT_DRUMS_MIDI_CHANNEL);
  const actions = useStore.getState();

  const [presetId, setPresetId] = useState<DrumPresetId>("pop");
  const [improveToast, setImproveToast] = useState<string | null>(null);
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() =>
    selectedDrumNoteId ? new Set([selectedDrumNoteId]) : new Set(),
  );
  const [marqueeBox, setMarqueeBox] = useState<MarqueeBox | null>(null);
  const [liveSingleResize, setLiveSingleResize] = useState<{ id: string; duration: number } | null>(null);
  const [liveMultiDrag, setLiveMultiDrag] = useState<Record<string, { start: number; duration: number }> | null>(null);

  const localScrollRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DrumResizeDrag | null>(null);
  const marqueeRef = useRef<MarqueeState | null>(null);
  const stopEscRef = useRef<(() => void) | null>(null);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const skipFocusSelectRef = useRef(false);
  const variantRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchorIdRef = useRef<string | null>(selectedDrumNoteId);
  const lastSyncedStoreIdRef = useRef<string | null>(selectedDrumNoteId);

  useImperativeHandle(scrollRef, () => localScrollRef.current as HTMLDivElement);

  const notes = useMemo(
    () => (editEnding ? (block?.drumsEnding ?? EMPTY) : (block?.drums ?? EMPTY)),
    [editEnding, block?.drumsEnding, block?.drums],
  );

  const selectedIds = useMemo(() => {
    if (rawSelectedIds.size === 0) return rawSelectedIds;
    const noteIdSet = new Set(notes.map((n) => n.id));
    const filtered = new Set<string>();
    for (const id of rawSelectedIds) {
      if (noteIdSet.has(id)) filtered.add(id);
    }
    return filtered;
  }, [rawSelectedIds, notes]);

  useEffect(() => {
    if (selectedDrumNoteId !== lastSyncedStoreIdRef.current) {
      lastSyncedStoreIdRef.current = selectedDrumNoteId;
      anchorIdRef.current = selectedDrumNoteId;
      setRawSelectedIds(selectedDrumNoteId ? new Set([selectedDrumNoteId]) : new Set());
    }
  }, [selectedDrumNoteId]);

  useEffect(
    () => () => {
      dragRef.current = null;
      marqueeRef.current = null;
      stopEscRef.current?.();
      stopEscRef.current = null;
      if (suppressClickTimerRef.current) clearTimeout(suppressClickTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    },
    [],
  );

  // Peças principais + quaisquer pitches GM extras (35..81) presentes nas notas do bloco (ex.: MIDI-GPT).
  const rows: DrumPiece[] = useMemo(() => {
    const extras: DrumPiece[] = [];
    const seenExtra = new Set<number>();
    for (const n of notes) {
      const p = Math.round(n.pitch);
      if (p >= DRUM_MIN_PITCH && p <= DRUM_MAX_PITCH && !DRUM_PIECES_BY_PITCH.has(p) && !seenExtra.has(p)) {
        seenExtra.add(p);
        extras.push({
          pitch: p,
          name: drumPieceName(p),
          short: `P${p}`,
          group: "perc",
        });
      }
    }
    extras.sort((a, b) => b.pitch - a.pitch);
    return [...extras, ...DRUM_PIECES];
  }, [notes]);

  const rowIndexByPitch = useMemo(() => new Map(rows.map((r, idx) => [r.pitch, idx])), [rows]);

  if (!block) return null;

  const meter = blockMeter(song, block);
  const bpb = meter[0];
  const drumUnit = gridBeats(drumsGrid, meter);
  const hitDuration = Math.min(drumUnit, 0.25);
  const beats = totalBeats ?? laneTotalBeats(block, meter, editEnding);
  const canvasWidth = beats * pxPerBeat;
  const cut = editEnding ? endingCut(block, meter) : 0;
  const globalDrumsInst = song.drumsInstrument ?? DEFAULT_DRUMS_INSTRUMENT;
  const effectiveInst = block.drumsInstrument ?? globalDrumsInst;
  const toggleCollapse = onToggleCollapse ?? (() => actions.toggleDockPanel("drums"));

  const targetBeats = editEnding
    ? (block.ending ?? []).reduce((s, c) => s + c.duration, 0) || bpb
    : blockChordBeats(block) || beats;
  const targetBars = Math.max(1, Math.ceil(targetBeats / bpb));

  if (isCollapsed) {
    return (
      <section className={`drums-track panel-collapsed ${editEnding ? "ending-lane" : ""}`} aria-label="Bateria">
        <div className="section-head drums-head">
          {renderOrderButtons(onMoveUp, onMoveDown, canMoveUp, canMoveDown)}
          <button
            type="button"
            className="icon-btn tiny panel-collapse-btn"
            aria-expanded={false}
            aria-label="Expandir Bateria"
            title="Expandir painel de Bateria"
            onClick={toggleCollapse}
          >
            ▸
          </button>
          <h2>Bateria</h2>
          <span className="mini-tag small" style={{ borderColor: block.color, color: block.color }}>
            {editEnding ? `${block.name} · Casa 2` : block.name}
          </span>
          <span className="muted small">
            {notes.length} {notes.length === 1 ? "hit" : "hits"} · {getInstrumentDef(effectiveInst).name}
          </span>
          <div className="spacer" />
          <TrackMixControls track="drums" label="Bateria" />
        </div>
      </section>
    );
  }

  const barMarks: { left: number; bar: number }[] = [];
  for (let b = 0; b < beats; b += bpb) {
    barMarks.push({ left: b * pxPerBeat, bar: Math.floor((cut + b) / bpb) + 1 });
  }

  const gridOptions: Grid[] = DRUM_GRIDS.includes(drumsGrid) ? [...DRUM_GRIDS] : [drumsGrid, ...DRUM_GRIDS];

  const setSelection = (next: Set<string>, primary: string | null, anchor = primary) => {
    anchorIdRef.current = anchor;
    lastSyncedStoreIdRef.current = primary;
    setRawSelectedIds(next);
    actions.selectDrumNote(primary);
  };

  const clearSelection = () => {
    setSelection(new Set(), null, null);
  };

  const finishResizeDrag = (commit: boolean, upShiftKey?: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    stopEscRef.current?.();
    stopEscRef.current = null;
    if (d.el.hasPointerCapture?.(d.pointerId)) {
      d.el.releasePointerCapture(d.pointerId);
    }
    setLiveSingleResize(null);
    setLiveMultiDrag(null);
    if (!commit || !d.moved) return;

    suppressClickRef.current = true;
    if (suppressClickTimerRef.current) clearTimeout(suppressClickTimerRef.current);
    suppressClickTimerRef.current = setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);

    if (d.multi) {
      const shift = upShiftKey ?? d.multi.shiftKey;
      const resized = resizeSelectedNotes(d.multi.baseNotes, d.multi.selectedSnapshot, d.multi.lastDeltaBeats, {
        mode: shift ? "element" : "group",
        grid: drumUnit,
        minDuration: DRUM_MIN_DURATION,
        maxDuration: DRUM_MAX_DURATION,
      });
      lastSyncedStoreIdRef.current = d.multi.primaryId;
      actions.setDrumsNotes(resized);
      actions.selectDrumNote(d.multi.primaryId);
    } else if (Math.abs(d.duration - d.origDuration) > 1e-6) {
      const targetNote = notes.find((x) => x.id === d.id);
      if (targetNote) {
        actions.upsertDrumNote({ ...targetNote, duration: d.duration });
      }
    }
  };

  const finishMarquee = (commit: boolean) => {
    const m = marqueeRef.current;
    if (!m) return;
    marqueeRef.current = null;
    stopEscRef.current?.();
    stopEscRef.current = null;
    if (m.el.hasPointerCapture?.(m.pointerId)) {
      m.el.releasePointerCapture(m.pointerId);
    }
    setMarqueeBox(null);
    if (!commit || !m.active || !m.box) return;

    suppressClickRef.current = true;
    if (suppressClickTimerRef.current) clearTimeout(suppressClickTimerRef.current);
    suppressClickTimerRef.current = setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);

    const startMin = m.box.left / pxPerBeat;
    const startMax = (m.box.left + m.box.width) / pxPerBeat;
    const topRowIdx = Math.max(0, Math.min(rows.length - 1, Math.floor(m.box.top / DRUM_ROW_H)));
    const botRowIdx = Math.max(0, Math.min(rows.length - 1, Math.floor((m.box.top + m.box.height) / DRUM_ROW_H)));
    const hitPitches = new Set(rows.slice(topRowIdx, botRowIdx + 1).map((r) => r.pitch));
    const hitIds = selectNotesInRect(
      notes.filter((n) => hitPitches.has(Math.round(n.pitch))),
      {
        startMin,
        startMax,
        pitchMin: DRUM_MIN_PITCH,
        pitchMax: DRUM_MAX_PITCH,
      },
    );
    const next = m.additive ? new Set([...selectedIds, ...hitIds]) : new Set(hitIds);
    const primary = next.size > 0 ? (hitIds[0] ?? Array.from(next)[0] ?? null) : null;
    setSelection(next, primary, primary);
  };

  const attachEsc = () => {
    stopEscRef.current?.();
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finishResizeDrag(false);
      finishMarquee(false);
    };
    window.addEventListener("keydown", onEsc, true);
    stopEscRef.current = () => window.removeEventListener("keydown", onEsc, true);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".drum-hit")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    marqueeRef.current = {
      pointerId: e.pointerId,
      el: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      rectLeft: rect.left,
      rectTop: rect.top,
      rectWidth: rect.width,
      rectHeight: rect.height,
      active: false,
      additive: e.ctrlKey || e.metaKey || e.shiftKey,
      box: null,
    };
    attachEsc();
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = marqueeRef.current;
    if (!m) return;
    const dx = e.clientX - m.startX;
    const dy = e.clientY - m.startY;
    if (!m.active && Math.hypot(dx, dy) <= 6) return;
    m.active = true;
    const x1 = Math.max(0, Math.min(m.rectWidth, m.startX - m.rectLeft));
    const x2 = Math.max(0, Math.min(m.rectWidth, e.clientX - m.rectLeft));
    const y1 = Math.max(0, Math.min(m.rectHeight, m.startY - m.rectTop));
    const y2 = Math.max(0, Math.min(m.rectHeight, e.clientY - m.rectTop));
    const box: MarqueeBox = {
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    };
    m.box = box;
    setMarqueeBox(box);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if ((e.target as HTMLElement).closest(".drum-hit")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !rows.length) return;
    const rawBeat = (e.clientX - rect.left) / pxPerBeat;
    const rawRow = Math.floor((e.clientY - rect.top) / DRUM_ROW_H);
    const rowIdx = Math.max(0, Math.min(rows.length - 1, rawRow));
    const piece = rows[rowIdx];
    if (!piece) return;
    const quantizedBeat = snapStartBeat(rawBeat, drumUnit);
    const existed = notes.some((n) => Math.round(n.pitch) === piece.pitch && Math.abs(n.start - quantizedBeat) < DRUM_EPS);
    actions.toggleDrumNote(piece.pitch, quantizedBeat, hitDuration);
    if (!existed && soundOnClick) {
      void previewNotes([piece.pitch], effectiveInst, { seconds: 0.25, track: "drums" });
    }
  };

  const handleApplyPreset = (nextId: DrumPresetId) => {
    setPresetId(nextId);
    const generated = buildDrumPreset(nextId, targetBars, meter);
    clearSelection();
    actions.setDrumsNotes(generated);
  };

  const handleGenerateDrums = () => {
    const preset = DRUM_PRESETS.find((p) => p.id === presetId) ?? DRUM_PRESETS[0];
    const generated = buildOfflineDrums(targetBars, meter, preset.genre, preset.density, false);
    clearSelection();
    actions.setDrumsNotes(generated);
  };

  const handleImprove = () => {
    const variant = variantRef.current++;
    const res = improveDrums(notes, meter, targetBars, effectiveInst, variant);
    clearSelection();
    actions.setDrumsNotes(res.items);
    setImproveToast(res.summary);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setImproveToast(null), 4000);
  };

  const handleHitClick = (n: DrumNote, pitch: number, e: React.MouseEvent) => {
    e.stopPropagation();
    skipFocusSelectRef.current = false;
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedIds);
      if (next.has(n.id)) {
        next.delete(n.id);
        const primary =
          next.size > 0
            ? anchorIdRef.current && next.has(anchorIdRef.current)
              ? anchorIdRef.current
              : (next.values().next().value ?? null)
            : null;
        setSelection(next, primary, primary);
      } else {
        next.add(n.id);
        setSelection(next, n.id, n.id);
      }
      return;
    }
    if (e.shiftKey) {
      const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
      const anchor = anchorIdRef.current ?? selectedDrumNoteId ?? n.id;
      const idxA = sorted.findIndex((x) => x.id === anchor);
      const idxB = sorted.findIndex((x) => x.id === n.id);
      if (idxA >= 0 && idxB >= 0) {
        const loIdx = Math.min(idxA, idxB);
        const hiIdx = Math.max(idxA, idxB);
        const next = new Set(sorted.slice(loIdx, hiIdx + 1).map((x) => x.id));
        setSelection(next, n.id, anchor);
      } else {
        setSelection(new Set([n.id]), n.id, n.id);
      }
      return;
    }
    actions.toggleDrumNote(pitch, n.start, n.duration);
  };

  const handleSectionKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selectedIds.size > 1) {
        e.preventDefault();
        e.stopPropagation();
        actions.removeDrumNotes([...selectedIds]);
        clearSelection();
      } else if (selectedDrumNoteId) {
        e.preventDefault();
        actions.removeDrumNote(selectedDrumNoteId);
      }
    }
  };

  return (
    <section
      className={`drums-track ${editEnding ? "ending-lane" : ""}`}
      aria-label="Bateria"
      onKeyDown={handleSectionKeyDown}
    >
      <div className="section-head drums-head wrap">
        {renderOrderButtons(onMoveUp, onMoveDown, canMoveUp, canMoveDown)}
        <button
          type="button"
          className="icon-btn tiny panel-collapse-btn"
          aria-expanded={true}
          aria-label="Recolher Bateria"
          title="Recolher painel de Bateria"
          onClick={toggleCollapse}
        >
          ▾
        </button>
        <h2>Bateria</h2>
        <span className="mini-tag small" style={{ borderColor: block.color, color: block.color }}>
          {editEnding ? `${block.name} · Casa 2` : block.name}
        </span>
        <span className="muted small" data-testid="drums-count">
          {notes.length} {notes.length === 1 ? "hit" : "hits"}
        </span>

        <InstrumentPicker
          filter="drums"
          value={block.drumsInstrument}
          inheritGlobalId={globalDrumsInst}
          inheritLabel={`${getInstrumentDef(globalDrumsInst).name} (herdado)`}
          previewTrack="drums"
          onChange={(id) => actions.setDrumsInstrument(id)}
        />

        <select
          value={block.drumsMidiChannel ?? ""}
          onChange={(e) =>
            actions.setBlockProps(block.id, {
              drumsMidiChannel: e.target.value ? Number(e.target.value) : undefined,
            })
          }
          aria-label="Canal MIDI da bateria"
          title="Canal MIDI da bateria deste bloco (padrão GM: 10)"
        >
          <option value="">MIDI ch {midiDrumsChannel} (padrão)</option>
          {Array.from({ length: 16 }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              MIDI ch {i + 1}
            </option>
          ))}
        </select>

        <label className="field small" title="Unidade de quantização da grade de bateria">
          Grade
          <select
            value={String(drumsGrid)}
            onChange={(e) => actions.setDrumsGrid((e.target.value === "bar" ? "bar" : Number(e.target.value)) as Grid)}
            aria-label="Grade da bateria"
          >
            {gridOptions.map((g) => (
              <option key={g} value={String(g)}>
                {GRID_LABEL[String(g)] ?? `${g} tempos`}
              </option>
            ))}
          </select>
        </label>

        <TrackMixControls track="drums" label="Bateria" />

        <select
          value={presetId}
          onChange={(e) => handleApplyPreset(e.target.value as DrumPresetId)}
          aria-label="Preset rápido de bateria"
          title="Aplicar preset rápido de groove GM"
        >
          {DRUM_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              Groove: {p.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="btn small"
          onClick={handleGenerateDrums}
          title="Gerar bateria automaticamente para este bloco"
        >
          ✨ Gerar Bateria
        </button>

        <button
          type="button"
          className="btn tiny improve-btn"
          onClick={handleImprove}
          aria-label="Improve Bateria"
          title="Melhora a bateria pela skill music-composition refinando para o instrumento ativo (sem alterar velocity para vibratos)"
        >
          ✨ Improve
        </button>
        {improveToast && (
          <span className="improve-toast" role="status">
            {improveToast}
          </span>
        )}
        {selectedIds.size > 1 && (
          <span className="multi-sel-hint" role="status">
            <span>{selectedIds.size} selecionadas · Alça: bloco | Shift+Alça: por nota</span>
            <button
              type="button"
              className="icon-btn tiny"
              onClick={clearSelection}
              aria-label="Limpar seleção"
              title="Limpar seleção"
            >
              ✕
            </button>
          </span>
        )}

        {(onZoomOut || onZoomIn) && (
          <div className="zoom-controls" role="group" aria-label="Zoom horizontal">
            <button
              type="button"
              className="icon-btn tiny"
              onClick={onZoomOut}
              disabled={!onZoomOut}
              aria-label="Diminuir zoom da linha do tempo"
              title="Diminuir zoom horizontal"
            >
              −
            </button>
            <span className="mono muted small" title="Escala horizontal em pixels por tempo">
              {Math.round(pxPerBeat)}px
            </span>
            <button
              type="button"
              className="icon-btn tiny"
              onClick={onZoomIn}
              disabled={!onZoomIn}
              aria-label="Aumentar zoom da linha do tempo"
              title="Aumentar zoom horizontal"
            >
              +
            </button>
          </div>
        )}

        <div className="spacer" />

        <button
          type="button"
          className="icon-btn"
          onClick={actions.clearDrums}
          disabled={!notes.length}
          title="Limpar bateria"
          aria-label="Limpar bateria"
        >
          🗑
        </button>
      </div>

      <div
        className="drums-scroll"
        ref={localScrollRef}
        onScroll={(e) => onScrollSync?.(e.currentTarget.scrollLeft)}
      >
        <div className="drums-grid-inner" style={{ width: `${LANE_GUTTER_PX + canvasWidth}px` }}>
          <div className="drums-ruler-row">
            <div className="drums-corner mono small muted" style={{ width: `${LANE_GUTTER_PX}px` }} aria-hidden="true">
              🥁
            </div>
            <div
              className="drums-ruler"
              aria-hidden="true"
              style={
                {
                  width: `${canvasWidth}px`,
                  "--px-beat": `${pxPerBeat}px`,
                  "--px-bar": `${bpb * pxPerBeat}px`,
                } as React.CSSProperties
              }
            >
              {barMarks.map((m) => (
                <span key={m.bar} className="drums-bar-mark mono" style={{ left: `${m.left}px` }}>
                  {m.bar}
                </span>
              ))}
            </div>
          </div>

          <div className="drums-body-row">
            <div className="drums-axis" style={{ width: `${LANE_GUTTER_PX}px` }}>
              {rows.map((piece) => (
                <button
                  key={piece.pitch}
                  type="button"
                  data-drum-pitch={piece.pitch}
                  className={`drums-axis-row mono group-${piece.group}`}
                  style={{ height: `${DRUM_ROW_H}px` }}
                  title={`${piece.name} (GM ${piece.pitch}) — clique para ouvir`}
                  aria-label={`Ouvir ${piece.name}`}
                  onClick={() => void previewNotes([piece.pitch], effectiveInst, { seconds: 0.25, track: "drums" })}
                >
                  <span>{piece.short}</span>
                  <span className="drums-axis-gm muted">{piece.pitch}</span>
                </button>
              ))}
            </div>

            <div
              data-testid="drums-canvas"
              className="drums-canvas"
              style={
                {
                  width: `${canvasWidth}px`,
                  height: `${rows.length * DRUM_ROW_H}px`,
                  "--px-beat": `${pxPerBeat}px`,
                  "--px-bar": `${bpb * pxPerBeat}px`,
                  "--row-h": `${DRUM_ROW_H}px`,
                } as React.CSSProperties
              }
              onClick={handleCanvasClick}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={() => finishMarquee(true)}
              onPointerCancel={() => finishMarquee(false)}
              onLostPointerCapture={() => finishMarquee(false)}
            >
              {rows.map((piece) => (
                <div
                  key={piece.pitch}
                  aria-hidden="true"
                  className={`drums-row group-${piece.group}`}
                  style={{ height: `${DRUM_ROW_H}px` }}
                />
              ))}

              {notes.map((n) => {
                const pitch = Math.round(n.pitch);
                const rowIdx = rowIndexByPitch.get(pitch);
                if (rowIdx === undefined) return null;
                const piece = rows[rowIdx];
                const selected = selectedIds.has(n.id);
                const label = piece?.name ?? drumPieceName(pitch);
                const multiPos = liveMultiDrag?.[n.id];
                const singleDur = liveSingleResize?.id === n.id ? liveSingleResize.duration : null;
                const start = multiPos ? multiPos.start : n.start;
                const duration = singleDur ?? (multiPos ? multiPos.duration : n.duration);
                return (
                  <div
                    key={n.id}
                    role="button"
                    tabIndex={0}
                    data-drum-id={n.id}
                    aria-pressed={selected}
                    aria-selected={selected}
                    aria-label={`${label}, tempo ${start + 1}`}
                    className={`drum-hit group-${piece?.group ?? "perc"} ${selected ? "selected" : ""}`}
                    style={{
                      left: `${start * pxPerBeat}px`,
                      width: `${Math.max(8, duration * pxPerBeat - 1)}px`,
                      top: `${rowIdx * DRUM_ROW_H + 2}px`,
                      height: `${DRUM_ROW_H - 4}px`,
                    }}
                    title={`${label} (GM ${pitch}) · tempo ${start + 1} (clique para alternar, Ctrl/Shift para selecionar, Delete remove)`}
                    onPointerDown={(e) => {
                      skipFocusSelectRef.current = e.ctrlKey || e.metaKey || e.shiftKey;
                    }}
                    onClick={(e) => handleHitClick(n, pitch, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      actions.removeDrumNote(n.id);
                    }}
                    onFocus={() => {
                      if (skipFocusSelectRef.current) return;
                      if (selectedIds.size > 1 && selectedIds.has(n.id)) return;
                      lastSyncedStoreIdRef.current = n.id;
                      actions.selectDrumNote(n.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.ctrlKey || e.metaKey || e.altKey) return;
                      if (e.key === "Delete" || e.key === "Backspace") {
                        e.preventDefault();
                        e.stopPropagation();
                        if (selectedIds.size > 1) {
                          actions.removeDrumNotes([...selectedIds]);
                          clearSelection();
                        } else {
                          actions.removeDrumNote(n.id);
                        }
                      } else if (e.key === " " || e.key === "Enter") {
                        e.preventDefault();
                        void previewNotes([pitch], effectiveInst, { seconds: 0.25, track: "drums" });
                      }
                    }}
                  >
                    <span
                      className="drum-hit-resize"
                      aria-hidden="true"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        if (e.pointerType === "mouse" && e.button !== 0) return;
                        e.stopPropagation();
                        e.preventDefault();
                        e.currentTarget.setPointerCapture?.(e.pointerId);
                        const isMulti = selectedIds.size > 1 && selectedIds.has(n.id);
                        const primaryId =
                          selectedDrumNoteId && selectedIds.has(selectedDrumNoteId) ? selectedDrumNoteId : n.id;
                        dragRef.current = {
                          id: n.id,
                          pointerId: e.pointerId,
                          el: e.currentTarget,
                          startX: e.clientX,
                          origDuration: n.duration,
                          duration: n.duration,
                          moved: false,
                          multi: isMulti
                            ? {
                                baseNotes: notes.map((x) => ({ ...x })),
                                selectedSnapshot: new Set(selectedIds),
                                primaryId,
                                lastDeltaBeats: 0,
                                shiftKey: e.shiftKey,
                              }
                            : undefined,
                        };
                        attachEsc();
                      }}
                      onPointerMove={(e) => {
                        const d = dragRef.current;
                        if (!d || d.id !== n.id) return;
                        const dx = e.clientX - d.startX;
                        if (!d.moved && Math.abs(dx) <= 2) return;
                        d.moved = true;
                        if (d.multi) {
                          const deltaBeats = dx / pxPerBeat;
                          d.multi.lastDeltaBeats = deltaBeats;
                          d.multi.shiftKey = e.shiftKey;
                          const preview = resizeSelectedNotes(
                            d.multi.baseNotes,
                            d.multi.selectedSnapshot,
                            deltaBeats,
                            {
                              mode: e.shiftKey ? "element" : "group",
                              grid: drumUnit,
                              minDuration: DRUM_MIN_DURATION,
                              maxDuration: DRUM_MAX_DURATION,
                            },
                          );
                          const map: Record<string, { start: number; duration: number }> = {};
                          for (const item of preview) {
                            if (d.multi.selectedSnapshot.has(item.id)) {
                              map[item.id] = { start: item.start, duration: item.duration };
                            }
                          }
                          setLiveMultiDrag(map);
                          return;
                        }
                        const nextDur = Math.max(
                          DRUM_MIN_DURATION,
                          Math.min(DRUM_MAX_DURATION, snapDuration(d.origDuration + dx / pxPerBeat, drumUnit)),
                        );
                        if (nextDur !== d.duration) {
                          d.duration = nextDur;
                          setLiveSingleResize({ id: n.id, duration: nextDur });
                        }
                      }}
                      onPointerUp={(e) => finishResizeDrag(true, e.shiftKey)}
                      onPointerCancel={() => finishResizeDrag(false)}
                      onLostPointerCapture={() => finishResizeDrag(false)}
                    />
                  </div>
                );
              })}

              {marqueeBox && (
                <div
                  className="selection-marquee"
                  style={{
                    left: `${marqueeBox.left}px`,
                    top: `${marqueeBox.top}px`,
                    width: `${marqueeBox.width}px`,
                    height: `${marqueeBox.height}px`,
                  }}
                  aria-hidden="true"
                />
              )}

              <div ref={needleRef} className="playhead-needle" aria-hidden="true" style={{ display: "none" }} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
