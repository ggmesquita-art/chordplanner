# ChordPlanner (v0.3.0)

Estúdio de composição e planejamento harmônico guiado por escala com **Roda Harmônica / Camelot**, **5 Pistas Multitrack Reordenáveis** (Arranjo, Melodia, Acordes/Harmonia, Bateria GM e Bassline) com **Scroll & Zoom travados**, **210 instrumentos + SoundFont2/SF3 (`spessasynth_lib`)**, **Importação/Exportação MIDI**, botão **`✨ Improve`** por pista e **IA Neuro-Simbólica** (`MIDI-GPT` + Skill `music-composition`).

<img width="1512" height="982" alt="Captura de Tela 2026-11-23 às 21 04 27" src="https://github.com/user-attachments/assets/ddc83188-cd05-4dcf-97e4-591ed054ac02" />

Design original em [`DESIGN.md`](DESIGN.md) · Histórico de etapas em [`ROADMAP_FINAL.md`](ROADMAP_FINAL.md) · Ideias futuras em [`ROADMAP_FUTURO.md`](ROADMAP_FUTURO.md).

---

## 🚀 Principais Recursos (v0.3.0)

- **Estúdio Multitrack de 5 Pistas com Scroll & Zoom Locked**:
  - Ordem padrão **Arranjo → Melodia → Acordes/Harmonia → Bateria → Bassline**, reordenável para cima/baixo (`▲` / `▼`) com persistência na sessão.
  - **Scroll horizontal e zoom (`pxPerBeat`, `Ctrl+Wheel`, `Ctrl+=`/`-`/`0` e "Ajustar na área visível") travados** entre todas as pistas e agulha de playhead sincronizada a 60fps.
  - Mixer independente de **4 buses** (`Acordes`, `Melodia`, `Bateria`, `Bassline`) com roteamento seco (`dryMaster`) para bateria e baixo.
- **Pista de Bateria GM & Pista de Bassline**:
  - **Bateria (`DrumsTrack`)**: Drum Roll GM (kick, snare, clap, rimshot, hi-hats fechado/pedal/aberto com choke, toms, crash, ride e percussões), presets rápidos de groove, canal MIDI 10 e motor híbrido Tone.js 100% offline + kits `DrumMachine` / `DrumAbuse`.
  - **Bassline (`BasslineTrack`)**: Piano Roll grave (`E1–C4`, canal MIDI 3) conectado diretamente à linha de baixo gerada pelo **MIDI-GPT** ou gerador offline, com coloração harmônica e exportação dedicada em MIDI, MusicXML e ABC (clave de Fá).
- **210 Instrumentos + Motor SoundFont2/SF3 (`spessasynth_lib`) + Musical Artifacts**:
  - **210 timbres integrados** (128/128 GM, +29 Mellotron, +22 kits de bateria incluindo TR-909/808/707/606/DMX/Linn, +10 Tone Synths offline) com busca instantânea sem acentos e filtro por categoria.
  - Gerenciador **🎹 SF2**: busca e **download direto** de arquivos `.sf2` da **Musical Artifacts** + importação local de `.sf2`/`.sf3`/`.dls`, reproduzidos via AudioWorklet `spessasynth_lib` (filtros ressonantes, envelopes e LFOs completos).
- **Importação e Exportação MIDI (`.mid`/`.midi`), Botão `✨ Improve` & Multi-Resize**:
  - **Importar MIDI** no menu Arquivo com auto-detecção de pistas (Bateria canal 10, Bassline, Acordes polifônico, Melodia) para o bloco atual ou nova música.
  - Botão **`✨ Improve`** em cada pista (Acordes, Melodia, Bassline e Bateria) aplicando enriquecimento harmônico/melódico/rítmico pela skill `music-composition` refinado para o tipo de instrumento ativo (com `Ctrl+Z` em 1 passo).
  - **Seleção múltipla de notas** (`Ctrl/Cmd+Clique`, `Shift+Clique` e arraste *marquee*) + **redimensionamento em conjunto pela alça**: sem `Shift` redimensiona proporcionalmente o **bloco inteiro**; segurando `Shift` redimensiona **cada elemento selecionado**.
- **IA Musical Neuro-Simbólica Otimizada (`music_ai_module`)**:
  - **Geração individual isolada por checkboxes** (`Harmonia`, `Melodia`, `Bassline`, `Bateria`) + atalhos de 1 clique, enviando as demais pistas como contexto sem sobrescrevê-las.
  - **Rigor Harmônico** (`Estrito` / `Equilibrado` / `Criativo`), `top_p`, Best-of-N (`num_candidates`), **Critic pós-geração** guiado pela skill `music-composition` com auto-reparo (`auto_repair`) e card acionável (**🔧 Refazer compassos fracos**, **✨ Nova variação**, **⚠ Ajustar à escala**).
  - Funciona também **100% offline sem Python** pelo modo **Skill `music-composition` (sem IA)**.

