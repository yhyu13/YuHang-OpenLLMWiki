#!/usr/bin/env node
/**
 * Deterministic Tag-Stripped Plain-Prose Stripper (`arm3_compiled_v2_tag_stripped_prose`)
 *
 * Scientific control: strips ALL OpenLLMWiki v2.1 YAML frontmatter (`status:`, `do_not_assert:`,
 * `confidence:`, `debate_ref:`, etc.), Dual-Zone headers (`Truth Core`, `Auxiliary`, `do_not_assert`),
 * split-status filename suffixes (`--agnostic`, `--refuted`), `debates/` links, and `ontology.*`
 * artifacts from `conclusion/*.md`, `entity/*.md`, and `synthesis/*.md`, leaving pure plain-English
 * and Chinese factual prose bodies & source quotes.
 *
 * Zero external dependencies; pure LF, UTF-8 without BOM.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

export const FORBIDDEN_V2_TOKENS_REGEX = [
  { label: 'yaml_frontmatter', re: /^---\n/ },
  { label: 'truth_core', re: /\bTruth\s*Core\b|\btruth_core\b/i },
  { label: 'auxiliary_zone', re: /\[AUXILIARY|\bepistemic_zone\b|\bsplit_auxiliary\b|\bAuxiliary\b/ },
  { label: 'do_not_assert', re: /\bdo_not_assert\b|\bdoNotAssert\b|\bDO NOT ASSERT\b/i },
  { label: 'debate_ref', re: /\bdebate_ref\b|\bdebates\/[A-Za-z0-9._-]+/i },
  { label: 'ontology_files', re: /\bontology\.(json|ttl)\b|\bshapes\.ttl\b/i },
  { label: 'status_key', re: /\b(verdict_status|agnostic_reason|lineage_parent)\b|\bstatus\s*:\s*(verified|conditional|guard|agnostic|refuted|solid|provisional)\b/i },
  { label: 'filename_status_suffix', re: /--(agnostic|refuted)\b/i },
];

export function neutralizeCardFilename(filename) {
  return filename
    .replace(/--agnostic(\.md)?$/i, '--subclaim-a$1')
    .replace(/--refuted(\.md)?$/i, '--subclaim-r$1');
}

function stripLeadingYamlFrontmatter(rawText) {
  const lf = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!lf.startsWith('---\n')) return lf;
  const endIdx = lf.indexOf('\n---\n', 4);
  if (endIdx === -1) return lf;
  return lf.slice(endIdx + 5).replace(/^\n+/, '');
}

function scrubInlineSchemaTokens(line) {
  let out = line;
  // Neutralize split-card wikilinks
  out = out.replace(/--agnostic(?=\]\]|\b)/gi, '--subclaim-a');
  out = out.replace(/--refuted(?=\]\]|\b)/gi, '--subclaim-r');

  // Remove [[debates/...]] references
  out = out.replace(/\[\[debates\/[^\]]+\]\]/gi, '（详见核查记录）');
  out = out.replace(/\bdebates\/[A-Za-z0-9._-]+/gi, '核查记录');

  // Neutralize Dual-Zone / schema terms while keeping surrounding prose intact
  out = out.replace(/\[AUXILIARY\s*[·•-]\s*DO NOT ASSERT AS FACT\]\s*/gi, '');
  out = out.replace(/\[TRUTH\s*CORE[^\]]*\]\s*/gi, '');
  out = out.replace(/\bDO NOT ASSERT AS FACT\b/gi, '待核查假设');
  out = out.replace(/\bTruth\s*Core\b|\btruth_core\b/gi, '核心记录');
  out = out.replace(/\bsplit_auxiliary\b/gi, '衍生分拆说明');
  out = out.replace(/\bepistemic_zone\s*:\s*[A-Za-z_-]+/gi, '');
  out = out.replace(/\bepistemic_zone\b/gi, '分类区间');
  out = out.replace(/\bAuxiliary\b/g, '边界备注');
  out = out.replace(/\bdo_not_assert\s*:\s*(true|false)/gi, '');
  out = out.replace(/\bdo_not_assert\b|\bdoNotAssert\b/gi, '边界约束');
  out = out.replace(/\bverdict_status\s*:\s*[A-Za-z_-]+/gi, '核查结论');
  out = out.replace(/\bstatus\s*:\s*(verified|conditional|guard|agnostic|refuted|solid|provisional)/gi, '记录类别');
  out = out.replace(/\bagnostic_reason\s*:\s*[A-Za-z_-]+/gi, '待核原因');
  out = out.replace(/\bagnostic_reason\b/gi, '待核原因');
  out = out.replace(/\blineage_parent\b/gi, '关联主条目');
  out = out.replace(/\bdebate_ref\b/gi, '复核记录');
  out = out.replace(/\bontology\.(json|ttl)\b/gi, '结构化索引');
  out = out.replace(/\bshapes\.ttl\b/gi, '校验规则');
  out = out.replace(/\bconfidence\s*:\s*[A-Za-z_-]+/gi, '');
  out = out.replace(/`?(forecast_hypothesis|insufficient_evidence|high-inference)`?/g, '证据边界');
  out = out.replace(/（\s*(?:记录类别|证据边界|agnostic|refuted|verified|conditional|guard)[，,\s]*(?:证据边界|agnostic|refuted|verified|conditional|guard)*\s*）/gi, '');
  out = out.replace(/\(\s*`?(?:agnostic|refuted|verified|conditional|guard)`?\s*\)/gi, '');
  return out;
}

