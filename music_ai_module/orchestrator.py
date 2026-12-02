"""
MusicAIOrchestrator: High-level neuro-symbolic coordinator integrating
Export -> Symbolic Engine (Planner & Primer) -> Generative Engine (MIDI-GPT)
-> Symbolic Validator -> Import Bridge -> GenerationResult.
"""

from __future__ import annotations

import base64
import logging
import os
import tempfile
import time
from typing import List, Optional

from midigpt import Score

from music_ai_module.generative_engine.controls_mapper import (
    ROLE_TO_PROGRAM,
)
from music_ai_module.generative_engine.midi_gpt_wrapper import MidiGPTWrapper
from music_ai_module.generative_engine.model_manager import ModelManager
from music_ai_module.io_bridge.app_exporter import APP_PPQ, AppExporter
from music_ai_module.io_bridge.app_importer import AppImporter
from music_ai_module.schemas import (
    ChordSymbolEvent,
    GeneratedTrack,
    GenerationRequest,
    GenerationResult,
    InpaintRange,
    TheoreticalPlan,
    TrackRole,
    ValidationReport,
)
from music_ai_module.symbolic_engine.llm_planner import LLMPlanner, parse_chord_symbol
from music_ai_module.symbolic_engine.primer_builder import PrimerBuilder
from music_ai_module.symbolic_engine.validator import SymbolicValidator

logger = logging.getLogger(__name__)


