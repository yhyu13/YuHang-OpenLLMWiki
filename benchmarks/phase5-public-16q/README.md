# Phase 5 Public-16 Stateless Benchmark, `OpenLLMWiki v2.2` & `6.15%` Thin Epistemic Delta Overlay (`PM5-P01..P16`)

This directory contains the **16 public items (`PM5-P01..P16`, `SEED = 20270103`)** across the 4 public `OpenLLMWiki` repositories (`YuHang-OpenLLMWiki`, `YuHang-GameAI-to-Agent-OpenLLMWiki`, `YuHang-Duolingo-AI-OpenLLMWiki`, and `thousand-agent-sim-wiki`) from the pre-registered `N = 64` Phase 5 Stateless Benchmark, paired with public-sanitized zero-LLM compilers for `OpenLLMWiki v2.2` (`compile-v22.mjs`) and the `6.15%` Thin Epistemic Delta Overlay (`compile-thin-overlay.mjs`).

## 1. Quick Verification

Run from the repository root (`Node.js v22+`, zero `npm install`):

```bash
node benchmarks/phase5-public-16q/run-phase5-public.mjs --reproduce
node benchmarks/phase5-public-16q/verify-phase5-bench.mjs --self-test
node benchmarks/phase5-public-16q/grade-phase5.mjs --self-test
node benchmarks/phase5-public-16q/compile-v22.mjs --help
node benchmarks/phase5-public-16q/compile-thin-overlay.mjs --help
```

## 2. Benchmark Structure (`7.06%` Combined Chance, `0` Public-Paper Trivia)

- **`single_8way` (`8` public / `32` full items, `12.50%` chance):** 8 options (`A..H`) formed by a `2x2x2` crossed-factorial grid (`0` bits of column-wise majority-vote signal).
- **`multi_6way` (`8` public / `32` full items, `1/62 = 1.613%` chance):** 6 candidate statements (`A..F`) graded by strict **Exact-Set Match** (`non-empty proper subset`, `1..5` true options).

## 3. Summary of Full `N = 64` 8-Arm & Equal-Budget (`<= 900t`) Division-of-Labor Findings (`ADR-009`..`ADR-012`)

1. **Strictly Equal `<= 900t` Factual Detail Lookup (`Experiment 1B`, `N = 64`):**
   - Untouched **`arm5_bm25_raw` (`26/64 = 40.63%`, `mean 894.4t`) ranks `#1`** among all strictly `<= 900t` arms, outperforming every rewritten replacement wiki (`Legacy-v1` `22/64 = 34.38%`, `v2.2-Standalone` & `v2.2-Pointer` `20/64 = 31.25%`, `v2.1-Full` `17/64 = 26.56%`, `No-KB` `13/64 = 20.31%`) via the Data Processing Inequality.
   - Deducting `108.2t` from `raw/` inside a shared `<= 900t` cap (`arm7_gated_raw_plus_overlay_900`, `mean 895.2t`, `max 899t`) scores **`24/64 (37.50%)`** (`1` conflict win [`PM5-P14`] vs. `3` displaced-line losses against `arm5`, exact two-sided McNemar `p = 0.6250`), confirming that **`arm6_raw_plus_thin_overlay` (`29/64 = 45.31%`, `24/32 = 75.00%` on `8`-choice; `p = 0.0169 < 0.05` vs. `v2.1-Full`, `p = 0.4531` vs. `arm5`)** requires its `+145.9t` additive warning sidecar (`mean 1,040.3t`).
2. **Strictly Equal `<= 900t` Engineering Preflight Dead-End Blocking (`Experiment 1A`, `N = 12`):**
   - Direct `BM25` on untouched `raw/` (`mean 819.5t`, `max 900t`) blocks only **`3/8 (37.50%)` dead ends (`6/12 = 50.00%` overall)**—tying random card injection—whereas the **`6.15%`-footprint Write-Time 3-Seat Counterexample-Veto Dual-Zone Ontology (`mean 860.0t`, `max 894t`) blocks `7/8 (87.50%, +50.00 pp)` dead ends and passes `11/12 (91.67%, +41.67 pp)` overall** (`12/12` vs. `0/12` on PRNG `Random-12`), while providing `< 120 ms` `0`-LLM source withdrawal (`175/175` W3C SPARQL parity).
