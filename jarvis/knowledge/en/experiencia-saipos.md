---
id: experiencia-saipos
lang: en
section: experience
title: Software Developer at Saipos
source_url: https://daksonc.github.io/#job-saipos
---

# Software Developer at Saipos

Period: January 2026 to present. Work model: remote (the company is based in Rio Grande do Sul).

## Context

Saipos is an iFood group company. It builds a management system for restaurants, running as a distributed platform with more than 25,000 restaurants, more than 30 million orders processed and more than 100 integrations. Stack: Node.js, Go and PHP on AWS.

## Key contributions

- **Multi-store in the CRM:** he built, on his own, the feature that lets restaurant chains and franchises manage all their stores from a single account. More than 100 chains use it today.
- **Permissions and MFA in the CRM:** he implemented the access roles (owner, manager and operator) and multi-factor authentication at login.
- **Automatic customer base import:** he automated the import of the customer base from the POS into the CRM, which used to be done by hand.
- **Support:** he fixed production issues and helped push fixes to the root cause.

## Teams and role

He has worked on the support (sustaining) and franchise teams. He is now on the CRM team, where he builds features and fixes production issues, takes part in the technical design of deliveries and monitors service health after each deploy.

## Case: multi-store in the CRM

- **Situation:** restaurant chains and franchises with several stores needed to manage all their units in the CRM without switching accounts.
- **Task:** build multi-store support in the CRM.
- **Action:** he delivered it end to end on his own, from the data model to the APIs and the screens, with AWS Lambda in PHP and Node.js, checking with the Product team when he had questions.
- **Result:** more than 100 chains use the CRM with multi-store today, and the feature is one of the reasons restaurant franchises buy the CRM.

## Case: automatic customer base import from the POS

- **Situation:** when he joined the CRM team, each restaurant's customer base was imported from the POS into the CRM by hand.
- **Action:** he automated that import.
- **Result:** the import no longer depends on manual work.

## Case: permissions and MFA in the CRM

- **Situation:** the CRM needed better control over who can access what, and stronger login security, on a platform used by more than 25,000 restaurants.
- **Task:** he worked on implementing user permissions, with the owner, manager and operator roles, and multi-factor authentication (MFA). It was a separate delivery from multi-store.
- **Action:** he took part in the technical design with the team, implemented it with unit tests and followed the deploy and monitoring after release.
- **Result:** the CRM gained permission-based access control and MFA at login, reducing the risk of unauthorized access to the data of restaurants and their customers.
