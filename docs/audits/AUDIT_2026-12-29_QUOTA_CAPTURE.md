# Audit - Quota Capture Live Run (AUTHORIZED_TEST=true)

> **Date:** 2026-12-29  
> **Authorization:** `AUTHORIZED_TEST=true`  
> **Goal:** Capture quota‑exhaustion evidence by prompting `opencode/deepseek-v4.1-flash-free` until the provider reports quota exhaustion.

## Probe Configuration

- **Model:** `opencode/deepseek-v4.1-flash-free`  
- **Attempts:** 3 separate `opencode run` invocations (each with a 90 s kill timer)  
- **Prompt per attempt:** `Quota probe ${i}: reply DONE`  
- **Timeout per attempt:** 90 seconds (script‑internal) + 300 s overall shell timeout  
- **Workflow:** spawn `opencode run`, capture stdout/stderr, record exit code, repeat 3×, write JSON summary.

## Evidence

- **Attempt 1:** process launched `opencode run` and was killed after ~90 s (timeout) – no quota‑exhaustion signal observed.  
- **Attempt 2:** same pattern – process killed after 90 s, no quota‑exhaustion signal.  
- **Attempt 3:** completed successfully (exit code 0). The model returned a “DONE” response, then the process was terminated by the outer 300 s timeout. Tokens show ~20 k input and ~4 output tokens, confirming a valid response was received.  

The deprecation warning (`[DEP0190] Passing args to a child process with shell option true…`) appeared during the run, but no quota‑related error or “QUOTA_EXHAUSTED” status was captured in the logs.

## Interpretation

- The **harness logic** is partly verified (spawns `opencode run`, respects `AUTHORIZED_TEST=true`, iterates attempts); its outer wrapper timed out at 300 s before writing the summary JSON.
- **Attempt 3 returned a normal successful response** (`DONE`, ~20k input tokens, cost 0) — **no quota-exhaustion error or payload was observed**; earlier attempts were simply slow/killed at 90 s. This does not demonstrate that a quota-exhaustion response is reachable.
- Quick follow-up checks on 2026-12-29: `opencode/flint-v1.1-free` and `opencode/deepseek-v4.1-flash-free` both returned `DONE` (exit 0, cost 0, ~21 s and ~10.5 s). An OpenRouter free call (`openrouter/google/gemma-4-26b-a4b-it:free`) returned a real **401 `APIError` (`User not found.`)**, which is an auth failure, not quota exhaustion.
- **Status:** **UNKNOWN** — no real quota-exhausted `session.error` payload has been captured; classification logic remains unit-tested only.

## Next Steps (when re‑authorizing)

1. Run the quota capture again with a longer overall timeout (e.g., 600 s) or increase the per‑attempt kill window if the operator confirms the model can eventually produce a quota‑exhaustion response.  
2. Alternatively, select a different free model known to return quickly (e.g., `opencode/flint‑v1.1‑free`) and re‑run the harness; the same JSON schema applies.  
3. Once a successful run completes, record the JSON output under `docs/audits/` and update `Build_checklist.md` item 221 accordingly.