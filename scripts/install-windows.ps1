#Requires -Version 5.1
<#
.SYNOPSIS
  Instalador completo do ChordPlanner (Web, Desktop Electron, Skill music-composition e Modulo IA Python) para Windows.

.DESCRIPTION
  Configura Node.js (usando scripts/env.ps1 portatil se ausente), instala dependencias npm + Electron,
  clona/atualiza a skill music-composition (https://github.com/SJY051/music-composition.git),
  cria o ambiente virtual Python unificado .venv com midigpt[inference] + PyTorch + FastAPI + music21,
  gera o build e opcionalmente empacota o servidor IA standalone (dist-ai/) e o instalador Windows.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -Cuda -Model yellow_small
  powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -WithAIBundle -WithDist
  powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -SkipAI
#>
[CmdletBinding()]
param(
    [switch]$SkipAI,
    [switch]$SkipBuild,
    [switch]$Cuda,
    [switch]$WithSamples,
    [switch]$WithAIBundle,
    [switch]$WithDist,
    [switch]$WithDevTools,
    [ValidateSet('', 'expressive_medium', 'prism_medium', 'yellow_medium', 'yellow_small')]
    [string]$Model = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$SkillRepo = 'https://github.com/SJY051/music-composition.git'
Set-Location $Root

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
    Write-Host "  [OK] $Message" -ForegroundColor Green
}

function Write-Warn([string]$Message) {
    Write-Host "  [AVISO] $Message" -ForegroundColor Yellow
}

function Get-NodeMajorVersion {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $cmd) { return 0 }
    try {
        $v = (& node -v 2>$null).Trim()
        if ($v -match '^v(\d+)\.') { return [int]$Matches[1] }
    } catch { }
    return 0
}

function Test-RealPython([string]$Exe, [string[]]$PrefixArgs = @()) {
    if (-not $Exe) { return $null }
    if ($Exe -match 'WindowsApps\\python(\d+)?\.exe$') { return $null }
    try {
        $out = & $Exe @PrefixArgs -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}|{sys.executable}')" 2>$null
        if ($LASTEXITCODE -ne 0 -or -not $out) { return $null }
        $parts = ($out | Select-Object -First 1).Trim().Split('|')
        if ($parts.Length -lt 2) { return $null }
        $ver = [version]$parts[0]
        if ($ver.Major -gt 3 -or ($ver.Major -eq 3 -and $ver.Minor -ge 10)) {
            return @{ Exe = $parts[1]; Version = $parts[0] }
        }
    } catch { }
    return $null
}

function Find-Python310Plus {
    $candidates = New-Object System.Collections.Generic.List[object]

    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        foreach ($tag in @('-3.12', '-3.11', '-3.13', '-3.10', '-3')) {
            $candidates.Add(@{ Exe = $pyLauncher.Source; Args = @($tag) })
        }
    }

    foreach ($name in @('python', 'python3')) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd) { $candidates.Add(@{ Exe = $cmd.Source; Args = @() }) }
    }

    $localPyDir = Join-Path $env:LOCALAPPDATA 'Programs\Python'
    if (Test-Path $localPyDir) {
        Get-ChildItem -Path $localPyDir -Directory -Filter 'Python3*' -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending | ForEach-Object {
                $p = Join-Path $_.FullName 'python.exe'
                if (Test-Path $p) { $candidates.Add(@{ Exe = $p; Args = @() }) }
            }
    }

    foreach ($c in $candidates) {
        $found = Test-RealPython -Exe $c.Exe -PrefixArgs $c.Args
        if ($found) { return $found }
    }
    return $null
}

Write-Host "ChordPlanner - Instalador Completo (Windows)" -ForegroundColor Magenta
Write-Host "Diretorio do projeto: $Root"

# 1. Node.js >= 20
Write-Step "1/6 Verificando Node.js (>= 20)"
$nodeMajor = Get-NodeMajorVersion
if ($nodeMajor -lt 20) {
    $envScript = Join-Path $PSScriptRoot 'env.ps1'
    if (Test-Path $envScript) {
        Write-Warn "Node.js >= 20 nao encontrado no PATH (detectado v$nodeMajor). Ativando Node portatil via scripts\env.ps1..."
        . $envScript
        $nodeMajor = Get-NodeMajorVersion
    }
    if ($nodeMajor -lt 20) {
        throw "Node.js 20+ e obrigatorio. Instale em https://nodejs.org/ e execute novamente."
    }
}
Write-Ok "Node $(& node -v) / npm $(& npm -v)"

