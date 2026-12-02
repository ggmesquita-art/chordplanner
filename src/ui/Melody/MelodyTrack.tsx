import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { improveMelody } from "../../ai/trackImprove";
import { previewNotes } from "../../audio/engine";
import { getInstrumentDef } from "../../audio/instruments";
import { scaleContext } from "../../core/diatonic";
import {
  autoHarmonize,
  chordAtBeat,
  melodyNoteRelation,
  type MelodyRelation,
} from "../../core/harmonize";
import {
  DEFAULT_MELODY_INSTRUMENT,
  MELODY_DEFAULT_HIGH,
  MELODY_MAX_DURATION,
  MELODY_MAX_MIDI,
  MELODY_MIN_DURATION,
  MELODY_MIN_MIDI,
  isPitchInScale,
  scalePitchesInRange,
  type MelodyNote,
} from "../../core/melody";
import { moveSelectedNotes, resizeSelectedNotes, selectNotesInRect } from "../../core/multiResize";
import { mod12 } from "../../core/pitch";
import { blockBeats, blockMeter, endingCut } from "../../core/song";
import { GRIDS, gridBeats, snapDuration, stepDuration, type Grid } from "../../core/timeline";
import { selectEditChords, useStore } from "../../state/store";
import { InstrumentPicker } from "../InstrumentPicker/InstrumentPicker";
import { stopPlayback, togglePlay, useBlock, useCtx, useSpeller } from "../hooks";
import {
  DEFAULT_PX_PER_BEAT,
  GRID_LABEL,
  LANE_GUTTER_PX,
  MELODY_COMPACT_ROW_H,
  MELODY_ROW_H,
  compactMelodyRows,
  laneTotalBeats,
  midiNoteLabel,
  snapStartBeat,
} from "./timelineLayout";
import { TrackMixControls } from "./TrackMixControls";

const EMPTY: MelodyNote[] = [];
const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const REL_LABEL: Record<MelodyRelation, string> = {
  "chord-tone": "nota do acorde",
  tension: "tensão compatível",
  passing: "nota de passagem",
  nc: "sobre N.C.",
};

type Props = {
  pxPerBeat?: number;
  totalBeats?: number;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  onScrollSync?: (scrollLeft: number) => void;
  needleRef?: React.RefObject<HTMLDivElement | null>;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  focusMelody?: boolean;
  onToggleFocusMelody?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
};

function renderOrderButtons(
  onMoveUp?: () => void,
  onMoveDown?: () => void,
  canMoveUp = false,
  canMoveDown = false,
) {
  if (!onMoveUp && !onMoveDown) return null;
  return (
    <span className="track-order-btns" role="group" aria-label="Reordenar pista Melodia">
      <button
        type="button"
        className="icon-btn tiny track-order-btn"
        aria-label="Mover Melodia para cima"
        title="Mover Melodia para cima"
        disabled={!canMoveUp || !onMoveUp}
        onClick={onMoveUp}
      >
        ▲
      </button>
      <button
        type="button"
        className="icon-btn tiny track-order-btn"
        aria-label="Mover Melodia para baixo"
        title="Mover Melodia para baixo"
        disabled={!canMoveDown || !onMoveDown}
        onClick={onMoveDown}
      >
        ▼
      </button>
    </span>
  );
}

type MultiResizeState = {
  baseNotes: MelodyNote[];
  selectedSnapshot: Set<string>;
  primaryId: string;
  lastDeltaBeats: number;
  shiftKey: boolean;
};

