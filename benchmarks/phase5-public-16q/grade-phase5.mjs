#!/usr/bin/env node
// grade-phase5.mjs — deterministic grader for the Phase 5 N=64 benchmark (single_8way + multi_6way).
//
// Usage:
//   node grade-phase5.mjs --rubric phase5-64q-full-rubric.json --responses <file|dir> [<file|dir> ...]
//        [--subset all|public|private|full_corpus] [--ids PM5-P01,PM5-P02] [--out report.json] [--md report.md] [--lenient]
//   node grade-phase5.mjs --self-test
//
// Response file (one arm per file), any of:
//   { "arm": "arm0_no_kb", "answers": { "PM5-P01": "C", "PM5-P03": ["B","D"] } }
//   { "arm": "...", "responses": [ { "id": "PM5-P01", "answer": "C" }, ... ] }     (answer | choice | choices | selected)
//   A multi answer may also be a string "B,D" / "BD". Letters are case-insensitive.
// 0% abstention is enforced: a missing or invalid answer for any in-scope item aborts with exit 3
// (use --lenient to grade it as wrong and report the abstention rate instead).
//
// Primary score: single = exact letter; multi = exact set match (0/1). Secondary (multi): statement-level F1,
// Jaccard, and 6-way per-statement accuracy. Stats: Wilson 95% CI, exact one-sided binomial p vs combined chance,
// exact Poisson-binomial p vs per-item chance, 10,000-trial Monte Carlo random baseline (seed 20270103),
// pairwise exact two-sided McNemar p across all arms.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SEED = 20270103;
export const MC_TRIALS = 10000;
const S_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const M_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
export const CHANCE = { single_8way: 1 / 8, multi_6way: 1 / 62 };

// ---------- deterministic PRNG ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- statistics ----------
export function wilson(k, n, z = 1.959963984540054) {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
function logChoose(n, k) {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}
// P(X >= k), X ~ Binomial(n, p)
export function binomUpper(k, n, p) {
  if (k <= 0) return 1;
  if (k > n) return 0;
  let s = 0;
  for (let i = k; i <= n; i++) s += Math.exp(logChoose(n, i) + i * Math.log(p) + (n - i) * Math.log1p(-p));
  return Math.min(1, s);
}
// P(X >= k), X = sum of independent Bernoulli(p_i)
export function poissonBinomUpper(k, ps) {
  let dist = [1];
  for (const p of ps) {
    const nd = new Array(dist.length + 1).fill(0);
    for (let j = 0; j < dist.length; j++) { nd[j] += dist[j] * (1 - p); nd[j + 1] += dist[j] * p; }
    dist = nd;
  }
  let s = 0;
  for (let j = Math.max(0, k); j < dist.length; j++) s += dist[j];
  return Math.min(1, s);
}
// exact two-sided McNemar on discordant counts b, c
export function mcnemarExact(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let s = 0;
  for (let i = 0; i <= k; i++) s += Math.exp(logChoose(n, i) - n * Math.LN2);
  return Math.min(1, 2 * s);
}

// ---------- answer normalisation ----------
export function normAnswer(item, raw) {
  if (raw == null) return { ok: false, why: 'missing' };
  if (item.question_type === 'single_8way') {
    let s = Array.isArray(raw) ? (raw.length === 1 ? raw[0] : null) : raw;
    if (typeof s !== 'string') return { ok: false, why: 'single answer must be one letter' };
    s = s.trim().toUpperCase().replace(/^\(?([A-H])\)?\.?$/, '$1');
    if (!S_LETTERS.includes(s)) return { ok: false, why: `invalid single letter "${raw}"` };
    return { ok: true, value: s };
  }
  let arr;
  if (Array.isArray(raw)) arr = raw.map((x) => String(x).trim().toUpperCase());
  else if (typeof raw === 'string') arr = raw.toUpperCase().replace(/[^A-Z]/g, '').split('');
  else return { ok: false, why: 'multi answer must be array or string' };
  if (arr.some((x) => !M_LETTERS.includes(x))) return { ok: false, why: `invalid multi letters "${raw}"` };
  const set = [...new Set(arr)].sort();
  if (set.length !== arr.length) return { ok: false, why: 'duplicate letters' };
  if (set.length < 1 || set.length > 5) return { ok: false, why: `multi answer must select 1..5 letters (got ${set.length})` };
  return { ok: true, value: set };
}

export function scoreItem(item, value) {
  if (item.question_type === 'single_8way') return { correct: value === item.correct ? 1 : 0 };
  const gold = new Set(item.correct_choices);
  const pred = new Set(value);
  let tp = 0;
  for (const x of pred) if (gold.has(x)) tp++;
  const prec = pred.size ? tp / pred.size : 0;
  const rec = gold.size ? tp / gold.size : 0;
  const f1 = prec + rec ? (2 * prec * rec) / (prec + rec) : 0;
  const union = new Set([...gold, ...pred]).size;
  const jaccard = union ? tp / union : 0;
  let stmtAcc = 0;
  for (const L of M_LETTERS) if (gold.has(L) === pred.has(L)) stmtAcc++;
  const exact = tp === gold.size && pred.size === gold.size ? 1 : 0;
  return { correct: exact, f1, jaccard, statement_accuracy: stmtAcc / 6 };
}

export function loadResponses(p) {
  const out = [];
  const st = fs.statSync(p);
  const files = st.isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(p, f)) : [p];
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
    const arms = Array.isArray(j) ? j : [j];
    for (const a of arms) {
      const answers = {};
      if (a.answers && typeof a.answers === 'object') Object.assign(answers, a.answers);
      if (Array.isArray(a.responses)) for (const r of a.responses) answers[r.id] = r.answer ?? r.choice ?? r.choices ?? r.selected;
      out.push({ arm: a.arm || path.basename(f, '.json'), answers, source: f });
    }
  }
  return out;
}

