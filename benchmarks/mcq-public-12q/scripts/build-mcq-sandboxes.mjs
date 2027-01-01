#!/usr/bin/env node
/**
 * Deterministic Sandbox & Input Builder for All 8 Forced-Choice MCQ Evaluation Conditions
 *
 * Regime 1 — Standalone Knowledge-Layer / Fast-Consult (`raw/` Withheld at Query Time):
 *   1. `arm0_forced_no_kb`                — Blinded questions JSON only (`0` repo files)
 *   2. `arm1_bm25_topk_raw_rag`           — Single-pass BM25 `k=4` (~300 words) JSON bundle only
 *   3. `arm2_compiled_legacy_v1`          — Pre-upgrade `@ base_sha` v1 cards + INDEX/README (`0` `raw/`)
 *   4. `arm3_compiled_v2_tag_stripped_prose` — Plain-prose v2.1 cards (`0` YAML/tags/`debates/`/`ontology.*`/`raw/`)
 *   5. `arm4_compiled_v2_full`            — Full OpenLLMWiki v2.1 cards + INDEX/README + `ontology.json` (`0` `raw/`)
 *
 * Regime 2 — Full-Workspace Agentic Regime (`raw/` Accessible + File-Reading Tools):
 *   6. `arm5_agentic_raw_only`            — Full `raw/` primary corpus only (`0` wiki cards)
 *   7. `arm6_agentic_legacy_v1_plus_raw`  — Pre-upgrade `Legacy-v1 @ base_sha` cards + full `raw/`
 *   8. `arm7_agentic_v2_plus_raw`         — Full `OpenLLMWiki v2.1` + `debates/` + `ontology.json` + full `raw/`
 *
 * Zero external dependencies; pure LF, UTF-8 without BOM; 0 hardcoded private repo tokens.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBM25RagBundle } from './bm25-raw-rag.mjs';
import {
  buildTagStrippedProseWiki,
  verifyTagStrippedProseDir,
  writePureLf,
} from './strip-v2-tags-to-prose.mjs';

const __filename = fileURLToPath(import.meta.url);

export const ALL_ARMS = [
  'arm0_forced_no_kb',
  'arm1_bm25_topk_raw_rag',
  'arm2_compiled_legacy_v1',
  'arm3_compiled_v2_tag_stripped_prose',
  'arm4_compiled_v2_full',
  'arm5_agentic_raw_only',
  'arm6_agentic_legacy_v1_plus_raw',
  'arm7_agentic_v2_plus_raw',
];

function sha256File(fp) {
  return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
}

function cleanDir(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function copyTextFilePureLf(srcFile, dstFile) {
  const buf = fs.readFileSync(srcFile);
  // Check if binary (null byte) -> copy raw; else normalize to UTF-8 no-BOM pure LF
  if (buf.includes(0x00)) {
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });
    fs.writeFileSync(dstFile, buf);
    return;
  }
  const text = buf.toString('utf8');
  writePureLf(dstFile, text);
}

function copyDirTreePureLf(srcDir, dstDir, filterFn = null) {
  if (!fs.existsSync(srcDir)) return 0;
  let count = 0;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const sFull = path.join(srcDir, ent.name);
    const dFull = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      count += copyDirTreePureLf(sFull, dFull, filterFn);
    } else if (ent.isFile()) {
      if (filterFn && !filterFn(sFull, ent.name)) continue;
      copyTextFilePureLf(sFull, dFull);
      count++;
    }
  }
  return count;
}

function copyWikiIndexFiles(srcWikiRoot, dstWikiRoot) {
  let count = 0;
  for (const fname of ['INDEX.md', 'index.md', 'README.md']) {
    const candidate = path.join(srcWikiRoot, fname);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      copyTextFilePureLf(candidate, path.join(dstWikiRoot, fname));
      count++;
    }
  }
  return count;
}

function copyLegacyV1Compiled(repoEntry, dstRepoRoot) {
  const v1Base = path.resolve(repoEntry.v1_dir);
  let cardFiles = 0;
  let indexFiles = 0;

  for (const rootRel of repoEntry.wiki_roots || ['.']) {
    const srcWiki = rootRel === '.' ? v1Base : path.join(v1Base, rootRel);
    const dstWiki = rootRel === '.' ? dstRepoRoot : path.join(dstRepoRoot, rootRel);
    for (const sub of ['conclusion', 'entity', 'synthesis']) {
      cardFiles += copyDirTreePureLf(
        path.join(srcWiki, sub),
        path.join(dstWiki, sub),
        (_full, name) => name.endsWith('.md')
      );
    }
    indexFiles += copyWikiIndexFiles(srcWiki, dstWiki);
  }

  // Fallback pre-upgrade @ base_sha summary notes when a repo had 0 formal v1 cards at base_sha
  if (cardFiles === 0 && Array.isArray(repoEntry.v1_summary_fallback_files)) {
    for (const relFile of repoEntry.v1_summary_fallback_files) {
      const srcFile = path.join(v1Base, relFile);
      if (fs.existsSync(srcFile) && fs.statSync(srcFile).isFile()) {
        const dstFile = path.join(dstRepoRoot, relFile);
        if (!fs.existsSync(dstFile)) {
          copyTextFilePureLf(srcFile, dstFile);
          indexFiles++;
        }
      }
    }
  }

  return { cardFiles, indexFiles };
}

function copyV2FullCompiled(repoEntry, dstRepoRoot, { includeDebates = false } = {}) {
  const v2Base = path.resolve(repoEntry.v2_dir);
  let cardFiles = 0;
  let indexFiles = 0;
  let ontologyFiles = 0;
  let debateFiles = 0;

  for (const rootRel of repoEntry.wiki_roots || ['.']) {
    const srcWiki = rootRel === '.' ? v2Base : path.join(v2Base, rootRel);
    const dstWiki = rootRel === '.' ? dstRepoRoot : path.join(dstRepoRoot, rootRel);
    for (const sub of ['conclusion', 'entity', 'synthesis']) {
      cardFiles += copyDirTreePureLf(
        path.join(srcWiki, sub),
        path.join(dstWiki, sub),
        (_full, name) => name.endsWith('.md')
      );
    }
    indexFiles += copyWikiIndexFiles(srcWiki, dstWiki);

    const ontoSrc = path.join(srcWiki, 'reports', 'derived', 'ontology', 'ontology.json');
    if (fs.existsSync(ontoSrc)) {
      copyTextFilePureLf(ontoSrc, path.join(dstWiki, 'reports', 'derived', 'ontology', 'ontology.json'));
      ontologyFiles++;
    }

    if (includeDebates) {
      debateFiles += copyDirTreePureLf(
        path.join(srcWiki, 'debates'),
        path.join(dstWiki, 'debates'),
        (_full, name) => name.endsWith('.md')
      );
    }
  }

  return { cardFiles, indexFiles, ontologyFiles, debateFiles };
}

function copyCanonicalRaw(repoEntry, dstRepoRoot) {
  const v2Base = path.resolve(repoEntry.v2_dir);
  let rawFiles = 0;
  for (const rootRel of repoEntry.wiki_roots || ['.']) {
    const srcWiki = rootRel === '.' ? v2Base : path.join(v2Base, rootRel);
    const dstWiki = rootRel === '.' ? dstRepoRoot : path.join(dstRepoRoot, rootRel);
    rawFiles += copyDirTreePureLf(path.join(srcWiki, 'raw'), path.join(dstWiki, 'raw'));
  }
  return rawFiles;
}

function listAllFilesRec(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) out.push(path.relative(dir, full).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return out.sort();
}

export function verifySandboxIsolation({ sandboxesRoot, questionsFileName, expectedQuestionsSha256 }) {
  for (const arm of ALL_ARMS) {
    const armDir = path.join(sandboxesRoot, arm);
    const files = listAllFilesRec(armDir);

    if (arm === 'arm1_bm25_topk_raw_rag') {
      if (files.length !== 1 || files[0] !== 'r1-bm25-raw-rag.json') {
        throw new Error(`Isolation failure in ${arm}: expected only r1-bm25-raw-rag.json, got ${JSON.stringify(files)}`);
      }
      continue;
    }

    const qFile = path.join(armDir, questionsFileName);
    if (!fs.existsSync(qFile)) {
      throw new Error(`Missing ${questionsFileName} in ${arm}`);
    }
    const actualSha = sha256File(qFile);
    if (expectedQuestionsSha256 && actualSha !== expectedQuestionsSha256) {
      throw new Error(`Questions file SHA-256 mismatch in ${arm}: expected ${expectedQuestionsSha256}, got ${actualSha}`);
    }

    const repoFiles = files.filter((f) => f !== questionsFileName);

    if (arm === 'arm0_forced_no_kb' && repoFiles.length !== 0) {
      throw new Error(`Isolation failure in arm0_forced_no_kb: found extra files ${JSON.stringify(repoFiles)}`);
    }

    // Regime 1 arms (arm0..arm4) MUST NOT contain any raw/ file
    if (['arm0_forced_no_kb', 'arm2_compiled_legacy_v1', 'arm3_compiled_v2_tag_stripped_prose', 'arm4_compiled_v2_full'].includes(arm)) {
      const leakedRaw = repoFiles.filter((f) => f.includes('/raw/') || f.startsWith('raw/'));
      if (leakedRaw.length > 0) {
        throw new Error(`Regime 1 raw/ leak in ${arm}: ${JSON.stringify(leakedRaw.slice(0, 5))}`);
      }
    }

    // arm3 tag-stripped plain prose gate
    if (arm === 'arm3_compiled_v2_tag_stripped_prose') {
      const violations = verifyTagStrippedProseDir(path.join(armDir, 'repos'));
      if (violations.length > 0) {
        throw new Error(`Tag-stripped prose invariant failed in ${arm}:\n${violations.slice(0, 10).join('\n')}`);
      }
    }

    // arm5 raw-only gate: every repo file must live inside raw/
    if (arm === 'arm5_agentic_raw_only') {
      const nonRaw = repoFiles.filter((f) => !f.includes('/raw/'));
      if (nonRaw.length > 0) {
        throw new Error(`Non-raw file leaked into arm5_agentic_raw_only: ${JSON.stringify(nonRaw.slice(0, 5))}`);
      }
    }

    // No ontology.json allowed in arm0, arm2, arm3, arm5, arm6
    if (['arm0_forced_no_kb', 'arm2_compiled_legacy_v1', 'arm3_compiled_v2_tag_stripped_prose', 'arm5_agentic_raw_only', 'arm6_agentic_legacy_v1_plus_raw'].includes(arm)) {
      const leakedOnto = repoFiles.filter((f) => f.endsWith('ontology.json') || f.endsWith('ontology.ttl'));
      if (leakedOnto.length > 0) {
        throw new Error(`Ontology leak in ${arm}: ${JSON.stringify(leakedOnto)}`);
      }
    }
  }
}

export function buildAllMcqSandboxes({
  questionsPath,
  reposManifestPath,
  sandboxesRoot,
  inputsRoot,
}) {
  const qBuf = fs.readFileSync(questionsPath);
  const questionsSha256 = crypto.createHash('sha256').update(qBuf).digest('hex');
  const questionsFileName = path.basename(questionsPath);
  const questions = JSON.parse(qBuf.toString('utf8'));
  const reposManifest = JSON.parse(fs.readFileSync(reposManifestPath, 'utf8'));

  const activeRepoNames = new Set(questions.map((q) => q.repo));
  const activeRepos = reposManifest.repos.filter((r) => activeRepoNames.has(r.repo));
  if (activeRepos.length !== activeRepoNames.size) {
    throw new Error(`Some question repos are missing from ${reposManifestPath}`);
  }

  fs.mkdirSync(sandboxesRoot, { recursive: true });
  fs.mkdirSync(inputsRoot, { recursive: true });

  const armSummary = {};

  // 1. arm0_forced_no_kb
  {
    const arm = 'arm0_forced_no_kb';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    fs.writeFileSync(path.join(armDir, questionsFileName), qBuf);
    armSummary[arm] = { regime: 'regime1_standalone_no_raw', repo_files: 0 };
  }

  // 2. arm1_bm25_topk_raw_rag
  {
    const arm = 'arm1_bm25_topk_raw_rag';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    const bundle = buildBM25RagBundle({
      questions,
      reposManifest: { repos: activeRepos },
      topK: 4,
      targetWords: 300,
      overlapWords: 50,
    });
    const bundleJson = JSON.stringify(bundle, null, 2) + '\n';
    writePureLf(path.join(inputsRoot, 'r1-bm25-raw-rag.json'), bundleJson);
    writePureLf(path.join(armDir, 'r1-bm25-raw-rag.json'), bundleJson);
    armSummary[arm] = {
      regime: 'regime1_standalone_no_raw',
      top_k: 4,
      target_chunk_words: 300,
      repo_index_stats: bundle.repo_index_stats,
    };
  }

  // 3. arm2_compiled_legacy_v1
  {
    const arm = 'arm2_compiled_legacy_v1';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    fs.writeFileSync(path.join(armDir, questionsFileName), qBuf);
    let totalCards = 0;
    let totalIndex = 0;
    for (const r of activeRepos) {
      const counts = copyLegacyV1Compiled(r, path.join(armDir, 'repos', r.repo));
      totalCards += counts.cardFiles;
      totalIndex += counts.indexFiles;
    }
    armSummary[arm] = {
      regime: 'regime1_standalone_no_raw',
      v1_card_files: totalCards,
      index_or_summary_files: totalIndex,
      raw_files: 0,
    };
  }

  // 4. arm3_compiled_v2_tag_stripped_prose
  {
    const arm = 'arm3_compiled_v2_tag_stripped_prose';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    fs.writeFileSync(path.join(armDir, questionsFileName), qBuf);
    let totalStrippedCards = 0;
    for (const r of activeRepos) {
      const v2Base = path.resolve(r.v2_dir);
      const dstRepo = path.join(armDir, 'repos', r.repo);
      for (const rootRel of r.wiki_roots || ['.']) {
        const srcWiki = rootRel === '.' ? v2Base : path.join(v2Base, rootRel);
        const dstWiki = rootRel === '.' ? dstRepo : path.join(dstRepo, rootRel);
        const res = buildTagStrippedProseWiki({ srcWikiDir: srcWiki, outWikiDir: dstWiki });
        totalStrippedCards += res.cardCount;
      }
    }
    armSummary[arm] = {
      regime: 'regime1_standalone_no_raw',
      stripped_plain_prose_cards: totalStrippedCards,
      yaml_frontmatter_count: 0,
      ontology_files: 0,
      raw_files: 0,
    };
  }

  // 5. arm4_compiled_v2_full
  {
    const arm = 'arm4_compiled_v2_full';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    fs.writeFileSync(path.join(armDir, questionsFileName), qBuf);
    let totalCards = 0;
    let totalIndex = 0;
    let totalOnto = 0;
    for (const r of activeRepos) {
      const counts = copyV2FullCompiled(r, path.join(armDir, 'repos', r.repo), { includeDebates: false });
      totalCards += counts.cardFiles;
      totalIndex += counts.indexFiles;
      totalOnto += counts.ontologyFiles;
    }
    armSummary[arm] = {
      regime: 'regime1_standalone_no_raw',
      v2_card_files: totalCards,
      index_files: totalIndex,
      ontology_json_files: totalOnto,
      raw_files: 0,
    };
  }

  // 6. arm5_agentic_raw_only
  {
    const arm = 'arm5_agentic_raw_only';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    fs.writeFileSync(path.join(armDir, questionsFileName), qBuf);
    let totalRaw = 0;
    for (const r of activeRepos) {
      totalRaw += copyCanonicalRaw(r, path.join(armDir, 'repos', r.repo));
    }
    armSummary[arm] = {
      regime: 'regime2_agentic_with_raw',
      card_files: 0,
      raw_files: totalRaw,
    };
  }

  // 7. arm6_agentic_legacy_v1_plus_raw
  {
    const arm = 'arm6_agentic_legacy_v1_plus_raw';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    fs.writeFileSync(path.join(armDir, questionsFileName), qBuf);
    let totalCards = 0;
    let totalIndex = 0;
    let totalRaw = 0;
    for (const r of activeRepos) {
      const dstRepo = path.join(armDir, 'repos', r.repo);
      const counts = copyLegacyV1Compiled(r, dstRepo);
      totalCards += counts.cardFiles;
      totalIndex += counts.indexFiles;
      totalRaw += copyCanonicalRaw(r, dstRepo);
    }
    armSummary[arm] = {
      regime: 'regime2_agentic_with_raw',
      v1_card_files: totalCards,
      index_or_summary_files: totalIndex,
      raw_files: totalRaw,
    };
  }

  // 8. arm7_agentic_v2_plus_raw
  {
    const arm = 'arm7_agentic_v2_plus_raw';
    const armDir = cleanDir(path.join(sandboxesRoot, arm));
    fs.writeFileSync(path.join(armDir, questionsFileName), qBuf);
    let totalCards = 0;
    let totalIndex = 0;
    let totalOnto = 0;
    let totalDebates = 0;
    let totalRaw = 0;
    for (const r of activeRepos) {
      const dstRepo = path.join(armDir, 'repos', r.repo);
      const counts = copyV2FullCompiled(r, dstRepo, { includeDebates: true });
      totalCards += counts.cardFiles;
      totalIndex += counts.indexFiles;
      totalOnto += counts.ontologyFiles;
      totalDebates += counts.debateFiles;
      totalRaw += copyCanonicalRaw(r, dstRepo);
    }
    armSummary[arm] = {
      regime: 'regime2_agentic_with_raw',
      v2_card_files: totalCards,
      index_files: totalIndex,
      ontology_json_files: totalOnto,
      debate_receipt_files: totalDebates,
      raw_files: totalRaw,
    };
  }

  verifySandboxIsolation({
    sandboxesRoot,
    questionsFileName,
    expectedQuestionsSha256: questionsSha256,
  });

  const manifestOut = {
    schema: 'openllmwiki-mcq-sandbox-manifest/v1',
    questions_file: questionsFileName,
    questions_sha256: questionsSha256,
    question_count: questions.length,
    repo_count: activeRepos.length,
    arms: armSummary,
  };
  writePureLf(
    path.join(inputsRoot, 'sandbox-build-manifest.json'),
    JSON.stringify(manifestOut, null, 2) + '\n'
  );
  return manifestOut;
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcq-sandbox-builder-selftest-'));
  try {
    const v1 = path.join(tmp, 'v1');
    const v2 = path.join(tmp, 'v2');
    writePureLf(path.join(v1, 'README.md'), '# Legacy v1 Repo\n');
    writePureLf(
      path.join(v1, 'conclusion', 'c1.md'),
      '---\ntype: conclusion\nstatus: solid\n---\n# Legacy Claim\nUnbounded v1 summary.\n'
    );
    writePureLf(path.join(v2, 'README.md'), '# v2.1 Repo\n');
    writePureLf(
      path.join(v2, 'conclusion', 'c1.md'),
      '---\ntype: conclusion\nstatus: conditional\ndebate_ref: "debates/c1.md"\n---\n# Bounded Claim\n### 三席辩论裁决摘要 (Pro-Forum Tribunal Verdict)\n- **裁决状态**: `conditional` (`epistemic_zone: truth_core`)\n- **适用边界 (scope_boundary`)**: Holds only for N <= 1000.\n'
    );
    writePureLf(
      path.join(v2, 'conclusion', 'c1--refuted.md'),
      '---\ntype: conclusion\nstatus: refuted\ndo_not_assert: true\n---\n# [AUXILIARY · DO NOT ASSERT AS FACT] Overclaim\n> **Epistemic Zone**: `auxiliary` (`status: refuted`, `do_not_assert: true`)\nCounterexample at N = 5000.\n'
    );
    writePureLf(path.join(v2, 'debates', 'c1.md'), '# Debate receipt\n');
    writePureLf(path.join(v2, 'reports', 'derived', 'ontology', 'ontology.json'), '{"version":"2.1"}\n');
    writePureLf(path.join(v2, 'raw', 'exp.md'), '# Experiment\nMeasured N <= 1000 passes; N = 5000 fails.\n');

    const qPath = path.join(tmp, 'mcq-public-12q-questions-only.json');
    writePureLf(
      qPath,
      JSON.stringify(
        [
          {
            id: 'MCQ-P01',
            subset: 'public',
            repo: 'yuhang-openllmwiki',
            prompt: 'Up to what scale N does the property hold?',
            options: { A: 'N <= 1000', B: 'N <= 5000', C: 'N <= 10000', D: 'All N' },
          },
        ],
        null,
        2
      ) + '\n'
    );
    const mPath = path.join(tmp, 'repos.json');
    writePureLf(
      mPath,
      JSON.stringify(
        {
          repos: [
            {
              repo: 'yuhang-openllmwiki',
              subset: 'public',
              v1_dir: v1,
              v2_dir: v2,
              wiki_roots: ['.'],
              v1_summary_fallback_files: [],
            },
          ],
        },
        null,
        2
      ) + '\n'
    );

    const outManifest = buildAllMcqSandboxes({
      questionsPath: qPath,
      reposManifestPath: mPath,
      sandboxesRoot: path.join(tmp, 'sandboxes'),
      inputsRoot: path.join(tmp, 'inputs'),
    });

    if (Object.keys(outManifest.arms).length !== 8) {
      throw new Error('Expected 8 arms in sandbox build manifest');
    }
    console.log(JSON.stringify({ status: 'PASS', mode: 'self-test', arms_built: 8 }, null, 2));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
    return;
  }
  let questionsPath = null;
  let reposManifestPath = null;
  let sandboxesRoot = null;
  let inputsRoot = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--questions' && args[i + 1]) questionsPath = path.resolve(args[++i]);
    else if (args[i] === '--repos-manifest' && args[i + 1]) reposManifestPath = path.resolve(args[++i]);
    else if (args[i] === '--sandboxes-root' && args[i + 1]) sandboxesRoot = path.resolve(args[++i]);
    else if (args[i] === '--inputs-root' && args[i + 1]) inputsRoot = path.resolve(args[++i]);
  }

  if (!questionsPath || !reposManifestPath || !sandboxesRoot || !inputsRoot) {
    throw new Error(
      'Usage: node build-mcq-sandboxes.mjs --questions <mcq-*-questions-only.json> --repos-manifest <repos.json> --sandboxes-root <dir> --inputs-root <dir> | --self-test'
    );
  }

  const res = buildAllMcqSandboxes({
    questionsPath,
    reposManifestPath,
    sandboxesRoot,
    inputsRoot,
  });
  console.log(JSON.stringify({ status: 'PASS', ...res }, null, 2));
}

if (path.resolve(process.argv[1] || '') === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`[BUILD-MCQ-SANDBOXES FAIL] ${err.message}`);
    process.exit(1);
  }
}
