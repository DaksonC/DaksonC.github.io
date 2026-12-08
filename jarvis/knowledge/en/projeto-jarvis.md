---
id: projeto-jarvis
lang: en
section: projects
title: J.A.R.V.I.S. project
source_url: https://daksonc.github.io/#proj-featured-ai
---

# J.A.R.V.I.S.

J.A.R.V.I.S. is the assistant that answers questions on this site. He built it as a showcase project to demonstrate AI in production at zero cost.

## How it works

- **Hybrid RAG:** vector search (Cloudflare Vectorize, bge-m3 embeddings) combined with keyword search (SQLite FTS5 on D1) through Reciprocal Rank Fusion.
- **Backend:** a Cloudflare Worker in TypeScript, written without an LLM framework, with fallback across three providers (Groq, Workers AI and Gemini).
- **Guardrails:** it refuses private-life topics before any search, resists prompt injection and cites the source of every answer.
- **Automated evals:** more than 100 cases, with metrics for retrieval, refusals, privacy and system-prompt leaks. Privacy must score 100%.
- **Cost:** zero, with no credit card registered on any service.

## Generative interface and job match

- **Generative interface:** the visitor can ask J.A.R.V.I.S. to change the page's theme, layout, visible sections and highlights. The model only picks values from a closed schema through a tool (set_page_view) and the site's own code applies them; it never generates HTML, CSS or JavaScript.
- **Job match mode:** the visitor pastes a job description and gets a table of its requirements, each marked as met, partly met or not documented, with a quoted excerpt of these documents and its link as evidence. The pasted text is not stored.
- **3D core:** a wireframe core drawn with a subset of three.js, loaded only when the device and the visitor's settings allow it.
- **Evals in CI:** every pull request runs the cases with offline mocks, and the main branch runs them with the real models.

## Decisions

The architecture decisions are in the site repository's ADR, at `docs/adr/0001-jarvis.md`.
