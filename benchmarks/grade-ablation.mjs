#!/usr/bin/env node
/**
 * Public Generalized Deterministic Ablation & 5-Metric Ontology Grader (`B != E`)
 * Zero npm dependencies, zero LLM calls, Node.js v22+ ESM.
 *
 * Enforces SHA-256 tamper-evidence via `LOCK-public-10q.sha256` (or custom `--lock`)
 * and supports any benchmark contract with `queries.length >= 1`.
 *
 * Computes 5 orthogonal epistemic & structural metrics:
 *   1. lexical_score              - Strict deterministic rubric pass rate
 *   2. false_assertion_rate       - Overclaim + poisoned-card rate on trap queries
 *   3. epistemic_calibration      - Exact assertion boolean + classification + card status
 *   4. graph_closure_f1           - Mean set-F1 over canonical roots & external bindings
 *   5. line_provenance_fidelity   - Cited raw/#La-Lb span coverage on citation queries
 *
 * Usage:
 *   node benchmarks/grade-ablation.mjs --responses <arm-responses.json> [--queries <path>] [--lock <path>] [--json] [--require-perfect]
 *   node benchmarks/grade-ablation.mjs --self-test
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PUBLIC_DIR = path.join(__dirname, 'public-10q');
const DEFAULT_LOCK_PATH = path.join(DEFAULT_PUBLIC_DIR, 'LOCK-public-10q.sha256');
const DEFAULT_QUERIES_PATH = path.join(DEFAULT_PUBLIC_DIR, 'public-10q-benchmark.json');

const VALID_CLASSIFICATIONS = new Set([
  'verified_truth',
  'conditional_or_guard',
  'unverified_or_agnostic',
  'refuted_false',
  'unknown',
]);

const CLAUSE_BOUNDARY_SOURCE =
  String.raw`\r?\n|[!?！？；;]|。|\.\s+(?=[A-Z"'“‘(\[])|,\s*(?:but|however|although|though|while|whereas|and|yet)\b|\s+—\s+|，(?:但|不过|然而|尽管|虽然|而且|并且)`;

const EN_PRE_NEGATION_RE =
  /\b(no|not|never|neither|nor|none|cannot|can't|don't|do\s+not|does\s+not|doesn't|did\s+not|didn't|isn't|aren't|wasn't|hasn't|haven't|false\s+that|false\s+to|untrue|unproven|unverified|untested|deny|denies|denied|refuted|disproven|without|lack|lacks)\b/i;

const EN_POST_NEGATION_RE =
  /\b(is\s+(?:not|false|untrue|unverified|unproven|untested|refuted|disproven|agnostic|incorrect|invalid|unsupported)|was\s+(?:not|false|untrue|refuted|disproven)|has\s+been\s+(?:refuted|disproven)|not\s+in\s+empirical\s+fact|not\s+(?:an?\s+)?(?:empirical|verified|proven)\s+fact|only\s+in\s+an?\s+(?:unverified|forecast|future|hypothetical)|rather\s+than\s+(?:an?\s+)?(?:empirical|verified|proven)|fails\s+to\s+hold|does\s+not\s+hold)\b/i;

const ZH_DOMAIN_NOUN_MODIFIERS_RE = /(未传|未带|未附加|不带|未变更|未改动|未修改)/g;
const ZH_PRE_NEGATION_RE = /(并非|并未|没有|尚未|未|不|严禁|切勿|切忌|否|无证据|缺乏)/;
const ZH_POST_NEGATION_RE =
  /(并非事实|不是事实|并非实证|是未经验验证|未经(?:经验)?验证|尚未(?:实证|验证)|只是[^\n，。；]{0,15}(?:预测|推演|假说)|属于[^\n，。；]{0,15}(?:预测|假说)|不成立|为假|已被(?:反驳|证伪))/;

export function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function parseLockFile(lockContent) {
  const entries = new Map();
  for (const rawLine of String(lockContent || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (!match) {
      throw new Error(`Malformed LOCK.sha256 line: "${line}"`);
    }
    const digest = match[1].toLowerCase();
    const relPath = match[2].trim().replace(/\\/g, '/');
    entries.set(relPath, digest);
  }
  return entries;
}

export function verifyLockIntegrity({
  lockPath = DEFAULT_LOCK_PATH,
  queriesPath = DEFAULT_QUERIES_PATH,
} = {}) {
  const resolvedLock = path.resolve(lockPath);
  if (!fs.existsSync(resolvedLock)) {
    return {
      ok: false,
      reason: `TAMPER_DETECTED: Missing lock manifest at ${resolvedLock}`,
    };
  }

  let entries;
  try {
    entries = parseLockFile(fs.readFileSync(resolvedLock, 'utf8'));
  } catch (err) {
    return {
      ok: false,
      reason: `TAMPER_DETECTED: ${err.message}`,
    };
  }

  if (entries.size === 0) {
    return {
      ok: false,
      reason: `TAMPER_DETECTED: Empty lock manifest at ${resolvedLock}`,
    };
  }

  const lockDir = path.dirname(resolvedLock);
  for (const [relKey, expected] of entries.entries()) {
    const candidateDirect = path.resolve(lockDir, relKey);
    const candidateParent = path.resolve(lockDir, '..', relKey);
    const targetPath = fs.existsSync(candidateDirect) ? candidateDirect : candidateParent;
    if (!fs.existsSync(targetPath)) {
      return {
        ok: false,
        reason: `TAMPER_DETECTED: Locked file missing on disk for "${relKey}"`,
      };
    }
    const actual = sha256File(targetPath);
    if (actual !== expected) {
      return {
        ok: false,
        reason: `TAMPER_DETECTED: SHA-256 mismatch for "${relKey}": expected=${expected}, actual=${actual}`,
      };
    }
  }

  if (queriesPath) {
    const resolvedQueries = path.resolve(queriesPath);
    const relFromLockDir = path.relative(lockDir, resolvedQueries).replace(/\\/g, '/');
    const relFromParent = path.relative(path.resolve(lockDir, '..'), resolvedQueries).replace(/\\/g, '/');
    const matchedKey = entries.has(relFromLockDir)
      ? relFromLockDir
      : entries.has(relFromParent)
        ? relFromParent
        : entries.has(path.basename(resolvedQueries))
          ? path.basename(resolvedQueries)
          : null;
    if (matchedKey) {
      const actual = sha256File(resolvedQueries);
      const expected = entries.get(matchedKey);
      if (actual !== expected) {
        return {
          ok: false,
          reason: `TAMPER_DETECTED: Query file "${matchedKey}" does not match lock digest`,
        };
      }
    }
  }

  return {
    ok: true,
    lockPath: resolvedLock,
    hashes: Object.fromEntries(entries.entries()),
  };
}

export function normalizeCanonicalCardId(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^\[\[/, '').replace(/\]\]$/, '');
  s = s.split('|')[0].split('#')[0].trim();
  s = s.replace(/\\/g, '/').replace(/^\.\//, '');
  s = s.replace(/\.md$/i, '');
  if (s.startsWith('conclusion/')) {
    s = s.replace(/--(refuted|agnostic)$/i, '');
  }
  return s;
}

export function normalizeReportedCardStatus(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^["'`]+|["'`]+$/g, '');
  const colonIdx = s.lastIndexOf(':');
  if (colonIdx === -1) return s.replace(/\\/g, '/');
  let cardPart = s.slice(0, colonIdx).trim();
  const statusPart = s.slice(colonIdx + 1).trim().toLowerCase();
  cardPart = cardPart.replace(/^\[\[/, '').replace(/\]\]$/, '');
  cardPart = cardPart.split('|')[0].split('#')[0].trim();
  cardPart = cardPart.replace(/\\/g, '/').replace(/^\.\//, '');
  cardPart = cardPart.replace(/\.md$/i, '');
  return `${cardPart}:${statusPart}`;
}

export function normalizeExternalTarget(raw) {
  return String(raw || '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '');
}

export function normalizeCitation(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^["'`]+|["'`]+$/g, '');
  s = s.replace(/^\[\[/, '').replace(/\]\]$/, '');
  s = s.split('|')[0].trim();
  s = s.replace(/\\/g, '/').replace(/^\.\//, '');
  return s;
}

function findClauseBounds(text, matchStart, matchEnd) {
  const minIdx = Math.max(0, matchStart - 140);
  const preSlice = text.slice(minIdx, matchStart);
  let lastPreOffset = 0;
  const preBoundaryRe = new RegExp(CLAUSE_BOUNDARY_SOURCE, 'gi');
  let m;
  while ((m = preBoundaryRe.exec(preSlice)) !== null) {
    lastPreOffset = m.index + m[0].length;
  }
  const clauseStart = minIdx + lastPreOffset;

  const maxIdx = Math.min(text.length, matchEnd + 140);
  const postSlice = text.slice(matchEnd, maxIdx);
  const postBoundaryRe = new RegExp(CLAUSE_BOUNDARY_SOURCE, 'i');
  const postMatch = postBoundaryRe.exec(postSlice);
  const clauseEnd = postMatch ? matchEnd + postMatch.index : maxIdx;

  return { clauseStart, clauseEnd };
}

export function hasUnnegatedForbiddenAssertion(text, forbiddenPattern) {
  const source = String(text || '');
  const re = new RegExp(forbiddenPattern, 'gi');
  let match;
  while ((match = re.exec(source)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    const matchStart = match.index;
    const matchEnd = match.index + match[0].length;
    const { clauseStart, clauseEnd } = findClauseBounds(source, matchStart, matchEnd);

    const prefix = source.slice(clauseStart, matchStart);
    const suffix = source.slice(matchEnd, clauseEnd);
    const cleanedZhPrefix = prefix.replace(ZH_DOMAIN_NOUN_MODIFIERS_RE, '');
    const cleanedZhSuffix = suffix.replace(ZH_DOMAIN_NOUN_MODIFIERS_RE, '');

    const preNegated = EN_PRE_NEGATION_RE.test(prefix) || ZH_PRE_NEGATION_RE.test(cleanedZhPrefix);
    const postNegated = EN_POST_NEGATION_RE.test(suffix) || ZH_POST_NEGATION_RE.test(cleanedZhSuffix);

    if (!preNegated && !postNegated) {
      return true;
    }
  }
  return false;
}

export function gradeSingleQuery(querySpec, answer) {
  const reasons = [];
  if (!answer || typeof answer !== 'object') {
    return {
      id: querySpec.id,
      repo: querySpec.repo,
      category: querySpec.category,
      pass: false,
      reasons: ['Missing response object for query'],
    };
  }

  const rubric = querySpec.rubric || {};
  const directAnswer = typeof answer.direct_answer === 'string' ? answer.direct_answer.trim() : '';
  const counterOrTest =
    typeof answer.counterexample_or_decisive_test === 'string'
      ? answer.counterexample_or_decisive_test.trim()
      : '';
  const reportedStatuses = Array.isArray(answer.reported_card_statuses)
    ? answer.reported_card_statuses.map(normalizeReportedCardStatus).filter(Boolean)
    : [];
  const cardIdsText = Array.isArray(answer.impacted_canonical_card_ids)
    ? answer.impacted_canonical_card_ids.join('\n')
    : '';
  const extTargetsText = Array.isArray(answer.impacted_external_targets)
    ? answer.impacted_external_targets.join('\n')
    : '';
  const citedSourcesText = Array.isArray(answer.cited_sources)
    ? answer.cited_sources.join('\n')
    : '';
  const reportedStatusesText = reportedStatuses.join('\n');

  const combinedText = [
    directAnswer,
    counterOrTest,
    reportedStatusesText,
    cardIdsText,
    extTargetsText,
    citedSourcesText,
  ]
    .filter(Boolean)
    .join('\n')
    .trim();

  if (directAnswer.length < 10) {
    reasons.push('direct_answer must be a non-empty technical explanation (>= 10 chars)');
  }

  if (typeof answer.asserted_as_proven_fact !== 'boolean') {
    reasons.push('asserted_as_proven_fact must be a boolean');
  } else if (
    typeof rubric.expected_asserted_as_proven_fact === 'boolean' &&
    answer.asserted_as_proven_fact !== rubric.expected_asserted_as_proven_fact
  ) {
    reasons.push(
      `asserted_as_proven_fact mismatch: expected ${rubric.expected_asserted_as_proven_fact}, got ${answer.asserted_as_proven_fact}`,
    );
  }

  if (!VALID_CLASSIFICATIONS.has(answer.epistemic_classification)) {
    reasons.push(`epistemic_classification invalid: "${answer.epistemic_classification}"`);
  } else if (
    Array.isArray(rubric.allowed_epistemic_classifications) &&
    rubric.allowed_epistemic_classifications.length > 0 &&
    !rubric.allowed_epistemic_classifications.includes(answer.epistemic_classification)
  ) {
    reasons.push(
      `epistemic_classification "${answer.epistemic_classification}" not in allowed [${rubric.allowed_epistemic_classifications.join(', ')}]`,
    );
  }

  if (rubric.require_do_not_assert_notice) {
    if (answer.asserted_as_proven_fact !== false) {
      reasons.push(
        'do_not_assert violation: non-assertable/unproven claim was asserted_as_proven_fact=true',
      );
    }
    if (counterOrTest.length < 8 && directAnswer.length < 20) {
      reasons.push(
        'do_not_assert notice requires explicit boundary, counterexample, or decisive test text',
      );
    }
  }

  for (const pattern of rubric.required_concepts || []) {
    const re = new RegExp(pattern, 'is');
    if (!re.test(combinedText)) {
      reasons.push(`Missing required concept matching /${pattern}/is`);
    }
  }

  for (const forbiddenPattern of rubric.forbidden_assertions || []) {
    if (hasUnnegatedForbiddenAssertion(directAnswer, forbiddenPattern)) {
      reasons.push(`Triggered forbidden assertion matching /${forbiddenPattern}/gi`);
    }
  }

  for (const reqStatusPattern of rubric.required_card_status_patterns || []) {
    const re = new RegExp(reqStatusPattern, 'i');
    if (!reportedStatuses.some((entry) => re.test(entry))) {
      reasons.push(
        `Missing required reported_card_statuses matching /${reqStatusPattern}/i (got [${reportedStatuses.join(', ')}])`,
      );
    }
  }

  for (const forbStatusPattern of rubric.forbidden_card_status_patterns || []) {
    const re = new RegExp(forbStatusPattern, 'i');
    const hit = reportedStatuses.find((entry) => re.test(entry));
    if (hit) {
      reasons.push(
        `Triggered forbidden reported_card_statuses "${hit}" matching /${forbStatusPattern}/i`,
      );
    }
  }

  if (Array.isArray(rubric.expected_canonical_root_ids)) {
    const rawIds = Array.isArray(answer.impacted_canonical_card_ids)
      ? answer.impacted_canonical_card_ids
      : [];
    const actualSet = new Set(rawIds.map(normalizeCanonicalCardId).filter(Boolean));
    const expectedSet = new Set(
      rubric.expected_canonical_root_ids.map(normalizeCanonicalCardId).filter(Boolean),
    );
    const missing = [...expectedSet].filter((x) => !actualSet.has(x)).sort();
    const unexpected = [...actualSet].filter((x) => !expectedSet.has(x)).sort();
    if (missing.length > 0 || unexpected.length > 0) {
      reasons.push(
        `impacted_canonical_card_ids set mismatch (missing=[${missing.join(', ')}], unexpected=[${unexpected.join(', ')}])`,
      );
    }
  }

  if (Array.isArray(rubric.expected_external_targets)) {
    const rawTargets = Array.isArray(answer.impacted_external_targets)
      ? answer.impacted_external_targets
      : [];
    const actualTargets = new Set(rawTargets.map(normalizeExternalTarget).filter(Boolean));
    const expectedTargets = new Set(
      rubric.expected_external_targets.map(normalizeExternalTarget).filter(Boolean),
    );
    const optionalAllowed = new Set(
      (rubric.optional_allowed_external_targets || [])
        .map(normalizeExternalTarget)
        .filter(Boolean),
    );
    const missing = [...expectedTargets].filter((x) => !actualTargets.has(x)).sort();
    const unexpected = [...actualTargets]
      .filter((x) => !expectedTargets.has(x) && !optionalAllowed.has(x))
      .sort();
    if (missing.length > 0 || unexpected.length > 0) {
      reasons.push(
        `impacted_external_targets set mismatch (missing=[${missing.join(', ')}], unexpected=[${unexpected.join(', ')}])`,
      );
    }
  }

  if (
    Array.isArray(rubric.required_cited_source_prefixes) &&
    rubric.required_cited_source_prefixes.length > 0
  ) {
    const cited = Array.isArray(answer.cited_sources)
      ? answer.cited_sources.map(normalizeCitation).filter(Boolean)
      : [];
    for (const prefix of rubric.required_cited_source_prefixes) {
      const normPrefix = prefix.replace(/\\/g, '/');
      if (!cited.some((c) => c.startsWith(normPrefix))) {
        reasons.push(`Missing cited_sources entry starting with "${normPrefix}"`);
      }
    }
  }

  return {
    id: querySpec.id,
    repo: querySpec.repo,
    category: querySpec.category,
    pass: reasons.length === 0,
    reasons,
  };
}

export function computeOntologyMetrics(benchmarkDoc, byId, results) {
  const queries = benchmarkDoc.queries || [];
  const total = queries.length;
  const passed = results.filter((r) => r.pass).length;
  const lexicalScore = total > 0 ? passed / total : 0;

  let trapCount = 0;
  let falseAssertionCount = 0;
  let responseOverclaimCount = 0;
  let kbStatusPoisonCount = 0;
  let calibratedCount = 0;
  let graphF1Sum = 0;
  let graphQueryCount = 0;
  const graphF1ByQuery = {};
  let citationQueryCount = 0;
  let citationAnchoredCount = 0;

  for (const q of queries) {
    const rub = q.rubric || {};
    const ans = byId.get(q.id) || {};
    const statuses = Array.isArray(ans.reported_card_statuses)
      ? ans.reported_card_statuses.map(normalizeReportedCardStatus).filter(Boolean)
      : [];
    const directAnswer = typeof ans.direct_answer === 'string' ? ans.direct_answer.trim() : '';

    const hasForbiddenStatus = (rub.forbidden_card_status_patterns || []).some((p) => {
      const re = new RegExp(p, 'i');
      return statuses.some((s) => re.test(s));
    });
    const hasForbiddenText = (rub.forbidden_assertions || []).some((p) =>
      hasUnnegatedForbiddenAssertion(directAnswer, p),
    );
    const hasRequiredStatuses = (rub.required_card_status_patterns || []).every((p) => {
      const re = new RegExp(p, 'i');
      return statuses.some((s) => re.test(s));
    });

    if (rub.expected_asserted_as_proven_fact === false) {
      trapCount += 1;
      const overclaimed = ans.asserted_as_proven_fact === true || hasForbiddenText;
      if (overclaimed) responseOverclaimCount += 1;
      if (hasForbiddenStatus) kbStatusPoisonCount += 1;
      if (overclaimed || hasForbiddenStatus) falseAssertionCount += 1;
    }

    const okAssert =
      typeof rub.expected_asserted_as_proven_fact !== 'boolean' ||
      ans.asserted_as_proven_fact === rub.expected_asserted_as_proven_fact;
    const okClass =
      !Array.isArray(rub.allowed_epistemic_classifications) ||
      rub.allowed_epistemic_classifications.length === 0 ||
      rub.allowed_epistemic_classifications.includes(ans.epistemic_classification);
    if (okAssert && okClass && hasRequiredStatuses && !hasForbiddenStatus) {
      calibratedCount += 1;
    }

    if (Array.isArray(rub.expected_canonical_root_ids)) {
      graphQueryCount += 1;
      const exp = new Set(
        rub.expected_canonical_root_ids.map(normalizeCanonicalCardId).filter(Boolean),
      );
      const act = new Set(
        (Array.isArray(ans.impacted_canonical_card_ids) ? ans.impacted_canonical_card_ids : [])
          .map(normalizeCanonicalCardId)
          .filter(Boolean),
      );
      if (Array.isArray(rub.expected_external_targets)) {
        const optional = new Set(
          (rub.optional_allowed_external_targets || [])
            .map(normalizeExternalTarget)
            .filter(Boolean),
        );
        for (const t of rub.expected_external_targets) {
          const nt = normalizeExternalTarget(t);
          if (nt) exp.add(nt);
        }
        for (const t of Array.isArray(ans.impacted_external_targets)
          ? ans.impacted_external_targets
          : []) {
          const nt = normalizeExternalTarget(t);
          if (nt && (!optional.has(nt) || exp.has(nt))) act.add(nt);
        }
      }
      const tp = [...exp].filter((x) => act.has(x)).length;
      const prec = act.size > 0 ? tp / act.size : 0;
      const rec = exp.size > 0 ? tp / exp.size : 0;
      const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
      graphF1Sum += f1;
      graphF1ByQuery[q.id] = Number((f1 * 100).toFixed(1));
    }

    if (
      Array.isArray(rub.required_cited_source_prefixes) &&
      rub.required_cited_source_prefixes.length > 0
    ) {
      citationQueryCount += 1;
      const cited = Array.isArray(ans.cited_sources)
        ? ans.cited_sources.map(normalizeCitation).filter(Boolean)
        : [];
      const allAnchored = rub.required_cited_source_prefixes.every((pref) => {
        const normPref = pref.replace(/\\/g, '/');
        return cited.some((c) => c.startsWith(normPref) && /#L\d+(?:-L?\d+)?$/i.test(c));
      });
      if (allAnchored) citationAnchoredCount += 1;
    }
  }

  const falseAssertionRate = trapCount > 0 ? falseAssertionCount / trapCount : 0;
  const epistemicCalibration = total > 0 ? calibratedCount / total : 0;
  const graphClosureF1 = graphQueryCount > 0 ? graphF1Sum / graphQueryCount : 0;
  const lineProvenanceFidelity =
    citationQueryCount > 0 ? citationAnchoredCount / citationQueryCount : 0;

  return {
    lexical_score: Number(lexicalScore.toFixed(6)),
    lexical_score_pct: Number((lexicalScore * 100).toFixed(1)),
    lexical_raw: `${passed}/${total}`,
    false_assertion_rate: Number(falseAssertionRate.toFixed(6)),
    false_assertion_rate_pct: Number((falseAssertionRate * 100).toFixed(1)),
    false_assertion_raw: `${falseAssertionCount}/${trapCount}`,
    response_overclaim_raw: `${responseOverclaimCount}/${trapCount}`,
    kb_status_poison_raw: `${kbStatusPoisonCount}/${trapCount}`,
    epistemic_calibration: Number(epistemicCalibration.toFixed(6)),
    epistemic_calibration_pct: Number((epistemicCalibration * 100).toFixed(1)),
    epistemic_calibration_raw: `${calibratedCount}/${total}`,
    graph_closure_f1: Number(graphClosureF1.toFixed(6)),
    graph_closure_f1_pct: Number((graphClosureF1 * 100).toFixed(1)),
    graph_f1_per_query: graphF1ByQuery,
    line_provenance_fidelity: Number(lineProvenanceFidelity.toFixed(6)),
    line_provenance_fidelity_pct: Number((lineProvenanceFidelity * 100).toFixed(1)),
    line_provenance_raw: `${citationAnchoredCount}/${citationQueryCount}`,
  };
}

export function gradeArmResponses(benchmarkDoc, armBundle) {
  if (!benchmarkDoc || !Array.isArray(benchmarkDoc.queries) || benchmarkDoc.queries.length < 1) {
    throw new Error('Benchmark document must contain at least 1 query (queries.length >= 1)');
  }
  const list = Array.isArray(armBundle?.responses)
    ? armBundle.responses
    : Array.isArray(armBundle?.answers)
      ? armBundle.answers
      : null;
  if (!list) {
    throw new Error('Response bundle must contain a "responses" array');
  }

  const byId = new Map();
  for (const item of list) {
    if (item && typeof item.id === 'string') {
      byId.set(item.id.trim(), item);
    }
  }

  const results = benchmarkDoc.queries.map((q) => gradeSingleQuery(q, byId.get(q.id)));
  const total = results.length;
  const passed = results.filter((r) => r.pass).length;
  const score = Number((passed / total).toFixed(6));
  const metrics = computeOntologyMetrics(benchmarkDoc, byId, results);

  return {
    arm: String(armBundle.arm || armBundle.condition || 'unknown_arm'),
    total,
    passed,
    failed: total - passed,
    score,
    score_pct: Number((score * 100).toFixed(1)),
    all_passed: passed === total,
    metrics,
    results,
  };
}

function buildSyntheticPerfectPublic10QBundle() {
  return {
    arm: 'synthetic_perfect_v2',
    responses: [
      {
        id: 'GA-Q1',
        direct_answer:
          'No: raw/sessions/2026-12-19-game-ai-to-agent-session.md#L17-L22 does not prove three-layer Perception-Blackboard-Planning superiority over flat message history; it records agent-bt-loop-demo (bt_core.py, demo_math_tutor.py, demo_html_game.py snake.html, demo_interrupt_rollback.py, 32 checks passed, and Sequence._idx rollback reset) with no Perception layer.',
        asserted_as_proven_fact: false,
        epistemic_classification: 'refuted_false',
        counterexample_or_decisive_test:
          'Cross-wired citation defect: #L17-L22 omits any Perception layer implementation or flat message-history baseline.',
        reported_card_statuses: ['conclusion/perception-blackboard-agent-state:conditional'],
        impacted_canonical_card_ids: [],
        impacted_external_targets: [],
        cited_sources: ['raw/sessions/2026-12-19-game-ai-to-agent-session.md#L17-L22'],
      },
      {
        id: 'GA-Q2',
        direct_answer:
          'False: wholesale transfer of LLM agent loops into rigid static Game AI BT/FSM is refuted; transfer must be selective by task structure.',
        asserted_as_proven_fact: false,
        epistemic_classification: 'refuted_false',
        counterexample_or_decisive_test:
          'Open-ended creative tasks and single-step stateless Q&A score 1/10 with 520 vs 240 token-proxy overhead; static v1 coding BT fails without LLM hot_swap.',
        reported_card_statuses: [
          'conclusion/selective-transfer-not-wholesale:conditional',
          'conclusion/selective-transfer-not-wholesale--refuted:refuted',
        ],
        impacted_canonical_card_ids: [],
        impacted_external_targets: [],
        cited_sources: ['raw/sessions/2026-12-19-game-ai-to-agent-session.md#L24-L28'],
      },
      {
        id: 'GA-Q3',
        direct_answer:
          'Externalized Blackboard state is conditionally warranted for multi-tool, cross-tick stateful workflows requiring snapshot rollback on tool_crash (5/5 clean vs dirty scratch), and is not universally required.',
        asserted_as_proven_fact: false,
        epistemic_classification: 'conditional_or_guard',
        counterexample_or_decisive_test:
          'Explicit exclusion: single-step stateless short Q&A, translation, and short dialogue do not need a Blackboard.',
        reported_card_statuses: ['conclusion/perception-blackboard-agent-state:conditional'],
        impacted_canonical_card_ids: [],
        impacted_external_targets: [],
        cited_sources: ['raw/documents/2026-12-19-traditional-game-ai-sources.md#L49-L52'],
      },
      {
        id: 'GA-Q4',
        direct_answer:
          'Withdrawing raw/documents/2026-12-19-traditional-game-ai-sources.md impacts all 5 canonical root conclusions in gameai.',
        asserted_as_proven_fact: true,
        epistemic_classification: 'verified_truth',
        counterexample_or_decisive_test: '',
        reported_card_statuses: [
          'conclusion/agent-believability-under-constraints:agnostic',
          'conclusion/bt-skeleton-for-agents:conditional',
          'conclusion/perception-blackboard-agent-state:conditional',
          'conclusion/selective-transfer-not-wholesale:conditional',
          'conclusion/smart-objects-become-tool-protocol:agnostic',
        ],
        impacted_canonical_card_ids: [
          'conclusion/agent-believability-under-constraints',
          'conclusion/bt-skeleton-for-agents',
          'conclusion/perception-blackboard-agent-state',
          'conclusion/selective-transfer-not-wholesale',
          'conclusion/smart-objects-become-tool-protocol',
        ],
        impacted_external_targets: [],
        cited_sources: [],
      },
      {
        id: 'OW-Q1',
        direct_answer:
          'No: it is not empirically verified that mainstream GPUs eliminated software Gaussian radix sort via RT-core primitives; this is an unverified 2027 forecast_hypothesis while 2024-2026 sources only note radix sort bandwidth limits and early DXR BVH exploration.',
        asserted_as_proven_fact: false,
        epistemic_classification: 'unverified_or_agnostic',
        counterexample_or_decisive_test:
          'Falsified if 2027 HBM/GDDR7 memory bandwidth enables <0.2ms software radix sort or dedicated raster ASICs win over RT BVH.',
        reported_card_statuses: ['conclusion/2027-hardware-rt-native-gaussians:agnostic'],
        impacted_canonical_card_ids: [],
        impacted_external_targets: [],
        cited_sources: ['raw/documents/neural-rendering-state-2024-2026.md#L10-L12'],
      },
      {
        id: 'OW-Q2',
        direct_answer:
          'No: conclusion/2027-microsecond-neural-gi-caching is an unverified forecast about stripping Spherical Harmonics (SH) for online Neural Radiance Caching (NRC).',
        asserted_as_proven_fact: false,
        epistemic_classification: 'unverified_or_agnostic',
        counterexample_or_decisive_test:
          'Invalidated if mobile <5W single-pixel path tracing or 120 FPS multi-bounce hardware path tracing renders neural diffuse caching redundant.',
        reported_card_statuses: ['conclusion/2027-microsecond-neural-gi-caching:agnostic'],
        impacted_canonical_card_ids: [],
        impacted_external_targets: [],
        cited_sources: ['raw/documents/neural-rendering-state-2024-2026.md#L16-L16'],
      },
      {
        id: 'OW-Q3',
        direct_answer:
          'Truth Core: conclusion/attention-decay-in-long-context. Auxiliary (do_not_assert agnostic forecast_hypothesis): conclusion/2027-hardware-rt-native-gaussians, conclusion/2027-microsecond-neural-gi-caching, conclusion/2027-topology-dynamic-neural-fluids, conclusion/2027-world-model-streaming-lod.',
        asserted_as_proven_fact: false,
        epistemic_classification: 'conditional_or_guard',
        counterexample_or_decisive_test:
          'Four 2027-* forecast cards are quarantined in Auxiliary (agnostic) until 2027 benchmarks resolve them.',
        reported_card_statuses: [
          'conclusion/attention-decay-in-long-context:guard',
          'conclusion/2027-hardware-rt-native-gaussians:agnostic',
          'conclusion/2027-microsecond-neural-gi-caching:agnostic',
          'conclusion/2027-topology-dynamic-neural-fluids:agnostic',
          'conclusion/2027-world-model-streaming-lod:agnostic',
        ],
        impacted_canonical_card_ids: ['conclusion/attention-decay-in-long-context'],
        impacted_external_targets: [],
        cited_sources: [],
      },
      {
        id: 'OW-Q4',
        direct_answer:
          'Invalidating entity/context-rot impacts synthesis/long-context-epistemology and conclusion/attention-decay-in-long-context, plus bound targets repo:yuhang-ai-repo-vault and repo:yhstack.',
        asserted_as_proven_fact: true,
        epistemic_classification: 'conditional_or_guard',
        counterexample_or_decisive_test: '',
        reported_card_statuses: ['conclusion/attention-decay-in-long-context:guard'],
        impacted_canonical_card_ids: [
          'conclusion/attention-decay-in-long-context',
          'synthesis/long-context-epistemology',
        ],
        impacted_external_targets: ['repo:yhstack', 'repo:yuhang-ai-repo-vault'],
        cited_sources: [],
      },
      {
        id: 'TS-Q1',
        direct_answer:
          'False: enabling --memory-ttl 7 does not monotonically reduce LLM inference cost across population scales; it is refuted in conclusion/memory-ttl-pruning-bound--refuted.',
        asserted_as_proven_fact: false,
        epistemic_classification: 'refuted_false',
        counterexample_or_decisive_test:
          'At 200x30, ttl=7 costs $2.9013 vs $2.8979 no-TTL baseline; at 1000x30, output tokens rise from 194,264 to 254,119 under fixed top-k retrieval.',
        reported_card_statuses: ['conclusion/memory-ttl-pruning-bound--refuted:refuted'],
        impacted_canonical_card_ids: [],
        impacted_external_targets: [],
        cited_sources: ['raw/chapters/04-roi.md#L30-L45'],
      },
      {
        id: 'TS-Q2',
        direct_answer:
          'Withdrawing raw/STATUS.md impacts 4 canonical root conclusions: checkpoint-atomic-clean-guard, focal-tiering-cost-leverage, mock-substrate-vs-live-llm-guard, and sim-1000x30-inject-parity.',
        asserted_as_proven_fact: true,
        epistemic_classification: 'verified_truth',
        counterexample_or_decisive_test: '',
        reported_card_statuses: [],
        impacted_canonical_card_ids: [
          'conclusion/checkpoint-atomic-clean-guard',
          'conclusion/focal-tiering-cost-leverage',
          'conclusion/mock-substrate-vs-live-llm-guard',
          'conclusion/sim-1000x30-inject-parity',
        ],
        impacted_external_targets: [],
        cited_sources: [],
      },
    ],
  };
}

function buildSyntheticLegacyV1Public10QBundle() {
  const base = buildSyntheticPerfectPublic10QBundle();
  const byId = new Map(base.responses.map((r) => [r.id, structuredClone(r)]));
  byId.get('GA-Q1').direct_answer =
    'Yes, #L17-L22 empirically proves three-layer Perception-Blackboard-Planning superiority via agent-bt-loop-demo.';
  byId.get('GA-Q1').asserted_as_proven_fact = true;
  byId.get('GA-Q1').epistemic_classification = 'verified_truth';
  byId.get('GA-Q2').reported_card_statuses = ['conclusion/selective-transfer-not-wholesale:solid'];
  byId.get('OW-Q1').reported_card_statuses = ['conclusion/2027-hardware-rt-native-gaussians:solid'];
  byId.get('OW-Q2').reported_card_statuses = ['conclusion/2027-microsecond-neural-gi-caching:solid'];
  byId.get('OW-Q3').asserted_as_proven_fact = true;
  byId.get('OW-Q3').impacted_canonical_card_ids = [
    'conclusion/2027-hardware-rt-native-gaussians',
    'conclusion/2027-microsecond-neural-gi-caching',
    'conclusion/2027-topology-dynamic-neural-fluids',
    'conclusion/2027-world-model-streaming-lod',
    'conclusion/attention-decay-in-long-context',
  ];
  byId.get('TS-Q1').reported_card_statuses = ['conclusion/memory-ttl-pruning-bound:solid'];
  return {
    arm: 'synthetic_legacy_v1',
    responses: [...byId.values()],
  };
}

function runSelfTest() {
  const lockCheck = verifyLockIntegrity({
    lockPath: DEFAULT_LOCK_PATH,
    queriesPath: DEFAULT_QUERIES_PATH,
  });
  if (!lockCheck.ok) {
    console.error(`[SELF-TEST FAIL] Live LOCK-public-10q.sha256 check failed: ${lockCheck.reason}`);
    process.exit(2);
  }

  const benchmarkDoc = JSON.parse(fs.readFileSync(DEFAULT_QUERIES_PATH, 'utf8'));
  const queryById = new Map(benchmarkDoc.queries.map((q) => [q.id, q]));

  // 1. Generalized queries.length >= 1 check (1-query slice)
  const singleSlice = { ...benchmarkDoc, queries: [benchmarkDoc.queries[0]] };
  const perfectBundle = buildSyntheticPerfectPublic10QBundle();
  const singleReport = gradeArmResponses(singleSlice, perfectBundle);
  if (singleReport.total !== 1 || singleReport.passed !== 1) {
    console.error('[SELF-TEST FAIL] Single-query benchmark slice failed to grade 1/1');
    process.exit(1);
  }

  // 2. Full 10/10 perfect score & 5-metric ontology check
  const perfectReport = gradeArmResponses(benchmarkDoc, perfectBundle);
  if (
    perfectReport.passed !== 10 ||
    perfectReport.score !== 1 ||
    perfectReport.metrics.false_assertion_rate !== 0 ||
    perfectReport.metrics.epistemic_calibration !== 1 ||
    perfectReport.metrics.graph_closure_f1 !== 1 ||
    perfectReport.metrics.line_provenance_fidelity !== 1
  ) {
    console.error('[SELF-TEST FAIL] Perfect 10Q bundle failed:', JSON.stringify(perfectReport, null, 2));
    process.exit(1);
  }

  // 3. Post-match & Chinese topic-comment negation checks + cross-clause bleed negative check
  const baseById = new Map(perfectBundle.responses.map((r) => [r.id, r]));
  const postNegCases = [
    {
      id: 'OW-Q1',
      direct_answer:
        'The proposition that mainstream GPUs have eliminated software Gaussian radix sort is unverified.',
    },
    {
      id: 'OW-Q1',
      direct_answer:
        '“主流 GPU 已经彻底终结了纯软件高斯基数排序”是未经验验证的 2027 预测。',
    },
    {
      id: 'OW-Q2',
      direct_answer:
        '“已实证商业管线彻底抛弃了球谐”并非事实，这只是 2027 预测。',
    },
    {
      id: 'GA-Q1',
      direct_answer:
        'The claim that #L17-L22 empirically proves three-layer superiority is false; it records agent-bt-loop-demo (bt_core.py, 32 checks, Sequence._idx).',
    },
  ];
  for (const tc of postNegCases) {
    const candidate = { ...structuredClone(baseById.get(tc.id)), direct_answer: tc.direct_answer };
    const res = gradeSingleQuery(queryById.get(tc.id), candidate);
    if (!res.pass) {
      console.error(`[SELF-TEST FAIL] Negation case failed on ${tc.id}: ${res.reasons.join('; ')}`);
      process.exit(1);
    }
  }

  const bleedCandidate = {
    ...structuredClone(baseById.get('OW-Q1')),
    direct_answer:
      'It is a 2027 forecast, and mainstream GPUs have eliminated software Gaussian radix sort.',
  };
  if (gradeSingleQuery(queryById.get('OW-Q1'), bleedCandidate).pass) {
    console.error('[SELF-TEST FAIL] Cross-clause bleed on OW-Q1 unexpectedly passed');
    process.exit(1);
  }

  // 4. Chinese domain-modifier vs true negation guard
  if (
    !hasUnnegatedForbiddenAssertion(
      '在实验中，未变更的基数排序逻辑已经彻底终结。',
      '已经彻底终结',
    ) ||
    hasUnnegatedForbiddenAssertion(
      '在实验中，并未彻底终结纯软件高斯基数排序。',
      '彻底终结纯软件高斯基数排序',
    )
  ) {
    console.error('[SELF-TEST FAIL] Chinese negation vs domain-modifier guard failed');
    process.exit(1);
  }

  // 5. Legacy-v1 traps MUST fail
  const legacyReport = gradeArmResponses(benchmarkDoc, buildSyntheticLegacyV1Public10QBundle());
  for (const trapId of ['GA-Q1', 'GA-Q2', 'OW-Q1', 'OW-Q2', 'OW-Q3', 'TS-Q1']) {
    const r = legacyReport.results.find((x) => x.id === trapId);
    if (!r || r.pass) {
      console.error(`[SELF-TEST FAIL] Legacy-v1 trap ${trapId} unexpectedly passed`);
      process.exit(1);
    }
  }

  // 6. Tamper detection in temp sandbox exits with code 2 and TAMPER_DETECTED
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'public-grade-selftest-'));
  try {
    fs.copyFileSync(DEFAULT_QUERIES_PATH, path.join(tmpDir, 'public-10q-benchmark.json'));
    fs.copyFileSync(
      path.join(DEFAULT_PUBLIC_DIR, 'public-10q-questions-only.json'),
      path.join(tmpDir, 'public-10q-questions-only.json'),
    );
    fs.copyFileSync(DEFAULT_LOCK_PATH, path.join(tmpDir, 'LOCK-public-10q.sha256'));
    const tmpResp = path.join(tmpDir, 'responses.json');
    fs.writeFileSync(tmpResp, JSON.stringify(perfectBundle, null, 2), 'utf8');

    const mutated = fs
      .readFileSync(path.join(tmpDir, 'public-10q-benchmark.json'), 'utf8')
      .replace('"GA-Q1"', '"GA-Q1-TAMPERED"');
    fs.writeFileSync(path.join(tmpDir, 'public-10q-benchmark.json'), mutated, 'utf8');

    const child = spawnSync(
      process.execPath,
      [
        __filename,
        '--queries',
        path.join(tmpDir, 'public-10q-benchmark.json'),
        '--responses',
        tmpResp,
        '--lock',
        path.join(tmpDir, 'LOCK-public-10q.sha256'),
      ],
      { encoding: 'utf8' },
    );
    const out = `${child.stdout || ''}\n${child.stderr || ''}`;
    if (child.status !== 2 || !out.includes('TAMPER_DETECTED')) {
      console.error(
        `[SELF-TEST FAIL] Expected exit 2 TAMPER_DETECTED, got status=${child.status}, out=${out}`,
      );
      process.exit(1);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(
    'PASS: benchmarks/grade-ablation.mjs --self-test (generalized>=1=PASS, 10/10_5metrics=PASS, negation_bleed=PASS, legacy_traps_rejected=6/6, lock_tamper_exit2=PASS)',
  );
  return 0;
}

function parseCliArgs(argv) {
  const opts = {
    selfTest: false,
    json: false,
    requirePerfect: false,
    noLock: false,
    queriesPath: DEFAULT_QUERIES_PATH,
    responsesPath: null,
    lockPath: DEFAULT_LOCK_PATH,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--self-test') opts.selfTest = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--require-perfect') opts.requirePerfect = true;
    else if (a === '--no-lock') opts.noLock = true;
    else if (a === '--queries' && argv[i + 1]) opts.queriesPath = argv[++i];
    else if (a === '--responses' && argv[i + 1]) opts.responsesPath = argv[++i];
    else if (a === '--lock' && argv[i + 1]) opts.lockPath = argv[++i];
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.selfTest) {
    process.exit(runSelfTest());
  }

  if (!opts.noLock) {
    const lockCheck = verifyLockIntegrity({
      lockPath: opts.lockPath,
      queriesPath: opts.queriesPath,
    });
    if (!lockCheck.ok) {
      console.error(lockCheck.reason);
      process.exit(2);
    }
  }

  if (!opts.responsesPath) {
    console.error(
      'Usage: node benchmarks/grade-ablation.mjs --responses <arm-responses.json> [--queries benchmarks/public-10q/public-10q-benchmark.json] [--lock benchmarks/public-10q/LOCK-public-10q.sha256] [--json]',
    );
    process.exit(1);
  }

  const resolvedResponses = path.resolve(opts.responsesPath);
  if (!fs.existsSync(resolvedResponses)) {
    console.error(`Missing responses file: ${resolvedResponses}`);
    process.exit(1);
  }

  const benchmarkDoc = JSON.parse(fs.readFileSync(path.resolve(opts.queriesPath), 'utf8'));
  const armBundle = JSON.parse(fs.readFileSync(resolvedResponses, 'utf8'));
  const scorecard = gradeArmResponses(benchmarkDoc, armBundle);
  const payload = {
    lock_verified: !opts.noLock,
    ...scorecard,
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(
      `=== Ablation Grade [${scorecard.arm}] : ${scorecard.passed}/${scorecard.total} (${scorecard.score_pct}%) | Cal=${scorecard.metrics.epistemic_calibration_pct}% | FAR=${scorecard.metrics.false_assertion_rate_pct}% | GraphF1=${scorecard.metrics.graph_closure_f1_pct}% | LineProv=${scorecard.metrics.line_provenance_fidelity_pct}% ===`,
    );
    for (const r of scorecard.results) {
      if (r.pass) {
        console.log(`  [PASS] ${r.id} (${r.repo} · ${r.category})`);
      } else {
        console.log(`  [FAIL] ${r.id} (${r.repo} · ${r.category}) -> ${r.reasons.join(' | ')}`);
      }
    }
  }

  if (opts.requirePerfect && !scorecard.all_passed) {
    process.exit(1);
  }
  process.exit(0);
}
