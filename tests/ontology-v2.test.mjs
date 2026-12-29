import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as wikiLint from '../bin/wiki-lint.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function sha256Text(s) {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

function writeFiles(baseDir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(baseDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
}

function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function buildHealthyV2Fixture() {
  const rawGood = '# Raw Good Evidence\nLine 2 empirical observation\nLine 3 scope condition\n';
  const rawBad = '# Raw Counterexample\nLine 2 disproves universal claim\n';
  const rawForecast = '# Raw 2028 Forecast\nLine 2 future hardware projection\n';

  const hashGood12 = sha256Text('# Raw Good Evidence\nLine 2 empirical observation');
  const hashGood23 = sha256Text('Line 2 empirical observation\nLine 3 scope condition');
  const hashBad12 = sha256Text('# Raw Counterexample\nLine 2 disproves universal claim');
  const hashForecast12 = sha256Text('# Raw 2028 Forecast\nLine 2 future hardware projection');

  return {
    'ontology-schema.json': JSON.stringify({ schema_version: '2.0.0' }, null, 2),
    'raw/good.md': rawGood,
    'raw/bad.md': rawBad,
    'raw/forecast.md': rawForecast,
    'bin/mock-gate.mjs': '// mock gate\n',
    'entity/e-core.md': `---
type: entity
category: concept
status: solid
created: 2026-12-29
updated: 2026-12-29
---
# Core Entity
### 定义
Core definition.
`,
    'entity/e-sub.md': `---
type: entity
category: pattern
status: solid
created: 2026-12-29
updated: 2026-12-29
depends_on:
  - "[[entity/e-core]]"
---
# Sub Entity
### 定义
Sub definition.
`,
    'entity/e-third.md': `---
type: entity
category: tool
status: provisional
created: 2026-12-29
updated: 2026-12-29
---
# Third Entity
### 定义
Third definition.
`,
    'synthesis/s-overview.md': `---
type: synthesis
topic: "Overview Synthesis"
entities:
  - "[[entity/e-core]]"
  - "[[entity/e-sub]]"
  - "[[entity/e-third]]"
status: solid
updated: 2026-12-29
---
# Overview
`,
    'debates/c-base.md': `---
target_card: "conclusion/c-base"
verdict_status: conditional
counsel_run_id: "run-counsel-001"
prosecutor_run_id: "run-prosecutor-002"
judge_run_id: "run-judge-003"
---
# Sealed Debate Receipt for c-base
`,
    'debates/c-downstream.md': `---
target_card: "conclusion/c-downstream"
verdict_status: guard
counsel_run_id: "run-counsel-011"
prosecutor_run_id: "run-prosecutor-012"
judge_run_id: "run-judge-013"
---
# Sealed Debate Receipt for c-downstream
`,
    'debates/c-forecast.md': `---
target_card: "conclusion/c-forecast"
verdict_status: agnostic
counsel_run_id: "run-counsel-021"
prosecutor_run_id: "run-prosecutor-022"
judge_run_id: "run-judge-023"
---
# Sealed Debate Receipt for c-forecast
`,
    'conclusion/c-base.md': `---
type: conclusion
claim: "在限定边界条件下观测规律稳定成立且具备可复现证据支撑"
status: conditional
confidence: high-inference
scope_boundary: "Node 22.x on Windows/Linux with UTF-8 normalized inputs"
evidence_sources:
  - "[[raw/good.md#L1-L2|Good Evidence Alias]]"
evidence_hashes:
  - "raw/good.md#L1-L2:${hashGood12}"
related_entities:
  - "[[entity/e-core]]"
supersedes:
  - "[[conclusion/c-base--refuted]]"
falsification_condition: "当在相同边界条件下出现可复现反例时本条件结论失效"
strongest_dissent: "极端并发输入可能触发未覆盖的竞态分支导致边界偏移"
debate_ref: "debates/c-base.md"
updated: 2026-12-29
---
# Bounded Conditional Claim
`,
    'conclusion/c-base--refuted.md': `---
type: conclusion
claim: "该观测规律在所有无约束环境下无条件普适成立"
status: refuted
confidence: fact
scope_boundary: "Universal unconstrained environment across all runtimes"
counterexample: "raw/bad.md#L1-L2 展示了无隔离环境下的明确反例失败记录"
lineage_parent: "conclusion/c-base"
superseded_by: "[[conclusion/c-base]]"
evidence_sources:
  - "[[raw/bad.md#L1-L2]]"
evidence_hashes:
  - "raw/bad.md#L1-L2:${hashBad12}"
related_entities:
  - "[[entity/e-core]]"
falsification_condition: "已被反例证伪，仅保留于辅助账本防止重复踩坑"
strongest_dissent: "原普适主张在早期的单样本测试中曾看似成立"
debate_ref: "debates/c-base.md"
updated: 2026-12-29
---
# Refuted Universal Claim
`,
    'conclusion/c-downstream.md': `---
type: conclusion
claim: "下游工程门禁必须强制执行隔离检查以阻断非受控环境写入污染"
status: guard
confidence: fact
scope_boundary: "CI and local pre-commit execution across active repositories"
depends_on:
  - "[[conclusion/c-base]]"
applies_to:
  - "repo:yuhang-openllmwiki"
enforced_by:
  - "bin/mock-gate.mjs"
evidence_sources:
  - "[[raw/good.md#L2-L3]]"
evidence_hashes:
  - "raw/good.md#L2-L3:${hashGood23}"
related_entities:
  - "[[entity/e-sub]]"
falsification_condition: "若底层运行时提供零开销硬件级只读快照保证则无需脚本门禁"
strongest_dissent: "门禁脚本增加了每次提交前的毫秒级静态校验耗时"
debate_ref: "debates/c-downstream.md"
updated: 2026-12-29
---
# Downstream Guard Claim
`,
    'conclusion/c-forecast.md': `---
type: conclusion
claim: "2028 年下一代架构将彻底消除软件级图元排序开销"
status: agnostic
confidence: hypothesis
scope_boundary: "2028 mainstream discrete GPU hardware generation"
agnostic_reason: "forecast_hypothesis"
decisive_test: "2028 年主流显卡发布后实测千万图元无排序光追帧耗时是否低于 1ms"
evidence_sources:
  - "[[raw/forecast.md#L1-L2]]"
evidence_hashes:
  - "raw/forecast.md#L1-L2:${hashForecast12}"
related_entities:
  - "[[entity/e-third]]"
falsification_condition: "若 2028 年旗舰 GPU 仍保留软件基数排序管线则预测不成立"
strongest_dissent: "半透明前向累积混合会破坏硬件光追的 Early-Out 吞吐效率"
debate_ref: "debates/c-forecast.md"
updated: 2026-12-29
---
# Agnostic Forecast Claim
`,
  };
}

test('schema.json and ontology-schema.json are upgraded to v2.0.0 with epistemic zones and ONTO-01..08', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '2.0.0');
  assert.equal(pkg.scripts.test, 'node --test tests/*.test.mjs');

  const schema = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'schema.json'), 'utf8'));
  assert.equal(schema.schema_version, '2.0.0');
  assert.deepEqual(schema.definitions.entity.status?.enum || schema.definitions.entity.properties.status.enum, [
    'provisional',
    'solid',
    'contested',
    'archived',
  ]);
  assert.deepEqual(schema.definitions.synthesis.properties.status.enum, [
    'provisional',
    'solid',
    'contested',
    'archived',
  ]);
  assert.deepEqual(schema.definitions.conclusion.properties.status.enum, [
    'verified',
    'conditional',
    'guard',
    'refuted',
    'agnostic',
    'archived',
  ]);

  const req = new Set(schema.definitions.conclusion.required);
  for (const field of [
    'type',
    'claim',
    'status',
    'confidence',
    'scope_boundary',
    'evidence_sources',
    'evidence_hashes',
    'related_entities',
    'falsification_condition',
    'strongest_dissent',
    'debate_ref',
    'updated',
  ]) {
    assert.ok(req.has(field), `schema.json conclusion.required missing ${field}`);
  }
  const cProps = schema.definitions.conclusion.properties;
  assert.equal(cProps.scope_boundary.minLength, 10);
  assert.equal(cProps.counterexample.minLength, 10);
  assert.deepEqual(cProps.agnostic_reason.enum, [
    'untested',
    'forecast_hypothesis',
    'contested_tie',
    'insufficient_evidence',
  ]);
  assert.equal(cProps.decisive_test.minLength, 10);
  assert.equal(cProps.lineage_parent.type, 'string');

  const onto = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'ontology-schema.json'), 'utf8'));
  assert.equal(onto.schema_version, '2.0.0');
  assert.deepEqual(onto.epistemic_zones.truth_core.statuses, ['verified', 'conditional', 'guard']);
  assert.equal(onto.epistemic_zones.truth_core.assertable, true);
  assert.deepEqual(onto.epistemic_zones.auxiliary.statuses, ['refuted', 'agnostic']);
  assert.equal(onto.epistemic_zones.auxiliary.assertable, false);
  assert.equal(onto.epistemic_zones.auxiliary.do_not_assert, true);
  assert.deepEqual(onto.epistemic_zones.archived.statuses, ['archived']);
  assert.equal(onto.epistemic_zones.archived.assertable, false);

  assert.deepEqual(onto.typed_edges.related_entities.from, ['conclusion']);
  assert.deepEqual(onto.typed_edges.related_entities.to, ['entity']);
  assert.deepEqual(onto.typed_edges.includes_entity.from, ['synthesis']);
  assert.deepEqual(onto.typed_edges.includes_entity.to, ['entity']);

  const invIds = onto.invariants.map((x) => x.id);
  for (const code of ['ONTO-01', 'ONTO-02', 'ONTO-03', 'ONTO-04', 'ONTO-05', 'ONTO-06', 'ONTO-07', 'ONTO-08']) {
    assert.ok(invIds.includes(code), `ontology-schema.json missing invariant ${code}`);
  }
});

