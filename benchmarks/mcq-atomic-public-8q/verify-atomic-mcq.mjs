#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PREREG_SEED = 20270102;
const LETTERS = ["A", "B", "C", "D"];
const MAX_OPTION_WORDS = 15;
const MAX_OPTION_CHARS = 110;
const MAX_CHAR_RATIO = 1.45;

// Irreversible SHA-256("phase4b-priv:" + lower_token) digests so this public-safe
// verifier script contains zero plaintext private repository or project tokens.
const PRIVATE_TOKEN_SHA256 = new Set([
  "2572bd685496084bab1aba6a8129d4d4213e1ff821b954e83dfb272d456241b5",
  "40fad60f33d6ff86be32cb4d54860e9517a73a7421da74adaba98adcef9d2b1f",
  "446e929f0b5ddb9306203cf962816c9f98de4f3da3a2f2c141cb33b57c80f0f9",
  "064cc58d817e67393e082b60427ad4694c1af3bf43944a8f5d6004a3b7c4d0f5",
  "683d01194a510d79a686c0038008103ec1ac2c2e16c722ec9fe622d83cb66529",
  "3df76c994c60a6ba0286c66a5393ac7dbca74ff6515cd0becde9efce9a934d93",
  "5a62391c7e9b32b5f21dcd5499c6201db79b2107b406040f20812bec6dc3dd8a",
  "f809b2ae8c71f75cf6b19d8af4a6e6a5619d97cdf2509add3b65a665e0f42b0c",
  "6bd27941502261323c946540984a297a9104073ce13d8ed607da195183a7923e",
  "8b4bc854d6c01206904e9d3ab23e4352a221d7b30922ccb128cf0cf52e44fce0",
  "5244c2571db6bf4efb26d607d89a60dbabda1bc743cf6b9b9d97c59423ad375d",
  "6c69d3ee2039c59c115c39fe932868aec15ea3d18df612f46de53ec1541d5ddf",
  "b51e1c9ef2c73f899f7d18d6e75db4c16ba7fa7c18d88ae690dbf57bef28ea6a",
  "38d396c35baca6102ef4696f224dd2d2cdadd28e974dc42a27d120cf3bb7021d",
  "52bdd4d0af5fe85e0e8c4ba1cf726fb5685cf2e519cf83ed9769eba9096aed2a",
  "b12f66553f8747907ddff61e59f561ed6a63227f3d7240f7596f676cff6a6754",
  "8c030e7af8a52be07c231acc382cd338ed8114daf6851b2c5388d381dafd8b76"
]);