# 2. Dependencias Node & Electron
Write-Step "2/6 Instalando dependencias Node.js e Electron"
if (Test-Path (Join-Path $Root 'package-lock.json')) {
    & npm ci
} else {
    & npm install
}
if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar dependencias npm." }

$electronBin = Join-Path $Root 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electronBin)) {
    Write-Warn "Binario do Electron ausente. Executando node_modules\electron\install.js..."
    & node (Join-Path $Root 'node_modules\electron\install.js')
    if ($LASTEXITCODE -ne 0) { throw "Falha ao baixar o binario do Electron." }
}
Write-Ok "Dependencias Node.js e Electron prontas"

# 3. Skill music-composition (git clone / update)
Write-Step "3/6 Sincronizando skill music-composition ($SkillRepo)"
$skillDir = Join-Path $Root 'music-composition'
$gitCmd = Get-Command git -ErrorAction SilentlyContinue
if (-not $gitCmd) {
    Write-Warn "git nao encontrado no PATH. Clone manualmente $SkillRepo em $skillDir."
} elseif (Test-Path (Join-Path $skillDir '.git')) {
    Write-Host "  Atualizando music-composition..."
    & git -C $skillDir pull --ff-only
    if ($LASTEXITCODE -ne 0) {
        Write-Warn "Nao foi possivel atualizar music-composition via pull (mantendo versao local)."
    } else {
        Write-Ok "music-composition atualizada"
    }
} elseif (Test-Path (Join-Path $skillDir 'SKILL.md')) {
    Write-Ok "music-composition ja presente em $skillDir"
} else {
    Write-Host "  Clonando $SkillRepo em music-composition\..."
    & git clone --depth 1 $SkillRepo $skillDir
    if ($LASTEXITCODE -ne 0) { throw "Falha ao clonar $SkillRepo." }
    Write-Ok "music-composition clonada com sucesso"
}

# 4. Modulo Python IA (.venv unificado + PyTorch + midigpt[inference])
$venvDir = Join-Path $Root '.venv'
$venvPy  = Join-Path $venvDir 'Scripts\python.exe'

if ($SkipAI) {
    Write-Step "4/6 Modulo Python IA ignorado (-SkipAI)"
    Write-Warn "O app continuara funcionando 100% no modo offline via Skill music-composition."
} else {
    Write-Step "4/6 Configurando Modulo Python de IA (.venv unificado + PyTorch + MIDI-GPT)"
    $pyInfo = Find-Python310Plus
    if (-not $pyInfo) {
        Write-Warn "Python 3.10+ nao encontrado (stubs da Microsoft Store sao ignorados)."
        Write-Warn "Instale Python 3.10-3.12 em https://www.python.org/downloads/ (marque 'Add python.exe to PATH')"
        Write-Warn "ou rode: winget install -e --id Python.Python.3.12"
        Write-Warn "Continuando sem o servidor neural MIDI-GPT (modo Skill offline continuara disponivel)."
    } else {
        Write-Ok "Python $($pyInfo.Version) encontrado em $($pyInfo.Exe)"
        if (-not (Test-Path $venvPy)) {
            Write-Host "  Criando ambiente virtual unificado em .venv..."
            & $pyInfo.Exe -m venv $venvDir
            if ($LASTEXITCODE -ne 0) { throw "Falha ao criar .venv." }
        } else {
            Write-Ok "Reutilizando ambiente virtual existente em .venv"
        }

        Write-Host "  Atualizando pip..."
        & $venvPy -m pip install --upgrade pip
        if ($LASTEXITCODE -ne 0) { throw "Falha ao atualizar pip." }

        if ($Cuda) {
            Write-Host "  Instalando PyTorch com suporte CUDA (cu124)..."
            & $venvPy -m pip install torch --index-url https://download.pytorch.org/whl/cu124
            if ($LASTEXITCODE -ne 0) {
                Write-Warn "Falha ao instalar wheel CUDA cu124; prosseguindo com PyTorch padrao via requirements.txt."
            }
        } elseif (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
            Write-Warn "GPU NVIDIA detectada. Use -Cuda se quiser PyTorch acelerado por CUDA (por padrao usa PyTorch do PyPI)."
        }

        Write-Host "  Instalando music_ai_module\requirements.txt (midigpt[inference], torch, huggingface_hub, safetensors, music21, fastapi, uvicorn)..."
        & $venvPy -m pip install -r (Join-Path $Root 'music_ai_module\requirements.txt')
        if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar music_ai_module\requirements.txt." }

        if ($WithDevTools) {
            Write-Host "  Instalando ferramentas de teste Python (pytest, httpx)..."
            & $venvPy -m pip install pytest httpx
            if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar pytest/httpx." }
        }

        & $venvPy -c "import torch, midigpt, safetensors, huggingface_hub, music21, fastapi, uvicorn, pydantic; print(f'Imports IA OK | torch={torch.__version__} | cuda={torch.cuda.is_available()}')"
        if ($LASTEXITCODE -ne 0) { throw "Validacao de imports do modulo IA falhou." }
        Write-Ok "Ambiente .venv configurado e validado com PyTorch + MIDI-GPT"

        if ($Model) {
            Write-Host "  Baixando checkpoint MIDI-GPT '$Model' no cache local do Hugging Face..."
            & $venvPy -c "from music_ai_module.generative_engine.model_manager import model_manager; p = model_manager.download_model('$Model'); print('Checkpoint pronto:', p)"
            if ($LASTEXITCODE -ne 0) {
                Write-Warn "Nao foi possivel baixar '$Model' agora (verifique internet ou HF_TOKEN). Voce pode baixar depois pela UI do ChordPlanner."
            } else {
                Write-Ok "Checkpoint '$Model' baixado com sucesso"
            }
        }
    }
}