export function monteCarlo(items, trials = MC_TRIALS, seed = SEED) {
  const rnd = mulberry32(seed);
  const scores = new Array(trials);
  for (let t = 0; t < trials; t++) {
    let s = 0;
    for (const it of items) {
      if (it.question_type === 'single_8way') {
        if (S_LETTERS[Math.floor(rnd() * 8)] === it.correct) s++;
      } else {
        const mask = 1 + Math.floor(rnd() * 62); // uniform over 62 non-empty proper subsets of {A..F}
        const pick = M_LETTERS.filter((_, i) => mask & (1 << i));
        if (scoreItem(it, pick).correct) s++;
      }
    }
    scores[t] = s;
  }
  const sorted = [...scores].sort((a, b) => a - b);
  const mean = scores.reduce((a, b) => a + b, 0) / trials;
  const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / (trials - 1));
  const q = (x) => sorted[Math.min(trials - 1, Math.floor(x * trials))];
  return { trials, seed, mean, sd, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: sorted[trials - 1], scores };
}

export function gradeArms(rubric, arms, opts = {}) {
  let items = rubric.items;
  if (opts.subset === 'public') items = items.filter((i) => i.visibility === 'public');
  else if (opts.subset === 'private') items = items.filter((i) => i.visibility === 'private');
  else if (opts.subset === 'full_corpus') items = items.filter((i) => i.full_corpus_subset === true);
  if (opts.ids) items = items.filter((i) => opts.ids.includes(i.id));
  const n = items.length;
  const ps = items.map((i) => CHANCE[i.question_type]);
  const p0 = ps.reduce((a, b) => a + b, 0) / n;
  const mc = monteCarlo(items, opts.trials || MC_TRIALS, SEED);
  const problems = [];
  const results = [];
  for (const arm of arms) {
    const per = {};
    let abst = 0;
    for (const it of items) {
      const na = normAnswer(it, arm.answers[it.id]);
      if (!na.ok) { abst++; problems.push(`${arm.arm} ${it.id}: ${na.why}`); per[it.id] = { correct: 0, abstained: true, ...(it.question_type === 'multi_6way' ? { f1: 0, jaccard: 0, statement_accuracy: 0 } : {}) }; continue; }
      per[it.id] = { answer: na.value, ...scoreItem(it, na.value) };
    }
    const k = items.reduce((s, it) => s + per[it.id].correct, 0);
    const group = (pred) => {
      const g = items.filter(pred);
      const kk = g.reduce((s, it) => s + per[it.id].correct, 0);
      return { n: g.length, correct: kk, accuracy: g.length ? kk / g.length : null };
    };
    const multis = items.filter((i) => i.question_type === 'multi_6way');
    const mean = (f) => (multis.length ? multis.reduce((s, it) => s + per[it.id][f], 0) / multis.length : null);
    results.push({
      arm: arm.arm, n, correct: k, accuracy: k / n, wilson95: wilson(k, n),
      abstentions: abst, abstention_rate: abst / n,
      binom_p_vs_combined_chance: binomUpper(k, n, p0),
      poisson_binom_p_vs_item_chance: poissonBinomUpper(k, ps),
      mc_empirical_p: mc.scores.filter((s) => s >= k).length / mc.trials,
      by_type: { single_8way: group((i) => i.question_type === 'single_8way'), multi_6way: group((i) => i.question_type === 'multi_6way') },
      by_category: { cross_file_or_v1_conflict: group((i) => i.category === 'cross_file_or_v1_conflict'), fine_grained_anchor_or_code: group((i) => i.category === 'fine_grained_anchor_or_code') },
      by_visibility: { public: group((i) => i.visibility === 'public'), private: group((i) => i.visibility === 'private') },
      full_corpus_subset: group((i) => i.full_corpus_subset === true),
      multi_secondary: { mean_f1: mean('f1'), mean_jaccard: mean('jaccard'), mean_statement_accuracy: mean('statement_accuracy') },
      per_item: per,
    });
  }
  const mcnemar = [];
  for (let a = 0; a < results.length; a++) for (let b = a + 1; b < results.length; b++) {
    let b10 = 0;
    let b01 = 0;
    for (const it of items) {
      const x = results[a].per_item[it.id].correct;
      const y = results[b].per_item[it.id].correct;
      if (x && !y) b10++;
      if (!x && y) b01++;
    }
    mcnemar.push({ arm_a: results[a].arm, arm_b: results[b].arm, a_only: b10, b_only: b01, p_exact_two_sided: mcnemarExact(b10, b01) });
  }
  const { scores, ...mcSummary } = mc;
  return {
    n_items: n, subset: opts.subset || 'all', combined_random_chance: p0,
    expected_random_correct: ps.reduce((a, b) => a + b, 0),
    monte_carlo_random_baseline: mcSummary, arms: results, mcnemar, problems,
  };
}

