# ChordPlanner — Roadmap de Implementação (`ROADMAP.md`)

> Baseado em [`PLAN.md`](PLAN.md), [`CHORDPLANNER_UPGRADE.md`](CHORDPLANNER_UPGRADE.md), [`DESIGN.md`](DESIGN.md) e [`ROADMAP_FINAL.md`](ROADMAP_FINAL.md).
> Combina o **Módulo Neuro-Simbólico** (`music-composition` Skill + `Metacreation/MIDI-GPT` v0.4.2) com o **Estúdio Multitrack Sincronizado** (Arranjo, Melodia, Acordes/Harmonia, Bateria GM e Bassline).

---

## 1. Visão Geral da Arquitetura Multitrack + Neuro-Simbólica

```mermaid
graph TB
    subgraph ChordPlanner_App [🎹 ChordPlanner (React 19 + TS + Zustand + Tone.js/smplr)]
        Dock[Dock Multitrack Reordenável + Scroll/Zoom Locked]
        Lanes[5 Pistas: Arranjo · Melodia · Acordes · Bateria GM · Bassline]
        Store[Store + Sessão: Block chords/melody/drums/bassline + trackOrder + timelineZoom]
        Audio[Motor de Áudio 4-Bus: chords · melody · drums GM Synth/Kit · bass]
        BridgeTS[Ponte IA TS: Camelot · client.ts · skillFallback.ts]
    end

    subgraph Music_AI_Module [🧠 Módulo Python `music_ai_module` (FastAPI + CLI)]
        Orchestrator[MusicAIOrchestrator]
        Symbolic[Motor Simbólico: SkillLoader · LLMPlanner · PrimerBuilder · Validator]
        Generative[Motor Generativo: MIDI-GPT 0.4.2 + ControlsMapper]
        IO[Bridge I/O: AppExporter & AppImporter]
    end

    Dock --> Lanes
    Lanes <--> Store
    Store --> Audio
    Store <--> BridgeTS
    BridgeTS <--> Orchestrator
    Orchestrator --> Symbolic --> Generative --> IO --> BridgeTS
```

---

## 2. Histórico Concluído — Módulo Neuro-Simbólico Base (v0.2.0 – v0.2.2)

- [x] **Fase 1 — Ambiente Python, Configuração e Contrato de Dados (`music_ai_module/`)**
  - `config.py`, `schemas.py` (Pydantic v2 estrito, `CamelotKey`, `TrackRole` com `melody/chords/bass/drums/pad`), cache HF local (`Metacreation/MIDI-GPT`).
- [x] **Fase 2 — Motor Simbólico (`music_ai_module/symbolic_engine/`)**
  - `skill_loader.py`, `llm_planner.py`, `primer_builder.py`, `validator.py`.
- [x] **Fase 3 — Motor Generativo MIDI-GPT e Bridge I/O (`generative_engine/`, `io_bridge/`)**
  - `model_manager.py`, `controls_mapper.py`, `midi_gpt_wrapper.py`, `app_exporter.py`, `app_importer.py`.
- [x] **Fase 4 — Orquestrador Python, CLI, Servidor FastAPI e Testes (`music_ai_module/`)**
  - `orchestrator.py`, `cli.py`, `server.py`, `tests/test_pipeline.py`, `README.md`.
- [x] **Fase 5 — Integração Frontend/Desktop Inicial (`src/core/camelot.ts`, `src/ai/`, `src/ui/AIPanel/`, `electron/`)**
  - Roda Camelot, cliente HTTP, modo Offline Skill para acordes/melodia, `AIPanel` e auto-start no Electron.

---

## 3. Fases Atuais — Estúdio Multitrack: Bateria, Bassline, Scroll/Zoom Locked e Reordenação (v0.3.0)

### Fase 6 — Core de Dados & Persistência (`src/core/drums.ts`, `src/core/bassline.ts`, `src/core/song.ts`, `src/export/`)
- **Objetivo:** Estender o modelo musical de `Block`, `Song` e `Expanded` com suporte de primeira classe a `drums` (GM `35–81`) e `bassline` (`24–64`), incluindo Casa 2 (`drumsEnding`, `basslineEnding`), duração unificada (`blockBeats`) e serialização/migração `v2 → v3` sem quebra.
- **Entregáveis:** `src/core/drums.ts`, `src/core/bassline.ts`, atualização de `src/core/song.ts`, `src/export/json.ts`, `src/export/migrate.ts` e testes unitários.

