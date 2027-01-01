# OpenLLMWiki v2.2 — Public 8-Question Stateless Single-Item Equal-Budget (`<= 750` Tok) Atomic MCQ Suite (`benchmarks/mcq-atomic-public-8q/`)

Zero-npm-dependency Node.js (`v22+`) evaluation suite, anti-cracking psychometric verifier, equal-budget prompt-only `0`-LLM `BM25` prompt builder, and stateless single-item response bundles across **4 public OpenLLMWiki repositories** (`2` questions per repository = `2` `arbitrary_lookup` controls + `6` `counter_intuitive_or_v1_conflict` hard items; `0%` abstention allowed):

1. [`yhyu13/YuHang-OpenLLMWiki`](https://github.com/yhyu13/YuHang-OpenLLMWiki) (`AMCQ-P01`..`AMCQ-P02`)
2. [`yhyu13/YuHang-GameAI-to-Agent-OpenLLMWiki`](https://github.com/yhyu13/YuHang-GameAI-to-Agent-OpenLLMWiki) (`AMCQ-P03`..`AMCQ-P04`)
3. [`yhyu13/YuHang-Duolingo-AI-OpenLLMWiki`](https://github.com/yhyu13/YuHang-Duolingo-AI-OpenLLMWiki) (`AMCQ-P05`..`AMCQ-P06`)
4. [`yhyu13/thousand-agent-sim-wiki`](https://github.com/yhyu13/thousand-agent-sim-wiki) (`AMCQ-P07`..`AMCQ-P08`)

> **Why Both `benchmarks/mcq-public-12q/` (Phase 4A) and `benchmarks/mcq-atomic-public-8q/` (Phase 4B) Are Preserved Together:**
> In Phase 4A (`benchmarks/mcq-public-12q/`), presenting 24 length- and tone-balanced 4-option multi-clause MCQs in a single batch with a `6A/6B/6C/6D` uniform answer key allowed a frontier reasoning model (`gemini-4-carbon-high`) to score `100.0%` closed-book (`0` repository files) by spending `54,751` thinking tokens on **Mastermind sub-clause intersection, intra-repo cross-question constraint propagation, batch answer-key quota counting, stem polarity cues, and self-checkable arithmetic**. Phase 4B (`benchmarks/mcq-atomic-public-8q/`) eliminates **all** of those shortcuts AND replaces manual 112-file browsing with **equal-budget (`<= 750` `cl100k_base` tok/item) prompt-only `0`-LLM `BM25` retrieval** across all knowledge layers.

---

## 1. Quick Reproduction Commands

Run from the repository root with Node.js `v22+` (zero `npm install` required):

```bash
# 1. Verify all 4 Anti-Cracking Laws (<=15 words/option, 2x2 0-bit factorial / 1D atomic scale, 0 polarity cues, 0 jargon)
node benchmarks/mcq-atomic-public-8q/verify-atomic-mcq.mjs --self-test

# 2. Verify forced-choice grader, 10,000-trial Monte Carlo baseline, McNemar tests, and lock tamper detection
node benchmarks/mcq-atomic-public-8q/grade-atomic-mcq.mjs --self-test

# 3. Re-grade all 5 recorded stateless single-question public-8q response bundles against LOCK-phase4b-atomic-mcq.sha256
node benchmarks/mcq-atomic-public-8q/grade-atomic-mcq.mjs --reproduce

# 4. Verify the equal-budget (<= 750 token) prompt-only Okapi BM25 retriever
node benchmarks/mcq-atomic-public-8q/scripts/build-atomic-bm25-prompts.mjs --self-test
```

---

## 2. Four Mechanical Anti-Cracking Laws (`verify-atomic-mcq.mjs --self-test`)

1. **Law 1 — Short Single-Fact / `2x2` Crossed-Factorial Options (`<= 15` Words, `<= 110` Chars)**: Every option is `<= 15` words (`max_chars / min_chars <= 1.45`) and varies along either a single 1D empirical dimension or an exact `2x2` crossed-factorial grid (`50%/50%` per factor, giving `0` bits of information to column-wise Mastermind voting).
2. **Law 2 — Unconstrained IID SHA-256 Option Letters (`seed = 20270102`) + True Stateless 1-Question-Per-Call Execution**: No forced `2A/2B/2C/2D` quota, and every single item is evaluated in its own fresh, isolated single-turn conversation (`0` tool calls other than `finish`).
3. **Law 3 — Zero Pretraining Tells, Zero Self-Checkable Arithmetic, Zero Stem Polarity Giveaways**: Bans polarity cues (`"counterintuitive"`, `"surprising"`, `"unexpected"`, `"paradoxical"`, `"subtle bug"`), textbook domain mismatches, checkable division identities, and all `OpenLLMWiki` schema tokens.
4. **Law 4 — Prompt-Only Equal-Budget `0`-LLM `BM25` (`<= 750` `cl100k_base` Retrieved Tokens/Item)**: Queries Okapi BM25 (`k1 = 1.5, b = 0.75`, top-`3` chunks) strictly with `question.prompt` **only** (`options A..D` excluded from retrieval so distractors cannot leak keywords).

---

## 3. Public-8 & Full-16 Stateless Reproducible Scorecard (`--reproduce`)

| Condition | Retrieved `cl100k_base` Tok (Mean) | Public-8 (`/8`) | Public Hard (`/6`) | Full-16* (`/16`) | Full Hard* (`/12`) | Full-16 Output + Thinking Tok* | Full-16 Total Host Tok* |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `random_uniform_25pct` (`10k` MC, `seed=20270102`) | `0.0` | `2.0 / 8 (25.0%)` | `1.5 / 6 (25.0%)` | `4.01 / 16 (25.1%)` | `3.00 / 12 (25.0%)` | `0` | `0` |
| `arm0_stateless_no_kb` (Closed-Book Prior) | `0.0` | **`5 / 8 (62.5%)`** | `4 / 6 (66.7%)` | **`11 / 16 (68.8%)`** | `8 / 12 (66.7%)` | **`662,913` (`41.4k`/q!)** | **`1,035,508`** |
| `arm1_bm25_raw` (`BM25` on `raw/`) | `587.4` | **`7 / 8 (87.5%)`** | `5 / 6 (83.3%)` | **`15 / 16 (93.8%)`** | **`11 / 12 (91.7%)`** | `61,948` (`3.87k`/q) | `444,139` |
| `arm2_bm25_legacy_v1` (`BM25` on `Legacy-v1`, No `raw/`) | `578.4` | **`4 / 8 (50.0%)`** | **`2 / 6 (33.3%)`** | **`10 / 16 (62.5%)`** | **`6 / 12 (50.0%)`** | `49,806` (`3.11k`/q) | `431,976` |
| `arm3_bm25_v2_tag_stripped_prose` (`BM25` on `v2.1` Plain Prose, `0` Tags, No `raw/`) | `567.4` | **`6 / 8 (75.0%)`** | **`5 / 6 (83.3%)`** | **`13 / 16 (81.2%)`** | **`10 / 12 (83.3%)`** | **`37,888` (`2.37k`/q)** | **`419,734`** |
| `arm4_bm25_v2_full` (`BM25` on `v2.1` YAML + Cards + `ontology.json`, No `raw/`) | `603.1` | **`5 / 8 (62.5%)`** | `4 / 6 (66.7%)` | **`11 / 16 (68.8%)`** | `8 / 12 (66.7%)` | `42,717` (`2.67k`/q) | `425,980` |

*\*Full-16 metrics aggregate the 8 Public items (`AMCQ-P01..P08`) and 8 Private holdout items across 4 private repositories (`80` audited 1-question-per-call host transcripts on `gemini-4-carbon-high`, `0` non-`finish` tool calls).*

### Unvarnished Takeaways

1. **Broke the Phase 4A `100%` Batch-MCQ Bypass & Exposed a `662.9k`-Token Closed-Book Reasoning Tax**: Stateless 1Q evaluation with `2x2` `0`-bit crossed-factorial options dropped closed-book `arm0_stateless_no_kb` from `100.0%` (Phase 4A) to `62.5%` on Public-8 (`68.8%` Full-16), while forcing `17.5x` higher output thinking token spend (`662,913` vs. `37,888` on `arm3`).
2. **Standalone Compiled Wiki (`raw/` Withheld): `v2.1` Plain Prose (`83.3%` Hard) Beats `Legacy-v1` (`50.0%` Hard; `33.3%` Public Hard)**: Even with 100% of YAML frontmatter, status headers, and `ontology.json` stripped, `v2.1` plain prose (`arm3`) jumps `+33.3 pp` on Full-16 Hard/`v1`-Conflict items (`+50.0 pp` on Public-6 Hard items: `2/6 -> 5/6`, solving `AMCQ-P05`, `AMCQ-P06`, and `AMCQ-P08` where `Legacy-v1` failed)—proving gains come from 3-seat adversarial debate excavating factual scope boundaries and counterexamples in prose.
3. **Actionable Metadata-Density Rule (`arm3` `81.2%` vs. `arm4` `68.8%` Under `<= 750` Tokens)**: Inside a narrow `<= 750`-token lexical BM25 window, 64-hex-char SHA-256 `evidence_hashes`, YAML frontmatter, and `ontology.json` snippets occupy ~35–45% of the token cap (`AMCQ-P01`). Index **tag-stripped plain prose (`arm3`)** for narrow-window text RAG (`419.7k` total host tokens, lowest of all arms), and use **YAML + `ontology.json` (`arm4`)** for `<120 ms` `0`-token deterministic dependency/withdrawal queries and full-card navigation.
4. **Honest Boundary vs. Direct `raw/` `BM25` (`arm1` `93.8%` Full-16 / `87.5%` Public-8)**: When `raw/` is mounted and question prompts explicitly name target files/identifiers (`AMCQ-P03`, `AMCQ-P04`), direct `raw/` BM25 achieves the highest atomic lookup recall (`15/16`), while `v2.1` Plain Prose (`arm3`) beats `raw/` BM25 on cross-file benchmark synthesis (`AMCQ-P08`) at `-38.8%` fewer output reasoning tokens (`37.9k` vs. `61.9k`).