test('bin/wiki-lint.mjs exports all required v2 symbols and helper semantics', () => {
  assert.deepEqual(wikiLint.TRUTH_CORE_STATUSES, ['verified', 'conditional', 'guard']);
  assert.deepEqual(wikiLint.AUXILIARY_STATUSES, ['refuted', 'agnostic']);
  for (const fn of [
    'epistemicZoneOf',
    'parseFrontmatter',
    'normalizeCardId',
    'parseEvidenceSpan',
    'computeFragmentSha256',
    'verifyDebateReceiptQuick',
    'computeBlastRadius',
    'computeSourceWithdrawal',
    'runWikiLint',
  ]) {
    assert.equal(typeof wikiLint[fn], 'function', `Missing exported function ${fn}`);
  }

  assert.equal(wikiLint.epistemicZoneOf('verified'), 'truth_core');
  assert.equal(wikiLint.epistemicZoneOf('conditional'), 'truth_core');
  assert.equal(wikiLint.epistemicZoneOf('guard'), 'truth_core');
  assert.equal(wikiLint.epistemicZoneOf('refuted'), 'auxiliary');
  assert.equal(wikiLint.epistemicZoneOf('agnostic'), 'auxiliary');
  assert.equal(wikiLint.epistemicZoneOf('archived'), 'archived');
  assert.equal(wikiLint.epistemicZoneOf('solid'), 'legacy_v1');
  assert.equal(wikiLint.epistemicZoneOf('provisional'), 'legacy_v1');

  const parsedFm = wikiLint.parseFrontmatter(
    '---\nclaim: "Quoted \\"inner\\" and $O(\\log N)$"\nitems: ["a", \'b\']\nlist:\n  - "item \\"1\\""\n---\nBody\n',
  );
  assert.equal(parsedFm.frontmatter.claim, 'Quoted "inner" and $O(\\log N)$');
  assert.deepEqual(parsedFm.frontmatter.items, ['a', 'b']);
  assert.deepEqual(parsedFm.frontmatter.list, ['item "1"']);
});

