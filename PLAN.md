# ChordPlanner — Plano Técnico de Arquitetura (`PLAN.md`)

> **Versão alvo:** `v0.3.0` — Pistas Multitrack Completas (**Bateria/Percussão GM** + **Bassline conectada ao MIDI-GPT**), **Scroll & Zoom Locked Universal** e **Reordenação Dinâmica de Pistas**.
> **Orquestração:** Antigravity (`explorador` Flash · `executor` Flash/Pro · `revisor` Pro · Orquestrador Neon).

---

## 1. Objetivos Funcionais

1. **Geração e Pista de Bateria (Drums & Percussão GM):**
   - Pista visual dedicada (`DrumsTrack`) no Dock, alinhada compasso-a-compasso com Acordes e Melodia.
   - Suporte a **kick, snare, clap, rimshot, hi-hats (closed/pedal/open com choke), toms, crash, ride e percussões** (padrão General MIDI notas `35–81`, preservando qualquer nota GM retornada pelo MIDI-GPT).
   - **Áudio imediato 100% offline** via sintetizador dedicado de bateria em Tone.js (`drumSynth.ts`) + opção de kits sampler (`smplr.DrumMachine`: `TR-808`, `LM-2`, `Casio-RZ1`) adaptados para GM com fallback automático para o sintetizador nas peças ausentes.
   - **Geração por IA (MIDI-GPT `TrackRole.DRUMS`)** + **gerador simbólico offline (`skillFallback.ts`)** por gênero/groove + **presets rápidos e edição manual** na grade.
   - Roteamento no **Canal MIDI 10** (Web MIDI e exportação `.mid`), sem transposição de tônica/escala (`fitToRange` desabilitado para bateria).

2. **Pista de Bassline Conectada à IA (MIDI-GPT + Offline Skill):**
   - Resolver a desconexão atual: o backend `music_ai_module` já gera `bassTrack` (`role === "bass"`, GM 32/33, notas reais em MIDI 28–55), mas `generationResultToBlockPatch` descartava `bassTrack.notes` e apenas configurava `block.bassInstrument`.
   - Nova pista visual dedicada (`BasslineTrack`, piano roll focado na região grave `E1–C4` / MIDI `28–60`, auto-expansível para notas fora da faixa) exibindo e permitindo editar a linha de baixo real gerada pelo Music-GPT ou pelo gerador offline.
   - Catálogo dedicado de baixos (`synth-bass`, `electric-bass-finger`, `electric-bass-pick`, `fretless-bass`, `slap-bass`, `synth-bass-1`, além de `contrabass`/`contrabass-pizz`).
   - Prioridade limpa no motor de áudio: quando o bloco possuir `bassline` explícita, toca as notas da pista de Bassline no bus `"bass"` (canal MIDI 3) e suprime o baixo automático sustentado dos acordes para evitar colisão grave; sem `bassline`, preserva 100% o comportamento legado de `bassInstrument`.

3. **Scroll Horizontal & Zoom Locked em Todas as Pistas:**
   - Um único estado de zoom (`timelineZoom` / `pxPerBeat`, com degraus `[32, 44, 56, 76, 100, 128]` + `timelineFit` "Ajustar na área visível") governa **todas as 5 pistas simultaneamente**.
   - As 4 pistas de edição do bloco (`Melodia`, `Acordes/Harmonia`, `Bateria`, `Bassline`) compartilham exatamente o mesmo `LANE_GUTTER_PX = 52px`, mesmo `totalBeats` (`laneTotalBeats` considerando as 4 camadas), mesmo `effectivePxPerBeat`, mesma agulha de playhead (`requestAnimationFrame` 60fps) e **scroll horizontal travado 1:1** (`scrollLeft` idêntico via registro central de refs no `Dock` com guard contra loop de eventos).
   - A pista de **Arranjo** também participa do zoom e do scroll locked: escala sua largura com o mesmo fator de zoom (`effectivePxPerBeat` / `timelineFit`), alinha com `LANE_GUTTER_PX = 52px` e sincroniza seu scroll horizontal proporcionalmente ao viewport travado das demais pistas.
   - Suporte a `Ctrl + Wheel` (zoom) e `Shift + Wheel` / scrollbar / trackpad (scroll horizontal) em qualquer pista propagando para todas as outras.

4. **Reordenação Dinâmica das Pistas (▲ / ▼):**
   - Ordem padrão exata:
     1. **Arranjo** (`arrangement`)
     2. **Melodia** (`melody`)
     3. **Acordes/Harmonia** (`chords`)
     4. **Bateria** (`drums`)
     5. **Bassline** (`bassline`)
   - Controles `▲` (mover para cima) e `▼` (mover para baixo) no cabeçalho de cada pista, persistidos na sessão (`Session.trackOrder`).

---

## 2. Arquitetura de Dados e Contratos

