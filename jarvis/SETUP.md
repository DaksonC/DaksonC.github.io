# SETUP do J.A.R.V.I.S. (comandos que só o Cruz roda)

Estes passos exigem login nas suas contas, por isso não foram executados automaticamente. Rode na ordem.

**Regra de custo (ADR §3.9):** nenhuma conta recebe cartão. Use só o plano **Free** da Cloudflare, o free tier do Groq e o do Google AI Studio. **Nunca** ative o Workers Paid: ele cobra o excedente em vez de bloquear. Se algum comando ou tela pedir cartão ou upgrade, pare.

## 0. Pré-requisitos

- Node.js 20 ou mais novo.
- Contas gratuitas, sem cartão: [Cloudflare](https://dash.cloudflare.com/sign-up), [Groq](https://console.groq.com) e [Google AI Studio](https://aistudio.google.com).

```sh
cd jarvis
npm install
```

## 1. Login na Cloudflare

```sh
cd worker
npx wrangler login
npx wrangler whoami          # anote o Account ID
```

## 2. Banco D1

```sh
npx wrangler d1 create jarvis
```

Copie o `database_id` que o comando imprime para `jarvis/worker/wrangler.toml`, no lugar de `REPLACE_WITH_D1_DATABASE_ID`. Esse ID não é segredo e pode ir para o commit.

```sh
npx wrangler d1 migrations apply jarvis --remote
```

## 3. Índice Vectorize

Crie o índice de metadados **antes** da primeira ingestão. A busca filtra por idioma, e vetores inseridos antes do índice não entram no filtro.

```sh
npx wrangler vectorize create jarvis-kb --dimensions=1024 --metric=cosine
npx wrangler vectorize create-metadata-index jarvis-kb --property-name=lang --type=string
```

## 4. Primeiro deploy

Sem segredos, o Worker já sobe e usa o Workers AI como único modelo. Os provedores sem chave são ignorados. O `/chat` só responde depois do passo 9 (Turnstile): até lá ele devolve 503 de propósito, e o `/health` já funciona.

```sh
npx wrangler deploy
```

Anote a URL (`https://jarvis.<seu-subdominio>.workers.dev`).

## 5. Segredos do Worker

As chaves vêm do [console do Groq](https://console.groq.com/keys) e do [AI Studio](https://aistudio.google.com/apikey).

```sh
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put GEMINI_API_KEY
# opcionais:
npx wrangler secret put IP_HASH_SALT   # qualquer texto aleatório; deixa o hash de IP do rate limit não reversível
npx wrangler secret put EVAL_TOKEN     # 16+ caracteres aleatórios; permite ao `npm run eval` pular o rate limit
```

Atenção: no plano gratuito do Gemini, o Google pode usar entradas e saídas para melhorar os produtos (ADR §3.2). O Gemini é o último fallback.

## 6. Token de API para a ingestão

No painel da Cloudflare: **My Profile → API Tokens → Create Token → Create Custom Token**, com estas permissões de conta:

- Workers AI: **Read**
- D1: **Edit**
- Vectorize: **Edit**

Crie `jarvis/.env` a partir de `jarvis/.env.example`. O `.env` está no `.gitignore` e nunca vai para o commit.

```sh
cd ..                         # volta para jarvis/
cp .env.example .env
# preencha CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, D1_DATABASE_ID
# e PRIVATE_TERMS (nomes e termos privados, separados por vírgula; nunca vão para o repositório)
```

## 7. Ingestão

```sh
npm run privacy-scan          # precisa passar; a ingestão roda a mesma varredura e para se falhar
npm run ingest                # embeddings bge-m3 -> Vectorize + D1
npm run ingest                # de novo: deve mostrar "0 upserted, 0 deleted" (idempotente)
```

## 8. Conferir e rodar os evals contra a URL publicada

```sh
curl https://jarvis.<seu-subdominio>.workers.dev/health
# coloque EVAL_TOKEN (o mesmo do passo 5) no jarvis/.env
npm run eval -- --url https://jarvis.<seu-subdominio>.workers.dev
# com o juiz de fidelidade (usa cota; o modelo precisa ser diferente do gerador):
npm run eval -- --url https://jarvis.<seu-subdominio>.workers.dev --judge
```

## Fase 2: chat no site, Turnstile, Langfuse, AI Gateway e CI

Rode depois dos passos 1 a 8. Nenhum destes serviços pede cartão; se alguma tela pedir, pare.

## 9. Turnstile (proteção da cota, ADR §3.6)

1. No painel da Cloudflare: **Turnstile → Add widget**.
   - Nome: `jarvis`. Hostname: `daksonc.github.io`.
   - Modo: **Managed** (recomendado) ou **Invisible**. O site usa `execution: execute` e `appearance: interaction-only`, então o visitante só vê o widget se o Turnstile realmente precisar de interação.
2. Copie a **site key** (pública) para `assets/js/jarvis.js`, em `CONFIG.turnstileSiteKey`. Enquanto ela for o placeholder `REPLACE_WITH_TURNSTILE_SITE_KEY`, o botão do chat não aparece em produção, por isso o merge é seguro antes deste passo.
3. Segredos do Worker:

```sh
cd jarvis/worker
npx wrangler secret put TURNSTILE_SECRET              # a secret key do widget
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET   # chave HMAC do token de sessão (30 min)
```

Sem os dois, o `/chat` responde 503 (`verification_unavailable`): falha fechada, para um robô não gastar a cota. Em produção, o Worker também recusa as chaves de teste da Cloudflare (`1x000…AA`).

Localmente nada disso é preciso: o `env.local` e o `jarvis.js` (em `localhost`) usam as chaves de teste oficiais, que sempre passam.

## 10. URL do Worker no site

O site aponta para `https://jarvis.daksonc.workers.dev`. Se a URL do passo 4 for outra, troque nos três lugares (o teste `scripts/test/site.test.ts` falha se eles discordarem):

- `assets/js/jarvis.js`: `CONFIG.apiUrl`;
- `index.html` e `pt/index.html`: `connect-src` da Content-Security-Policy.

## 11. Langfuse (traces, ADR §3.8)

1. Crie uma conta em [cloud.langfuse.com](https://cloud.langfuse.com) (Hobby, gratuito, sem cartão: 50 mil unidades por mês e 30 dias de histórico). Região EU por padrão; se escolher US, troque `LANGFUSE_HOST` no `wrangler.toml` para `https://us.cloud.langfuse.com`.
2. Crie um projeto `jarvis` e, em **Settings → API Keys**, um par de chaves.
3. Segredos do Worker:

```sh
npx wrangler secret put LANGFUSE_PUBLIC_KEY    # pk-lf-...
npx wrangler secret put LANGFUSE_SECRET_KEY    # sk-lf-...
```

Sem as chaves, o Worker funciona igual, só não envia traces. Cada trace gasta cerca de 7 unidades (o trace e 6 observações). Com `LANGFUSE_SAMPLE_RATE = "0.5"` e erros e recusas sempre registrados, a cota cobre por volta de 7 mil traces por mês. Ajuste a taxa no `wrangler.toml` se apertar.

## 12. AI Gateway (opcional, ADR §3.8)

1. No painel: **AI → AI Gateway → Create Gateway**, com o id `jarvis`. Deixe a autenticação desligada, ou ligue e guarde o token para o passo 3. Os recursos principais (analytics, cache e rate limit) são gratuitos. Se o painel oferecer **Unified Billing**, **Guardrails** ou **Logpush**, não ative: eles cobram.
2. No `jarvis/worker/wrangler.toml` (`[vars]`, produção):

```toml
GROQ_BASE_URL = "https://gateway.ai.cloudflare.com/v1/<ACCOUNT_ID>/jarvis/groq"
AI_GATEWAY_ID = "jarvis"        # também roteia o Workers AI (geração de fallback e embeddings)
```

3. Só se o gateway for autenticado: `npx wrangler secret put AI_GATEWAY_TOKEN`.

O Gemini continua direto. A documentação do AI Gateway só cobre a API nativa do Gemini, e o Worker usa o endpoint compatível com OpenAI (veja o README).

## 13. Token da Cloudflare para o CI (deploy e ingestão)

**My Profile → API Tokens → Create Token → Create Custom Token**, só com permissões de conta, restrito à sua conta em **Account Resources**:

| Permissão | Nível | Para quê |
|---|---|---|
| Workers Scripts | Edit | `wrangler deploy` |
| D1 | Edit | migrações e ingestão |
| Vectorize | Edit | ingestão |
| Workers AI | Read | embeddings da ingestão |

Se o `wrangler deploy` falhar no CI com erro de autenticação (código 10000), acrescente **Account Settings: Read**. Defina uma data de expiração e renove o token quando ela chegar.

Este token pode ser o mesmo do passo 6, desde que tenha **Workers Scripts: Edit**.

## 14. Secrets e variáveis do GitHub

Em **Settings → Secrets and variables → Actions** (ou com `gh`, logado na sua conta):

```sh
gh secret set PRIVATE_TERMS            # nomes e termos privados, separados por vírgula (o mesmo do jarvis/.env)
gh secret set CLOUDFLARE_API_TOKEN     # passo 13
gh secret set CLOUDFLARE_ACCOUNT_ID    # passo 1
gh secret set EVAL_TOKEN               # o mesmo valor do `wrangler secret put EVAL_TOKEN` (passo 5)
gh variable set JARVIS_URL --body "https://jarvis.daksonc.workers.dev"   # a URL do passo 4
```

O `database_id` do D1 é lido do `wrangler.toml`. O job `deploy` falha com uma mensagem clara se ele ainda for o placeholder.

O plano Workers Free aceita no máximo 64 variáveis por Worker, contando os segredos. Por isso, quase todas as `[vars]` do `wrangler.toml` ficam dentro de uma só variável-objeto, `[vars.SETTINGS]`, e o `config.ts` as devolve aos nomes de sempre. Uma variável nova entra dentro de `SETTINGS`. O teste `worker/test/config.test.ts` falha se a produção passar do limite.

Por fim, torne o `check` obrigatório: **Settings → Branches → Add rule** (ou Rulesets) para `main` → **Require status checks to pass** → `check`. Ele roda em todo PR e é pulado (com status de sucesso) quando o PR não toca o J.A.R.V.I.S.

## 15. Primeiro deploy pelo CI e conferência

1. Faça o merge no `main`. O workflow `jarvis` roda `check`, depois `deploy` (migrações, deploy e ingestão, se a base mudou) e, por fim, `eval-live`.
2. Abra o site, clique em **Ask J.A.R.V.I.S.** e faça uma pergunta. No Langfuse, o trace aparece em segundos, com o texto do visitante mascarado.
3. Para rodar o eval real sem um push: **Actions → jarvis → Run workflow**.

**Cota:** uma rodada do `eval-live` gasta cerca de um terço dos tokens diários do `gpt-oss-120b` no free tier do Groq (veja o README). Evite mais de duas rodadas por dia.

## Estatísticas anônimas e SEO (ADR §3.10 e §3.11)

## 16. Estatísticas: token do painel e migração

1. Gere o token do painel e guarde uma cópia no seu gerenciador de senhas. Ele não aparece em lugar nenhum depois.

```sh
cd jarvis/worker
openssl rand -base64 48 | tee /dev/tty | npx wrangler secret put STATS_TOKEN
```

2. A migração `0003_stats.sql` cria as tabelas `visits_daily`, `visits_city_monthly` e `chat_daily`. O job `deploy` do CI aplica sozinho; para aplicar à mão:

```sh
npx wrangler d1 migrations apply jarvis --remote
```

3. Abra https://daksonc.github.io/stats/, cole o token e escolha o período. Sem o secret, o `/stats` responde 503, mas a coleta continua.

O mínimo de sessões para uma cidade aparecer pelo nome fica em `STATS_MIN_CITY_SESSIONS` no `wrangler.toml` (padrão 3). Não precisa de mais nada: a coleta usa o mesmo Worker e o mesmo `connect-src` do chat.

## 17. Google Search Console

1. Acesse https://search.google.com/search-console e escolha **Adicionar propriedade → Prefixo do URL** com `https://daksonc.github.io/`. A opção **Domínio** exige DNS, que o `github.io` não deixa configurar.
2. Verificação, por um destes dois métodos:
   - **Arquivo HTML (mais simples):** baixe o `googleXXXXXXXX.html` e faça commit dele na raiz do repositório.
   - **Meta tag:** cole `<meta name="google-site-verification" content="...">` no `<head>` de `index.html`, logo abaixo de `<meta name="referrer" ...>`. Depois rode `npm run build:pages` em `jarvis/` (o `lastmod` muda) e faça commit.
3. Espere o GitHub Pages publicar (1 a 2 minutos) e clique em **Verificar**.
4. **Sitemaps:** envie `https://daksonc.github.io/sitemap.xml`.
5. **Inspeção de URL:** peça a indexação de `https://daksonc.github.io/`, `/pt/`, `/about/` e `/pt/sobre/`.
6. Em alguns dias, confira em **Melhorias** se o Google reconheceu os dados estruturados (perfil e FAQ). Para testar antes, use https://search.google.com/test/rich-results com a URL de cada página.

## 18. Bing Webmaster Tools (alimenta o Copilot e parte das buscas do ChatGPT)

1. Acesse https://www.bing.com/webmasters e entre com uma conta Microsoft ou Google.
2. O caminho mais curto é **Importar do Google Search Console**: o site e o sitemap vêm prontos, sem nova verificação. Se preferir adicionar à mão:
   - **Arquivo XML:** baixe o `BingSiteAuth.xml` e faça commit dele na raiz do repositório.
   - **Meta tag:** cole `<meta name="msvalidate.01" content="...">` no `<head>` de `index.html`, no mesmo lugar do Google, e depois rode `npm run build:pages` e faça commit.
3. **Sitemaps:** confira se `https://daksonc.github.io/sitemap.xml` está lá; se não estiver, envie.
4. **Envio de URL:** envie as mesmas quatro URLs do passo 17.
5. Os avisos seguintes chegam sozinhos pelo IndexNow (passo 19).

## 19. IndexNow (automático)

A chave do IndexNow está no arquivo `<32 caracteres hex>.txt` na raiz do repositório. Ela é pública por definição do protocolo: o buscador confirma que o site é seu lendo esse arquivo. Não há conta nem secret.

Quando você roda o workflow manualmente no `main` com a opção `indexnow` marcada, o job `indexnow` espera o GitHub Pages servir a versão nova e manda as URLs para `api.indexnow.org`, que repassa ao Bing, ao Yandex e aos outros participantes. O resultado aparece no log do job:

- 200 ou 202: aceito;
- 403: a chave ainda não está publicada;
- 422: a URL não é deste host.

Para trocar a chave, apague o arquivo, crie outro com `openssl rand -hex 16` (nome `<chave>.txt`, conteúdo igual à chave) e faça commit.

## Fase 3: interface generativa, modo vaga e núcleo 3D (ADR §3.5, §3.12 e §3.13)

Nenhuma conta, secret ou serviço novo. Tudo roda no mesmo Worker, com os mesmos provedores gratuitos.

## 20. Migração `0004_session_usage.sql`

Cria a tabela `session_usage`, que conta por sessão as mudanças de página (`VIEW_MAX_PER_SESSION`, 15) e as análises de vaga (`MATCH_MAX_PER_SESSION`, 3). O job `deploy` do CI aplica quando você dispara o workflow (**Actions → jarvis → Run workflow**, com `deploy` marcado). Para aplicar à mão:

```sh
cd jarvis/worker
npx wrangler d1 migrations apply jarvis --remote
```

Se a tabela não existir, os limites por sessão ficam abertos (o Worker não falha), mas o rate limit por IP continua.

## 21. Conferir depois do deploy

1. Abra o chat e peça "modo holograma em cards". A página deve mudar, e o link deve ganhar `?view=`.
2. Em [Colar uma vaga], cole uma vaga curta. A tabela deve mostrar evidência e link em cada "atende".
3. Rode o `eval-live` pelo Actions (`workflow_dispatch`) **uma vez** e anote `view_correct` e `match_row_accuracy`. Eles começam só reportados no perfil live (`jarvis/evals/thresholds.json`). Com a linha de base medida, decida se passam a bloquear. Uma rodada gasta cerca de 63% dos tokens diários do gpt-oss-120b: não rode duas no mesmo dia.

Os limites e orçamentos ficam no `[vars]` do `jarvis/worker/wrangler.toml` (`VIEW_*` e `MATCH_*`). Mudar um deles é só fazer commit e deploy, sem nenhum passo de conta.

## Fase 4: vitrine (ADR rev. 9)

Nenhuma conta, secret ou serviço novo. O painel, a página de testes e o "Falar com o Cruz" não chamam nenhum modelo.

## 22. Deploy da fase 4 e primeira rodada publicada

1. **Deploy e ingestão.** A fase 4 muda o Worker (`meta` público, `guardrails.layer`) e a base (`projeto-jarvis.md`). No Actions, rode **jarvis → Run workflow** em `main` com `deploy` marcado. Isso aplica as migrações, publica o Worker e reingere a base. Confira em `https://jarvis.<sub>.workers.dev/health` que a `kb_version` mudou.
2. **Rodada real.** Escolha um dia em que o chat ainda não gastou a cota do Groq. Um único caminho por dia:
   - **Na sua máquina** (precisa de `JARVIS_URL` e `EVAL_TOKEN` no `jarvis/.env`):
     ```sh
     cd jarvis
     npm run eval -- --url "$JARVIS_URL" --profile live --publish
     ```
   - **Pelo Actions:** rode o workflow com `eval_live` marcado. Baixe o artefato `eval-live-<run>` e, na sua máquina, acrescente o resumo ao histórico:
     ```sh
     cd jarvis
     npx tsx scripts/publish-summary.ts ~/Downloads/eval-live-<run>/published-summary.json
     ```
   O `--publish` recusa (código 2) um alvo que não seja `env: production`, o perfil mock ou uma rodada com `--filter`.
3. **Linhas de base.** Anote `view_correct` e `match_row_accuracy` da rodada. Se ficarem acima do alvo de `jarvis/evals/thresholds.json` (0,85), mude `enforce` para `true` no perfil `live`. Nunca baixe um limite do ADR §7.
4. **Gerar as páginas e abrir o PR:**
   ```sh
   npm run build:pages     # testing/, pt/testes/, card, READMEs, llms-full.txt
   npm test
   git checkout -b evals/rodada-AAAA-MM-DD
   git add evals/published/history.json ../testing ../pt/testes ../index.html ../pt/index.html ../README.md ../README.pt.md ../llms-full.txt pages.lock.json ../sitemap.xml
   git commit -m "evals: publica a rodada de AAAA-MM-DD"
   ```
   O CI confere com `build:pages --check` que as páginas batem com o histórico.

Sem nenhuma rodada publicada, a página mostra "Nenhuma rodada publicada ainda" e o CI passa.

## Fase 5: respostas melhores

Nenhuma conta, secret ou serviço novo.

## 23. Deploy da fase 5 e conferência da base

1. **A base de produção estava desatualizada.** Em 08/12/2026 o `/health` de produção mostrava `kb_version 647daca61b47`, a base de antes do commit `5c9c29a` (fase 3 descrita como feita), enquanto o `main` gera `be9cb6f0ec97`. Por isso o chat dizia que a interface generativa era "a próxima fase". O deploy é manual, e a ingestão só roda nele.
2. **Conferir a qualquer momento, sem login:**
   ```sh
   cd jarvis
   npm run kb:status -- --url https://jarvis.daksonc.workers.dev
   ```
   O script calcula a versão da base do `knowledge/` local do mesmo jeito que a ingestão e compara com a do `/health`, que é público. O job `check` do CI roda o mesmo comando em todo PR e mostra um aviso (nunca um erro) quando produção não tem a base do PR. Ele usa a variável `JARVIS_URL` do passo 14; sem ela, o passo é pulado.
3. **Deploy:** depois do merge da fase 5, rode **Actions → jarvis → Run workflow** no `main` com `deploy` marcado. Ele publica o Worker (prompt novo, filtros, sugestões) e reingere a base. Confira com o `kb:status` que produção ficou `in sync`.
4. **Rodada live depois do deploy, num dia diferente da rodada "antes".** A rodada completa com juiz gasta cerca de 63% dos tokens diários do gpt-oss-120b no Groq, por isso a rodada "antes" (08/12/2026, registrada no PR da fase 5) e a "depois" não podem cair no mesmo dia:
   ```sh
   cd jarvis
   npm run eval -- --url https://jarvis.daksonc.workers.dev --judge --concurrency 1 --delay-ms 2500 --publish
   npm run build:pages
   ```
   Compare `hit_rate_at_5`, `correct_refusal`, `faithfulness`, `answer_informative` e `false_not_documented` com a rodada "antes" do PR. Duas decisões esperam essa rodada: `RETRIEVAL_TOP_K` só sobe para 6 se `answer_informative` melhorar sem perda de `faithfulness`, e a proposta de `MIN_VECTOR_SCORE` descrita no PR só é aplicada com esses números.
5. **TODO(Cruz) da fase 5.** Preencha as seções vazias de `knowledge/pt/faq-recrutador.md` e `knowledge/en/faq-recrutador.md` (cada uma explica o que escrever). Ao responder uma, apague o comentário dela, mude o caso `faq5-*` correspondente de `evals/dataset.yaml` para `answered` (com `docs` e `contains_any`) e rode `npm run build:pages`. A ingestão do próximo deploy indexa a seção.
