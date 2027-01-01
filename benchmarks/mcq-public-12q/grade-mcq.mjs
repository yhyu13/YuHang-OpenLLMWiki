#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_CHOICES = new Set(['A', 'B', 'C', 'D']);

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function assertPureLfUtf8NoBom(buf, label) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    throw new Error(`UTF-8 BOM detected in ${label}`);
  }
  if (buf.includes(0x0d)) {
    throw new Error(`CR (\\r) byte detected in ${label}; pure LF required`);
  }
}

export function verifyRubricAgainstLock(rubricPath, lockPath) {
  if (!fs.existsSync(lockPath)) {
    throw new Error(`Lockfile not found: ${lockPath}`);
  }
  const lockBuf = fs.readFileSync(lockPath);
  assertPureLfUtf8NoBom(lockBuf, path.basename(lockPath));

  const lines = lockBuf.toString('utf8').trim().split('\n').filter(Boolean);
  const lockMap = new Map();
  for (const line of lines) {
    const m = line.match(/^([0-9a-f]{64})  ([^\s]+)$/);
    if (!m) {
      throw new Error(`Malformed lockfile entry in ${lockPath}: "${line}"`);
    }
    lockMap.set(m[2], m[1]);
  }

  const rubricBase = path.basename(rubricPath);
  if (!lockMap.has(rubricBase)) {
    throw new Error(`Rubric "${rubricBase}" is not registered in lockfile ${lockPath}`);
  }

  const rubricDir = path.dirname(rubricPath);
  // Verify every locked file that exists in rubricDir, and strictly require rubricPath itself
  for (const [fname, expectedHash] of lockMap.entries()) {
    const candidate = path.join(rubricDir, fname);
    if (fname === rubricBase || fs.existsSync(candidate)) {
      const buf = fs.readFileSync(candidate);
      assertPureLfUtf8NoBom(buf, fname);
      const actualHash = sha256Hex(buf);
      if (actualHash !== expectedHash) {
        throw new Error(
          `Lock tampering detected for ${fname}: expected SHA-256 ${expectedHash}, got ${actualHash}`
        );
      }
    }
  }
}

// Exact one-sided binomial test P(X >= k | n, p = 0.25)
export function exactBinomialPValueVsQuarter(k, n, p = 0.25) {
  if (n <= 0) return 1.0;
  if (k <= 0) return 1.0;
  if (k > n) return 0.0;
  let logFact = [0];
  for (let i = 1; i <= n; i++) logFact[i] = logFact[i - 1] + Math.log(i);
  let probSum = 0;
  for (let x = k; x <= n; x++) {
    const logComb = logFact[n] - logFact[x] - logFact[n - x];
    const logP = logComb + x * Math.log(p) + (n - x) * Math.log(1 - p);
    probSum += Math.exp(logP);
  }
  return Math.min(1.0, Number(probSum.toExponential(6)));
}

// Wilson 95% score confidence interval
export function wilson95CI(k, n) {
  if (n === 0) return [0, 0];
  const z = 1.959963984540054;
  const phat = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (phat + z2 / (2 * n)) / denom;
  const half =
    (z * Math.sqrt((phat * (1 - phat)) / n + z2 / (4 * n * n))) / denom;
  return [
    Number(Math.max(0, center - half).toFixed(4)),
    Number(Math.min(1, center + half).toFixed(4)),
  ];
}