### 2.1 Novos Tipos no Core

```ts
// src/core/drums.ts
export interface DrumNote {
  id: string;
  pitch: number;    // GM Drum Map 35..81 (36=Kick, 38=Snare, 39=Clap, 42=CHH, 46=OHH, ...)
  start: number;    // beats desde o início do bloco (>= 0)
  duration: number; // beats (default 0.25)
  velocity?: number; // 0.05..1
}

// src/core/bassline.ts
export interface BassNote {
  id: string;
  pitch: number;    // MIDI 24..64 (C1..E4)
  start: number;    // beats desde o início do bloco (>= 0)
  duration: number; // beats (0.25..64)
  velocity?: number; // 0.05..1
}
```

### 2.2 Extensão de `Block`, `Song` e `Expanded` (`src/core/song.ts`)

- `Block` adiciona (todos opcionais para retrocompatibilidade 100%):
  - `drums?: DrumNote[]`
  - `drumsEnding?: DrumNote[]`
  - `drumsInstrument?: InstrumentId`
  - `drumsMidiChannel?: number` (default `10`)
  - `bassline?: BassNote[]`
  - `basslineEnding?: BassNote[]`
  - `bassMidiChannel?: number` (default `3`; aproveita `bassInstrument?: InstrumentId` já existente)
- `Song` adiciona:
  - `drumsInstrument?: InstrumentId` (default `"drum-kit-studio"`)
  - `bassInstrument?: InstrumentId` (default `"electric-bass-finger"`)
- `Expanded` adiciona:
  - `drumEvents: TimedDrumNote[]`
  - `bassEvents: TimedBassNote[]`
- `blockBeats(b)` considera `Math.max(blockChordBeats(b), melodyEndBeat(b.melody), drumsEndBeat(b.drums), basslineEndBeat(b.bassline))`.
- Transposição (`setTonic`): transpõe `chords`, `ending`, `melody`, `melodyEnding`, `bassline` e `basslineEnding`; **nunca transpõe `drums` nem `drumsEnding`**.

### 2.3 Persistência e Migração (`src/export/migrate.ts`, `src/export/json.ts`, `src/state/repository.ts`)

- `CURRENT_VERSION = 3` com passo de migração `2 -> 3` não-destrutivo (projetos v1/v2 abrem sem perda).
- `sanitizeContent` / `blockOf` em `src/export/json.ts` valida e preserva `drums`, `drumsEnding`, `drumsInstrument`, `drumsMidiChannel`, `bassline`, `basslineEnding`, `bassMidiChannel`.
- `Session` (`src/state/repository.ts`) persiste:
  - `trackOrder: TrackLaneId[]` (default `["arrangement", "melody", "chords", "drums", "bassline"]`)
  - `dockPanels: { arrangement, melody, progression, drums, bassline }`
  - `drumsVisible`, `basslineVisible`, `drumsGrid`, `basslineGrid`, `timelineZoom` (`pxPerBeat`)
  - `mixer: { chords, melody, drums, bass }` (com fallback automático para sessões antigas que só tinham `chords` e `melody`)
  - `midi`: adiciona `drumsChannel: 10`, `bassChannel: 3`.

---

## 3. Arquitetura de Áudio (4-Bus Mixer + Drum Synth Híbrido)

- **`TrackBus` (`src/audio/status.ts`)**: `"chords" | "melody" | "drums" | "bass"`.
- **Roteamento de Master/Reverb (`src/audio/loaders.ts`)**:
  - `chords` e `melody` passam pela cadeia master com reverb (`wet: 0.2`).
  - `drums` e `bass` conectam em bus com envio seco direto ao `Compressor → Limiter` (evitando graves e bumbo embolados no reverb longo de 3.2s).
- **Motor de Bateria (`src/audio/drumSynth.ts`)**:
  - `createDrumSynthVoice(dest)`: sintetiza todo o kit GM em tempo real com Tone.js:
    - Kick (`35, 36`): `Tone.MembraneSynth` com pitch decay rápido e punch subgrave.
    - Rimshot (`37`): clique curto de `MembraneSynth` agudo + ruído filtrado.
    - Snare (`38, 40`): camada tonal (`MembraneSynth`) + esteira (`NoiseSynth` bandpass/highpass).
    - Clap (`39`): `NoiseSynth` bandpass com micro-rajadas de ataque características.
    - Hi-hats (`42` closed, `44` pedal, `46` open): `NoiseSynth` highpass/bandpass metálico com **choke group** (fechado/pedal silencia imediatamente o aberto).
    - Toms (`41, 43, 45, 47, 48, 50`): `MembraneSynth` escalonado por altura.
    - Cymbals (`49, 51, 52, 53, 55, 57, 59`): `MetalSynth` / ruído metálico filtrado com decay diferenciado (crash vs ride).
    - Percussões (`54` tambourine, `56` cowbell, `60–64` bongos/congas, `69–70` shaker/maracas, `75` claves): vozes dedicadas.
  - Adaptador opcional `smplr.DrumMachine` (`TR-808`, `LM-2`, `Casio-RZ1`) mapeando GM → sample name e delegando peças ausentes ao `drumSynth`.
