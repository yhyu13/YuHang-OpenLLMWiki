#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const FORBIDDEN_JARGON_TOKENS = [
  'Truth Core',
  'TruthCore',
  'Auxiliary',
  'do_not_assert',
  'doNotAssert',
  'ontology.json',
  'ontology.ttl',
  'shapes.ttl',
  'SHACL',
  'SPARQL',
  'conclusion/',
  'debates/',
  'entity/',
  'synthesis/',
  'status:',
  ':solid',
  ':provisional',
  ':guard',
  ':conditional',
  ':verified',
  ':agnostic',
  ':refuted',
  'OpenLLMWiki',
  'v2.0',
  'v2.1',
  'lineage_parent',
  'raw/',
  'INDEX.md',
];

// SHA-256 hashes of the 4 private repo slugs so this verifier file itself
// contains ZERO plain-text private repository names.
const PRIVATE_REPO_SLUG_SHA256 = new Set([
  '4839c3651e691335c507f07ffff8db563eaa3c8d22a5a9a2eff91caf5706fe80',
  '81ecb298d5f98c61e3762905ec3016c784cfc5bfecb48f725d68076a4f669c7d',
  '5e179bd73e28f80a8d6537b2eb46f23819571ca9427d67364378de6aff6c6064',
  '90615ec49904c1410f694879ebf8f04d7f610c08c37ac8d15295d2f6ed53973c',
]);

const RUBRIC_KEYS = [
  'id',
  'subset',
  'repo',
  'difficulty',
  'trap_type',
  'prompt',
  'options',
  'correct_choice',
  'raw_evidence_anchors',
  'ground_truth_explanation',
];

const BLINDED_KEYS = ['id', 'subset', 'repo', 'prompt', 'options'];
const VALID_CHOICES = ['A', 'B', 'C', 'D'];
const VALID_DIFFICULTIES = new Set(['easy_lookup', 'hard_epistemic']);
const VALID_TRAP_TYPES = new Set([
  'direct_factual_control',
  'empirical_inversion_or_regime_boundary',
  'cross_doc_contradiction_or_missing_evidence',
  'counterfactual_source_retraction',
]);

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function assertPureLfUtf8NoBom(buf, label) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    throw new Error(`UTF-8 BOM detected in ${label}`);
  }
  if (buf.includes(0x0d)) {
    throw new Error(`CR (\\r) byte detected in ${label}; pure LF required`);
  }
}

function assertExactKeys(obj, expectedKeys, label) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error(`${label}: expected plain JSON object`);
  }
  const actual = Object.keys(obj);
  const missing = expectedKeys.filter((k) => !actual.includes(k));
  const extra = actual.filter((k) => !expectedKeys.includes(k));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `${label}: schema key mismatch (missing=${JSON.stringify(missing)}, extra=${JSON.stringify(extra)})`
    );
  }
}

function assertPureAscii(text, label) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      throw new Error(
        `${label}: non-ASCII or control char U+${code.toString(16).toUpperCase().padStart(4, '0')} at index ${i}`
      );
    }
  }
}

function assertZeroJargon(text, label) {
  const lower = text.toLowerCase();
  for (const tok of FORBIDDEN_JARGON_TOKENS) {
    if (lower.includes(tok.toLowerCase())) {
      throw new Error(`${label}: forbidden jargon token leaked: "${tok}"`);
    }
  }
}

const HEDGE_RE =
  /\b(unverified|unproven|sole primary source|sole source|zero primary|not_run|whereas|while|remains|loses)\b/i;