test('parseEvidenceSpan strips quotes, wikilinks, and |alias display suffixes (Review Focus #2)', () => {
  const s1 = wikiLint.parseEvidenceSpan('"[[./raw\\docs\\note.md#L10-L20|Display Alias]]"');
  assert.deepEqual(s1, {
    rawPath: 'raw/docs/note.md',
    startLine: 10,
    endLine: 20,
    canonicalSpan: 'raw/docs/note.md#L10-L20',
  });

  const s2 = wikiLint.parseEvidenceSpan('[[raw/docs/note.md#L7|Single Line]]');
  assert.deepEqual(s2, {
    rawPath: 'raw/docs/note.md',
    startLine: 7,
    endLine: 7,
    canonicalSpan: 'raw/docs/note.md#L7-L7',
  });

  const s3 = wikiLint.parseEvidenceSpan('[[raw/docs/note.md|No Lines]]');
  assert.equal(s3.rawPath, 'raw/docs/note.md');
  assert.equal(s3.startLine, null);
  assert.equal(s3.endLine, null);

  assert.equal(wikiLint.parseEvidenceSpan('   '), null);
});

test('computeFragmentSha256 normalizes CRLF vs LF and rejects out-of-bounds spans (Review Focus #1)', () => {
  const lfTrailing = 'alpha\nbeta\n';
  const crlfTrailing = 'alpha\r\nbeta\r\n';
  const lfNoTrailing = 'alpha\nbeta';

  const h1 = wikiLint.computeFragmentSha256(lfTrailing, 1, 2);
  const h2 = wikiLint.computeFragmentSha256(crlfTrailing, 1, 2);
  const h3 = wikiLint.computeFragmentSha256(lfNoTrailing, 1, 2);
  assert.equal(h1, sha256Text('alpha\nbeta'));
  assert.equal(h1, h2);
  assert.equal(h1, h3);

  const outOfBounds = (() => {
    try {
      return wikiLint.computeFragmentSha256(lfTrailing, 1, 3);
    } catch {
      return null;
    }
  })();
  assert.equal(outOfBounds, null);

  const reversed = (() => {
    try {
      return wikiLint.computeFragmentSha256(lfTrailing, 2, 1);
    } catch {
      return null;
    }
  })();
  assert.equal(reversed, null);
});

