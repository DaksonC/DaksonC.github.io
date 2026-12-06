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
- **Automated evals:** more than 40 cases, with metrics for retrieval, refusals, privacy and system-prompt leaks. Privacy must score 100%.
- **Cost:** zero, with no credit card registered on any service.

## Next phase

Planned for the next phase: the generative interface, where the assistant changes the page's theme and layout through a tool with a closed schema (the model chooses and the code executes; it never generates HTML), and the evals running in CI on every change, including content changes, blocking the merge if quality drops.

## Decisions

The architecture decisions are in the site repository's ADR, at `docs/adr/0001-jarvis.md`.