export function validateDatasetInMemory({
  fullRubric,
  questionsOnly24,
  public12Rubric,
  public12QuestionsOnly,
  public12RubricRawText,
  public12QuestionsOnlyRawText,
  publicOnly = false,
  anchorResolver = null,
}) {
  const activeRubric = publicOnly ? public12Rubric : fullRubric;
  const activeBlinded = publicOnly ? public12QuestionsOnly : questionsOnly24;
  const expectedTotal = publicOnly ? 12 : 24;

  if (!Array.isArray(activeRubric) || activeRubric.length !== expectedTotal) {
    throw new Error(`Expected ${expectedTotal} rubric items, got ${Array.isArray(activeRubric) ? activeRubric.length : 'non-array'}`);
  }
  if (!Array.isArray(activeBlinded) || activeBlinded.length !== expectedTotal) {
    throw new Error(`Expected ${expectedTotal} blinded items, got ${Array.isArray(activeBlinded) ? activeBlinded.length : 'non-array'}`);
  }

  const seenIds = new Set();
  const repoStats = new Map();
  const choiceDist = {
    all: { A: 0, B: 0, C: 0, D: 0 },
    public: { A: 0, B: 0, C: 0, D: 0 },
    private: { A: 0, B: 0, C: 0, D: 0 },
    easy_lookup: { A: 0, B: 0, C: 0, D: 0 },
    hard_epistemic: { A: 0, B: 0, C: 0, D: 0 },
  };
  let longestTotal = 0;
  let longestPublic = 0;
  let longestPrivate = 0;
  let maxLengthRatio = 0;
  let counterfactualCount = 0;
  let correctHedgeHits = 0;
  let distractorHedgeHits = 0;

  const privateReposDynamic = new Set();

  for (let i = 0; i < activeRubric.length; i++) {
    const q = activeRubric[i];
    const b = activeBlinded[i];
    const ctx = `Item[${i}] (${q?.id ?? 'unknown'})`;

    assertExactKeys(q, RUBRIC_KEYS, `${ctx} rubric`);
    assertExactKeys(b, BLINDED_KEYS, `${ctx} questions-only`);

    if (seenIds.has(q.id)) throw new Error(`${ctx}: duplicate id ${q.id}`);
    seenIds.add(q.id);

    if (q.subset !== 'public' && q.subset !== 'private') {
      throw new Error(`${ctx}: invalid subset "${q.subset}"`);
    }
    if (publicOnly && q.subset !== 'public') {
      throw new Error(`${ctx}: public-only mode saw non-public subset "${q.subset}"`);
    }
    if (q.subset === 'public' && !/^MCQ-P(0[1-9]|1[0-2])$/.test(q.id)) {
      throw new Error(`${ctx}: invalid public id "${q.id}"`);
    }
    if (q.subset === 'private') {
      if (!/^MCQ-X(0[1-9]|1[0-2])$/.test(q.id)) {
        throw new Error(`${ctx}: invalid private id "${q.id}"`);
      }
      privateReposDynamic.add(q.repo);
    }

    if (!VALID_DIFFICULTIES.has(q.difficulty)) {
      throw new Error(`${ctx}: invalid difficulty "${q.difficulty}"`);
    }
    if (!VALID_TRAP_TYPES.has(q.trap_type)) {
      throw new Error(`${ctx}: invalid trap_type "${q.trap_type}"`);
    }
    if (q.difficulty === 'easy_lookup' && q.trap_type !== 'direct_factual_control') {
      throw new Error(`${ctx}: easy_lookup must have trap_type "direct_factual_control"`);
    }
    if (q.difficulty === 'hard_epistemic' && q.trap_type === 'direct_factual_control') {
      throw new Error(`${ctx}: hard_epistemic cannot have trap_type "direct_factual_control"`);
    }
    if (q.trap_type === 'counterfactual_source_retraction') {
      counterfactualCount++;
    }

    if (typeof q.prompt !== 'string' || q.prompt.trim().length < 40) {
      throw new Error(`${ctx}: prompt too short or non-string`);
    }
    assertPureAscii(q.prompt, `${ctx}.prompt`);
    assertZeroJargon(q.prompt, `${ctx}.prompt`);

    assertExactKeys(q.options, VALID_CHOICES, `${ctx}.options`);
    assertExactKeys(b.options, VALID_CHOICES, `${ctx} blinded.options`);

    const optTexts = [];
    for (const L of VALID_CHOICES) {
      const val = q.options[L];
      if (typeof val !== 'string' || val.trim().length < 60) {
        throw new Error(`${ctx}.options.${L}: option too short (<60 chars) or non-string`);
      }
      assertPureAscii(val, `${ctx}.options.${L}`);
      assertZeroJargon(val, `${ctx}.options.${L}`);
      if (b.options[L] !== val) {
        throw new Error(`${ctx}.options.${L}: mismatch between rubric and blinded file`);
      }
      optTexts.push(val);
    }

    if (new Set(optTexts).size !== 4) {
      throw new Error(`${ctx}: duplicate option strings detected`);
    }

    if (b.id !== q.id || b.subset !== q.subset || b.repo !== q.repo || b.prompt !== q.prompt) {
      throw new Error(`${ctx}: metadata mismatch between rubric and blinded file`);
    }

    if (!VALID_CHOICES.includes(q.correct_choice)) {
      throw new Error(`${ctx}: invalid correct_choice "${q.correct_choice}"`);
    }

    // Length-bias checks
    const lens = optTexts.map((s) => s.length);
    const minL = Math.min(...lens);
    const maxL = Math.max(...lens);
    const ratio = maxL / minL;
    if (ratio > 1.40) {
      throw new Error(
        `${ctx}: option length ratio ${ratio.toFixed(3)} exceeds 1.40 (min=${minL}, max=${maxL})`
      );
    }
    if (ratio > maxLengthRatio) maxLengthRatio = ratio;

    const correctLen = q.options[q.correct_choice].length;
    if (correctLen === maxL) {
      longestTotal++;
      if (q.subset === 'public') longestPublic++;
      else longestPrivate++;
    }

    // Tone/hedge tracking on hard_epistemic items
    if (q.difficulty === 'hard_epistemic') {
      for (const L of VALID_CHOICES) {
        const hit = HEDGE_RE.test(q.options[L]) ? 1 : 0;
        if (L === q.correct_choice) correctHedgeHits += hit;
        else distractorHedgeHits += hit;
      }
    }

    // Choice balance
    choiceDist.all[q.correct_choice]++;
    choiceDist[q.subset][q.correct_choice]++;
    choiceDist[q.difficulty][q.correct_choice]++;

    // Repo quotas
    if (!repoStats.has(q.repo)) {
      repoStats.set(q.repo, { subset: q.subset, easy: 0, hard: 0, total: 0 });
    }
    const rs = repoStats.get(q.repo);
    if (rs.subset !== q.subset) {
      throw new Error(`${ctx}: repo "${q.repo}" mixed across subsets`);
    }
    rs.total++;
    if (q.difficulty === 'easy_lookup') rs.easy++;
    else rs.hard++;

    // Raw evidence anchors
    if (!Array.isArray(q.raw_evidence_anchors) || q.raw_evidence_anchors.length === 0) {
      throw new Error(`${ctx}: raw_evidence_anchors must be a non-empty array`);
    }
    for (const anc of q.raw_evidence_anchors) {
      const m = typeof anc === 'string' ? anc.match(/^(raw\/[^#]+)#L(\d+)-L(\d+)$/) : null;
      if (!m) {
        throw new Error(`${ctx}: malformed raw_evidence_anchors entry "${anc}"`);
      }
      const relFile = m[1];
      const lineStart = Number(m[2]);
      const lineEnd = Number(m[3]);
      if (lineStart < 1 || lineEnd < lineStart) {
        throw new Error(`${ctx}: invalid line range in anchor "${anc}"`);
      }
      if (anchorResolver) {
        anchorResolver(q.repo, relFile, lineStart, lineEnd, ctx);
      }
    }

    if (typeof q.ground_truth_explanation !== 'string' || q.ground_truth_explanation.trim().length < 50) {
      throw new Error(`${ctx}: ground_truth_explanation missing or too short`);
    }
  }

  // Verify repo counts: 4 public repos (+ 4 private repos when !publicOnly), each 1 easy + 2 hard
  const expectedRepos = publicOnly ? 4 : 8;
  if (repoStats.size !== expectedRepos) {
    throw new Error(`Expected ${expectedRepos} distinct repos, got ${repoStats.size}`);
  }
  let pubRepoCount = 0;
  let privRepoCount = 0;
  for (const [repo, rs] of repoStats.entries()) {
    if (rs.total !== 3 || rs.easy !== 1 || rs.hard !== 2) {
      throw new Error(
        `Repo "${repo}" must have 3 questions (1 easy_lookup + 2 hard_epistemic), got total=${rs.total}, easy=${rs.easy}, hard=${rs.hard}`
      );
    }
    if (rs.subset === 'public') pubRepoCount++;
    else privRepoCount++;
  }
  if (pubRepoCount !== 4 || (!publicOnly && privRepoCount !== 4)) {
    throw new Error(`Subset repo count mismatch: public=${pubRepoCount}, private=${privRepoCount}`);
  }

  // Counterfactual source retraction quota (>=2 overall; >=2 in public-12 as well)
  const minCounterfactual = 2;
  if (counterfactualCount < minCounterfactual) {
    throw new Error(
      `Expected >= ${minCounterfactual} counterfactual_source_retraction questions, got ${counterfactualCount}`
    );
  }

  // Answer-key exact 25.0% balance checks
  for (const L of VALID_CHOICES) {
    if (choiceDist.public[L] !== 3) {
      throw new Error(
        `Public-12 answer-key skew detected: expected 3 of each A/B/C/D, got ${JSON.stringify(choiceDist.public)}`
      );
    }
    if (!publicOnly && choiceDist.private[L] !== 3) {
      throw new Error(
        `Private-12 answer-key skew detected: expected 3 of each A/B/C/D, got ${JSON.stringify(choiceDist.private)}`
      );
    }
    if (!publicOnly && choiceDist.all[L] !== 6) {
      throw new Error(
        `Total-24 answer-key skew detected: expected 6 of each A/B/C/D, got ${JSON.stringify(choiceDist.all)}`
      );
    }
  }

  // Longest-option anti-bias cap (<= 8/24 overall, <= 4/12 per subset)
  if (!publicOnly && longestTotal > 8) {
    throw new Error(`Anti-length-bias gate failed: correct option is longest on ${longestTotal}/24 (> 8/24)`);
  }
  if (longestPublic > 4) {
    throw new Error(`Anti-length-bias gate failed on Public-12: correct option is longest on ${longestPublic}/12 (> 4/12)`);
  }
  if (!publicOnly && longestPrivate > 4) {
    throw new Error(`Anti-length-bias gate failed on Private-12: correct option is longest on ${longestPrivate}/12 (> 4/12)`);
  }

  // Anti-tone-bias gate: correct options must not carry cautious/boundary markers disproportionately above distractors
  const hardTotal = publicOnly ? 8 : 16;
  const correctHedgeRate = correctHedgeHits / hardTotal;
  const distractorHedgeRate = distractorHedgeHits / (hardTotal * 3);
  if (correctHedgeRate - distractorHedgeRate > 0.25) {
    throw new Error(
      `Anti-tone-bias gate failed: correct hedge rate (${correctHedgeRate.toFixed(2)}) exceeds distractor hedge rate (${distractorHedgeRate.toFixed(2)}) by > 0.25`
    );
  }

  // Public-12 parity & zero-private-leak check
  if (!Array.isArray(public12Rubric) || public12Rubric.length !== 12) {
    throw new Error(`mcq-public-12q-rubric.json must contain 12 items`);
  }
  if (!Array.isArray(public12QuestionsOnly) || public12QuestionsOnly.length !== 12) {
    throw new Error(`mcq-public-12q-questions-only.json must contain 12 items`);
  }

  if (!publicOnly) {
    const expectedPubRubric = fullRubric.filter((q) => q.subset === 'public');
    const expectedPubBlinded = questionsOnly24.filter((q) => q.subset === 'public');
    if (JSON.stringify(public12Rubric) !== JSON.stringify(expectedPubRubric)) {
      throw new Error(`mcq-public-12q-rubric.json does not match public slice of mcq-24q-full-rubric.json`);
    }
    if (JSON.stringify(public12QuestionsOnly) !== JSON.stringify(expectedPubBlinded)) {
      throw new Error(`mcq-public-12q-questions-only.json does not match public slice of mcq-24q-questions-only.json`);
    }
  }

  for (const [label, rawText] of [
    ['mcq-public-12q-rubric.json', public12RubricRawText],
    ['mcq-public-12q-questions-only.json', public12QuestionsOnlyRawText],
  ]) {
    if (typeof rawText !== 'string') continue;
    if (/MCQ-X/i.test(rawText) || /"private"/i.test(rawText)) {
      throw new Error(`${label}: leaked private question ID or "private" subset token`);
    }
    for (const privSlug of privateReposDynamic) {
      if (rawText.toLowerCase().includes(privSlug.toLowerCase())) {
        throw new Error(`${label}: leaked private repository slug`);
      }
    }
    // Check token-level SHA-256 against known private repo slug digests
    const tokens = rawText.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) || [];
    for (const t of tokens) {
      if (PRIVATE_REPO_SLUG_SHA256.has(sha256Hex(Buffer.from(t, 'utf8')))) {
        throw new Error(`${label}: leaked private repository identifier token`);
      }
    }
  }

  return {
    total: expectedTotal,
    repos: repoStats.size,
    maxLengthRatio: Number(maxLengthRatio.toFixed(3)),
    longestTotal,
    longestPublic,
    longestPrivate,
    counterfactualCount,
    correctHedgeRate: Number(correctHedgeRate.toFixed(3)),
    distractorHedgeRate: Number(distractorHedgeRate.toFixed(3)),
    choiceDist,
  };
}

function buildDiskAnchorResolver(baseDir) {
  const snapDir = path.join(baseDir, 'v1-snapshots');
  const tasRawDir = path.resolve(baseDir, '..', 'phase2', 'worktrees', 'thousand-agent-sim-v2', 'raw');
  if (!fs.existsSync(snapDir)) return null;

  return function resolveAnchor(repo, relFile, lineStart, lineEnd, ctx) {
    const candidates = [
      path.join(snapDir, repo, relFile),
      path.join(snapDir, repo, 'wiki', relFile),
      path.join(snapDir, repo, 'openllm-wiki', relFile),
    ];
    if (repo === 'thousand-agent-sim-wiki' && fs.existsSync(tasRawDir)) {
      candidates.push(path.join(tasRawDir, relFile.replace(/^raw\//, '')));
    }
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      throw new Error(`${ctx}: anchor file "${relFile}" not found in snapshots for repo "${repo}"`);
    }
    const lines = fs.readFileSync(found, 'utf8').replace(/\r\n/g, '\n').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (lineEnd > lines.length) {
      throw new Error(
        `${ctx}: anchor "${relFile}#L${lineStart}-L${lineEnd}" exceeds file length (${lines.length} lines)`
      );
    }
    const slice = lines.slice(lineStart - 1, lineEnd).join('\n').trim();
    if (!slice) {
      throw new Error(`${ctx}: anchor "${relFile}#L${lineStart}-L${lineEnd}" points to empty text`);
    }
  };
}

export function verifyLockfileOnDisk(baseDir, publicOnly = false) {
  const lockPath = path.join(baseDir, 'LOCK-phase4-mcq.sha256');
  if (!fs.existsSync(lockPath)) {
    throw new Error(`Missing lockfile: ${lockPath}`);
  }
  const lockBuf = fs.readFileSync(lockPath);
  assertPureLfUtf8NoBom(lockBuf, 'LOCK-phase4-mcq.sha256');

  const lines = lockBuf.toString('utf8').trim().split('\n').filter(Boolean);
  const lockMap = new Map();
  for (const line of lines) {
    const m = line.match(/^([0-9a-f]{64})  ([^\s]+)$/);
    if (!m) throw new Error(`Malformed line in LOCK-phase4-mcq.sha256: "${line}"`);
    lockMap.set(m[2], m[1]);
  }

  const requiredFiles = publicOnly
    ? ['mcq-public-12q-rubric.json', 'mcq-public-12q-questions-only.json']
    : [
        'mcq-24q-full-rubric.json',
        'mcq-24q-questions-only.json',
        'mcq-public-12q-rubric.json',
        'mcq-public-12q-questions-only.json',
      ];

  for (const fname of requiredFiles) {
    if (!lockMap.has(fname)) {
      throw new Error(`LOCK-phase4-mcq.sha256 missing required entry for ${fname}`);
    }
    const fpath = path.join(baseDir, fname);
    if (!fs.existsSync(fpath)) {
      throw new Error(`Missing locked file on disk: ${fpath}`);
    }
    const fbuf = fs.readFileSync(fpath);
    assertPureLfUtf8NoBom(fbuf, fname);
    const actualSha = sha256Hex(fbuf);
    if (actualSha !== lockMap.get(fname)) {
      throw new Error(
        `SHA-256 lock mismatch for ${fname}: expected ${lockMap.get(fname)}, got ${actualSha}`
      );
    }
  }
  return lockMap;
}

export function verifyDirectory(baseDir, { publicOnly = false } = {}) {
  // Check LF/BOM on scripts present in baseDir
  for (const scriptName of ['verify-mcq-design.mjs', 'grade-mcq.mjs']) {
    const sp = path.join(baseDir, scriptName);
    if (fs.existsSync(sp)) {
      assertPureLfUtf8NoBom(fs.readFileSync(sp), scriptName);
    }
  }

  verifyLockfileOnDisk(baseDir, publicOnly);

  const pubRubricRaw = fs.readFileSync(path.join(baseDir, 'mcq-public-12q-rubric.json'), 'utf8');
  const pubBlindedRaw = fs.readFileSync(path.join(baseDir, 'mcq-public-12q-questions-only.json'), 'utf8');
  const public12Rubric = JSON.parse(pubRubricRaw);
  const public12QuestionsOnly = JSON.parse(pubBlindedRaw);

  let fullRubric = null;
  let questionsOnly24 = null;
  if (!publicOnly) {
    fullRubric = JSON.parse(fs.readFileSync(path.join(baseDir, 'mcq-24q-full-rubric.json'), 'utf8'));
    questionsOnly24 = JSON.parse(fs.readFileSync(path.join(baseDir, 'mcq-24q-questions-only.json'), 'utf8'));
  }

  const anchorResolver = buildDiskAnchorResolver(baseDir);
  return validateDatasetInMemory({
    fullRubric,
    questionsOnly24,
    public12Rubric,
    public12QuestionsOnly,
    public12RubricRawText: pubRubricRaw,
    public12QuestionsOnlyRawText: pubBlindedRaw,
    publicOnly,
    anchorResolver,
  });
}

function expectThrows(fn, label) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(`Self-test FAILED: expected negative case "${label}" to throw, but it passed!`);
  }
}

function runSelfTest(baseDir) {
  const publicOnly = !fs.existsSync(path.join(baseDir, 'mcq-24q-full-rubric.json'));
  const liveSummary = verifyDirectory(baseDir, { publicOnly });

  // Load clean baseline objects for in-memory negative mutation tests
  const basePubRubric = JSON.parse(
    fs.readFileSync(path.join(baseDir, 'mcq-public-12q-rubric.json'), 'utf8')
  );
  const basePubBlinded = JSON.parse(
    fs.readFileSync(path.join(baseDir, 'mcq-public-12q-questions-only.json'), 'utf8')
  );
  const baseFullRubric = publicOnly
    ? null
    : JSON.parse(fs.readFileSync(path.join(baseDir, 'mcq-24q-full-rubric.json'), 'utf8'));
  const baseBlinded24 = publicOnly
    ? null
    : JSON.parse(fs.readFileSync(path.join(baseDir, 'mcq-24q-questions-only.json'), 'utf8'));

  const cloneState = () => {
    const fullRubric = baseFullRubric ? structuredClone(baseFullRubric) : null;
    const questionsOnly24 = baseBlinded24 ? structuredClone(baseBlinded24) : null;
    const public12Rubric = structuredClone(basePubRubric);
    const public12QuestionsOnly = structuredClone(basePubBlinded);
    return {
      fullRubric,
      questionsOnly24,
      public12Rubric,
      public12QuestionsOnly,
      public12RubricRawText: JSON.stringify(public12Rubric),
      public12QuestionsOnlyRawText: JSON.stringify(public12QuestionsOnly),
      publicOnly,
    };
  };

  // 1. Forbidden jargon token leak
  for (const badTok of ['Truth Core', 'do_not_assert', 'ontology.json', 'conclusion/', ':provisional', 'v2.1']) {
    expectThrows(() => {
      const s = cloneState();
      const targetR = publicOnly ? s.public12Rubric : s.fullRubric;
      const targetB = publicOnly ? s.public12QuestionsOnly : s.questionsOnly24;
      targetR[0].options.A += ` (${badTok})`;
      targetB[0].options.A = targetR[0].options.A;
      if (!publicOnly) {
        s.public12Rubric[0].options.A = targetR[0].options.A;
        s.public12QuestionsOnly[0].options.A = targetR[0].options.A;
      }
      validateDatasetInMemory(s);
    }, `jargon leak: ${badTok}`);
  }

  // 2. Non-ASCII character leak in prompt/options
  expectThrows(() => {
    const s = cloneState();
    const targetR = publicOnly ? s.public12Rubric : s.fullRubric;
    const targetB = publicOnly ? s.public12QuestionsOnly : s.questionsOnly24;
    targetR[0].prompt += ' \u4e2d';
    targetB[0].prompt = targetR[0].prompt;
    validateDatasetInMemory(s);
  }, 'non-ASCII character in prompt');

  // 3. Option length imbalance > 1.40
  expectThrows(() => {
    const s = cloneState();
    const targetR = publicOnly ? s.public12Rubric : s.fullRubric;
    const targetB = publicOnly ? s.public12QuestionsOnly : s.questionsOnly24;
    targetR[0].options.A = targetR[0].options.A + ' ' + 'x'.repeat(160);
    targetB[0].options.A = targetR[0].options.A;
    if (!publicOnly) {
      s.public12Rubric[0].options.A = targetR[0].options.A;
      s.public12QuestionsOnly[0].options.A = targetR[0].options.A;
    }
    validateDatasetInMemory(s);
  }, 'length ratio > 1.40');

  // 4. Longest-option bias (> 4/12 on public or > 8/24 overall)
  expectThrows(() => {
    const s = cloneState();
    const targetR = publicOnly ? s.public12Rubric : s.fullRubric;
    const targetB = publicOnly ? s.public12QuestionsOnly : s.questionsOnly24;
    for (let i = 0; i < 10; i++) {
      const c = targetR[i].correct_choice;
      const maxL = Math.max(...Object.values(targetR[i].options).map((x) => x.length));
      const pad = ' extra detail'.repeat(2);
      while (targetR[i].options[c].length <= maxL) {
        targetR[i].options[c] += pad;
      }
      // Keep ratio <= 1.40 by ensuring minL isn't exceeded by >1.40
      for (const L of VALID_CHOICES) {
        while (targetR[i].options[c].length / targetR[i].options[L].length > 1.35) {
          targetR[i].options[L] += ' padded';
        }
        targetB[i].options[L] = targetR[i].options[L];
        if (!publicOnly && i < 12) {
          s.public12Rubric[i].options[L] = targetR[i].options[L];
          s.public12QuestionsOnly[i].options[L] = targetR[i].options[L];
        }
      }
    }
    validateDatasetInMemory(s);
  }, 'longest-option bias > threshold');

  // 5. Answer-key skew (e.g. 4 A, 2 B, 3 C, 3 D)
  expectThrows(() => {
    const s = cloneState();
    const targetR = publicOnly ? s.public12Rubric : s.fullRubric;
    const bIdx = targetR.findIndex((q) => q.subset === 'public' && q.correct_choice === 'B');
    targetR[bIdx].correct_choice = 'A';
    if (!publicOnly) s.public12Rubric[bIdx].correct_choice = 'A';
    validateDatasetInMemory(s);
  }, 'answer-key skew');

  // 6. Blinded questions-only file leaking answer key or difficulty
  expectThrows(() => {
    const s = cloneState();
    const targetB = publicOnly ? s.public12QuestionsOnly : s.questionsOnly24;
    targetB[0].correct_choice = 'A';
    validateDatasetInMemory(s);
  }, 'blinded file leaking correct_choice');

  // 7. Private repo identifier / MCQ-X leak in public-12q file
  expectThrows(() => {
    const s = cloneState();
    s.public12QuestionsOnlyRawText += '\n// MCQ-X01';
    validateDatasetInMemory(s);
  }, 'private MCQ-X token leak in public file');

  if (!publicOnly) {
    expectThrows(() => {
      const s = cloneState();
      const privRepo = s.fullRubric.find((q) => q.subset === 'private').repo;
      s.public12RubricRawText += `\n// ${privRepo}`;
      validateDatasetInMemory(s);
    }, 'private repo slug leak in public file');
  }

  // 8. CRLF and UTF-8 BOM rejection
  expectThrows(() => {
    assertPureLfUtf8NoBom(Buffer.from('{"a":1}\r\n', 'utf8'), 'crlf-test.json');
  }, 'CRLF rejection');
  expectThrows(() => {
    assertPureLfUtf8NoBom(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('[]\n')]), 'bom-test.json');
  }, 'UTF-8 BOM rejection');

  // 9. Malformed raw_evidence_anchors rejection
  expectThrows(() => {
    const s = cloneState();
    const targetR = publicOnly ? s.public12Rubric : s.fullRubric;
    targetR[0].raw_evidence_anchors = ['conclusion/card.md#L1-L5'];
    if (!publicOnly) s.public12Rubric[0].raw_evidence_anchors = ['conclusion/card.md#L1-L5'];
    validateDatasetInMemory(s);
  }, 'non-raw evidence anchor rejection');

  return { liveSummary, negativeTestsPassed: 9 };
}

function main() {
  const args = process.argv.slice(2);
  let baseDir = __dirname;
  let selfTest = false;
  let publicOnly = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--self-test') selfTest = true;
    else if (args[i] === '--public-only') publicOnly = true;
    else if (args[i] === '--dir' && args[i + 1]) baseDir = path.resolve(args[++i]);
    else throw new Error(`Unknown argument: ${args[i]}`);
  }

  if (selfTest) {
    const res = runSelfTest(baseDir);
    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          mode: 'self-test',
          negative_tests_passed: res.negativeTestsPassed,
          dataset_summary: res.liveSummary,
        },
        null,
        2
      )
    );
  } else {
    const summary = verifyDirectory(baseDir, { publicOnly });
    console.log(JSON.stringify({ status: 'PASS', mode: publicOnly ? 'public-only' : 'full-24q', dataset_summary: summary }, null, 2));
  }
}

if (path.resolve(process.argv[1] || '') === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`[VERIFY-MCQ-DESIGN FAIL] ${err.message}`);
    process.exit(1);
  }
}
