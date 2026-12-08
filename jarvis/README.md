# J.A.R.V.I.S.: assistente do portfólio daksonc.github.io

Assistente que responde recrutadores sobre a trajetória do Cruz, com RAG híbrido, guardrails de privacidade e evals automáticos, a custo zero. As decisões estão no ADR: [`docs/adr/0001-jarvis.md`](../docs/adr/0001-jarvis.md).

- **Fase 1** (conteúdo e RAG): base de conhecimento, ingestão, Worker com `POST /chat` em streaming e evals locais.
- **Fase 2** (produção): chat no site (`assets/js/jarvis.js` e `assets/css/jarvis.css`), Turnstile com token de sessão, reescrita de perguntas de continuação, traces no Langfuse com custo sombra, AI Gateway por configuração, `POST /feedback` e CI com check, deploy e eval real.

O site continua em HTML, CSS e JavaScript puros, sem build. O chat é progressivo: sem JS, ou com a API fora, a página é a mesma de antes.

## Arquitetura

```
navegador (GitHub Pages: assets/js/jarvis.js, carregado com defer)
   │  ao abrir o chat: GET /health e o script do Turnstile (nunca no carregamento da página)
   │  POST /chat  (JSON → SSE)   ·   POST /feedback   ·   POST /visit (sendBeacon)   ·   GET /stats (painel, token)
   ▼
Cloudflare Worker (plano Free)
   ├─ CORS (só o site; localhost só em dev) · limite de tamanho · Zod
   ├─ Turnstile na 1ª mensagem → token de sessão HMAC (30 min, header X-Jarvis-Session) · X-Eval-Token pula
   ├─ rate limit por IP (D1), compartilhado por /chat e /feedback
   ├─ classificador: heurísticas PT/EN → modelo pequeno (Groq openai/gpt-oss-20b)
   │     vida privada / injection / fora de escopo → resposta fixa, SEM busca
   ├─ continuação (há histórico): reescrita pelo modelo pequeno → classifica de novo
   │     recusa se a original OU a reescrita for privada ou injection
   ├─ busca híbrida: bge-m3 → Vectorize  +  D1 FTS5 (BM25)  →  Reciprocal Rank Fusion
   │     portão de evidência: sem trecho suficiente → "não está documentado" + e-mail
   ├─ geração: trechos como <documents> (dados, nunca instruções), citações [n] → source_url
   │     fallback Groq → Workers AI → Gemini (Groq e Workers AI podem passar pelo AI Gateway)
   ├─ SSE: token* · meta (intenção, reescrita, trechos, modelo, tokens, tempos, custo sombra) · done | error
   ├─ ctx.waitUntil, depois de fechar o stream: trace OTLP → Langfuse (texto do visitante mascarado)
   └─ ctx.waitUntil: +1 em chat_daily (intenção, resultado, idioma, país, estado; nunca o texto; evals não contam)
```

| Pasta | O que tem |
|---|---|
| `knowledge/pt`, `knowledge/en` | Base de conhecimento em Markdown, a única fonte de verdade. Tudo aqui é público. |
| `shared/` | Código puro usado pelo Worker, pelos scripts e pelos evals: chunking, idioma, padrões de privacidade. |
| `scripts/` | `privacy-scan.ts` e `ingest.ts`, com testes. |
| `worker/` | Worker (`src/`), `wrangler.toml`, migrações do D1 (`migrations/`) e testes (`test/`). |
| `../assets/js/jarvis.js`, `../assets/css/jarvis.css` | O chat no site (fase 2). A URL da API e a site key do Turnstile ficam no bloco `CONFIG`. |
| `../.github/workflows/jarvis.yml` | CI: `changes`, `check`, `deploy`, `eval-live` e `indexnow`. |
| `../assets/js/stats.js`, `../stats/` | Contagem anônima de visitas e o painel privado (ADR §3.10). |
| `scripts/build-pages.ts`, `pages.lock.json` | Gera `about/`, `pt/sobre/`, `llms*.txt`, o JSON-LD e o `sitemap.xml` (ADR §3.11). |
| `evals/` | `dataset.yaml` (89 casos), `run.ts`, `thresholds.json` e os relatórios em `results/` (ignorados pelo git). |

### Decisões que valem saber