type DragState = {
  id: string;
  kind: "move" | "resize";
  pointerId: number;
  el: HTMLElement;
  startX: number;
  startY: number;
  origPitch: number;
  origStart: number;
  origDuration: number;
  pitch: number;
  start: number;
  duration: number;
  moved: boolean;
  hasModifier: boolean;
  multi?: MultiResizeState;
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

/** Camada 2: piano roll monofônico da melodia, alinhado tempo a tempo com os acordes abaixo. */
export function MelodyTrack({
  pxPerBeat = DEFAULT_PX_PER_BEAT,
  totalBeats,
  scrollRef,
  onScrollSync,
  needleRef,
  onZoomIn,
  onZoomOut,
  focusMelody = false,
  onToggleFocusMelody,
  collapsed,
  onToggleCollapse,
  onMoveUp,
  onMoveDown,
  canMoveUp = false,
  canMoveDown = false,
}: Props) {
  const block = useBlock();
  const song = useStore((s) => s.song);
  const mode = useStore((s) => s.mode);
  const editEnding = useStore((s) => s.editEnding);
  const melodyGrid = useStore((s) => s.melodyGrid);
  const melodyCompact = useStore((s) => s.melodyCompact);
  const expandedInStore = useStore((s) => s.dockPanels.melody);
  const isCollapsed = collapsed ?? !expandedInStore;
  const grid = useStore((s) => s.grid);
  const playing = useStore((s) => s.playing);
  const selectedMelodyNote = useStore((s) => s.selectedMelodyNote);
  const soundOnClick = useStore((s) => s.soundOnClick);
  const midi = useStore((s) => s.midi);
  const midiEnabled = midi.enabled;
  const midiMelodyChannel = midi.melodyChannel;
  const editChords = useStore(selectEditChords);
  const actions = useStore.getState();
  const ctx = useCtx();
  const spell = useSpeller();
  const [harmonizeConfirm, setHarmonizeConfirm] = useState(false);
  const [improveToast, setImproveToast] = useState<string | null>(null);
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() =>
    selectedMelodyNote ? new Set([selectedMelodyNote]) : new Set(),
  );
  const [marqueeBox, setMarqueeBox] = useState<MarqueeBox | null>(null);

  const localScrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusRef = useRef<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const marqueeRef = useRef<MarqueeState | null>(null);
  const stopEscRef = useRef<(() => void) | null>(null);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const variantRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchorIdRef = useRef<string | null>(selectedMelodyNote);
  const lastSyncedStoreIdRef = useRef<string | null>(selectedMelodyNote);

  const [liveDrag, setLiveDrag] = useState<{
    id: string;
    pitch: number;
    start: number;
    duration: number;
  } | null>(null);
  const [liveMultiDrag, setLiveMultiDrag] = useState<Record<string, { start: number; duration: number }> | null>(null);

  const notes = useMemo(
    () => (editEnding ? (block?.melodyEnding ?? EMPTY) : (block?.melody ?? EMPTY)),
    [editEnding, block?.melodyEnding, block?.melody],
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
    if (selectedMelodyNote !== lastSyncedStoreIdRef.current) {
      lastSyncedStoreIdRef.current = selectedMelodyNote;
      anchorIdRef.current = selectedMelodyNote;
      setRawSelectedIds(selectedMelodyNote ? new Set([selectedMelodyNote]) : new Set());
    }
  }, [selectedMelodyNote]);

  const toggleCollapse = onToggleCollapse ?? (() => actions.toggleDockPanel("melody"));

  const outOfScalePitches = useMemo(
    () => (ctx ? notes.filter((n) => !isPitchInScale(n.pitch, ctx)).map((n) => n.pitch) : []),
    [ctx, notes],
  );

  const allRows = useMemo(
    () => scalePitchesInRange(mode === "strict" ? ctx : null, MELODY_MIN_MIDI, MELODY_MAX_MIDI, outOfScalePitches),
    [mode, ctx, outOfScalePitches],
  );
  const rows = useMemo(() => (melodyCompact ? compactMelodyRows(allRows, notes) : allRows), [melodyCompact, allRows, notes]);
  const rowH = melodyCompact ? MELODY_COMPACT_ROW_H : MELODY_ROW_H;

  useImperativeHandle(scrollRef, () => localScrollRef.current as HTMLDivElement);

  // Posiciona o scroll vertical inicialmente na janela padrão C4–C6 (ou nas notas existentes no modo compacto).
  useEffect(() => {
    if (isCollapsed) return;
    const sc = localScrollRef.current;
    if (!sc) return;
    if (melodyCompact) {
      if (notes.length > 0) {
        const maxP = Math.max(...notes.map((n) => n.pitch));
        const idx = rows.findIndex((p) => p <= maxP);
        sc.scrollTop = idx >= 0 ? Math.max(0, (idx - 1) * rowH) : 0;
      } else {
        sc.scrollTop = 0;
      }
      return;
    }
    const topIdx = rows.findIndex((p) => p <= MELODY_DEFAULT_HIGH);
    if (topIdx >= 0) sc.scrollTop = Math.max(0, topIdx * rowH - 4);
  }, [block?.id, mode, melodyCompact, isCollapsed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Restaura foco na nota após remoção por teclado, quando houver vizinha.
  useEffect(() => {
    const id = pendingFocusRef.current;
    if (!id) return;
    pendingFocusRef.current = null;
    const el = canvasRef.current?.querySelector<HTMLElement>(`[data-melody-id="${id}"]`);
    el?.focus();
  });

  // Limpa arrasto pendente se desmontar.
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

  if (!block) return null;

  const meter = blockMeter(song, block);
  const bpb = meter[0];
  const melodyUnit = gridBeats(melodyGrid, meter);
  const beats = totalBeats ?? laneTotalBeats(block, meter, editEnding);
  const canvasWidth = beats * pxPerBeat;
  const cut = editEnding ? endingCut(block, meter) : 0;
  const globalMelodyInst = song.melodyInstrument ?? DEFAULT_MELODY_INSTRUMENT;
  const effectiveInst = block.melodyInstrument ?? globalMelodyInst;
  const outOfScaleCount = outOfScalePitches.length;
  const liveRecActive = playing && midi.inputRecord && midi.inputRecordTarget === "melody-live";

  if (isCollapsed) {
    return (
      <section className={`melody-track panel-collapsed ${editEnding ? "ending-lane" : ""}`} aria-label="Melodia">
        <div className="section-head melody-head">
          {renderOrderButtons(onMoveUp, onMoveDown, canMoveUp, canMoveDown)}
          <button
            type="button"
            className="icon-btn tiny panel-collapse-btn"
            aria-expanded={false}
            aria-label="Expandir Melodia"
            title="Expandir painel de Melodia"
            onClick={toggleCollapse}
          >
            ▸
          </button>
          <h2>
            Melodia <span className="muted">— bloco</span> <span style={{ color: block.color }}>“{block.name}”</span>
          </h2>
          {editEnding && <span className="mini-tag small">Casa 2</span>}
          <span className="muted small">
            {notes.length} {notes.length === 1 ? "nota" : "notas"} · {getInstrumentDef(effectiveInst).name}
          </span>
          <div className="spacer" />
          <TrackMixControls track="melody" label="Melodia" />
        </div>
      </section>
    );
  }

  const runAutoHarmonize = (harmonizeMode: "fill" | "replace") => {
    if (!ctx || !notes.length) return;
    const harmonized = autoHarmonize({
      melody: notes,
      ctx,
      meter,
      stepBeats: gridBeats(grid, meter),
      existingChords: editChords,
      mode: harmonizeMode,
    });
    actions.setBlockChords(harmonized);
    setHarmonizeConfirm(false);
  };

  const toggleLiveRecord = () => {
    if (liveRecActive) {
      stopPlayback();
      actions.setMidi({ inputRecord: false });
      return;
    }
    actions.setMetronome(true);
    actions.setCountIn(true);
    actions.setMidi({ inputRecord: true, inputRecordTarget: "melody-live" });
    if (blockBeats(block) <= 0) actions.addRest(meter[0] * 4);
    actions.setPlayScope("block");
    void togglePlay();
  };

  const barMarks: { left: number; bar: number }[] = [];
  for (let b = 0; b < beats; b += bpb) {
    barMarks.push({ left: b * pxPerBeat, bar: Math.floor((cut + b) / bpb) + 1 });
  }

  const setSelection = (next: Set<string>, primary: string | null, anchor = primary) => {
    anchorIdRef.current = anchor;
    lastSyncedStoreIdRef.current = primary;
    setRawSelectedIds(next);
    actions.selectMelodyNote(primary);
  };

  const clearSelection = () => {
    setSelection(new Set(), null, null);
  };

  const handleImprove = () => {
    const activeCtx = ctx ?? scaleContext(0, useStore.getState().scaleId);
    const variant = variantRef.current++;
    const res = improveMelody(notes, editChords, meter, activeCtx, effectiveInst, variant);
    clearSelection();
    actions.setBlockMelody(res.items);
    setImproveToast(res.summary);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setImproveToast(null), 4000);
  };

  const finishDrag = (commit: boolean, upShiftKey?: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    stopEscRef.current?.();
    stopEscRef.current = null;
    if (d.el.hasPointerCapture?.(d.pointerId)) {
      d.el.releasePointerCapture(d.pointerId);
    }
    setLiveDrag(null);
    setLiveMultiDrag(null);
    if (!commit) return;

    if (d.moved) {
      suppressClickRef.current = true;
      if (suppressClickTimerRef.current) clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      if (d.kind === "move") {
        if (d.pitch !== d.origPitch || Math.abs(d.start - d.origStart) > 1e-6) {
          actions.updateMelodyNote(d.id, { pitch: d.pitch, start: d.start });
        }
        setSelection(new Set([d.id]), d.id, d.id);
      } else if (d.multi) {
        const shift = upShiftKey ?? d.multi.shiftKey;
        const resized = resizeSelectedNotes(d.multi.baseNotes, d.multi.selectedSnapshot, d.multi.lastDeltaBeats, {
          mode: shift ? "element" : "group",
          grid: melodyUnit,
          minDuration: MELODY_MIN_DURATION,
          maxDuration: MELODY_MAX_DURATION,
        });
        lastSyncedStoreIdRef.current = d.multi.primaryId;
        actions.setBlockMelody(resized);
        actions.selectMelodyNote(d.multi.primaryId);
      } else if (Math.abs(d.duration - d.origDuration) > 1e-6) {
        actions.updateMelodyNote(d.id, { duration: d.duration });
      }
    } else if (d.kind === "move" && !d.hasModifier) {
      setSelection(new Set([d.id]), d.id, d.id);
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
    const topRowIdx = Math.max(0, Math.min(rows.length - 1, Math.floor(m.box.top / rowH)));
    const botRowIdx = Math.max(0, Math.min(rows.length - 1, Math.floor((m.box.top + m.box.height) / rowH)));
    const pTop = rows[topRowIdx];
    const pBot = rows[botRowIdx];
    const hitIds =
      pTop !== undefined && pBot !== undefined
        ? selectNotesInRect(notes, {
            startMin,
            startMax,
            pitchMin: Math.min(pTop, pBot),
            pitchMax: Math.max(pTop, pBot),
          })
        : [];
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
      finishDrag(false);
      finishMarquee(false);
    };
    window.addEventListener("keydown", onEsc, true);
    stopEscRef.current = () => window.removeEventListener("keydown", onEsc, true);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".melody-note")) return;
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

  const handleNoteClick = (n: MelodyNote, e: React.MouseEvent) => {
    e.stopPropagation();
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
        if (soundOnClick) void previewNotes([n.pitch], effectiveInst, { seconds: 0.35, track: "melody" });
      }
      return;
    }
    if (e.shiftKey) {
      const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
      const anchor = anchorIdRef.current ?? selectedMelodyNote ?? n.id;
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
      if (soundOnClick) void previewNotes([n.pitch], effectiveInst, { seconds: 0.35, track: "melody" });
      return;
    }
    setSelection(new Set([n.id]), n.id, n.id);
    if (soundOnClick) void previewNotes([n.pitch], effectiveInst, { seconds: 0.35, track: "melody" });
  };

  const handleMultiKeyDown = (e: React.KeyboardEvent): boolean => {
    if (selectedIds.size <= 1 || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key;
    if (k === "Delete" || k === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      actions.removeMelodyNotes([...selectedIds]);
      clearSelection();
      return true;
    }
    if (k === "ArrowUp" || k === "ArrowDown" || k === "ArrowLeft" || k === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      let updated: MelodyNote[] | null = null;
      if (e.shiftKey && (k === "ArrowLeft" || k === "ArrowRight")) {
        const delta = (k === "ArrowLeft" ? -1 : 1) * melodyUnit;
        updated = resizeSelectedNotes(notes, selectedIds, delta, {
          mode: "element",
          grid: melodyUnit,
          minDuration: MELODY_MIN_DURATION,
          maxDuration: MELODY_MAX_DURATION,
        });
      } else if (!e.shiftKey) {
        const deltaBeats = k === "ArrowLeft" ? -melodyUnit : k === "ArrowRight" ? melodyUnit : 0;
        const deltaPitch = k === "ArrowUp" ? 1 : k === "ArrowDown" ? -1 : 0;
        updated = moveSelectedNotes(notes, selectedIds, deltaBeats, deltaPitch, {
          minPitch: MELODY_MIN_MIDI,
          maxPitch: MELODY_MAX_MIDI,
          grid: melodyUnit,
        });
      }
      if (updated) {
        const primary =
          selectedMelodyNote && selectedIds.has(selectedMelodyNote)
            ? selectedMelodyNote
            : (Array.from(selectedIds)[0] ?? null);
        lastSyncedStoreIdRef.current = primary;
        actions.setBlockMelody(updated);
        actions.selectMelodyNote(primary);
      }
      return true;
    }
    return false;
  };

  const handleSectionKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
    if (handleMultiKeyDown(e)) return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "Delete" || e.key === "Backspace") && selectedMelodyNote) {
      e.preventDefault();
      actions.removeMelodyNote(selectedMelodyNote);
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if ((e.target as HTMLElement).closest(".melody-note")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !rows.length) return;
    const rawBeat = (e.clientX - rect.left) / pxPerBeat;
    const rawRow = Math.floor((e.clientY - rect.top) / rowH);
    const rowIdx = Math.max(0, Math.min(rows.length - 1, rawRow));
    const pitch = rows[rowIdx];
    if (pitch === undefined) return;
    const start = snapStartBeat(rawBeat, melodyUnit);
    const created = actions.upsertMelodyNote({ pitch, start, duration: melodyUnit });
    if (created && soundOnClick) {
      void previewNotes([created.pitch], effectiveInst, { seconds: 0.35, track: "melody" });
    }
  };

  return (
    <section
      className={`melody-track ${melodyCompact ? "melody-compact" : ""} ${editEnding ? "ending-lane" : ""}`}
      aria-label="Melodia"
      onKeyDown={handleSectionKeyDown}
    >
      <div className="section-head melody-head wrap">
        {renderOrderButtons(onMoveUp, onMoveDown, canMoveUp, canMoveDown)}
        <button
          type="button"
          className="icon-btn tiny panel-collapse-btn"
          aria-expanded={true}
          aria-label="Recolher Melodia"
          title="Recolher painel de Melodia"
          onClick={toggleCollapse}
        >
          ▾
        </button>
        <h2>
          Melodia <span className="muted">— bloco</span> <span style={{ color: block.color }}>“{block.name}”</span>
        </h2>
        {editEnding && <span className="mini-tag small">Casa 2</span>}
        <InstrumentPicker
          filter="melodic"
          value={block.melodyInstrument}
          inheritGlobalId={globalMelodyInst}
          inheritLabel={`${getInstrumentDef(globalMelodyInst).name} (herdado)`}
          previewTrack="melody"
          onChange={(id) => actions.setBlockProps(block.id, { melodyInstrument: id })}
        />
        {block.melodyInstrument && block.melodyInstrument !== globalMelodyInst && (
          <button
            type="button"
            className="btn small"
            onClick={() => {
              actions.setMelodyInstrument(block.melodyInstrument!);
              actions.setBlockProps(block.id, { melodyInstrument: undefined });
            }}
            title="Definir este timbre como padrão global da melodia"
          >
            ★ Padrão
          </button>
        )}
        {midiEnabled && (
          <select
            value={block.melodyMidiChannel ?? ""}
            onChange={(e) => actions.setBlockProps(block.id, { melodyMidiChannel: e.target.value ? Number(e.target.value) : undefined })}
            aria-label="Canal MIDI da melodia"
            title="Canal MIDI da melodia deste bloco"
          >
            <option value="">MIDI mel. ch {midiMelodyChannel} (herdado)</option>
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                MIDI ch {i + 1}
              </option>
            ))}
          </select>
        )}
        <label className="field small" title="Unidade de quantização e duração padrão ao clicar na melodia">
          Grade
          <select
            value={String(melodyGrid)}
            onChange={(e) => actions.setMelodyGrid((e.target.value === "bar" ? "bar" : Number(e.target.value)) as Grid)}
            aria-label="Grade da melodia"
          >
            {GRIDS.map((g) => (
              <option key={g} value={String(g)}>
                {GRID_LABEL[String(g)]}
              </option>
            ))}
          </select>
        </label>
        <TrackMixControls track="melody" label="Melodia" />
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
        {ctx && outOfScaleCount > 0 && (
          <button
            type="button"
            className="btn small warn-btn"
            onClick={actions.snapBlockMelodyToScale}
            title="Move notas fora da escala atual para a nota vizinha pertencente à escala"
          >
            ⚠ Ajustar à escala ({outOfScaleCount})
          </button>
        )}
        {ctx && notes.length > 0 && (
          editChords.length > 0 && harmonizeConfirm ? (
            <span className="harmonize-confirm">
              <button type="button" className="btn small primary" onClick={() => runAutoHarmonize("fill")}>
                Preencher vazios
              </button>
              <button type="button" className="btn small" onClick={() => runAutoHarmonize("replace")}>
                Substituir tudo
              </button>
              <button type="button" className="btn small" onClick={() => setHarmonizeConfirm(false)}>
                Cancelar
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn small"
              onClick={() => (editChords.length > 0 ? setHarmonizeConfirm(true) : runAutoHarmonize("replace"))}
              title="Sugere e cria acordes compatíveis com a melodia na grade harmônica atual"
            >
              ✨ Auto-harmonizar
            </button>
          )
        )}
        <button
          type="button"
          className="btn tiny improve-btn"
          onClick={handleImprove}
          aria-label="Improve Melodia"
          title="Melhora a melodia pela skill music-composition refinando para o instrumento ativo (sem alterar velocity para vibratos)"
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
        {midi.inputEnabled && (
          <button
            type="button"
            className={`btn small ${liveRecActive ? "rec-active" : ""}`}
            aria-pressed={liveRecActive}
            onClick={toggleLiveRecord}
            title="Grava a melodia ao vivo pelo teclado MIDI com contagem e metrônomo"
          >
            ● Gravar
          </button>
        )}
        <div className="spacer" />
        <button
          type="button"
          className={`btn small ${melodyCompact ? "primary" : ""}`}
          aria-pressed={melodyCompact}
          aria-label={melodyCompact ? "Sair do modo compacto da melodia" : "Modo compacto da melodia"}
          onClick={() => {
            const next = !melodyCompact;
            actions.setMelodyCompact(next);
            if (next && focusMelody && onToggleFocusMelody) onToggleFocusMelody();
          }}
          title={melodyCompact ? "Voltar ao piano roll completo da melodia" : "Modo compacto: reduz altura e ajusta a faixa às notas da melodia"}
        >
          {melodyCompact ? "↕ Normal" : "↕ Compacto"}
        </button>
        {onToggleFocusMelody && (
          <button
            type="button"
            className="btn small"
            aria-pressed={focusMelody}
            onClick={() => {
              if (!focusMelody && melodyCompact) actions.setMelodyCompact(false);
              onToggleFocusMelody();
            }}
            title={focusMelody ? "Restaurar visualização das 3 camadas" : "Ampliar melodia ocultando a barra do arranjo"}
          >
            {focusMelody ? "⤡ Restaurar" : "⤢ Focar"}
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={actions.clearMelody}
          disabled={!notes.length}
          title="Limpar melodia"
          aria-label="Limpar melodia"
        >
          🗑
        </button>
      </div>

      <div
        className="melody-scroll"
        ref={localScrollRef}
        onScroll={(e) => onScrollSync?.(e.currentTarget.scrollLeft)}
      >
        <div className="melody-grid-inner" style={{ width: `${LANE_GUTTER_PX + canvasWidth}px` }}>
          <div className="melody-ruler-row">
            <div className="melody-corner mono small muted" style={{ width: `${LANE_GUTTER_PX}px` }} aria-hidden="true">
              ♩
            </div>
            <div
              className="melody-ruler"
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
                <span key={m.bar} className="melody-bar-mark mono" style={{ left: `${m.left}px` }}>
                  {m.bar}
                </span>
              ))}
            </div>
          </div>

          <div className="melody-body-row">
            <div className="melody-axis" style={{ width: `${LANE_GUTTER_PX}px` }} aria-hidden="true">
              {rows.map((m) => {
                const isTonic = ctx !== null && mod12(m) === ctx.tonic;
                const out = ctx !== null && !isPitchInScale(m, ctx);
                const isBlack = BLACK_PCS.has(mod12(m));
                return (
                  <div
                    key={m}
                    data-pitch={m}
                    className={`melody-axis-row mono ${isTonic ? "is-tonic" : ""} ${out ? "out-of-scale" : ""} ${isBlack ? "is-black" : ""}`}
                    style={{ height: `${rowH}px` }}
                    title={out ? "Fora da escala atual" : undefined}
                    onClick={() => soundOnClick && void previewNotes([m], effectiveInst, { seconds: 0.35, track: "melody" })}
                  >
                    <span>{midiNoteLabel(m, spell)}</span>
                    {out && <span className="warn">⚠</span>}
                  </div>
                );
              })}
            </div>

            <div
              ref={canvasRef}
              data-testid="melody-canvas"
              className="melody-canvas"
              style={
                {
                  width: `${canvasWidth}px`,
                  height: `${rows.length * rowH}px`,
                  "--px-beat": `${pxPerBeat}px`,
                  "--px-bar": `${bpb * pxPerBeat}px`,
                  "--row-h": `${rowH}px`,
                } as React.CSSProperties
              }
              onClick={handleCanvasClick}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={() => finishMarquee(true)}
              onPointerCancel={() => finishMarquee(false)}
              onLostPointerCapture={() => finishMarquee(false)}
            >
              {rows.map((m) => {
                const isTonic = ctx !== null && mod12(m) === ctx.tonic;
                const out = ctx !== null && !isPitchInScale(m, ctx);
                const isBlack = BLACK_PCS.has(mod12(m));
                return (
                  <div
                    key={m}
                    aria-hidden="true"
                    className={`melody-row ${isTonic ? "is-tonic" : ""} ${out ? "out-of-scale" : "in-scale"} ${isBlack ? "is-black" : ""}`}
                    style={{ height: `${rowH}px` }}
                  />
                );
              })}

              {notes.map((n, noteIdx) => {
                const dragging = liveDrag?.id === n.id ? liveDrag : null;
                const multiPos = liveMultiDrag?.[n.id];
                const pitch = dragging ? dragging.pitch : n.pitch;
                const start = dragging ? dragging.start : multiPos ? multiPos.start : n.start;
                const duration = dragging ? dragging.duration : multiPos ? multiPos.duration : n.duration;
                const rowIdx = rows.indexOf(pitch);
                if (rowIdx < 0) return null;
                const out = ctx !== null && !isPitchInScale(pitch, ctx);
                const activeChord = chordAtBeat(editChords, start);
                const rel = melodyNoteRelation(pitch, activeChord?.chord ?? null, ctx);
                const label = midiNoteLabel(pitch, spell);
                const selected = selectedIds.has(n.id);
                return (
                  <div
                    key={n.id}
                    role="button"
                    tabIndex={0}
                    data-melody-id={n.id}
                    aria-pressed={selected}
                    aria-selected={selected}
                    aria-label={`Nota ${label}, tempo ${start + 1}, duração ${duration}${out ? ", fora da escala" : ""}`}
                    className={`melody-note ${out ? "out-of-scale" : `rel-${rel}`} ${selected ? "selected" : ""}`}
                    style={{
                      left: `${start * pxPerBeat}px`,
                      width: `${Math.max(10, duration * pxPerBeat - 1)}px`,
                      top: `${rowIdx * rowH + 1}px`,
                      height: `${rowH - 2}px`,
                    }}
                    title={`${label} · ${out ? "fora da escala" : REL_LABEL[rel]} · início ${start + 1} · ${duration} tempos (clique direito ou Delete remove; arraste para mover)`}
                    onClick={(e) => handleNoteClick(n, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      actions.removeMelodyNote(n.id);
                    }}
                    onPointerDown={(e) => {
                      if (e.pointerType === "mouse" && e.button !== 0) return;
                      if ((e.target as HTMLElement).closest(".melody-note-resize")) return;
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      dragRef.current = {
                        id: n.id,
                        kind: "move",
                        pointerId: e.pointerId,
                        el: e.currentTarget,
                        startX: e.clientX,
                        startY: e.clientY,
                        origPitch: n.pitch,
                        origStart: n.start,
                        origDuration: n.duration,
                        pitch: n.pitch,
                        start: n.start,
                        duration: n.duration,
                        moved: false,
                        hasModifier: e.ctrlKey || e.metaKey || e.shiftKey,
                      };
                      attachEsc();
                    }}
                    onPointerMove={(e) => {
                      const d = dragRef.current;
                      if (!d || d.id !== n.id || d.kind !== "move") return;
                      const dx = e.clientX - d.startX;
                      const dy = e.clientY - d.startY;
                      if (!d.moved && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
                      d.moved = true;
                      const deltaBeats = dx / pxPerBeat;
                      const nextStart = Math.max(0, Math.round(Math.round((d.origStart + deltaBeats) / melodyUnit) * melodyUnit * 64) / 64);
                      const origRowIdx = rows.indexOf(d.origPitch);
                      const nextRowIdx = Math.max(0, Math.min(rows.length - 1, origRowIdx + Math.round(dy / rowH)));
                      const nextPitch = rows[nextRowIdx] ?? d.origPitch;
                      if (nextPitch !== d.pitch && soundOnClick) {
                        void previewNotes([nextPitch], effectiveInst, { seconds: 0.25, track: "melody" });
                      }
                      d.pitch = nextPitch;
                      d.start = nextStart;
                      setLiveDrag({ id: n.id, pitch: nextPitch, start: nextStart, duration: d.origDuration });
                    }}
                    onPointerUp={() => finishDrag(true)}
                    onPointerCancel={() => finishDrag(false)}
                    onLostPointerCapture={() => finishDrag(false)}
                    onKeyDown={(e) => {
                      if (handleMultiKeyDown(e)) return;
                      if (e.ctrlKey || e.metaKey || e.altKey) return;
                      const k = e.key;
                      if (k === "ArrowUp" || k === "ArrowDown") {
                        e.preventDefault();
                        e.stopPropagation();
                        const dir = k === "ArrowUp" ? -1 : 1;
                        const nextIdx = Math.max(0, Math.min(rows.length - 1, rowIdx + dir));
                        const nextPitch = rows[nextIdx];
                        if (nextPitch !== undefined && nextPitch !== n.pitch) {
                          actions.updateMelodyNote(n.id, { pitch: nextPitch });
                          if (soundOnClick) void previewNotes([nextPitch], effectiveInst, { seconds: 0.35, track: "melody" });
                        }
                      } else if (k === "ArrowLeft" || k === "ArrowRight") {
                        e.preventDefault();
                        e.stopPropagation();
                        const dir = k === "ArrowLeft" ? -1 : 1;
                        if (e.shiftKey) {
                          const nextDur = Math.max(MELODY_MIN_DURATION, stepDuration(n.duration, dir, melodyUnit));
                          if (nextDur !== n.duration) actions.updateMelodyNote(n.id, { duration: nextDur });
                        } else {
                          const nextStart = Math.max(0, Math.round((n.start + dir * melodyUnit) * 64) / 64);
                          if (nextStart !== n.start) actions.updateMelodyNote(n.id, { start: nextStart });
                        }
                      } else if (k === "Delete" || k === "Backspace") {
                        e.preventDefault();
                        e.stopPropagation();
                        const nb = notes[noteIdx + 1] ?? notes[noteIdx - 1];
                        pendingFocusRef.current = nb?.id ?? null;
                        actions.removeMelodyNote(n.id);
                      } else if (k === "Enter") {
                        e.preventDefault();
                        setSelection(new Set([n.id]), n.id, n.id);
                        if (soundOnClick) void previewNotes([pitch], effectiveInst, { seconds: 0.35, track: "melody" });
                      } else if (k === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelection(new Set([n.id]), n.id, n.id);
                        void previewNotes([pitch], effectiveInst, { seconds: 0.35, track: "melody" });
                      }
                    }}
                  >
                    <span className="melody-note-label mono">
                      {label}
                      {out ? " ⚠" : ""}
                    </span>
                    <span
                      className="melody-note-resize"
                      aria-hidden="true"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        if (e.pointerType === "mouse" && e.button !== 0) return;
                        e.stopPropagation();
                        e.preventDefault();
                        e.currentTarget.setPointerCapture?.(e.pointerId);
                        const isMulti = selectedIds.size > 1 && selectedIds.has(n.id);
                        const primaryId =
                          selectedMelodyNote && selectedIds.has(selectedMelodyNote) ? selectedMelodyNote : n.id;
                        dragRef.current = {
                          id: n.id,
                          kind: "resize",
                          pointerId: e.pointerId,
                          el: e.currentTarget,
                          startX: e.clientX,
                          startY: e.clientY,
                          origPitch: n.pitch,
                          origStart: n.start,
                          origDuration: n.duration,
                          pitch: n.pitch,
                          start: n.start,
                          duration: n.duration,
                          moved: false,
                          hasModifier: e.shiftKey,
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
                        if (!d || d.id !== n.id || d.kind !== "resize") return;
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
                              grid: melodyUnit,
                              minDuration: MELODY_MIN_DURATION,
                              maxDuration: MELODY_MAX_DURATION,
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
                          MELODY_MIN_DURATION,
                          Math.min(MELODY_MAX_DURATION, snapDuration(d.origDuration + dx / pxPerBeat, melodyUnit)),
                        );
                        if (nextDur !== d.duration) {
                          d.duration = nextDur;
                          setLiveDrag({ id: n.id, pitch: d.origPitch, start: d.origStart, duration: nextDur });
                        }
                      }}
                      onPointerUp={(e) => finishDrag(true, e.shiftKey)}
                      onPointerCancel={() => finishDrag(false)}
                      onLostPointerCapture={() => finishDrag(false)}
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
