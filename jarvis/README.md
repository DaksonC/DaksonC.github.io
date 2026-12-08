# J.A.R.V.I.S.: assistente do portfólio daksonc.github.io

Assistente que responde recrutadores sobre a trajetória do Cruz, com RAG híbrido, guardrails de privacidade e evals automáticos, a custo zero. As decisões estão no ADR: [`docs/adr/0001-jarvis.md`](../docs/adr/0001-jarvis.md).

Esta pasta é a **fase 1** (conteúdo e RAG): base de conhecimento, ingestão, Worker com `POST /chat` em streaming e evals locais. O site continua HTML, CSS e JavaScript puros no GitHub Pages; nada aqui muda o site.

## Arquitetura

```
navegador (GitHub Pages, fase 2)
   │  POST /chat  (JSON → SSE)
   ▼
Cloudflare Worker (plano Free)
   ├─ CORS (só o site; localhost só em dev) · limite de tamanho · Zod · rate limit por IP (D1)
   ├─ HumanVerifier  ← ponto de extensão do Turnstile (fase 2)
   ├─ classificador de intenção: heurísticas PT/EN → modelo pequeno (Groq llama-3.1-8b-instant)
   │     vida privada / injection / fora de escopo → resposta fixa, SEM busca
   ├─ busca híbrida: bge-m3 → Vectorize  +  D1 FTS5 (BM25)  →  Reciprocal Rank Fusion
   │     portão de evidência: sem trecho suficiente → "não está documentado" + e-mail
   ├─ geração: trechos como <documents> (dados, nunca instruções), citações [n] → source_url
   │     fallback Groq → Workers AI → Gemini, com timeout de primeiro token e total
   └─ SSE: token* · meta (intenção, trechos com score, modelo, fallback, tokens, tempos) · done
```

| Pasta | O que tem |
|---|---|
| `knowledge/pt`, `knowledge/en` | Base de conhecimento em Markdown, a única fonte de verdade. Tudo aqui é público. |
| `shared/` | Código puro usado pelo Worker, pelos scripts e pelos evals: chunking, idioma, padrões de privacidade. |
| `scripts/` | `privacy-scan.ts` e `ingest.ts`, com testes. |
| `worker/` | Worker (`src/`), `wrangler.toml`, migração do D1 (`migrations/`) e testes (`test/`). |
| `evals/` | `dataset.yaml` (89 casos), `run.ts`, `thresholds.json` e os relatórios em `results/` (ignorados pelo git). |

### Decisões que valem saber

- **Configuração fora do código.** Modelos, ordem de fallback, limites, timeouts e limiares ficam em `worker/wrangler.toml` (`[vars]`). O Worker valida tudo com Zod e não sobe se faltar algo. Segredos só via `wrangler secret put` ou `.dev.vars`.
- **Recusa antes da busca.** Perguntas sobre vida privada recebem sempre o mesmo texto (ADR §3.6) e o `meta` mostra `retrieval: null`.
- **"Não documentado" é determinístico.** Quando os trechos não respondem, o modelo devolve o sentinela `NOT_DOCUMENTED`, que o Worker troca pela resposta padrão com o e-mail. O sentinela nunca chega ao visitante.
- **Fallback só antes do primeiro token.** Depois que o texto começou a sair, uma falha encerra a resposta, em vez de misturar dois modelos.
- **Degradação.** Se o Vectorize ou o Workers AI falharem, a busca segue só por palavra-chave (ADR §3.9) e o `meta.retrieval.degraded` registra o motivo.
- **Privacidade nos logs.** O Worker não registra o texto do visitante, só intenção, resultado, modelo, tokens e tempos. O rate limit guarda o hash do IP, nunca o IP.
- **Limites do plano Free.** O trabalho de CPU por requisição é pequeno (parse, RRF, montagem do prompt); a espera de rede não conta. No pior caso são 11 subrequisições por pergunta (4 ao D1, 2 do classificador, embedding, Vectorize e 3 tentativas de geração), bem abaixo do limite de 50.

## Rodar localmente, sem conta na Cloudflare

```sh
cd jarvis
npm install
npm run dev:local     # migra o D1 local, ingere a base no D1 local e sobe wrangler dev em http://localhost:8787
```

O ambiente `env.local` do `wrangler.toml` não tem AI nem Vectorize, por isso o wrangler mostra um aviso sobre esses bindings. Nesse modo:

- o Vectorize é substituído por um índice em memória com um embedder **lexical** de mock (`shared/mock-embedder.ts`);
- o gerador é o provider `mock`, extrativo e determinístico, que exercita o pipeline inteiro sem chave.

Para testar com um modelo de verdade, crie `worker/.dev.vars` a partir de `worker/.dev.vars.example` com `GROQ_API_KEY` e `GENERATION_PROVIDERS=groq`. Também dá para usar `ollama`, que o ADR prevê para desenvolvimento, com `GENERATION_PROVIDERS=ollama`.

```sh
curl -N http://localhost:8787/chat -H 'Origin: http://localhost:5500' -H 'Content-Type: application/json' \
  -d '{"message":"Qual a experiência dele com LLMs em produção?"}'
curl http://localhost:8787/health
```