export function toMarkdown(rep) {
  const pct = (x) => (x == null ? '-' : (100 * x).toFixed(2) + '%');
  const fp = (x) => (x < 1e-4 ? x.toExponential(2) : x.toFixed(4));
  let s = `# Phase 5 grade (${rep.subset}, N=${rep.n_items})\n\nCombined random chance ${pct(rep.combined_random_chance)}; Monte Carlo (${rep.monte_carlo_random_baseline.trials} trials, seed ${SEED}) mean ${rep.monte_carlo_random_baseline.mean.toFixed(3)}, p95 ${rep.monte_carlo_random_baseline.p95}, p99 ${rep.monte_carlo_random_baseline.p99}.\n\n`;
  s += '| Arm | Correct | Acc | Wilson 95% | single | multi | conflict | anchor | multi F1 | multi Jaccard | abst | p(binom) | p(PB) |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
  for (const r of rep.arms) {
    s += `| ${r.arm} | ${r.correct}/${r.n} | ${pct(r.accuracy)} | ${pct(r.wilson95[0])}–${pct(r.wilson95[1])} | ${r.by_type.single_8way.correct}/${r.by_type.single_8way.n} | ${r.by_type.multi_6way.correct}/${r.by_type.multi_6way.n} | ${r.by_category.cross_file_or_v1_conflict.correct}/${r.by_category.cross_file_or_v1_conflict.n} | ${r.by_category.fine_grained_anchor_or_code.correct}/${r.by_category.fine_grained_anchor_or_code.n} | ${r.multi_secondary.mean_f1 == null ? '-' : r.multi_secondary.mean_f1.toFixed(3)} | ${r.multi_secondary.mean_jaccard == null ? '-' : r.multi_secondary.mean_jaccard.toFixed(3)} | ${r.abstentions} | ${fp(r.binom_p_vs_combined_chance)} | ${fp(r.poisson_binom_p_vs_item_chance)} |\n`;
  }
  s += '\n| Arm A | Arm B | A-only | B-only | McNemar exact p |\n|---|---|---|---|---|\n';
  for (const m of rep.mcnemar) s += `| ${m.arm_a} | ${m.arm_b} | ${m.a_only} | ${m.b_only} | ${fp(m.p_exact_two_sided)} |\n`;
  return s;
}

