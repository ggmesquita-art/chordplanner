# ChordPlanner Music AI Module (`music_ai_module`)

Neuro-symbolic music generation, accompaniment, and inpainting engine for ChordPlanner, combining **music theory reasoning** (grounded in the `music-composition` skill) with deep generative autoregressive modeling via **[Metacreation/MIDI-GPT](https://huggingface.co/Metacreation/MIDI-GPT)** (`midigpt==0.4.2`).

---

## 1. Architecture Overview

The module operates as a closed-loop neuro-symbolic pipeline with post-generation critique and automatic repair:

```text
                        +--------------------------+
                        |    GenerationRequest     |
                        +------------+-------------+
                                     |
              +----------------------+----------------------+
              |                                             |
              v                                             v
     [AppExporter]                                   [LLMPlanner]
 Converts input tracks to Score               Reads `music-composition` skill
 (chords, melody, bass, drums)               Generates `TheoreticalPlan` & Primer Code
              |                                             |
              +----------------------+----------------------+
                                     |
                                     v
                              [PrimerBuilder]
                     Executes `build_primer()` in subprocess
                     Produces base Score & primer_midi_b64
                                     |
                                     v
                             [ControlsMapper]
                  Maps density (global/per-track), polyphony,
                 duration by role, silence/range/pitch_class_set,
                harmonic strictness (strict / balanced / creative),
                       top_p, top_k, and remix controls
                                     |
                                     v
                            [MidiGPTWrapper]
               Inference with MIDI-GPT (local checkpoint)
               Modes: Isolated/Multi-Track Accompaniment,
                   Best-of-N (`run_variations`), Inpaint
                                     |
                                     v
                           [SymbolicValidator]
             Audits per (role, bar): chord-aware scale adherence,
             silent bars, anti-monotony, bass register/alignment,
                 drums pulse/polyphony (<= 4), voice-leading
                                     |
                     (if auto_repair & target failed:
                      max 1 surgical inpaint or retry)
                                     |
                                     v
                               [AppImporter]
                Converts Score to absolute PPQ=480 NoteEvents
                  and extracts/aligns ChordSymbolEvents
                                     |
                                     v
                        +------------+-------------+
                        |     GenerationResult     |
                        +--------------------------+
```

### Core Components

- **`schemas.py`**: Strict Pydantic v2 domain schemas (`GenerationRequest` with `harmonic_strictness`, `top_p`, `top_k`, `num_candidates`, `auto_repair`, `remix_strength`, `per_track_density`; `TheoreticalPlan`; `ValidationReport` with `overall_score`, `failed_bars`, `failed_roles`, `metrics_by_role`, `suggestions`, `repair_applied`, `repair_summary`; `GeneratedTrack`; `GenerationResult`; `CamelotKey`; `TrackRole`).
- **`config.py`**: Global settings managing environment configuration, `music-composition` skill path resolution, and local Hugging Face checkpoint discovery (`expressive_medium`, `prism_medium`, `yellow_medium`, `yellow_small`).
- **`symbolic_engine/`**:
  - `skill_loader.py`: Caches and reads markdown musical references (genres, progressions, melodies, groove, and voice-leading rules).
  - `llm_planner.py`: Synthesizes theoretical plans, Camelot key harmonizations, voice-leading strategies (`drop2`, `shell`, `close`), and executable primer code (fully deterministic offline, with optional OpenAI-compatible LLM integration).
  - `primer_builder.py`: Subprocess runner for generated Python primer code with deterministic fallback.
  - `validator.py`: Multi-dimensional post-generation critic auditing each `(role, bar)` against `TheoreticalPlan`, scale/chord tones, silent bars, monotony, bass alignment, drum groove/4-limb polyphony, and voice-leading.
- **`generative_engine/`**:
  - `model_manager.py`: Thread-safe singleton managing cached `midigpt.InferenceEngine` instances on CUDA/MPS/CPU and on-demand Hugging Face downloads.
  - `controls_mapper.py`: Converts high-level parameters into checkpoint-supported MIDI-GPT attributes (`silence_proportion`, `pitch_range`, `pitch_class_set`, `nomml`, `bar_note_density`), harmonic `pitch_mask` (`shape: normal`), `remix`, and `InferenceConfig`.
  - `midi_gpt_wrapper.py`: Coordinates sampling sessions for isolated/multi-track accompaniment (preserving non-target input tracks), Best-of-N (`accompany_candidates`), and bar inpainting.
- **`io_bridge/`**:
  - `app_exporter.py`: Converts frontend `GenerationRequest` tracks (including `bass` and `drums` with `track_type="drum"`) to aligned `midigpt.Score`.
  - `app_importer.py`: Converts generated `midigpt.Score` to frontend `GeneratedTrack`s with chord recognition.
- **`orchestrator.py` (`MusicAIOrchestrator`)**: End-to-end coordinator assembling plans, primer MIDI, Best-of-N selection, critic validation, optional surgical auto-repair, and chord alignment.
- **`cli.py`**: Command-line interface reading JSON from `stdin` (or `--input`) and outputting clean JSON to `stdout`.
- **`server.py`**: FastAPI server exposing CORS-enabled REST endpoints for ChordPlanner desktop and web clients.

---

## 2. Requirements & Installation

### System Prerequisites
- **Python 3.10+** (Windows: install from [python.org](https://www.python.org/downloads/) with *"Add python.exe to PATH"* checked; avoid the Microsoft Store stub).
- Optional: **NVIDIA GPU + PyTorch with CUDA** for fast inference (`expressive_medium` / `prism_medium`). On CPU-only machines, `yellow_small` is the fastest checkpoint.

### Python Dependencies (`requirements.txt`)
- `midigpt[inference]==0.4.2`
- `torch>=2.0.0`
- `huggingface_hub>=0.22.0`
- `safetensors>=0.4.0`
- `tqdm>=4.65.0`
- `music21>=9.0.0`
- `pydantic>=2.0.0`
- `symusic>=0.4.0`
- `fastapi>=0.100.0`
- `uvicorn>=0.20.0`

### Recommended Setup (Unified Virtual Environment `.venv` + `music-composition` Skill)

ChordPlanner's Electron app automatically detects `.venv` in the project root (or inside `resources/ai-server/`).

#### Windows (PowerShell)
```powershell
git clone --depth 1 https://github.com/SJY051/music-composition.git music-composition
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r music_ai_module\requirements.txt
# Optional (for running automated tests):
pip install pytest httpx
```

#### macOS / Linux
```bash
git clone --depth 1 https://github.com/SJY051/music-composition.git music-composition
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r music_ai_module/requirements.txt
# Optional (for running automated tests):
pip install pytest httpx
```

### Building a Standalone Server Binary (`dist-ai/`)

To bundle Python, PyTorch, `midigpt`, and the FastAPI server into `dist-ai/chordplanner-ai(.exe)` for Electron distribution (without requiring Python on the end-user's machine):

```bash
python scripts/build-ai-server.py --install-pyinstaller
# or via npm:
npm run ai:build -- --install-pyinstaller
```

### Model Checkpoints (`Metacreation/MIDI-GPT`)

Checkpoints are loaded automatically from the local Hugging Face cache (`~/.cache/huggingface/hub/models--Metacreation--MIDI-GPT`). To download them:
1. **From ChordPlanner UI:** open **✨ IA Musical**, start the server, and click the download button for the desired checkpoint (`expressive_medium`, `prism_medium`, `yellow_medium`, or `yellow_small`).
2. **Or via CLI / Environment:**
   ```bash
   # Optional if Hugging Face requires authentication
   huggingface-cli login
   # or set HF_TOKEN in your environment
   ```

### Optional Environment Variables
| Variable | Purpose |
|---|---|
| `CHORDPLANNER_SKILL_PATH` | Override path to the `music-composition` skill folder |
| `HF_TOKEN` | Hugging Face token for downloading model checkpoints |
| `OPENAI_API_KEY` | Optional LLM planner enhancement (module works 100% offline without it) |

---

## 3. CLI Usage

The CLI takes `GenerationRequest` JSON from `stdin` (or `--input <file>`), logs progress to `stderr`, and emits strictly valid `GenerationResult` JSON on `stdout`.

```bash
# From stdin
python -m music_ai_module.cli < music_ai_module/tests/fixtures/sample_request.json

# From file
python -m music_ai_module.cli --input music_ai_module/tests/fixtures/sample_request.json
```

---

## 4. FastAPI REST Server

Start the server (default `http://127.0.0.1:8765`):

```bash
python -m music_ai_module.server
# or via uvicorn:
uvicorn music_ai_module.server:app --host 127.0.0.1 --port 8765
```

### Endpoints

| Method | Endpoint | Description | Payload / Response |
|---|---|---|---|
| `GET` | `/health` | Check loaded model, device, installed models, and skill status | `{"status": "ok", "model_loaded": bool, "default_model": str, "available_models": list, "installed_models": list, "skill_loaded": bool, "device": str}` |
| `POST` | `/models/download` | Download a `Metacreation/MIDI-GPT` checkpoint into the local HF cache | Input: `{"model_name": "expressive_medium" \| "prism_medium" \| "yellow_medium" \| "yellow_small"}`<br>Output: `ModelDownloadResponse` JSON |
| `POST` | `/plan` | Generate `TheoreticalPlan` without neural inference | Input: `GenerationRequest` JSON<br>Output: `TheoreticalPlan` JSON |
| `POST` | `/generate` | Full or isolated track generation (`chords`, `melody`, `bass`, `drums`, `pad`) with critic + optional auto-repair | Input: `GenerationRequest` JSON<br>Output: `GenerationResult` JSON |
| `POST` | `/inpaint` | Regenerate specific bars in selected tracks | Input: `GenerationRequest` (with `inpaint_range`)<br>Output: `GenerationResult` JSON |

---

## 5. Automated Tests

Run the full Python test suite (61 tests):

```bash
python -m pytest music_ai_module/tests/ -v
```

Run only the pipeline integration tests:

```bash
python -m pytest music_ai_module/tests/test_pipeline.py -v
```
