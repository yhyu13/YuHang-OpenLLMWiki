#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LETTERS = ["A", "B", "C", "D"];
const DEFAULT_MC_SEED = 20270102;
const DEFAULT_MC_TRIALS = 10000;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  if (k === 0 || k === n) return 0;
  let s = 0;
  const m = Math.min(k, n - k);
  for (let i = 1; i <= m; i++) {
    s += Math.log(n - m + i) - Math.log(i);
  }
  return s;
}

export function exactBinomialTailPValue(k, n, p0 = 0.25) {
  if (n <= 0) return 1.0;
  if (k <= 0) return 1.0;
  let sum = 0;
  for (let x = k; x <= n; x++) {
    const lp = logChoose(n, x) + x * Math.log(p0) + (n - x) * Math.log(1 - p0);
    sum += Math.exp(lp);
  }
  return Math.min(1.0, sum);
}

export function exactMcNemarTwoSidedPValue(b, c) {
  const n = b + c;
  if (n === 0) return 1.0;
  const m = Math.min(b, c);
  let tail = 0;
  for (let x = 0; x <= m; x++) {
    tail += Math.exp(logChoose(n, x) - n * Math.LN2);
  }
  return Math.min(1.0, 2 * tail);
}

export function runMonteCarloRandomBaseline(rubricQuestions, trials = DEFAULT_MC_TRIALS, seed = DEFAULT_MC_SEED) {
  const rng = mulberry32(seed);
  const n = rubricQuestions.length;
  const totals = new Array(trials);
  let sumCorrect = 0;
  let sumArb = 0;
  let sumConf = 0;

  for (let t = 0; t < trials; t++) {
    let cTot = 0;
    let cArb = 0;
    let cConf = 0;
    for (const q of rubricQuestions) {
      const pick = LETTERS[Math.floor(rng() * 4)];
      if (pick === q.correct_choice) {
        cTot++;
        if (q.category === "arbitrary_lookup") cArb++;
        else cConf++;
      }
    }
    totals[t] = cTot;
    sumCorrect += cTot;
    sumArb += cArb;
    sumConf += cConf;
  }

  totals.sort((a, b) => a - b);
  const meanHits = sumCorrect / trials;
  let varSum = 0;
  for (const x of totals) varSum += (x - meanHits) ** 2;
  const sdHits = Math.sqrt(varSum / trials);

  const arbDen = rubricQuestions.filter((q) => q.category === "arbitrary_lookup").length;
  const confDen = rubricQuestions.filter((q) => q.category === "counter_intuitive_or_v1_conflict").length;

  return {
    trials,
    seed,
    questions: n,
    mean_correct: Number(meanHits.toFixed(4)),
    mean_accuracy_pct: Number(((meanHits / n) * 100).toFixed(2)),
    sd_correct: Number(sdHits.toFixed(4)),
    q025_correct: totals[Math.floor(0.025 * trials)],
    q950_correct: totals[Math.floor(0.95 * trials)],
    q975_correct: totals[Math.floor(0.975 * trials)],
    arbitrary_lookup_mean_pct: arbDen ? Number(((sumArb / trials / arbDen) * 100).toFixed(2)) : null,
    conflict_mean_pct: confDen ? Number(((sumConf / trials / confDen) * 100).toFixed(2)) : null
  };
}

function normalizeArmResponses(rawDoc) {
  // Supports:
  // 1) { arm: "...", responses: [ { id, choice, input_tokens, output_tokens, ... } ] }
  // 2) [ { id, choice, ... } ]
  // 3) { answers: { "AMCQ-P01": "A", ... } } or flat { "AMCQ-P01": "A", ... }
  const map = new Map();
  if (Array.isArray(rawDoc)) {
    for (const item of rawDoc) {
      if (!item || typeof item !== "object") throw new Error("Invalid response array entry");
      if (map.has(item.id)) throw new Error(`Duplicate response for question id "${item.id}"`);
      map.set(item.id, item);
    }
    return map;
  }
  if (rawDoc && typeof rawDoc === "object") {
    if (Array.isArray(rawDoc.responses)) {
      for (const item of rawDoc.responses) {
        if (!item || typeof item !== "object") throw new Error("Invalid responses[] entry");
        const qid = item.id || item.question_id;
        if (map.has(qid)) throw new Error(`Duplicate response for question id "${qid}"`);
        map.set(qid, { ...item, id: qid });
      }
      return map;
    }
    const obj = rawDoc.answers && typeof rawDoc.answers === "object" ? rawDoc.answers : rawDoc;
    for (const [k, v] of Object.entries(obj)) {
      if (/^AMCQ-[PX]0[1-8]$/.test(k)) {
        if (typeof v === "string") {
          map.set(k, { id: k, choice: v });
        } else if (v && typeof v === "object") {
          map.set(k, { ...v, id: k });
        }
      }
    }
  }
  return map;
}

