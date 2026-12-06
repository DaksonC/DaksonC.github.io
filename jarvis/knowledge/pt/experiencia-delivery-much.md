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

## Principal desafio: cache para um endpoint que consultava o data lake

- **Situação:** um endpoint consultava diretamente um data lake, uma operação cara e lenta para o volume de chamadas que recebia.
- **Tarefa:** reduzir latência e carga sem mudar o contrato da API.
- **Ação:** colocou um cache no Redis com TTL de 24 horas, já que os dados consultados não precisavam ser atualizados mais de uma vez por dia.
- **Resultado:** as consultas repetidas passaram a ser respondidas pelo cache, reduzindo o tempo de resposta e a carga no data lake.

## Segurança

Implementou medidas de proteção de dados sensíveis de clientes nas APIs.
