import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { buildOfflineBassline } from "../../ai/skillFallback";
import { improveBassline } from "../../ai/trackImprove";
import { previewNotes } from "../../audio/engine";
import { getInstrumentDef } from "../../audio/instruments";
import {
  BASS_DEFAULT_HIGH,
  BASS_DEFAULT_LOW,
  BASS_MAX_DURATION,
  BASS_MAX_PITCH,
  BASS_MIN_DURATION,
  BASS_MIN_PITCH,
  DEFAULT_BASS_INSTRUMENT,
  DEFAULT_BASS_MIDI_CHANNEL,
  makeBassNote,
  type BassNote,
} from "../../core/bassline";
import { isRest, type Chord } from "../../core/chords";
import { scaleContext, type ScaleContext } from "../../core/diatonic";
import { chordAtBeat, melodyNoteRelation } from "../../core/harmonize";
import { moveSelectedNotes, resizeSelectedNotes, selectNotesInRect } from "../../core/multiResize";
import { mod12 } from "../../core/pitch";
import { blockMeter, endingCut } from "../../core/song";
import { gridBeats, snapDuration, stepDuration, type Grid } from "../../core/timeline";
import { selectEditChords, useStore } from "../../state/store";
import { InstrumentPicker } from "../InstrumentPicker/InstrumentPicker";
import { useBlock, useCtx, useSpeller } from "../hooks";
import { TrackMixControls } from "../Melody/TrackMixControls";
import {
  BASS_ROW_H,
  DEFAULT_PX_PER_BEAT,
  GRID_LABEL,
  LANE_GUTTER_PX,
  laneTotalBeats,
  midiNoteLabel,
  snapStartBeat,
} from "../Melody/timelineLayout";

const EMPTY: BassNote[] = [];
const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const BASS_GRIDS: readonly Grid[] = [0.25, 0.5, 1, 2, 4];

type BassRelation = "root" | "chord-tone" | "tension" | "passing" | "nc";

const REL_LABEL: Record<BassRelation, string> = {
  root: "fundamental",
  "chord-tone": "nota do acorde",
  tension: "tensão compatível",
  passing: "nota de passagem",
  nc: "sobre N.C.",
};

function bassNoteRelation(pitch: number, chord: Chord | null, ctx: ScaleContext | null): BassRelation {
  if (!chord || isRest(chord)) return "nc";
  const pc = mod12(pitch);
  if (pc === mod12(chord.bass ?? chord.root)) return "root";
  return melodyNoteRelation(pitch, chord, ctx);
}