const FORBIDDEN_JARGON_PATTERNS = [
  /\bTruth\s+Core\b/i,
  /\btruth_core\b/i,
  /\bAuxiliary\b/i,
  /\bdo_not_assert\b/i,
  /\bontology\.(?:json|ttl|md)\b/i,
  /\bconclusion\//i,
  /\bdebates\//i,
  /(?:^|[\s"'`(]):(?:solid|guard|agnostic|refuted|verified|conditional|provisional)\b/i,
  /\bOpenLLMWiki\b/,
  /\bv2\.[01]\b/i,
  /\bSHACL\b/i,
  /\bSPARQL\b/i,
  /\bshapes\.ttl\b/i,
  /\bDual-Zone\b/i,
  /\bLegacy-v1\b/i
];

const STEM_POLARITY_CUE_PATTERNS = [
  /\bcounter-?intuitive(?:ly)?\b/i,
  /\bsurprising(?:ly)?\b/i,
  /\bunexpected(?:ly)?\b/i,
  /\bparadox(?:ical(?:ly)?)?\b/i,
  /\bcontrary\s+to\s+intuition\b/i,
  /\bironic(?:ally)?\b/i,
  /\bsubtle\s+bug\b/i,
  /\bdespite\b/i,
  /\beven\s+though\b/i,
  /\bactually\b/i,
  /\bshocking(?:ly)?\b/i,
  /\banomal(?:y|ous)\b/i,
  /\bplot\s+twist\b/i,
  /\btrick\s+question\b/i
];

export function expectedChoiceForId(id, seed = PREREG_SEED) {
  const hex = crypto.createHash("sha256").update(`${seed}:${id}`, "utf8").digest("hex");
  return LETTERS[parseInt(hex.slice(0, 8), 16) % 4];
}

export function countWords(text) {
  const trimmed = String(text).trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function hashPrivateToken(token) {
  return crypto.createHash("sha256").update(`phase4b-priv:${token.toLowerCase()}`, "utf8").digest("hex");
}

function checkPureLfUtf8NoBom(filePath, errors) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    errors.push(`${path.basename(filePath)}: UTF-8 BOM detected (must be UTF-8 No-BOM)`);
  }
  if (buf.includes(0x0d)) {
    errors.push(`${path.basename(filePath)}: CR (\\r) byte detected (must be pure LF)`);
  }
  return buf;
}

export function scanPrivateTokens(text, label, errors, extraPlainTokens = new Set(), extraHashes = PRIVATE_TOKEN_SHA256) {
  const lower = text.toLowerCase();
  for (const plain of extraPlainTokens) {
    if (plain && lower.includes(plain.toLowerCase())) {
      errors.push(`${label}: leaked private token "${plain}"`);
    }
  }
  const tokens = lower.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || [];
  for (const tok of tokens) {
    const h = hashPrivateToken(tok);
    if (extraHashes.has(h)) {
      errors.push(`${label}: leaked private identifier matching hash ${h.slice(0, 12)}...`);
    }
  }
}

function scanJargonInString(str, label, errors) {
  for (const re of FORBIDDEN_JARGON_PATTERNS) {
    if (re.test(str)) {
      errors.push(`${label}: forbidden schema/jargon pattern ${re} matched in "${str.slice(0, 90)}"`);
    }
  }
}

function scanStemPolarityCues(prompt, label, errors) {
  for (const re of STEM_POLARITY_CUE_PATTERNS) {
    if (re.test(prompt)) {
      errors.push(`${label}: stem polarity-cue giveaway ${re} matched in prompt`);
    }
  }
}

export function validateQuestionSet(rubricDoc, questionsOnlyDoc, opts = {}) {
  const {
    expectedTotal = 16,
    expectedPublic = 8,
    expectedPrivate = 8,
    expectedArbitrary = 4,
    expectedConflict = 12,
    isPublicOnlyFile = false,
    privatePlainTokens = new Set(),
    privateHashes = PRIVATE_TOKEN_SHA256
  } = opts;

  const errors = [];
  if (!rubricDoc || !Array.isArray(rubricDoc.questions)) {
    errors.push("Rubric JSON missing questions[] array");
    return errors;
  }
  if (!questionsOnlyDoc || !Array.isArray(questionsOnlyDoc.questions)) {
    errors.push("Questions-only JSON missing questions[] array");
    return errors;
  }

  if (rubricDoc.questions.length !== expectedTotal) {
    errors.push(`Expected ${expectedTotal} rubric questions, got ${rubricDoc.questions.length}`);
  }
  if (questionsOnlyDoc.questions.length !== expectedTotal) {
    errors.push(`Expected ${expectedTotal} blinded questions, got ${questionsOnlyDoc.questions.length}`);
  }

  const seenIds = new Set();
  const repoCounts = new Map();
  const choiceCounts = { A: 0, B: 0, C: 0, D: 0 };
  let pubCount = 0;
  let privCount = 0;
  let arbCount = 0;
  let confCount = 0;

  for (let i = 0; i < rubricDoc.questions.length; i++) {
    const rq = rubricDoc.questions[i];
    const bq = questionsOnlyDoc.questions[i];
    const qLabel = rq?.id || `index_${i}`;

    if (!rq || typeof rq !== "object") {
      errors.push(`${qLabel}: invalid rubric entry`);
      continue;
    }
    if (seenIds.has(rq.id)) {
      errors.push(`${qLabel}: duplicate question id`);
    }
    seenIds.add(rq.id);

    if (rq.subset === "public") {
      pubCount++;
      if (!/^AMCQ-P0[1-8]$/.test(rq.id)) {
        errors.push(`${qLabel}: public question id must match AMCQ-P01..P08`);
      }
    } else if (rq.subset === "private") {
      privCount++;
      if (!/^AMCQ-X0[1-8]$/.test(rq.id)) {
        errors.push(`${qLabel}: private question id must match AMCQ-X01..X08`);
      }
    } else {
      errors.push(`${qLabel}: invalid subset "${rq.subset}"`);
    }

    if (isPublicOnlyFile && rq.subset !== "public") {
      errors.push(`${qLabel}: non-public question present in public file`);
    }

    repoCounts.set(rq.repo, (repoCounts.get(rq.repo) || 0) + 1);

    if (rq.category === "arbitrary_lookup") {
      arbCount++;
    } else if (rq.category === "counter_intuitive_or_v1_conflict") {
      confCount++;
    } else {
      errors.push(`${qLabel}: invalid category "${rq.category}"`);
    }

    // Blinded questions-only strict key check
    if (!bq || typeof bq !== "object") {
      errors.push(`${qLabel}: missing matching blinded question entry`);
    } else {
      const allowedKeys = ["id", "subset", "repo", "prompt", "options"];
      const actualKeys = Object.keys(bq);
      if (
        actualKeys.length !== allowedKeys.length ||
        !allowedKeys.every((k) => actualKeys.includes(k))
      ) {
        errors.push(`${qLabel}: blinded entry must have strictly {id, subset, repo, prompt, options}, got {${actualKeys.join(", ")}}`);
      }
      if (
        bq.id !== rq.id ||
        bq.subset !== rq.subset ||
        bq.repo !== rq.repo ||
        bq.prompt !== rq.prompt ||
        JSON.stringify(bq.options) !== JSON.stringify(rq.options)
      ) {
        errors.push(`${qLabel}: blinded question entry differs from rubric entry`);
      }
    }

    // Law 2: IID crypto PRNG correct_choice check
    const expectedLetter = expectedChoiceForId(rq.id, PREREG_SEED);
    if (!LETTERS.includes(rq.correct_choice)) {
      errors.push(`${qLabel}: invalid correct_choice "${rq.correct_choice}"`);
    } else {
      choiceCounts[rq.correct_choice]++;
      if (rq.correct_choice !== expectedLetter) {
        errors.push(`${qLabel}: correct_choice "${rq.correct_choice}" violates Law 2 PRNG seed=${PREREG_SEED} (expected "${expectedLetter}")`);
      }
    }

    // Stem checks (Law 3 + #85 polarity ban)
    if (typeof rq.prompt !== "string" || rq.prompt.trim().length < 20) {
      errors.push(`${qLabel}: prompt too short or missing`);
    } else {
      scanJargonInString(rq.prompt, `${qLabel}.prompt`, errors);
      scanStemPolarityCues(rq.prompt, `${qLabel}.prompt`, errors);
    }

    // Law 1: Short Single-Fact Atomic Choices
    if (!rq.options || typeof rq.options !== "object") {
      errors.push(`${qLabel}: missing options object`);
      continue;
    }
    const optKeys = Object.keys(rq.options);
    if (optKeys.length !== 4 || !LETTERS.every((L) => optKeys.includes(L))) {
      errors.push(`${qLabel}: options must have strictly keys A, B, C, D`);
      continue;
    }

    const charLengths = [];
    const wordLengths = [];
    const seenOptionTexts = new Set();

    for (const L of LETTERS) {
      const text = rq.options[L];
      if (typeof text !== "string" || !text.trim()) {
        errors.push(`${qLabel}.options.${L}: empty or non-string`);
        continue;
      }
      if (text.includes("\n") || text.includes(";")) {
        errors.push(`${qLabel}.options.${L}: multi-line or semicolon compound clause forbidden`);
      }
      const words = countWords(text);
      const chars = [...text].length;
      if (words > MAX_OPTION_WORDS) {
        errors.push(`${qLabel}.options.${L}: ${words} words exceeds <= ${MAX_OPTION_WORDS} limit`);
      }
      if (chars > MAX_OPTION_CHARS) {
        errors.push(`${qLabel}.options.${L}: ${chars} chars exceeds <= ${MAX_OPTION_CHARS} limit`);
      }
      if (/\b(?:etc\.|and\s+so\s+on|benign\s+wall-clock)\b/i.test(text)) {
        errors.push(`${qLabel}.options.${L}: vague strawman filler token forbidden`);
      }
      const norm = text.trim().toLowerCase();
      if (seenOptionTexts.has(norm)) {
        errors.push(`${qLabel}.options.${L}: duplicate option text`);
      }
      seenOptionTexts.add(norm);

      scanJargonInString(text, `${qLabel}.options.${L}`, errors);
      charLengths.push(chars);
      wordLengths.push(words);
    }

    if (charLengths.length === 4) {
      const minC = Math.min(...charLengths);
      const maxC = Math.max(...charLengths);
      const ratio = maxC / Math.max(1, minC);
      if (ratio > MAX_CHAR_RATIO) {
        errors.push(`${qLabel}: option max_chars/min_chars = ${ratio.toFixed(3)} (${maxC}/${minC}) exceeds <= ${MAX_CHAR_RATIO}`);
      }
      const minW = Math.min(...wordLengths);
      const maxW = Math.max(...wordLengths);
      if (maxW / Math.max(1, minW) > 1.65) {
        errors.push(`${qLabel}: option word-count specificity asymmetry (${minW}..${maxW} words)`);
      }
    }

    // Strict 2x2 crossed factorial verification when option_design === "factorial_2x2"
    if (rq.option_design === "factorial_2x2") {
      const f1 = rq.factorial_factors?.factor1;
      const f2 = rq.factorial_factors?.factor2;
      if (!Array.isArray(f1) || f1.length !== 2 || !Array.isArray(f2) || f2.length !== 2) {
        errors.push(`${qLabel}: factorial_2x2 must declare factorial_factors.factor1[2] and factor2[2]`);
      } else {
        const cells = new Set();
        const f1Counts = [0, 0];
        const f2Counts = [0, 0];
        for (const L of LETTERS) {
          const text = rq.options[L];
          const m1 = f1.map((sub) => text.includes(sub));
          const m2 = f2.map((sub) => text.includes(sub));
          if (m1.filter(Boolean).length !== 1 || m2.filter(Boolean).length !== 1) {
            errors.push(`${qLabel}.options.${L}: does not cleanly match exactly 1 variant of each 2x2 factor`);
          } else {
            const i1 = m1.indexOf(true);
            const i2 = m2.indexOf(true);
            f1Counts[i1]++;
            f2Counts[i2]++;
            cells.add(`${i1}:${i2}`);
          }
        }
        if (cells.size !== 4 || f1Counts[0] !== 2 || f1Counts[1] !== 2 || f2Counts[0] !== 2 || f2Counts[1] !== 2) {
          errors.push(`${qLabel}: broken 2x2 factorial balance (cells=${cells.size}, f1=${f1Counts}, f2=${f2Counts})`);
        }
      }
    } else if (rq.option_design !== "atomic_1d") {
      errors.push(`${qLabel}: option_design must be "atomic_1d" or "factorial_2x2"`);
    }

    // Check rubric notes & evidence for forbidden jargon and primary raw/ grounding
    if (!Array.isArray(rq.primary_raw_sources) || rq.primary_raw_sources.length === 0) {
      errors.push(`${qLabel}: missing primary_raw_sources[]`);
    } else {
      for (const src of rq.primary_raw_sources) {
        scanJargonInString(JSON.stringify(src), `${qLabel}.primary_raw_sources`, errors);
      }
    }
    if (typeof rq.distractor_trap_note !== "string" || rq.distractor_trap_note.trim().length < 15) {
      errors.push(`${qLabel}: missing distractor_trap_note`);
    } else {
      scanJargonInString(rq.distractor_trap_note, `${qLabel}.distractor_trap_note`, errors);
    }
  }

  if (pubCount !== expectedPublic) {
    errors.push(`Expected ${expectedPublic} public questions, got ${pubCount}`);
  }
  if (privCount !== expectedPrivate) {
    errors.push(`Expected ${expectedPrivate} private questions, got ${privCount}`);
  }
  if (arbCount !== expectedArbitrary) {
    errors.push(`Expected ${expectedArbitrary} arbitrary_lookup items, got ${arbCount}`);
  }
  if (confCount !== expectedConflict) {
    errors.push(`Expected ${expectedConflict} counter_intuitive_or_v1_conflict items, got ${confCount}`);
  }

  for (const [repo, count] of repoCounts.entries()) {
    if (count !== 2) {
      errors.push(`Repo "${repo}" must have exactly 2 questions, got ${count}`);
    }
  }

  if (expectedTotal === 16 && choiceCounts.A === 4 && choiceCounts.B === 4 && choiceCounts.C === 4 && choiceCounts.D === 4) {
    errors.push("Law 2 violation: forced 4A/4B/4C/4D quota detected");
  }

  if (isPublicOnlyFile) {
    scanPrivateTokens(JSON.stringify(rubricDoc), "public-rubric", errors, privatePlainTokens, privateHashes);
    scanPrivateTokens(JSON.stringify(questionsOnlyDoc), "public-questions-only", errors, privatePlainTokens, privateHashes);
  }

  return errors;
}

function verifyLockFile(baseDir, lockPath, errors) {
  const buf = checkPureLfUtf8NoBom(lockPath, errors);
  const lines = buf.toString("utf8").trim().split("\n").filter(Boolean);
  if (lines.length < 2) {
    errors.push(`${path.basename(lockPath)}: expected at least 2 locked JSON files, got ${lines.length}`);
  }
  for (const line of lines) {
    const m = line.match(/^([0-9a-f]{64})\s+\*?(.+)$/);
    if (!m) {
      errors.push(`${path.basename(lockPath)}: malformed sha256 line "${line}"`);
      continue;
    }
    const [, expectedSha, relFile] = m;
    const targetPath = path.join(baseDir, relFile.trim());
    if (!fs.existsSync(targetPath)) {
      errors.push(`${path.basename(lockPath)}: missing locked file "${relFile}"`);
      continue;
    }
    const targetBuf = checkPureLfUtf8NoBom(targetPath, errors);
    const actualSha = crypto.createHash("sha256").update(targetBuf).digest("hex");
    if (actualSha !== expectedSha) {
      errors.push(`${relFile}: SHA-256 mismatch (expected ${expectedSha}, got ${actualSha})`);
    }
  }
}

function runSelfTestMutations(sampleRubric, sampleBlind, isPublicOnly, privatePlainTokens) {
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const baseOpts = isPublicOnly
    ? {
        expectedTotal: 8,
        expectedPublic: 8,
        expectedPrivate: 0,
        expectedArbitrary: 2,
        expectedConflict: 6,
        isPublicOnlyFile: true,
        privatePlainTokens
      }
    : {
        expectedTotal: 16,
        expectedPublic: 8,
        expectedPrivate: 8,
        expectedArbitrary: 4,
        expectedConflict: 12,
        isPublicOnlyFile: false,
        privatePlainTokens
      };

  const mutations = [
    {
      name: "option_exceeds_15_words",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        const longOpt = "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen.";
        r.questions[0].options.A = longOpt;
        b.questions[0].options.A = longOpt;
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "option_exceeds_110_chars",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        const wideOpt = " Supercalifragilisticexpialidocious ".repeat(4).trim();
        r.questions[0].options.A = wideOpt;
        b.questions[0].options.A = wideOpt;
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "char_ratio_exceeds_1_45",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        r.questions[2].options.A = "Short 32 checks.";
        b.questions[2].options.A = "Short 32 checks.";
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "broken_2x2_factorial_majority_leak",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        const idx = r.questions.findIndex((q) => q.option_design === "factorial_2x2");
        const f1 = r.questions[idx].factorial_factors.factor1;
        const targetL = LETTERS.find((L) => r.questions[idx].options[L].includes(f1[1]));
        const broken = r.questions[idx].options[targetL].replace(f1[1], f1[0]) + " extra";
        r.questions[idx].options[targetL] = broken;
        b.questions[idx].options[targetL] = broken;
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "tampered_prng_correct_choice",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        r.questions[0].correct_choice = r.questions[0].correct_choice === "A" ? "D" : "A";
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "forbidden_jargon_leak",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        r.questions[0].prompt += " Check Truth Core partition.";
        b.questions[0].prompt = r.questions[0].prompt;
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "stem_polarity_cue_giveaway",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        r.questions[0].prompt = "What counterintuitive result was observed? " + r.questions[0].prompt;
        b.questions[0].prompt = r.questions[0].prompt;
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "unblinded_field_in_questions_only",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        b.questions[0].correct_choice = r.questions[0].correct_choice;
        return validateQuestionSet(r, b, baseOpts);
      }
    },
    {
      name: "private_token_in_public_bundle",
      run() {
        const r = clone(sampleRubric);
        const b = clone(sampleBlind);
        const pubR = { ...r, questions: r.questions.filter((q) => q.subset === "public") };
        const pubB = { ...b, questions: b.questions.filter((q) => q.subset === "public") };
        const syntheticTok = "synthetic-private-canary-slug";
        const augmentedHashes = new Set([...PRIVATE_TOKEN_SHA256, hashPrivateToken(syntheticTok)]);
        pubR.questions[0].distractor_trap_note += ` (${syntheticTok})`;
        return validateQuestionSet(pubR, pubB, {
          expectedTotal: 8,
          expectedPublic: 8,
          expectedPrivate: 0,
          expectedArbitrary: 2,
          expectedConflict: 6,
          isPublicOnlyFile: true,
          privatePlainTokens,
          privateHashes: augmentedHashes
        });
      }
    }
  ];

  for (const m of mutations) {
    const errs = m.run();
    if (errs.length === 0) {
      throw new Error(`SELF_TEST_FAILURE: negative mutation "${m.name}" did NOT fail closed!`);
    }
  }
  return mutations.length;
}

