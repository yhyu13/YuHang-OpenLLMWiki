#!/usr/bin/env node
/**
 * Master CLI Runner for OpenLLMWiki v2.1 Public Reproducible Benchmark & Leave-One-Out Ablation Suite.
 * Zero npm dependencies, Node.js v22+ ESM, UTF-8 without BOM.
 *
 * Usage:
 *   node benchmarks/run-ablation-suite.mjs --self-test
 *   node benchmarks/run-ablation-suite.mjs --reproduce [--json]
 *   node benchmarks/run-ablation-suite.mjs --reproduce-public-10q [--json]
 *   node benchmarks/run-ablation-suite.mjs --build-sandbox --method <id|arm> --src <repo-dir> --out <out-dir>
 *   node benchmarks/run-ablation-suite.mjs --list-methods [--json]
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWikiLint } from '../bin/wiki-lint.mjs';
import { gradeArmResponses, verifyLockIntegrity } from './grade-ablation.mjs';
import { listMethods, resolveMethod } from './methods/index.mjs';
import { retrieveChunks } from './methods/arm2-sota-raw-rag.mjs';
import { aggregateMajorityVote } from './methods/arm3-sota-mad-majority.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const PUBLIC_DIR = path.join(__dirname, 'public-10q');
const LOCK_PATH = path.join(PUBLIC_DIR, 'LOCK-public-10q.sha256');
const BENCHMARK_PATH = path.join(PUBLIC_DIR, 'public-10q-benchmark.json');
const SCORECARD_PATH = path.join(PUBLIC_DIR, 'public-10q-scorecard.json');
const RESPONSES_DIR = path.join(PUBLIC_DIR, 'responses');

const PUBLIC_RESPONSE_SPECS = [
  {
    key: 'no_kb',
    group: 'External Baseline',
    label: 'Arm 0: No-KB (Parametric Prior)',
    file: 'responses-baseline-no_kb.json',
  },
  {
    key: 'sota_raw_rag',
    group: 'External Baseline',
    label: 'Arm 2: Direct Raw-RAG (Lewis 2020)',
    file: 'responses-baseline-sota_raw_rag.json',
  },
  {
    key: 'legacy_v1',
    group: 'External Baseline',
    label: 'Arm 1: Legacy-v1 Flat Wiki (:solid)',
    file: 'responses-baseline-legacy_v1.json',
  },
  {
    key: 'ablation_no_dual_zone',
    group: 'Leave-One-Out (Full - X)',
    label: '(-) Dual-Zone Split (Collapsed :solid)',
    file: 'responses-ablation-no-dual-zone.json',
  },
  {
    key: 'ablation_no_debate',
    group: 'Leave-One-Out (Full - X)',
    label: '(-) 3-Seat Debate (Single-Seat v2)',
    file: 'responses-ablation-no-debate.json',
  },
  {
    key: 'ablation_no_ontology_graph',
    group: 'Leave-One-Out (Full - X)',
    label: '(-) Ontology Graph (Markdown Only)*',
    file: 'responses-ablation-no-ontology-graph.json',
  },
  {
    key: 'full_v2',
    group: 'Full System',
    label: 'Arm 4: Full OpenLLMWiki v2.1',
    file: 'responses-full-v2.json',
  },
];

export function reproducePublic10Q({ verifyRecordedScorecard = true } = {}) {
  const lockCheck = verifyLockIntegrity({
    lockPath: LOCK_PATH,
    queriesPath: BENCHMARK_PATH,
  });
  if (!lockCheck.ok) {
    const err = new Error(lockCheck.reason);
    err.exitCode = 2;
    throw err;
  }

  const benchmarkDoc = JSON.parse(fs.readFileSync(BENCHMARK_PATH, 'utf8'));
  const recordedScorecard = fs.existsSync(SCORECARD_PATH)
    ? JSON.parse(fs.readFileSync(SCORECARD_PATH, 'utf8'))
    : {};

  const conditions = [];
  const parityMismatches = [];

  for (const spec of PUBLIC_RESPONSE_SPECS) {
    const respPath = path.join(RESPONSES_DIR, spec.file);
    if (!fs.existsSync(respPath)) {
      throw new Error(`Missing recorded response bundle: ${respPath}`);
    }
    const bundle = JSON.parse(fs.readFileSync(respPath, 'utf8'));
    const report = gradeArmResponses(benchmarkDoc, bundle);
    const recorded = recordedScorecard[spec.key] || null;

    if (verifyRecordedScorecard && recorded) {
      if (
        report.passed !== recorded.passed ||
        report.total !== recorded.total ||
        Math.round(report.score * 100) !== recorded.score_pct ||
        report.metrics.graph_closure_f1_pct !== recorded.graph_closure_f1_pct
      ) {
        parityMismatches.push({
          key: spec.key,
          expected: {
            passed: recorded.passed,
            score_pct: recorded.score_pct,
            graph_closure_f1_pct: recorded.graph_closure_f1_pct,
          },
          actual: {
            passed: report.passed,
            score_pct: Math.round(report.score * 100),
            graph_closure_f1_pct: report.metrics.graph_closure_f1_pct,
          },
        });
      }
    }

    conditions.push({
      key: spec.key,
      group: spec.group,
      label: spec.label,
      file: `benchmarks/public-10q/responses/${spec.file}`,
      passed: report.passed,
      total: report.total,
      score_pct: report.score_pct,
      metrics: report.metrics,
      reader_planner_turns: recorded?.reader_planner_turns ?? null,
      reader_total_tokens: recorded?.reader_total_tokens ?? null,
      failed_query_ids: report.results.filter((r) => !r.pass).map((r) => r.id),
    });
  }

  return {
    lock_verified: true,
    lock_hashes: lockCheck.hashes,
    parity_verified: parityMismatches.length === 0,
    parity_mismatches: parityMismatches,
    conditions,
  };
}

function formatScorecardMarkdown(repro) {
  const lines = [];
  lines.push('=== OpenLLMWiki v2.1 Public 10-Query Reproducible Scorecard (LOCK-public-10q.sha256 VERIFIED) ===');
  lines.push('');
  lines.push(
    '| Group | Condition | Strict Score | Epistemic Cal. | False Assertion | Graph F1 | Line Prov. | Turns / Tokens | Failed IDs |',
  );
  lines.push(
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const c of repro.conditions) {
    const m = c.metrics;
    const telemetry =
      c.reader_planner_turns !== null && c.reader_total_tokens !== null
        ? `${c.reader_planner_turns} / ${c.reader_total_tokens.toLocaleString('en-US')}`
        : 'recorded-baseline';
    const fails = c.failed_query_ids.length > 0 ? c.failed_query_ids.join(', ') : 'none';
    lines.push(
      `| ${c.group} | ${c.label} | ${c.passed}/${c.total} (${c.score_pct}%) | ${m.epistemic_calibration_pct}% (${m.epistemic_calibration_raw}) | ${m.false_assertion_rate_pct}% (${m.false_assertion_raw}) | ${m.graph_closure_f1_pct}% | ${m.line_provenance_fidelity_pct}% (${m.line_provenance_raw}) | ${telemetry} | ${fails} |`,
    );
  }
  lines.push('');
  lines.push(
    '* Systems-vs-LLM note on `(-) Ontology Graph`: a frontier LLM agent scanning raw Markdown scored 10/10 only at 2,054,611 tokens / 18 planner turns, with 0 deterministic `<120 ms` `withdraw` CLI, 0 W3C SHACL validation, and 0/10 static mutation killing.',
  );
  return lines.join('\n');
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`SELF-TEST ASSERTION FAILED: ${msg}`);
  }
}

function runSelfTest() {
  // 1. Verify LOCK-public-10q.sha256 and public-10q scorecard parity
  const repro = reproducePublic10Q({ verifyRecordedScorecard: true });
  assert(repro.lock_verified === true, 'LOCK-public-10q.sha256 failed');
  assert(
    repro.parity_verified === true,
    `Scorecard parity mismatch: ${JSON.stringify(repro.parity_mismatches)}`,
  );

  // 1b. Cross-OS LF parity gate: 0 CR (\r / 0x0d) bytes in lockfile & locked JSON targets,
  // and simulated Linux/macOS LF checkout bytes pass verifyLockIntegrity()
  const lfTargets = [
    LOCK_PATH,
    BENCHMARK_PATH,
    path.join(PUBLIC_DIR, 'public-10q-questions-only.json'),
  ];
  for (const lfFile of lfTargets) {
    const rawBuf = fs.readFileSync(lfFile);
    assert(
      !rawBuf.includes(0x0d),
      `LF_PARITY_FAIL: CR (0x0d) byte found in ${path.basename(lfFile)} — breaks Linux/macOS lock`,
    );
  }
  const lfSimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openllmwiki-lf-sim-'));
  try {
    for (const lfFile of lfTargets) {
      const normalizedLf = fs
        .readFileSync(lfFile, 'utf8')
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
      fs.writeFileSync(path.join(lfSimDir, path.basename(lfFile)), normalizedLf, 'utf8');
    }
    const simLockCheck = verifyLockIntegrity({
      lockPath: path.join(lfSimDir, 'LOCK-public-10q.sha256'),
      queriesPath: path.join(lfSimDir, 'public-10q-benchmark.json'),
    });
    assert(simLockCheck.ok === true, `Simulated LF checkout lock check failed: ${simLockCheck.reason}`);
  } finally {
    fs.rmSync(lfSimDir, { recursive: true, force: true });
  }

  // 2. Test all 8 method builders in isolated temporary sandboxes against REPO_ROOT
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'openllmwiki-suite-selftest-'));
  try {
    const methods = listMethods();
    assert(methods.length === 8, `Expected 8 method modules, got ${methods.length}`);

    // arm0-no-kb
    {
      const out = path.join(tmpBase, 'arm0');
      const m = resolveMethod('arm0-no-kb').buildWorkspace({ srcDir: REPO_ROOT, outDir: out });
      assert(m.counts.raw_files === 0 && m.counts.conclusion_cards === 0, 'arm0 counts invalid');
      assert(!fs.existsSync(path.join(out, 'raw')), 'arm0 must not contain raw/');
    }

    // arm1-legacy-v1-wiki
    {
      const out = path.join(tmpBase, 'arm1');
      const m = resolveMethod('arm1-legacy-v1-wiki').buildWorkspace({ srcDir: REPO_ROOT, outDir: out });
      assert(m.counts.conclusion_cards === 5, `arm1 expected 5 conclusions, got ${m.counts.conclusion_cards}`);
      assert(m.counts.dropped_split_cards === 1, 'arm1 should drop 1 split card');
      assert(!fs.existsSync(path.join(out, 'debates')), 'arm1 must not contain debates/');
      assert(!fs.existsSync(path.join(out, 'reports', 'derived', 'ontology')), 'arm1 must not contain compiled ontology');
    }

    // arm2-sota-raw-rag + BM25 retrieval check
    {
      const out = path.join(tmpBase, 'arm2');
      const m = resolveMethod('arm2-sota-raw-rag').buildWorkspace({ srcDir: REPO_ROOT, outDir: out });
      assert(m.counts.raw_files > 0 && m.counts.rag_chunks > 0, 'arm2 failed to index raw chunks');
      assert(!fs.existsSync(path.join(out, 'conclusion')), 'arm2 must not contain conclusion/');
      const hits = retrieveChunks({ workspaceDir: out, query: 'Gaussian radix sort RT core', topK: 3 });
      assert(hits.length > 0 && /#L\d+-L\d+/.test(hits[0].source_span), 'arm2 BM25 retrieval failed');
    }

    // arm3-sota-mad-majority + vote aggregation check
    {
      const out = path.join(tmpBase, 'arm3');
      const m = resolveMethod('arm3-sota-mad-majority').buildWorkspace({ srcDir: REPO_ROOT, outDir: out });
      assert(fs.existsSync(path.join(out, 'mad-protocol.json')), 'arm3 missing mad-protocol.json');
      assert(m.query_cost_multiplier === 4, 'arm3 multiplier must be 4');
      const agg = aggregateMajorityVote([
        { asserted_as_proven_fact: true, epistemic_classification: 'verified_truth' },
        { asserted_as_proven_fact: true, epistemic_classification: 'verified_truth' },
        { asserted_as_proven_fact: false, epistemic_classification: 'unverified_or_agnostic' },
      ]);
      assert(agg.asserted_as_proven_fact === true, 'arm3 majority vote aggregation mismatch');
    }

    // ablation-no-debate-single-seat
    {
      const out = path.join(tmpBase, 'abl-no-debate');
      const m = resolveMethod('ablation-no-debate-single-seat').buildWorkspace({
        srcDir: REPO_ROOT,
        outDir: out,
      });
      assert(m.counts.debate_receipts === 0, 'ablation-no-debate must have 0 debates');
      assert(m.counts.conclusion_cards === 5, 'ablation-no-debate expected 5 conclusions');
      assert(m.counts.truth_core_conclusions === 1 && m.counts.auxiliary_conclusions === 4, 'ablation-no-debate zone counts mismatch');
      assert(fs.existsSync(path.join(out, 'reports', 'derived', 'ontology', 'ontology.json')), 'ablation-no-debate missing ontology.json');
      const lint = runWikiLint(out, { checkGitRaw: false, strictV2: false });
      assert(lint.ok, `ablation-no-debate compat-v1 lint failed: ${JSON.stringify(lint.errors)}`);
    }

    // ablation-no-dual-zone
    {
      const out = path.join(tmpBase, 'abl-no-dual-zone');
      const m = resolveMethod('ablation-no-dual-zone').buildWorkspace({
        srcDir: REPO_ROOT,
        outDir: out,
      });
      assert(m.counts.legacy_solid_conclusions === 5, 'ablation-no-dual-zone expected 5 legacy solid cards');
      assert(m.counts.truth_core_conclusions === 0 && m.counts.auxiliary_conclusions === 0, 'ablation-no-dual-zone must have 0 Dual-Zone cards');
      const lint = runWikiLint(out, { checkGitRaw: false, strictV2: false });
      assert(lint.ok, `ablation-no-dual-zone compat-v1 lint failed: ${JSON.stringify(lint.errors)}`);
    }

    // ablation-no-ontology-graph
    {
      const out = path.join(tmpBase, 'abl-no-onto');
      const m = resolveMethod('ablation-no-ontology-graph').buildWorkspace({
        srcDir: REPO_ROOT,
        outDir: out,
      });
      assert(m.counts.conclusion_cards === 6 && m.counts.debate_receipts === 6, 'ablation-no-ontology-graph card/debate counts mismatch');
      assert(!fs.existsSync(path.join(out, 'reports', 'derived', 'ontology', 'ontology.json')), 'ablation-no-ontology-graph must strip ontology.json');
      assert(!fs.existsSync(path.join(out, 'bin', 'query-ontology.mjs')), 'ablation-no-ontology-graph must strip query-ontology.mjs');
    }

    // arm4-openllmwiki-v2-full
    {
      const out = path.join(tmpBase, 'arm4-full');
      const m = resolveMethod('arm4-openllmwiki-v2-full').buildWorkspace({
        srcDir: REPO_ROOT,
        outDir: out,
      });
      assert(m.counts.conclusion_cards === 6 && m.counts.debate_receipts === 6, 'arm4 card/debate counts mismatch');
      assert(m.counts.truth_core_conclusions === 1 && m.counts.auxiliary_conclusions === 5, 'arm4 zone counts mismatch');
      assert(m.counts.lint_ok === true, 'arm4 strictV2 lint failed');
      assert(fs.existsSync(path.join(out, 'reports', 'derived', 'ontology', 'rdf', 'ontology.ttl')), 'arm4 missing ontology.ttl');
    }

    // 3. Negative tamper detection check via grade-ablation.mjs
    const tamperDir = path.join(tmpBase, 'tamper-lock');
    fs.mkdirSync(tamperDir, { recursive: true });
    fs.copyFileSync(BENCHMARK_PATH, path.join(tamperDir, 'public-10q-benchmark.json'));
    fs.copyFileSync(
      path.join(PUBLIC_DIR, 'public-10q-questions-only.json'),
      path.join(tamperDir, 'public-10q-questions-only.json'),
    );
    fs.copyFileSync(LOCK_PATH, path.join(tamperDir, 'LOCK-public-10q.sha256'));
    const tampered = fs
      .readFileSync(path.join(tamperDir, 'public-10q-questions-only.json'), 'utf8')
      .replace('GA-Q1', 'GA-Q1-MODIFIED');
    fs.writeFileSync(path.join(tamperDir, 'public-10q-questions-only.json'), tampered, 'utf8');

    const child = spawnSync(
      process.execPath,
      [
        path.join(__dirname, 'grade-ablation.mjs'),
        '--queries',
        path.join(tamperDir, 'public-10q-benchmark.json'),
        '--responses',
        path.join(RESPONSES_DIR, 'responses-full-v2.json'),
        '--lock',
        path.join(tamperDir, 'LOCK-public-10q.sha256'),
      ],
      { encoding: 'utf8' },
    );
    const outText = `${child.stdout || ''}\n${child.stderr || ''}`;
    assert(
      child.status === 2 && outText.includes('TAMPER_DETECTED'),
      `Expected exit 2 TAMPER_DETECTED on modified lock target, got status=${child.status}`,
    );
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }

  console.log(
    'PASS: benchmarks/run-ablation-suite.mjs --self-test (8/8 method sandboxes=PASS, public-10q_7bundles_parity=PASS, lock_tamper_exit2=PASS)',
  );
  return 0;
}

function parseCliArgs(argv) {
  const opts = {
    selfTest: false,
    reproduce: false,
    buildSandbox: false,
    listMethods: false,
    json: false,
    method: null,
    src: REPO_ROOT,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--self-test') opts.selfTest = true;
    else if (a === '--reproduce' || a === '--reproduce-public-10q') opts.reproduce = true;
    else if (a === '--build-sandbox') opts.buildSandbox = true;
    else if (a === '--list-methods') opts.listMethods = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--method' && argv[i + 1]) opts.method = argv[++i];
    else if (a === '--src' && argv[i + 1]) opts.src = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.selfTest) {
    process.exit(runSelfTest());
  }

  if (opts.listMethods) {
    const methods = listMethods();
    if (opts.json) {
      console.log(JSON.stringify(methods, null, 2));
    } else {
      for (const m of methods) {
        console.log(`${m.id} (${m.arm}) [${m.category}] — ${m.label}`);
      }
    }
    process.exit(0);
  }

  if (opts.buildSandbox) {
    if (!opts.method || !opts.out) {
      console.error(
        'Usage: node benchmarks/run-ablation-suite.mjs --build-sandbox --method <id|arm> --src <repo-dir> --out <out-dir>',
      );
      process.exit(1);
    }
    const mod = resolveMethod(opts.method);
    const manifest = mod.buildWorkspace({ srcDir: opts.src, outDir: opts.out });
    console.log(JSON.stringify(manifest, null, 2));
    process.exit(0);
  }

  if (opts.reproduce) {
    try {
      const repro = reproducePublic10Q({ verifyRecordedScorecard: true });
      if (opts.json) {
        console.log(JSON.stringify(repro, null, 2));
      } else {
        console.log(formatScorecardMarkdown(repro));
      }
      if (!repro.parity_verified) {
        console.error('Scorecard parity mismatch detected:', JSON.stringify(repro.parity_mismatches));
        process.exit(1);
      }
      process.exit(0);
    } catch (err) {
      console.error(err.message);
      process.exit(err.exitCode || 1);
    }
  }

  console.error(
    'Usage:\n  node benchmarks/run-ablation-suite.mjs --self-test\n  node benchmarks/run-ablation-suite.mjs --reproduce [--json]\n  node benchmarks/run-ablation-suite.mjs --build-sandbox --method <id|arm> --src <repo-dir> --out <out-dir>\n  node benchmarks/run-ablation-suite.mjs --list-methods [--json]',
  );
  process.exit(1);
}
