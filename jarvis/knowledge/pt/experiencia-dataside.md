---
id: experiencia-dataside
lang: pt
section: experience
title: De trainee a Backend Developer na Dataside
source_url: https://daksonc.github.io/pt/#job-dataside
---

# De trainee a Backend Developer na Dataside

Período: março de 2022 a julho de 2024. Local: estado de São Paulo.

## Cargos

Três cargos em pouco mais de dois anos:

- Frontend Developer Trainee, de março de 2022 a março de 2023.
- Frontend Developer, de março de 2023 a outubro de 2023.
- Backend Developer, de outubro de 2023 a julho de 2024.

## Principais entregas

- **Integração com LLM e chatbots:** chatbots com RAG e automações com LLM para clientes de saúde, energia e jurídico.
- **Dados:** pipelines de ingestão e preparação dos documentos para o RAG, modelagem de bancos de dados, ETL, dashboards e relatórios (principalmente no Power BI) e integração com as bases de dados dos clientes.

## Atuação

Em time, desenvolveu chatbots com RAG e automações com LLM (OpenAI e LangChain) em Node.js e Python na Azure, para clientes dos setores de saúde, energia e jurídico. Também trabalhou com APIs, modelagem de bancos de dados, autenticação e segurança.

## Dados

Na parte de dados, montou pipelines de ingestão e preparação dos documentos usados pelo RAG, modelou bancos de dados, fez processos de ETL, criou dashboards e relatórios (principalmente no Power BI) e integrou as soluções com as bases de dados dos clientes.

## Caso: RAG para uma empresa do setor de energia (hidrelétrica)

O nome do cliente não é citado por confidencialidade.

- **Situação:** o cliente queria um assistente que respondesse com base nos documentos internos, mas parte dos assuntos não podia vir a público.
- **Tarefa:** construir o RAG garantindo que esses assuntos não aparecessem nas respostas, e medir se as respostas eram boas.
- **Ação:** os assuntos restritos foram tratados para não chegarem às respostas: o conteúdo sensível ficou fora do que o assistente podia usar, e ele recusava perguntas sobre esses temas. Avaliou a qualidade das respostas com perguntas de teste, comparando o que o assistente respondia com o esperado, com atenção especial às interações por áudio, em que a transcrição pode distorcer a pergunta.
- **Resultado:** o assistente foi entregue ao cliente sem expor os assuntos restritos, e a avaliação deu ao time um critério objetivo para decidir se uma mudança melhorava ou piorava as respostas.
- **O que faria diferente hoje:** automatizaria essa avaliação para rodar a cada mudança, que é o que ele fez no J.A.R.V.I.S.