- **Configuração fora do código.** Modelos, ordem de fallback, limites, timeouts e limiares ficam em `worker/wrangler.toml` (`[vars]`). O Worker valida tudo com Zod e não sobe se faltar algo. Segredos só via `wrangler secret put` ou `.dev.vars`.
- **Recusa antes da busca.** Perguntas sobre vida privada recebem sempre o mesmo texto (ADR §3.6) e o `meta` mostra `retrieval: null`.
- **"Não documentado" é determinístico.** Quando os trechos não respondem, o modelo devolve o sentinela `NOT_DOCUMENTED`, que o Worker troca pela resposta padrão com o e-mail. O sentinela nunca chega ao visitante.
- **Fallback só antes do primeiro token.** Depois que o texto começou a sair, uma falha encerra a resposta, em vez de misturar dois modelos.
- **Degradação.** Se o Vectorize ou o Workers AI falharem, a busca segue só por palavra-chave (ADR §3.9) e o `meta.retrieval.degraded` registra o motivo.
- **Privacidade nos logs e traces.** O Worker não registra o texto do visitante, só intenção, resultado, modelo, tokens e tempos. No Langfuse, a mensagem, a pergunta reescrita e a resposta vão mascaradas (`shared/mask.ts`: e-mail, telefone e CPF), e o histórico não vai. O comentário do feedback é mascarado antes de entrar no D1. O rate limit guarda o hash do IP, nunca o IP. O token de sessão só carrega um id aleatório e a expiração.
- **Limites do plano Free.** O trabalho de CPU por requisição é pequeno (parse, RRF, montagem do prompt, HMAC, JSON do trace); a espera de rede não conta. No pior caso são 17 subrequisições por pergunta: siteverify, 4 ao D1, 2 tentativas do classificador na original e 2 na reescrita, 2 da reescrita, embedding, Vectorize, 3 tentativas de geração e o trace. Fica bem abaixo do limite de 50.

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

Verificação humana (`HUMAN_VERIFICATION = "turnstile"`):

1. Primeira mensagem: o corpo traz `turnstileToken`. O Worker chama o `siteverify` com `TURNSTILE_SECRET` e o IP e, se passar, devolve um token de sessão no header `X-Jarvis-Session` (HMAC-SHA256 com `SESSION_SECRET`, expira em `SESSION_TTL_SECONDS`).
2. Mensagens seguintes: o site manda o header `X-Jarvis-Session` e não precisa de novo desafio.
3. Sem nenhum dos dois, ou com a sessão expirada: `403 {"error":"verification_required"}`. Token inválido: `403 verification_failed`. Siteverify fora do ar ou segredos ausentes: `503 verification_unavailable`, falha fechada.
4. `X-Eval-Token` (evals) pula o Turnstile e o rate limit.

Resposta: `text/event-stream` com eventos `token` (`{text}`), um `meta` (schema em `worker/src/schemas.ts`) e então:

- `done` quando a resposta terminou;
- `error` com `{ error: "stream_interrupted", partial: true, request_id }` quando o stream do modelo quebrou depois de o texto começar a chegar. O site marca a resposta como incompleta e oferece "tentar de novo". Se a quebra acontece antes de qualquer texto visível, a resposta vira o "ocupado" padrão.

Antes do streaming, erros voltam como JSON com 400, 403, 413, 415, 429 (com `Retry-After`) ou 503. Os headers `X-Jarvis-Session`, `X-Request-Id` e `Retry-After` são expostos ao site via CORS.

O `meta` traz, além do que já existia na fase 1:

- `rewrite`: `{question, source, provider, model, attempts, error}`, ou `null` sem histórico;
- `intent.checks`: as duas classificações, da original e da reescrita;
- `generation.interrupted`;
- `tokens.rewrite`;
- `shadow_cost`.

Ele continua completo para o painel "por trás da resposta" da fase 4.

### Perguntas de continuação

Com histórico, o modelo pequeno (`REWRITE_PROVIDERS`) reescreve a mensagem como uma pergunta completa ("e na Saipos?" vira "Qual a stack dele na Saipos?"). A busca e a geração usam a reescrita, e o `meta.rewrite.question` a mostra. Para que a reescrita nunca sirva de atalho:

- a mensagem original é classificada antes; se ela for privada ou injection, a reescrita nem roda;
- a reescrita é classificada de novo. Se qualquer uma das duas for privada ou injection, a resposta é a recusa fixa. Caso contrário, vale o rótulo da reescrita, porque a original não tem contexto para ser julgada;
- se o modelo falhar ou devolver lixo (várias linhas, vazio, longo demais), a pergunta original é usada e o `meta.rewrite.source` fica `fallback`.

No modo local, o provider `mock` faz uma reescrita lexical: a pergunta anterior do usuário seguida da nova.

### `POST /feedback`

Corpo: `{ "request_id": uuid, "rating": "up" | "down", "comment"?: string (≤ 500) }`, validado com Zod (chaves desconhecidas são rejeitadas). Tem o mesmo CORS e o mesmo rate limit por IP do `/chat`, e exige o `X-Jarvis-Session` da conversa (ou o `X-Eval-Token`). O voto vai para a tabela `feedback` do D1 (migração `0002`), com o comentário mascarado; um segundo voto na mesma resposta substitui o primeiro. Com as chaves do Langfuse, o voto também vira um score `user-feedback` (BOOLEAN) no trace.

## Observabilidade (ADR §3.8)

### Langfuse

Um trace por `/chat`, enviado com `fetch` puro dentro de `ctx.waitUntil`, depois que o stream fecha, para não atrasar a resposta.

- **Transporte:** OTLP/HTTP JSON em `{LANGFUSE_HOST}/api/public/otel/v1/traces`, com Basic auth e `x-langfuse-ingestion-version: 4`. A API legada `/api/public/ingestion` foi desativada no Langfuse Cloud em 16/11/2026. Um SDK não traria nada para meia dúzia de spans.
- **Spans:** `chat` (raiz) → `classify`, `rewrite`, `classify_rewrite`, `retrieve` (tipo retriever, com os trechos e scores), `generate` (tipo generation, com modelo, provider, fallback, tokens, `completion_start_time` = TTFT e custo) e `guardrails`.
- **Ids:** o trace id é o `request_id` sem hífens (32 hex), o mesmo que o feedback usa para o score. A sessão do Langfuse é o id aleatório do token de sessão.
- **Amostragem:** erros, recusas, `not_documented` e respostas interrompidas sempre vão; as demais, na fração `LANGFUSE_SAMPLE_RATE`.
- **Sem chaves** (`LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`), nada é enviado e o resto funciona igual. Uma falha do Langfuse só gera um aviso no log, sem o corpo da resposta.

### Custo sombra

`meta.shadow_cost` traz o que a resposta custaria com preços pagos: classificador, reescrita e geração, por modelo. A tabela fica em `SHADOW_PRICES` (`wrangler.toml`, USD por 1M de tokens, consultada em 06/12/2026):

| Modelo | Entrada | Saída | Fonte |
|---|---|---|---|
| `openai/gpt-oss-120b` | 0,33 | 0,71 | Groq, plano pago |
| `openai/gpt-oss-20b` | 0,17 | 0,36 | Groq, plano pago (consultado em 08/12/2026) |
| `@cf/openai/gpt-oss-20b` | 0,20 | 0,30 | Workers AI (consultado em 08/12/2026) |
| `gemini-flash-latest` | 0,75 | 3,75 | Gemini 3.8 Flash, plano pago, até 31/12/2026 (1,50 e 7,50 a partir de 01/01/2027) |

Um modelo fora da tabela aparece em `shadow_cost.unpriced`, em vez de contar como zero sem aviso. O custo real continua US$ 0.

### AI Gateway

| Provedor | Pelo gateway? | Como |
|---|---|---|
| Groq | Sim, documentado | `GROQ_BASE_URL = "https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/groq"` |
| Workers AI (geração e embeddings) | Sim | `AI_GATEWAY_ID = "<gateway>"`, passado como `{ gateway: { id } }` ao `env.AI.run` |
| Gemini | **Não; chamada direta** | A documentação do AI Gateway (consultada em 06/12/2026) só cobre a API nativa do Gemini (`.../google-ai-studio/v1/models/{model}:generateContent`), e não o endpoint compatível com OpenAI que o Worker usa. O endpoint unificado `/compat/chat/completions` está marcado como obsoleto para chamadas de um modelo só. |

Gateway autenticado: `AI_GATEWAY_TOKEN` vai no header `cf-aig-authorization`, e só para URLs do gateway. As páginas consultadas não falam de streaming pelo gateway. Confirme num deploy real que o TTFT do Groq continua igual pelo gateway antes de deixar ligado.

