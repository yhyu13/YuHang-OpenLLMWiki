#!/usr/bin/env node
/**
 * OpenLLMWiki v2.1 -> Google Cloud Open Knowledge Format (OKF v0.3) Exporter & Validator
 *
 * Pure Node.js v22+ stdlib (zero npm deps).
 * Preserves the Dual-Zone Epistemic invariant strictly:
 *   - Primary Truth Core (`assertable: true`) -> `conclusions/`
 *   - Auxiliary Do-Not-Assert (`refuted` / `agnostic`) -> `aux-do-not-assert/`
 *     with prominent `[!CAUTION] DO NOT ASSERT` warning headers so external OKF
 *     agents never confuse refuted dead-ends or hypotheses with verified facts.
 *
 * Usage:
 *   node bin/export-okf.mjs [--root <dir>] [--out <dir>] [--validate] [--json]
 *   node bin/export-okf.mjs --self-test-fail
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOrBuildOntologyModel } from './query-ontology.mjs';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_ROOT = path.resolve(path.dirname(__filename), '..');

function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: null, validate: false, json: false, selfTestFail: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root' && argv[i + 1]) opts.root = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (a === '--validate') opts.validate = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--self-test-fail') opts.selfTestFail = true;
  }
  if (!opts.out) opts.out = path.join(opts.root, 'reports', 'derived', 'okf');
  return opts;
}

function yamlStr(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
  return JSON.stringify(s);
}

function slugOf(cardId) {
  return String(cardId || '').split('/').pop().replace(/\.md$/i, '');
}

function convertWikilinks(body, idToRelPath, currentFileRel) {
  const curDir = path.posix.dirname(currentFileRel);
  return String(body || '').replace(/\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g, (_m, target, anchor, alias) => {
    const cleanTarget = String(target).trim().replace(/\.md$/i, '');
    const mapped = idToRelPath.get(cleanTarget);
    const label = alias ? String(alias).trim() : cleanTarget;
    if (!mapped) return `\`${label}\``;
    let rel = path.posix.relative(curDir, mapped);
    if (!rel.startsWith('.')) rel = `./${rel}`;
    return anchor ? `[${label}](${rel}#${anchor})` : `[${label}](${rel})`;
  });
}

function stripFrontmatter(mdText) {
  const m = String(mdText || '').match(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/);
  return m ? mdText.slice(m[0].length) : mdText;
}

function readFrontmatterQuick(mdText) {
  const m = String(mdText || '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const out = {};
  for (const ln of m[1].split(/\r?\n/)) {
    const kv = ln.match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/);
    if (!kv) continue;
    out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

function writeUtf8(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content.replace(/\r\n/g, '\n'), 'utf8');
}

function renderConceptDoc({ okfType, title, description, resource, tags, generatedAt, extraYaml, body, banner }) {
  const tagList = (tags || []).map((t) => `  - ${yamlStr(t)}`).join('\n');
  const lines = [
    '---',
    `type: ${yamlStr(okfType)}`,
    `title: ${yamlStr(title)}`,
    `description: ${yamlStr(description)}`,
    `resource: ${yamlStr(resource)}`,
    'tags:',
    tagList || '  - "openllmwiki"',
    'generated:',
    '  by: "yuhang-openllmwiki/export-okf"',
    `  at: ${yamlStr(generatedAt)}`,
    ...extraYaml,
    '---',
    '',
  ];
  if (banner) {
    lines.push(banner, '');
  }
  lines.push(body.trim(), '');
  return lines.join('\n');
}

export function exportOkfBundle(rootDir, outDir) {
  const model = loadOrBuildOntologyModel(rootDir);
  const generatedAt = new Date().toISOString();
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const idToRel = new Map();
  const buckets = {
    concepts: [],
    synthesis: [],
    conclusions: [],
    aux: [],
    debates: [],
  };

  for (const node of model.nodes || []) {
    const slug = slugOf(node.id);
    if (node.type === 'entity') {
      idToRel.set(node.id, `concepts/${slug}.md`);
      buckets.concepts.push(node);
    } else if (node.type === 'synthesis') {
      idToRel.set(node.id, `synthesis/${slug}.md`);
      buckets.synthesis.push(node);
    } else if (node.type === 'conclusion') {
      if (node.epistemic_zone === 'truth_core' && node.assertable === true) {
        idToRel.set(node.id, `conclusions/${slug}.md`);
        buckets.conclusions.push(node);
      } else {
        idToRel.set(node.id, `aux-do-not-assert/${slug}.md`);
        buckets.aux.push(node);
      }
    }
  }

  const debatesDir = path.join(rootDir, 'debates');
  const debateFiles = fs.existsSync(debatesDir)
    ? fs.readdirSync(debatesDir).filter((f) => f.endsWith('.md')).sort()
    : [];
  for (const fn of debateFiles) {
    const id = `debates/${fn.replace(/\.md$/i, '')}`;
    idToRel.set(id, `debates/${fn}`);
    idToRel.set(`debates/${fn}`, `debates/${fn}`);
    buckets.debates.push({ id, file: `debates/${fn}`, slug: fn.replace(/\.md$/i, '') });
  }

  const writeBucket = (items, folder, okfType, extraFn, bannerFn) => {
    const indexItems = [];
    for (const item of items) {
      const srcPath = path.join(rootDir, item.file);
      if (!fs.existsSync(srcPath)) continue;
      const raw = fs.readFileSync(srcPath, 'utf8');
      const slug = item.slug || slugOf(item.id);
      const rel = `${folder}/${slug}.md`;
      const title = item.label || slug;
      const desc = item.scope_boundary || `${okfType} exported from ${item.file}`;
      const body = convertWikilinks(stripFrontmatter(raw), idToRel, rel);
      const content = renderConceptDoc({
        okfType,
        title,
        description: desc.slice(0, 240),
        resource: `openllmwiki://${item.file}`,
        tags: ['openllmwiki-v2.1', okfType.toLowerCase().replace(/\s+/g, '-'), item.status || 'record'],
        generatedAt,
        extraYaml: extraFn(item),
        body,
        banner: bannerFn ? bannerFn(item) : '',
      });
      writeUtf8(path.join(outDir, rel), content);
      indexItems.push({ rel: `${slug}.md`, title, status: item.status || '' });
    }
    const subIdx = [
      '---',
      'okf_version: "0.3"',
      `title: ${yamlStr(folder)}`,
      `description: ${yamlStr(`Index for ${folder} (${indexItems.length} files)`)}`,
      '---',
      '',
      `# ${folder}`,
      '',
      ...indexItems.map((it) => `- [${it.title}](./${it.rel})${it.status ? ` (\`${it.status}\`)` : ''}`),
      '',
    ].join('\n');
    writeUtf8(path.join(outDir, folder, 'index.md'), subIdx);
    return indexItems.length;
  };

  const cConcepts = writeBucket(
    buckets.concepts,
    'concepts',
    'Concept',
    (n) => [`status: ${yamlStr(n.status || 'solid')}`],
    null,
  );
  const cSynth = writeBucket(
    buckets.synthesis,
    'synthesis',
    'Synthesis',
    (n) => [`status: ${yamlStr(n.status || 'solid')}`],
    null,
  );
  const cConc = writeBucket(
    buckets.conclusions,
    'conclusions',
    'Conclusion',
    (n) => [
      `status: ${yamlStr(n.status)}`,
      'epistemic_zone: "truth_core"',
      'assertable: true',
      'do_not_assert: false',
    ],
    () => '> [!NOTE] Primary Truth Core (`assertable: true`) — obey `scope_boundary` and `falsification_condition` before asserting.',
  );
  const cAux = writeBucket(
    buckets.aux,
    'aux-do-not-assert',
    'HypothesisOrRefuted',
    (n) => [
      `status: ${yamlStr(n.status)}`,
      'epistemic_zone: "auxiliary"',
      'assertable: false',
      'do_not_assert: true',
    ],
    (n) => `> [!CAUTION] DO NOT ASSERT (\`status: ${n.status}\`, \`epistemic_zone: auxiliary\`). This card is quarantined outside the Primary Truth Core.`,
  );
  const cDeb = writeBucket(
    buckets.debates,
    'debates',
    'DebateReceipt',
    () => ['epistemic_zone: "audit"'],
    null,
  );

  const rootTitle = path.basename(rootDir);
  const rootIndex = [
    '---',
    'okf_version: "0.3"',
    `title: ${yamlStr(`${rootTitle} (OKF v0.3 Bundle)`)}`,
    'description: "Dual-Zone Epistemic OpenLLMWiki v2.1 exported to Google Cloud Open Knowledge Format (OKF v0.3)."',
    `source_hash: ${yamlStr(model.source_hash || '')}`,
    '---',
    '',
    `# ${rootTitle} — Open Knowledge Format (OKF v0.3)`,
    '',
    'Exported deterministically (0 LLM) from OpenLLMWiki v2.1 with Dual-Zone epistemic isolation intact:',
    '',
    `- [concepts/](./concepts/index.md) — Entity concepts (${cConcepts})`,
    `- [synthesis/](./synthesis/index.md) — Synthesis MOCs (${cSynth})`,
    `- [conclusions/](./conclusions/index.md) — **Primary Truth Core** (\`assertable: true\`, ${cConc})`,
    `- [aux-do-not-assert/](./aux-do-not-assert/index.md) — **Quarantined Do-Not-Assert Ledger** (\`refuted\` / \`agnostic\`, ${cAux})`,
    `- [debates/](./debates/index.md) — 3-Seat tribunal receipts (${cDeb})`,
    '',
  ].join('\n');
  writeUtf8(path.join(outDir, 'index.md'), rootIndex);

  return {
    okf_version: '0.3',
    out_dir: outDir,
    source_hash: model.source_hash || '',
    counts: { concepts: cConcepts, synthesis: cSynth, conclusions: cConc, aux_do_not_assert: cAux, debates: cDeb },
  };
}

export function validateOkfBundle(outDir) {
  const errors = [];
  const rootIdx = path.join(outDir, 'index.md');
  if (!fs.existsSync(rootIdx)) {
    errors.push('missing root index.md');
    return errors;
  }
  const rootFm = readFrontmatterQuick(fs.readFileSync(rootIdx, 'utf8'));
  if (!rootFm.okf_version) errors.push('root index.md missing okf_version');

  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.md') && ent.name !== 'index.md') {
        const rel = path.relative(outDir, full).replace(/\\/g, '/');
        const fm = readFrontmatterQuick(fs.readFileSync(full, 'utf8'));
        if (!fm.type) errors.push(`${rel}: missing required YAML frontmatter 'type'`);
        if (rel.startsWith('conclusions/')) {
          if (fm.do_not_assert === 'true' || fm.epistemic_zone === 'auxiliary' || fm.status === 'refuted' || fm.status === 'agnostic') {
            errors.push(`${rel}: DUAL-ZONE BLEED detected inside conclusions/`);
          }
        }
        if (rel.startsWith('aux-do-not-assert/')) {
          if (fm.assertable === 'true' || fm.do_not_assert !== 'true') {
            errors.push(`${rel}: auxiliary card missing do_not_assert: true`);
          }
        }
      }
    }
  };
  walk(outDir);
  return errors;
}

function runSelfTestFail() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okf-selftest-'));
  try {
    writeUtf8(path.join(tmp, 'index.md'), '---\nokf_version: "0.3"\n---\n# Test\n');
    writeUtf8(path.join(tmp, 'concepts', 'bad-no-type.md'), '---\ntitle: "Missing type"\n---\nBody\n');
    writeUtf8(path.join(tmp, 'conclusions', 'bleed.md'), '---\ntype: "Conclusion"\nstatus: "refuted"\ndo_not_assert: true\n---\nLeak\n');
    const errs = validateOkfBundle(tmp);
    const caughtType = errs.some((e) => e.includes('missing required YAML frontmatter'));
    const caughtBleed = errs.some((e) => e.includes('DUAL-ZONE BLEED'));
    if (caughtType && caughtBleed) {
      console.error(JSON.stringify({ self_test_fail: 'PASS_CAUGHT_FAULTS', errors: errs }));
      return 1;
    }
    console.error('ERROR: OKF validator missed injected faults:', errs);
    return 0;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const isCli = path.resolve(process.argv[1] || '') === __filename;
if (isCli) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.selfTestFail) {
    process.exit(runSelfTestFail());
  }
  const summary = exportOkfBundle(opts.root, opts.out);
  const errors = opts.validate ? validateOkfBundle(opts.out) : [];
  const out = { ...summary, validation_errors: errors };
  if (opts.json) console.log(JSON.stringify(out, null, 2));
  else console.log(`OKF_EXPORT: v${out.okf_version} -> ${out.out_dir} | ${JSON.stringify(out.counts)} | errors=${errors.length}`);
  if (errors.length > 0) {
    for (const e of errors) console.error('ERROR:', e);
    process.exit(1);
  }
}
