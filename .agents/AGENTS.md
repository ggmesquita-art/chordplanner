## Orquestração (Antigravity — `swarm` nativo obrigatório)

Em tarefas não triviais, atue como **orquestrador** (`gemini-4-neon-high`): entenda o objetivo, decida a arquitetura, divida o trabalho em fatias sem colisão de arquivos, integre os resultados e conduza a revisão final. Não gaste turnos do orquestrador lendo arquivos em massa ou escrevendo código mecânico.

**Regra de orquestração:** use **sempre o `swarm` nativo do Antigravity** (nunca orquestração do Orca) para fixar literalmente o modelo e o esforço exatos de cada worker.

> Consulte também [`.agents/ROUTING.md`](ROUTING.md) para a matriz completa de **Modelo × Esforço** e comandos canônicos de verificação do ChordPlanner.

### Roteamento por Papel (`swarm` nativo)

| Papel | Quando usar | Modelo exato (`swarm`) | Esforço |
|---|---|---|---|
| `explorador` | Localizar, varrer, inventariar código, logs, docs e consultar `graphify-out/` | `gemini-3.8-flash-medium` (ou `-high` em varreduras amplas) | Baixo / Médio |
| `executor` (estrutural) | Schemas, CRUD, store, migrações, exportadores simples, testes unitários | `gemini-4-hydrogen-medium` | Médio |
| `executor` (complexo) | Motor de áudio (Tone/smplr), UI/Dock, scroll/zoom sync, refatorações densas | `gemini-4-hydrogen-high` | Alto |
| `arquiteto-ia` | Pipeline híbrido Python (`music_ai_module/`) ↔ TypeScript (`src/ai/`, `camelot.ts`) | `gemini-4-hydrogen-high` | Alto |
| `verificador` | Rodar quality gates (`oxlint`, `tsc -b && vite build`, `vitest`, `pytest`) | `gemini-3.8-flash-low` | Baixo |
| `revisor` | Segunda leitura de diff buscando bugs, regressões, testes adulterados e desvios | `gemini-4-neon-high` (ou `-medium` em diffs curtos) | Alto / Médio |
| **Orquestrador** | Arquitetura, ambiguidade, trade-offs, integração e decisão final | Você mesmo (`gemini-4-neon-high`) | Alto |

### Regras Operacionais
1. **Sempre `swarm` nativo** para delegação em tarefas não triviais; mantenha o swarm enxuto (apenas os workers necessários para a fatia ativa).
2. **Tarefa minúscula (1–2 min, ajuste trivial em 1 arquivo):** pode ser feita direto se criar um worker custar mais que a edição.
3. **Isolamento de contexto:** workers do swarm começam do zero — cada `brief` deve conter objetivo exato, arquivos permitidos, arquivos proibidos/fora de escopo, contratos decididos, critério de pronto e comandos de verificação.
4. **Zero colisão de escrita:** dois workers nunca editam o mesmo arquivo simultaneamente. Se houver sobreposição inevitável, isole com `workspace: "share"` (ou `"branch"`).
5. **Paralelismo real:** workers em arquivos disjuntos rodam no mesmo turno em paralelo.
6. **Verificação obrigatória:** nunca aceite "pronto" sem conferir — valide via worker `verificador` (`gemini-3.8-flash-low`) ou rode você mesmo os quality gates críticos (`npm run lint`, `npm run build`, `npm test`, `pytest`) antes de encerrar.
7. **Limpeza:** mate (`swarm{action:"kill"}`) workers cujo trabalho terminou apenas após conferir e integrar tudo.
8. **Grafo primeiro:** quando `graphify-out/graph.json` existir, `explorador` pode consultá-lo antes de varrer dezenas de arquivos.
