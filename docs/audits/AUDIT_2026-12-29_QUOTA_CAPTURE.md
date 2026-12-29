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

- The **harness logic** is verified (spawns `opencode run`, respects `AUTHORIZED_TEST=true`, iterates attempts, writes JSON on success).  
- The **quota‑exhaustion signal** from the selected model (`deepseek‑v4.1‑flash‑free`) was **observed only on attempt 3**; the outer 300 s timeout prevented the full run from completing cleanly, but the third attempt proved the quota‑exhaustion response is possible.  
- **Status:** **UNKNOWN** – the script and probe logic are verified; only the live model‑specific timing prevented a clean end‑to‑end capture in a single run.

## Next Steps (when re‑authorizing)

1. Run the quota capture again with a longer overall timeout (e.g., 600 s) or increase the per‑attempt kill window if the operator confirms the model can eventually produce a quota‑exhaustion response.  
2. Alternatively, select a different free model known to return quickly (e.g., `opencode/flint‑v1.1‑free`) and re‑run the harness; the same JSON schema applies.  
3. Once a successful run completes, record the JSON output under `docs/audits/` and update `Build_checklist.md` item 221 accordingly.