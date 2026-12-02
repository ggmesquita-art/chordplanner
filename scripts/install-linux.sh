#!/usr/bin/env bash
# scripts/install-linux.sh
# Instalador completo do ChordPlanner (Web, Desktop Electron e Modulo IA Python) para Linux.
#
# Uso:
#   chmod +x scripts/install-linux.sh
#   ./scripts/install-linux.sh
#   ./scripts/install-linux.sh --skip-ai
#   ./scripts/install-linux.sh --with-dev-tools --with-samples
#   ./scripts/install-linux.sh --model yellow_small

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SKIP_AI=0
SKIP_BUILD=0
WITH_SAMPLES=0
WITH_DEV_TOOLS=0
MODEL=""

usage() {
  cat <<'EOF'
ChordPlanner - Instalador Completo (Linux)

Uso: ./scripts/install-linux.sh [opcoes]

Opcoes:
  --skip-ai            Pula a instalacao do ambiente Python (.venv_ai / MIDI-GPT)
  --skip-build         Pula npm run build ao final
  --with-dev-tools     Instala pytest e httpx no .venv_ai
  --with-samples       Baixa samples offline para desktop-samples/ (npm run app:samples)
  --model <nome>       Baixa checkpoint MIDI-GPT (expressive_medium|prism_medium|yellow_medium|yellow_small)
  -h, --help           Exibe esta ajuda
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-ai) SKIP_AI=1; shift ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --with-samples) WITH_SAMPLES=1; shift ;;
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
step "1/5 Verificando Node.js (>= 20)"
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
step "2/5 Instalando dependencias Node.js e Electron"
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

# 3. Modulo Python IA (.venv_ai)
if [[ "$SKIP_AI" -eq 1 ]]; then
  step "3/5 Modulo Python IA ignorado (--skip-ai)"
  warn "O app continuara funcionando 100% no modo offline via Skill music-composition."
else
  step "3/5 Configurando Modulo Python de IA (.venv_ai)"
  PY_BIN="$(find_python310 || true)"
  if [[ -z "$PY_BIN" ]]; then
    warn "Python 3.10+ nao encontrado."
    warn "Instale no seu sistema (ex.: 'sudo apt install python3 python3-venv python3-pip' ou 'sudo dnf install python3')."
    warn "Continuando sem o servidor neural MIDI-GPT (modo Skill offline continuara disponivel)."
  else
    ok "Python encontrado: $PY_BIN ($("$PY_BIN" --version))"
    VENV_DIR="$ROOT/.venv_ai"
    VENV_PY="$VENV_DIR/bin/python"
    if [[ ! -x "$VENV_PY" ]]; then
      echo "  Criando ambiente virtual em .venv_ai..."
      if ! "$PY_BIN" -m venv "$VENV_DIR"; then
        echo "Erro ao criar .venv_ai. Em Ubuntu/Debian, instale 'sudo apt-get install -y python3-venv' e rode novamente." >&2
        exit 1
      fi
    fi

    if command -v nvidia-smi >/dev/null 2>&1; then
      ok "GPU NVIDIA detectada (nvidia-smi disponivel)"
    else
      warn "Nenhuma GPU NVIDIA detectada — o MIDI-GPT rodara em CPU (recomendado checkpoint 'yellow_small')."
    fi

    echo "  Atualizando pip e instalando music_ai_module/requirements.txt..."
    "$VENV_PY" -m pip install --upgrade pip
    "$VENV_PY" -m pip install -r "$ROOT/music_ai_module/requirements.txt"

    if [[ "$WITH_DEV_TOOLS" -eq 1 ]]; then
      echo "  Instalando pytest e httpx..."
      "$VENV_PY" -m pip install pytest httpx
    fi

    "$VENV_PY" -c "import midigpt, music21, fastapi, uvicorn, pydantic; print('Imports IA OK')"
    ok "Ambiente .venv_ai configurado e validado"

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

# 4. Build Web / Typecheck
if [[ "$SKIP_BUILD" -eq 1 ]]; then
  step "4/5 Build ignorado (--skip-build)"
else
  step "4/5 Compilando TypeScript e bundle de producao (npm run build)"
  npm run build
  ok "Build de producao gerado em dist/"
fi

# 5. Extras opcionais
step "5/5 Etapas opcionais"
if [[ "$WITH_SAMPLES" -eq 1 ]]; then
  echo "  Baixando samples offline em desktop-samples/ (npm run app:samples)..."
  npm run app:samples
  ok "Samples offline espelhados"
else
  ok "Nenhuma etapa extra solicitada (use --with-samples se desejar baixar samples offline)"
fi

cat <<'EOF'

Instalacao concluida com sucesso!
Comandos uteis:
  npm run dev         # App Web em http://localhost:5173
  npm run app         # App Desktop Electron (em Linux sem sandbox: npx electron --no-sandbox .)
  npm run ai:server   # Servidor IA local (ou deixe o app Electron iniciar automaticamente)
  npm test            # Testes Frontend (Vitest)
  ./.venv_ai/bin/python -m pytest music_ai_module/tests/ -v   # Testes IA Python
EOF