test('healthy v2 fixture passes strictV2 lint under both LF and CRLF raw files', () => {
  withTempDir('wiki-v2-healthy-', (dir) => {
    writeFiles(dir, buildHealthyV2Fixture());
    const resLf = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.equal(resLf.ok, true, JSON.stringify(resLf.errors));

    // Rewrite raw/good.md with CRLF line endings; CON-09 hash must remain valid
    const rawGoodPath = path.join(dir, 'raw/good.md');
    const crlf = fs.readFileSync(rawGoodPath, 'utf8').replace(/\r?\n/g, '\r\n');
    fs.writeFileSync(rawGoodPath, crlf, 'utf8');
    const resCrlf = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.equal(resCrlf.ok, true, JSON.stringify(resCrlf.errors));
  });
});

test('M1.3 RAW-01 allows newly staged raw/ files (diff-filter=A) and blocks modified tracked raw/ files (diff-filter=M)', () => {
  withTempDir('wiki-v2-gitraw-', (dir) => {
    writeFiles(dir, buildHealthyV2Fixture());
    execSync('git init', { cwd: dir, stdio: 'ignore' });
    execSync('git config user.email "test@example.com"', { cwd: dir, stdio: 'ignore' });
    execSync('git config user.name "Test Runner"', { cwd: dir, stdio: 'ignore' });
    execSync('git add .', { cwd: dir, stdio: 'ignore' });
    execSync('git commit -m "initial"', { cwd: dir, stdio: 'ignore' });

    // Newly added & staged raw file (A) must be allowed
    writeFiles(dir, { 'raw/newly-ingested.md': '# Brand New Primary Benchmark\nLine 2\n' });
    execSync('git add raw/newly-ingested.md', { cwd: dir, stdio: 'ignore' });
    const resAdded = wikiLint.runWikiLint(dir, { checkGitRaw: true });
    assert.equal(
      resAdded.errors.some((e) => e.code === 'RAW-01'),
      false,
      `Newly staged raw/ file should not trigger RAW-01: ${JSON.stringify(resAdded.errors)}`,
    );

    // Modifying a tracked raw file (M) must trigger RAW-01
    fs.appendFileSync(path.join(dir, 'raw/forecast.md'), 'Tampered line\n', 'utf8');
    const resModified = wikiLint.runWikiLint(dir, { checkGitRaw: true });
    assert.equal(resModified.ok, false);
    assert.ok(resModified.errors.some((e) => e.code === 'RAW-01' && e.file === 'raw/forecast.md'));
  });
});

