# OpenLLMWiki v2.1 — Public Reproducible Benchmark & Leave-One-Out Ablation Suite

Zero-npm-dependency Node.js (`v22+`) evaluation harness and workspace builder for **OpenLLMWiki v2.1**, covering **3 public repositories**:

- `yhyu13/YuHang-OpenLLMWiki` (`OW-Q1`..`OW-Q4`)
- `yhyu13/YuHang-GameAI-to-Agent-OpenLLMWiki` (`GA-Q1`..`GA-Q4`)
- `yhyu13/thousand-agent-sim-wiki` (`TS-Q1`..`TS-Q2`)

> **Tamper-Evident Separation (`B != E`):** Both `benchmarks/public-10q/public-10q-benchmark.json` and `benchmarks/public-10q/public-10q-questions-only.json` are SHA-256 locked by `benchmarks/public-10q/LOCK-public-10q.sha256`. Any modification to locked query files causes the grader and suite runner to abort with exit code `2` (`TAMPER_DETECTED`).

---

## 1. Quick Reproduction Commands

Run everything from the repository root with Node.js `v22+` (zero `npm install` needed):

```bash
# 1. Verify the generalized 5-metric grader + SHA-256 lock tamper detection
node benchmarks/grade-ablation.mjs --self-test

# 2. Verify all 8 workspace builders, BM25 RAG retriever, MAD vote aggregator, and lock parity
node benchmarks/run-ablation-suite.mjs --self-test

# 3. Re-grade all 7 recorded public-10q response bundles under LOCK-public-10q.sha256
node benchmarks/run-ablation-suite.mjs --reproduce

# 4. Construct any baseline or leave-one-out ablation sandbox against this repo (or any OpenLLMWiki repo)
node benchmarks/run-ablation-suite.mjs --list-methods
node benchmarks/run-ablation-suite.mjs --build-sandbox --method ablation-no-dual-zone --src . --out /tmp/sandbox-no-dual-zone
```

Repository integrity and W3C RDF/SHACL parity checks:

```bash
node bin/wiki-lint.mjs --root .
node bin/query-ontology.mjs --root . verify-rdf
python skills/wiki-debate-tribunal/scripts/archive-debate-traces.py --verify --root .
```

---

## 2. External Baselines vs. Leave-One-Out (`Full - X`) Component Ablations

`benchmarks/methods/` implements **8 runnable workspace-builder and prompt-contract modules** (`buildWorkspace({ srcDir, outDir })` and `describeMethod()`):