export function gradeSingleArm(rubricDoc, rawResponses, armName = "unnamed_arm") {
  const questions = rubricDoc.questions;
  const respMap = normalizeArmResponses(rawResponses);

  // Enforce strict 0 abstentions and exact ID parity
  for (const q of questions) {
    if (!respMap.has(q.id)) {
      throw new Error(`[${armName}] Missing response for ${q.id} (0 abstentions enforced)`);
    }
    const entry = respMap.get(q.id);
    const rawChoice = typeof entry.choice === "string" ? entry.choice.trim() : "";
    if (!LETTERS.includes(rawChoice)) {
      throw new Error(
        `[${armName}] Invalid or abstained choice "${entry.choice}" on ${q.id} (must be strictly one of A, B, C, D)`
      );
    }
  }

  let totalCorrect = 0;
  let arbCorrect = 0;
  let arbTotal = 0;
  let confCorrect = 0;
  let confTotal = 0;
  let pubCorrect = 0;
  let pubTotal = 0;
  let privCorrect = 0;
  let privTotal = 0;

  let inputTokensSum = 0;
  let outputTokensSum = 0;
  let cacheReadTokensSum = 0;
  let totalTokensSum = 0;
  let tokenItemsCount = 0;

  const perItem = [];

  for (const q of questions) {
    const entry = respMap.get(q.id);
    const choice = entry.choice.trim();
    const correct = choice === q.correct_choice;

    if (correct) totalCorrect++;
    if (q.category === "arbitrary_lookup") {
      arbTotal++;
      if (correct) arbCorrect++;
    } else {
      confTotal++;
      if (correct) confCorrect++;
    }
    if (q.subset === "public") {
      pubTotal++;
      if (correct) pubCorrect++;
    } else {
      privTotal++;
      if (correct) privCorrect++;
    }

    const usage = entry.tokens || entry.usage || entry;
    if (typeof usage.input_tokens === "number" || typeof usage.total_tokens === "number") {
      const inTok = Number(usage.input_tokens || 0);
      const outTok = Number(usage.output_tokens || 0);
      const cacheTok = Number(usage.cache_read_tokens || 0);
      const totTok = Number(usage.total_tokens ?? inTok + outTok);
      inputTokensSum += inTok;
      outputTokensSum += outTok;
      cacheReadTokensSum += cacheTok;
      totalTokensSum += totTok;
      tokenItemsCount++;
    }

    perItem.push({
      id: q.id,
      subset: q.subset,
      repo: q.repo,
      category: q.category,
      choice,
      correct_choice: q.correct_choice,
      correct,
      conversation_id: entry.conversation_id || null
    });
  }

  const n = questions.length;
  const fmtBucket = (hits, den) => ({
    correct: hits,
    total: den,
    accuracy_pct: den > 0 ? Number(((hits / den) * 100).toFixed(2)) : null
  });

  return {
    arm: armName,
    total: fmtBucket(totalCorrect, n),
    arbitrary_lookup: fmtBucket(arbCorrect, arbTotal),
    counter_intuitive_or_v1_conflict: fmtBucket(confCorrect, confTotal),
    public_subset: fmtBucket(pubCorrect, pubTotal),
    private_subset: privTotal > 0 ? fmtBucket(privCorrect, privTotal) : null,
    exact_binomial_p_vs_random_25pct: Number(exactBinomialTailPValue(totalCorrect, n, 0.25).toExponential(4)),
    token_usage:
      tokenItemsCount > 0
        ? {
            calls_with_usage: tokenItemsCount,
            total_input_tokens: inputTokensSum,
            total_output_tokens: outputTokensSum,
            total_cache_read_tokens: cacheReadTokensSum,
            total_tokens: totalTokensSum,
            mean_input_tokens_per_query: Number((inputTokensSum / tokenItemsCount).toFixed(1)),
            mean_output_tokens_per_query: Number((outputTokensSum / tokenItemsCount).toFixed(1)),
            mean_total_tokens_per_query: Number((totalTokensSum / tokenItemsCount).toFixed(1))
          }
        : null,
    per_item: perItem
  };
}