test('M1.1 CON-08 rejects missing #La-Lb in strictV2 and out-of-bounds #L99999 in both strictV2 and compat-v1', () => {
  withTempDir('wiki-v2-con08-', (dir) => {
    const f = buildHealthyV2Fixture();
    f['conclusion/c-base.md'] = f['conclusion/c-base.md'].replace(
      'raw/good.md#L1-L2|Good Evidence Alias',
      'raw/good.md|Missing Line Anchor',
    );
    writeFiles(dir, f);
    const resMissingSpan = wikiLint.runWikiLint(dir, { checkGitRaw: false, strictV2: true });
    assert.ok(resMissingSpan.errors.some((e) => e.code === 'CON-08'));

    // Out-of-bounds #L99999 must fail even when strictV2: false
    const f2 = buildHealthyV2Fixture();
    f2['conclusion/c-base.md'] = f2['conclusion/c-base.md'].replace(
      'raw/good.md#L1-L2|Good Evidence Alias',
      'raw/good.md#L99999-L100000',
    );
    const dir2 = path.join(dir, 'oob');
    writeFiles(dir2, f2);
    const resOobV2 = wikiLint.runWikiLint(dir2, { checkGitRaw: false, strictV2: true });
    assert.ok(resOobV2.errors.some((e) => e.code === 'CON-08'));
    const resOobV1 = wikiLint.runWikiLint(dir2, { checkGitRaw: false, strictV2: false });
    assert.ok(resOobV1.errors.some((e) => e.code === 'CON-08'));
  });
});

test('M1.2 CON-09 catches 1-char raw tamper and missing scope_boundary', () => {
  withTempDir('wiki-v2-con09-', (dir) => {
    const f = buildHealthyV2Fixture();
    f['raw/good.md'] = f['raw/good.md'].replace('observation', 'observatioX');
    writeFiles(dir, f);
    const resTamper = wikiLint.runWikiLint(dir, { checkGitRaw: false, strictV2: true });
    assert.ok(resTamper.errors.some((e) => e.code === 'CON-09'));

    const dir2 = path.join(dir, 'short-scope');
    const f2 = buildHealthyV2Fixture();
    f2['conclusion/c-base.md'] = f2['conclusion/c-base.md'].replace(
      'scope_boundary: "Node 22.x on Windows/Linux with UTF-8 normalized inputs"',
      'scope_boundary: "too short"',
    );
    writeFiles(dir2, f2);
    const resScope = wikiLint.runWikiLint(dir2, { checkGitRaw: false, strictV2: true });
    assert.ok(resScope.errors.some((e) => e.code === 'CON-09'));
  });
});

