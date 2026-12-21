---
id: projeto-ai-agent-skills
lang: en
section: projects
title: AI Agent Skills project
source_url: https://daksonc.github.io/#proj-agent-skills
---

# AI Agent Skills

Skills for AI coding agents such as Claude Code, packaged as SKILL.md files. He builds them and sells them on the Agensi marketplace for agent skills.

## Security for agent tooling

The core is a static security scanner written in Python. It checks an MCP server or an agent plugin before installation and flags invisible Unicode characters, instructions hidden from the user but visible to the model (prompt injection), hardcoded credentials, data exfiltration, obfuscated code and suspicious install scripts. It ships inside two pre-install audit skills, mcp-preflight-check and plugin-security-audit. A third skill, codebase-security-audit, audits the security of a codebase.

## Domain-specific skills

Skills for Brazilian tax and banking integrations, each with a Python validator covered by tests: NF-e and SEFAZ, the national NFS-e, CT-e and MDF-e, eSocial batches, the alphanumeric CNPJ (code scanner and check digit) and CNAB 240 and 400 files.

## Development workflow skills

Skills for bug root cause analysis, taking a feature from request to pull request, prioritized code review, and learning Go when coming from Node.js or Java. An open-source version of the development workflow skills is published as a Claude Code plugin on GitHub.

## Links

- Claude Code plugin (open source): https://github.com/DaksonC/claude-skills
- Skills on the Agensi marketplace: https://www.agensi.io/creators/dakson-cruz