export function computePairwiseMcNemar(gradedArms) {
  const pairs = [];
  for (let i = 0; i < gradedArms.length; i++) {
    for (let j = i + 1; j < gradedArms.length; j++) {
      const a = gradedArms[i];
      const b = gradedArms[j];
      let aOnly = 0;
      let bOnly = 0;
      let bothRight = 0;
      let bothWrong = 0;
      for (let k = 0; k < a.per_item.length; k++) {
        const ak = a.per_item[k].correct;
        const bk = b.per_item[k].correct;
        if (ak && bk) bothRight++;
        else if (ak && !bk) aOnly++;
        else if (!ak && bk) bOnly++;
        else bothWrong++;
      }
      pairs.push({
        arm_a: a.arm,
        arm_b: b.arm,
        both_correct: bothRight,
        a_only_correct: aOnly,
        b_only_correct: bOnly,
        both_wrong: bothWrong,
        exact_mcnemar_two_sided_p: Number(exactMcNemarTwoSidedPValue(aOnly, bOnly).toFixed(6))
      });
    }
  }
  return pairs;
}

function verifyLockBeforeGrading(baseDir, lockPath, rubricPath) {
  const content = fs.readFileSync(lockPath, "utf8").trim().split(/\r?\n/).filter(Boolean);
  const rubricBase = path.basename(rubricPath);
  let found = false;
  for (const line of content) {
    const m = line.match(/^([0-9a-f]{64})\s+\*?(.+)$/);
    if (!m) continue;
    const [, expectedSha, relFile] = m;
    const p = path.join(baseDir, relFile.trim());
    if (fs.existsSync(p)) {
      const actualSha = crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
      if (actualSha !== expectedSha) {
        throw new Error(`LOCK_VIOLATION: ${relFile} SHA-256 mismatch (${actualSha} != ${expectedSha})`);
      }
      if (path.basename(p) === rubricBase) found = true;
    }
  }
  if (!found) {
    throw new Error(`LOCK_VIOLATION: ${rubricBase} not covered by ${path.basename(lockPath)}`);
  }
}

function runSelfTest(rubricDoc) {
  const n = rubricDoc.questions.length;
  const oracleResponses = {
    responses: rubricDoc.questions.map((q) => ({
      id: q.id,
      choice: q.correct_choice,
      input_tokens: 600,
      output_tokens: 120,
      total_tokens: 720
    }))
  };
  const antiOracleResponses = {
    responses: rubricDoc.questions.map((q) => ({
      id: q.id,
      choice: LETTERS.find((L) => L !== q.correct_choice),
      input_tokens: 400,
      output_tokens: 80,
      total_tokens: 480
    }))
  };

  const gOracle = gradeSingleArm(rubricDoc, oracleResponses, "oracle");
  const gAnti = gradeSingleArm(rubricDoc, antiOracleResponses, "anti_oracle");

  if (gOracle.total.correct !== n || gOracle.total.accuracy_pct !== 100) {
    throw new Error("SELF_TEST_FAILURE: oracle did not score 100%");
  }
  if (gAnti.total.correct !== 0 || gAnti.total.accuracy_pct !== 0) {
    throw new Error("SELF_TEST_FAILURE: anti-oracle did not score 0%");
  }
  if (gOracle.token_usage.mean_input_tokens_per_query !== 600) {
    throw new Error("SELF_TEST_FAILURE: token usage mean calculation wrong");
  }

  const mc = runMonteCarloRandomBaseline(rubricDoc.questions, DEFAULT_MC_TRIALS, DEFAULT_MC_SEED);
  if (Math.abs(mc.mean_accuracy_pct - 25.0) > 1.2) {
    throw new Error(`SELF_TEST_FAILURE: Monte Carlo mean ${mc.mean_accuracy_pct}% drifted from 25.0%`);
  }

  const pairs = computePairwiseMcNemar([gOracle, gAnti]);
  const expectedMcnemar = Number((2 / 2 ** n).toFixed(6));
  if (pairs[0].exact_mcnemar_two_sided_p !== expectedMcnemar) {
    throw new Error(`SELF_TEST_FAILURE: McNemar p-value ${pairs[0].exact_mcnemar_two_sided_p} != ${expectedMcnemar}`);
  }

  // Negative fail-closed tests for abstentions and invalid choices
  const badCases = [
    {
      name: "unknown_abstention",
      doc: { responses: rubricDoc.questions.map((q, idx) => ({ id: q.id, choice: idx === 0 ? "unknown" : q.correct_choice })) }
    },
    {
      name: "empty_choice",
      doc: { responses: rubricDoc.questions.map((q, idx) => ({ id: q.id, choice: idx === 0 ? "" : q.correct_choice })) }
    },
    {
      name: "multi_letter_hedge",
      doc: { responses: rubricDoc.questions.map((q, idx) => ({ id: q.id, choice: idx === 0 ? "A/B" : q.correct_choice })) }
    },
    {
      name: "missing_question",
      doc: { responses: rubricDoc.questions.slice(1).map((q) => ({ id: q.id, choice: q.correct_choice })) }
    }
  ];

  for (const bc of badCases) {
    let threw = false;
    try {
      gradeSingleArm(rubricDoc, bc.doc, bc.name);
    } catch {
      threw = true;
    }
    if (!threw) {
      throw new Error(`SELF_TEST_FAILURE: negative case "${bc.name}" did NOT fail closed!`);
    }
  }

  return {
    ok: true,
    rubric_questions: n,
    monte_carlo_random_baseline: mc,
    negative_abstention_guards_killed: badCases.length
  };
}

