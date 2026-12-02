#!/usr/bin/env bash
# scripts/install-linux.sh
# Instalador completo do ChordPlanner (Web, Desktop Electron, Skill music-composition e Modulo IA Python) para Linux.
#
# Uso:
#   chmod +x scripts/install-linux.sh
#   ./scripts/install-linux.sh
#   ./scripts/install-linux.sh --cuda --model yellow_small
#   ./scripts/install-linux.sh --with-dev-tools --with-samples --with-ai-bundle
#   ./scripts/install-linux.sh --skip-ai

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKILL_REPO="https://github.com/SJY051/music-composition.git"
cd "$ROOT"

SKIP_AI=0
SKIP_BUILD=0
USE_CUDA=0
WITH_SAMPLES=0
WITH_AI_BUNDLE=0
WITH_DEV_TOOLS=0
MODEL=""

usage() {
  cat <<'EOF'
ChordPlanner - Instalador Completo (Linux)

Uso: ./scripts/install-linux.sh [opcoes]

Opcoes:
  --skip-ai            Pula a instalacao do ambiente Python (.venv / PyTorch / MIDI-GPT)
  --skip-build         Pula npm run build ao final
  --cuda               Instala PyTorch com suporte CUDA (cu124) antes do requirements.txt
  --with-dev-tools     Instala pytest e httpx no .venv
  --with-samples       Baixa samples offline para desktop-samples/ (npm run app:samples)
  --with-ai-bundle     Empacota o servidor IA standalone com PyTorch em dist-ai/ (PyInstaller)
  --model <nome>       Baixa checkpoint MIDI-GPT (expressive_medium|prism_medium|yellow_medium|yellow_small)
  -h, --help           Exibe esta ajuda
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-ai) SKIP_AI=1; shift ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --cuda) USE_CUDA=1; shift ;;
    --with-samples) WITH_SAMPLES=1; shift ;;
    --with-ai-bundle) WITH_AI_BUNDLE=1; shift ;;
    --with-dev-tools) WITH_DEV_TOOLS=1; shift ;;
    --model)
      MODEL="${2:-}"
      case "$MODEL" in
        expressive_medium|prism_medium|yellow_medium|yellow_small) ;;
        *) echo "Erro: modelo invalido '$MODEL'. Use expressive_medium, prism_medium, yellow_medium ou yellow_small." >&2; exit 1 ;;
      esac
      shift 2
      ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opcao desconhecida: $1" >&2; usage; exit 1 ;;
  esac
done

step() { printf '\n==> %s\n' "$1"; }
ok()   { printf '  [OK] %s\n' "$1"; }
warn() { printf '  [AVISO] %s\n' "$1"; }

if [[ "$(uname -s)" != "Linux" ]]; then
  warn "Este script foi feito para Linux (detectado $(uname -s))."
fi

echo "ChordPlanner - Instalador Completo (Linux / $(uname -m))"
echo "Diretorio do projeto: $ROOT"

