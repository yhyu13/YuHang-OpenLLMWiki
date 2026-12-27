#!/usr/bin/env node
/**
 * Derived Lightweight Operational Ontology Generator (100% Deterministic, Zero LLM, Zero Hardcoding)
 * Compiles canonical entity/synthesis/conclusion cards + ontology-schema.json into:
 *   - reports/derived/ontology/ontology.json (derived: true, do_not_edit: true, source_hash)
 *   - reports/derived/ontology/index.html    (self-contained offline visual explorer)
 *
 * Usage:
 *   node skills/wiki-visualize/scripts/generate-ontology.mjs [--root <dir>] [--out <dir>] [--check]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeBlastRadius, runWikiLint } from '../../../bin/wiki-lint.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '../../..');
const GENERATOR_VERSION = '1.0.0';

const argv = process.argv.slice(2);
let root = DEFAULT_ROOT;
let outDirArg = null;
let checkOnly = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--root') root = path.resolve(argv[++i]);
  else if (argv[i] === '--out') outDirArg = path.resolve(argv[++i]);
  else if (argv[i] === '--check') checkOnly = true;
}

const OUT_DIR = outDirArg || path.join(root, 'reports', 'derived', 'ontology');
const OUT_JSON = path.join(OUT_DIR, 'ontology.json');
const OUT_HTML = path.join(OUT_DIR, 'index.html');

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function listFiles(dir, pred) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.worktrees') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, pred));
    else if (!pred || pred(full)) out.push(full);
  }
  return out.sort();
}

function computeSourceHash(rootDir) {
  const hash = crypto.createHash('sha256');
  const files = [];
  for (const f of ['ontology-schema.json', 'schema.json', 'schema.md', 'design.md']) {
    if (fs.existsSync(path.join(rootDir, f))) files.push(f);
  }
  for (const dir of ['entity', 'synthesis', 'conclusion']) {
    for (const full of listFiles(path.join(rootDir, dir), (p) => p.endsWith('.md'))) {
      files.push(path.relative(rootDir, full).replace(/\\/g, '/'));
    }
  }
  for (const rel of Array.from(new Set(files)).sort()) {
    hash.update(rel + '\0');
    hash.update(fs.readFileSync(path.join(rootDir, rel)));
    hash.update('\0');
  }
  return 'sha256:' + hash.digest('hex');
}

function buildOntologyModel(rootDir) {
  const lint = runWikiLint(rootDir, { checkGitRaw: false });
  if (!lint.ok) {
    console.error('ONTOLOGY BUILD BLOCKED BY LINT ERRORS:');
    for (const e of lint.errors) console.error(`  [${e.code}] ${e.file}: ${e.msg}`);
    process.exit(1);
  }

  const nodes = [];
  for (const [id, c] of lint.cards.entries()) {
    const label = c.fm.claim || c.fm.topic || id.split('/').slice(1).join('/');
    nodes.push({
      id,
      file: c.file,
      type: c.type,
      status: c.status,
      label: String(label),
      category: c.fm.category || null,
      confidence: c.fm.confidence || null,
      updated: c.fm.updated || null,
    });
  }

  const typedEdges = lint.edges.map((e) => ({
    from: e.from,
    to: e.to,
    type: e.type,
    external: Boolean(e.external),
  }));

  const beliefChains = typedEdges
    .filter((e) => e.type === 'supersedes' || e.type === 'contradicts')
    .map((e) => ({
      relation: e.type,
      from: e.from,
      fromStatus: lint.cards.get(e.from)?.status || 'unknown',
      to: e.to,
      toStatus: lint.cards.get(e.to)?.status || 'unknown',
    }));

  const triadicBindings = [];
  for (const [id, c] of lint.cards.entries()) {
    if (c.type !== 'conclusion') continue;
    const applies = typedEdges.filter((e) => e.from === id && e.type === 'applies_to').map((e) => e.to);
    const enforced = typedEdges.filter((e) => e.from === id && e.type === 'enforced_by').map((e) => e.to);
    triadicBindings.push({
      conclusionId: id,
      claim: String(c.fm.claim || id),
      status: c.status,
      applies_to: applies,
      enforced_by: enforced,
      triadComplete: applies.length > 0 && enforced.length > 0,
    });
  }

  const blastIndex = {};
  for (const n of nodes) {
    const b = computeBlastRadius(lint.cards, lint.edges, n.id);
    blastIndex[n.id] = {
      impactedCards: b.impactedCards,
      impactedExternal: b.impactedExternal,
    };
  }

  return {
    schema: 'wiki-visualize/ontology/v1',
    derived: true,
    do_not_edit: true,
    generator: 'skills/wiki-visualize/scripts/generate-ontology.mjs',
    generator_version: GENERATOR_VERSION,
    generated_at: new Date().toISOString(),
    source_hash: computeSourceHash(rootDir),
    counts: {
      nodes: nodes.length,
      typed_edges: typedEdges.length,
      belief_chains: beliefChains.length,
      solid_conclusions: lint.counts.solidConclusions,
      enforced_solid_conclusions: lint.counts.enforcedSolidConclusions,
      lint_errors: lint.counts.errors,
    },
    nodes,
    typed_edges: typedEdges,
    belief_chains: beliefChains,
    triadic_bindings: triadicBindings,
    blast_index: blastIndex,
  };
}

function renderHtml(model) {
  const safeData = JSON.stringify(model).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>YuHang-OpenLLMWiki · Lightweight Operational Ontology View</title>
<style>
  :root{--bg:#f5f2eb;--paper:#fffdf9;--ink:#1b221e;--muted:#58655e;--line:#d9d2c5;--accent:#1f5e4b;--warn:#b86b11;--bad:#b92c28;--blue:#1d4ed8}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;line-height:1.55;padding:20px 14px}
  .wrap{max-width:1120px;margin:0 auto}
  header{border-bottom:2px solid var(--ink);padding-bottom:14px;margin-bottom:18px}
  h1{margin:0 0 6px;font-size:1.45rem;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .pill{display:inline-block;white-space:nowrap;font-size:.72rem;font-weight:700;padding:2px 9px;border-radius:999px;border:1px solid var(--line);background:#fff}
  .pill-derived{color:var(--warn);border-color:#e5b97f;background:#fff7eb}
  .pill-ok{color:var(--accent);border-color:#93c5b2;background:#eef8f4}
  .pill-warn{color:var(--warn);border-color:#e5b97f;background:#fff7eb}
  .meta{font-size:.76rem;color:var(--muted);font-family:ui-monospace,Consolas,monospace;word-break:break-all}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:16px 0}
  .kpi{background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
  .kpi-k{font-size:.72rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
  .kpi-v{font-size:1.55rem;font-weight:800;margin-top:2px;color:var(--ink)}
  .panel{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:16px}
  .panel h2{margin:0 0 6px;font-size:1.05rem}
  .desc{margin:0 0 12px;font-size:.84rem;color:var(--muted)}
  table{width:100%;min-width:720px;border-collapse:collapse;font-size:.84rem}
  th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
  th{font-size:.74rem;text-transform:uppercase;color:var(--muted);background:#f9f6ef;white-space:nowrap}
  td.nowrap{white-space:nowrap}
  .tbl-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
  .mono{font-family:ui-monospace,Consolas,monospace;font-size:.78rem}
  .controls{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px}
  select{padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:#fff;font-size:.86rem;min-height:40px;max-width:100%}
  .blast-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
  .box{border:1px solid var(--line);border-radius:8px;padding:10px 12px;background:#fbf9f4}
  .box h3{margin:0 0 6px;font-size:.88rem}
  .box ul{margin:0;padding-left:18px;font-size:.82rem}
  .tag{display:inline-block;font-size:.7rem;padding:1px 6px;border-radius:4px;background:#ebe6da;color:var(--ink);font-family:ui-monospace,Consolas,monospace;margin:1px 3px 1px 0}
  .tag-blue{background:#e7f0ff;color:var(--blue)}
  .tag-green{background:#e6f4ee;color:var(--accent)}
  .empty{color:var(--muted);font-size:.84rem;margin:4px 0}
  footer{text-align:center;font-size:.74rem;color:var(--muted);margin-top:20px}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>YuHang-OpenLLMWiki · Operational Ontology View <span class="pill pill-derived">DERIVED · 0 LLM · DO NOT EDIT</span></h1>
    <div class="meta">source_hash: ${esc(model.source_hash)} · generated_at: ${esc(model.generated_at)}</div>
  </header>

  <section class="kpis">
    <div class="kpi"><div class="kpi-k">Canonical Nodes</div><div class="kpi-v">${model.counts.nodes}</div></div>
    <div class="kpi"><div class="kpi-k">Typed Edges</div><div class="kpi-v">${model.counts.typed_edges}</div></div>
    <div class="kpi"><div class="kpi-k">Triad-Bound Solid Claims</div><div class="kpi-v">${model.counts.enforced_solid_conclusions} / ${model.counts.solid_conclusions}</div></div>
    <div class="kpi"><div class="kpi-k">Belief Evolution Edges</div><div class="kpi-v">${model.counts.belief_chains}</div></div>
  </section>

  <section class="panel">
    <h2>1. Palantir Triadic Enforcement Matrix (Conclusion → APPLIES_TO → ENFORCED_BY)</h2>
    <p class="desc">Compiled directly from canonical <code>conclusion/*.md</code> YAML frontmatter (zero hardcoded entries). Conclusions without <code>enforced_by</code> hooks are explicitly flagged as unapplied.</p>
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Conclusion</th><th>Status</th><th>APPLIES_TO</th><th>ENFORCED_BY</th><th>Triad</th></tr></thead>
        <tbody id="triadBody"></tbody>
      </table>
    </div>
  </section>

  <section class="panel">
    <h2>2. Deterministic BFS Blast-Radius Explorer (波及半径查询)</h2>
    <p class="desc">Select any canonical card to inspect every downstream card and external repository constrained by it via reverse graph traversal.</p>
    <div class="controls">
      <label for="nodeSelect" class="mono">Origin Card:</label>
      <select id="nodeSelect"></select>
    </div>
    <div class="blast-grid">
      <div class="box"><h3>Impacted Downstream Cards</h3><ul id="blastCards"></ul></div>
      <div class="box"><h3>Impacted External Repos / Hooks</h3><ul id="blastExt"></ul></div>
    </div>
  </section>

  <section class="panel">
    <h2>3. Parsed Typed Edges & Belief Revision Lineage</h2>
    <p class="desc">All internal and operational edges parsed from frontmatter (<code>depends_on</code>, <code>contrasts_with</code>, <code>supersedes</code>, <code>contradicts</code>, <code>applies_to</code>, <code>enforced_by</code>).</p>
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Source</th><th>Relation</th><th>Target</th></tr></thead>
        <tbody id="edgeBody"></tbody>
      </table>
    </div>
  </section>

  <footer>Generated deterministically by <code>skills/wiki-visualize/scripts/generate-ontology.mjs</code> · offline single-file HTML · 0 external requests</footer>
</div>
<script>
const ONTO = ${safeData};
const triadBody = document.getElementById('triadBody');
for (const t of ONTO.triadic_bindings) {
  const tr = document.createElement('tr');
  const appliesHtml = t.applies_to.length ? t.applies_to.map(x => '<span class="tag tag-blue">' + x + '</span>').join('') : '<span class="empty">—</span>';
  const enfHtml = t.enforced_by.length ? t.enforced_by.map(x => '<span class="tag tag-green">' + x + '</span>').join('') : '<span class="empty">unapplied</span>';
  const badge = t.triadComplete ? '<span class="pill pill-ok">ENFORCED</span>' : '<span class="pill pill-warn">UNAPPLIED</span>';
  tr.innerHTML = '<td class="mono">' + t.conclusionId + '<br/><span>' + t.claim + '</span></td><td class="nowrap">' + t.status + '</td><td>' + appliesHtml + '</td><td>' + enfHtml + '</td><td class="nowrap">' + badge + '</td>';
  triadBody.appendChild(tr);
}

const sel = document.getElementById('nodeSelect');
for (const n of ONTO.nodes) {
  const opt = document.createElement('option');
  opt.value = n.id;
  opt.textContent = n.id + ' (' + n.status + ')';
  sel.appendChild(opt);
}
function renderBlast(id) {
  const b = ONTO.blast_index[id] || { impactedCards: [], impactedExternal: [] };
  const cUl = document.getElementById('blastCards');
  const eUl = document.getElementById('blastExt');
  cUl.innerHTML = b.impactedCards.length
    ? b.impactedCards.map(x => '<li><span class="mono">' + x.id + '</span> (' + x.status + ') via <span class="tag">' + x.via + '</span> depth=' + x.depth + '</li>').join('')
    : '<li class="empty">No downstream cards depend on this node.</li>';
  eUl.innerHTML = b.impactedExternal.length
    ? b.impactedExternal.map(x => '<li><span class="mono">' + x.from + '</span> → <span class="tag tag-green">' + x.type + '</span> → <span class="mono">' + x.target + '</span></li>').join('')
    : '<li class="empty">No external repos or enforcement hooks bound downstream.</li>';
}
sel.addEventListener('change', () => renderBlast(sel.value));
if (ONTO.nodes.length) {
  const preferred = ONTO.nodes.find(n => n.id === 'entity/context-rot') || ONTO.nodes[0];
  sel.value = preferred.id;
  renderBlast(preferred.id);
}

const edgeBody = document.getElementById('edgeBody');
for (const e of ONTO.typed_edges) {
  const tr = document.createElement('tr');
  tr.innerHTML = '<td class="mono">' + e.from + '</td><td><span class="tag">' + e.type + '</span></td><td class="mono">' + e.to + '</td>';
  edgeBody.appendChild(tr);
}
</script>
</body>
</html>
`;
}

const model = buildOntologyModel(root);

if (checkOnly) {
  if (!fs.existsSync(OUT_JSON) || !fs.existsSync(OUT_HTML)) {
    console.error('CHECK FAILED: derived ontology view is missing. Run npm run visualize:ontology first.');
    process.exit(1);
  }
  const saved = JSON.parse(fs.readFileSync(OUT_JSON, 'utf8'));
  if (saved.generator_version !== GENERATOR_VERSION) {
    console.error(`CHECK FAILED: generator_version mismatch (${saved.generator_version} != ${GENERATOR_VERSION}).`);
    process.exit(1);
  }
  if (saved.source_hash !== model.source_hash) {
    console.error('CHECK FAILED: ontology view is stale. Regenerate with npm run visualize:ontology');
    process.exit(1);
  }
  console.log(`PASS: ontology derived view is current (${saved.source_hash}).`);
  process.exit(0);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(model, null, 2) + '\n', 'utf8');
fs.writeFileSync(OUT_HTML, renderHtml(model), 'utf8');
console.log('Generated lightweight ontology derived view:');
console.log(`  HTML: ${OUT_HTML}`);
console.log(`  JSON: ${OUT_JSON}`);
console.log(`  NODES=${model.counts.nodes} EDGES=${model.counts.typed_edges} TRIAD_ENFORCED=${model.counts.enforced_solid_conclusions}/${model.counts.solid_conclusions}`);
console.log(`  source_hash=${model.source_hash}`);