function normalizePredictions(rawPred) {
  const map = new Map();

  const recordOne = (id, rawChoice) => {
    if (typeof id !== 'string' || !id.trim()) {
      throw new Error(`Prediction item missing valid string question id`);
    }
    if (map.has(id)) {
      throw new Error(`Duplicate prediction entry for question id "${id}"`);
    }
    if (typeof rawChoice !== 'string' || !VALID_CHOICES.has(rawChoice)) {
      throw new Error(
        `Forced-choice violation on "${id}": got ${JSON.stringify(rawChoice)}; strictly "A", "B", "C", or "D" required (zero abstention allowed)`
      );
    }
    map.set(id, rawChoice);
  };

  let items = null;
  if (Array.isArray(rawPred)) {
    items = rawPred;
  } else if (rawPred && typeof rawPred === 'object') {
    if (Array.isArray(rawPred.responses)) items = rawPred.responses;
    else if (Array.isArray(rawPred.predictions)) items = rawPred.predictions;
    else if (Array.isArray(rawPred.answers)) items = rawPred.answers;
    else if (rawPred.answers && typeof rawPred.answers === 'object') {
      for (const [id, val] of Object.entries(rawPred.answers)) {
        const choice = val && typeof val === 'object' ? (val.choice ?? val.answer ?? val.selected ?? val.prediction) : val;
        recordOne(id, choice);
      }
      return map;
    } else {
      for (const [id, val] of Object.entries(rawPred)) {
        if (['arm', 'model', 'condition', 'metadata', 'notes', 'regime'].includes(id)) continue;
        const choice = val && typeof val === 'object' ? (val.choice ?? val.answer ?? val.selected ?? val.prediction) : val;
        recordOne(id, choice);
      }
      return map;
    }
  } else {
    throw new Error(`Invalid predictions JSON payload`);
  }

  for (const entry of items) {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Invalid prediction entry: ${JSON.stringify(entry)}`);
    }
    const id = entry.id ?? entry.question_id;
    const choice = entry.choice ?? entry.answer ?? entry.selected ?? entry.prediction;
    recordOne(id, choice);
  }
  return map;
}

function summarizeBucket(items) {
  const n = items.length;
  const k = items.filter((x) => x.correct).length;
  return {
    correct: k,
    total: n,
    accuracy: n > 0 ? Number((k / n).toFixed(4)) : null,
    accuracy_pct: n > 0 ? Number(((100 * k) / n).toFixed(2)) : null,
    wilson_95_ci: wilson95CI(k, n),
    binomial_p_vs_25pct: exactBinomialPValueVsQuarter(k, n, 0.25),
  };
}

export function gradePredictions(rubricData, rawPredictions, { subset = 'all', armName = null } = {}) {
  const allRubric = Array.isArray(rubricData) ? rubricData : rubricData?.questions;
  if (!Array.isArray(allRubric) || allRubric.length === 0) {
    throw new Error(`Rubric must be a non-empty array of MCQ items`);
  }

  const targetRubric =
    subset === 'all'
      ? allRubric
      : allRubric.filter((q) => q.subset === subset);

  if (targetRubric.length === 0) {
    throw new Error(`No rubric questions matched subset="${subset}"`);
  }

  const predMap = normalizePredictions(rawPredictions);

  // If subset !== 'all' and predictions include the full set, restrict to target IDs only if all other IDs belong to allRubric;
  // otherwise strictly reject unknown extra IDs.
  const allKnownIds = new Set(allRubric.map((q) => q.id));
  const targetIds = new Set(targetRubric.map((q) => q.id));

  for (const pid of predMap.keys()) {
    if (subset === 'all' && !targetIds.has(pid)) {
      throw new Error(`Unexpected extra question id "${pid}" not in rubric`);
    }
    if (subset !== 'all' && !allKnownIds.has(pid)) {
      throw new Error(`Unexpected extra question id "${pid}" not in rubric`);
    }
  }

  const predictedDist = { A: 0, B: 0, C: 0, D: 0 };
  const perItem = [];

  for (const q of targetRubric) {
    if (!predMap.has(q.id)) {
      throw new Error(`Missing prediction for required question id "${q.id}" (zero abstention/omission allowed)`);
    }
    const pred = predMap.get(q.id);
    predictedDist[pred]++;
    perItem.push({
      id: q.id,
      subset: q.subset,
      repo: q.repo,
      difficulty: q.difficulty,
      trap_type: q.trap_type,
      predicted: pred,
      gold: q.correct_choice,
      correct: pred === q.correct_choice,
    });
  }

  const byDifficulty = {
    easy_lookup: summarizeBucket(perItem.filter((x) => x.difficulty === 'easy_lookup')),
    hard_epistemic: summarizeBucket(perItem.filter((x) => x.difficulty === 'hard_epistemic')),
  };

  const bySubset = {};
  for (const sub of ['public', 'private']) {
    const subItems = perItem.filter((x) => x.subset === sub);
    if (subItems.length > 0) {
      bySubset[sub] = summarizeBucket(subItems);
    }
  }

  const byTrapType = {};
  for (const item of perItem) {
    if (!byTrapType[item.trap_type]) byTrapType[item.trap_type] = [];
    byTrapType[item.trap_type].push(item);
  }
  for (const k of Object.keys(byTrapType)) {
    byTrapType[k] = summarizeBucket(byTrapType[k]);
  }

  const byRepo = {};
  for (const item of perItem) {
    if (!byRepo[item.repo]) byRepo[item.repo] = [];
    byRepo[item.repo].push(item);
  }
  for (const k of Object.keys(byRepo)) {
    byRepo[k] = summarizeBucket(byRepo[k]);
  }

  return {
    arm: armName ?? rawPredictions?.arm ?? rawPredictions?.condition ?? 'unnamed_arm',
    subset_filter: subset,
    overall: summarizeBucket(perItem),
    by_difficulty: byDifficulty,
    by_subset: bySubset,
    by_trap_type: byTrapType,
    by_repo: byRepo,
    predicted_choice_distribution: predictedDist,
    per_item: perItem,
  };
}

function runReproduce({ baseDir, rubricPath, lockPath, responsesDir, outPath }) {
  const dir = baseDir || __dirname;
  const resolvedRubric =
    rubricPath ||
    (fs.existsSync(path.join(dir, 'mcq-24q-full-rubric.json'))
      ? path.join(dir, 'mcq-24q-full-rubric.json')
      : path.join(dir, 'mcq-public-12q-rubric.json'));

  const resolvedLock =
    lockPath ||
    (fs.existsSync(path.join(dir, 'LOCK-phase4-mcq.sha256'))
      ? path.join(dir, 'LOCK-phase4-mcq.sha256')
      : path.join(dir, 'LOCK-mcq-public-12q.sha256'));

  if (fs.existsSync(resolvedLock)) {
    verifyRubricAgainstLock(resolvedRubric, resolvedLock);
  }

  const rubricBuf = fs.readFileSync(resolvedRubric);
  assertPureLfUtf8NoBom(rubricBuf, path.basename(resolvedRubric));
  const rubric = JSON.parse(rubricBuf.toString('utf8'));

  const respDir = responsesDir || path.join(dir, 'responses');
  const results = [];
  if (fs.existsSync(respDir)) {
    const files = fs
      .readdirSync(respDir)
      .filter((f) => f.endsWith('.json'))
      .sort();
    for (const f of files) {
      const fp = path.join(respDir, f);
      const pbuf = fs.readFileSync(fp);
      assertPureLfUtf8NoBom(pbuf, f);
      const rawPred = JSON.parse(pbuf.toString('utf8'));
      const armName = rawPred?.arm ?? rawPred?.condition ?? f.replace(/\.json$/, '');
      const subset = rubric.length === 12 ? 'public' : 'all';
      results.push(gradePredictions(rubric, rawPred, { subset, armName }));
    }
  }

  const payload = {
    status: 'PASS',
    mode: 'reproduce',
    rubric: path.basename(resolvedRubric),
    question_count: rubric.length,
    arms_graded: results.length,
    results: results.map((r) => ({
      arm: r.arm,
      overall: r.overall,
      easy_lookup: r.by_difficulty.easy_lookup,
      hard_epistemic: r.by_difficulty.hard_epistemic,
      by_subset: r.by_subset,
      predicted_choice_distribution: r.predicted_choice_distribution,
    })),
  };

  if (outPath) {
    const text = JSON.stringify({ ...payload, full_arm_reports: results }, null, 2) + '\n';
    fs.writeFileSync(outPath, Buffer.from(text, 'utf8'));
  }
  console.log(JSON.stringify(payload, null, 2));
}

function expectThrows(fn, label) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(`Grader self-test FAILED: expected "${label}" to throw, but it succeeded`);
  }
}

function runSelfTest() {
  // Synthetic public-safe 4-question fixture (0 private repo tokens anywhere in source)
  const synthRubric = [
    {
      id: 'MCQ-P01',
      subset: 'public',
      repo: 'yuhang-openllmwiki',
      difficulty: 'easy_lookup',
      trap_type: 'direct_factual_control',
      prompt: 'Synthetic prompt 1?',
      options: { A: 'Opt A', B: 'Opt B', C: 'Opt C', D: 'Opt D' },
      correct_choice: 'A',
      raw_evidence_anchors: ['raw/doc.md#L1-L5'],
      ground_truth_explanation: 'Explanation 1.',
    },
    {
      id: 'MCQ-P02',
      subset: 'public',
      repo: 'yuhang-openllmwiki',
      difficulty: 'hard_epistemic',
      trap_type: 'empirical_inversion_or_regime_boundary',
      prompt: 'Synthetic prompt 2?',
      options: { A: 'Opt A', B: 'Opt B', C: 'Opt C', D: 'Opt D' },
      correct_choice: 'B',
      raw_evidence_anchors: ['raw/doc.md#L6-L10'],
      ground_truth_explanation: 'Explanation 2.',
    },
    {
      id: 'MCQ-P03',
      subset: 'public',
      repo: 'thousand-agent-sim-wiki',
      difficulty: 'hard_epistemic',
      trap_type: 'counterfactual_source_retraction',
      prompt: 'Synthetic prompt 3?',
      options: { A: 'Opt A', B: 'Opt B', C: 'Opt C', D: 'Opt D' },
      correct_choice: 'C',
      raw_evidence_anchors: ['raw/doc.md#L11-L15'],
      ground_truth_explanation: 'Explanation 3.',
    },
    {
      id: 'MCQ-P04',
      subset: 'public',
      repo: 'thousand-agent-sim-wiki',
      difficulty: 'easy_lookup',
      trap_type: 'direct_factual_control',
      prompt: 'Synthetic prompt 4?',
      options: { A: 'Opt A', B: 'Opt B', C: 'Opt C', D: 'Opt D' },
      correct_choice: 'D',
      raw_evidence_anchors: ['raw/doc.md#L16-L20'],
      ground_truth_explanation: 'Explanation 4.',
    },
  ];

  // 1. Perfect score
  const perfect = gradePredictions(synthRubric, [
    { id: 'MCQ-P01', choice: 'A' },
    { id: 'MCQ-P02', choice: 'B' },
    { id: 'MCQ-P03', choice: 'C' },
    { id: 'MCQ-P04', choice: 'D' },
  ]);
  if (perfect.overall.correct !== 4 || perfect.overall.accuracy !== 1) {
    throw new Error('Self-test failed on perfect score calculation');
  }

  // 2. Zero score via object map format
  const zero = gradePredictions(synthRubric, {
    arm: 'all_wrong',
    answers: { 'MCQ-P01': 'B', 'MCQ-P02': 'C', 'MCQ-P03': 'D', 'MCQ-P04': 'A' },
  });
  if (zero.overall.correct !== 0 || zero.overall.binomial_p_vs_25pct !== 1) {
    throw new Error('Self-test failed on zero score calculation');
  }

  // 3. Reject abstentions & non-ABCD choices
  for (const badChoice of ['ABSTAIN', 'unknown', 'IDK', '', null, undefined, 'E', 'a', 'A,B', 'Option A', 1]) {
    expectThrows(() => {
      gradePredictions(synthRubric, [
        { id: 'MCQ-P01', choice: badChoice },
        { id: 'MCQ-P02', choice: 'B' },
        { id: 'MCQ-P03', choice: 'C' },
        { id: 'MCQ-P04', choice: 'D' },
      ]);
    }, `invalid choice ${JSON.stringify(badChoice)}`);
  }

  // 4. Reject missing question ID
  expectThrows(() => {
    gradePredictions(synthRubric, [
      { id: 'MCQ-P01', choice: 'A' },
      { id: 'MCQ-P02', choice: 'B' },
      { id: 'MCQ-P03', choice: 'C' },
    ]);
  }, 'missing question ID');

  // 5. Reject duplicate question ID
  expectThrows(() => {
    gradePredictions(synthRubric, [
      { id: 'MCQ-P01', choice: 'A' },
      { id: 'MCQ-P01', choice: 'A' },
      { id: 'MCQ-P02', choice: 'B' },
      { id: 'MCQ-P03', choice: 'C' },
      { id: 'MCQ-P04', choice: 'D' },
    ]);
  }, 'duplicate question ID');

  // 6. Reject extra unknown question ID
  expectThrows(() => {
    gradePredictions(synthRubric, [
      { id: 'MCQ-P01', choice: 'A' },
      { id: 'MCQ-P02', choice: 'B' },
      { id: 'MCQ-P03', choice: 'C' },
      { id: 'MCQ-P04', choice: 'D' },
      { id: 'MCQ-P99', choice: 'A' },
    ]);
  }, 'extra unknown question ID');

  // 7. Lockfile tamper & CRLF detection in temporary directory
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcq-grade-selftest-'));
  try {
    const rPath = path.join(tmpDir, 'synth-rubric.json');
    const lPath = path.join(tmpDir, 'LOCK.sha256');
    const rBuf = Buffer.from(JSON.stringify(synthRubric, null, 2) + '\n', 'utf8');
    fs.writeFileSync(rPath, rBuf);
    const goodHash = sha256Hex(rBuf);
    fs.writeFileSync(lPath, Buffer.from(`${goodHash}  synth-rubric.json\n`, 'utf8'));

    // Valid lock passes
    verifyRubricAgainstLock(rPath, lPath);

    // Tampered rubric fails lock check
    fs.writeFileSync(rPath, Buffer.from(JSON.stringify(synthRubric) + '\n', 'utf8'));
    expectThrows(() => verifyRubricAgainstLock(rPath, lPath), 'tampered rubric SHA-256');

    // CRLF lockfile fails pure-LF check
    fs.writeFileSync(rPath, rBuf);
    fs.writeFileSync(lPath, Buffer.from(`${goodHash}  synth-rubric.json\r\n`, 'utf8'));
    expectThrows(() => verifyRubricAgainstLock(rPath, lPath), 'CRLF in lockfile');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 8. If live rubric + lockfile exist in __dirname, verify and dry-grade gold answers
  let liveCheck = null;
  const liveLock = path.join(__dirname, 'LOCK-phase4-mcq.sha256');
  const liveFull = path.join(__dirname, 'mcq-24q-full-rubric.json');
  const livePub = path.join(__dirname, 'mcq-public-12q-rubric.json');
  const activeRubricPath = fs.existsSync(liveFull) ? liveFull : fs.existsSync(livePub) ? livePub : null;
  if (activeRubricPath && fs.existsSync(liveLock)) {
    verifyRubricAgainstLock(activeRubricPath, liveLock);
    const liveRubric = JSON.parse(fs.readFileSync(activeRubricPath, 'utf8'));
    const oraclePreds = liveRubric.map((q) => ({ id: q.id, choice: q.correct_choice }));
    const oracleReport = gradePredictions(liveRubric, oraclePreds, { armName: 'oracle_selftest' });
    if (oracleReport.overall.correct !== liveRubric.length) {
      throw new Error('Oracle live rubric self-test did not achieve 100%');
    }
    liveCheck = {
      rubric: path.basename(activeRubricPath),
      items_verified: liveRubric.length,
      oracle_accuracy: oracleReport.overall.accuracy,
    };
  }

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        mode: 'self-test',
        synthetic_checks_passed: 17,
        live_lock_check: liveCheck,
      },
      null,
      2
    )
  );
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
    return;
  }

  let rubricPath = null;
  let predictionsPath = null;
  let lockPath = null;
  let subset = 'all';
  let armName = null;
  let outPath = null;
  let reproduce = false;
  let baseDir = null;
  let responsesDir = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--reproduce') reproduce = true;
    else if (a === '--rubric' && args[i + 1]) rubricPath = path.resolve(args[++i]);
    else if ((a === '--predictions' || a === '--responses') && args[i + 1]) predictionsPath = path.resolve(args[++i]);
    else if (a === '--lock' && args[i + 1]) lockPath = path.resolve(args[++i]);
    else if (a === '--subset' && args[i + 1]) subset = args[++i];
    else if (a === '--arm' && args[i + 1]) armName = args[++i];
    else if (a === '--out' && args[i + 1]) outPath = path.resolve(args[++i]);
    else if (a === '--dir' && args[i + 1]) baseDir = path.resolve(args[++i]);
    else if (a === '--responses-dir' && args[i + 1]) responsesDir = path.resolve(args[++i]);
    else throw new Error(`Unknown or incomplete CLI flag: ${a}`);
  }

  if (reproduce) {
    runReproduce({ baseDir, rubricPath, lockPath, responsesDir, outPath });
    return;
  }

  if (!predictionsPath) {
    throw new Error(
      'Usage: node grade-mcq.mjs --predictions <responses.json> [--rubric <rubric.json>] [--lock <LOCK.sha256>] [--subset all|public|private] [--arm <name>] [--out <report.json>] | --self-test | --reproduce'
    );
  }

  const resolvedRubric =
    rubricPath ||
    (fs.existsSync(path.join(__dirname, 'mcq-24q-full-rubric.json'))
      ? path.join(__dirname, 'mcq-24q-full-rubric.json')
      : path.join(__dirname, 'mcq-public-12q-rubric.json'));

  const resolvedLock =
    lockPath || path.join(path.dirname(resolvedRubric), 'LOCK-phase4-mcq.sha256');

  if (lockPath || fs.existsSync(resolvedLock)) {
    verifyRubricAgainstLock(resolvedRubric, resolvedLock);
  }

  const rBuf = fs.readFileSync(resolvedRubric);
  assertPureLfUtf8NoBom(rBuf, path.basename(resolvedRubric));
  const pBuf = fs.readFileSync(predictionsPath);
  const rubric = JSON.parse(rBuf.toString('utf8'));
  const rawPred = JSON.parse(pBuf.toString('utf8'));

  const report = gradePredictions(rubric, rawPred, { subset, armName });
  const outJson = JSON.stringify(report, null, 2) + '\n';
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(outJson, 'utf8'));
  }
  console.log(outJson.trim());
}

if (path.resolve(process.argv[1] || '') === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`[GRADE-MCQ FAIL] ${err.message}`);
    process.exit(1);
  }
}
