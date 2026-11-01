# OpenCode AutoPilot - Project Instructions

## Project Mission

Build an intelligent FREE model discovery, ranking and fallback system for OpenCode.

Primary providers:

1. OpenCode Zen
2. OpenRouter

Target environment:

* Windows 11
* Node.js
* TypeScript
* OpenCode Plugin SDK

## Core Objectives

1. Automatically discover available models.
2. Identify verified free models.
3. Rank models for Vibe Coding.
4. Detect quota exhaustion and provider overload.
5. Switch to another compatible free model.
6. Preserve interrupted task context.
7. Resume safely whenever supported.

## Strict Rules

* FREE models only.
* Never automatically select paid models.
* Never assume unknown pricing is free.
* Never expose API keys.
* Never overwrite existing user configurations without backup.
* Never modify OpenCode source code.
* Never claim automatic recovery without integration tests.
* Never execute duplicate operations after recovery.

## Development Workflow

Work incrementally.

Before modifying a file:

1. Inspect existing project structure.
2. Explain the intended change.
3. Identify dependencies.
4. Avoid unnecessary files.

After modifying a file:

1. Run relevant tests.
2. Check TypeScript errors.
3. Report results.

Do not proceed to another development phase until the current phase passes verification.

## Provider Policy

### OpenCode Zen

Use only models whose free pricing and availability can be verified.

### OpenRouter

Use explicitly free model variants, normally identified by :free.

The openrouter/free dynamic router may be used as an optional fallback, but must be evaluated separately because its selected model can vary between requests.

## Model Selection

Prioritize:

* Coding capability
* Tool calling
* Reasoning
* Context window
* Reliability
* Historical success rate

## Safety

If no suitable free model is available:

* Pause execution.
* Preserve task state.
* Notify the user.

Never silently switch to a paid model.
