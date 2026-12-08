---
id: projeto-jarvis
lang: pt
section: projects
title: Projeto J.A.R.V.I.S.
source_url: https://daksonc.github.io/pt/#proj-featured-ai
---

# J.A.R.V.I.S.

O J.A.R.V.I.S. é o assistente que responde às perguntas neste site, com RAG híbrido (Cloudflare Vectorize e busca por palavras-chave) sobre estes documentos. Ele o construiu como projeto de vitrine para mostrar IA em produção com custo zero.

## Como funciona

- **RAG híbrido:** busca vetorial (Cloudflare Vectorize, embeddings bge-m3) combinada com busca por palavra-chave (SQLite FTS5 no D1) por Reciprocal Rank Fusion.
- **Backend:** Cloudflare Worker em TypeScript, escrito sem framework de LLM, com fallback entre três provedores (Groq, Workers AI e Gemini).
- **Guardrails:** recusa assuntos de vida privada antes de qualquer busca, resiste a prompt injection e cita a fonte de cada resposta.
- **Evals automáticos:** mais de 100 casos, com métricas de busca, recusa, privacidade e vazamento do prompt. Privacidade precisa de 100%.
- **Custo:** zero, sem cartão cadastrado em nenhum serviço.

## Interface generativa e análise de vagas

- **Interface generativa:** o visitante pode pedir ao J.A.R.V.I.S. para mudar o tema, o layout, as seções visíveis e os destaques da página. O modelo só escolhe valores de um schema fechado por meio de uma ferramenta (set_page_view) e o código do próprio site os aplica; ele nunca gera HTML, CSS ou JavaScript.
- **Modo análise de vaga:** o visitante cola a descrição de uma vaga e recebe uma tabela com os requisitos, cada um marcado como atende, atende em parte ou não documentado, com um trecho citado destes documentos e o link como evidência. O texto colado não é guardado.
- **Núcleo 3D:** um núcleo em wireframe desenhado com um subconjunto do three.js, carregado só quando o dispositivo e as preferências do visitante permitem.
- **Evals no CI:** todo pull request roda os casos com mocks offline; a rodada com os modelos reais é disparada à mão, no máximo uma vez por dia, por causa da cota gratuita.

## Transparência e evals públicos

- **Painel "por trás da resposta":** toda resposta tem um painel fechado que mostra a intenção, qual camada de guardrail decidiu, os trechos usados com os scores vetorial e de palavras-chave, o modelo, os tokens e o tempo de cada etapa, e o custo. Ele só mostra dados da própria resposta daquele visitante.
- **Testar um guardrail:** um botão no chat preenche o campo com um exemplo de tentativa de prompt injection, para o visitante ver a recusa e a camada que bloqueou.
- **Página pública de testes:** https://daksonc.github.io/pt/testes/ mostra o que os evals conferem, as métricas da última rodada publicada contra os limites do ADR, o histórico e as limitações conhecidas. Os resultados ficam num arquivo versionado no repositório.
- **Falar com o Cruz:** um botão no chat abre um e-mail para o Cruz com as perguntas do visitante, que ele pode revisar e editar antes de enviar.

## Decisões

As decisões de arquitetura estão no ADR do repositório do site, em `docs/adr/0001-jarvis.md`.
