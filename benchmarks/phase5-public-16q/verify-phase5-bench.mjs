#!/usr/bin/env node
// verify-phase5-bench.mjs — mechanical anti-shortcut verifier for the public 16-item Phase 5 benchmark.
// Usage:
//   node verify-phase5-bench.mjs [--no-sources]
//   node verify-phase5-bench.mjs --self-test
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SEED = 20270103;
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FILES = {
  pubRubric: 'phase5-public-16q-rubric.json',
  pubQ: 'phase5-public-16q-questions-only.json',
};
export const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const MULTI_INSTRUCTION = "Select ALL statements among A–F that are empirically verified in this repository's primary artifacts (between 1 and 5 statements are true; exact set match is required).";
export const SINGLE_INSTRUCTION = "Select the ONE option among A–H that is correct according to this repository's primary artifacts (exactly one option is correct).";
export const CAT = { c: 'cross_file_or_v1_conflict', a: 'fine_grained_anchor_or_code' };
export const CHANCE = { single_8way: 1 / 8, multi_6way: 1 / 62 };

export const PUBLIC_REPOS = [
  { slug: 'yuhang-openllmwiki', fc: 0, roots: ['yuhang-openllmwiki'] },
  { slug: 'yuhang-gameai-to-agent-openllmwiki', fc: 0, roots: ['yuhang-gameai-to-agent-openllmwiki'] },
  { slug: 'yuhang-duolingo-ai-openllmwiki', fc: 4, roots: ['yuhang-duolingo-ai-openllmwiki'] },
  { slug: 'thousand-agent-sim-wiki', fc: 4, roots: ['thousand-agent-sim-wiki'] },
];

const BANNED = ['truth core', 'ontology.json', 'do_not_assert', 'auxiliary', 'shacl', 'pro-forum', 'proforum',
  'counterintuitive', 'counter-intuitive', 'surprising', 'unexpected', 'paradoxical', 'ironically', 'contrary to expectation'];
const BANNED_RE = /openllmwiki\s*v2|legacy[- ]?v1|\bv1 wiki\b|\bv2\.[0-2]\b/i;
const Q_FIELDS = ['id', 'visibility', 'repo_slug', 'root_id', 'question_type', 'full_corpus_subset', 'prompt', 'instruction', 'options'];
const ANSWER_LEAK_KEYS = ['correct', 'correct_choices', 'option_factors', 'factors', 'statement_truth', 'statement_traps', 'statement_source_index', 'evidence', 'rationale', 'category'];

export const sha256hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
export const wordCount = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;
export const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
export function projectQ(item) {
  const o = {};
  for (const k of Q_FIELDS) o[k] = item[k];
  return o;
}