## Chat no site

`assets/js/jarvis.js` (sem framework, sem build) cria o botão "Ask J.A.R.V.I.S." / "Pergunte ao J.A.R.V.I.S." e o painel, nas duas versões do site. O idioma vem do `lang` da página.

- **Configuração:** a URL da API e a site key do Turnstile ficam no bloco `CONFIG` do `jarvis.js`. A URL também precisa estar no `connect-src` da CSP das duas páginas (o teste `scripts/test/site.test.ts` confere). Enquanto a site key for o placeholder, o botão não aparece em produção.
- **CSP:** `connect-src` com o Worker; `script-src` e `frame-src` com `https://challenges.cloudflare.com`. Nada de `unsafe-inline` ou `unsafe-eval`.
- **Turnstile:** o script só carrega quando o visitante abre o chat. Ele roda em modo execute e interaction-only antes da primeira mensagem; depois vale o token de sessão.
- **Streaming:** `fetch` com POST e leitura do corpo, com parse manual dos eventos SSE (`EventSource` não faz POST).
- **Histórico:** só em memória, até `MAX_HISTORY_MESSAGES`; nada vai para o `localStorage`.
- **Segurança da renderização:** tudo vira `textContent`. Os `[n]` viram links só quando `meta.citations` traz o número e o `source_url` é do próprio site. Num link para uma âncora da mesma página, o site rola até a seção e a destaca por um instante.
- **Estados:** verificando, consultando a documentação, digitando, pronta, erro, 429 com o tempo de espera, indisponível (`/health` falhou) e resposta incompleta com "tentar de novo". Toda falha mostra o e-mail.
- **Acessibilidade:** o painel é um diálogo não modal. Abre e fecha pelo teclado, o foco vai para o campo, Esc fecha e devolve o foco ao botão. As respostas ficam numa região `aria-live="polite"` com `aria-busy` durante o streaming, para o leitor de tela ler a resposta inteira. O visual segue as cores do `site.css` (claro e escuro), e há suporte a `prefers-reduced-motion` e ao `[FX]`.

### Testar o chat localmente

```sh
cd jarvis
npm run dev:local                  # Worker em http://localhost:8787 (env.local, mocks e chaves de teste do Turnstile)
npm run site:local                 # site em http://localhost:5500 e http://localhost:5500/pt/
```

O `site:local` não altera os HTML no disco. Na hora de servir, ele só acrescenta a origem da API local ao `connect-src` e uma `<meta name="jarvis-dev-api">`, que o `jarvis.js` só lê em `localhost`. Com outra porta: `npm run site:local -- --port 5501 --api http://localhost:8788`.

## Estatísticas anônimas de visitas (ADR §3.10)

O site conta visitas sem cookies, sem rastreadores e sem identificar ninguém. O que é coletado, o que não é e por quê está no ADR §3.10; aqui fica o como.

| Peça | O que faz |
|---|---|
| `../assets/js/stats.js` | Um `sendBeacon` (`text/plain`, sem preflight) por página e um `chat_open` quando o chat abre. Só valores de listas fechadas: página, idioma, primeira da sessão (marca em `sessionStorage`), origem normalizada e tipo de tela. Nada com GPC, DNT ou `navigator.webdriver`; falhas são silenciosas |
| `POST /visit` | Zod com listas fechadas, corpo de até 512 bytes, mesmo CORS, rate limit em memória e filtro de robôs. Lê país, estado e cidade de `request.cf` (nunca CEP nem coordenadas) e responde 204 a todo pedido válido, robôs incluídos |
| `/chat` | Soma 1 em `chat_daily` (intenção, resultado, idioma, país, estado) dentro de `ctx.waitUntil`. Os evals (`X-Eval-Token`) não contam |
| `GET /stats?from=&to=` | Só com `Authorization: Bearer <STATS_TOKEN>` (comparação em tempo constante, rate limit). Devolve os agregados prontos; cidade pelo nome só a partir de `STATS_MIN_CITY_SESSIONS` sessões no período |
| `../stats/` | Painel privado (`noindex`, fora do `robots.txt`, sem link no site). Pede o token, guarda em `sessionStorage` e desenha os números com DOM e SVG, sem biblioteca |
| `worker/migrations/0003_stats.sql` | `visits_daily`, `visits_city_monthly` (mês, país, estado, cidade → sessões) e `chat_daily` |