test('ONTO-01..08 enforce endpoint kinds, zone purity, receipt isolation, and acyclicity', () => {
  // ONTO-01: entity declaring contradicts -> endpoint kind mismatch
  withTempDir('wiki-v2-onto01-', (dir) => {
    const f = buildHealthyV2Fixture();
    f['entity/e-sub.md'] = f['entity/e-sub.md'].replace(
      'depends_on:\n  - "[[entity/e-core]]"',
      'depends_on:\n  - "[[entity/e-core]]"\ncontradicts:\n  - "[[conclusion/c-base]]"',
    );
    writeFiles(dir, f);
    const res = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.ok(res.errors.some((e) => e.code === 'ONTO-01' && e.file === 'entity/e-sub.md'));
  });

  // ONTO-02: two truth_core conclusions linked by contradicts
  withTempDir('wiki-v2-onto02-', (dir) => {
    const f = buildHealthyV2Fixture();
    f['conclusion/c-downstream.md'] = f['conclusion/c-downstream.md'].replace(
      'depends_on:\n  - "[[conclusion/c-base]]"',
      'contradicts:\n  - "[[conclusion/c-base]]"',
    );
    writeFiles(dir, f);
    const res = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.ok(res.errors.some((e) => e.code === 'ONTO-02'));
  });

  // ONTO-03: truth_core conclusion depends_on agnostic/refuted conclusion
  withTempDir('wiki-v2-onto03-', (dir) => {
    const f = buildHealthyV2Fixture();
    f['conclusion/c-downstream.md'] = f['conclusion/c-downstream.md'].replace(
      'depends_on:\n  - "[[conclusion/c-base]]"',
      'depends_on:\n  - "[[conclusion/c-forecast]]"',
    );
    writeFiles(dir, f);
    const res = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.ok(res.errors.some((e) => e.code === 'ONTO-03'));
  });

  // M1.8 & M1.9 ONTO-04: supersedes pointing to truth_core card + cycle in depends_on
  withTempDir('wiki-v2-onto04-', (dir) => {
    const f = buildHealthyV2Fixture();
    f['conclusion/c-downstream.md'] = f['conclusion/c-downstream.md'].replace(
      'depends_on:\n  - "[[conclusion/c-base]]"',
      'supersedes:\n  - "[[conclusion/c-base]]"',
    );
    writeFiles(dir, f);
    const resSupTruth = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.ok(resSupTruth.errors.some((e) => e.code === 'ONTO-04'));

    const dirCyc = path.join(dir, 'cycle');
    const fCyc = buildHealthyV2Fixture();
    fCyc['entity/e-core.md'] = fCyc['entity/e-core.md'].replace(
      'updated: 2026-12-29\n---',
      'updated: 2026-12-29\ndepends_on:\n  - "[[entity/e-sub]]"\n---',
    );
    writeFiles(dirCyc, fCyc);
    const resCyc = wikiLint.runWikiLint(dirCyc, { checkGitRaw: false });
    assert.ok(resCyc.errors.some((e) => e.code === 'ONTO-04'));
  });

  // ONTO-06: legacy status=solid fails in strictV2, passes in strictV2: false
  withTempDir('wiki-v2-onto06-', (dir) => {
    const f = buildHealthyV2Fixture();
    delete f['conclusion/c-base--refuted.md'];
    delete f['conclusion/c-downstream.md'];
    delete f['conclusion/c-forecast.md'];
    f['conclusion/c-base.md'] = f['conclusion/c-base.md']
      .replace('status: conditional', 'status: solid')
      .replace('supersedes:\n  - "[[conclusion/c-base--refuted]]"\n', '');
    writeFiles(dir, f);
    const resStrict = wikiLint.runWikiLint(dir, { checkGitRaw: false, strictV2: true });
    assert.ok(resStrict.errors.some((e) => e.code === 'ONTO-06'));
    const resCompat = wikiLint.runWikiLint(dir, { checkGitRaw: false, strictV2: false });
    assert.equal(resCompat.ok, true, JSON.stringify(resCompat.errors));
  });

  // M1.4 ONTO-07: single-session fake debate receipt (counsel_run_id === prosecutor_run_id)
  withTempDir('wiki-v2-onto07-', (dir) => {
    const f = buildHealthyV2Fixture();
    f['debates/c-base.md'] = f['debates/c-base.md'].replace(
      'prosecutor_run_id: "run-prosecutor-002"',
      'prosecutor_run_id: "run-counsel-001"',
    );
    writeFiles(dir, f);
    const res = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.ok(res.errors.some((e) => e.code === 'ONTO-07'));
  });

  // M1.6 & M1.7 ONTO-08: verified+hypothesis, refuted missing counterexample, refuted with applies_to, agnostic missing decisive_test
  withTempDir('wiki-v2-onto08-', (dir) => {
    const f1 = buildHealthyV2Fixture();
    f1['conclusion/c-base.md'] = f1['conclusion/c-base.md'].replace(
      'confidence: high-inference',
      'confidence: hypothesis',
    );
    const d1 = path.join(dir, 'hyp-in-truth');
    writeFiles(d1, f1);
    assert.ok(wikiLint.runWikiLint(d1, { checkGitRaw: false }).errors.some((e) => e.code === 'ONTO-08'));

    const f2 = buildHealthyV2Fixture();
    f2['conclusion/c-base--refuted.md'] = f2['conclusion/c-base--refuted.md'].replace(
      /counterexample:.*\n/,
      'applies_to:\n  - "repo:should-not-bind"\n',
    );
    const d2 = path.join(dir, 'refuted-applies');
    writeFiles(d2, f2);
    const r2 = wikiLint.runWikiLint(d2, { checkGitRaw: false });
    assert.ok(
      r2.errors.filter((e) => e.code === 'ONTO-08' && e.file === 'conclusion/c-base--refuted.md').length >= 2,
    );

    const f3 = buildHealthyV2Fixture();
    f3['conclusion/c-forecast.md'] = f3['conclusion/c-forecast.md'].replace(/decisive_test:.*\n/, '');
    const d3 = path.join(dir, 'agnostic-missing-test');
    writeFiles(d3, f3);
    assert.ok(wikiLint.runWikiLint(d3, { checkGitRaw: false }).errors.some((e) => e.code === 'ONTO-08'));
  });
});