function main() {
  const args = process.argv.slice(2);
  let rubricPath = null;
  let lockPath = null;
  let responsesArg = null;
  let outPath = null;
  let selfTest = false;
  let reproduce = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--self-test") selfTest = true;
    else if (args[i] === "--reproduce") reproduce = true;
    else if (args[i] === "--rubric" && args[i + 1]) rubricPath = path.resolve(args[++i]);
    else if (args[i] === "--lock" && args[i + 1]) lockPath = path.resolve(args[++i]);
    else if (args[i] === "--responses" && args[i + 1]) responsesArg = path.resolve(args[++i]);
    else if (args[i] === "--out" && args[i + 1]) outPath = path.resolve(args[++i]);
  }

  const defaultFull = path.join(__dirname, "atomic-16q-full-rubric.json");
  const defaultPub = path.join(__dirname, "atomic-public-8q-rubric.json");
  if (!rubricPath) {
    rubricPath = fs.existsSync(defaultFull) ? defaultFull : defaultPub;
  }
  const baseDir = path.dirname(rubricPath);
  if (!lockPath) {
    const candidateLock = path.join(baseDir, "LOCK-phase4b-atomic-mcq.sha256");
    if (fs.existsSync(candidateLock)) lockPath = candidateLock;
  }
  if (lockPath && fs.existsSync(lockPath)) {
    verifyLockBeforeGrading(baseDir, lockPath, rubricPath);
  }

  const rubricDoc = JSON.parse(fs.readFileSync(rubricPath, "utf8"));

  if (selfTest) {
    const res = runSelfTest(rubricDoc);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (reproduce && !responsesArg) {
    const defaultRespDir = path.join(baseDir, "responses");
    const defaultRespFile = path.join(baseDir, "public-8q-responses.json");
    if (fs.existsSync(defaultRespFile)) responsesArg = defaultRespFile;
    else if (fs.existsSync(defaultRespDir)) responsesArg = defaultRespDir;
  }

  if (!responsesArg) {
    const mc = runMonteCarloRandomBaseline(rubricDoc.questions, DEFAULT_MC_TRIALS, DEFAULT_MC_SEED);
    console.log(JSON.stringify({ rubric: path.basename(rubricPath), monte_carlo_25pct_baseline: mc }, null, 2));
    return;
  }

  const gradedArms = [];
  const stat = fs.statSync(responsesArg);
  if (stat.isDirectory()) {
    const files = fs
      .readdirSync(responsesArg)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const f of files) {
      const doc = JSON.parse(fs.readFileSync(path.join(responsesArg, f), "utf8"));
      const armName = doc.arm || path.basename(f, ".json");
      gradedArms.push(gradeSingleArm(rubricDoc, doc, armName));
    }
  } else {
    const doc = JSON.parse(fs.readFileSync(responsesArg, "utf8"));
    if (doc.arms && typeof doc.arms === "object" && !Array.isArray(doc.arms)) {
      for (const [armName, armData] of Object.entries(doc.arms)) {
        gradedArms.push(gradeSingleArm(rubricDoc, armData, armName));
      }
    } else if (Array.isArray(doc.arms)) {
      for (const armObj of doc.arms) {
        gradedArms.push(gradeSingleArm(rubricDoc, armObj, armObj.arm || "unnamed_arm"));
      }
    } else {
      const armName = doc.arm || path.basename(responsesArg, ".json");
      gradedArms.push(gradeSingleArm(rubricDoc, doc, armName));
    }
  }

  const report = {
    benchmark_id: rubricDoc.benchmark_id,
    rubric_file: path.basename(rubricPath),
    question_count: rubricDoc.questions.length,
    lock_verified: Boolean(lockPath && fs.existsSync(lockPath)),
    monte_carlo_random_25pct_baseline: runMonteCarloRandomBaseline(
      rubricDoc.questions,
      DEFAULT_MC_TRIALS,
      DEFAULT_MC_SEED
    ),
    arms: gradedArms,
    pairwise_mcnemar: gradedArms.length > 1 ? computePairwiseMcNemar(gradedArms) : []
  };

  const jsonOut = JSON.stringify(report, null, 2) + "\n";
  if (outPath) {
    fs.writeFileSync(outPath, jsonOut.replace(/\r\n/g, "\n"), "utf8");
  }
  process.stdout.write(jsonOut);
}

if (path.resolve(process.argv[1] || "") === __filename) {
  main();
}
