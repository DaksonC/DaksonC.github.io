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

## Key contributions

- **Performance of campaigns, offers and promotions:** with a Redis cache, the campaign flow went from 2 to 3 minutes down to milliseconds.
- **Order and customer APIs** in Node.js and Go on AWS, with business rules from product requirements.
- **Protection of sensitive customer data** in the APIs.

## Main challenge: performance of the campaigns, offers and promotions flow

- **Situation:** the campaign flow queried the data lake every 10 seconds. That query locked up campaigns, offers and promotions, and the flow took 2 to 3 minutes to run.
- **Task:** make the flow fast without changing the API contract.
- **Action:** he added a Redis cache with a 24-hour TTL, since the data did not need to be refreshed more than once a day.
- **Result:** the flow went from 2 to 3 minutes down to milliseconds, almost instant for the customer, and the data lake was no longer queried every 10 seconds.

## Security

He implemented measures to protect sensitive customer data in the APIs.