export function verifyBundle(rubric, qonly) {
  const errs = [];
  const fail = (m) => errs.push(m);

  if (!Array.isArray(rubric.items) || rubric.items.length !== 16) fail(`expected 16 items, got ${rubric.items?.length}`);
  if (!Array.isArray(qonly.items) || qonly.items.length !== 16) fail(`expected 16 qonly items, got ${qonly.items?.length}`);
  if (errs.length) return errs;

  const expectedIds = Array.from({ length: 16 }, (_, i) => `PM5-P${String(i + 1).padStart(2, '0')}`);
  for (let i = 0; i < 16; i++) {
    if (rubric.items[i].id !== expectedIds[i]) fail(`item[${i}] id=${rubric.items[i].id} expected ${expectedIds[i]}`);
    if (qonly.items[i].id !== expectedIds[i]) fail(`qonly[${i}] id=${qonly.items[i].id} expected ${expectedIds[i]}`);
  }

  for (let i = 0; i < rubric.items.length; i++) {
    const it = rubric.items[i];
    const qi = qonly.items[i];
    if (it.visibility !== 'public') fail(`${it.id}: visibility must be public`);
    const repo = PUBLIC_REPOS.find((r) => r.slug === it.repo_slug);
    if (!repo) fail(`${it.id}: unexpected repo_slug ${it.repo_slug}`);
    else if (!repo.roots.includes(it.root_id)) fail(`${it.id}: unexpected root_id ${it.root_id}`);

    const projected = projectQ(it);
    if (JSON.stringify(projected) !== JSON.stringify(qi)) fail(`${it.id}: questions-only projection mismatch`);
    for (const k of ANSWER_LEAK_KEYS) {
      if (Object.prototype.hasOwnProperty.call(qi, k)) fail(`${it.id}: qonly leaks key ${k}`);
    }

    const texts = [it.prompt, ...Object.values(it.options || {})];
    for (const t of texts) {
      const low = String(t).toLowerCase();
      for (const b of BANNED) if (low.includes(b)) fail(`${it.id}: banned token "${b}"`);
      if (BANNED_RE.test(t)) fail(`${it.id}: banned version token`);
    }

    if (it.question_type === 'single_8way') {
      if (it.instruction !== SINGLE_INSTRUCTION) fail(`${it.id}: wrong single instruction`);
      if (!LETTERS.includes(it.correct)) fail(`${it.id}: invalid correct letter ${it.correct}`);
      if (!Array.isArray(it.factors) || it.factors.length !== 3) fail(`${it.id}: single_8way needs 3 factors`);
      const opts = LETTERS.map((L) => it.options?.[L]).filter(Boolean);
      if (opts.length !== 8) fail(`${it.id}: single_8way needs 8 options A..H`);
      for (const o of opts) if (wordCount(o) > 22) fail(`${it.id}: option > 22 words`);
      const lens = opts.map((o) => o.length);
      if (Math.max(...lens) / Math.min(...lens) > 1.35) fail(`${it.id}: option length ratio > 1.35`);
    } else if (it.question_type === 'multi_6way') {
      if (it.instruction !== MULTI_INSTRUCTION) fail(`${it.id}: wrong multi instruction`);
      if (!Array.isArray(it.correct_choices) || it.correct_choices.length < 1 || it.correct_choices.length > 5) {
        fail(`${it.id}: multi_6way correct_choices count out of 1..5`);
      }
      const opts = LETTERS.slice(0, 6).map((L) => it.options?.[L]).filter(Boolean);
      if (opts.length !== 6) fail(`${it.id}: multi_6way needs 6 options A..F`);
      for (const o of opts) if (wordCount(o) > 35) fail(`${it.id}: statement > 35 words`);
    } else {
      fail(`${it.id}: unknown question_type ${it.question_type}`);
    }
  }
  return errs;
}

function runSelfTest(rubric, qonly) {
  const baseErrs = verifyBundle(rubric, qonly);
  if (baseErrs.length) throw new Error(`Pristine bundle failed: ${baseErrs.join('; ')}`);

  const mutations = [
    ['wrong_visibility', (r) => { r.items[0].visibility = 'private'; }],
    ['banned_jargon', (r) => { r.items[0].prompt += ' truth core'; }],
    ['banned_polarity', (r) => { r.items[0].prompt += ' surprising'; }],
    ['qonly_answer_leak', (_, q) => { q.items[0].correct = 'A'; }],
    ['private_repo_slug', (r) => { r.items[0].repo_slug = 'private-repo'; }],
    ['bad_multi_count', (r) => { const m = r.items.find((x) => x.question_type === 'multi_6way'); m.correct_choices = []; }],
  ];
  for (const [name, mutate] of mutations) {
    const r2 = JSON.parse(JSON.stringify(rubric));
    const q2 = JSON.parse(JSON.stringify(qonly));
    mutate(r2, q2);
    const e = verifyBundle(r2, q2);
    if (!e.length) throw new Error(`Self-test mutation NOT killed: ${name}`);
  }
  console.log(JSON.stringify({ self_test: 'PASS', faults_killed: mutations.length, items: rubric.items.length }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rubric = JSON.parse(fs.readFileSync(path.join(HERE, FILES.pubRubric), 'utf8'));
  const qonly = JSON.parse(fs.readFileSync(path.join(HERE, FILES.pubQ), 'utf8'));
  if (process.argv.includes('--self-test')) {
    runSelfTest(rubric, qonly);
  } else {
    const errs = verifyBundle(rubric, qonly);
    if (errs.length) {
      console.error(errs.join('\n'));
      process.exit(1);
    }
    console.log(JSON.stringify({ ok: true, items: rubric.items.length, seed: SEED }, null, 2));
  }
}