class MusicAIOrchestrator:
    """
    Main orchestrator for neuro-symbolic music generation, accompaniment, and inpainting.
    """

    def __init__(
        self,
        model_manager: Optional[ModelManager] = None,
        midi_gpt: Optional[MidiGPTWrapper] = None,
        llm_planner: Optional[LLMPlanner] = None,
        primer_builder: Optional[PrimerBuilder] = None,
        symbolic_validator: Optional[SymbolicValidator] = None,
        app_exporter: Optional[AppExporter] = None,
        app_importer: Optional[AppImporter] = None,
    ) -> None:
        self.model_manager: ModelManager = model_manager or ModelManager.get_instance()
        self.midi_gpt: MidiGPTWrapper = midi_gpt or MidiGPTWrapper(model_manager=self.model_manager)
        self.llm_planner: LLMPlanner = llm_planner or LLMPlanner()
        self.primer_builder: PrimerBuilder = primer_builder or PrimerBuilder()
        self.symbolic_validator: SymbolicValidator = symbolic_validator or SymbolicValidator()
        self.app_exporter: AppExporter = app_exporter or AppExporter()
        self.app_importer: AppImporter = app_importer or AppImporter()

    @staticmethod
    def _score_to_midi_b64(score: Score) -> str:
        """
        Encode a `midigpt.Score` into a Base64 string of standard MIDI file bytes.
        """
        with tempfile.NamedTemporaryFile(suffix=".mid", delete=False) as tmp:
            tmp_path = tmp.name
        try:
            score.to_midi(tmp_path)
            with open(tmp_path, "rb") as f:
                data = f.read()
            return base64.b64encode(data).decode("utf-8")
        finally:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)

    async def create_plan(self, request: GenerationRequest) -> TheoreticalPlan:
        """
        Synthesize the theoretical plan via LLMPlanner enriched with music-composition skill context.
        """
        return await self.llm_planner.create_generation_plan(request)

    async def generate(self, request: GenerationRequest) -> GenerationResult:
        """
        Full neuro-symbolic generation pipeline:
        1. Theoretical plan creation
        2. Score construction with primer score & base64 MIDI
        3. MIDI-GPT accompaniment or inpainting
        4. Post-generation symbolic validation
        5. App tracks import and chord symbol alignment
        6. GenerationResult assembly
        """
        start_time = time.perf_counter()

        try:
            # 1. Theoretical Plan
            plan = await self.llm_planner.create_generation_plan(request)

            # 2. Score construction & Primer
            user_score, user_roles = self.app_exporter.request_to_score(request)

            # Build primer score containing harmonic primer and user context
            try:
                primer_score = self.primer_builder.execute_primer_code(
                    plan.primer_python_code,
                    fallback_request=request,
                    plan=plan,
                )
            except Exception as exc:
                logger.warning("Primer code execution failed (%s); using deterministic primer", exc)
                primer_score = self.primer_builder.build_primer_score_deterministic(request, plan)

            primer_midi_b64: Optional[str] = None
            try:
                primer_midi_b64 = self._score_to_midi_b64(primer_score)
            except Exception as exc:
                logger.warning("Failed to encode primer MIDI to base64: %s", exc)

            # 3. Inference: Inpainting or Accompaniment + 4. Symbolic Validation & Auto-Repair
            effective_target_roles = list(request.target_tracks)
            if request.generate_melody and TrackRole.MELODY not in effective_target_roles:
                effective_target_roles.append(TrackRole.MELODY)
            if not effective_target_roles and plan.target_roles_order:
                effective_target_roles = list(plan.target_roles_order)
            if not effective_target_roles:
                effective_target_roles = [TrackRole.CHORDS, TrackRole.BASS]

            if request.inpaint_range is not None:
                primer_roles = self.midi_gpt._infer_track_roles(primer_score, request)
                generated_score = self.midi_gpt.inpaint(
                    score=primer_score,
                    track_roles=primer_roles,
                    start_bar=request.inpaint_range.start_bar,
                    end_bar=request.inpaint_range.end_bar,
                    request=request,
                    plan=plan,
                )
                generated_roles = primer_roles
                inpaint_targets = list(request.inpaint_range.roles) or effective_target_roles
                validation_report = self.symbolic_validator.validate_score(
                    generated_score,
                    plan,
                    track_roles=generated_roles,
                    target_roles=inpaint_targets,
                    groove_style=plan.groove_style,
                )
            else:
                candidates, generated_roles = self.midi_gpt.accompany_candidates(
                    score=user_score,
                    request=request,
                    plan=plan,
                    primer_score=primer_score,
                )
                candidates_evaluated = len(candidates)

                best_score = candidates[0]
                best_report: Optional[ValidationReport] = None
                best_rank = (-1.0, -1.0)
                for cand in candidates:
                    cand_report = self.symbolic_validator.validate_score(
                        cand,
                        plan,
                        track_roles=generated_roles,
                        target_roles=effective_target_roles,
                        groove_style=plan.groove_style,
                    )
                    rank = (
                        cand_report.overall_score,
                        cand_report.scale_adherence + cand_report.voice_leading_score,
                    )
                    if best_report is None or rank > best_rank:
                        best_rank = rank
                        best_score = cand
                        best_report = cand_report

                assert best_report is not None
                repair_applied = False
                repair_summary: Optional[str] = None

                target_set = set(effective_target_roles)
                target_failed_roles = [
                    r for r in best_report.failed_roles if r in target_set
                ]
                has_target_issue = bool(target_failed_roles) or (
                    len(best_report.failed_roles) == 0
                    and (not best_report.is_valid or len(best_report.failed_bars) > 0)
                )

                if request.auto_repair and has_target_issue:
                    total_bars_est = plan.total_bars or max(
                        (len(t.bars) for t in best_score.tracks), default=4
                    )
                    failed_bars = sorted(
                        {b for b in best_report.failed_bars if 0 <= b < total_bars_est}
                    )
                    repair_roles = list(target_failed_roles)
                    if failed_bars and not repair_roles:
                        repair_roles = [
                            r
                            for r in generated_roles
                            if r in target_set and r != TrackRole.DRUMS
                        ] or [r for r in effective_target_roles if r in set(generated_roles)]

                    max_local_bars = max(1, total_bars_est // 2)
                    is_localized = (
                        bool(failed_bars)
                        and len(failed_bars) <= max_local_bars
                        and (max(failed_bars) - min(failed_bars) + 1) <= max_local_bars
                        and bool(repair_roles)
                    )

                    repair_temp = max(0.65, float(request.temperature) - 0.15)
                    if is_localized:
                        start_b = min(failed_bars)
                        end_b = max(failed_bars) + 1
                        repair_req = request.model_copy(
                            update={
                                "temperature": repair_temp,
                                "num_candidates": 1,
                                "inpaint_range": InpaintRange(
                                    start_bar=start_b,
                                    end_bar=end_b,
                                    roles=repair_roles,
                                ),
                            }
                        )
                        try:
                            repaired_score = self.midi_gpt.inpaint(
                                score=best_score,
                                track_roles=generated_roles,
                                start_bar=start_b,
                                end_bar=end_b,
                                request=repair_req,
                                plan=plan,
                            )
                            candidates_evaluated += 1
                            new_report = self.symbolic_validator.validate_score(
                                repaired_score,
                                plan,
                                track_roles=generated_roles,
                                target_roles=effective_target_roles,
                                groove_style=plan.groove_style,
                            )
                            if new_report.overall_score > best_report.overall_score:
                                repair_summary = (
                                    f"Surgical inpaint on bars {start_b}..{end_b - 1} "
                                    f"({[r.value for r in repair_roles]}) improved score "
                                    f"from {best_report.overall_score:.3f} to {new_report.overall_score:.3f}"
                                )
                                best_score = repaired_score
                                best_report = new_report
                                repair_applied = True
                            else:
                                repair_summary = (
                                    f"Surgical inpaint attempted on bars {start_b}..{end_b - 1} "
                                    f"({new_report.overall_score:.3f} <= {best_report.overall_score:.3f}); "
                                    "kept original"
                                )
                        except Exception as exc:
                            logger.warning("Surgical auto-repair inpaint failed: %s", exc)
                    else:
                        retry_seed = (
                            (int(request.seed) + 101) if request.seed is not None else 101
                        )
                        retry_req = request.model_copy(
                            update={
                                "temperature": repair_temp,
                                "seed": retry_seed,
                                "num_candidates": 1,
                            }
                        )
                        try:
                            retry_score, retry_roles = self.midi_gpt.accompany(
                                score=user_score,
                                request=retry_req,
                                plan=plan,
                                primer_score=primer_score,
                            )
                            candidates_evaluated += 1
                            new_report = self.symbolic_validator.validate_score(
                                retry_score,
                                plan,
                                track_roles=retry_roles,
                                target_roles=effective_target_roles,
                                groove_style=plan.groove_style,
                            )
                            if new_report.overall_score > best_report.overall_score:
                                repair_summary = (
                                    f"Global retry (temp={repair_temp:.2f}, seed={retry_seed}) "
                                    f"improved score from {best_report.overall_score:.3f} "
                                    f"to {new_report.overall_score:.3f}"
                                )
                                best_score = retry_score
                                generated_roles = retry_roles
                                best_report = new_report
                                repair_applied = True
                            else:
                                repair_summary = (
                                    f"Global retry attempted "
                                    f"({new_report.overall_score:.3f} <= {best_report.overall_score:.3f}); "
                                    "kept original"
                                )
                        except Exception as exc:
                            logger.warning("Global auto-repair retry failed: %s", exc)

                generated_score = best_score
                validation_report = best_report.model_copy(
                    update={
                        "candidates_evaluated": candidates_evaluated,
                        "repair_applied": repair_applied,
                        "repair_summary": repair_summary,
                    }
                )

            # 5. Conversion to App tracks
            tracks = self.app_importer.score_to_app_tracks(
                score=generated_score,
                track_roles=generated_roles,
                original_tracks=request.input_tracks,
                plan=plan,
            )

            # 6. Ensure CHORDS track has aligned chord symbols
            ts_num = request.time_signature[0] if len(request.time_signature) >= 1 else 4
            ts_den = request.time_signature[1] if len(request.time_signature) >= 2 else 4
            bar_ticks = max(1, int(round(APP_PPQ * ts_num * (4.0 / ts_den))))
            total_bars = plan.total_bars or (sum(request.section_lengths) if request.section_lengths else 4)

            def _build_plan_chord_events() -> List[ChordSymbolEvent]:
                events: List[ChordSymbolEvent] = []
                for b_idx in range(total_bars):
                    if plan.chord_progression_per_bar:
                        sym = plan.chord_progression_per_bar[b_idx % len(plan.chord_progression_per_bar)]
                    else:
                        sym = f"{plan.tonic_name}{'m' if 'min' in plan.scale_id else ''}"
                    root_pc: Optional[int] = None
                    try:
                        root_pc, _, _ = parse_chord_symbol(sym)
                    except Exception:
                        pass
                    events.append(
                        ChordSymbolEvent(
                            symbol=sym,
                            root_pc=root_pc,
                            quality=None,
                            start_tick=b_idx * bar_ticks,
                            end_tick=(b_idx + 1) * bar_ticks,
                        )
                    )
                return events

            has_chords_track = False
            for trk in tracks:
                if trk.role == TrackRole.CHORDS:
                    has_chords_track = True
                    if not trk.chord_symbols:
                        trk.chord_symbols = _build_plan_chord_events()

            if not has_chords_track and TrackRole.CHORDS in request.target_tracks:
                tracks.append(
                    GeneratedTrack(
                        role=TrackRole.CHORDS,
                        program=ROLE_TO_PROGRAM.get(TrackRole.CHORDS, 0),
                        name="Chords (AI)",
                        notes=[],
                        chord_symbols=_build_plan_chord_events(),
                    )
                )

            gen_time = round(time.perf_counter() - start_time, 3)
            vram_mb = self.model_manager.get_vram_usage()

            return GenerationResult(
                success=True,
                message="Generation completed successfully",
                bpm=request.bpm,
                time_signature=list(request.time_signature),
                camelot_key=request.camelot_key,
                tracks=tracks,
                theoretical_plan=plan,
                validation_report=validation_report,
                primer_midi_b64=primer_midi_b64,
                generation_time_sec=gen_time,
                vram_used_mb=vram_mb,
                model_used=request.model_name,
            )

        except Exception as exc:
            logger.exception("Error during music generation: %s", exc)
            gen_time = round(time.perf_counter() - start_time, 3)
            vram_mb = self.model_manager.get_vram_usage()
            return GenerationResult(
                success=False,
                message=f"Generation failed: {exc}",
                bpm=request.bpm,
                time_signature=list(request.time_signature),
                camelot_key=request.camelot_key,
                tracks=[],
                theoretical_plan=None,
                validation_report=None,
                primer_midi_b64=None,
                generation_time_sec=gen_time,
                vram_used_mb=vram_mb,
                model_used=request.model_name,
            )