- **Render & MIDI (`src/audio/render.ts`, `src/export/midi.ts`)**:
  - `NoteEvent` adiciona `isDrum?: boolean` e `track?: TrackBus`.
  - Se o bloco tem `bassEvents`, eles tocam no bus `"bass"` / canal 3 e substituem o baixo automático derivado de `voiceChord` naquele bloco.
  - `drumEvents` tocam no bus `"drums"` / canal 10 sem `fitToRange` e exportam em trilha dedicada `Bateria` no `.mid` (canal 9 zero-based).

---

## 4. Integração com IA (`music_ai_module` + `src/ai/`)

- **Backend Python (`music_ai_module`)**:
  - Já suporta `TrackRole.BASS` e `TrackRole.DRUMS` (`track_type="drum"`, `program=128`, `bar_note_density`, validação separada).
  - Ajustar/verificar `primer_builder.py` / `tests/test_pipeline.py` para garantir geração limpa quando `target_tracks` incluir `drums` isolado ou em conjunto com `chords`, `bass`, `melody`.
- **Ponte TypeScript (`src/core/camelot.ts`, `src/ai/client.ts`)**:
  - Novos conversores puros: `basslineToNoteEvents`, `noteEventsToBassline`, `drumsToNoteEvents`, `noteEventsToDrums`.
  - `buildGenerationRequest`: passa `bassline` e `drums` existentes como `input_tracks` de contexto/inpaint; suporta modos `"drums"` e `"bass"`, além de toggles de faixas (`chords`, `melody`, `drums`, `bass`) em `"full"` e `"inpaint"`.
  - `generationResultToBlockPatch`: converte `bassTrack.notes` → `patch.bassline` (+ `patch.bassInstrument`) e `drumsTrack.notes` → `patch.drums` (+ `patch.drumsInstrument`).
- **Modo Offline Skill (`src/ai/skillFallback.ts`)**:
  - Gerador determinístico de **Bateria GM** por gênero (`pop`, `rock`, `jazz`, `bossa`, `lofi`, `funk`, `electronic`, `trap`, `rnb`, `cinematic`), respeitando compasso (`meter`), `density` e humanização.
  - Gerador determinístico de **Bassline** harmônica (fundamental, 5ª, oitava, walking, síncope, notas de aproximação) alinhada aos acordes do bloco.

---

## 5. UX do Dock: Scroll/Zoom Locked e Reordenação

```
┌────────────────────────────────────────────────────────────────────┐
│ Dock (trackOrder configurável, default abaixo)                     │
│  [1] ▲ ▼  Arranjo           │ [Gutter 52px] │ Blocos escalados c/ zoom │
│  [2] ▲ ▼  Melodia           │ [Eixo 52px  ] │ Piano Roll (pxPerBeat)   │
│  [3] ▲ ▼  Acordes/Harmonia  │ [Gutter 52px] │ Timeline (pxPerBeat)     │
│  [4] ▲ ▼  Bateria           │ [Peças 52px ] │ Drum Roll (pxPerBeat)    │
│  [5] ▲ ▼  Bassline          │ [Eixo 52px  ] │ Bass Roll (pxPerBeat)    │
│                               ▲ todos travados no mesmo scrollLeft/zoom│
└────────────────────────────────────────────────────────────────────┘
```

- **Zoom único**: controles `−` / `{pxPerBeat}px` / `+` + checkbox `Ajustar na área visível` (`timelineFit`) controlam todas as 5 pistas simultaneamente; `Ctrl+Wheel` em qualquer pista ajusta o zoom global.
- **Scroll único**: `registerScrollRef(id, el)` no `Dock`; ao disparar `onScroll` em qualquer pista `source`, `syncScroll(source, scrollLeft)` atualiza todas as outras com guarda de reentrância (`requestAnimationFrame` lock).
- **Playhead único**: `requestAnimationFrame` no `Dock` move todas as agulhas (`.playhead-needle`) sincronizadas a 60fps.

---

## 6. Estratégia de Verificação (Quality Gates)

Após cada task e ao final da entrega:
1. `npm run lint` (`oxlint`, 0 warnings / 0 errors)
2. `npm run build` (`tsc -b && vite build`, exit code 0)
3. `npm test` (`vitest run`, 100% dos testes passando)
4. `pytest music_ai_module/tests/ -v` (quando houver mudança no backend Python)
5. Segunda leitura obrigatória do diff pelo subagente `revisor` (Pro) antes de concluir.
