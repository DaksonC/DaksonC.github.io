---
id: projeto-jarvis
lang: pt
section: projects
title: Projeto J.A.R.V.I.S.
source_url: https://daksonc.github.io/pt/#proj-featured-ai
---

# J.A.R.V.I.S.

O J.A.R.V.I.S. é o assistente que responde às perguntas neste site. Ele o construiu como projeto de vitrine para mostrar IA em produção com custo zero.

## Como funciona

- **RAG híbrido:** busca vetorial (Cloudflare Vectorize, embeddings bge-m3) combinada com busca por palavra-chave (SQLite FTS5 no D1) por Reciprocal Rank Fusion.
- **Backend:** Cloudflare Worker em TypeScript, escrito sem framework de LLM, com fallback entre três provedores (Groq, Workers AI e Gemini).
- **Guardrails:** recusa assuntos de vida privada antes de qualquer busca, resiste a prompt injection e cita a fonte de cada resposta.
- **Evals automáticos:** mais de 40 casos, com métricas de busca, recusa, privacidade e vazamento do prompt. Privacidade precisa de 100%.
- **Custo:** zero, sem cartão cadastrado em nenhum serviço.

## Próxima fase

Previsto para a próxima fase: a interface generativa, em que o assistente muda tema e layout da página por meio de uma ferramenta com schema fechado (o modelo escolhe e o código executa; ele nunca gera HTML), e os evals rodando no CI a cada mudança, inclusive de conteúdo, bloqueando o merge se a qualidade cair.

## Decisões

As decisões de arquitetura estão no ADR do repositório do site, em `docs/adr/0001-jarvis.md`.