function main() {
  const args = process.argv.slice(2);
  let baseDir = __dirname;
  let selfTest = false;
  let forcePublicOnly = false;
  let customLock = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--self-test") selfTest = true;
    else if (args[i] === "--public-only") forcePublicOnly = true;
    else if (args[i] === "--dir" && args[i + 1]) baseDir = path.resolve(args[++i]);
    else if (args[i] === "--lock" && args[i + 1]) customLock = path.resolve(args[++i]);
  }

  const errors = [];
  const fullRubricPath = path.join(baseDir, "atomic-16q-full-rubric.json");
  const fullBlindPath = path.join(baseDir, "atomic-16q-questions-only.json");
  const pubRubricPath = path.join(baseDir, "atomic-public-8q-rubric.json");
  const pubBlindPath = path.join(baseDir, "atomic-public-8q-questions-only.json");
  const defaultLockPath = customLock || path.join(baseDir, "LOCK-phase4b-atomic-mcq.sha256");

  const hasFull16 = !forcePublicOnly && fs.existsSync(fullRubricPath) && fs.existsSync(fullBlindPath);
  const privatePlainTokens = new Set();

  // Verify scripts themselves have pure LF, no BOM, and 0 private tokens
  for (const scriptName of ["verify-atomic-mcq.mjs", "grade-atomic-mcq.mjs"]) {
    const sp = path.join(baseDir, scriptName);
    if (fs.existsSync(sp)) {
      const sbuf = checkPureLfUtf8NoBom(sp, errors);
      scanPrivateTokens(sbuf.toString("utf8"), scriptName, errors, privatePlainTokens);
    }
  }

  let fullRubric = null;
  let fullBlind = null;

  if (hasFull16) {
    const frBuf = checkPureLfUtf8NoBom(fullRubricPath, errors);
    const fbBuf = checkPureLfUtf8NoBom(fullBlindPath, errors);
    fullRubric = JSON.parse(frBuf.toString("utf8"));
    fullBlind = JSON.parse(fbBuf.toString("utf8"));

    for (const q of fullRubric.questions || []) {
      if (q.subset === "private" && q.repo) {
        privatePlainTokens.add(q.repo);
      }
    }

    errors.push(
      ...validateQuestionSet(fullRubric, fullBlind, {
        expectedTotal: 16,
        expectedPublic: 8,
        expectedPrivate: 8,
        expectedArbitrary: 4,
        expectedConflict: 12,
        isPublicOnlyFile: false,
        privatePlainTokens
      })
    );
  }

  if (!fs.existsSync(pubRubricPath) || !fs.existsSync(pubBlindPath)) {
    errors.push("Missing atomic-public-8q-rubric.json or atomic-public-8q-questions-only.json");
  } else {
    const prBuf = checkPureLfUtf8NoBom(pubRubricPath, errors);
    const pbBuf = checkPureLfUtf8NoBom(pubBlindPath, errors);
    const pubRubric = JSON.parse(prBuf.toString("utf8"));
    const pubBlind = JSON.parse(pbBuf.toString("utf8"));

    errors.push(
      ...validateQuestionSet(pubRubric, pubBlind, {
        expectedTotal: 8,
        expectedPublic: 8,
        expectedPrivate: 0,
        expectedArbitrary: 2,
        expectedConflict: 6,
        isPublicOnlyFile: true,
        privatePlainTokens
      })
    );

    if (hasFull16 && fullRubric && fullBlind) {
      const projectedRubric = fullRubric.questions.filter((q) => q.subset === "public");
      const projectedBlind = fullBlind.questions.filter((q) => q.subset === "public");
      if (JSON.stringify(projectedRubric) !== JSON.stringify(pubRubric.questions)) {
        errors.push("atomic-public-8q-rubric.json questions[] does not match public projection of atomic-16q-full-rubric.json");
      }
      if (JSON.stringify(projectedBlind) !== JSON.stringify(pubBlind.questions)) {
        errors.push("atomic-public-8q-questions-only.json questions[] does not match public projection of atomic-16q-questions-only.json");
      }
    }

    if (fs.existsSync(defaultLockPath)) {
      verifyLockFile(baseDir, defaultLockPath, errors);
    }

    if (errors.length > 0) {
      console.error("VERIFY_ATOMIC_MCQ_FAILED:");
      for (const e of errors) console.error(`  - ${e}`);
      process.exit(1);
    }

    let mutationsChecked = 0;
    if (selfTest) {
      mutationsChecked = runSelfTestMutations(
        hasFull16 ? fullRubric : pubRubric,
        hasFull16 ? fullBlind : pubBlind,
        !hasFull16,
        privatePlainTokens
      );
    }

    const summary = {
      ok: true,
      mode: hasFull16 ? "full-16q+public-8q" : "public-8q-standalone",
      seed: PREREG_SEED,
      lock_verified: fs.existsSync(defaultLockPath),
      self_test_negative_mutations_killed: selfTest ? mutationsChecked : 0
    };
    console.log(JSON.stringify(summary, null, 2));
  }

  if (errors.length > 0) {
    console.error("VERIFY_ATOMIC_MCQ_FAILED:");
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
}

if (path.resolve(process.argv[1] || "") === __filename) {
  main();
}
