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

Sem segredos, o Worker já sobe e usa o Workers AI como único modelo. Os provedores sem chave são ignorados.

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

## 9. Para a fase 2 (ainda não)

- Secret do GitHub `PRIVATE_TERMS` para a varredura de privacidade no CI.
- Turnstile: site key no front e `TURNSTILE_SECRET` como secret do Worker.