export function stripMarkdownToPlainProse(rawMd) {
  const body = stripLeadingYamlFrontmatter(rawMd);
  const lines = body.split('\n');
  const kept = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    // Drop pure v2.1 metadata callout lines and verdict-tag lines
    if (/^>\s*\*\*(Epistemic Zone|Debate Receipt|Lineage Parent|Verdict Status|Status)\*\*\s*:/i.test(trimmed)) {
      continue;
    }
    if (/^-\s*\*\*(裁决状态|辩论回执|辅助分拆卡片|Verdict Status|Debate Receipt|Split Auxiliary)\*\*\s*:/i.test(trimmed)) {
      continue;
    }
    if (/^-\s*\*\*Reason\*\*\s*:\s*`?[A-Za-z_-]+`?\s*$/i.test(trimmed)) {
      continue;
    }

    let line = rawLine;

    // Neutralize v2.1 section headings & field labels while preserving factual content
    if (/^###\s*三席辩论裁决摘要/.test(trimmed)) {
      line = '### 证据复核与适用边界';
    } else if (/^###\s*裁决溯源/.test(trimmed)) {
      line = '### 证据核查说明';
    } else if (/^###\s*待决原因与判别实验/.test(trimmed)) {
      line = '### 判别实验说明';
    } else if (/^-\s*\*\*适用边界\s*\(scope_boundary`?\)\*\*\s*:/.test(trimmed)) {
      line = line.replace(/\*\*适用边界\s*\(scope_boundary`?\)\*\*/, '**适用边界**');
    } else if (/^-\s*\*\*待决原因\*\*\s*:/.test(trimmed)) {
      line = line.replace(
        /^(\s*-\s*)\*\*待决原因\*\*\s*:\s*`?[A-Za-z_-]+`?\s*[—–-]\s*\*\*决定性实验\*\*\s*:/,
        '$1**决定性实验**:'
      );
      if (/^\s*-\s*\*\*待决原因\*\*\s*:\s*`?[A-Za-z_-]+`?\s*$/.test(line)) {
        continue;
      }
    } else if (/^-\s*\*\*裁决理由\*\*\s*:/.test(trimmed)) {
      line = line.replace('**裁决理由**', '**复核说明**');
    }

    line = scrubInlineSchemaTokens(line);
    kept.push(line);
  }

  // Collapse runs of >2 blank lines into 2 newlines
  const joined = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return joined;
}

export function writePureLf(filePath, text) {
  const normalized = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from(normalized, 'utf8'));
}

export function buildTagStrippedProseWiki({ srcWikiDir, outWikiDir }) {
  const subdirs = ['conclusion', 'entity', 'synthesis'];
  let cardCount = 0;

  for (const sub of subdirs) {
    const srcSub = path.join(srcWikiDir, sub);
    if (!fs.existsSync(srcSub)) continue;
    const entries = fs.readdirSync(srcSub, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
      const rawText = fs.readFileSync(path.join(srcSub, ent.name), 'utf8');
      const stripped = stripMarkdownToPlainProse(rawText);
      const outName = neutralizeCardFilename(ent.name);
      const outPath = path.join(outWikiDir, sub, outName);
      writePureLf(outPath, stripped);
      cardCount++;
    }
  }
  return { cardCount };
}

export function verifyTagStrippedProseDir(rootDir) {
  const violations = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        if (['raw', 'debates', 'ontology'].includes(ent.name)) {
          violations.push(`Forbidden directory present in tag-stripped prose sandbox: ${rel}`);
        }
        walk(full);
      } else if (ent.isFile()) {
        if (rel === 'mcq-24q-questions-only.json' || rel === 'mcq-public-12q-questions-only.json') {
          continue;
        }
        if (!rel.endsWith('.md')) {
          violations.push(`Unexpected non-Markdown file in tag-stripped prose sandbox: ${rel}`);
          continue;
        }
        for (const rule of FORBIDDEN_V2_TOKENS_REGEX) {
          if (rule.label === 'filename_status_suffix' && rule.re.test(ent.name)) {
            violations.push(`Filename leaks status suffix (${rule.label}): ${rel}`);
          }
        }
        const buf = fs.readFileSync(full);
        if (buf.includes(0x0d)) violations.push(`CR byte found in ${rel}`);
        const txt = buf.toString('utf8');
        if (!txt.trim()) violations.push(`Empty stripped prose file: ${rel}`);
        for (const rule of FORBIDDEN_V2_TOKENS_REGEX) {
          if (rule.re.test(txt)) {
            violations.push(`Forbidden v2.1 tag (${rule.label}) survived in ${rel}`);
          }
        }
      }
    }
  };
  walk(rootDir);
  return violations;
}

