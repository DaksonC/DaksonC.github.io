---
id: projeto-quicknode-cli
lang: pt
section: projects
title: Projeto quicknode-cli
source_url: https://daksonc.github.io/pt/#proj-quicknode
---

# quicknode-cli

Projeto de código aberto, licença MIT, publicado no npm como `@10565/quicknode-cli`.

## O que faz

CLI que gera APIs Node.js com Arquitetura Limpa em um único comando. Traz templates em TypeScript ou JavaScript, Docker com PostgreSQL, Swagger, testes e lint prontos.

## Por que criou

A quicknode-cli nasceu do TCC dele, "Análise Comparativa de Ferramentas de Scaffolding Node.js: Tempo de Configuração e Produtividade". Ele comparou ferramentas existentes e construiu a própria para atacar o tempo de configuração inicial de um projeto.

## Decisão técnica em destaque

Zero dependências de runtime e publicação com procedência (provenance) no npm via GitHub Actions. Assim a ferramenta fica leve, e quem instala pode verificar que o pacote saiu do repositório oficial.

## Uso

Cerca de 1,7 mil downloads no npm (dezembro de 2026).

## Links

- Documentação: https://daksonc.github.io/QuickNode/
- Pacote no npm: https://www.npmjs.com/package/@10565/quicknode-cli
- Código-fonte: https://github.com/DaksonC/QuickNode