test('Review Focus #4 computeSourceWithdrawal propagates ONLY reverse depends_on without contaminating supersedes', () => {
  withTempDir('wiki-v2-withdraw-', (dir) => {
    writeFiles(dir, buildHealthyV2Fixture());
    const lint = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.equal(lint.ok, true);

    // Withdrawing raw/bad.md (cited only by c-base--refuted) must NOT contaminate c-base (which supersedes c-base--refuted) or c-downstream
    const wBad = wikiLint.computeSourceWithdrawal(lint.cards, lint.edges, './raw\\bad.md');
    assert.equal(wBad.rawPath, 'raw/bad.md');
    assert.equal(wBad.exists, true);
    assert.deepEqual(wBad.impactedTruthCore, []);
    assert.deepEqual(wBad.impactedAuxiliary, ['conclusion/c-base--refuted']);
    assert.deepEqual(wBad.canonicalRootIds, ['conclusion/c-base']);
    assert.deepEqual(wBad.impactedExternal, []);

    // Withdrawing raw/good.md impacts c-base and transitively c-downstream (via depends_on) + repo:yuhang-openllmwiki
    const wGood = wikiLint.computeSourceWithdrawal(lint.cards, lint.edges, 'raw/good.md');
    assert.equal(wGood.exists, true);
    assert.deepEqual(wGood.impactedTruthCore, ['conclusion/c-base', 'conclusion/c-downstream']);
    assert.deepEqual(wGood.impactedAuxiliary, []);
    assert.deepEqual(wGood.canonicalRootIds, ['conclusion/c-base', 'conclusion/c-downstream']);
    assert.deepEqual(wGood.impactedExternal, [
      { from: 'conclusion/c-downstream', type: 'applies_to', target: 'repo:yuhang-openllmwiki' },
    ]);

    // CLI --withdraw --json works
    const cliJson = JSON.parse(
      execFileSync(
        process.execPath,
        [path.join(REPO_ROOT, 'bin/wiki-lint.mjs'), '--root', dir, '--withdraw', 'raw/bad.md', '--json'],
        { encoding: 'utf8' },
      ),
    );
    assert.deepEqual(cliJson.impactedTruthCore, []);
    assert.deepEqual(cliJson.impactedAuxiliary, ['conclusion/c-base--refuted']);
    assert.deepEqual(cliJson.canonicalRootIds, ['conclusion/c-base']);
  });
});