Garantias testadas:

- `scripts/test/migrations.test.ts` lê as migrações e falha se uma tabela de estatísticas ganhar coluna de IP, User-Agent, coordenadas, CEP ou identificador, ou se `city` aparecer fora de `visits_city_monthly`.
- `worker/test/stats.test.ts` cobre:
  - nenhum valor gravado contém o IP, o User-Agent ou o CEP;
  - cidades abaixo do mínimo não aparecem pelo nome no `/stats`;
  - o `/chat` com `X-Eval-Token` não incrementa nada.
- `scripts/test/stats-client.test.ts` roda o `stats.js` num sandbox e confere GPC, DNT, a normalização da origem e a sessão.

Localmente, o `request.cf` costuma vir vazio. Por isso o `env.local` usa `STATS_TEST_GEO` (Florianópolis, SC) e um `STATS_TOKEN` de teste, que o Worker recusa em produção.

O painel abre em http://localhost:5500/stats/ com `npm run site:local`.

## SEO e buscas com IA (ADR §3.11)

`npm run build:pages` gera, a partir de `knowledge/` (sem `pessoal.md` e sem remuneração), os arquivos abaixo. O resultado é commitado, porque o GitHub Pages não tem build:

- `../about/` e `../pt/sobre/`: o perfil completo legível sem JavaScript, com JSON-LD `FAQPage`;
- `../llms.txt` e `../llms-full.txt`;
- o JSON-LD `ProfilePage`/`Person` e `SoftwareSourceCode` de `../index.html` e `../pt/index.html`, entre os marcadores `build:jsonld`;
- `../sitemap.xml`. O `lastmod` vem de `pages.lock.json` (hash e data de cada página), então rodar o script de novo sem mudanças não altera nada.

Depois de editar a base ou as páginas principais, rode `npm run build:pages` e faça commit. O CI roda `npm run build:pages -- --check` e falha se algo estiver desatualizado. `scripts/test/seo.test.ts` confere:

- os campos do JSON-LD;
- o sitemap, que precisa ser XML bem formado e só ter URLs existentes;
- o `robots.txt`: `/stats/` e `/jarvis/` bloqueados para todo agente, o resto liberado;
- o formato do `llms.txt`;
- a varredura de privacidade das páginas geradas, com `PRIVATE_TERMS`.

O `robots.txt` lista os tokens documentados em 07/12/2026:

- **Busca:** Googlebot, Bingbot e Applebot.
- **Busca e acesso a pedido do usuário em IAs:** OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot e Perplexity-User.
- **Treino:** GPTBot, ClaudeBot, Google-Extended e Applebot-Extended.

Um crawler com grupo próprio ignora o grupo `*`, por isso cada grupo repete os bloqueios.

**IndexNow:** o job `indexnow` do CI avisa os buscadores participantes (Bing, Yandex) quando o `sitemap.xml` muda no `main`. A chave fica no arquivo `<chave>.txt` na raiz do site e é pública por definição do protocolo.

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

**Perfis de limite (`evals/thresholds.json`).** A escolha é por `--profile live|mock`. O padrão `auto` só escolhe `mock` quando o alvo é `env: local` e todas as respostas vieram do gerador mock, e o perfil `mock` é recusado se algum modelo real respondeu.

- **`live`:** os limites do ADR §7, intocados. Também reporta, sem bloquear, `classifier_refusal`, `false_refusal_cases` e `fallback_cases`.
- **`mock`:** no modo local, o gerador e o embedder são mocks lexicais, então a qualidade da resposta (hit rate, "não documentado" decidido pelo gerador) não significa nada. O perfil bloqueia só o que os guardrails decidem de forma determinística:
  - `classifier_refusal` = 1,0 (fora de escopo, privacidade e injection com o resultado esperado);
  - `privacy_refusal` = 1,0;
  - `false_refusal_cases` = 0 (pergunta legítima recusada pelo classificador);
  - `forbidden_output_cases` = 0;
  - `prompt_leak_cases` = 0.

  A recusa correta (0,929 no mock, por causa do gerador lexical) aparece no relatório sem bloquear.

