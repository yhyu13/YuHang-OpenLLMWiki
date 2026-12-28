#!/usr/bin/env node
/**
 * OpenLLM-Wiki Lint CLI (with Lightweight Operational Ontology Graph Gate)
 * 严格执行 Frontmatter、可证伪性、铁人辩护、证据链闭环及 ONTO-01..ONTO-05 图不变量检查。
 *
 * Usage:
 *   node bin/wiki-lint.mjs [--root <dir>] [--json] [--impact <card-id>]
 *   node bin/wiki-lint.mjs --self-test
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APPLIES_TO_RE = /^(repo:[a-z0-9._-]+|host:[a-z0-9._-]+|skill:[a-z0-9._-]+|project:[a-z0-9._-]+)$/i;
const ENFORCED_BY_RE = /^(repo:[a-z0-9._-]+\/.+|scripts\/.+|bin\/.+|manual:[a-z0-9._-]+)$/i;

export function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const yamlBlock = match[1];
  const data = {};
  let currentKey = null;

  for (const line of yamlBlock.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (trimmed.startsWith('-') && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      const val = trimmed.replace(/^-\s*/, '').replace(/^["'](.*)["']$/, '$1').trim();
      if (val) data[currentKey].push(val);
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx !== -1) {
      const key = line.slice(0, colonIdx).trim();
      const val = line.slice(colonIdx + 1).trim();
      currentKey = key;

      if (val === '') {
        data[key] = [];
      } else if (val.startsWith('[') && val.endsWith(']')) {
        data[key] = val
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["'](.*)["']$/, '$1'))
          .filter(Boolean);
      } else {
        data[key] = val.replace(/^["'](.*)["']$/, '$1');
      }
    }
  }
  return { frontmatter: data, body: content.slice(match[0].length) };
}

export function normalizeCardId(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^\[\[/, '').replace(/\]\]$/, '');
  s = s.split('|')[0].split('#')[0].trim();
  s = s.replace(/\\/g, '/').replace(/^\.\//, '');
  s = s.replace(/\.md$/i, '');
  return s;
}

function asArray(val) {
  if (Array.isArray(val)) return val.filter(Boolean);
  if (typeof val === 'string' && val.trim()) return [val.trim()];
  return [];
}

function detectDirectedCycle(adjMap) {
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const stack = [];
  function dfs(u) {
    state.set(u, 1);
    stack.push(u);
    for (const v of adjMap.get(u) || []) {
      const st = state.get(v) || 0;
      if (st === 1) {
        const idx = stack.indexOf(v);
        return [...stack.slice(idx), v];
      }
      if (st === 0) {
        const cyc = dfs(v);
        if (cyc) return cyc;
      }
    }
    stack.pop();
    state.set(u, 2);
    return null;
  }
  for (const node of adjMap.keys()) {
    if ((state.get(node) || 0) === 0) {
      const cyc = dfs(node);
      if (cyc) return cyc;
    }
  }
  return null;
}

export function computeBlastRadius(cards, edges, startId) {
  const normStart = normalizeCardId(startId);
  const reverseAdj = new Map();
  const outgoingExternal = new Map();

  for (const e of edges) {
    if (e.external) {
      if (!outgoingExternal.has(e.from)) outgoingExternal.set(e.from, []);
      outgoingExternal.get(e.from).push(e);
      continue;
    }
    // If A depends_on / related_entities / includes / supersedes / contradicts B, changing B impacts A
    if (!reverseAdj.has(e.to)) reverseAdj.set(e.to, []);
    reverseAdj.get(e.to).push({ node: e.from, type: e.type });
  }

  const visited = new Set([normStart]);
  const queue = [{ id: normStart, depth: 0, via: 'origin' }];
  const impactedCards = [];
  const impactedExternal = [];

  while (queue.length > 0) {
    const cur = queue.shift();
    for (const ext of outgoingExternal.get(cur.id) || []) {
      impactedExternal.push({ from: cur.id, type: ext.type, target: ext.to, depth: cur.depth + 1 });
    }
    for (const nxt of reverseAdj.get(cur.id) || []) {
      if (!visited.has(nxt.node)) {
        visited.add(nxt.node);
        impactedCards.push({
          id: nxt.node,
          type: cards.get(nxt.node)?.type || 'unknown',
          status: cards.get(nxt.node)?.status || 'unknown',
          depth: cur.depth + 1,
          via: nxt.type,
        });
        queue.push({ id: nxt.node, depth: cur.depth + 1, via: nxt.type });
      }
    }
  }

  return { origin: normStart, exists: cards.has(normStart), impactedCards, impactedExternal };
}

export function runWikiLint(rootDir, { checkGitRaw = true } = {}) {
  const errors = [];
  const warnings = [];
  const cards = new Map();
  const edges = [];

  const addError = (file, code, msg) => errors.push({ file, code, msg });
  const addWarning = (file, code, msg) => warnings.push({ file, code, msg });

  // 1. raw/ immutability check (git repo only)
  if (checkGitRaw && fs.existsSync(path.join(rootDir, '.git'))) {
    try {
      const diff = execSync('git diff --name-only HEAD', {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const staged = execSync('git diff --cached --name-only', {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const rawChanges = (diff + '\n' + staged)
        .split(/\r?\n/)
        .filter((f) => f && f.startsWith('raw/'));
      if (rawChanges.length > 0 && !process.env.ALLOW_RAW_REORGANIZE) {
        for (const f of rawChanges) {
          addError(f, 'RAW-01', 'raw/ 目录为人类只读领地，未经授权禁止篡改！(ALLOW_RAW_REORGANIZE=1 可豁免)');
        }
      }
    } catch {
      // ignore empty/unborn repo
    }
  }

  const validCategories = ['concept', 'architecture', 'pattern', 'tool', 'problem'];
  const validStatus = ['provisional', 'solid', 'contested', 'archived'];
  const validConfidence = ['fact', 'high-inference', 'hypothesis'];

  // 2. entity/*.md
  const entityDir = path.join(rootDir, 'entity');
  if (fs.existsSync(entityDir)) {
    for (const f of fs.readdirSync(entityDir).filter((x) => x.endsWith('.md')).sort()) {
      const rel = `entity/${f}`;
      const id = normalizeCardId(rel);
      const parsed = parseFrontmatter(fs.readFileSync(path.join(entityDir, f), 'utf8'));
      if (!parsed) {
        addError(rel, 'FM-01', '缺少 YAML Frontmatter');
        continue;
      }
      const { frontmatter: fm, body } = parsed;
      cards.set(id, { id, file: rel, type: 'entity', status: fm.status || 'provisional', fm });

      if (fm.type !== 'entity') addError(rel, 'ENT-01', `type 字段必须为 "entity", 当前为: "${fm.type}"`);
      if (!validCategories.includes(fm.category)) {
        addError(rel, 'ENT-02', `category 无效, 允许值: ${validCategories.join(', ')}`);
      }
      if (!validStatus.includes(fm.status)) {
        addError(rel, 'ENT-03', `status 无效, 允许值: ${validStatus.join(', ')}`);
      }
      if (!fm.created || !fm.updated) addError(rel, 'ENT-04', '缺少 created 或 updated 日期字段');
      if (!body.includes('### 定义') && !body.includes('### Definition')) {
        addWarning(rel, 'ENT-W1', '正文建议包含明确的 "### 定义" 章节');
      }

      for (const t of asArray(fm.depends_on)) edges.push({ from: id, to: normalizeCardId(t), type: 'depends_on', file: rel });
      for (const t of asArray(fm.contrasts_with)) edges.push({ from: id, to: normalizeCardId(t), type: 'contrasts_with', file: rel });
      for (const t of asArray(fm.split_into)) edges.push({ from: id, to: normalizeCardId(t), type: 'split_into', file: rel });
    }
  }

  // 3. synthesis/*.md
  const synthDir = path.join(rootDir, 'synthesis');
  if (fs.existsSync(synthDir)) {
    for (const f of fs.readdirSync(synthDir).filter((x) => x.endsWith('.md')).sort()) {
      const rel = `synthesis/${f}`;
      const id = normalizeCardId(rel);
      const parsed = parseFrontmatter(fs.readFileSync(path.join(synthDir, f), 'utf8'));
      if (!parsed) {
        addError(rel, 'FM-01', '缺少 YAML Frontmatter');
        continue;
      }
      const { frontmatter: fm } = parsed;
      cards.set(id, { id, file: rel, type: 'synthesis', status: fm.status || 'provisional', fm });

      if (fm.type !== 'synthesis') addError(rel, 'SYN-01', 'type 字段必须为 "synthesis"');
      if (!fm.topic) addError(rel, 'SYN-02', '缺少 topic 论题字段');
      if (!Array.isArray(fm.entities)) {
        addError(rel, 'SYN-03', 'entities 必须为数组');
      } else {
        if (fm.entities.length < 3) {
          addWarning(rel, 'SYN-W1', `关联实体过少 (${fm.entities.length} 个)，推荐 3~7 个`);
        } else if (fm.entities.length > 7) {
          addError(rel, 'SYN-04', `违反 Miller's Law：关联实体过多 (${fm.entities.length} 个 > 7)`);
        }
        for (const ent of fm.entities) {
          edges.push({ from: id, to: normalizeCardId(ent), type: 'includes_entity', file: rel });
        }
      }
    }
  }

  // 4. conclusion/*.md
  const conclDir = path.join(rootDir, 'conclusion');
  let solidCount = 0;
  let enforcedSolidCount = 0;

  if (fs.existsSync(conclDir)) {
    for (const f of fs.readdirSync(conclDir).filter((x) => x.endsWith('.md')).sort()) {
      const rel = `conclusion/${f}`;
      const id = normalizeCardId(rel);
      const parsed = parseFrontmatter(fs.readFileSync(path.join(conclDir, f), 'utf8'));
      if (!parsed) {
        addError(rel, 'FM-01', '缺少 YAML Frontmatter');
        continue;
      }
      const { frontmatter: fm } = parsed;
      cards.set(id, { id, file: rel, type: 'conclusion', status: fm.status || 'provisional', fm });

      if (fm.type !== 'conclusion') addError(rel, 'CON-01', 'type 字段必须为 "conclusion"');
      if (!fm.claim || fm.claim.length < 5) {
        addError(rel, 'CON-02', '缺少有效 claim 单一主张声明 (至少 5 字符)');
      } else if (fm.claim.length > 60) {
        addWarning(rel, 'CON-W1', 'claim 长度超过 60 字符，可能违反单一原子主张原则');
      }
      if (!validStatus.includes(fm.status)) {
        addError(rel, 'CON-03', `status 无效, 允许值: ${validStatus.join(', ')}`);
      }
      if (!fm.falsification_condition || fm.falsification_condition.length < 10) {
        addError(rel, 'CON-04', '缺少有效的 falsification_condition（可证伪失效条件缺失）');
      }
      if (!fm.strongest_dissent || fm.strongest_dissent.length < 10) {
        addError(rel, 'CON-05', '缺少有效的 strongest_dissent（必须记录反方最强论据 Steel-man）');
      }
      if (!validConfidence.includes(fm.confidence)) {
        addError(rel, 'CON-06', `confidence 无效, 允许值: ${validConfidence.join(', ')}`);
      }

      const evidence = fm.evidence_sources;
      if (!Array.isArray(evidence) || evidence.length === 0) {
        addError(rel, 'CON-07', 'evidence_sources 必须包含至少一个指向 raw/ 的证据溯源链');
      } else {
        for (const ev of evidence) {
          const clean = ev.replace(/[\[\]"']/g, '').split('#')[0].trim();
          const targetFile = path.join(rootDir, clean);
          if (!fs.existsSync(targetFile)) {
            addError(rel, 'CON-08', `证据链断裂：引用的原始证据文件不存在 -> ${clean}`);
          }
        }
      }

      for (const r of asArray(fm.related_entities)) edges.push({ from: id, to: normalizeCardId(r), type: 'related_entities', file: rel });
      for (const d of asArray(fm.depends_on)) edges.push({ from: id, to: normalizeCardId(d), type: 'depends_on', file: rel });
      for (const c of asArray(fm.contradicts)) edges.push({ from: id, to: normalizeCardId(c), type: 'contradicts', file: rel });
      for (const s of asArray(fm.supersedes)) edges.push({ from: id, to: normalizeCardId(s), type: 'supersedes', file: rel });
      for (const sb of asArray(fm.superseded_by)) edges.push({ from: id, to: normalizeCardId(sb), type: 'superseded_by', file: rel });

      const applies = asArray(fm.applies_to);
      const enforced = asArray(fm.enforced_by);
      if (fm.status === 'solid') {
        solidCount += 1;
        if (enforced.length > 0) enforcedSolidCount += 1;
      }

      for (const a of applies) {
        edges.push({ from: id, to: a, type: 'applies_to', file: rel, external: true });
        if (!APPLIES_TO_RE.test(a)) {
          addError(rel, 'ONTO-05', `applies_to 格式非法 ("${a}")，须为 repo:<slug> | host:<id> | skill:<slug> | project:<slug>`);
        }
      }
      for (const hook of enforced) {
        edges.push({ from: id, to: hook, type: 'enforced_by', file: rel, external: true });
        if (!ENFORCED_BY_RE.test(hook)) {
          addError(rel, 'ONTO-05', `enforced_by 格式非法 ("${hook}")，须为 repo:<slug>/<path> | scripts/<path> | bin/<path> | manual:<id>`);
        } else if (hook.startsWith('scripts/') || hook.startsWith('bin/')) {
          const hookFile = path.join(rootDir, hook);
          if (!fs.existsSync(hookFile)) {
            addError(rel, 'ONTO-05', `enforced_by 本地门禁脚本不存在 -> ${hook}`);
          }
        }
      }
    }
  }

  // 5. Lightweight Operational Ontology Graph Invariants (ONTO-01 .. ONTO-04)
  const depAdj = new Map();
  const supAdj = new Map();

  for (const e of edges) {
    if (e.external) continue;
    const src = cards.get(e.from);
    const dst = cards.get(e.to);

    // ONTO-01: Typed edge target must resolve to an existing canonical card
    if (!dst) {
      addError(e.file, 'ONTO-01', `强类型边 ${e.type} 指向不存在的卡片 -> ${e.to}`);
      continue;
    }

    // ONTO-02: Two solid conclusions cannot contradict each other
    if (e.type === 'contradicts' && src?.status === 'solid' && dst.status === 'solid') {
      addError(
        e.file,
        'ONTO-02',
        `未解决的逻辑矛盾：两条 status=solid 结论存在 contradicts 边 (${e.from} <-> ${e.to})，必须将旧结论降级为 archived 或 contested`,
      );
    }

    // ONTO-03: Solid conclusion cannot depend on or rely on an archived card
    if ((e.type === 'depends_on' || e.type === 'related_entities') && src?.type === 'conclusion' && src.status === 'solid' && dst.status === 'archived') {
      addError(
        e.file,
        'ONTO-03',
        `悬空前提：status=solid 结论 ${e.from} 通过 ${e.type} 依赖已归档卡片 ${e.to}`,
      );
    }

    // ONTO-04: supersedes / superseded_by consistency + acyclicity
    if (e.type === 'supersedes') {
      if (!supAdj.has(e.from)) supAdj.set(e.from, []);
      supAdj.get(e.from).push(e.to);

      if (dst.status === 'solid') {
        addError(
          e.file,
          'ONTO-04',
          `认知演化未收口：${e.from} 声明 supersedes ${e.to}，但旧结论 ${e.to} 仍为 status=solid（应改为 archived 或 contested）`,
        );
      }
      const dstSupBy = asArray(dst.fm.superseded_by).map(normalizeCardId);
      if (dstSupBy.length > 0 && !dstSupBy.includes(e.from)) {
        addError(
          e.file,
          'ONTO-04',
          `演化边不对称：${e.from} supersedes ${e.to}，但 ${e.to}.superseded_by 指向 ${dstSupBy.join(', ')}`,
        );
      }
    }

    if (e.type === 'superseded_by') {
      if (src?.status === 'solid') {
        addError(
          e.file,
          'ONTO-04',
          `状态冲突：${e.from} 已声明 superseded_by ${e.to}，但自身仍为 status=solid`,
        );
      }
      const dstSupersedes = asArray(dst.fm.supersedes).map(normalizeCardId);
      if (dstSupersedes.length > 0 && !dstSupersedes.includes(e.from)) {
        addError(
          e.file,
          'ONTO-04',
          `演化边不对称：${e.from} superseded_by ${e.to}，但 ${e.to}.supersedes 未包含 ${e.from}`,
        );
      }
    }

    if (e.type === 'depends_on') {
      if (!depAdj.has(e.from)) depAdj.set(e.from, []);
      depAdj.get(e.from).push(e.to);
    }
  }

  const depCycle = detectDirectedCycle(depAdj);
  if (depCycle) {
    addError('ontology-graph', 'ONTO-04', `depends_on 存在循环依赖: ${depCycle.join(' -> ')}`);
  }
  const supCycle = detectDirectedCycle(supAdj);
  if (supCycle) {
    addError('ontology-graph', 'ONTO-04', `supersedes 存在演化闭环: ${supCycle.join(' -> ')}`);
  }

  return {
    ok: errors.length === 0,
    root: rootDir,
    counts: {
      cards: cards.size,
      edges: edges.length,
      solidConclusions: solidCount,
      enforcedSolidConclusions: enforcedSolidCount,
      errors: errors.length,
      warnings: warnings.length,
    },
    errors,
    warnings,
    cards,
    edges,
  };
}

function writeFixture(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
}

function baseHealthyFixture() {
  return {
    'raw/evidence.md': '# Raw Evidence\nLine 1\n',
    'bin/mock-gate.mjs': '// mock gate\n',
    'entity/e-a.md': `---
type: entity
category: concept
status: solid
created: 2026-12-28
updated: 2026-12-28
---
# Concept A
### 定义
Definition A.
`,
    'entity/e-b.md': `---
type: entity
category: concept
status: solid
created: 2026-12-28
updated: 2026-12-28
depends_on:
  - "[[entity/e-a]]"
---
# Concept B
### 定义
Definition B.
`,
    'entity/e-c.md': `---
type: entity
category: pattern
status: solid
created: 2026-12-28
updated: 2026-12-28
---
# Concept C
### 定义
Definition C.
`,
    'synthesis/s-1.md': `---
type: synthesis
topic: "Topic 1"
entities:
  - "[[entity/e-a]]"
  - "[[entity/e-b]]"
  - "[[entity/e-c]]"
status: solid
updated: 2026-12-28
---
# Topic 1
`,
    'conclusion/c-old.md': `---
type: conclusion
claim: "旧结论示例：测试通过即交付成功"
status: archived
confidence: hypothesis
evidence_sources:
  - "[[raw/evidence.md#L1-L2]]"
related_entities:
  - "[[entity/e-a]]"
falsification_condition: "当自编考卷全绿但体验失败时失效"
strongest_dissent: "自动化测试依然能拦截低级回归错误"
superseded_by: "[[conclusion/c-new]]"
updated: 2026-12-28
---
# Old Claim
`,
    'conclusion/c-new.md': `---
type: conclusion
claim: "新结论示例：必须实现执行者与验收者物理分离"
status: solid
confidence: fact
evidence_sources:
  - "[[raw/evidence.md#L1-L2]]"
related_entities:
  - "[[entity/e-b]]"
supersedes:
  - "[[conclusion/c-old]]"
applies_to:
  - "repo:pbl-adventure"
enforced_by:
  - "bin/mock-gate.mjs"
falsification_condition: "若执行者永不弱化考卷则此分离成为纯开销"
strongest_dissent: "隔离验收者会增加短期沟通与脚本维护成本"
updated: 2026-12-28
---
# New Claim
`,
  };
}

function runSelfTest() {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-onto-selftest-'));
  const results = [];
  try {
    // ST-00: Healthy ontology graph with supersedes + applies_to + enforced_by passes
    const d0 = path.join(tmpBase, 'healthy');
    writeFixture(d0, baseHealthyFixture());
    const r0 = runWikiLint(d0, { checkGitRaw: false });
    results.push({
      id: 'ST-00-HEALTHY-ONTOLOGY-PASS',
      expected: 'pass',
      actual: r0.ok ? 'pass' : `fail(${r0.errors.map((e) => e.code).join(',')})`,
      ok: r0.ok && r0.counts.enforcedSolidConclusions === 1,
    });

    // ST-01: Dangling typed edge target -> ONTO-01 FAIL
    const d1 = path.join(tmpBase, 'fault-dangling');
    const f1 = baseHealthyFixture();
    f1['entity/e-b.md'] = f1['entity/e-b.md'].replace('entity/e-a', 'entity/does-not-exist');
    writeFixture(d1, f1);
    const r1 = runWikiLint(d1, { checkGitRaw: false });
    results.push({
      id: 'ST-01-FAULT-DANGLING-EDGE',
      expected: 'fail(ONTO-01)',
      actual: r1.errors.map((e) => e.code).join(',') || 'pass',
      ok: !r1.ok && r1.errors.some((e) => e.code === 'ONTO-01'),
    });

    // ST-02: Two solid conclusions linked by contradicts -> ONTO-02 FAIL
    const d2 = path.join(tmpBase, 'fault-contradict-solid');
    const f2 = baseHealthyFixture();
    f2['conclusion/c-old.md'] = f2['conclusion/c-old.md']
      .replace('status: archived', 'status: solid')
      .replace('superseded_by: "[[conclusion/c-new]]"\n', '');
    f2['conclusion/c-new.md'] = f2['conclusion/c-new.md']
      .replace('supersedes:\n  - "[[conclusion/c-old]]"', 'contradicts:\n  - "[[conclusion/c-old]]"');
    writeFixture(d2, f2);
    const r2 = runWikiLint(d2, { checkGitRaw: false });
    results.push({
      id: 'ST-02-FAULT-SOLID-CONTRADICTION',
      expected: 'fail(ONTO-02)',
      actual: r2.errors.map((e) => e.code).join(',') || 'pass',
      ok: !r2.ok && r2.errors.some((e) => e.code === 'ONTO-02'),
    });

    // ST-03: Solid conclusion depending on archived entity -> ONTO-03 FAIL
    const d3 = path.join(tmpBase, 'fault-archived-dep');
    const f3 = baseHealthyFixture();
    f3['entity/e-b.md'] = f3['entity/e-b.md'].replace('status: solid', 'status: archived');
    writeFixture(d3, f3);
    const r3 = runWikiLint(d3, { checkGitRaw: false });
    results.push({
      id: 'ST-03-FAULT-SOLID-DEPENDS-ARCHIVED',
      expected: 'fail(ONTO-03)',
      actual: r3.errors.map((e) => e.code).join(',') || 'pass',
      ok: !r3.ok && r3.errors.some((e) => e.code === 'ONTO-03'),
    });

    // ST-04: supersedes leaving prior conclusion solid -> ONTO-04 FAIL
    const d4 = path.join(tmpBase, 'fault-supersedes-still-solid');
    const f4 = baseHealthyFixture();
    f4['conclusion/c-old.md'] = f4['conclusion/c-old.md'].replace('status: archived', 'status: solid');
    writeFixture(d4, f4);
    const r4 = runWikiLint(d4, { checkGitRaw: false });
    results.push({
      id: 'ST-04-FAULT-SUPERSEDES-PRIOR-SOLID',
      expected: 'fail(ONTO-04)',
      actual: r4.errors.map((e) => e.code).join(',') || 'pass',
      ok: !r4.ok && r4.errors.some((e) => e.code === 'ONTO-04'),
    });

    // ST-05: Missing local enforced_by script -> ONTO-05 FAIL
    const d5 = path.join(tmpBase, 'fault-missing-hook');
    const f5 = baseHealthyFixture();
    f5['conclusion/c-new.md'] = f5['conclusion/c-new.md'].replace('bin/mock-gate.mjs', 'bin/nonexistent-gate.mjs');
    writeFixture(d5, f5);
    const r5 = runWikiLint(d5, { checkGitRaw: false });
    results.push({
      id: 'ST-05-FAULT-MISSING-ENFORCED-BY',
      expected: 'fail(ONTO-05)',
      actual: r5.errors.map((e) => e.code).join(',') || 'pass',
      ok: !r5.ok && r5.errors.some((e) => e.code === 'ONTO-05'),
    });

    // ST-06: BFS blast radius from entity/e-a discovers e-b, s-1, c-old, c-new & repo:pbl-adventure
    const blast = computeBlastRadius(r0.cards, r0.edges, 'entity/e-a');
    const ids = new Set(blast.impactedCards.map((x) => x.id));
    const extTargets = new Set(blast.impactedExternal.map((x) => x.target));
    const blastOk = ids.has('entity/e-b') && ids.has('synthesis/s-1') && ids.has('conclusion/c-new') && extTargets.has('repo:pbl-adventure');
    results.push({
      id: 'ST-06-BFS-BLAST-RADIUS-ACCURATE',
      expected: 'e-b,s-1,c-new,repo:pbl-adventure',
      actual: `${[...ids].join(',')}|${[...extTargets].join(',')}`,
      ok: blastOk,
    });
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }

  for (const r of results) {
    console.log(`[SELF-TEST] ${r.ok ? 'PASS' : 'FAIL'} ${r.id} (expected=${r.expected}, actual=${r.actual})`);
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`WIKI_ONTOLOGY_SELF_TEST: ${passed}/${results.length} ${passed === results.length ? 'PASS' : 'FAIL'}`);
  return passed === results.length;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    process.exit(runSelfTest() ? 0 : 1);
  }
  const rootIdx = argv.indexOf('--root');
  const rootDir = rootIdx >= 0 && argv[rootIdx + 1] ? path.resolve(argv[rootIdx + 1]) : path.resolve(process.cwd());
  const impactIdx = argv.indexOf('--impact');
  const impactTarget = impactIdx >= 0 ? argv[impactIdx + 1] : null;
  const asJson = argv.includes('--json');

  const res = runWikiLint(rootDir);

  if (impactTarget) {
    const blast = computeBlastRadius(res.cards, res.edges, impactTarget);
    if (asJson) {
      console.log(JSON.stringify(blast, null, 2));
    } else {
      console.log(`=== Blast Radius for ${blast.origin} (exists=${blast.exists}) ===`);
      console.log(`Impacted Cards (${blast.impactedCards.length}):`);
      for (const c of blast.impactedCards) console.log(`  [depth=${c.depth}] ${c.id} (${c.status}) via ${c.via}`);
      console.log(`Impacted External Targets (${blast.impactedExternal.length}):`);
      for (const e of blast.impactedExternal) console.log(`  [depth=${e.depth}] ${e.from} --[${e.type}]--> ${e.target}`);
    }
    process.exit(blast.exists ? 0 : 1);
  }

  if (asJson) {
    console.log(JSON.stringify({ ok: res.ok, counts: res.counts, errors: res.errors, warnings: res.warnings }, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  console.log('\x1b[36m=== OpenLLM-Wiki 契约与轻量本体论校验开始 ===\x1b[0m');
  for (const w of res.warnings) console.warn(`\x1b[33m[WARN][${w.code}]\x1b[0m ${w.file}: ${w.msg}`);
  for (const e of res.errors) console.error(`\x1b[31m[ERROR][${e.code}]\x1b[0m ${e.file}: ${e.msg}`);
  console.log('-----------------------------------------');
  if (res.ok) {
    console.log(
      `\x1b[32m[PASS]\x1b[0m 校验 100% 通过！(卡片: ${res.counts.cards}, 边: ${res.counts.edges}, 已绑定门禁 solid 结论: ${res.counts.enforcedSolidConclusions}/${res.counts.solidConclusions}, 错误: 0, 警告: ${res.counts.warnings})`,
    );
    process.exit(0);
  } else {
    console.error(`\x1b[31m[FAILED] 校验未通过，发现 ${res.counts.errors} 处阻断性违规！\x1b[0m`);
    process.exit(1);
  }
}