### Fase 7 — Motor de Áudio 4-Bus, Kit de Bateria GM Híbrido, Baixos e Exportação MIDI
- **Objetivo:** Habilitar reprodução imediata offline de bateria (kick, snare, clap, hi-hats com choke, toms, crash, ride, percussões) e baixos dedicados com mixer independente de 4 canais (`chords`, `melody`, `drums`, `bass`), roteamento dry para graves/percussão e exportação MIDI multitrack (canal 10 bateria, canal 3 baixo).
- **Entregáveis:** `src/audio/drumSynth.ts`, atualização de `src/audio/status.ts`, `src/audio/instruments.ts`, `src/audio/loaders.ts`, `src/audio/render.ts`, `src/audio/player.ts`, `src/audio/midi.ts`, `src/audio/engine.ts`, `src/export/midi.ts`, `src/core/notation.ts`.

### Fase 8 — Estado Global, Sessão e Conectividade IA (MIDI-GPT + Offline Skill)
- **Objetivo:**
  1. Expor ações de edição/mixagem/reordenação (`trackOrder`, `moveTrack`, `timelineZoom`) e `applyAIGeneration` completo (incluindo `drums` e `bassline` no mesmo passo de Undo/Redo) em `src/state/store.ts` e `src/state/repository.ts`.
  2. Conectar efetivamente `bassTrack.notes` e `drumsTrack.notes` retornados pelo **MIDI-GPT** em `src/core/camelot.ts` e `src/ai/client.ts` (corrigindo a ausência da bassline gerada e adicionando geração real de bateria).
  3. Implementar geradores determinísticos de bateria GM e bassline por gênero em `src/ai/skillFallback.ts`.

### Fase 9 — UI das Pistas (`DrumsTrack`, `BasslineTrack`), Scroll/Zoom Locked Universal, Reordenação (▲/▼) e `AIPanel`
- **Objetivo:**
  1. Criar `src/ui/Drums/DrumsTrack.tsx` (Drum Roll GM com peças, presets de groove, preview sonoro, mixagem e edição) e `src/ui/Bassline/BasslineTrack.tsx` (Piano Roll grave conectado à bassline da IA com coloração harmônica e edição).
  2. Refatorar `src/ui/Layout/Dock.tsx` e as pistas (`Arrangement`, `MelodyTrack`, `Progression`, `DrumsTrack`, `BasslineTrack`) para suportar:
     - Ordem padrão `Arranjo → Melodia → Acordes/Harmonia → Bateria → Bassline` modificável para cima/baixo (`▲`/`▼`).
     - **Scroll horizontal e zoom 100% locked** em todas as pistas (incluindo `Ctrl+Wheel`, `timelineFit` e agulha de playhead sincronizada).
  3. Atualizar `src/ui/AIPanel/AIPanel.tsx` (modos Bateria e Bassline + checkboxes por faixa em Bloco Completo e Inpainting) e `src/ui/Transport/MidiPanel.tsx`.

### Fase 10 — Exportação Completa (Partitura/MIDI/Desktop), Testes Ponta a Ponta, Revisão de Diff e Grafo
- **Objetivo:**
  1. Exportar `bassline` explícita na pauta/clave de Fá em MusicXML/ABC (`notation.ts`, `musicxml.ts`, `abc.ts`), repassar canais MIDI de bateria/baixo em `ExportMenu`, adicionar atalhos de zoom global (`Ctrl++`/`Ctrl+-`/`Ctrl+0`) e garantir compatibilidade desktop/Electron.
  2. Cobrir todas as novas interações (ordem padrão das 5 pistas, reordenação `▲`/`▼`, scroll/zoom locked, bateria e bassline via MIDI-GPT/Skill) com testes automatizados (`vitest`, `pytest`), submeter o diff completo ao agente `revisor` (**Neon**) e validar todos os quality gates (`oxlint`, `tsc -b && vite build`, `vitest run`, `pytest`).

---

## 4. Critérios de Pronto (Definition of Done)

1. `npm run lint` (`oxlint`) — 0 erros e 0 warnings.
2. `npm run build` (`tsc -b && vite build`) — exit code 0.
3. `npm test` (`vitest run`) — 100% dos testes passando (incluindo novos testes de bateria, bassline, conversão IA, scroll/zoom locked e reordenação).
4. `pytest music_ai_module/tests/ -v` — 100% passando (quando o backend Python for tocado).
5. Revisão final por agente `revisor` (Pro) sem bugs ou regressões pendentes.
