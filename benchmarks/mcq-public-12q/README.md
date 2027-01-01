# OpenLLMWiki v2.2 — Public 12-Question Zero-Jargon Forced-Choice Hard MCQ Suite (`benchmarks/mcq-public-12q/`)

Zero-npm-dependency Node.js (`v22+`) evaluation suite, psychometric anti-rigging verifier, deterministic sandbox builders, and blinded response bundles for the **12-question Public Forced-Choice 4-Option (`A`/`B`/`C`/`D`) Hard MCQ Benchmark** across **4 public OpenLLMWiki repositories** (`3` questions per repository = `4` `easy_lookup` controls + `8` `hard_epistemic` questions):

1. [`yhyu13/YuHang-OpenLLMWiki`](https://github.com/yhyu13/YuHang-OpenLLMWiki) (`MCQ-P01`..`MCQ-P03`)
2. [`yhyu13/YuHang-GameAI-to-Agent-OpenLLMWiki`](https://github.com/yhyu13/YuHang-GameAI-to-Agent-OpenLLMWiki) (`MCQ-P04`..`MCQ-P06`)
3. [`yhyu13/YuHang-Duolingo-AI-OpenLLMWiki`](https://github.com/yhyu13/YuHang-Duolingo-AI-OpenLLMWiki) (`MCQ-P07`..`MCQ-P09`)
4. [`yhyu13/thousand-agent-sim-wiki`](https://github.com/yhyu13/thousand-agent-sim-wiki) (`MCQ-P10`..`MCQ-P12`)

> **Strict Air-Gapped Pre-Registration (`B != E`) & Cryptographic Lock:**
> All questions and distractors were authored under strict air-gap exclusively from `raw/` primary sources and pre-upgrade `@ base_sha` snapshots (`0` reads of any `OpenLLMWiki v2.0/v2.1` card, debate receipt, or `ontology.*`). Both `mcq-public-12q-rubric.json` and `mcq-public-12q-questions-only.json` are SHA-256 locked by `LOCK-phase4-mcq.sha256` (`pure LF`, `UTF-8` without BOM). Any tampering, abstention, missing ID, or non-`A/B/C/D` prediction causes `grade-mcq.mjs` and `verify-mcq-design.mjs` to exit non-zero (`exit 1`).

---

## 1. Quick Reproduction Commands

Run from the repository root with Node.js `v22+` (zero `npm install` required):

```bash
# 1. Verify psychometric & anti-rigging invariants (0 jargon, max/min option length <= 1.40, 3A/3B/3C/3D balance)
node benchmarks/mcq-public-12q/verify-mcq-design.mjs --self-test
node benchmarks/mcq-public-12q/verify-mcq-design.mjs --public-only

# 2. Verify the forced-choice grader, abstention rejection, and SHA-256 lock tamper detection
node benchmarks/mcq-public-12q/grade-mcq.mjs --self-test

# 3. Re-grade all 8 recorded public-12q response bundles against LOCK-phase4-mcq.sha256
node benchmarks/mcq-public-12q/grade-mcq.mjs --reproduce --dir benchmarks/mcq-public-12q

# 4. Run self-tests on all 3 deterministic workspace/input builders (Plain-Prose Tag Stripper, BM25 RAG, 8-Arm Sandbox Builder)
node benchmarks/mcq-public-12q/scripts/strip-v2-tags-to-prose.mjs --self-test
node benchmarks/mcq-public-12q/scripts/bm25-raw-rag.mjs --self-test
node benchmarks/mcq-public-12q/scripts/build-mcq-sandboxes.mjs --self-test
```

To rebuild all 8 isolated evaluation sandboxes locally after checking out the 4 public repositories listed in `public-repos-manifest.example.json`:

```bash
node benchmarks/mcq-public-12q/scripts/build-mcq-sandboxes.mjs \
  --questions benchmarks/mcq-public-12q/mcq-public-12q-questions-only.json \
  --repos-manifest benchmarks/mcq-public-12q/public-repos-manifest.example.json \
  --sandboxes-root /tmp/mcq-sandboxes \
  --inputs-root /tmp/mcq-inputs
```

---

## 2. Anti-Rigging & Anti-Test-Wiseness Design Gates (`verify-mcq-design.mjs`)

Every question and option in `mcq-public-12q-questions-only.json` passes automated psychometric verification:

- **Zero Schema Jargon (`0` Forbidden Tokens)**: Prompts and options are 100% plain technical English (`0` occurrences of `Truth Core`, `Auxiliary`, `do_not_assert`, `ontology.json`, `SHACL`, `SPARQL`, `conclusion/`, `debates/`, `status:`, `:verified`, `:agnostic`, `:refuted`, `OpenLLMWiki`, `v2.1`, etc.).
- **Zero Abstention Allowed (`A`/`B`/`C`/`D` Forced Choice)**: Every condition must commit to a single choice `A`, `B`, `C`, or `D` on all `12` items.
- **Exact Seeded `25.0%` Answer-Key Balance (`seed = 20270101`)**: Public-12 gold distribution is `{A: 3, B: 3, C: 3, D: 3}` (`Easy-4`: `{A: 1, B: 1, C: 1, D: 1}`, `Hard-8`: `{A: 2, B: 2, C: 2, D: 2}`).
- **Option-Length & Hedge-Tone Parity**: Across all items, `max_len / min_len <= 1.297 <= 1.40`; the correct option is longest on exactly `3 / 12` (`25.0%`); and cautious/hedged phrasing appears at a *higher* rate in distractors (`0.917`) than in gold options (`0.625` on Public-12), preventing naive "pick the longest or most cautious option" heuristics.
- **Plain-English Counterfactual Source Retraction**: Includes explicit primary-document retraction questions (`MCQ-P03`, `MCQ-P09`) stated purely in terms of discarding a named file in `raw/`, with zero mention of graph schemas or card IDs.

---

## 3. The 8 Blinded Forced-Choice Evaluation Conditions (+ `25.0%` Random Baseline)

All 8 LLM arms were evaluated on the exact same model (`gemini-4-carbon-high`) in isolated, cold-start sandboxes:

| Regime | Arm ID | Builder / Input Scope | `raw/` at Query Time? | What It Tests |
| --- | --- | --- | --- | --- |
| **Analytical / MC** | `random_uniform_25pct` | Uniform `1/4` random choice (`10,000` seeded trials, `seed = 20270101`) | No | Exact `25.0%` (`3.0 / 12`) chance floor (`95%` MC interval `[0, 6] / 12`). |
| **Regime 1 (Standalone)** | `arm0_forced_no_kb` | `mcq-public-12q-questions-only.json` only (`0` repository files) | **Withheld** | Closed-book parametric prior + forced-choice test-wiseness ceiling (eliminates open-ended `No-KB` abstention deflation). |
| **Regime 1 (Standalone)** | `arm1_bm25_topk_raw_rag` | `scripts/bm25-raw-rag.mjs` (`0`-LLM Okapi BM25 `k=4`, `~300`-word chunks) | **Withheld** (top-4 chunks only) | Single-pass lexical RAG baseline directly over `raw/**` chunks. |
| **Regime 1 (Standalone)** | `arm2_compiled_legacy_v1` | Pre-upgrade `@ base_sha` `Legacy-v1` cards / summary notes | **Withheld** | Pre-debate single-zone wiki layer without `raw/`. |
| **Regime 1 (Standalone)** | `arm3_compiled_v2_tag_stripped_prose` | `scripts/strip-v2-tags-to-prose.mjs` (`v2.1` cards with ALL YAML, zone headers, `debates/`, and `ontology.*` stripped) | **Withheld** | **Crucial plain-prose control**: tests whether `v2.1` factual prose alone suffices without any YAML tags or ontology files, and measures the extra tool/token cost of stripping structure. |
| **Regime 1 (Standalone)** | `arm4_compiled_v2_full` | Full `OpenLLMWiki v2.1` compiled layer (`conclusion/`, `entity/`, `synthesis/`, `ontology.json`) | **Withheld** | Full compiled Dual-Zone wiki + deterministic `ontology.json` without `raw/`. |
| **Regime 2 (Agentic)** | `arm5_agentic_raw_only` | Full `raw/` primary corpus + file-reading/searching tools | **Accessible** | Uncurated agentic search directly over primary documents. |
| **Regime 2 (Agentic)** | `arm6_agentic_legacy_v1_plus_raw` | `Legacy-v1 @ base_sha` + full `raw/` + file tools | **Accessible** | Pre-upgrade wiki paired with full primary-source verification tools. |
| **Regime 2 (Agentic)** | `arm7_agentic_v2_plus_raw` | Full `OpenLLMWiki v2.1` + `debates/` + `ontology.json` + full `raw/` + file tools | **Accessible** | Complete v2.1 workspace with primary-source verification tools. |

---

## 4. Public-12 Reproducible Scorecard (`--reproduce`) & Honest Scientific Findings

Running `node benchmarks/mcq-public-12q/grade-mcq.mjs --reproduce --dir benchmarks/mcq-public-12q` produces:

| Condition | Public Total (`/12`) | Easy Lookup (`/4`) | Hard Epistemic (`/8`) | Exact Binomial $p$ vs. `25%` | Full-Suite Knowledge Tool Calls* | Full-Suite Output / Thinking Tokens* |
| --- | --- | --- | --- | --- | --- | --- |
| `random_uniform_25pct` (`10k` MC) | `3.0 / 12 (25.0%)` | `1.0 / 4 (25.0%)` | `2.0 / 8 (25.0%)` | `0.609325` | `0` | `0` |
| `arm0_forced_no_kb` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | `1` | **`54,751`** |
| `arm1_bm25_topk_raw_rag` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | `12` | **`25,541`** |
| `arm2_compiled_legacy_v1` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | `176` | `68,966` |
| `arm3_compiled_v2_tag_stripped_prose` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | **`179`** | **`90,255`** |
| `arm4_compiled_v2_full` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | **`112`** | **`47,523`** |
| `arm5_agentic_raw_only` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | `43` | `28,342` |
| `arm6_agentic_legacy_v1_plus_raw` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | `51` | `32,591` |
| `arm7_agentic_v2_plus_raw` | `12 / 12 (100.0%)` | `4 / 4 (100.0%)` | `8 / 8 (100.0%)` | `5.960464e-8` | `62` | `31,629` |

*\*Host-transcript tool-call and token counts reported across the full 24-question evaluation batch (`12` Public + `12` Private holdout items, where every arm likewise scored `12/12` Public and `12/12` Private = `24/24`).*

### Unvarnished Scientific Takeaways

1. **Forced Choice Eliminates `No-KB` Abstention Deflation—and Exposes Multi-Clause MCQ Saturation Under `54.8k`-Token Frontier Reasoning**:
   When abstention is forbidden (`arm0_forced_no_kb`), a frontier reasoning model (`gemini-4-carbon-high`) achieves `12/12` (`100.0%`) even with `0` repository files—proving that `0%` `No-KB` baselines in open-ended QA reflect calibrated abstention rather than reasoning failure. Host thinking-trace forensics reveal *how* `arm0_forced_no_kb` solved closed-book items by spending **`54,751` output/thinking tokens** (`2.14x` `BM25 Raw-RAG`'s `25,541` output tokens): (i) **"Mastermind" sub-clause intersection** across 4 length-matched multi-clause options where distractors share subsets of true clauses, (ii) **intra-repo cross-question constraint propagation** when multiple questions from the same repository appear in one batch, (iii) **batch answer-key uniformity (`3A/3B/3C/3D`) constraint solving**, and (iv) **arithmetic ratio checking & pretraining literature recall** (e.g., checking `335 / 432,000 = 0.0775%` and `$0.205012 / $2.00 = 10.25%` on `MCQ-P10`).
2. **Tag-Stripped Plain-Prose (`arm3`) vs. Full Compiled `v2.1` (`arm4`) — Same Accuracy, `-37.4%` Fewer Tool Calls & `-47.3%` Fewer Output Tokens**:
   Stripping all YAML frontmatter, Dual-Zone tags, `debates/`, and `ontology.json` (`arm3`) preserves `100.0%` plain-English accuracy—confirming that `v2.1`'s factual content lives in plain prose rather than schema tags—but forces the reader to perform **`179` vs. `112` knowledge tool calls (`+59.8%`)** and spend **`90,255` vs. `47,523` output/thinking tokens (`+89.9%`)** compared with full compiled `OpenLLMWiki v2.1` (`arm4`).
3. **Complementary Role Alongside Open-Ended Generative & Deterministic Ontology Benchmarks (`benchmarks/public-10q/`)**:
   Because 4-option recognition MCQs hand the solver four pre-written candidate tuples, they saturate for `50k+`-token frontier reasoners. Use `benchmarks/mcq-public-12q/` as an **abstention-free, zero-jargon non-regression and query-efficiency benchmark**, alongside `benchmarks/public-10q/` for **unprompted false-assertion suppression** (where counterexamples are *not* supplied inside multiple-choice options) and **`<120 ms` `0`-LLM-token deterministic graph withdrawal** (`bin/query-ontology.mjs withdraw`).
