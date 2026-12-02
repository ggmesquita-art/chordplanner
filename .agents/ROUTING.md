# Guia de Roteamento, Esforço e Eficiência (`.agents/ROUTING.md`)

Guia operacional para maximizar qualidade técnica e minimizar desperdício de cota/turnos no **ChordPlanner** usando **sempre o `swarm` nativo do Antigravity** (nunca orquestração do Orca).

---

## 1. Matriz de Modelo × Esforço Recomendado (`swarm` nativo)

| Categoria da Tarefa | Papel / Worker | Modelo exato (`swarm`) | Esforço | Motivo |
|---|---|---|---|---|
| Busca de arquivos, símbolos, grep, grafo | `explorador` | `gemini-3.8-flash-medium` (ou `-low`) | **Baixo / Médio** | Alta velocidade, custo mínimo em leitura massiva |
| Execução de quality gates (lint/build/test) | `verificador` | `gemini-3.8-flash-low` | **Baixo** | Tarefa mecânica; poupa cota de Hydrogen/Neon |
| Schemas, tipos puros, CRUD de store, migrações, exportadores, testes unitários | `executor` (estrutural) | `gemini-4-hydrogen-medium` | **Médio** | Equilíbrio ótimo velocidade × precisão em código bem especificado |
| Motores críticos (áudio Tone/smplr, IA MIDI-GPT, geradores musicais, UI/Dock, scroll/zoom sync) | `executor` / `arquiteto-ia` | `gemini-4-hydrogen-high` | **Alto** | Evita bugs sutis de estado, Web Audio, sincronia de refs e contratos cross-language |
| Debugging crítico ou refatoração multi-camada com alta ambiguidade | `executor` / Orquestrador | `gemini-4-hydrogen-xhigh` ou `gemini-4-neon-high` | **Extra Alto / Alto** | Raciocínio profundo para falhas não triviais |
| Revisão independente de diff (segunda leitura) | `revisor` | `gemini-4-neon-high` (ou `-medium` para diffs < 150 linhas) | **Alto / Médio** | Perspectiva diferente do executor para pegar regressões e edge cases |
| Arquitetura, planos, integração, decisão final | Orquestrador | `gemini-4-neon-high` | **Alto** | Controle centralizado de contexto e qualidade |

---

## 2. Regras de Paralelismo e Higiene de Contexto

1. **Paralelize apenas tarefas com arquivos 100% disjuntos.**
   - Se houver sobreposição inevitável de arquivos, isole workers com `workspace: "share"` (ou `"branch"`).
2. **Brief completo (autossuficiente):** todo `brief` enviado a um worker deve conter:
   - Objetivo em 1–3 frases
   - Lista exata de arquivos permitidos e fora de escopo
   - Contratos/assinaturas já decididos (sem despejar arquivos inteiros)
   - Hand-off explícito (`@verificador` / `@coordinator [done]`) e comandos de verificação
3. **Feche o ciclo com `verificador` (`gemini-3.8-flash-low`) + `revisor` (`gemini-4-neon-high`):**
   - Após cada task individual: `npm run lint` + `npm run build` + testes focados.
   - Ao final do marco/release: `revisor` no `git diff` completo + suíte completa (`npm test` + `pytest`).

---

## 3. Comandos Canônicos do Projeto

```powershell
# Frontend / Desktop (TypeScript + React + Electron)
npm run lint                                      # oxlint
npm run build                                     # tsc -b && vite build
npm test                                          # vitest run (suíte completa)
npx vitest run src/state/ src/ai/                 # testes focados

# Backend IA (Python + MIDI-GPT + music21)
pytest music_ai_module/tests/ -v

# Knowledge Graph (após marcos relevantes)
# /graphify update
```