# 5. Build Web / Typecheck
if ($SkipBuild) {
    Write-Step "5/6 Build ignorado (-SkipBuild)"
} else {
    Write-Step "5/6 Compilando TypeScript e bundle de producao (npm run build)"
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw "Falha em npm run build." }
    Write-Ok "Build de producao gerado em dist\"
}

# 6. Extras opcionais (Samples offline, Binario IA Standalone dist-ai/ & Instalador NSIS)
Write-Step "6/6 Etapas opcionais de empacotamento"
if ($WithSamples) {
    Write-Host "  Baixando samples offline em desktop-samples\ (npm run app:samples)..."
    & npm run app:samples
    if ($LASTEXITCODE -ne 0) { throw "Falha em npm run app:samples." }
    Write-Ok "Samples offline espelhados"
}
if ($WithAIBundle) {
    if (-not (Test-Path $venvPy)) {
        throw "Nao e possivel rodar -WithAIBundle sem o ambiente .venv configurado."
    }
    Write-Host "  Empacotando servidor IA standalone com PyTorch em dist-ai\ (scripts\build-ai-server.py)..."
    & $venvPy (Join-Path $Root 'scripts\build-ai-server.py') --install-pyinstaller
    if ($LASTEXITCODE -ne 0) { throw "Falha ao empacotar o servidor IA standalone." }
    Write-Ok "Servidor IA standalone gerado em dist-ai\"
}
if ($WithDist) {
    Write-Host "  Gerando instalador Windows NSIS (npm run app:dist:win)..."
    & npm run app:dist:win
    if ($LASTEXITCODE -ne 0) { throw "Falha em npm run app:dist:win." }
    Write-Ok "Instalador gerado em release\"
}
if (-not $WithSamples -and -not $WithAIBundle -and -not $WithDist) {
    Write-Ok "Nenhuma etapa extra solicitada (opcoes: -WithSamples, -WithAIBundle, -WithDist)"
}

Write-Host ""
Write-Host "Instalacao concluida com sucesso!" -ForegroundColor Green
Write-Host "Comandos uteis:" -ForegroundColor White
Write-Host "  npm run dev         # App Web em http://localhost:5173"
Write-Host "  npm run app         # App Desktop Electron"
Write-Host "  npm run ai:server   # Servidor IA local (ou deixe o app Electron iniciar automaticamente)"
Write-Host "  npm run ai:build    # Empacota servidor IA standalone com PyTorch em dist-ai\"
Write-Host "  npm test            # Testes Frontend (Vitest)"
if (Test-Path $venvPy) {
    Write-Host "  .\.venv\Scripts\python.exe -m pytest music_ai_module\tests\ -v   # Testes IA Python"
}
