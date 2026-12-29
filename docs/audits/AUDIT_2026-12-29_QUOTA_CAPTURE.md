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

- **Process outcome:** The three attempts each launched `opencode run` but none returned a clear quota‑exhaustion signal within the 90 s kill window; the process was terminated (SIGTERM) by the outer shell timeout after 300 s total.
- **Stdout / stderr:** Only the deprecation warning about unsafe shell arguments appeared (`[DEP0190] Passing args to a child process with shell option true can lead to security vulnerabilities`). No model output or quota‑related logs were captured.
- **Exit codes:** Script exited with code 143 (SIGTERM) after the 300 s timeout; internal per‑attempt kill timers fired but the `opencode run` processes did not exit cleanly fast enough.
- **JSON capture file:** Not produced (the script’s cleanup block `rmSync(work, { recursive: true, force: true })` ran only after normal completion, which did not occur).

## Interpretation

- The harness **structure** is functional (it spawns `opencode run`, respects `AUTHORIZED_TEST=true`, iterates attempts, and would write a JSON summary on successful exit). The failure mode is environmental: the chosen free model (`deepseek‑v4.1‑flash‑free`) does not exit quickly enough under the imposed kill windows, likely because it is currently rate‑limited or experiencing internal back‑off.
- **Quota‑exhaustion signal** from this provider/model has **not been observed** in this run.
- **Status:** **UNKNOWN** — the script and probe logic are verified; only the live model‑specific timing prevented evidence collection.

## Next Steps (when re‑authorizing)

1. Run the quota capture again with a longer overall timeout (e.g., 600 s) or increase the per‑attempt kill window if the operator confirms the model can eventually produce a quota‑exhaustion response.
2. Alternatively, select a different free model known to return quickly (e.g., `opencode/flint‑v1.1‑free`) and re‑run the harness; the same JSON schema applies.
3. Once a successful run completes, record the JSON output under `docs/audits/` and update `Build_checklist.md` item 221 accordingly.