export interface BasslineTrackProps {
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

type MultiResizeState = {
  baseNotes: BassNote[];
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

function renderOrderButtons(
  onMoveUp?: () => void,
  onMoveDown?: () => void,
  canMoveUp = false,
  canMoveDown = false,
) {
  if (!onMoveUp && !onMoveDown) return null;
  return (
    <span className="track-order-btns" role="group" aria-label="Reordenar pista Bassline">
      <button
        type="button"
        className="icon-btn tiny track-order-btn"
        aria-label="Mover Bassline para cima"
        title="Mover Bassline para cima"
        disabled={!canMoveUp || !onMoveUp}
        onClick={onMoveUp}
      >
        ▲
      </button>
      <button
        type="button"
        className="icon-btn tiny track-order-btn"
        aria-label="Mover Bassline para baixo"
        title="Mover Bassline para baixo"
        disabled={!canMoveDown || !onMoveDown}
        onClick={onMoveDown}
      >
        ▼
      </button>
    </span>
  );
}

/** Pista de Bassline monofônica (E1..G3 auto-expansível em C1..E4) alinhada aos acordes. */
export function BasslineTrack({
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
}: BasslineTrackProps) {
  const block = useBlock();
  const song = useStore((s) => s.song);
  const mode = useStore((s) => s.mode);
  const editEnding = useStore((s) => s.editEnding);
  const basslineGrid = useStore((s) => s.basslineGrid);
  const expandedInStore = useStore((s) => s.dockPanels.bassline);
  const isCollapsed = collapsed ?? !expandedInStore;
  const selectedBassNoteId = useStore((s) => s.selectedBassNoteId);
  const soundOnClick = useStore((s) => s.soundOnClick);
  const midiBassChannel = useStore((s) => s.midi.bassChannel ?? DEFAULT_BASS_MIDI_CHANNEL);
  const editChords = useStore(selectEditChords);
  const actions = useStore.getState();
  const ctx = useCtx();
  const spell = useSpeller();

  const [improveToast, setImproveToast] = useState<string | null>(null);
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() =>
    selectedBassNoteId ? new Set([selectedBassNoteId]) : new Set(),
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
  const anchorIdRef = useRef<string | null>(selectedBassNoteId);
  const lastSyncedStoreIdRef = useRef<string | null>(selectedBassNoteId);

  const [liveDrag, setLiveDrag] = useState<{
    id: string;
    pitch: number;
    start: number;
    duration: number;
  } | null>(null);
  const [liveMultiDrag, setLiveMultiDrag] = useState<Record<string, { start: number; duration: number }> | null>(null);

  useImperativeHandle(scrollRef, () => localScrollRef.current as HTMLDivElement);

  const notes = useMemo(
    () => (editEnding ? (block?.basslineEnding ?? EMPTY) : (block?.bassline ?? EMPTY)),
    [editEnding, block?.basslineEnding, block?.bassline],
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
    if (selectedBassNoteId !== lastSyncedStoreIdRef.current) {
      lastSyncedStoreIdRef.current = selectedBassNoteId;
      anchorIdRef.current = selectedBassNoteId;
      setRawSelectedIds(selectedBassNoteId ? new Set([selectedBassNoteId]) : new Set());
    }
  }, [selectedBassNoteId]);

  const outOfScaleCount = useMemo(
    () => (ctx ? notes.filter((n) => !ctx.pcSet.has(mod12(n.pitch))).length : 0),
    [ctx, notes],
  );

  // Faixa padrão E1 (28)..G3 (55), auto-expandida em C1 (24)..E4 (64) se houver notas fora do padrão.
  const rows = useMemo(() => {
    let lo = BASS_DEFAULT_LOW;
    let hi = BASS_DEFAULT_HIGH;
    const notePitchSet = new Set<number>();
    for (const n of notes) {
      const p = Math.round(n.pitch);
      if (p >= BASS_MIN_PITCH && p <= BASS_MAX_PITCH) {
        notePitchSet.add(p);
        if (p < lo) lo = p;
        if (p > hi) hi = p;
      }
    }
    const strictCtx = mode === "strict" ? ctx : null;
    const list: number[] = [];
    for (let p = hi; p >= lo; p--) {
      if (!strictCtx || strictCtx.pcSet.has(mod12(p)) || notePitchSet.has(p)) {
        list.push(p);
      }
    }
    return list;
  }, [notes, mode, ctx]);

  // Posiciona o scroll vertical inicialmente na região média do baixo (~G2/43) ou na altura das notas existentes.
  useEffect(() => {
    if (isCollapsed) return;
    const sc = localScrollRef.current;
    if (!sc || !rows.length) return;
    const targetHigh = notes.length > 0 ? Math.min(BASS_MAX_PITCH, Math.max(...notes.map((n) => n.pitch)) + 2) : 45;
    const idx = rows.findIndex((p) => p <= targetHigh);
    if (idx >= 0) sc.scrollTop = Math.max(0, idx * BASS_ROW_H - 4);
  }, [block?.id, mode, isCollapsed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const id = pendingFocusRef.current;
    if (!id) return;
    pendingFocusRef.current = null;
    const el = canvasRef.current?.querySelector<HTMLElement>(`[data-bass-id="${id}"]`);
    el?.focus();
  });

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
  const bassUnit = gridBeats(basslineGrid, meter);
  const beats = totalBeats ?? laneTotalBeats(block, meter, editEnding);
  const canvasWidth = beats * pxPerBeat;
  const cut = editEnding ? endingCut(block, meter) : 0;
  const globalBassInst = song.bassInstrument ?? DEFAULT_BASS_INSTRUMENT;
  const effectiveInst = block.bassInstrument ?? globalBassInst;
  const toggleCollapse = onToggleCollapse ?? (() => actions.toggleDockPanel("bassline"));
  const hasPlayableChords = editChords.some((c) => !isRest(c));

  if (isCollapsed) {
    return (
      <section className={`bassline-track panel-collapsed ${editEnding ? "ending-lane" : ""}`} aria-label="Bassline">
        <div className="section-head bassline-head">
          {renderOrderButtons(onMoveUp, onMoveDown, canMoveUp, canMoveDown)}
          <button
            type="button"
            className="icon-btn tiny panel-collapse-btn"
            aria-expanded={false}
            aria-label="Expandir Bassline"
            title="Expandir painel de Bassline"
            onClick={toggleCollapse}
          >
            ▸
          </button>
          <h2>Bassline</h2>
          <span className="mini-tag small" style={{ borderColor: block.color, color: block.color }}>
            {editEnding ? `${block.name} · Casa 2` : block.name}
          </span>
          <span className="muted small">
            {notes.length} {notes.length === 1 ? "nota" : "notas"} · {getInstrumentDef(effectiveInst).name}
          </span>
          <div className="spacer" />
          <TrackMixControls track="bass" label="Bassline" />
        </div>
      </section>
    );
  }

  const barMarks: { left: number; bar: number }[] = [];
  for (let b = 0; b < beats; b += bpb) {
    barMarks.push({ left: b * pxPerBeat, bar: Math.floor((cut + b) / bpb) + 1 });
  }

  const gridOptions: Grid[] = BASS_GRIDS.includes(basslineGrid) ? [...BASS_GRIDS] : [basslineGrid, ...BASS_GRIDS];

  const setSelection = (next: Set<string>, primary: string | null, anchor = primary) => {
    anchorIdRef.current = anchor;
    lastSyncedStoreIdRef.current = primary;
    setRawSelectedIds(next);
    actions.selectBassNote(primary);
  };

  const clearSelection = () => {
    setSelection(new Set(), null, null);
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
          actions.updateBassNote(d.id, { pitch: d.pitch, start: d.start });
        }
        setSelection(new Set([d.id]), d.id, d.id);
      } else if (d.multi) {
        const shift = upShiftKey ?? d.multi.shiftKey;
        const resized = resizeSelectedNotes(d.multi.baseNotes, d.multi.selectedSnapshot, d.multi.lastDeltaBeats, {
          mode: shift ? "element" : "group",
          grid: bassUnit,
          minDuration: BASS_MIN_DURATION,
          maxDuration: BASS_MAX_DURATION,
        });
        lastSyncedStoreIdRef.current = d.multi.primaryId;
        actions.setBlockBassline(resized);
        actions.selectBassNote(d.multi.primaryId);
      } else if (Math.abs(d.duration - d.origDuration) > 1e-6) {
        actions.updateBassNote(d.id, { duration: d.duration });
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
    const topRowIdx = Math.max(0, Math.min(rows.length - 1, Math.floor(m.box.top / BASS_ROW_H)));
    const botRowIdx = Math.max(0, Math.min(rows.length - 1, Math.floor((m.box.top + m.box.height) / BASS_ROW_H)));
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
    if ((e.target as HTMLElement).closest(".bassline-note")) return;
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
    if ((e.target as HTMLElement).closest(".bassline-note")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !rows.length) return;
    const rawBeat = (e.clientX - rect.left) / pxPerBeat;
    const rawRow = Math.floor((e.clientY - rect.top) / BASS_ROW_H);
    const rowIdx = Math.max(0, Math.min(rows.length - 1, rawRow));
    const pitch = rows[rowIdx];
    if (pitch === undefined) return;
    const start = snapStartBeat(rawBeat, bassUnit);
    const created = makeBassNote(pitch, start, Math.max(BASS_MIN_DURATION, bassUnit));
    actions.upsertBassNote(created);
    if (soundOnClick) {
      void previewNotes([created.pitch], effectiveInst, { seconds: 0.35, track: "bass" });
    }
  };

