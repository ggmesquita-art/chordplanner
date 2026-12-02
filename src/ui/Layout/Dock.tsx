import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { getPlaybackTime } from "../../audio/status";
import { isRest } from "../../core/chords";
import { chordSymbol } from "../../core/modifiers";
import { blockMeter, endingCut, expandArrangement, expandRegion, playbackBeatAtSec } from "../../core/song";
import { arrangementLayout } from "../../core/view";
import { selectBlock, selectRegion, useStore, type TrackLaneId } from "../../state/store";
import { Arrangement } from "../Arrangement/Arrangement";
import { BasslineTrack } from "../Bassline/BasslineTrack";
import { DrumsTrack } from "../Drums/DrumsTrack";
import { MelodyTrack } from "../Melody/MelodyTrack";
import { DEFAULT_PX_PER_BEAT, LANE_GUTTER_PX, fitPxPerBeat, laneTotalBeats, nextZoom } from "../Melody/timelineLayout";
import { Progression } from "../Progression/Progression";
import { useSpeller } from "../hooks";

/** Painel inferior de 5 pistas reordenáveis com Scroll & Zoom Locked e agulha contínua. */
export function Dock() {
  const song = useStore((s) => s.song);
  const selectedItem = useStore((s) => s.selectedItem);
  const block = useStore((s) => selectBlock(s));
  const trackOrder = useStore((s) => s.trackOrder);
  const timelineZoom = useStore((s) => s.timelineZoom);
  const melodyVisible = useStore((s) => s.melodyVisible);
  const drumsVisible = useStore((s) => s.drumsVisible);
  const basslineVisible = useStore((s) => s.basslineVisible);
  const timelineFit = useStore((s) => s.timelineFit);
  const dockPanels = useStore((s) => s.dockPanels);
  const editEnding = useStore((s) => s.editEnding);
  const playing = useStore((s) => s.playing);
  const loop = useStore((s) => s.loop);
  const playScope = useStore((s) => s.playScope);
  const region = useStore(useShallow((s) => (s.playScope === "region" ? selectRegion(s) : null)));
  const {
    setDock,
    setTrackOrder,
    setTimelineZoom,
    setMelodyVisible,
    setDrumsVisible,
    setBasslineVisible,
    setTimelineFit,
    setDockPanel,
    toggleDockPanel,
  } = useStore.getState();

  const [viewportWidth, setViewportWidth] = useState(0);
  const [dockHeight, setDockHeight] = useState<number | null>(null);
  const [focusMelody, setFocusMelody] = useState(false);

  const pxPerBeat = timelineZoom || DEFAULT_PX_PER_BEAT;
  const anyExpanded =
    (!focusMelody && dockPanels.arrangement) ||
    (melodyVisible && dockPanels.melody) ||
    (!focusMelody && dockPanels.progression) ||
    (!focusMelody && drumsVisible && dockPanels.drums) ||
    (!focusMelody && basslineVisible && dockPanels.bassline);
  const appliedHeight = anyExpanded ? dockHeight : null;

  const dockRef = useRef<HTMLDivElement>(null);
  const arrangementScrollRef = useRef<HTMLDivElement | null>(null);
  const melodyScrollRef = useRef<HTMLDivElement | null>(null);
  const chordScrollRef = useRef<HTMLDivElement | null>(null);
  const drumsScrollRef = useRef<HTMLDivElement | null>(null);
  const basslineScrollRef = useRef<HTMLDivElement | null>(null);

  const melodyNeedleRef = useRef<HTMLDivElement | null>(null);
  const chordNeedleRef = useRef<HTMLDivElement | null>(null);
  const drumsNeedleRef = useRef<HTMLDivElement | null>(null);
  const basslineNeedleRef = useRef<HTMLDivElement | null>(null);

  const syncingRef = useRef(false);
  const programmaticScrollRef = useRef<Partial<Record<TrackLaneId, number>>>({});
  const resizeRef = useRef<{ y0: number; h0: number; pointerId: number; el: HTMLElement } | null>(null);

  const scrollRefs: Record<TrackLaneId, React.RefObject<HTMLDivElement | null>> = {
    arrangement: arrangementScrollRef,
    melody: melodyScrollRef,
    chords: chordScrollRef,
    drums: drumsScrollRef,
    bassline: basslineScrollRef,
  };

  const meter = block ? blockMeter(song, block) : song.meter;
  const totalBeats = block ? laneTotalBeats(block, meter, editEnding) : meter[0] * 4;
  const cut = block && editEnding ? endingCut(block, meter) : 0;
  const hasAxisLane =
    (melodyVisible && dockPanels.melody) ||
    (!focusMelody && drumsVisible && dockPanels.drums) ||
    (!focusMelody && basslineVisible && dockPanels.bassline);
  const gutterPx = hasAxisLane ? LANE_GUTTER_PX : 0;
  const effectivePxPerBeat = fitPxPerBeat(pxPerBeat, totalBeats, viewportWidth, gutterPx, timelineFit);
  const isFitted = timelineFit && effectivePxPerBeat < pxPerBeat;

  const handleZoom = (dir: -1 | 1) => {
    if (timelineFit) setTimelineFit(false);
    setTimelineZoom(nextZoom(pxPerBeat, dir));
  };

  useEffect(() => {
    const el = dockRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      const s = useStore.getState();
      if (s.timelineFit) s.setTimelineFit(false);
      s.setTimelineZoom(nextZoom(s.timelineZoom || DEFAULT_PX_PER_BEAT, e.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useLayoutEffect(() => {
    const measure = () => {
      const melW = melodyVisible && dockPanels.melody ? (melodyScrollRef.current?.clientWidth ?? 0) : 0;
      const drmW = !focusMelody && drumsVisible && dockPanels.drums ? (drumsScrollRef.current?.clientWidth ?? 0) : 0;
      const basW = !focusMelody && basslineVisible && dockPanels.bassline ? (basslineScrollRef.current?.clientWidth ?? 0) : 0;
      const chW = !focusMelody && dockPanels.progression ? (chordScrollRef.current?.clientWidth ?? 0) : 0;
      const arrW = !focusMelody && dockPanels.arrangement ? (arrangementScrollRef.current?.clientWidth ?? 0) : 0;
      const next = melW || drmW || basW || chW || arrW;
      if (next > 0) setViewportWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) {
      if (arrangementScrollRef.current) ro.observe(arrangementScrollRef.current);
      if (melodyScrollRef.current) ro.observe(melodyScrollRef.current);
      if (chordScrollRef.current) ro.observe(chordScrollRef.current);
      if (drumsScrollRef.current) ro.observe(drumsScrollRef.current);
      if (basslineScrollRef.current) ro.observe(basslineScrollRef.current);
      if (dockRef.current) ro.observe(dockRef.current);
    }
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [
    trackOrder,
    dockPanels.arrangement,
    dockPanels.melody,
    dockPanels.progression,
    dockPanels.drums,
    dockPanels.bassline,
    melodyVisible,
    drumsVisible,
    basslineVisible,
    focusMelody,
    timelineFit,
  ]);

  useEffect(() => {
    if (!isFitted) return;
    for (const el of [
      arrangementScrollRef.current,
      melodyScrollRef.current,
      chordScrollRef.current,
      drumsScrollRef.current,
      basslineScrollRef.current,
    ]) {
      if (el) el.scrollLeft = 0;
    }
  }, [isFitted, effectivePxPerBeat, totalBeats]);

  const syncScroll = (source: TrackLaneId, scrollLeft: number) => {
    if (syncingRef.current) return;
    const expected = programmaticScrollRef.current[source];
    if (expected !== undefined && Math.abs(scrollLeft - expected) <= 2) {
      delete programmaticScrollRef.current[source];
      return;
    }
    delete programmaticScrollRef.current[source];

    syncingRef.current = true;
    try {
      const timeLaneIds: TrackLaneId[] = ["melody", "chords", "drums", "bassline"];
      const sourceEl = scrollRefs[source].current;
      const sourceMax = sourceEl ? Math.max(0, sourceEl.scrollWidth - sourceEl.clientWidth) : 0;

      const applyTargetScroll = (id: TrackLaneId, target: HTMLDivElement, desired: number) => {
        if (Math.abs(target.scrollLeft - desired) < 1) return;
        const prev = target.scrollLeft;
        target.scrollLeft = desired;
        const clamped = target.scrollLeft;
        if (Math.abs(clamped - prev) >= 1) programmaticScrollRef.current[id] = clamped;
        else delete programmaticScrollRef.current[id];
      };

      if (source === "arrangement") {
        const arrRatio = sourceMax > 0 ? Math.max(0, Math.min(1, scrollLeft / sourceMax)) : 0;
        const firstLane = timeLaneIds.map((id) => scrollRefs[id].current).find((el) => !!el);
        const laneMax = firstLane ? Math.max(0, firstLane.scrollWidth - firstLane.clientWidth) : 0;
        const targetScroll = laneMax > 0 && sourceMax > 0 ? Math.round(arrRatio * laneMax) : scrollLeft;
        for (const id of timeLaneIds) {
          const target = scrollRefs[id].current;
          if (!target) continue;
          applyTargetScroll(id, target, targetScroll);
        }
      } else {
        for (const id of timeLaneIds) {
          if (id === source) continue;
          const target = scrollRefs[id].current;
          if (!target) continue;
          applyTargetScroll(id, target, scrollLeft);
        }
        const arrEl = arrangementScrollRef.current;
        if (arrEl) {
          const arrMax = Math.max(0, arrEl.scrollWidth - arrEl.clientWidth);
          if (arrMax > 0) {
            const rawDesired =
              sourceMax > 0
                ? Math.round(Math.max(0, Math.min(1, scrollLeft / sourceMax)) * arrMax)
                : scrollLeft;
            const desired = Math.max(0, Math.min(arrMax, rawDesired));
            applyTargetScroll("arrangement", arrEl, desired);
          } else {
            delete programmaticScrollRef.current.arrangement;
          }
        }
      }
    } finally {
      syncingRef.current = false;
    }
  };

  const expanded = useMemo(() => {
    if (!playing) return null;
    if (region) return expandRegion(song, selectedItem, region.from, region.to);
    const only = playScope === "block" ? [selectedItem] : undefined;
    return expandArrangement(song, only);
  }, [playing, region, song, selectedItem, playScope]);

  // Agulha vertical contínua em 60fps cruzando Melodia, Acordes, Bateria e Bassline.
  useEffect(() => {
    const allNeedles = () => [
      melodyNeedleRef.current,
      chordNeedleRef.current,
      drumsNeedleRef.current,
      basslineNeedleRef.current,
    ];
    const hideNeedles = () => {
      for (const el of allNeedles()) {
        if (el) el.style.display = "none";
      }
    };
    if (!playing || !expanded || !block || expanded.totalSec <= 0) {
      hideNeedles();
      return;
    }
    let raf = 0;
    const tick = () => {
      const snap = getPlaybackTime();
      let show = false;
      let x = 0;
      if (snap) {
        let elapsed = snap.seconds - snap.offset;
        if (loop && elapsed >= 0) elapsed = elapsed % expanded.totalSec;
        if (elapsed >= 0) {
          const pos = playbackBeatAtSec(expanded, elapsed);
          const matchEnding = editEnding ? !!(pos?.inEnding || pos?.melodyInEnding) : !pos?.inEnding;
          if (pos && (pos.itemIndex === selectedItem || pos.blockId === block.id) && matchEnding) {
            const relBeat = editEnding ? pos.blockBeat - cut : pos.blockBeat;
            if (relBeat >= -1e-6) {
              show = true;
              x = Math.max(0, relBeat) * effectivePxPerBeat;
            }
          }
        }
      }
      for (const el of allNeedles()) {
        if (!el) continue;
        if (show) {
          el.style.display = "block";
          el.style.transform = `translateX(${x}px)`;
        } else {
          el.style.display = "none";
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      hideNeedles();
    };
  }, [playing, expanded, block, loop, selectedItem, editEnding, cut, effectivePxPerBeat]);

  const finishResize = () => {
    const r = resizeRef.current;
    if (!r) return;
    resizeRef.current = null;
    if (r.el.hasPointerCapture?.(r.pointerId)) r.el.releasePointerCapture(r.pointerId);
  };

  const globalZoomControls = (
    <div className="zoom-controls" role="group" aria-label="Zoom global">
      <button
        type="button"
        className="icon-btn tiny"
        onClick={() => handleZoom(-1)}
        aria-label="Diminuir zoom global"
        title="Diminuir zoom horizontal (Ctrl+-)"
      >
        −
      </button>
      <span className="mono muted small" title="Escala horizontal global em pixels por tempo">
        {Math.round(effectivePxPerBeat)}px
      </span>
      <button
        type="button"
        className="icon-btn tiny"
        onClick={() => handleZoom(1)}
        aria-label="Aumentar zoom global"
        title="Aumentar zoom horizontal (Ctrl++)"
      >
        +
      </button>
    </div>
  );

  const arrangementExtra = (
    <div className="dock-controls">
      <label
        className="check small"
        title="Ajusta automaticamente todas as pistas à área visível quando excederem o tamanho do painel, sem rolagem horizontal"
      >
        <input
          type="checkbox"
          checked={timelineFit}
          onChange={(e) => setTimelineFit(e.target.checked)}
        />
        Ajustar na área visível
      </label>
      {globalZoomControls}
      <button
        type="button"
        className={`btn small ${melodyVisible ? "primary" : ""}`}
        aria-pressed={melodyVisible}
        onClick={() => {
          const next = !melodyVisible;
          setMelodyVisible(next);
          if (next) setDockPanel("melody", true);
          else setFocusMelody(false);
        }}
        title="Mostrar ou ocultar a pista de melodia"
      >
        🎵 Melodia
      </button>
      <button
        type="button"
        className={`btn small ${drumsVisible ? "primary" : ""}`}
        aria-pressed={drumsVisible}
        onClick={() => {
          const next = !drumsVisible;
          setDrumsVisible(next);
          if (next) setDockPanel("drums", true);
        }}
        title="Mostrar ou ocultar a pista de bateria"
      >
        🥁 Bateria
      </button>
      <button
        type="button"
        className={`btn small ${basslineVisible ? "primary" : ""}`}
        aria-pressed={basslineVisible}
        onClick={() => {
          const next = !basslineVisible;
          setBasslineVisible(next);
          if (next) setDockPanel("bassline", true);
        }}
        title="Mostrar ou ocultar a pista de bassline"
      >
        🎸 Bassline
      </button>
      <button
        type="button"
        className="btn small dock-toggle"
        onClick={() => setDock("compact")}
        title="Compactar: mostra só o acompanhamento, por cima da roda"
      >
        ▾ Compactar
      </button>
    </div>
  );

  const isTrackVisible = (id: TrackLaneId): boolean => {
    switch (id) {
      case "arrangement":
      case "chords":
        return !focusMelody;
      case "melody":
        return melodyVisible;
      case "drums":
        return !focusMelody && drumsVisible;
      case "bassline":
        return !focusMelody && basslineVisible;
    }
  };

  const visibleOrder = trackOrder.filter(isTrackVisible);

  const moveVisibleTrack = (id: TrackLaneId, dir: -1 | 1) => {
    const visibleIdx = visibleOrder.indexOf(id);
    const neighborId = visibleOrder[visibleIdx + dir];
    if (visibleIdx < 0 || !neighborId) return;
    const idxA = trackOrder.indexOf(id);
    const idxB = trackOrder.indexOf(neighborId);
    if (idxA < 0 || idxB < 0) return;
    const nextOrder = [...trackOrder];
    nextOrder[idxA] = neighborId;
    nextOrder[idxB] = id;
    setTrackOrder(nextOrder);
  };

  const renderTrack = (id: TrackLaneId) => {
    if (!isTrackVisible(id)) return null;
    const visibleIdx = visibleOrder.indexOf(id);
    const canMoveUp = visibleIdx > 0;
    const canMoveDown = visibleIdx >= 0 && visibleIdx < visibleOrder.length - 1;
    const onMoveUp = () => moveVisibleTrack(id, -1);
    const onMoveDown = () => moveVisibleTrack(id, 1);

    switch (id) {
      case "arrangement":
        return (
          <Arrangement
            key="arrangement"
            pxPerBeat={effectivePxPerBeat}
            basePxPerBeat={pxPerBeat}
            timelineFit={timelineFit}
            leftGutter={hasAxisLane}
            scrollRef={arrangementScrollRef}
            onScrollSync={(x) => syncScroll("arrangement", x)}
            collapsed={!dockPanels.arrangement}
            onToggleCollapse={() => toggleDockPanel("arrangement")}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
            extra={arrangementExtra}
          />
        );
      case "melody":
        return (
          <MelodyTrack
            key="melody"
            pxPerBeat={effectivePxPerBeat}
            totalBeats={totalBeats}
            scrollRef={melodyScrollRef}
            onScrollSync={(x) => syncScroll("melody", x)}
            needleRef={melodyNeedleRef}
            onZoomOut={() => handleZoom(-1)}
            onZoomIn={() => handleZoom(1)}
            focusMelody={focusMelody}
            onToggleFocusMelody={() =>
              setFocusMelody((f) => {
                const next = !f;
                if (next) setDockPanel("melody", true);
                return next;
              })
            }
            collapsed={!dockPanels.melody}
            onToggleCollapse={() => {
              if (focusMelody) setFocusMelody(false);
              toggleDockPanel("melody");
            }}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
          />
        );
      case "chords":
        return (
          <Progression
            key="chords"
            pxPerBeat={effectivePxPerBeat}
            totalBeats={totalBeats}
            leftGutter={hasAxisLane}
            scrollRef={chordScrollRef}
            onScrollSync={(x) => syncScroll("chords", x)}
            needleRef={chordNeedleRef}
            onZoomOut={() => handleZoom(-1)}
            onZoomIn={() => handleZoom(1)}
            collapsed={!dockPanels.progression}
            onToggleCollapse={() => toggleDockPanel("progression")}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
          />
        );
      case "drums":
        return (
          <DrumsTrack
            key="drums"
            pxPerBeat={effectivePxPerBeat}
            totalBeats={totalBeats}
            scrollRef={drumsScrollRef}
            onScrollSync={(x) => syncScroll("drums", x)}
            needleRef={drumsNeedleRef}
            onZoomOut={() => handleZoom(-1)}
            onZoomIn={() => handleZoom(1)}
            collapsed={!dockPanels.drums}
            onToggleCollapse={() => toggleDockPanel("drums")}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
          />
        );
      case "bassline":
        return (
          <BasslineTrack
            key="bassline"
            pxPerBeat={effectivePxPerBeat}
            totalBeats={totalBeats}
            scrollRef={basslineScrollRef}
            onScrollSync={(x) => syncScroll("bassline", x)}
            needleRef={basslineNeedleRef}
            onZoomOut={() => handleZoom(-1)}
            onZoomIn={() => handleZoom(1)}
            collapsed={!dockPanels.bassline}
            onToggleCollapse={() => toggleDockPanel("bassline")}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
          />
        );
    }
  };

  return (
    <div
      ref={dockRef}
      className={`dock ${appliedHeight !== null ? "resized" : ""} ${focusMelody ? "focus-melody" : ""} ${isFitted ? "timeline-fit" : ""}`}
      style={appliedHeight !== null ? { height: `${appliedHeight}px` } : undefined}
      role="region"
      aria-label="Arranjo, melodia, progressão, bateria e bassline"
    >
      <div
        className="dock-resizer"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Redimensionar painel inferior"
        title="Arraste para ajustar a altura do painel inferior (duplo clique restaura)"
        onDoubleClick={() => setDockHeight(null)}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          const h0 = dockRef.current?.getBoundingClientRect().height ?? 320;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          resizeRef.current = { y0: e.clientY, h0, pointerId: e.pointerId, el: e.currentTarget };
        }}
        onPointerMove={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          const maxH = Math.max(260, (typeof window !== "undefined" ? window.innerHeight : 900) - 240);
          const next = Math.max(220, Math.min(maxH, Math.round(r.h0 + (r.y0 - e.clientY))));
          setDockHeight(next);
        }}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onLostPointerCapture={finishResize}
      />

      {focusMelody && (
        <div className="dock-focus-bar small">
          <span className="muted">Foco na melodia (demais pistas ocultas)</span>
          <label
            className="check small"
            title="Ajusta automaticamente as pistas à área visível quando excederem o tamanho do painel, sem rolagem horizontal"
          >
            <input
              type="checkbox"
              checked={timelineFit}
              onChange={(e) => setTimelineFit(e.target.checked)}
            />
            Ajustar na área visível
          </label>
          {globalZoomControls}
          <button type="button" className="btn small" onClick={() => setFocusMelody(false)}>
            ⤡ Mostrar Pistas
          </button>
          <button
            type="button"
            className="btn small dock-toggle"
            onClick={() => setDock("compact")}
            title="Compactar: mostra só o acompanhamento, por cima da roda"
          >
            ▾ Compactar
          </button>
        </div>
      )}

      {trackOrder.map((id) => renderTrack(id))}
    </div>
  );
}

/**
 * Painel inferior compacto, sobreposto à roda: blocos do arranjo e acordes do bloco em foco
 * (o que está tocando; parado, o selecionado), para acompanhar a reprodução.
 */
export function MiniDock() {
  const song = useStore((s) => s.song);
  const playhead = useStore((s) => s.playhead);
  const selectedItem = useStore((s) => s.selectedItem);
  const selectedChord = useStore((s) => s.selectedChord);
  const playScope = useStore((s) => s.playScope);
  const { setDock, selectItem, selectChord, setEditEnding } = useStore.getState();
  const spell = useSpeller();
  const { entries } = arrangementLayout(song);

  const focusIdx = playhead?.itemIndex ?? selectedItem;
  const focusItem = song.arrangement[focusIdx];
  const block = focusItem && song.blocks[focusItem.blockId];
  // Mesma regra da progressão: o índice do acorde tocando refere-se à casa 2 quando o evento é dela.
  const inEnding = useMemo(() => {
    if (!playhead || playScope === "region") return false;
    return !!expandArrangement(song, playScope === "block" ? [selectedItem] : undefined).events[playhead.eventIndex]?.inEnding;
  }, [playhead, playScope, song, selectedItem]);
  const chords = (inEnding ? block?.ending : block?.chords) ?? [];
  const playingChord = playhead && playhead.itemIndex === focusIdx ? playhead.chordIndex : -1;

  return (
    <div className="mini-dock" role="region" aria-label="Acompanhamento">
      <div className="mini-row mini-blocks" role="group" aria-label="Blocos do arranjo">
        {entries.map(({ item, i, block: b, bars }) =>
          b ? (
            <button
              key={item.id}
              className={`mini-block ${i === selectedItem ? "selected" : ""} ${playhead?.itemIndex === i ? "playing" : ""}`}
              style={{ "--block": b.color, flexGrow: Math.max(1, bars) } as React.CSSProperties}
              onClick={() => selectItem(i)}
              aria-current={playhead?.itemIndex === i ? "true" : undefined}
              title={`${b.name} ×${item.repeat}`}
            >
              {b.name}
              {item.repeat > 1 && <span className="mono"> ×{item.repeat}</span>}
            </button>
          ) : null,
        )}
        <button className="btn small dock-toggle" onClick={() => setDock("full")} title="Mostrar arranjo e progressão completos">
          ▴ Expandir
        </button>
      </div>
      <div className="mini-row mini-chords" role="group" aria-label={block ? `Acordes de “${block.name}”${inEnding ? " (casa 2)" : ""}` : "Acordes"}>
        {block && inEnding && <span className="mini-tag small">casa 2</span>}
        {chords.map((c, i) => {
          const rest = isRest(c);
          return (
            <button
              key={c.id}
              className={`mini-chord ${rest ? "rest" : ""} ${i === playingChord ? "playing" : ""} ${c.id === selectedChord && focusIdx === selectedItem ? "selected" : ""}`}
              style={{ flexGrow: c.duration }}
              aria-current={i === playingChord ? "true" : undefined}
              onClick={() => {
                if (focusIdx !== selectedItem) selectItem(focusIdx);
                // Acorde da casa 2: a progressão passa a editar a casa 2 (senão o id não estaria na lista editada).
                if (useStore.getState().editEnding !== inEnding) setEditEnding(inEnding);
                selectChord(c.id);
              }}
            >
              {rest ? "N.C." : chordSymbol(c, spell)}
            </button>
          );
        })}
        {!chords.length && (
          <span className="muted small">
            {block?.melody?.length ? "Só melodia neste bloco — clique na roda para adicionar acordes." : "Bloco vazio — clique na roda para adicionar acordes."}
          </span>
        )}
      </div>
    </div>
  );
}
