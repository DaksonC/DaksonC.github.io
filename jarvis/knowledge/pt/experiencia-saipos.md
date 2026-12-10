---
id: experiencia-saipos
lang: pt
section: experience
title: Software Developer na Saipos
source_url: https://daksonc.github.io/pt/#job-saipos
---

# Software Developer na Saipos

Período: janeiro de 2026 até hoje. Modelo: remoto (empresa do Rio Grande do Sul).

## Contexto

A Saipos é uma empresa do grupo iFood. Ela desenvolve um sistema de gestão para restaurantes, que roda como uma plataforma distribuída com mais de 25 mil restaurantes, mais de 30 milhões de pedidos processados e mais de 100 integrações. Stack: Node.js, Go e PHP na AWS.

## Principais entregas

- **Multilojas no CRM:** implementou sozinho o recurso que deixa redes e franquias gerenciarem todas as lojas numa só conta. Hoje mais de 100 redes usam.
- **Permissionamento e MFA no CRM:** implementou os perfis de acesso (dono, gerente e operador) e a autenticação multifator no login.
- **Importação automática da base de clientes:** automatizou a importação da base de clientes do PDV para o CRM, que antes era feita à mão.
- **Sustentação:** resolvia problemas em produção e ajudava a levar a correção até a causa raiz.

## Times e atuação

Passou pelos times de sustentação e de franquias. Hoje está no time de CRM, onde desenvolve funcionalidades e corrige problemas em produção, participa da definição técnica das entregas e acompanha a saúde dos serviços depois de cada deploy.

## Caso: multilojas no CRM

- **Situação:** redes e franquias com várias lojas precisavam gerenciar todas as unidades no CRM sem trocar de conta.
- **Tarefa:** implementar o suporte a multilojas no CRM.
- **Ação:** fez a entrega inteira sozinho, da modelagem dos dados às APIs e às telas, com AWS Lambda em PHP e Node.js. Tirava dúvidas com o time de Produto quando precisava.
- **Resultado:** hoje mais de 100 redes usam o CRM com multilojas, e o recurso é um dos motivos pelos quais franquias de restaurantes contratam o CRM.

## Caso: importação automática da base de clientes do PDV

- **Situação:** quando ele chegou ao time de CRM, a base de clientes de cada restaurante era importada do PDV para o CRM à mão.
- **Ação:** automatizou essa importação.
- **Resultado:** a importação deixou de depender de trabalho manual.

## Caso: permissionamento e MFA no CRM

- **Situação:** o CRM precisava controlar melhor quem acessa o quê e reforçar a segurança do login, numa plataforma usada por mais de 25 mil restaurantes.
- **Tarefa:** atuou na implementação do permissionamento de usuários, com os perfis dono, gerente e operador, e da autenticação multifator (MFA). Foi uma entrega separada do multilojas.
- **Ação:** participou da definição técnica com o time, implementou com testes unitários e acompanhou o deploy e o monitoramento depois da publicação.
- **Resultado:** o CRM passou a ter controle de acesso por permissão e MFA no login, reduzindo o risco de acesso indevido aos dados dos restaurantes e de seus clientes.