# Carrega nvm se estiver disponivel e node ainda faltar
if ! command -v node >/dev/null 2>&1 && [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
  # shellcheck disable=SC1091
  source "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
fi

node_major() {
  if ! command -v node >/dev/null 2>&1; then echo 0; return; fi
  node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo 0
}

find_python310() {
  local cand
  for cand in python3.12 python3.11 python3.13 python3.10 python3; do
    if command -v "$cand" >/dev/null 2>&1; then
      if "$cand" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1; then
        command -v "$cand"
        return 0
      fi
    fi
  done
  return 1
}

# 1. Node.js >= 20
step "1/6 Verificando Node.js (>= 20)"
if [[ "$(node_major)" -lt 20 ]]; then
  echo "Erro: Node.js 20+ e obrigatorio (detectado: $(node -v 2>/dev/null || echo 'nao instalado'))." >&2
  echo "Sugestoes de instalacao:" >&2
  echo "  - nvm:           curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && nvm install 22" >&2
  echo "  - Ubuntu/Debian: curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs" >&2
  echo "  - Fedora:        sudo dnf install -y nodejs" >&2
  echo "  - Arch Linux:    sudo pacman -S --needed nodejs npm" >&2
  exit 1
fi
ok "Node $(node -v) / npm $(npm -v)"

# 2. Dependencias Node & Electron
step "2/6 Instalando dependencias Node.js e Electron"
if [[ -f "$ROOT/package-lock.json" ]]; then
  npm ci
else
  npm install
fi

if [[ ! -x "$ROOT/node_modules/electron/dist/electron" ]]; then
  warn "Binario do Electron ausente. Executando node_modules/electron/install.js..."
  node "$ROOT/node_modules/electron/install.js"
fi
ok "Dependencias Node.js e Electron prontas"

# 3. Skill music-composition (git clone / update)
step "3/6 Sincronizando skill music-composition ($SKILL_REPO)"
SKILL_DIR="$ROOT/music-composition"
if ! command -v git >/dev/null 2>&1; then
  warn "git nao encontrado no PATH. Clone manualmente $SKILL_REPO em $SKILL_DIR."
elif [[ -d "$SKILL_DIR/.git" ]]; then
  echo "  Atualizando music-composition..."
  if git -C "$SKILL_DIR" pull --ff-only; then
    ok "music-composition atualizada"
  else
    warn "Nao foi possivel atualizar music-composition via pull (mantendo versao local)."
  fi
elif [[ -f "$SKILL_DIR/SKILL.md" ]]; then
  ok "music-composition ja presente em $SKILL_DIR"
else
  echo "  Clonando $SKILL_REPO em music-composition/..."
  git clone --depth 1 "$SKILL_REPO" "$SKILL_DIR"
  ok "music-composition clonada com sucesso"
fi

# 4. Modulo Python IA (.venv unificado + PyTorch + midigpt[inference])
VENV_DIR="$ROOT/.venv"
VENV_PY="$VENV_DIR/bin/python"

if [[ "$SKIP_AI" -eq 1 ]]; then
  step "4/6 Modulo Python IA ignorado (--skip-ai)"
  warn "O app continuara funcionando 100% no modo offline via Skill music-composition."
else
  step "4/6 Configurando Modulo Python de IA (.venv unificado + PyTorch + MIDI-GPT)"
  PY_BIN="$(find_python310 || true)"
  if [[ -z "$PY_BIN" ]]; then
    warn "Python 3.10+ nao encontrado."
    warn "Instale no seu sistema (ex.: 'sudo apt install python3 python3-venv python3-pip' ou 'sudo dnf install python3')."
    warn "Continuando sem o servidor neural MIDI-GPT (modo Skill offline continuara disponivel)."
  else
    ok "Python encontrado: $PY_BIN ($("$PY_BIN" --version))"
    if [[ ! -x "$VENV_PY" ]]; then
      echo "  Criando ambiente virtual unificado em .venv..."
      if ! "$PY_BIN" -m venv "$VENV_DIR"; then
        echo "Erro ao criar .venv. Em Ubuntu/Debian, instale 'sudo apt-get install -y python3-venv' e rode novamente." >&2
        exit 1
      fi
    else
      ok "Reutilizando ambiente virtual existente em .venv"
    fi

    echo "  Atualizando pip..."
    "$VENV_PY" -m pip install --upgrade pip

    if [[ "$USE_CUDA" -eq 1 ]]; then
      echo "  Instalando PyTorch com suporte CUDA (cu124)..."
      if ! "$VENV_PY" -m pip install torch --index-url https://download.pytorch.org/whl/cu124; then
        warn "Falha ao instalar wheel CUDA cu124; prosseguindo com PyTorch padrao via requirements.txt."
      fi
    elif command -v nvidia-smi >/dev/null 2>&1; then
      warn "GPU NVIDIA detectada. Use --cuda se quiser PyTorch acelerado por CUDA."
    else
      warn "Nenhuma GPU NVIDIA detectada — o MIDI-GPT rodara em CPU (recomendado checkpoint 'yellow_small')."
    fi

    echo "  Instalando music_ai_module/requirements.txt (midigpt[inference], torch, huggingface_hub, safetensors, music21, fastapi, uvicorn)..."
    "$VENV_PY" -m pip install -r "$ROOT/music_ai_module/requirements.txt"

    if [[ "$WITH_DEV_TOOLS" -eq 1 ]]; then
      echo "  Instalando pytest e httpx..."
      "$VENV_PY" -m pip install pytest httpx
    fi

    "$VENV_PY" -c "import torch, midigpt, safetensors, huggingface_hub, music21, fastapi, uvicorn, pydantic; print(f'Imports IA OK | torch={torch.__version__} | cuda={torch.cuda.is_available()}')"
    ok "Ambiente .venv configurado e validado com PyTorch + MIDI-GPT"

    if [[ -n "$MODEL" ]]; then
      echo "  Baixando checkpoint MIDI-GPT '$MODEL' no cache local do Hugging Face..."
      if "$VENV_PY" -c "from music_ai_module.generative_engine.model_manager import model_manager; p = model_manager.download_model('$MODEL'); print('Checkpoint pronto:', p)"; then
        ok "Checkpoint '$MODEL' baixado com sucesso"
      else
        warn "Nao foi possivel baixar '$MODEL' agora (verifique internet ou HF_TOKEN). Voce pode baixar depois pela UI."
      fi
    fi
  fi
fi

# 5. Build Web / Typecheck
if [[ "$SKIP_BUILD" -eq 1 ]]; then
  step "5/6 Build ignorado (--skip-build)"
else
  step "5/6 Compilando TypeScript e bundle de producao (npm run build)"
  npm run build
  ok "Build de producao gerado em dist/"
fi

# 6. Extras opcionais
step "6/6 Etapas opcionais"
if [[ "$WITH_SAMPLES" -eq 1 ]]; then
  echo "  Baixando samples offline em desktop-samples/ (npm run app:samples)..."
  npm run app:samples
  ok "Samples offline espelhados"
fi
if [[ "$WITH_AI_BUNDLE" -eq 1 ]]; then
  if [[ ! -x "$VENV_PY" ]]; then
    echo "Erro: --with-ai-bundle requer o ambiente .venv configurado." >&2
    exit 1
  fi
  echo "  Empacotando servidor IA standalone com PyTorch em dist-ai/ (scripts/build-ai-server.py)..."
  "$VENV_PY" "$ROOT/scripts/build-ai-server.py" --install-pyinstaller
  ok "Servidor IA standalone gerado em dist-ai/"
fi
if [[ "$WITH_SAMPLES" -eq 0 && "$WITH_AI_BUNDLE" -eq 0 ]]; then
  ok "Nenhuma etapa extra solicitada (opcoes: --with-samples, --with-ai-bundle)"
fi

cat <<'EOF'

Instalacao concluida com sucesso!
Comandos uteis:
  npm run dev         # App Web em http://localhost:5173
  npm run app         # App Desktop Electron (em Linux sem sandbox: npx electron --no-sandbox .)
  npm run ai:server   # Servidor IA local (ou deixe o app Electron iniciar automaticamente)
  npm run ai:build    # Empacota servidor IA standalone com PyTorch em dist-ai/
  npm test            # Testes Frontend (Vitest)
  ./.venv/bin/python -m pytest music_ai_module/tests/ -v   # Testes IA Python
EOF