function runSelfTest() {
  const sampleMainCard = `---
type: conclusion
claim: "Sample claim with numbers 87.3% and 10-20x"
status: guard
confidence: high-inference
do_not_assert: false
debate_ref: "debates/sample-card.md"
---

# Sample Engineering Claim

### 核心主张声明 (Claim Statement)
Primary records verify 87.3% accuracy and 10-20x compression in [[raw/doc.md#L10-L20]].

### 三席辩论裁决摘要 (Pro-Forum Tribunal Verdict)
- **裁决状态**: \`guard\` (\`epistemic_zone: truth_core\`, \`confidence: high-inference\`)
- **适用边界 (scope_boundary\`)**: Only holds for offline builds; zero evidence for 1,000m LOD.
- **辩论回执**: [[debates/sample-card.md]]
- **辅助分拆卡片**: [[conclusion/sample-card--refuted]] (\`refuted\`)
- **裁决理由**: Under Law 2, status: guard stays in Truth Core while split_auxiliary (refuted) captures the counterexample.
`;

  const sampleSplitCard = `---
type: conclusion
status: agnostic
do_not_assert: true
lineage_parent: "conclusion/sample-card"
agnostic_reason: insufficient_evidence
debate_ref: "debates/sample-card--agnostic.md"
---

# [AUXILIARY · DO NOT ASSERT AS FACT] Unproven Extrapolation Claim

> **Epistemic Zone**: \`auxiliary\` (\`status: agnostic\`, \`do_not_assert: true\`)
> **Lineage Parent**: [[conclusion/sample-card]]
> **Debate Receipt**: [[debates/sample-card--agnostic.md]]

### 适用边界 (Scope Boundary)
No controlled experiment in raw/ supports 128k-2M cross-architecture entropy decay.

### 待决原因与判别实验 (Agnostic Reason & Decisive Test)
- **Reason**: \`insufficient_evidence\`
- **Decisive Test**: Run single-turn controlled ablation across three architectures.
`;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-v2-prose-test-'));
  try {
    const src = path.join(tmp, 'src');
    const out = path.join(tmp, 'out');
    writePureLf(path.join(src, 'conclusion', 'sample-card.md'), sampleMainCard);
    writePureLf(path.join(src, 'conclusion', 'sample-card--agnostic.md'), sampleSplitCard);
    writePureLf(path.join(src, 'debates', 'sample-card.md'), '# Should not be copied\n');
    writePureLf(path.join(src, 'raw', 'doc.md'), '# Should not be copied\n');
    writePureLf(path.join(src, 'reports', 'derived', 'ontology', 'ontology.json'), '{}\n');

    const res = buildTagStrippedProseWiki({ srcWikiDir: src, outWikiDir: out });
    if (res.cardCount !== 2) {
      throw new Error(`Expected 2 stripped cards, got ${res.cardCount}`);
    }
    const violations = verifyTagStrippedProseDir(out);
    if (violations.length > 0) {
      throw new Error(`Self-test violations:\n${violations.join('\n')}`);
    }
    const strippedMain = fs.readFileSync(path.join(out, 'conclusion', 'sample-card.md'), 'utf8');
    if (!strippedMain.includes('87.3%') || !strippedMain.includes('1,000m LOD')) {
      throw new Error('Factual numbers or scope boundary prose lost during stripping');
    }
    console.log(JSON.stringify({ status: 'PASS', mode: 'self-test', cards_tested: 2, violations: 0 }, null, 2));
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
  let src = null;
  let out = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--src' && args[i + 1]) src = path.resolve(args[++i]);
    else if (args[i] === '--out' && args[i + 1]) out = path.resolve(args[++i]);
  }
  if (!src || !out) {
    throw new Error('Usage: node strip-v2-tags-to-prose.mjs --src <v2WikiDir> --out <plainProseDir> | --self-test');
  }
  const res = buildTagStrippedProseWiki({ srcWikiDir: src, outWikiDir: out });
  const violations = verifyTagStrippedProseDir(out);
  if (violations.length > 0) {
    throw new Error(`Tag-stripper verification failed:\n${violations.join('\n')}`);
  }
  console.log(JSON.stringify({ status: 'PASS', ...res, violations: 0 }, null, 2));
}

if (path.resolve(process.argv[1] || '') === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`[STRIP-V2-PROSE FAIL] ${err.message}`);
    process.exit(1);
  }
}
