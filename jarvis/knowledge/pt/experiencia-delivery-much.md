---
id: experiencia-delivery-much
lang: pt
section: experience
title: Backend Developer na Delivery Much
source_url: https://daksonc.github.io/pt/#job-dm
---

# Backend Developer na Delivery Much

Período: julho de 2024 a janeiro de 2026. Local: Florianópolis, SC.

## Contexto

A Delivery Much é uma plataforma de delivery focada no interior do Brasil, com mais de 200 cidades, mais de 3,5 milhões de usuários e mais de 10 mil lojas. Ele desenvolveu e manteve APIs de pedidos e de clientes em Node.js e Go na AWS, implementou regras de negócio a partir dos requisitos de produto e atuou em testes, depuração, correção de bugs e desempenho.

## Principais entregas

- **Performance de campanhas, ofertas e promoções:** com um cache no Redis, o fluxo de campanhas passou de 2 a 3 minutos para milissegundos.
- **APIs de pedidos e de clientes** em Node.js e Go na AWS, com as regras de negócio vindas de produto.
- **Proteção de dados sensíveis** de clientes nas APIs.

## Principal desafio: performance do fluxo de campanhas, ofertas e promoções

- **Situação:** o fluxo de campanhas consultava o data lake a cada 10 segundos. Essa consulta travava as campanhas, as ofertas e as promoções, e o fluxo levava de 2 a 3 minutos para rodar.
- **Tarefa:** deixar o fluxo rápido sem mudar o contrato da API.
- **Ação:** colocou um cache no Redis com TTL de 24 horas, já que os dados consultados não precisavam ser atualizados mais de uma vez por dia.
- **Resultado:** o fluxo passou de 2 a 3 minutos para milissegundos, quase instantâneo para o cliente, e o data lake deixou de ser consultado a cada 10 segundos.

## Segurança

Implementou medidas de proteção de dados sensíveis de clientes nas APIs.