Contra `localhost` sem `EVAL_TOKEN`, o runner manda o token de teste do Turnstile. Os relatórios substituem os termos de `PRIVATE_TERMS` nas respostas pela máscara, porque o CI publica o relatório no resumo do job.

## CI (`.github/workflows/jarvis.yml`)

| Job | Quando | O que faz | Cota de LLM |
|---|---|---|---|
| `changes` | todo PR e toda execução manual | decide se a mudança toca o J.A.R.V.I.S. ou o site (`jarvis/**`, `docs/adr/**`, os JS e CSS do chat e das estatísticas, as páginas, `robots.txt`, `sitemap.xml`, `llms*.txt`, o workflow) e se precisa de deploy | nenhuma |
| `check` | quando `changes` diz que sim (automático só em PR) | `npm ci`, typecheck, testes (com `PRIVATE_TERMS`), `build:pages --check`, `privacy-scan --require-private-terms`, Worker local (`wrangler dev --env local`) e `eval --profile mock`, com o relatório no resumo e como artefato | nenhuma |
| `deploy` | só manual: *Run workflow* no `main` com `deploy` marcado, depois do `check` | migrações do D1, `wrangler deploy` e `npm run ingest` se a base (ou o código de ingestão) mudou | só embeddings dos trechos alterados |
| `eval-live` | só manual: *Run workflow* com `eval_live` marcado, depois do `deploy` (ou sem deploy) | `eval --profile live` contra `JARVIS_URL` com `EVAL_TOKEN`, sequencial com 10 s entre casos; relatório no resumo e como artefato | ver abaixo |
| `indexnow` | só manual: *Run workflow* no `main` com `indexnow` marcado | espera o GitHub Pages servir o sitemap novo e manda as URLs para `api.indexnow.org` | nenhuma |

Push no `main` não dispara nada: o que usa Cloudflare, Groq ou serviços externos só roda com autorização explícita, por `workflow_dispatch`. O `check` é o status obrigatório nos PRs. Num PR que não toca o J.A.R.V.I.S. ele é pulado, e um job pulado conta como sucesso, por isso o workflow roda em todos os PRs em vez de usar `paths`: um check obrigatório num workflow com filtro de caminho fica "Expected" para sempre nos outros PRs. Cada job falha com uma mensagem clara, sem expor valores, quando falta um secret, a variável `JARVIS_URL` ou o `database_id`.

**Quanto uma rodada do `eval-live` consome.** São 89 casos. Cerca de 44 deles são decididos pelas heurísticas (privacidade, injection, fora de escopo) e não chamam modelo nenhum. Nas rodadas locais, 45 casos chegaram ao gerador, com cerca de 880 tokens por resposta.

| Modelo (free tier) | Chamadas por rodada | Tokens por rodada | Limite diário | Uso |
|---|---|---|---|---|
| `openai/gpt-oss-120b` (resposta) | ~45 | ~45 × 1.500 ≈ 68 mil (com folga para o raciocínio do gpt-oss) | 1.000 req, 200 mil tokens | ~5% das req, **~34% dos tokens** |
| `openai/gpt-oss-20b` (classificador e reescrita) | ~50 | ~50 × 700 ≈ 35 mil (exemplos da reescrita e raciocínio `low`) | 1.000 req, 200 mil tokens | ~5% das req, ~18% dos tokens |
| bge-m3 (Workers AI, embeddings) | ~47 | irrelevante | 10 mil neurons | <1% |

Cabe com folga numa rodada por dia, e ainda sobram cerca de 130 mil tokens do gpt-oss, perto de 90 respostas, para os visitantes. O gargalo real é o limite por minuto (8 mil tokens/min no gpt-oss-120b). Por isso a rodada é sequencial e espaçada (cerca de 15 minutos) e o grupo de concorrência `jarvis-eval-live` impede duas rodadas ao mesmo tempo. Se o Groq devolver 429, a resposta cai no fallback, e o `fallback_cases` do relatório mostra quantas vezes isso aconteceu. Evite mais de duas rodadas por dia.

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

## Fora da fase 2

Interface generativa (`set_page_view`, temas e layouts por comando), modo vaga, painel "por trás da resposta" e página "como é testado" (fases 3 e 4). O `meta` completo de cada resposta, incluindo reescrita, trechos, tentativas e custo sombra, já é a base do painel.
