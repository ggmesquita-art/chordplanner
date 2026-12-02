#!/usr/bin/env python3
"""
Build standalone ChordPlanner AI Server binary (chordplanner-ai / chordplanner-ai.exe)
into `dist-ai/` using PyInstaller, bundling Python, PyTorch, midigpt, music21, FastAPI,
and uvicorn so the packaged Electron app can run without a system Python installation.

Usage:
    python scripts/build-ai-server.py
    python scripts/build-ai-server.py --install-pyinstaller
    python scripts/build-ai-server.py --onefile
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = ROOT / "dist-ai"
BUILD_DIR = ROOT / "build-ai"


def resolve_venv_python() -> Path:
    """Prefer the project's unified .venv interpreter if available."""
    if sys.platform == "win32":
        cand = ROOT / ".venv" / "Scripts" / "python.exe"
    else:
        cand = ROOT / ".venv" / "bin" / "python"
    if cand.is_file():
        return cand
    return Path(sys.executable)


def ensure_pyinstaller(py: Path, auto_install: bool) -> None:
    check = subprocess.run(
        [str(py), "-c", "import PyInstaller; print(PyInstaller.__version__)"],
        capture_output=True,
        text=True,
    )
    if check.returncode == 0:
        print(f"[ai:build] PyInstaller {check.stdout.strip()} ready ({py})")
        return
    if not auto_install:
        raise SystemExit(
            f"PyInstaller nao encontrado em {py}.\n"
            f"Instale com: \"{py}\" -m pip install pyinstaller\n"
            "ou rode novamente com --install-pyinstaller."
        )
    print("[ai:build] Instalando PyInstaller no ambiente .venv...")
    subprocess.run([str(py), "-m", "pip", "install", "pyinstaller"], check=True)


def verify_inference_deps(py: Path) -> None:
    code = (
        "import torch, midigpt, safetensors, huggingface_hub, music21, fastapi, uvicorn, pydantic; "
        "print(f'torch={torch.__version__} cuda={torch.cuda.is_available()}')"
    )
    res = subprocess.run([str(py), "-c", code], capture_output=True, text=True)
    if res.returncode != 0:
        raise SystemExit(
            f"Dependencias de inferencia ausentes em {py}:\n{res.stderr.strip()}\n"
            f"Rode: \"{py}\" -m pip install -r music_ai_module/requirements.txt"
        )
    print(f"[ai:build] Dependencias verificadas: {res.stdout.strip()}")


def build(onefile: bool, install_pyinstaller: bool) -> None:
    py = resolve_venv_python()
    verify_inference_deps(py)
    ensure_pyinstaller(py, install_pyinstaller)

    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    if BUILD_DIR.exists():
        shutil.rmtree(BUILD_DIR)
    BUILD_DIR.mkdir(parents=True, exist_ok=True)

    # Small bootstrap script so PyInstaller bundles the package cleanly with uvicorn
    entry_script = BUILD_DIR / "_chordplanner_ai_entry.py"
    entry_script.write_text(
        "import multiprocessing\n"
        "import uvicorn\n"
        "from music_ai_module.config import settings\n"
        "from music_ai_module.server import app\n\n"
        "if __name__ == '__main__':\n"
        "    multiprocessing.freeze_support()\n"
        "    uvicorn.run(app, host=settings.SERVER_HOST, port=settings.SERVER_PORT)\n",
        encoding="utf-8",
    )

    cmd = [
        str(py),
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--name",
        "chordplanner-ai",
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(BUILD_DIR / "work"),
        "--specpath",
        str(BUILD_DIR),
        "--onefile" if onefile else "--onedir",
        "--collect-all",
        "midigpt",
        "--collect-all",
        "symusic",
        "--collect-all",
        "music21",
        "--collect-submodules",
        "music_ai_module",
        "--collect-submodules",
        "uvicorn",
        "--collect-submodules",
        "fastapi",
        "--collect-submodules",
        "pydantic",
        "--hidden-import",
        "safetensors",
        "--hidden-import",
        "huggingface_hub",
        "--hidden-import",
        "torch",
        str(entry_script),
    ]

    print(f"[ai:build] Executando PyInstaller ({'onefile' if onefile else 'onedir'})...")
    env = os.environ.copy()
    env["PYTHONPATH"] = str(ROOT)
    subprocess.run(cmd, cwd=str(ROOT), env=env, check=True)

    exe_name = "chordplanner-ai.exe" if sys.platform == "win32" else "chordplanner-ai"
    expected = DIST_DIR / exe_name if onefile else DIST_DIR / "chordplanner-ai" / exe_name
    if not expected.is_file():
        raise SystemExit(f"Build terminou, mas o binario esperado nao foi encontrado: {expected}")
    print(f"[ai:build] Binario standalone pronto: {expected}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Empacota o servidor Python IA em dist-ai/")
    parser.add_argument(
        "--onefile",
        action="store_true",
        help="Empacota em um unico executavel (startup mais lento com PyTorch)",
    )
    parser.add_argument(
        "--install-pyinstaller",
        action="store_true",
        help="Instala PyInstaller automaticamente no .venv se estiver ausente",
    )
    args = parser.parse_args()
    build(onefile=args.onefile, install_pyinstaller=args.install_pyinstaller)


if __name__ == "__main__":
    main()