// ---------- self-test ----------
function selfTest() {
  let fails = 0;
  const ok = (cond, name) => { if (!cond) { fails++; console.error(`[self-test] FAIL ${name}`); } else console.log(`[self-test] ok   ${name}`); };
  const near = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol;
  // statistics against closed-form references
  ok(mcnemarExact(5, 0) === 0.0625, 'McNemar exact b=5,c=0 -> 0.0625');
  ok(near(mcnemarExact(10, 2), 158 / 4096, 1e-12), 'McNemar exact b=10,c=2 -> 158/4096');
  ok(mcnemarExact(4, 4) === 1 && mcnemarExact(0, 0) === 1, 'McNemar exact symmetric -> 1');
  ok(near(binomUpper(16, 16, 0.5), 1 / 65536, 1e-15), 'binomial P(X>=16|16,0.5)');
  ok(near(binomUpper(1, 3, 0.5), 7 / 8, 1e-12), 'binomial P(X>=1|3,0.5)');
  ok(near(poissonBinomUpper(5, new Array(12).fill(0.3)), binomUpper(5, 12, 0.3), 1e-12), 'Poisson-binomial == binomial for equal p');
  ok(near(poissonBinomUpper(1, [0.5, 0.25]), 1 - 0.5 * 0.75, 1e-12), 'Poisson-binomial heterogeneous');
  const w = wilson(11, 16);
  ok(near(w[0], 0.44405, 2e-4) && near(w[1], 0.85837, 2e-4), `Wilson 11/16 -> [${w[0].toFixed(5)}, ${w[1].toFixed(5)}]`);
  ok(wilson(0, 10)[0] === 0 && near(wilson(10, 10)[1], 1, 1e-12), 'Wilson edge cases');
  const r1 = mulberry32(SEED);
  const r2 = mulberry32(SEED);
  ok(r1() === r2() && r1() === r2(), 'PRNG deterministic');
  // synthetic rubric
  const rub = { items: [
    { id: 'T1', question_type: 'single_8way', correct: 'C', category: 'cross_file_or_v1_conflict', visibility: 'public', full_corpus_subset: true },
    { id: 'T2', question_type: 'single_8way', correct: 'H', category: 'fine_grained_anchor_or_code', visibility: 'private', full_corpus_subset: false },
    { id: 'T3', question_type: 'multi_6way', correct_choices: ['B', 'D', 'E'], category: 'cross_file_or_v1_conflict', visibility: 'private', full_corpus_subset: true },
    { id: 'T4', question_type: 'multi_6way', correct_choices: ['A', 'F'], category: 'fine_grained_anchor_or_code', visibility: 'public', full_corpus_subset: false },
  ] };
  const perfect = { arm: 'perfect', answers: { T1: 'C', T2: 'h', T3: ['E', 'B', 'D'], T4: 'A,F' } };
  const partial = { arm: 'partial', answers: { T1: 'C', T2: 'A', T3: ['B', 'D'], T4: ['A', 'F'] } };
  const rep = gradeArms(rub, [perfect, partial], { trials: 2000 });
  ok(rep.arms[0].correct === 4 && rep.arms[0].accuracy === 1, 'perfect arm 4/4 (case/format-insensitive)');
  ok(rep.arms[1].correct === 2, 'partial arm 2/4 (subset answer is not an exact set match)');
  ok(near(rep.arms[1].per_item.T3.f1, 0.8, 1e-12) && near(rep.arms[1].per_item.T3.jaccard, 2 / 3, 1e-12), 'multi F1=0.8, Jaccard=2/3 for {B,D} vs {B,D,E}');
  ok(near(rep.arms[1].per_item.T3.statement_accuracy, 5 / 6, 1e-12), 'multi per-statement accuracy 5/6');
  ok(rep.mcnemar.length === 1 && rep.mcnemar[0].a_only === 2 && rep.mcnemar[0].b_only === 0 && rep.mcnemar[0].p_exact_two_sided === 0.5, 'McNemar pairing perfect vs partial');
  ok(rep.problems.length === 0 && rep.arms.every((a) => a.abstentions === 0), 'no abstentions');
  const bad = gradeArms(rub, [{ arm: 'abstain', answers: { T1: 'C', T2: 'Z', T3: [], T4: ['A', 'B', 'C', 'D', 'E', 'F'] } }], { trials: 100 });
  ok(bad.arms[0].abstentions === 3 && bad.problems.length === 3, 'invalid/empty/all-six answers counted as abstentions');
  const gfc = gradeArms(rub, [perfect], { subset: 'full_corpus', trials: 100 });
  ok(gfc.n_items === 2, 'full_corpus subset filter');
  // Monte Carlo baseline on a 32+32 design
  const big = { items: [] };
  for (let i = 0; i < 32; i++) big.items.push({ id: `S${i}`, question_type: 'single_8way', correct: S_LETTERS[i % 8] });
  for (let i = 0; i < 32; i++) big.items.push({ id: `M${i}`, question_type: 'multi_6way', correct_choices: ['A', 'C', 'E'].slice(0, 2 + (i % 2)) });
  const mc = monteCarlo(big.items);
  const mc2 = monteCarlo(big.items);
  const expect = 32 / 8 + 32 / 62;
  ok(Math.abs(mc.mean - expect) < 0.08, `Monte Carlo mean ${mc.mean.toFixed(3)} ~ ${expect.toFixed(3)} (10,000 trials)`);
  ok(mc.mean === mc2.mean && mc.p95 === mc2.p95, 'Monte Carlo deterministic under seed 20270103');
  ok(near(32 / 64 * (1 / 8) + 32 / 64 * (1 / 62), 0.0705645, 1e-6), 'combined chance 7.06%');
  // real rubric, if present: gold arm must score 100%
  const here = path.dirname(fileURLToPath(import.meta.url));
  const rp = path.join(here, 'phase5-64q-full-rubric.json');
  if (fs.existsSync(rp)) {
    const real = JSON.parse(fs.readFileSync(rp, 'utf8'));
    const gold = { arm: 'gold', answers: Object.fromEntries(real.items.map((i) => [i.id, i.question_type === 'single_8way' ? i.correct : i.correct_choices])) };
    const allA = { arm: 'all_A', answers: Object.fromEntries(real.items.map((i) => [i.id, i.question_type === 'single_8way' ? 'A' : ['A']])) };
    const rr = gradeArms(real, [gold, allA]);
    ok(rr.n_items === 64 && rr.arms[0].correct === 64, 'real rubric: gold arm 64/64');
    ok(rr.arms[1].correct < 20, `real rubric: constant-A arm ${rr.arms[1].correct}/64 (no letter bias exploit)`);
    ok(Math.abs(rr.monte_carlo_random_baseline.mean - (4 + 32 / 62)) < 0.08, `real rubric: MC random mean ${rr.monte_carlo_random_baseline.mean.toFixed(3)}`);
    console.log(`[self-test] real rubric MC random baseline: mean ${rr.monte_carlo_random_baseline.mean.toFixed(3)}, p95 ${rr.monte_carlo_random_baseline.p95}, p99 ${rr.monte_carlo_random_baseline.p99}`);
  } else console.log('[self-test] (real rubric not found; skipped real-rubric checks)');
  console.log(fails ? `[self-test] ${fails} FAILURE(S)` : '[self-test] all checks passed');
  return fails ? 1 : 0;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) process.exit(selfTest());
  const get = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const rubricPath = get('--rubric');
  const ri = args.indexOf('--responses');
  if (!rubricPath || ri < 0) { console.error('usage: grade-phase5.mjs --rubric <rubric.json> --responses <file|dir> [...] [--subset all|public|private|full_corpus] [--out r.json] [--md r.md] [--lenient]'); process.exit(2); }
  const respPaths = [];
  for (let i = ri + 1; i < args.length && !args[i].startsWith('--'); i++) respPaths.push(args[i]);
  const rubric = JSON.parse(fs.readFileSync(rubricPath, 'utf8').replace(/^\uFEFF/, ''));
  const arms = respPaths.flatMap(loadResponses);
  const ids = get('--ids');
  const rep = gradeArms(rubric, arms, { subset: get('--subset') || 'all', ids: ids ? ids.split(',') : null });
  const out = get('--out');
  const md = get('--md');
  if (out) fs.writeFileSync(out, JSON.stringify(rep, null, 2) + '\n', 'utf8');
  if (md) fs.writeFileSync(md, toMarkdown(rep), 'utf8');
  console.log(toMarkdown(rep));
  if (rep.problems.length && !args.includes('--lenient')) {
    console.error(`ABSTENTION/INVALID (${rep.problems.length}) — 0% abstention required:\n  ` + rep.problems.join('\n  '));
    process.exit(3);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