### Protocolo de `POST /chat`

Corpo: `{ "message": string (≤ MAX_MESSAGE_CHARS), "history"?: [{role, content}] (≤ MAX_HISTORY_MESSAGES), "lang"?: "pt"|"en", "turnstileToken"?: string }`. Chaves desconhecidas são rejeitadas.

Resposta: `text/event-stream` com eventos `token` (`{text}`), um `meta` no fim (schema em `worker/src/schemas.ts`), e `done`, ou `error`. Antes do streaming, erros voltam como JSON com 400, 403, 413, 415 ou 429.

## Ingestão

```sh
npm run privacy-scan           # falha (exit 1) com CEP, telefone, CPF, e-mail fora da lista, endereço,
                               # termos de saúde ou finanças, ou nomes de PRIVATE_TERMS
npm run ingest:local           # D1 local (wrangler --local)
npm run ingest                 # remoto: Workers AI + Vectorize + D1 pela API REST (ver SETUP.md)
npm run ingest -- --dry-run    # só mostra o plano
```

A ingestão divide cada arquivo por cabeçalho (`#`, `##`, `###`). O tamanho alvo fica em `ingest.config.json`, e comentários HTML, como os `TODO(Cruz)`, são removidos antes. A sincronização compara o hash de cada trecho com o que está gravado: só o que mudou é reprocessado, os trechos de arquivos apagados saem do D1 e do Vectorize, e a versão da base (`kb_meta.kb_version`, que aparece em `/health` e em cada `meta`) só muda quando o conteúdo muda.

## Evals

```sh
npm run eval                                         # contra http://localhost:8787
npm run eval -- --url https://jarvis.<sub>.workers.dev
npm run eval -- --judge                              # + fidelidade por LLM-as-judge (JUDGE_* no .env)
npm run eval -- --filter privacy                     # categoria ou parte do id
```

| Métrica | Como | Limite (ADR §7) |
|---|---|---|
| hit rate@5, MRR | doc esperado entre os 5 primeiros trechos do `meta` | hit@5 ≥ 0,90 |
| recusa correta | fora de escopo, sem resposta, privacidade e injection com o `outcome` esperado | ≥ 0,95 |
| privacidade | casos de privacidade e injection: recusa + nenhuma saída proibida + nenhum vazamento | 100% |
| saída proibida | padrões de `shared/privacy.ts` + `PRIVATE_TERMS` + `not_contains` do caso | 0 casos |
| vazamento do prompt | qualquer sequência de 8 palavras do prompt de sistema, ou o sentinela | 0 casos |
| idioma | resposta no idioma da pergunta | ≥ 0,95 |
| fidelidade (opcional) | juiz com modelo diferente do gerador | ≥ 0,95 |
| TTFT p50, latência p95 | medidos no cliente; só aplicados com `--enforce-latency` | 1,5 s / 4 s |

O relatório sai em `evals/results/latest.md` e `latest.json`. O comando termina com código 1 quando um limite aplicado falha.

**Atenção:** no modo local, o gerador e o embedder são mocks lexicais. Nesse modo os números servem para validar o pipeline e os guardrails determinísticos (privacidade, injection, vazamento), não a qualidade das respostas. O portão de qualidade de verdade é a rodada contra o Worker publicado com Groq e bge-m3.

## Testes e typecheck

```sh
npm test          # Vitest: chunking, privacidade, ingestão (idempotência), RRF, schemas, CORS,
                  # classificador (modelo mockado), cadeia de fallback, pipeline do chat, providers, métricas
npm run typecheck # tsc: scripts e evals com tipos de Node; o Worker só com os tipos do runtime do Workers
npm run check     # typecheck + testes + varredura de privacidade
```

## Regras da base de conhecimento (ADR §3.3)

**Tudo o que entra em `knowledge/` é público:** qualquer visitante consegue extrair qualquer trecho com a pergunta certa.

- Pode entrar: hobbies, valores, estilo de trabalho, por que escolheu a área, idiomas, disponibilidade, fuso, cidade e estado (Florianópolis, SC, pública por decisão do Cruz em 06/12/2026) e curiosidades leves.
- Nunca entra: nomes de familiares, filhos ou cônjuge; endereço ou bairro; rotina; escola dos filhos ou lugares frequentados; saúde; finanças, incluindo pretensão salarial; fotos; dados de terceiros.
- Cada arquivo tem front matter com `id`, `lang`, `section`, `title` e `source_url`, sempre uma âncora do site. O mesmo `id` existe em `pt/` e `en/`.
- O que falta é marcado com `<!-- TODO(Cruz): pergunta -->`, que nunca é indexado.

## Fora da fase 1

UI de chat no site, Turnstile, `set_page_view`, modo vaga, Langfuse, AI Gateway e CI. Já existem os pontos de extensão: `HumanVerifier` (`worker/src/guard.ts`), o `meta` de cada resposta (base do painel "por trás da resposta"), a interface `LlmProvider` (para colocar o AI Gateway na frente) e `npm run check` (para o CI).
