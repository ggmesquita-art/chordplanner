# ChordPlanner — Plano Operacional de Tarefas (`TASK.md`)

> Referência arquitetural: [`PLAN.md`](PLAN.md), [`ROADMAP.md`](ROADMAP.md) e [`.agents/ROUTING.md`](.agents/ROUTING.md).
> **Orquestração:** Antigravity nativa (`.agents/AGENTS.md`) — **sem orquestração do Orca**.

---

## 1. Alocação de Agentes, Modelos e Níveis de Esforço (Antigravity)

| Papel | Agente `.agents/agents/` | Modelo (`swarm` nativo) | Esforço | Fallback (`invoke_subagent`) |
|---|---|---|---|---|
| **Orquestrador** (arquitetura, integração, decisão) | Sessão principal | `gemini-4-neon-high` | **Alto** | Sessão principal |
| **Exploração / Varredura** | `explorador` | `gemini-3.8-flash-medium` | **Médio** | `flash` |
| **Quality Gates** (lint, build, testes) | `verificador` | `gemini-3.8-flash-low` | **Baixo** | `flash` |
| **Execução estrutural / CRUD / testes** | `executor` | `gemini-4-hydrogen-medium` | **Médio** | `pro` |
| **Execução complexa (Áudio, UI, Dock)** | `executor` | `gemini-4-hydrogen-high` | **Alto** | `pro` |
| **Integração IA Python ↔ TypeScript** | `arquiteto-ia` | `gemini-4-hydrogen-high` | **Alto** | `pro` |
| **Revisão independente de diff** | `revisor` | `gemini-4-neon-high` | **Alto** | `inherit` (Neon) |

> **Nota técnica:** `invoke_subagent` aceita apenas os aliases genéricos (`flash_lite | flash | pro | inherit`), enquanto o `swarm` nativo do Antigravity aceita o nome completo do modelo (ex.: `gemini-4-hydrogen-medium`, `gemini-4-hydrogen-high`, `gemini-4-neon-high`, `gemini-3.8-flash-low`).

---

## 2. Histórico Concluído (Fases 1–5 — Módulo Neuro-Simbólico v0.2.x)

- [x] **Task 1** — Setup do Pacote Python, Configuração e Schemas (`music_ai_module` Base)
- [x] **Task 2** — Módulo Puro TypeScript de Camelot e Conversão IA (`src/core/camelot.ts`)
- [x] **Task 3** — Motor Simbólico (`music_ai_module/symbolic_engine/`)
- [x] **Task 4** — Motor Generativo MIDI-GPT e Bridge I/O (`generative_engine/` e `io_bridge/`)
- [x] **Task 5** — Orquestrador Principal, CLI, Servidor FastAPI, Testes Integrados e Docs (`music_ai_module/`)
- [x] **Task 6** — Integração Inicial na Interface do ChordPlanner (`src/ai/`, `src/ui/AIPanel/`, `src/state/store.ts`)

---

## 3. DAG de Tarefas (Fases 6–10 — Estúdio Multitrack v0.3.0)

