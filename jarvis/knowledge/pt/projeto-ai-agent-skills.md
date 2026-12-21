---
id: projeto-ai-agent-skills
lang: pt
section: projects
title: Projeto AI Agent Skills
source_url: https://daksonc.github.io/pt/#proj-agent-skills
---

# AI Agent Skills

Skills para agentes de IA de programação, como o Claude Code, em arquivos SKILL.md. Ele cria e vende essas skills no marketplace Agensi, especializado em skills para agentes.

## Segurança para ferramentas de agentes

O centro é um scanner estático de segurança escrito em Python. Ele verifica um servidor MCP ou um plugin de agente antes da instalação e aponta caracteres Unicode invisíveis, instruções escondidas do usuário mas visíveis para o modelo (prompt injection), credenciais expostas, exfiltração de dados, código ofuscado e scripts de instalação suspeitos. O scanner vai em duas skills de auditoria pré-instalação, mcp-preflight-check e plugin-security-audit. Uma terceira skill, codebase-security-audit, audita a segurança de um código.

## Skills de domínio

Skills para integrações fiscais e bancárias brasileiras, cada uma com um validador em Python coberto por testes: NF-e e SEFAZ, NFS-e Nacional, CT-e e MDF-e, lotes do eSocial, CNPJ alfanumérico (scanner de código e dígito verificador) e arquivos CNAB 240 e 400.

## Skills de fluxo de desenvolvimento

Skills para achar a causa raiz de bugs, levar uma funcionalidade do pedido ao pull request, fazer code review priorizado e aprender Go vindo de Node.js ou Java. Uma versão aberta das skills de fluxo de desenvolvimento está publicada como plugin do Claude Code no GitHub.

## Links

- Plugin do Claude Code (código aberto): https://github.com/DaksonC/claude-skills
- Skills no marketplace Agensi: https://www.agensi.io/creators/dakson-cruz
