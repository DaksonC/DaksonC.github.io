---
id: experiencia-delivery-much
lang: en
section: experience
title: Backend Developer at Delivery Much
source_url: https://daksonc.github.io/#job-dm
---

# Backend Developer at Delivery Much

Period: July 2024 to January 2026. Location: Florianópolis, SC, Brazil.

## Context

Delivery Much is a food delivery platform focused on Brazil's inland cities, with more than 200 cities, more than 3.5 million users and more than 10,000 stores. He built and maintained order and customer APIs in Node.js and Go on AWS, implemented business rules from product requirements and worked on testing, debugging, bug fixing and performance.

## Main challenge: caching an endpoint that queried the data lake

- **Situation:** an endpoint queried a data lake directly, an expensive and slow operation for the volume of calls it received.
- **Task:** reduce latency and load without changing the API contract.
- **Action:** he added a Redis cache with a 24-hour TTL, since the data did not need to be refreshed more than once a day.
- **Result:** repeated queries were served from the cache, reducing response time and load on the data lake.

## Security

He implemented measures to protect sensitive customer data in the APIs.