  const handleGenerateBassline = () => {
    if (!hasPlayableChords) return;
    const generated = buildOfflineBassline(editChords, meter, ctx, "pop", 5);
    actions.applyAIGeneration({ bassline: generated });
  };

  const handleImprove = () => {
    const activeCtx = ctx ?? scaleContext(0, useStore.getState().scaleId);
    const variant = variantRef.current++;
    const res = improveBassline(notes, editChords, meter, activeCtx, effectiveInst, variant);
    clearSelection();
    actions.setBlockBassline(res.items);
    setImproveToast(res.summary);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setImproveToast(null), 4000);
  };

  const handleNoteClick = (n: BassNote, e: React.MouseEvent) => {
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
        if (soundOnClick) void previewNotes([n.pitch], effectiveInst, { seconds: 0.35, track: "bass" });
      }
      return;
    }
    if (e.shiftKey) {
      const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
      const anchor = anchorIdRef.current ?? selectedBassNoteId ?? n.id;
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
      if (soundOnClick) void previewNotes([n.pitch], effectiveInst, { seconds: 0.35, track: "bass" });
      return;
    }
    setSelection(new Set([n.id]), n.id, n.id);
    if (soundOnClick) void previewNotes([n.pitch], effectiveInst, { seconds: 0.35, track: "bass" });
  };

  const handleMultiKeyDown = (e: React.KeyboardEvent): boolean => {
    if (selectedIds.size <= 1 || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key;
    if (k === "Delete" || k === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      actions.removeBassNotes([...selectedIds]);
      clearSelection();
      return true;
    }
    if (k === "ArrowUp" || k === "ArrowDown" || k === "ArrowLeft" || k === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      let updated: BassNote[] | null = null;
      if (e.shiftKey && (k === "ArrowLeft" || k === "ArrowRight")) {
        const delta = (k === "ArrowLeft" ? -1 : 1) * bassUnit;
        updated = resizeSelectedNotes(notes, selectedIds, delta, {
          mode: "element",
          grid: bassUnit,
          minDuration: BASS_MIN_DURATION,
          maxDuration: BASS_MAX_DURATION,
        });
      } else if (!e.shiftKey) {
        const deltaBeats = k === "ArrowLeft" ? -bassUnit : k === "ArrowRight" ? bassUnit : 0;
        const deltaPitch = k === "ArrowUp" ? 1 : k === "ArrowDown" ? -1 : 0;
        updated = moveSelectedNotes(notes, selectedIds, deltaBeats, deltaPitch, {
          minPitch: BASS_MIN_PITCH,
          maxPitch: BASS_MAX_PITCH,
          grid: bassUnit,
        });
      }
      if (updated) {
        const primary =
          selectedBassNoteId && selectedIds.has(selectedBassNoteId)
            ? selectedBassNoteId
            : (Array.from(selectedIds)[0] ?? null);
        lastSyncedStoreIdRef.current = primary;
        actions.setBlockBassline(updated);
        actions.selectBassNote(primary);
      }
      return true;
    }
    return false;
  };

  const handleSectionKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
    if (handleMultiKeyDown(e)) return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "Delete" || e.key === "Backspace") && selectedBassNoteId) {
      e.preventDefault();
      actions.removeBassNote(selectedBassNoteId);
    }
  };

  return (
    <section
      className={`bassline-track ${editEnding ? "ending-lane" : ""}`}
      aria-label="Bassline"
      onKeyDown={handleSectionKeyDown}
    >
      <div className="section-head bassline-head wrap">
        {renderOrderButtons(onMoveUp, onMoveDown, canMoveUp, canMoveDown)}
        <button
          type="button"
          className="icon-btn tiny panel-collapse-btn"
          aria-expanded={true}
          aria-label="Recolher Bassline"
          title="Recolher painel de Bassline"
          onClick={toggleCollapse}
        >
          ▾
        </button>
        <h2>Bassline</h2>
        <span className="mini-tag small" style={{ borderColor: block.color, color: block.color }}>
          {editEnding ? `${block.name} · Casa 2` : block.name}
        </span>
        <span className="muted small" data-testid="bassline-count">
          {notes.length} {notes.length === 1 ? "nota" : "notas"}
        </span>

        <InstrumentPicker
          filter="bass"
          value={block.bassInstrument}
          inheritGlobalId={globalBassInst}
          inheritLabel={`${getInstrumentDef(globalBassInst).name} (herdado)`}
          previewTrack="bass"
          onChange={(id) => actions.setBassInstrument(id)}
        />

        <select
          value={block.bassMidiChannel ?? ""}
          onChange={(e) =>
            actions.setBlockProps(block.id, {
              bassMidiChannel: e.target.value ? Number(e.target.value) : undefined,
            })
          }
          aria-label="Canal MIDI da bassline"
          title="Canal MIDI da bassline deste bloco (padrão: 3)"
        >
          <option value="">MIDI ch {midiBassChannel} (padrão)</option>
          {Array.from({ length: 16 }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              MIDI ch {i + 1}
            </option>
          ))}
        </select>

        <label className="field small" title="Unidade de quantização e duração padrão ao clicar na bassline">
          Grade
          <select
            value={String(basslineGrid)}
            onChange={(e) => actions.setBasslineGrid((e.target.value === "bar" ? "bar" : Number(e.target.value)) as Grid)}
            aria-label="Grade da bassline"
          >
            {gridOptions.map((g) => (
              <option key={g} value={String(g)}>
                {GRID_LABEL[String(g)] ?? `${g} tempos`}
              </option>
            ))}
          </select>
        </label>

        <TrackMixControls track="bass" label="Bassline" />

        <button
          type="button"
          className={`btn small ${outOfScaleCount > 0 ? "warn-btn" : ""}`}
          onClick={actions.snapBlockBasslineToScale}
          disabled={!ctx || outOfScaleCount === 0}
          title={
            !ctx
              ? "Defina uma tonalidade para ajustar notas à escala"
              : outOfScaleCount > 0
                ? "Move notas fora da escala atual para a nota vizinha pertencente à escala"
                : "Todas as notas da bassline estão na escala atual"
          }
        >
          ⚠ Ajustar à escala{outOfScaleCount > 0 ? ` (${outOfScaleCount})` : ""}
        </button>

        <button
          type="button"
          className="btn small"
          onClick={handleGenerateBassline}
          disabled={!hasPlayableChords}
          title={
            hasPlayableChords
              ? "Gerar bassline harmônica a partir dos acordes deste bloco"
              : "Adicione acordes ao bloco para gerar uma bassline"
          }
        >
          ✨ Gerar Bassline
        </button>

        <button
          type="button"
          className="btn tiny improve-btn"
          onClick={handleImprove}
          aria-label="Improve Bassline"
          title="Melhora a bassline pela skill music-composition refinando para o instrumento ativo (sem alterar velocity para vibratos)"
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
          onClick={actions.clearBassline}
          disabled={!notes.length}
          title="Limpar bassline"
          aria-label="Limpar bassline"
        >
          🗑
        </button>
      </div>

      <div
        className="bassline-scroll"
        ref={localScrollRef}
        onScroll={(e) => onScrollSync?.(e.currentTarget.scrollLeft)}
      >
        <div className="bassline-grid-inner" style={{ width: `${LANE_GUTTER_PX + canvasWidth}px` }}>
          <div className="bassline-ruler-row">
            <div className="bassline-corner mono small muted" style={{ width: `${LANE_GUTTER_PX}px` }} aria-hidden="true">
              🎸
            </div>
            <div
              className="bassline-ruler"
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
                <span key={m.bar} className="bassline-bar-mark mono" style={{ left: `${m.left}px` }}>
                  {m.bar}
                </span>
              ))}
            </div>
          </div>

          <div className="bassline-body-row">
            <div className="bassline-axis" style={{ width: `${LANE_GUTTER_PX}px` }} aria-hidden="true">
              {rows.map((m) => {
                const isTonic = ctx !== null && mod12(m) === ctx.tonic;
                const out = ctx !== null && !ctx.pcSet.has(mod12(m));
                const isBlack = BLACK_PCS.has(mod12(m));
                return (
                  <div
                    key={m}
                    data-pitch={m}
                    className={`bassline-axis-row mono ${isTonic ? "is-tonic" : ""} ${out ? "out-of-scale" : ""} ${isBlack ? "is-black" : ""}`}
                    style={{ height: `${BASS_ROW_H}px` }}
                    title={out ? "Fora da escala atual" : undefined}
                    onClick={() => soundOnClick && void previewNotes([m], effectiveInst, { seconds: 0.35, track: "bass" })}
                  >
                    <span>{midiNoteLabel(m, spell)}</span>
                    {out && <span className="warn">⚠</span>}
                  </div>
                );
              })}
            </div>

            <div
              ref={canvasRef}
              data-testid="bassline-canvas"
              className="bassline-canvas"
              style={
                {
                  width: `${canvasWidth}px`,
                  height: `${rows.length * BASS_ROW_H}px`,
                  "--px-beat": `${pxPerBeat}px`,
                  "--px-bar": `${bpb * pxPerBeat}px`,
                  "--row-h": `${BASS_ROW_H}px`,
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
                const out = ctx !== null && !ctx.pcSet.has(mod12(m));
                const isBlack = BLACK_PCS.has(mod12(m));
                return (
                  <div
                    key={m}
                    aria-hidden="true"
                    className={`bassline-row ${isTonic ? "is-tonic" : ""} ${out ? "out-of-scale" : "in-scale"} ${isBlack ? "is-black" : ""}`}
                    style={{ height: `${BASS_ROW_H}px` }}
                  />
                );
              })}

              {notes.map((n, noteIdx) => {
                const dragging = liveDrag?.id === n.id ? liveDrag : null;
                const multiPos = liveMultiDrag?.[n.id];
                const pitch = dragging ? dragging.pitch : n.pitch;
                const start = dragging ? dragging.start : multiPos ? multiPos.start : n.start;
                const duration = dragging ? dragging.duration : multiPos ? multiPos.duration : n.duration;
                const rowIdx = rows.indexOf(Math.round(pitch));
                if (rowIdx < 0) return null;
                const out = ctx !== null && !ctx.pcSet.has(mod12(pitch));
                const activeChord = chordAtBeat(editChords, start);
                const rel = bassNoteRelation(pitch, activeChord?.chord ?? null, ctx);
                const label = midiNoteLabel(pitch, spell);
                const selected = selectedIds.has(n.id);
                return (
                  <div
                    key={n.id}
                    role="button"
                    tabIndex={0}
                    data-bass-id={n.id}
                    aria-pressed={selected}
                    aria-selected={selected}
                    aria-label={`Baixo ${label}, tempo ${start + 1}, duração ${duration}${out ? ", fora da escala" : ""}`}
                    className={`bassline-note ${out ? "out-of-scale" : `rel-${rel}`} ${selected ? "selected" : ""}`}
                    style={{
                      left: `${start * pxPerBeat}px`,
                      width: `${Math.max(10, duration * pxPerBeat - 1)}px`,
                      top: `${rowIdx * BASS_ROW_H + 1}px`,
                      height: `${BASS_ROW_H - 2}px`,
                    }}
                    title={`${label} · ${out ? "fora da escala" : REL_LABEL[rel]} · início ${start + 1} · ${duration} tempos (clique direito ou Delete remove; arraste para mover)`}
                    onClick={(e) => handleNoteClick(n, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      actions.removeBassNote(n.id);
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
                      const nextStart = Math.max(
                        0,
                        Math.round(Math.round((d.origStart + deltaBeats) / bassUnit) * bassUnit * 64) / 64,
                      );
                      const origRowIdx = rows.indexOf(Math.round(d.origPitch));
                      const nextRowIdx = Math.max(0, Math.min(rows.length - 1, origRowIdx + Math.round(dy / BASS_ROW_H)));
                      const nextPitch = rows[nextRowIdx] ?? d.origPitch;
                      if (nextPitch !== d.pitch && soundOnClick) {
                        void previewNotes([nextPitch], effectiveInst, { seconds: 0.25, track: "bass" });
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
                          actions.updateBassNote(n.id, { pitch: nextPitch });
                          if (soundOnClick) void previewNotes([nextPitch], effectiveInst, { seconds: 0.35, track: "bass" });
                        }
                      } else if (k === "ArrowLeft" || k === "ArrowRight") {
                        e.preventDefault();
                        e.stopPropagation();
                        const dir = k === "ArrowLeft" ? -1 : 1;
                        if (e.shiftKey) {
                          const nextDur = Math.max(BASS_MIN_DURATION, stepDuration(n.duration, dir, bassUnit));
                          if (nextDur !== n.duration) actions.updateBassNote(n.id, { duration: nextDur });
                        } else {
                          const nextStart = Math.max(0, Math.round((n.start + dir * bassUnit) * 64) / 64);
                          if (nextStart !== n.start) actions.updateBassNote(n.id, { start: nextStart });
                        }
                      } else if (k === "Delete" || k === "Backspace") {
                        e.preventDefault();
                        e.stopPropagation();
                        const nb = notes[noteIdx + 1] ?? notes[noteIdx - 1];
                        pendingFocusRef.current = nb?.id ?? null;
                        actions.removeBassNote(n.id);
                      } else if (k === "Enter") {
                        e.preventDefault();
                        setSelection(new Set([n.id]), n.id, n.id);
                        if (soundOnClick) void previewNotes([pitch], effectiveInst, { seconds: 0.35, track: "bass" });
                      } else if (k === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelection(new Set([n.id]), n.id, n.id);
                        void previewNotes([pitch], effectiveInst, { seconds: 0.35, track: "bass" });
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
                          selectedBassNoteId && selectedIds.has(selectedBassNoteId) ? selectedBassNoteId : n.id;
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
                              grid: bassUnit,
                              minDuration: BASS_MIN_DURATION,
                              maxDuration: BASS_MAX_DURATION,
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
                          BASS_MIN_DURATION,
                          Math.min(BASS_MAX_DURATION, snapDuration(d.origDuration + dx / pxPerBeat, bassUnit)),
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