### Task 7 — Core de Dados: Bateria GM, Bassline, `Block`/`Song`/`Expanded` e Persistência JSON/Migração
- **Status:** `- [x] Concluída` *(557 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `executor` · `gemini-4-hydrogen-medium` (fallback `flash`/`pro`) · **Esforço: Médio** (~20 min)
- **Dependências:** Nenhuma
- **Escopo de Arquivos:** `src/core/drums.ts`, `src/core/bassline.ts`, `src/core/song.ts`, `src/export/json.ts`, `src/export/migrate.ts`, `src/core/drums.test.ts`, `src/core/bassline.test.ts`.

---

### Task 8 — Motor de Áudio 4-Bus, Kit de Bateria GM Híbrido, Baixos e Exportação MIDI/Notação
- **Status:** `- [x] Concluída` *(566 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `executor` · `gemini-4-hydrogen-high` (fallback `pro`) · **Esforço: Alto** (~30 min)
- **Dependências:** Task 7
- **Escopo de Arquivos:** `src/audio/drumSynth.ts`, `src/audio/drumSynth.test.ts`, `src/audio/status.ts`, `src/audio/instruments.ts`, `src/audio/loaders.ts`, `src/audio/render.ts`, `src/audio/player.ts`, `src/audio/midi.ts`, `src/audio/engine.ts`, `src/export/midi.ts`, `src/export/json.ts`, `src/state/repository.ts`, `src/audio/render.test.ts`.

---

### Task 9 — Store Global, Sessão, `trackOrder`, `timelineZoom` e Ações de Bateria/Bassline
- **Status:** `- [x] Concluída` *(578 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `executor` · `gemini-4-hydrogen-medium` (fallback `pro`) · **Esforço: Médio** (~20 min)
- **Dependências:** Task 7, Task 8
- **Escopo de Arquivos:**
  - `src/state/repository.ts`
  - `src/state/store.ts`
  - `src/state/repository.test.ts`
  - `src/state/store.test.ts`
- **Objetivo:**
  1. Definir `TrackLaneId = "arrangement" | "melody" | "chords" | "drums" | "bassline"` e `DEFAULT_TRACK_ORDER = ["arrangement", "melody", "chords", "drums", "bassline"]`.
  2. Persistir em `Session`: `trackOrder`, `dockPanels` (`arrangement`, `melody`, `progression`, `drums`, `bassline`), `drumsVisible`, `basslineVisible`, `drumsGrid`, `basslineGrid`, `timelineZoom` (default `56`, clamped em `[32..128]`), `mixer` (4 buses) e `midi` (`drumsChannel: 10`, `bassChannel: 3`) com sanitização retrocompatível.
  3. Implementar ações no `useStore`: CRUD/toggle/seleção de `drums` (`toggleDrumNote`, `upsertDrumNote`, `removeDrumNote`, `clearDrums`, `setDrumsNotes`, `selectDrumNote`, `setDrumsGrid`, `setDrumsVisible`, `setDrumsInstrument`) e `bassline` (`upsertBassNote`, `updateBassNote`, `removeBassNote`, `clearBassline`, `snapBlockBasslineToScale`, `selectBassNote`, `setBasslineGrid`, `setBasslineVisible`, `setBassInstrument`), além de `moveTrack(id, dir)`, `setTrackOrder(order)` e `setTimelineZoom(pxPerBeat)`.
  4. Estender `applyAIGeneration` para aceitar `drums?: DrumNote[]`, `bassline?: BassNote[]`, `drumsInstrument?: InstrumentId`, `bassInstrument?: InstrumentId` em um único `commit` atômico (Undo/Redo).
  5. Atualizar `contentHash`, `cloneBlock`, `fixSelection`, `tidyEnding`, `clearEnding` e `setTonic` (transpõe `bassline`/`basslineEnding`; **nunca** transpõe `drums`/`drumsEnding`).
- **Verificação (`verificador` · `gemini-3.8-flash-low`):** `npm run lint`, `npm run build`, `npx vitest run src/state/`.

---

### Task 10 — Integração IA Completa (MIDI-GPT + Offline Skill) para Bateria e Bassline
- **Status:** `- [x] Concluída` *(585 testes Vitest + 52 testes Pytest + oxlint e build passando)*
- **Agente / Modelo / Esforço:** `arquiteto-ia` · `gemini-4-hydrogen-high` (fallback `pro`) · **Esforço: Alto** (~30 min)
- **Dependências:** Task 7, Task 9 *(pode rodar em paralelo com Task 9 na parte pura `camelot.ts` / `music_ai_module/` se necessário, mas sequencial após Task 9 evita conflito de tipos em `AIBlockPatch`)*
- **Escopo de Arquivos:**
  - `src/core/camelot.ts`
  - `src/core/camelot.test.ts`
  - `src/ai/client.ts`
  - `src/ai/client.test.ts`
  - `src/ai/skillFallback.ts`
  - `src/ai/skillFallback.test.ts`
  - `music_ai_module/symbolic_engine/primer_builder.py` *(se necessário para geração/primer de bateria)*
  - `music_ai_module/tests/test_pipeline.py`
- **Objetivo:**
  1. Adicionar conversores puros `basslineToNoteEvents`, `noteEventsToBassline`, `drumsToNoteEvents`, `noteEventsToDrums` em `src/core/camelot.ts` (preservando notas GM `35–81` e baixo `24–64`).
  2. Atualizar `src/ai/client.ts`:
     - Incluir modos `"drums"` e `"bass"` em `AIGenMode`, mais opções `includeDrums` / `includeBass` em `AIGenerationOptions`.
     - Enviar `bassline` e `drums` existentes como `input_tracks` quando relevante e incluir `"drums"` / `"bass"` em `target_tracks`.
     - **Conectar efetivamente `bassTrack.notes` → `patch.bassline`** (corrigindo o descarte da bassline do Music-GPT) e **`drumsTrack.notes` → `patch.drums`** + `drumsInstrument` em `generationResultToBlockPatch`.
  3. Implementar geradores determinísticos musicais em `src/ai/skillFallback.ts`:
     - **Bateria GM** (kick, snare, clap, rimshot, hi-hats fechado/aberto, crash, ride, percussões) adaptada por gênero (`pop`, `rock`, `jazz`, `bossa`, `lofi`, `funk`, `electronic`, `trap`, `rnb`, `cinematic`), compasso e densidade.
     - **Bassline** harmônica (walking, root-5th, funk syncopated, bossa tumbao, 8th rock, sub-bass) seguindo os acordes do bloco.
  4. Validar no `music_ai_module` a geração real de `drums` e `bass` via `pytest`.
- **Verificação (`verificador` · `gemini-3.8-flash-low`):** `npm run lint`, `npm run build`, `npx vitest run src/core/camelot.test.ts src/ai/`, `pytest music_ai_module/tests/ -v`.

---

### Task 11 — UI das Novas Pistas: `DrumsTrack` (Bateria/Percussão GM) e `BasslineTrack` (Bassline)
- **Status:** `- [x] Concluída` *(588 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `executor` · `gemini-4-hydrogen-high` (fallback `pro`) · **Esforço: Alto** (~30 min)
- **Dependências:** Task 9, Task 10
- **Escopo de Arquivos:**
  - `src/ui/Drums/drumPresets.ts` *(novo)*
  - `src/ui/Drums/DrumsTrack.tsx` *(novo)*
  - `src/ui/Bassline/BasslineTrack.tsx` *(novo)*
  - `src/ui/Melody/timelineLayout.ts`
  - `src/ui/Melody/TrackMixControls.tsx`
  - `src/ui/InstrumentPicker/InstrumentPicker.tsx` *(se precisar de filtro opcional `filter?: "all" | "drums" | "bass" | "melodic"`)*
  - `src/index.css`
- **Objetivo:**
  1. Atualizar `laneTotalBeats` em `timelineLayout.ts` para considerar `drumsEndBeat` e `basslineEndBeat`, e ampliar `TrackMixControls` para os 4 buses (`chords`, `melody`, `drums`, `bass`).
  2. Criar `src/ui/Drums/drumPresets.ts` (presets rápidos de groove por estilo) e `src/ui/Drums/DrumsTrack.tsx`:
     - Drum Roll GM alinhado a `LANE_GUTTER_PX = 52px` e `pxPerBeat` (mostra peças principais + quaisquer peças GM extras presentes nos eventos da IA para nunca ocultar notas do MIDI-GPT).
     - Clique alterna hit com preview sonoro imediato; clique no rótulo do eixo toca preview da peça; seletor de kit, canal MIDI (default 10), `TrackMixControls`, grade (`1/16`, `1/8`, `1/4`), seletor de preset rápido, atalho `✨ Gerar Bateria`, controles de zoom/reordenação `▲`/`▼`, colapso e limpar.
  3. Criar `src/ui/Bassline/BasslineTrack.tsx`:
     - Piano Roll grave (`E1–C4`, auto-expansível se a IA gerar fora da faixa) alinhado a `LANE_GUTTER_PX = 52px` e `pxPerBeat`, com coloração harmônica (fundamental, 5ª, nota do acorde, passagem), edição completa (clique/arraste/resize/delete), seletor de baixo, canal MIDI (default 3), `TrackMixControls`, grade, `⚠ Ajustar à escala`, atalho `✨ Gerar Bassline`, controles de reordenação `▲`/`▼`, colapso e limpar.
- **Verificação (`verificador` · `gemini-3.8-flash-low`):** `npm run lint`, `npm run build`, `npm test`.

---

### Task 12 — Dock Unificado: Scroll & Zoom Locked nas 5 Pistas + Reordenação (`▲`/`▼`) + `AIPanel` e `MidiPanel`
- **Status:** `- [x] Concluída` *(588 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `executor` · `gemini-4-hydrogen-high` (fallback `pro`) · **Esforço: Alto** (~30 min)
- **Dependências:** Task 11
- **Escopo de Arquivos:**
  - `src/ui/Layout/Dock.tsx`
  - `src/ui/Arrangement/Arrangement.tsx`
  - `src/ui/Melody/MelodyTrack.tsx`
  - `src/ui/Progression/Progression.tsx`
  - `src/ui/AIPanel/AIPanel.tsx`
  - `src/ui/Transport/MidiPanel.tsx`
  - `src/ui/hooks.ts` *(passar `drumsChannelFor` e `bassChannelFor` ao `play()`)*
  - `src/index.css`
- **Objetivo:**
  1. Refatorar `Dock.tsx` para renderizar dinamicamente as 5 pistas conforme `trackOrder` (default: **Arranjo → Melodia → Acordes/Harmonia → Bateria → Bassline**).
  2. Implementar **Scroll Horizontal Locked** e **Zoom Locked** (`timelineZoom` no store + `timelineFit` + `Ctrl+Wheel` em qualquer pista) compartilhados por **todas as 5 pistas** (1:1 pixel-locked entre `Melodia`, `Acordes`, `Bateria` e `Bassline`, e largura/scroll acoplados ao zoom no `Arranjo`, além da agulha `playhead-needle` sincronizada a 60fps em todas).
  3. Adicionar botões `▲` / `▼` acessíveis no cabeçalho de todas as 5 pistas + toggles rápidos de visibilidade para `Melodia`, `Bateria` e `Bassline`.
  4. Atualizar `AIPanel.tsx` com modos `Gerar Bateria` e `Gerar Bassline`, checkboxes de faixas (`Acordes`, `Melodia`, `Bateria`, `Bassline`) em `Bloco Completo` e `Inpainting`, e feedback claro da quantidade de notas de baixo e bateria aplicadas.
  5. Atualizar `MidiPanel.tsx` com canais MIDI padrão de `Bateria` (10) e `Bassline` (3) e garantir que `hooks.ts` repasse `drumsChannelFor` e `bassChannelFor` para `play()`.
- **Verificação (`verificador` · `gemini-3.8-flash-low`):** `npm run lint`, `npm run build`, `npm test`.

---

### Task 13 *(extra recomendada)* — Exportação de Partitura (MusicXML/ABC) com Bassline Explícita, Atalhos de Zoom & Compatibilidade Desktop
- **Status:** `- [x] Concluída` *(21/21 scoreExports + 588 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `executor` · `gemini-4-hydrogen-medium` (fallback `pro`) · **Esforço: Médio** (~20 min)
- **Dependências:** Task 12
- **Escopo de Arquivos:**
  - `src/core/notation.ts`
  - `src/export/musicxml.ts`
  - `src/export/abc.ts`
  - `src/ui/ExportMenu/ExportMenu.tsx` *(repassar canais `drumsChannel` / `bassChannel` ao `songToMidi`)*
  - `src/App.tsx` *(atalhos `Ctrl++` / `Ctrl+-` / `Ctrl+0` para o zoom global locked, respeitando inputs focados)*
  - `src/export/scoreExports.test.ts`
- **Objetivo:**
  1. Em `src/core/notation.ts`, `musicxml.ts` e `abc.ts`: quando o bloco tiver `bassline` explícita (`bassEvents`), exportar a linha de baixo real na pauta/voz de Baixo (clave de Fá) em vez de reduzir apenas à fundamental sustentada dos acordes (mantendo fallback legado quando não houver `bassline`).
  2. Garantir em `ExportMenu.tsx` que a exportação `.mid` passe os canais configurados de `drums` (10) e `bass` (3) do store.
  3. Adicionar atalhos globais de teclado para zoom (`Ctrl+=` / `Ctrl+-` / `Ctrl+0`) ligados ao `timelineZoom` locked do Dock sem interferir em campos de texto nem no zoom nativo fora do editor.
  4. Garantir que `mirrorSamples` (`src/desktop/mirrorSamples.ts`) e os novos instrumentos sampleados (`drum-808`, `drum-lm2`, `drum-rz1`, baixos `soundfont`) não quebrem o modo offline Electron.
- **Verificação (`verificador` · `gemini-3.8-flash-low`):** `npm run lint`, `npm run build`, `npx vitest run src/export/ src/ui/app.smoke.test.tsx`.

---

### Task 14 — Testes Integrados de UI/Exportação, Revisão Independente (`revisor` Neon) e Atualização do Grafo
- **Status:** `- [x] Concluída` *(600 testes Vitest + 52 testes Pytest + 9 achados da revisão Neon corrigidos + oxlint e build passando)*
- **Agente / Modelo / Esforço:**
  - Escrita de testes: `executor` · `gemini-4-hydrogen-medium` (fallback `pro`) · **Esforço: Médio** (~20 min)
  - Revisão de diff: `revisor` · `gemini-4-neon-high` (fallback `inherit`) · **Esforço: Alto** (~15 min)
  - Validação final: `verificador` · `gemini-3.8-flash-low` (fallback `flash`) · **Esforço: Baixo** (~5 min)
- **Dependências:** Task 13
- **Escopo de Arquivos:**
  - `src/ui/dockTracks.test.tsx` *(novo)*
  - `src/ui/aiPanel.test.tsx`
  - `src/audio/midi.test.ts`
- **Objetivo:**
  1. Criar `src/ui/dockTracks.test.tsx` testando:
     - Ordem padrão exata (`Arranjo → Melodia → Acordes/Harmonia → Bateria → Bassline`).
     - Reordenação para cima e para baixo (`▲`/`▼`) com persistência na store.
     - Scroll horizontal locked entre as pistas (alterar `scrollLeft` em uma propaga às demais) e Zoom locked (alterar zoom propaga o mesmo `pxPerBeat` para todas as 5 pistas).
     - Interação básica em `DrumsTrack` (toggle hit + preset) e `BasslineTrack` (exibição da bassline gerada + limpeza).
  2. Atualizar `src/ui/aiPanel.test.tsx` cobrindo geração de Bateria e aplicação real da Bassline retornada pelo `MIDI-GPT` / Skill Fallback.
  3. Submeter o diff completo ao agente `revisor` (**Neon**) e corrigir qualquer achado `CRÍTICO` / `ALTO` / `MÉDIO`.
  4. Rodar todos os quality gates (`npm run lint`, `npm run build`, `npm test`, `pytest music_ai_module/tests/ -v`) e atualizar o grafo de conhecimento (`/graphify update`).

---

## 4. Evolução IA v0.3.1 — Otimização MIDI-GPT, Critic Pós-Geração (Skill `music-composition`) & Geração Individual por Checkboxes

### Task 15 — Backend IA: Otimização de Parâmetros `midigpt` 0.4.2 + Critic Pós-Geração + Auto-Reparo (`music_ai_module/`)
- **Status:** `- [x] Concluída` *(61 testes Pytest passando)*
- **Agente / Modelo / Esforço:** `arquiteto-ia` · `gemini-4-hydrogen-high` · **Esforço: Alto** (~30 min)
- **Escopo de Arquivos:** `music_ai_module/schemas.py`, `music_ai_module/symbolic_engine/validator.py`, `music_ai_module/generative_engine/controls_mapper.py`, `music_ai_module/generative_engine/midi_gpt_wrapper.py`, `music_ai_module/orchestrator.py`, `music_ai_module/tests/*.py`.
- **Objetivo:**
  1. Corrigir atributos tóxicos em tracks vazias (`silence_proportion`, `pitch_range`, `pitch_class_set`, `nomml`), implementar 3 modos de rigor harmônico (`strict`, `balanced`, `creative` com `shape: normal`), calibrar `note_duration` por `TrackRole`, `top_p=0.92`, `temperature_escalation=1.15`, `mask_k=1`, `num_candidates` (`run_variations`) e preservar/mesclar `primer_score` com `remix`.
  2. Evoluir `SymbolicValidator` para auditar por `(role, bar)` guiado pela skill `music-composition` (escala+acorde do plano, compassos mudos, anti-monotonia, coerência de baixo, auditoria real de `DRUMS`, voice-leading por pista) retornando `overall_score`, `failed_bars`, `failed_roles`, `metrics_by_role` e `suggestions`.
  3. Implementar cascata de auto-reparo no `orchestrator.py` (`auto_repair=True`): seleção Best-of-N + máx. 1 auto-inpaint cirúrgico (falha local) ou 1 retry ajustado (falha global), mantendo o melhor score.
  4. Garantir isolamento estrito ao gerar 1 ou mais faixas selecionadas preservando intactas as pistas de contexto.

---

### Task 16 — Frontend IA: Checkboxes de Geração Individual Isolada (Harmonia / Melodia / Bassline / Bateria) + Controles Otimizados & Diagnóstico Pós-Geração
- **Status:** `- [x] Concluída` *(606 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `executor` · `gemini-4-hydrogen-high` · **Esforço: Alto** (~30 min)
- **Escopo de Arquivos:** `src/ai/client.ts`, `src/ai/skillFallback.ts`, `src/ui/AIPanel/AIPanel.tsx`, `src/index.css`, `src/ai/client.test.ts`, `src/ai/skillFallback.test.ts`, `src/ui/aiPanel.test.tsx`.
- **Objetivo:**
  1. Interface centrada em **checkboxes de faixas alvo** (`Harmonia / Acordes`, `Melodia`, `Bassline`, `Bateria`) + atalhos de 1 clique (`Só Harmonia`, `Só Melodia`, `Só Bassline`, `Só Bateria`, `Todas`) + escopo (`Gerar no bloco` vs `Refazer compassos / Inpainting`).
  2. Garantir geração individual isolada preservando intactas as demais pistas do bloco (e enviando-as como contexto em `input_tracks`), tanto online (MIDI-GPT) quanto offline (Skill Fallback).
  3. Expor seletor **Rigor Harmônico** (`Estrito` / `Equilibrado` / `Criativo`), toggle **Auto-verificar e corrigir com Skill**, e gaveta **Avançado / Por Pista** (densidade por pista, `top_p`, `num_candidates`, `remix_strength`, `seed`).
  4. Exibir card pós-geração completo (`overall_score`, `metrics_by_role`, `warnings`, `suggestions`, `failed_bars`, `repair_summary`) com botões de 1 clique **🔧 Refazer compassos fracos**, **✨ Nova variação** e **⚠ Ajustar notas à escala**.

---

### Task 17 — Verificação Completa, Revisão de Diff e Atualização de Build (`dist/` + Desktop opcional)
- **Status:** `- [x] Concluída` *(3 achados da revisão corrigidos; oxlint 0 erros, tsc+vite build OK, 606 testes Vitest + 61 testes Pytest)*
- **Agente / Modelo / Esforço:** `verificador` (`gemini-3.8-flash-low`) + `revisor` (`gemini-4-neon-medium`)
- **Objetivo:** Validar `npm run lint`, `npm run build`, `npm test`, `pytest music_ai_module/tests/ -v`, auditar o diff das Tasks 15–16 e atualizar o build.

---

## 5. Expansão do Catálogo de Instrumentos (v0.3.2)

### Task 18 — Etapa 1: Catálogo Expandido (~170+ Timbres: GM 128, Mellotron, DrumMachine/DrumAbuse, Tone Synths) + Busca/Categorias no `InstrumentPicker`
- **Status:** `- [x] Concluída` *(210 instrumentos ativos; 615 testes Vitest, oxlint e build passando)*
- **Agente / Modelo / Esforço:** `catalog-audio-worker` (`gemini-4-hydrogen-high`) + `picker-ux-worker` (`gemini-4-hydrogen-medium`) + `verificador-3` (`gemini-3.8-flash-low`)
- **Escopo de Arquivos:** `src/audio/instruments.ts`, `src/audio/loaders.ts`, `src/audio/drumSynth.ts`, `src/audio/instruments.test.ts`, `electron/main.js`, `src/ui/InstrumentPicker/InstrumentPicker.tsx`, `src/index.css`, `src/ui/pickers.test.tsx`.
- **Objetivo:**
  1. Expandir `src/audio/instruments.ts` com os 128 timbres GM (`Soundfont`), bancos `Mellotron`, extras de `ElectricPiano`/`Mallet`, `DrumMachine` (`MFB-512`, `Roland CR-8000`) + curadoria de ~15–20 drum machines clássicas do `DrumAbuse`, e ~10 novos Tone Synths 100% offline.
  2. Adicionar loaders `mellotron`, `drum-abuse` (com adaptador GM + fallback para `drumSynth`) e os novos presets Tone em `src/audio/loaders.ts`, verificando hosts permitidos em `electron/main.js`.
  3. Adicionar busca instantânea por texto e filtro rápido por categoria no `InstrumentPicker.tsx` sem quebrar testes/acessibilidade existentes.

### Task 19 — Etapa 2: Motor SoundFont2/SF3 (`spessasynth_lib` AudioWorklet) + Download Direto do Musical Artifacts + Importação Local
- **Status:** `- [x] Concluída` *(624 testes Vitest, oxlint e build com `dist/spessasynth_processor.min.js` passando)*
- **Agente / Modelo / Esforço:** `sf2-engine-worker` (`gemini-4-hydrogen-high`) + `sf2-ui-worker` (`gemini-4-hydrogen-medium`) + `verificador-4` (`gemini-3.8-flash-low`)
- **Escopo de Arquivos:** `src/audio/sf2Store.ts`, `src/audio/sf2Synth.ts`, `src/audio/sf2Catalog.ts`, `src/audio/instruments.ts`, `src/audio/loaders.ts`, `src/export/json.ts`, `electron/main.js`, `electron/preload.cjs`, `vite.config.ts`, `src/ui/SoundFontManager/SoundFontManager.tsx`, `src/ui/InstrumentPicker/InstrumentPicker.tsx`, `src/ui/Header.tsx`, `src/index.css`, `src/audio/sf2.test.ts`, `src/ui/soundFontManager.test.tsx`.
- **Objetivo:**
  1. Integrar `spessasynth_lib` (AudioWorklet SF2/SF3 completo com filtros ressonantes, envelopes, LFOs e bateria GM) conectado aos 4 buses do mixer.
  2. Implementar persistência local de `.sf2`/`.sf3` (`userData/soundfonts/` via IPC no Electron + IndexedDB no navegador) e parse real de presets.
  3. Integrar busca e download direto da API real do **Musical Artifacts** (`musical-artifacts.com/artifacts.json?formats=sf2&q=...` + `/artifacts/{id}.json`), via IPC no Electron e proxy dev no Vite.
  4. Criar modal **Bancos SF2** (Baixar Online + Meus Bancos + Importar `.sf2`/`.sf3` local) e exibir presets instalados no `InstrumentPicker` com badge `SF2`.

---

## 6. Produtividade de Estúdio (v0.3.4) — Importação MIDI, Botão Improve por Pista e Seleção/Resize Múltiplo

### Task 20 — Importação de Arquivos MIDI (`.mid` / `.midi`) com Auto-Detecção de Pistas
- **Status:** `- [x] Concluída` *(testes em `midiImport.test.ts` + `fileMenu.test.tsx` passando)*
- **Agente / Modelo / Esforço:** `midi-import-worker` (`gemini-4-hydrogen-medium`)
- **Escopo de Arquivos:** `src/export/midiImport.ts`, `src/export/midiImport.test.ts`, `src/ui/FileMenu/MidiImportModal.tsx`, `src/ui/FileMenu/FileMenu.tsx`.
- **Objetivo:** Parsear `.mid`/`.midi` via `@tonejs/midi`, auto-detectar papel por pista (Bateria canal 10, Bassline GM 32–39/grave, Acordes polifônico, Melodia) e importar no bloco atual (com `Ctrl+Z`) ou como nova música puxando BPM e compasso.

### Task 21 — Botão `✨ Improve` por Pista (Skill `music-composition` + Refinamento por Tipo de Instrumento)
- **Status:** `- [x] Concluída` *(11 testes em `trackImprove.test.ts` + integração nas 4 pistas)*
- **Agente / Modelo / Esforço:** `improve-engine-worker` (`gemini-4-hydrogen-high`) + `tracks-enhance-worker` (`gemini-4-hydrogen-high`)
- **Escopo de Arquivos:** `src/ai/trackImprove.ts`, `src/ai/trackImprove.test.ts`, `src/ui/Progression/Progression.tsx`, `src/ui/Melody/MelodyTrack.tsx`, `src/ui/Bassline/BasslineTrack.tsx`, `src/ui/Drums/DrumsTrack.tsx`.
- **Objetivo:** Melhorar/enriquecer harmonia, melodia, bassline e bateria de forma idiomática por instrumento (sem manipular velocity para vibratos/DAW), com 1 passo de Undo.

### Task 22 — Seleção Múltipla de Notas & Redimensionamento em Conjunto (Bloco sem Shift / Por Elemento com Shift) + Build Windows Final
- **Status:** `- [x] Concluída` *(649 testes Vitest em 64 arquivos, oxlint 0 erros, build web e `ChordPlanner-Setup-0.3.0.exe` confirmados)*
- **Agente / Modelo / Esforço:** `multi-select-core-worker` (`gemini-4-hydrogen-medium`) + `tracks-enhance-worker` (`gemini-4-hydrogen-high`) + `verificador-5` (`gemini-3.8-flash-low`)
- **Escopo de Arquivos:** `src/core/multiResize.ts`, `src/core/multiResize.test.ts`, `src/state/store.ts`, `src/state/store.test.ts`, `src/ui/Melody/MelodyTrack.tsx`, `src/ui/Bassline/BasslineTrack.tsx`, `src/ui/Drums/DrumsTrack.tsx`, `src/index.css`, `src/ui/dockTracks.test.tsx`.
- **Objetivo:** Seleção múltipla (`Ctrl/Cmd+Clique`, `Shift+Clique`, marquee drag), movimentação/exclusão em lote, redimensionamento proporcional do bloco inteiro sem `Shift` vs redimensionamento individual por elemento segurando `Shift`, validação completa e build Windows `npm run app:dist:win`.