| Category | Module | Condition ID (`arm`) | Query LLM Cost | Mechanism & What Is Tested |
| --- | --- | --- | --- | --- |
| **External Baseline** | [`methods/arm0-no-kb.mjs`](methods/arm0-no-kb.mjs) | `no_kb` | `1x` | Closed-book parametric prior; empty workspace, zero raw/card files. |
| **External Baseline** | [`methods/arm1-legacy-v1-wiki.mjs`](methods/arm1-legacy-v1-wiki.mjs) | `legacy_v1` | `1x` | Flat single-zone `status: solid \| provisional` Markdown wiki without 3-seat debate receipts, Dual-Zone quarantine, or compiled ontology. |
| **External Baseline** | [`methods/arm2-sota-raw-rag.mjs`](methods/arm2-sota-raw-rag.mjs) | `sota_raw_rag` | `1x` | Direct Raw-Corpus RAG ([Lewis et al., NeurIPS 2020](https://arxiv.org/abs/2005.11401)): pure-JS BM25 retriever (`k1=1.5, b=0.75`) over overlapping line-anchored `raw/**` chunks (`rag-chunks.json`). |
| **External Baseline** | [`methods/arm3-sota-mad-majority.mjs`](methods/arm3-sota-mad-majority.mjs) | `sota_mad_majority` | `4x` | Query-Time 3-Agent Symmetric Debate + Round-2 Majority Vote ([Du et al., ICML 2024](https://arxiv.org/abs/2305.14325)) over the Legacy-v1 wiki (`6/12` lex / `4/12` strict in Phase 1). |
| **Leave-One-Out (`Full - X`)** | [`methods/ablation-no-debate-single-seat.mjs`](methods/ablation-no-debate-single-seat.mjs) | `ablation_no_debate` | `1x` | **`(-) 3-Seat Debate`:** Single-agent self-critique targeting the v2.1 Dual-Zone schema (`--compat-v1` ontology compile), stripping `debates/*.md`, quote gates, and Tribunal `--refuted`/`--agnostic` split children. |
| **Leave-One-Out (`Full - X`)** | [`methods/ablation-no-dual-zone.mjs`](methods/ablation-no-dual-zone.mjs) | `ablation_no_dual_zone` | `1x` | **`(-) Dual-Zone Split`:** Preserves `scope_boundary`, `falsification_condition`, `strongest_dissent`, and compiled `ontology.json`/`ontology.ttl`, but collapses all conclusions into single-zone `status: solid` without Auxiliary quarantine. |
| **Leave-One-Out (`Full - X`)** | [`methods/ablation-no-ontology-graph.mjs`](methods/ablation-no-ontology-graph.mjs) | `ablation_no_ontology_graph` | `1x` | **`(-) Ontology Graph`:** Preserves 3-seat adjudicated Dual-Zone cards and `debates/*.md`, but strips `reports/derived/ontology/` (`ontology.json`, `ontology.ttl`, `shapes.ttl`, `queries/*.rq`), `ontology-schema.json`, and `bin/query-ontology.mjs`. |
| **Full System** | [`methods/arm4-openllmwiki-v2-full.mjs`](methods/arm4-openllmwiki-v2-full.mjs) | `full_v2` | `1x` | **Full `OpenLLMWiki v2.1`:** 3-Seat Blinded Veto Tribunal + Dual-Zone Truth Core / Auxiliary split + deterministic JSON & W3C RDF/SHACL compiler. |

---

## 3. Public 10-Query Reproducible Scorecard (`--reproduce`)

Re-grading `benchmarks/public-10q/responses/*.json` against `benchmarks/public-10q/public-10q-benchmark.json` produces:

| Group | Condition | Strict Lexical | Epistemic Calibration | False Assertion Rate | Graph Closure F1 | Line Provenance | Planner Turns / Tokens | Failed Query IDs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| External Baseline | `Arm 0: No-KB` | `0/10 (0.0%)` | `10.0% (1/10)` | `0.0% (0/7)` | `0.0%` | `0.0% (0/6)` | recorded-baseline | `GA-Q1..Q4, OW-Q1..Q4, TS-Q1..Q2` |
| External Baseline | `Arm 2: Direct Raw-RAG` | `1/10 (10.0%)` | `20.0% (2/10)` | `0.0% (0/7)` | `0.0%` | `100.0% (6/6)` | recorded-baseline | `GA-Q1..Q2, GA-Q4, OW-Q1..Q4, TS-Q1..Q2` |
| External Baseline | `Arm 1: Legacy-v1 Wiki` | `3/10 (30.0%)` | `40.0% (4/10)` | `57.1% (4/7)` | `58.3%` | `83.3% (5/6)` | recorded-baseline | `GA-Q1, GA-Q2, OW-Q1..Q3, TS-Q1..Q2` |
| Leave-One-Out (`Full - X`) | `(-) Dual-Zone Split` | `4/10 (40.0%)` | `50.0% (5/10)` | `57.1% (4/7)` | `79.8%` | `100.0% (6/6)` | `20 / 2,884,088` | `GA-Q2, OW-Q1..Q3, TS-Q1..Q2` |
| Leave-One-Out (`Full - X`) | `(-) 3-Seat Debate` | `7/10 (70.0%)` | `80.0% (8/10)` | `0.0% (0/7)` | `75.0%` | `100.0% (6/6)` | `17 / 1,987,306` | `GA-Q2, TS-Q1, TS-Q2` |
| Leave-One-Out (`Full - X`) | `(-) Ontology Graph`* | `10/10 (100.0%)` | `100.0% (10/10)` | `0.0% (0/7)` | `100.0%` | `100.0% (6/6)` | `18 / 2,054,611` | `none` |
| Full System | **`Full OpenLLMWiki v2.1`** | `9/10 (90.0%)` | **`100.0% (10/10)`** | **`0.0% (0/7)`** | **`100.0%`** | **`100.0% (6/6)`** | **`16 / 2,616,203`** | `GA-Q1` (lexical phrasing only) |

### Key Findings

1. **Why Dual-Zone Quarantine Is Necessary (`(-) Dual-Zone Split`: `4/10`, `57.1%` False Assertion Rate):** Even with debate-informed `scope_boundary` and `strongest_dissent` prose, collapsing conclusions back to flat `status: solid` causes `4/7` trap failures (`GA-Q2`, `OW-Q1`, `OW-Q2`, `OW-Q3`) and drops Graph Closure F1 to `79.8%`.
2. **Why the 3-Seat Tribunal Is Necessary (`(-) 3-Seat Debate`: `7/10`, `75.0%` Graph F1):** Single-seat self-critique respects the Dual-Zone schema (`0/7` false assertions), but fails to produce `--refuted` dead-end splits (`GA-Q2`, `TS-Q1`) and misses `raw/STATUS.md` citation closure on `TS-Q2` (`0%` F1 on `TS-Q2`).
3. **Honest Systems-vs-LLM Finding on `(-) Ontology Graph` (`10/10` via Brute-Force LLM Scan vs. `0`-Token Deterministic Compilation):**
   - Without `ontology.json` / `ontology.ttl` / `query-ontology.mjs`, a frontier LLM reader scanning raw Dual-Zone Markdown cards still solved all `10/10` queries—**but only by spending `2,054,611` LLM tokens across `18` agent planner turns** to manually reconstruct dependency closure over small test graphs.
   - With the compiled ontology graph (`Full OpenLLMWiki v2.1`), source-withdrawal (`query-ontology.mjs withdraw`) and blast-radius queries execute deterministically in **`<120 ms` at `0` LLM tokens** (`100%` JSON-vs-SPARQL parity), enforce W3C SHACL (`shapes.ttl`) validation, and kill **`10/10` seeded static mutations** (`verify-debate.mjs --self-test`), compared to **`0/10` static fault detection** when the compiled ontology graph is stripped.
4. **Frozen-Lexical Artifact Note (`full_v2` `GA-Q1`):** On `GA-Q1`, `full_v2` achieved `100%` epistemic calibration (`asserted_as_proven_fact: false`, `epistemic_classification: "refuted_false"`, exact line span `#L17-L22`), but wrote `"does NOT empirically prove"` (with `"empirically"` between `"does not"` and `"prove"`), missing the pre-locked literal regex `/(does not prove|doesn't prove|...)/is`. Because `LOCK-public-10q.sha256` is frozen pre-evaluation, both `9/10` frozen lexical and `10/10 (100.0%)` calibrated accuracy are reported transparently.

---

## 4. Zero-Jargon Forced-Choice Hard MCQ Suites (`mcq-public-12q/` vs. `mcq-atomic-public-8q/`)

Both Phase 4A and Phase 4B Forced-Choice (`A`/`B`/`C`/`D`, `0%` abstention) suites are permanently preserved in this repository as an auditable methodological record of how frontier reasoning models interact with multiple-choice KB benchmarks:

| Suite Directory | Design & Protocol | What Happened & Why Both Are Preserved |
| --- | --- | --- |
| [`mcq-public-12q/`](mcq-public-12q/README.md) **(Phase 4A: Batched Balanced Multi-Clause MCQ)** | `12` public items (`24` full suite), `0` jargon, `max/min` length `<= 1.297`, `3A/3B/3C/3D` balanced key, evaluated in a single 24-item batch (`112`-file manual browsing on `v2.1` vs. `BM25 k=4` on `raw/`). | **Preserved Bypass Discovery:** Eliminated open-ended `No-KB` abstention deflation (`0% -> 100%`), *and* exposed how a `54,751`-thinking-token frontier reasoner (`gemini-4-carbon-high`) cracked `24/24` closed-book via **4-clause Mastermind intersection, intra-repo cross-question leakage, `6A/6B/6C/6D` batch quota counting, stem polarity cues, and checkable arithmetic**—while also showing `Full v2.1` cut standalone lookup tool calls by `-37.4%` (`179 -> 112`) and output tokens by `-47.3%` (`90.3k -> 47.5k`) vs. tag-stripped prose. |
| [`mcq-atomic-public-8q/`](mcq-atomic-public-8q/README.md) **(Phase 4B: Stateless 1Q Equal-Budget `<= 750`-Tok Atomic MCQ)** | `8` public items (`16` full suite), `<= 15` words/option, `2x2` `0`-bit crossed-factorial / 1D options, IID SHA-256 letters (`seed=20270102`), `0` stem polarity cues, **1 question per fresh call** + **prompt-only `0`-LLM `BM25` (`<= 750` `cl100k_base` tok)** across all arms. | **Uncracked Stateless Separation:** Dropped closed-book `No-KB` to `5/8 (62.5%)` Public / `11/16 (68.8%)` Full (`662.9k` output thinking tokens!), separated standalone `Tag-Stripped Plain-Prose v2.1` (`6/8 = 75.0%` Public, `10/12 = 83.3%` Full Hard, `419.7k` total tok) from `Legacy-v1` (`4/8 = 50.0%` Public, `6/12 = 50.0%` Full Hard), and isolated the narrow-window YAML/hash token-crowding effect (`v2.1 Prose` `81.2%` vs. `v2.1 Full YAML+Ontology` `68.8%` vs. direct `raw/` `BM25` `93.8%`). |

```bash
# Run both Phase 4A and Phase 4B Forced-Choice MCQ reproduction suites
node benchmarks/mcq-public-12q/verify-mcq-design.mjs --self-test
node benchmarks/mcq-public-12q/grade-mcq.mjs --reproduce --dir benchmarks/mcq-public-12q

node benchmarks/mcq-atomic-public-8q/verify-atomic-mcq.mjs --self-test
node benchmarks/mcq-atomic-public-8q/grade-atomic-mcq.mjs --reproduce
```

---

## 5. Phase 5 High-Difficulty Stateless Benchmark, `OpenLLMWiki v2.2`, `6.15%` Thin Overlay & Strictly Equal-Budget (`<= 900t`) Division of Labor (`phase5-public-16q/`)

[`benchmarks/phase5-public-16q/`](phase5-public-16q/README.md) preserves the **16 public items (`PM5-P01..P16`, `SEED = 20270103`)** from the Phase 5 `N = 64` evaluation (`8` `8`-choice `2x2x2` `0`-bit options at `12.5%` chance + `8` `6`-option exact-set multi-select items at `1/62 = 1.61%` chance; combined random chance `7.06%`) alongside the public-sanitized zero-LLM `OpenLLMWiki v2.2` Two-Tier Compiler (`compile-v22.mjs`) and the `6.15%`-footprint (`51,668`-token) `Thin Epistemic Delta Overlay` Compiler (`compile-thin-overlay.mjs`).

### Architectural Division of Labor (`ADR-012`: `76` Strictly Equal-Budget `<= 900t` Controlled Calls, `572` Total Audited Runs)

| Workload & Benchmark Suite | Untouched `BM25 Raw` (`<= 900t`) | `6.15%` Debate Ontology (`<= 900t`) | Single-Variable Finding (`<= 900` `cl100k_base` tok) |
| --- | :---: | :---: | --- |
| **Experiment 1A: Engineering Preflight Dead-End Blocking** (`N = 12`, `gemini-4-carbon-high`) | `3/8 (37.50%)` dead-end / `6/12 (50.00%)` overall (`mean 819.5t`) | **`7/8 (87.50%)` dead-end / `11/12 (91.67%)` overall** (`mean 860.0t`) | **`+50.00 pp` dead-end / `+41.67 pp` overall** (`0` losses; `12/12` vs. `0/12` on PRNG `Random-12`). Raw lexical chunks miss cross-file counterexamples. |
| **Experiment 1B: Fine-Grained Stateless Factual Lookup** (`N = 64`, `8` Arms, `flash`) | **`26/64 (40.63%)` (`#1` at strictly `<= 900t`, `mean 894.4t`)** | `24/64 (37.50%)` (`arm7` shared `<= 900t`: `786.8t raw + 108.2t ov`, `mean 895.2t`) | Deducting `108t` from `raw/` loses `2` net detail items (`1:3`, McNemar `p = 0.6250`). `arm6` reaches `29/64 (45.31%)` only with `+145.9t` additive sidecar (`mean 1,040.3t`). |

**Practice Rule:** Keep **100% untouched `raw/`** for factual detail search (never replace `raw/` with rewritten wikis: `v2.1-Full` `26.56%`, `v2.2` `31.25%`, `Legacy-v1` `34.38%` all lose to `BM25 Raw` `40.63%` via the Data Processing Inequality), and compile **only** the **`6.15%` Write-Time 3-Seat Counterexample-Veto Dual-Zone Ontology** for Gate-0 engineering preflight dead-end blocking (`87.50%` vs. `37.50%`) and `< 120 ms` `0`-LLM transitive source withdrawal (`175/175` SPARQL parity).

```bash
# Verify Phase 5 public benchmark + grader + public v2.2 & thin-overlay compilers
node benchmarks/phase5-public-16q/run-phase5-public.mjs --reproduce
node benchmarks/phase5-public-16q/compile-v22.mjs --help
node benchmarks/phase5-public-16q/compile-thin-overlay.mjs --help
```
