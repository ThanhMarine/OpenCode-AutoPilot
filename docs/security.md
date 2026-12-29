# OpenCode AutoPilot — Security Rules

This document is loaded by OpenCode as project instructions (`opencode.json` → `instructions`).

## Secrets and credentials

- Never print, copy into reports, commit or log API keys, access tokens, passwords
  or authorization headers.
- Never commit `.env`, credential stores, local auth files or provider secrets.
- `.gitignore` covers local credentials and generated runtime state:
  `.env*`, `*.pem`, `*.key`, `.opencode-autopilot/`, `dist/`, `node_modules/`.
- Mask secrets in diagnostic output; record provider name and status only.
- Require explicit approval before changing authentication, provider configuration
  or account settings.

## Model selection safety

- Never automatically select paid models.
- Never assume unknown or unverifiable pricing is free — treat as **not eligible**.
- Do not enable auto top-up, paid fallback or paid subscriptions.
- Do not make real provider calls unless explicitly authorized (`AUTHORIZED_TEST=true`).

## Live testing gate

- Require explicit authorization (`AUTHORIZED_TEST=true`) for any live provider call.
- Unit tests must use fixtures/fake SDK clients; no network calls by default.
- Logs contain no credentials; tests assert redaction.

## Configuration safety

- Never overwrite existing user configurations without backup.
- State stores default to `.opencode-autopilot/` under project root; do not escape
  approved project paths.
- Persist durable runtime state and restore it on restart without duplicate
  auto-continue.

## Fallback policy

- Fallback is a bounded state machine (`RETRY→COOLDOWN→FALLBACK→PAUSE`), not an
  unrestricted retry loop.
- Select only from verified free-eligible candidates.
- Stop and ask for user input when no eligible model remains; persist a checkpoint.