<img width="1512" height="982" alt="Captura de Tela 2026-11-23 às 21 04 50" src="https://github.com/user-attachments/assets/f017aca6-aa85-4fe7-ac7b-787b95d9f6e4" />

---

## 🛠️ Instalação e Execução

### Instalação Automática (Recomendado para Desenvolvimento / Completo)

Os scripts em `scripts/` configuram automaticamente **Node.js 20+**, **dependências npm + Electron**, clonam/atualizam a skill **[`music-composition`](https://github.com/SJY051/music-composition)**, criam o ambiente Python unificado **`.venv`** (com `midigpt[inference]`, **PyTorch**, `huggingface_hub`, `safetensors`, `music21`, `fastapi` e `uvicorn`), rodam o **build de produção** e opcionalmente empacotam o **servidor IA standalone (`dist-ai/`)**:

- **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
  # Opções úteis: -Cuda  -SkipAI  -SkipBuild  -WithDevTools  -WithSamples  -WithAIBundle  -WithDist  -Model yellow_small
  ```
- **macOS (Apple Silicon / Intel):**
  ```bash
  chmod +x scripts/install-macos.sh
  ./scripts/install-macos.sh
  # Opções úteis: --skip-ai  --skip-build  --with-dev-tools  --with-samples  --with-ai-bundle  --with-dist  --model yellow_small
  ```
- **Linux (Ubuntu/Debian/Fedora/Arch):**
  ```bash
  chmod +x scripts/install-linux.sh
  ./scripts/install-linux.sh
  # Opções úteis: --cuda  --skip-ai  --skip-build  --with-dev-tools  --with-samples  --with-ai-bundle  --model yellow_small
  ```

---

### 1. Usuário Final — Instalador Desktop (Windows / macOS)

Baixe o instalador na página de **[GitHub Releases](https://github.com/ggmesquita-art/chordplanner/releases)**:

- **Windows (x64):** execute `ChordPlanner-Setup-<versão>.exe`.
  - Como o instalador não possui certificado comercial, o Windows SmartScreen pode exibir aviso na primeira abertura: clique em **Mais informações → Executar assim mesmo**.
- **macOS (Apple Silicon `arm64`):** abra `ChordPlanner-<versão>-arm64.dmg` e arraste para `Aplicativos`.
  - Na primeira abertura, clique com o botão direito → **Abrir**.

> **Uso imediato sem Python:** o app funciona completo logo após instalar (210 instrumentos, SoundFont2/SF3 com download da Musical Artifacts, importação/exportação MIDI, botão `✨ Improve` e geração musical offline via Skill `music-composition`).

#### Ativar o Motor Neural `MIDI-GPT` no App Instalado (Opcional)

O app desktop já empacota o código do servidor (`resources/ai-server/music_ai_module`) e a skill `music-composition`, mas requer **Python 3.10+** instalado na máquina com as dependências do módulo:

```powershell
# Windows (PowerShell) — recomendado instalar via python.org (evite o stub da Microsoft Store)
python -m pip install -r music_ai_module/requirements.txt
```

```bash
# macOS / Linux
python3 -m pip install "midigpt[inference]==0.4.2" torch music21 pydantic symusic fastapi uvicorn
```

Depois, abra o ChordPlanner, clique em **✨ IA Musical** e em **Iniciar servidor** (o Electron detecta automaticamente `.venv` ou o Python do sistema). Se nenhum checkpoint do `Metacreation/MIDI-GPT` estiver no cache local (`~/.cache/huggingface/hub/`), o próprio painel oferece o botão para baixar (`expressive_medium`, `prism_medium`, `yellow_medium` ou `yellow_small`).

---

### 2. Desenvolvimento Web / PWA (Local)

**Pré-requisitos:** Node.js **20+** e npm.

```bash
git clone https://github.com/ggmesquita-art/chordplanner.git
cd chordplanner
npm install
```

Comandos principais:

```bash
npm run dev     # Servidor local em http://localhost:5173 (inclui proxy para Musical Artifacts SF2)
npm run lint    # Verificação estática (oxlint)
npm run build   # Typecheck (tsc -b) + build de produção em dist/
npm test        # Suíte de testes automatizados (Vitest: 64 arquivos / 649 testes)
npm run preview # Pré-visualização do build de produção
```

---

### 3. Módulo Python de IA Musical (`music_ai_module`) — Desenvolvimento

Clone a skill `music-composition` na raiz e crie o ambiente virtual unificado **`.venv`** (detectado automaticamente pelo `electron/main.js`):

#### Windows (PowerShell)
```powershell
git clone --depth 1 https://github.com/SJY051/music-composition.git music-composition
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r music_ai_module\requirements.txt
pip install pytest httpx   # para rodar os testes automatizados
```

#### macOS / Linux
```bash
git clone --depth 1 https://github.com/SJY051/music-composition.git music-composition
python3 -m venv .venv
source .venv/bin/activate
pip install -r music_ai_module/requirements.txt
pip install pytest httpx
```

#### Empacotar Servidor IA Standalone (PyTorch + MIDI-GPT embutidos em `dist-ai/`)
```bash
# Opcional: gera dist-ai/chordplanner-ai(.exe) via PyInstaller para distribuir sem exigir Python do usuário
npm run ai:build -- --install-pyinstaller
```

#### Executando e testando o servidor IA
```bash
# Iniciar servidor HTTP local (127.0.0.1:8765)
npm run ai:server
# ou diretamente:
python -m music_ai_module.server

# Rodar a suíte de testes Python (61 testes)
python -m pytest music_ai_module/tests/ -v

# Execução direta via CLI (stdin JSON -> stdout JSON)
python -m music_ai_module.cli < music_ai_module/tests/fixtures/sample_request.json
```

> **Checkpoints & GPU:** os pesos de `Metacreation/MIDI-GPT` são buscados automaticamente em `~/.cache/huggingface/hub/models--Metacreation--MIDI-GPT` (ou baixados pelo endpoint `POST /models/download` / `huggingface-cli login`). Em máquinas sem GPU CUDA, recomenda-se usar `yellow_small` ou `expressive_medium` com `num_candidates = 1`. Mais detalhes em [`music_ai_module/README.md`](music_ai_module/README.md).

---

### 4. Empacotar o App de Desktop (Electron)

#### Windows (PowerShell)
Se não tiver Node.js instalado globalmente, `scripts/env.ps1` baixa um Node portátil para `.tools\node`:

```powershell
powershell -ExecutionPolicy Bypass -NoExit -File .\scripts\env.ps1   # opcional
npm ci
node node_modules/electron/install.js   # caso o npm bloqueie scripts de instalação do Electron
npm run app:samples                     # opcional: embute samples offline em desktop-samples/
npm run app                             # abre o app desktop em modo local
npm run app:dist:win                    # gera release\ChordPlanner-Setup-<versão>.exe (NSIS, x64)
```

#### macOS (`arm64`)
```bash
npm ci
node node_modules/electron/install.js   # se necessário
npm run app:samples                     # opcional: baixa samples para desktop-samples/
npm run app                             # abre o app desktop
npm run app:dist                        # gera release/ChordPlanner-<versão>-arm64.dmg
```

- `electron/main.js` serve o build via `app://chordplanner/`, gerencia o ciclo de vida do servidor de IA em porta dinâmica (`8765..8785`), faz cache de samples em `userData/samples/` e armazena bancos SoundFont2 baixados/importados em `userData/soundfonts/`.
- Variáveis úteis para diagnóstico: `CHORDPLANNER_OFFLINE=1` (simula ausência de rede mantendo localhost de IA ativo) e `CHORDPLANNER_DEBUG=1` (registra permissões e logs de rede).

---

## 🎼 Estrutura do Código

- `src/core/` — teoria musical pura e testada (escalas, acordes, diatônicos, modificadores, voicings, análise funcional, tempo, arranjo, braço de violão, prática, melodia, `drums.ts`, `bassline.ts`, `multiResize.ts`, auto-harmonização, notação e roda Camelot).
- `src/ai/` — cliente HTTP tipado (`client.ts`), gerador determinístico offline (`skillFallback.ts`) e motor de refinamento por instrumento (`trackImprove.ts`).
- `music_ai_module/` — módulo Python neuro-simbólico (`symbolic_engine/`, `generative_engine/`, `io_bridge/`, `orchestrator.py`, `server.py`, `cli.py`).
- `src/audio/` — motor de áudio 4-bus (`engine.ts`, `player.ts`, `loaders.ts`, `instruments.ts` com 210 timbres, `drumSynth.ts` GM offline, `sf2Synth.ts` / `sf2Store.ts` / `sf2Catalog.ts` com `spessasynth_lib` AudioWorklet).
- `src/state/` — store Zustand com Undo/Redo atômico (`commit`), `trackOrder`, `timelineZoom`, mixer 4-bus e persistência em `localStorage`.
- `src/export/` — importação (`midiImport.ts`) e exportação MIDI multitrack (`.mid`), MusicXML, ABC, ChordPro, texto, JSON (`v3` com migração automática) e link compartilhável (`#s=…`).
- `src/ui/` — componentes React (`Dock`, `Arrangement`, `MelodyTrack`, `Progression`, `DrumsTrack`, `BasslineTrack`, `ChordWheel`, `ModifierPanel`, `AIPanel`, `SoundFontManager`, `InstrumentPicker`, `FileMenu` / `MidiImportModal`).
- `src/sw/` e `src/pwa.ts` — service worker gerado no build (`vite.config.ts`) para uso offline como PWA.

---

Veja também: [`DESIGN.md`](DESIGN.md) · [`ROADMAP_FINAL.md`](ROADMAP_FINAL.md) · [`ROADMAP_FUTURO.md`](ROADMAP_FUTURO.md) · [`music_ai_module/README.md`](music_ai_module/README.md).
