"""
SymbolicValidator: Post-generation music theory audit and validation of
a `midigpt.Score` against its `TheoreticalPlan` and `music-composition` rules.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Dict, List, Optional, Set, Tuple

from midigpt import Bar, Note, Score, Track

from music_ai_module.generative_engine.controls_mapper import role_for_program
from music_ai_module.schemas import TheoreticalPlan, TrackRole, ValidationReport
from music_ai_module.symbolic_engine.llm_planner import parse_chord_symbol

_RELAXED_ADHERENCE_GENRES = (
    "jazz",
    "bossa",
    "lofi",
    "lo-fi",
    "neo-soul",
    "blues",
    "swing",
    "fusion",
)


def _genre_adherence_threshold(genre: str) -> float:
    g = (genre or "pop").strip().lower()
    if any(tok in g for tok in _RELAXED_ADHERENCE_GENRES):
        return 0.72
    return 0.78


def _cluster_bar_onsets(bar: Bar, resolution: int) -> List[Tuple[int, List[Note]]]:
    """
    Group notes in a bar into chronological onset clusters using a humanization
    tolerance (~1/16th of a beat, min 20 ticks) instead of coarse fixed `// 60` buckets.
    """
    if not bar.notes:
        return []
    tol = max(20, int(resolution) // 16)
    ordered = sorted(bar.notes, key=lambda n: (int(n.onset_ticks), int(n.pitch)))
    clusters: List[Tuple[int, List[Note]]] = []
    cur_start = int(ordered[0].onset_ticks)
    cur_notes: List[Note] = [ordered[0]]
    for note in ordered[1:]:
        onset = int(note.onset_ticks)
        if onset - cur_start <= tol:
            cur_notes.append(note)
        else:
            clusters.append((cur_start, cur_notes))
            cur_start = onset
            cur_notes = [note]
    clusters.append((cur_start, cur_notes))
    return clusters


def _extract_chord_slices(track: Track, resolution: int = 480) -> List[List[int]]:
    """
    Extract chronologically ordered chord pitch lists from a melodic/harmonic track.
    """
    slices: List[List[int]] = []
    for bar in track.bars:
        for _, notes in _cluster_bar_onsets(bar, resolution):
            pitches = sorted({int(n.pitch) for n in notes})
            if len(pitches) >= 2:
                slices.append(pitches)
    return slices


def _compute_voice_leading_score(
    melodic_tracks: List[Track],
    resolution: int = 480,
) -> Tuple[float, float]:
    """
    Evaluate voice-leading smoothness across ALL melodic tracks:
    - Chordal smoothness across consecutive harmonic slices on polyphonic tracks
    - Monophonic contour smoothness on single-line tracks (melody / bass)
    Returns `(voice_leading_score in [0.0, 1.0], average_semitone_leap)`.
    """
    chord_leaps: List[float] = []
    melodic_leaps: List[float] = []

    for track in melodic_tracks:
        slices = _extract_chord_slices(track, resolution=resolution)
        if len(slices) >= 2:
            for prev_c, curr_c in zip(slices, slices[1:]):
                if len(prev_c) == len(curr_c):
                    leap = sum(abs(a - b) for a, b in zip(prev_c, curr_c)) / len(curr_c)
                else:
                    leap = sum(min(abs(a - b) for b in prev_c) for a in curr_c) / len(curr_c)
                chord_leaps.append(leap)
            continue

        all_pitches: List[int] = []
        for bar in track.bars:
            for note in sorted(bar.notes, key=lambda n: (n.onset_ticks, n.pitch)):
                all_pitches.append(int(note.pitch))
        if len(all_pitches) >= 2:
            for a, b in zip(all_pitches, all_pitches[1:]):
                melodic_leaps.append(float(abs(b - a)))

    if not chord_leaps and not melodic_leaps:
        return 1.0, 0.0

    scores: List[Tuple[float, float]] = []
    avg_leaps: List[float] = []
    if chord_leaps:
        avg_c = sum(chord_leaps) / len(chord_leaps)
        c_score = 1.0 if avg_c <= 2.0 else max(0.0, min(1.0, 1.0 - (avg_c - 2.0) / 10.0))
        scores.append((c_score, 0.65 if melodic_leaps else 1.0))
        avg_leaps.append(avg_c)
    if melodic_leaps:
        avg_m = sum(melodic_leaps) / len(melodic_leaps)
        m_score = 1.0 if avg_m <= 3.0 else max(0.0, min(1.0, 1.0 - (avg_m - 3.0) / 12.0))
        scores.append((m_score, 0.35 if chord_leaps else 1.0))
        avg_leaps.append(avg_m)

    total_w = sum(w for _, w in scores)
    combined_score = sum(s * w for s, w in scores) / total_w
    avg_leap = sum(avg_leaps) / len(avg_leaps)
    return round(combined_score, 4), round(avg_leap, 3)


def _audit_drum_track(
    track: Track,
    expected_bars: int,
    groove_style: str,
    resolution: int,
) -> Tuple[float, List[int], bool, bool]:
    """
    Audit a drum track for bar population, physical 4-limb polyphony (<= 4 per onset),
    and rhythmic pulse / backbeat presence.
    """
    empty_bars: List[int] = []
    poly_violations = 0
    total_notes = 0
    unique_pitches: Set[int] = set()
    beat_positions_per_bar: List[int] = []

    bars_to_check = max(1, min(expected_bars, len(track.bars))) if track.bars else 0
    for b_idx in range(expected_bars):
        if b_idx >= len(track.bars) or len(track.bars[b_idx].notes) == 0:
            empty_bars.append(b_idx)
            continue
        bar = track.bars[b_idx]
        clusters = _cluster_bar_onsets(bar, resolution)
        beat_positions_per_bar.append(len(clusters))
        for _, notes in clusters:
            if len(notes) > 4:
                poly_violations += 1
        for n in bar.notes:
            total_notes += 1
            unique_pitches.add(int(n.pitch))

    if total_notes == 0 or bars_to_check == 0:
        return 0.0, list(range(expected_bars)), False, True

    score = 1.0
    pop_ratio = 1.0 - (len(empty_bars) / max(1, expected_bars))
    score *= pop_ratio

    has_poly_violation = poly_violations > 0
    if has_poly_violation:
        score = max(0.0, score - 0.35)

    avg_clusters = sum(beat_positions_per_bar) / max(1, len(beat_positions_per_bar))
    lacks_pulse = avg_clusters < 2.0 or len(unique_pitches) < 2
    if lacks_pulse:
        score = max(0.0, score - 0.25)

    return round(max(0.0, min(1.0, score)), 4), empty_bars, has_poly_violation, lacks_pulse


class SymbolicValidator:
    """
    Validates generated or primer `midigpt.Score` objects against a `TheoreticalPlan`.
    """

    OUT_OF_SCALE_BAR_THRESHOLD: float = 0.35

    @staticmethod
    def validate_score(
        score: Score,
        plan: TheoreticalPlan,
        track_roles: Optional[List[TrackRole]] = None,
        target_roles: Optional[List[TrackRole]] = None,
        groove_style: Optional[str] = None,
    ) -> ValidationReport:
        """
        Multi-dimensional post-generation critic auditing melodic, harmonic, bass, and drum
        tracks against `plan` (`scale_pitches`, `chord_progression_per_bar`, `total_bars`)
        and `music-composition` skill heuristics.
        """
        resolution = int(getattr(score, "resolution", 480) or 480)
        expected_bars = max(1, int(plan.total_bars))
        eff_groove = (groove_style or plan.groove_style or "straight").strip().lower()
        adherence_threshold = _genre_adherence_threshold(plan.genre)

        scale_pcs: Set[int] = {int(p) % 12 for p in plan.scale_pitches}
        chord_pcs_by_bar: Dict[int, Set[int]] = {}
        allowed_pcs_by_bar: Dict[int, Set[int]] = {}
        for b_idx in range(expected_bars):
            c_pcs: Set[int] = set()
            if plan.chord_progression_per_bar:
                sym = plan.chord_progression_per_bar[b_idx % len(plan.chord_progression_per_bar)]
                try:
                    root_pc, intervals, bass_pc = parse_chord_symbol(sym)
                    c_pcs = {(int(root_pc) + int(iv)) % 12 for iv in intervals} | {
                        int(bass_pc) % 12
                    }
                except Exception:
                    c_pcs = set()
            chord_pcs_by_bar[b_idx] = c_pcs
            allowed_pcs_by_bar[b_idx] = scale_pcs | c_pcs

        resolved_roles: List[TrackRole] = []
        for idx, track in enumerate(score.tracks):
            if track_roles is not None and idx < len(track_roles):
                resolved_roles.append(track_roles[idx])
            else:
                resolved_roles.append(
                    role_for_program(
                        int(getattr(track, "instrument", 0)),
                        getattr(track, "track_type", "melodic"),
                    )
                )

        melodic_entries: List[Tuple[TrackRole, Track]] = []
        drum_entries: List[Tuple[TrackRole, Track]] = []
        for role, track in zip(resolved_roles, score.tracks):
            if role == TrackRole.DRUMS or getattr(track, "track_type", "melodic") == "drum":
                drum_entries.append((TrackRole.DRUMS, track))
            else:
                melodic_entries.append((role, track))

        if not melodic_entries and not drum_entries:
            return ValidationReport(
                is_valid=False,
                scale_adherence=0.0,
                voice_leading_score=0.0,
                overall_score=0.0,
                out_of_scale_bars=[],
                failed_bars=list(range(expected_bars)),
                failed_roles=list(target_roles or []),
                warnings=["Score contains no tracks or notes to validate."],
                suggestions=["Ensure at least one target track is populated before validation."],
            )

        warnings: List[str] = []
        suggestions: List[str] = []
        failed_bars_set: Set[int] = set()
        failed_roles_set: Set[TrackRole] = set()
        role_scores: Dict[str, List[float]] = defaultdict(list)

        # 1. Audit drum tracks
        for _, d_track in drum_entries:
            d_score, d_empty, d_poly, d_no_pulse = _audit_drum_track(
                d_track, expected_bars, eff_groove, resolution
            )
            role_scores[TrackRole.DRUMS.value].append(d_score)
            if d_empty:
                failed_bars_set.update(d_empty)
                failed_roles_set.add(TrackRole.DRUMS)
                warnings.append(f"Drums track has silent bars: {d_empty}.")
                suggestions.append(
                    f"Inpaint bars {d_empty} on drums or increase drum density."
                )
            if d_poly:
                failed_roles_set.add(TrackRole.DRUMS)
                warnings.append(
                    "Drums track exceeds physical 4-limb polyphony (>4 simultaneous hits)."
                )
                suggestions.append("Lower drums polyphony cap to <= 4.")
            if d_no_pulse:
                warnings.append("Drums track lacks rhythmic pulse/backbeat variety.")
                if d_score < 0.60:
                    failed_roles_set.add(TrackRole.DRUMS)
                    suggestions.append("Increase drums density or remix groove for clearer backbeat.")

        # 2. Only drum tracks present
        melodic_tracks = [t for _, t in melodic_entries]
        if not melodic_tracks:
            drum_scores = role_scores.get(TrackRole.DRUMS.value, [0.0])
            mean_drum = sum(drum_scores) / len(drum_scores)
            missing_targets = [
                r for r in (target_roles or []) if r not in set(resolved_roles)
            ]
            for mr in missing_targets:
                failed_roles_set.add(mr)
                warnings.append(f"Target track '{mr.value}' is missing from score.")
            is_valid = len(failed_roles_set) == 0 and mean_drum >= 0.60
            return ValidationReport(
                is_valid=is_valid,
                scale_adherence=1.0,
                voice_leading_score=1.0,
                overall_score=round(mean_drum, 4),
                out_of_scale_bars=[],
                failed_bars=sorted(failed_bars_set),
                failed_roles=sorted(failed_roles_set, key=lambda r: r.value),
                warnings=warnings or ["Only drum tracks present; harmonic scale validation skipped."],
                suggestions=suggestions,
                metrics_by_role={k: round(sum(v) / len(v), 4) for k, v in role_scores.items()},
            )

        # 3. Audit melodic/harmonic tracks per (role, bar)
        total_weight = 0.0
        in_scale_weight = 0.0
        bar_total_weight: Dict[int, float] = defaultdict(float)
        bar_out_weight: Dict[int, float] = defaultdict(float)

        for role, track in melodic_entries:
            trk_weight = 0.0
            trk_in_weight = 0.0
            trk_pitches: List[int] = []
            trk_empty_bars: List[int] = []
            bass_in_range_count = 0
            bass_chord_aligned = 0

            num_bars = max(expected_bars, len(track.bars))
            for bar_idx in range(num_bars):
                bar_notes = track.bars[bar_idx].notes if bar_idx < len(track.bars) else []
                if bar_idx < expected_bars and len(bar_notes) == 0:
                    trk_empty_bars.append(bar_idx)

                allowed_pcs = allowed_pcs_by_bar.get(
                    bar_idx % expected_bars, scale_pcs
                )
                bar_chord_pcs = chord_pcs_by_bar.get(bar_idx % expected_bars, set())

                for note in bar_notes:
                    weight = float(max(1, int(note.duration_ticks)))
                    pitch = int(note.pitch)
                    pc = pitch % 12
                    trk_pitches.append(pitch)

                    total_weight += weight
                    trk_weight += weight
                    bar_total_weight[bar_idx] += weight

                    if pc in allowed_pcs:
                        in_scale_weight += weight
                        trk_in_weight += weight
                    else:
                        bar_out_weight[bar_idx] += weight

                    if role == TrackRole.BASS:
                        if 24 <= pitch <= 64:
                            bass_in_range_count += 1
                        if pc in (bar_chord_pcs or allowed_pcs):
                            bass_chord_aligned += 1

            if trk_weight <= 0.0:
                role_scores[role.value].append(0.0)
                failed_roles_set.add(role)
                failed_bars_set.update(range(expected_bars))
                warnings.append(f"Track '{role.value}' generated zero notes.")
                suggestions.append(
                    f"Regenerate '{role.value}' or lower silence_proportion / check pitch_mask."
                )
                continue

            trk_adherence = trk_in_weight / trk_weight
            trk_score = trk_adherence

            # Bass tessitura & harmonic root/chord alignment (base score before penalties)
            if role == TrackRole.BASS and trk_pitches:
                range_ratio = bass_in_range_count / len(trk_pitches)
                chord_ratio = bass_chord_aligned / len(trk_pitches)
                trk_score = 0.55 * trk_adherence + 0.25 * range_ratio + 0.20 * chord_ratio
                if range_ratio < 0.75:
                    warnings.append(
                        f"Bass notes stray outside standard register 24-64 ({range_ratio:.0%} in range)."
                    )
                    if range_ratio < 0.50:
                        failed_roles_set.add(TrackRole.BASS)
                        suggestions.append("Constrain bass register to MIDI 28-55.")

            # Silent bar rules: CHORDS, PAD, BASS must be populated on every bar
            if trk_empty_bars and role in (TrackRole.CHORDS, TrackRole.PAD, TrackRole.BASS):
                failed_bars_set.update(trk_empty_bars)
                failed_roles_set.add(role)
                pop_ratio = 1.0 - (len(trk_empty_bars) / max(1, expected_bars))
                trk_score *= max(0.25, pop_ratio)
                warnings.append(
                    f"Track '{role.value}' has silent bars {trk_empty_bars}."
                )
                suggestions.append(
                    f"Inpaint silent bars {trk_empty_bars} on '{role.value}'."
                )

            # Anti-monotonia check
            unique_pitches = set(trk_pitches)
            if len(trk_pitches) >= 4 and len(unique_pitches) == 1:
                trk_score *= 0.45
                failed_roles_set.add(role)
                warnings.append(
                    f"Track '{role.value}' is locked on a single repeated pitch ({trk_pitches[0]})."
                )
                suggestions.append(
                    f"Increase temperature or switch harmonic_strictness to 'balanced' for '{role.value}'."
                )
            elif role == TrackRole.MELODY and len(trk_pitches) >= 4 and len(unique_pitches) <= 2:
                trk_score *= 0.70
                warnings.append("Melody has very low pitch variety (<= 2 distinct pitches).")
                suggestions.append("Increase melody density/temperature for stronger melodic contour.")

            if trk_adherence < 0.65:
                failed_roles_set.add(role)

            role_scores[role.value].append(round(max(0.0, min(1.0, trk_score)), 4))

        if total_weight <= 0.0:
            return ValidationReport(
                is_valid=False,
                scale_adherence=0.0,
                voice_leading_score=0.0,
                overall_score=0.0,
                out_of_scale_bars=[],
                failed_bars=sorted(failed_bars_set or set(range(expected_bars))),
                failed_roles=sorted(failed_roles_set or set(resolved_roles), key=lambda r: r.value),
                warnings=warnings or ["Melodic/harmonic tracks contain zero notes."],
                suggestions=suggestions or ["Regenerate tracks with higher density or lower silence_proportion."],
                metrics_by_role={k: round(sum(v) / len(v), 4) for k, v in role_scores.items()},
            )

        scale_adherence = round(in_scale_weight / total_weight, 4)

        out_of_scale_bars: List[int] = []
        for bar_idx in sorted(bar_total_weight):
            b_total = bar_total_weight[bar_idx]
            if b_total > 0.0:
                out_ratio = bar_out_weight[bar_idx] / b_total
                if out_ratio > SymbolicValidator.OUT_OF_SCALE_BAR_THRESHOLD:
                    out_of_scale_bars.append(bar_idx)
                    failed_bars_set.add(bar_idx)

        voice_leading_score, avg_leap = _compute_voice_leading_score(
            melodic_tracks, resolution=resolution
        )

        if out_of_scale_bars:
            warnings.append(
                f"Bars {out_of_scale_bars} exceed 35% out-of-scale notes for "
                f"{plan.tonic_name} {plan.scale_id} ({plan.camelot_key.value}); "
                "recommended for targeted inpainting."
            )
            suggestions.append(
                f"Use 'strict' or 'balanced' harmonic_strictness or inpaint bars {out_of_scale_bars}."
            )
        if scale_adherence < adherence_threshold:
            warnings.append(
                f"Low scale adherence ({scale_adherence:.1%} < {adherence_threshold:.0%}) "
                f"relative to {plan.tonic_name} {plan.scale_id}."
            )
        if voice_leading_score < 0.60:
            warnings.append(
                f"Large average chord/voice leaps ({avg_leap:.2f} semitones; "
                f"voice_leading_score={voice_leading_score:.2f})."
            )
            suggestions.append("Lower temperature or use drop2/close primer to smooth voice leading.")

        max_bars = max((len(t.bars) for t in score.tracks), default=0)
        if max_bars != plan.total_bars:
            warnings.append(
                f"Score bar count ({max_bars}) differs from planned total_bars ({plan.total_bars})."
            )

        if target_roles:
            present_roles = set(resolved_roles)
            for req_role in target_roles:
                if req_role not in present_roles:
                    failed_roles_set.add(req_role)
                    warnings.append(f"Target track '{req_role.value}' is missing from generated score.")
                    suggestions.append(f"Regenerate ensuring '{req_role.value}' is included in target_tracks.")

        metrics_by_role = {
            role_name: round(sum(vals) / len(vals), 4)
            for role_name, vals in role_scores.items()
            if vals
        }
        mean_role_score = (
            sum(metrics_by_role.values()) / len(metrics_by_role)
            if metrics_by_role
            else scale_adherence
        )
        overall_score = round(
            max(
                0.0,
                min(
                    1.0,
                    0.45 * scale_adherence + 0.25 * voice_leading_score + 0.30 * mean_role_score,
                ),
            ),
            4,
        )

        is_valid = (
            len(out_of_scale_bars) == 0
            and scale_adherence >= 0.65
            and len(failed_roles_set) == 0
            and overall_score >= 0.60
        )

        return ValidationReport(
            is_valid=is_valid,
            scale_adherence=scale_adherence,
            voice_leading_score=voice_leading_score,
            out_of_scale_bars=out_of_scale_bars,
            warnings=warnings,
            overall_score=overall_score,
            failed_bars=sorted(failed_bars_set),
            failed_roles=sorted(failed_roles_set, key=lambda r: r.value),
            suggestions=suggestions,
            metrics_by_role=metrics_by_role,
        )