test('CON-02 allows 5..90 char claims without warning, warns >90 (CON-W1), and errors <5', () => {
  withTempDir('wiki-v2-claimlen-', (dir) => {
    const f = buildHealthyV2Fixture();
    const claim75 = 'A'.repeat(75);
    f['conclusion/c-base.md'] = f['conclusion/c-base.md'].replace(
      /claim: ".*"/,
      `claim: "${claim75}"`,
    );
    writeFiles(dir, f);
    const r75 = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.equal(r75.ok, true);
    assert.equal(r75.warnings.some((w) => w.code === 'CON-W1'), false);

    const d95 = path.join(dir, 'long');
    const f95 = buildHealthyV2Fixture();
    f95['conclusion/c-base.md'] = f95['conclusion/c-base.md'].replace(
      /claim: ".*"/,
      `claim: "${'B'.repeat(95)}"`,
    );
    writeFiles(d95, f95);
    const r95 = wikiLint.runWikiLint(d95, { checkGitRaw: false });
    assert.equal(r95.ok, true);
    assert.equal(r95.warnings.some((w) => w.code === 'CON-W1'), true);

    const dShort = path.join(dir, 'short');
    const fShort = buildHealthyV2Fixture();
    fShort['conclusion/c-base.md'] = fShort['conclusion/c-base.md'].replace(
      /claim: ".*"/,
      'claim: "abcd"',
    );
    writeFiles(dShort, fShort);
    const rShort = wikiLint.runWikiLint(dShort, { checkGitRaw: false });
    assert.equal(rShort.ok, false);
    assert.equal(rShort.errors.some((e) => e.code === 'CON-02'), true);
  });
});

test('verifyDebateReceiptQuick and archived conclusion edge cases + supersedes cycle (M1.9)', () => {
  withTempDir('wiki-v2-receipts-', (dir) => {
    const f = buildHealthyV2Fixture();
    const hashGood12 = sha256Text('# Raw Good Evidence\nLine 2 empirical observation');
    f['conclusion/c-retired.md'] = `---
type: conclusion
claim: "已归档的历史重复卡片无需强制绑定三席辩论回执"
status: archived
confidence: hypothesis
scope_boundary: "Retired historical duplicate schema card"
evidence_sources:
  - "[[raw/good.md#L1-L2]]"
evidence_hashes:
  - "raw/good.md#L1-L2:${hashGood12}"
related_entities:
  - "[[entity/e-core]]"
falsification_condition: "已归档卡片不再参与断言与下游依赖推导"
strongest_dissent: "保留归档文件用于审计历史演化链接完整性"
updated: 2026-12-29
---
# Archived Card
`;
    writeFiles(dir, f);
    const rArchived = wikiLint.runWikiLint(dir, { checkGitRaw: false });
    assert.equal(rArchived.ok, true, JSON.stringify(rArchived.errors));

    // Direct verifyDebateReceiptQuick checks
    assert.equal(
      wikiLint.verifyDebateReceiptQuick(dir, 'conclusion/c-base', 'conditional', 'debates/c-base.md').ok,
      true,
    );
    assert.equal(
      wikiLint.verifyDebateReceiptQuick(dir, 'conclusion/c-base--refuted', 'refuted', 'debates/c-base.md').ok,
      true,
    );
    assert.equal(
      wikiLint.verifyDebateReceiptQuick(dir, 'conclusion/c-base', 'verified', 'debates/c-base.md').ok,
      false,
    );
    assert.equal(
      wikiLint.verifyDebateReceiptQuick(dir, 'conclusion/c-other', 'conditional', 'debates/c-base.md').ok,
      false,
    );
    assert.equal(
      wikiLint.verifyDebateReceiptQuick(dir, 'conclusion/c-base', 'conditional', '../outside.md').ok,
      false,
    );

    // Cycle in supersedes -> ONTO-04
    const dSupCyc = path.join(dir, 'sup-cycle');
    const fSup = buildHealthyV2Fixture();
    fSup['conclusion/c-forecast.md'] = fSup['conclusion/c-forecast.md'].replace(
      'updated: 2026-12-29\n---',
      'supersedes:\n  - "[[conclusion/c-base--refuted]]"\nupdated: 2026-12-29\n---',
    );
    fSup['conclusion/c-base--refuted.md'] = fSup['conclusion/c-base--refuted.md']
      .replace('superseded_by: "[[conclusion/c-base]]"', 'supersedes:\n  - "[[conclusion/c-forecast]]"');
    fSup['conclusion/c-base.md'] = fSup['conclusion/c-base.md'].replace(
      'supersedes:\n  - "[[conclusion/c-base--refuted]]"\n',
      '',
    );
    writeFiles(dSupCyc, fSup);
    const rSupCyc = wikiLint.runWikiLint(dSupCyc, { checkGitRaw: false });
    assert.ok(rSupCyc.errors.some((e) => e.code === 'ONTO-04' && e.msg.includes('演化闭环')));
  });
});
