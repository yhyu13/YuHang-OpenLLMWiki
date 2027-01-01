#!/usr/bin/env node
/**
 * OpenLLMWiki v2.2 two-tier compiler  (route A + B, 0 LLM calls, deterministic, zero deps).
 *
 * Input : 16 OpenLLMWiki v2.1 wiki roots (phase3/worktrees/readme-*), read-only.
 * Output: corpora/v22-compiled/<root_id>/
 *   search-cards/<slug>.md     Surface A1  tag-free lexical cards + cited raw anchor facts (<= 280 tok)
 *   fact-atlas/<doc-slug>.md   Surface A2  uncovered raw high-density fact digest + conflict shield
 *   pointer-index.json         Surface B   every [ptr: raw#La-Lb] -> verified raw line bounds (+ overrides)
 *   ontology-v22.json          Surface B   graph / withdrawal index (kept OUT of lexical surfaces)
 *   compile-stats.json         per-root counters (estimated tokens)
 *
 * Usage:
 *   node compile-v22.mjs --snapshots     # (re)build corpora/v1-snapshots + root-manifest.json
 *   node compile-v22.mjs                 # compile all 16 roots (needs root-manifest.json)
 *   node compile-v22.mjs --telemetry     # compile, then tiktoken telemetry (python venv)
 *   node compile-v22.mjs --root <id>     # one root only
 *
 * Output files: UTF-8, no BOM, pure LF.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/');
export const PHASE5 = path.posix.dirname(HERE);
export const CORPORA = `${PHASE5}/corpora`;
export const MANIFEST_PATH = `${CORPORA}/root-manifest.json`;
export const V1_DIR = `${CORPORA}/v1-snapshots`;
export const V22_DIR = `${CORPORA}/v22-compiled`;
export const TELEMETRY_PATH = `${CORPORA}/corpus-token-telemetry.json`;
export const WT = process.env.OPENLLMWIKI_WORKTREES_DIR || path.resolve(HERE, '../../..');
export const PYTHON = process.env.PYTHON || 'python';

/* ------------------------------------------------------------------ public roots */
export const ROOTS = [
  { root_id: 'yuhang-openllmwiki', repo_slug: 'yuhang-openllmwiki', visibility: 'public', wt: 'YuHang-OpenLLMWiki', rel: '.', base: '5fd6f15e9e85fdfab204290b9205223b8cadd499' },
  { root_id: 'yuhang-gameai-to-agent-openllmwiki', repo_slug: 'yuhang-gameai-to-agent-openllmwiki', visibility: 'public', wt: 'YuHang-GameAI-to-Agent-OpenLLMWiki', rel: '.', base: '91781dfb95b2244d22b14f670555d45c3768f8b4' },
  { root_id: 'yuhang-duolingo-ai-openllmwiki', repo_slug: 'yuhang-duolingo-ai-openllmwiki', visibility: 'public', wt: 'YuHang-Duolingo-AI-OpenLLMWiki', rel: '.', base: 'f07a8016a14da31a57b798ce32c5533ed14b21dc' },
  { root_id: 'thousand-agent-sim-wiki', repo_slug: 'thousand-agent-sim-wiki', visibility: 'public', wt: 'thousand-agent-sim-wiki', rel: '.', base: 'a2db692cb5448be7af73ad52713fb457ade9e8fb' },
];

/* -------------------------------------------------------------- tunables */
export const CARD_ANCHOR_CAP = 235;          // conservative estTokens cap (tiktoken <= 280)
export const ATLAS_ABS_CAP = 16500;          // conservative estTokens cap (tiktoken <= 18000)
export const ATLAS_RATIO_MEDIUM = 0.36;      // of raw tokens (hard requirement <= 0.45) when raw >= SMALL_RAW
export const ATLAS_RATIO_SMALL = 0.70;       // small roots (raw tokens < SMALL_RAW)
export const SMALL_RAW = 6000;
export const TEXT_EXT = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.ts', '.js', '.mjs', '.py', '.csv']);
const CONFLICT_STATUSES = new Set(['refuted', 'agnostic', 'conditional', 'contested']);
const MAX_OVERRIDE_LINES = 4;
export const BANNERS = {
  verified: '[VERIFIED FINDING]',
  refuted: '[REFUTED DEAD-END — DO NOT ADOPT]',
  unverified: '[UNVERIFIED / AGNOSTIC BOUNDARY]',
};

/* ------------------------------------------------------------------ utils */
export const norm = (s) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const posix = (p) => p.replace(/\\/g, '/');
export function writePureLf(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(text.replace(/\r\n?/g, '\n'), 'utf8'));
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const uniq = (a) => [...new Set(a)];
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Conservative (over-)estimate of cl100k_base tokens; verified against tiktoken in verify-v22-compiler.mjs */
const TOK_RE = /[A-Za-z]+|\d+|[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]|[^\sA-Za-z\d]|\n/gu;
const CJK_RE = /^[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]$/u;
export const EST = { cjk: 1.1, other: 1.6, letters: 4.2, digits: 2.8, punct: 0.75, nl: 0.3, k: 1.0 };
export function estTokens(s) {
  let t = 0;
  for (const m of s.matchAll(TOK_RE)) {
    const x = m[0];
    const c = x.charCodeAt(0);
    if (x === '\n') t += EST.nl;
    else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) t += Math.ceil(x.length / EST.letters);
    else if (c >= 48 && c <= 57) t += Math.ceil(x.length / EST.digits);
    else if (CJK_RE.test(x)) t += EST.cjk;
    else if (c < 128) t += EST.punct;
    else t += EST.other;
  }
  return Math.ceil(t * EST.k);
}

/* ------------------------------------------------------------ frontmatter */
function unq(v) {
  v = v.trim();
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}
export function parseCard(text) {
  text = norm(text);
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { fm: {}, body: text };
  const fm = {};
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const km = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!km) continue;
    const [, k, rest] = km;
    if (rest === '' || rest === '|' || rest === '>') {
      const items = [];
      let j = i + 1;
      const block = [];
      while (j < lines.length && (/^\s+/.test(lines[j]) || lines[j] === '')) { block.push(lines[j]); j++; }
      if (rest === '' && block.every((l) => l === '' || /^\s*-\s/.test(l))) {
        for (const l of block) if (l.trim()) items.push(unq(l.replace(/^\s*-\s*/, '')));
        fm[k] = items;
      } else fm[k] = block.map((l) => l.trim()).join(' ').trim();
      i = j - 1;
    } else if (/^\[.*\]$/.test(rest.trim())) {
      fm[k] = rest.trim().slice(1, -1).split(',').map((x) => unq(x)).filter(Boolean);
    } else fm[k] = unq(rest);
  }
  return { fm, body: text.slice(m[0].length) };
}

/* -------------------------------------------------------------- fs helpers */
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const f = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(f, out); else out.push(f);
  }
  return out;
}

class RawStore {
  constructor(rawDirs) { this.dirs = rawDirs; this.cache = new Map(); }
  abs(rel) { // rel like raw/documents/x.md
    const r = rel.replace(/^raw\//, '');
    for (const d of this.dirs) { const f = `${d}/${r}`; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
    return null;
  }
  load(rel) {
    if (this.cache.has(rel)) return this.cache.get(rel);
    const f = this.abs(rel);
    let v = null;
    if (f) {
      const buf = fs.readFileSync(f);
      const text = norm(buf.toString('utf8'));
      const lines = text.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      v = { rel, abs: f, lines, bytes: buf.length, sha256: sha256(Buffer.from(text, 'utf8')), text };
    }
    this.cache.set(rel, v);
    return v;
  }
  list() {
    const out = [];
    for (const d of this.dirs) for (const f of walk(d)) {
      const ext = path.extname(f).toLowerCase();
      if (!TEXT_EXT.has(ext)) continue;
      const rel = `raw/${f.slice(d.length + 1)}`;
      if (!out.includes(rel)) out.push(rel);
    }
    return out.sort();
  }
}

/* ---------------------------------------------------------- line scoring */
const RE = {
  tableRow: /^\s*\|.*\|\s*$/,
  tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
  fence: /^\s*(```|~~~)/,
  heading: /^#{1,6}\s+\S/,
  kv: /^\s*[-*]?\s*["']?[A-Za-z_][\w.\-\/ ]{0,40}["']?\s*[:=]\s*\S/,
  code: /(^\s*(Sequence\(|Selector\(|Parallel\(|Condition\(|Action\(|function\b|async function\b|class\b|def\b|const\b|let\b|var\b|export\b|return\b|if\s*\(|for\s*\(|while\s*\()|\?\?|=>|\bdefault\b|\bfallback\b)/,
  unitNum: /\d+(?:[.,]\d+)?\s*(?:%|％|ms|µs|us|ns|s\b|sec\b|秒|分钟|小时|天|周|倍|x\b|×|[kKmMbB]\b|GB|MB|KB|tok(?:en)?s?\b|USD|\$|元|万|亿|个|条|次|轮|行|层|人|张|帧|fps|FPS|px|Hz|轮)/gu,
  money: /[$￥¥]\s?\d|\d\s?(?:USD|CNY|RMB)/g,
  pval: /\bp\s*[<=>≤≥]\s*0?\.\d+|\bp-?value/gi,
  flag: /(?:^|[\s`(])--?[a-zA-Z][\w-]{1,}/g,
  sha: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g,
  fpath: /[\w.\-]+\/[\w.\-\/]+\.\w{1,5}\b|\b[\w\-]+\.(?:md|json|ts|js|mjs|py|yaml|yml|csv|txt|ini|cfg|sh|bat)\b/g,
  thresh: /[<>≤≥≠=]=?\s*-?\d|\d\s*[<>≤≥]/g,
  ident: /\b[A-Z][A-Z0-9]{0,6}-\d+\b|\b(?:OQ|IND|ERR|BUG|CVE)[-_ ]?\d+\b/g,
  num: /\d+(?:[.,]\d+)?/g,
};
const cnt = (re, s) => (s.match(re) || []).length;

/** Signal score of one raw line. 0 = narrative / no signal. */
export function scoreLine(line) {
  const s = line.trim();
  if (!s) return 0;
  if (RE.tableSep.test(s) && s.includes('-')) return 0;
  if (/^(```|~~~)/.test(s) || /^(-{3,}|\*{3,}|_{3,})$/.test(s)) return 0;
  let sc = 0;
  if (RE.tableRow.test(s)) sc += 6;
  if (RE.code.test(s)) sc += 4;
  const nums = cnt(RE.num, s);
  if (RE.kv.test(s) && (nums > 0 || /\b(true|false|null)\b/.test(s))) sc += 4;
  sc += 3 * Math.min(4, cnt(RE.unitNum, s));
  sc += 3 * Math.min(2, cnt(RE.money, s));
  sc += 4 * Math.min(1, cnt(RE.pval, s));
  sc += 3 * Math.min(2, cnt(RE.flag, s));
  sc += 3 * Math.min(2, cnt(RE.sha, s));
  sc += 2 * Math.min(3, cnt(RE.fpath, s));
  sc += 3 * Math.min(2, cnt(RE.thresh, s));
  sc += 2 * Math.min(2, cnt(RE.ident, s));
  sc += Math.min(4, nums) * 0.5;
  return sc;
}
const cleanLine = (l) => l.replace(/\*\*|__/g, '').replace(/[0-9a-fA-F]{64}/g, (h) => `${h.slice(0, 12)}…`).replace(/\s+$/g, '');

/** Compact representation of a raw line: whole line if short, else numeric/quantitative clauses. */
export function factText(line) {
  const t = cleanLine(line);
  if (t.length <= 200 || RE.tableRow.test(t)) {
    if (t.length > 320) return `${t.slice(0, 318)} …`;
    return t;
  }
  const parts = t.split(/(?<=[。；;！？!?]|\.\s)/u).map((x) => x.trim()).filter(Boolean);
  const keep = parts.filter((p) => scoreLine(p) >= 3);
  if (!keep.length) return t.slice(0, 160) + ' …';
  let out = keep.join(' … ');
  if (out.length > 300) out = `${out.slice(0, 298)} …`;
  return out;
}

/** Expand [a,b] (1-based) to an enclosing markdown table or a short fenced code block. */
export function expandSpan(lines, a, b) {
  const n = lines.length;
  a = Math.max(1, Math.min(a, n)); b = Math.max(a, Math.min(b, n));
  let lo = a, hi = b;
  let touchesTable = false;
  for (let i = a; i <= b; i++) if (RE.tableRow.test(lines[i - 1])) { touchesTable = true; break; }
  if (touchesTable) {
    while (lo > 1 && RE.tableRow.test(lines[lo - 2]) && a - lo < 60) lo--;
    while (hi < n && RE.tableRow.test(lines[hi]) && hi - b < 60) hi++;
  }
  // fenced blocks
  const fences = [];
  let open = -1;
  for (let i = 1; i <= n; i++) {
    if (RE.fence.test(lines[i - 1])) { if (open < 0) open = i; else { fences.push([open, i]); open = -1; } }
  }
  for (const [s, e] of fences) {
    if (e < lo || s > hi) continue;
    if (e - s + 1 <= 14) { lo = Math.min(lo, s); hi = Math.max(hi, e); }
  }
  return [lo, hi];
}

const isTableHeader = (lines, n) => RE.tableRow.test(lines[n - 1] || '') && RE.tableSep.test((lines[n] || '').trim()) && (lines[n] || '').includes('-');
const runsOf = (nums) => {
  const out = [];
  for (const n of [...nums].sort((x, y) => x - y)) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]);
  }
  return out;
};
const ptrTag = (file, a, b) => `[ptr: ${file}#L${a}-L${b}]`;

/** Render selected line numbers of one file as ptr-tagged runs (gap of one short line is bridged). */
function renderRuns(file, lines, selected, sections) {
  const sel = new Set(selected);
  for (const n of [...sel]) { // bridge single short gaps
    if (!sel.has(n + 1) && sel.has(n + 2) && lines[n] !== undefined && lines[n].trim() && estTokens(lines[n]) <= 22 && !RE.tableSep.test(lines[n]) && !RE.fence.test(lines[n])) sel.add(n + 1);
  }
  const out = [];
  let lastHead = null;
  for (const [a, b] of runsOf(sel)) {
    let head = sections ? sections[a - 1] : null;
    const body = [];
    for (let i = a; i <= b; i++) {
      const raw = lines[i - 1];
      if (!raw.trim()) continue;
      if (RE.fence.test(raw)) continue;
      if (RE.tableSep.test(raw.trim()) && raw.includes('-')) continue;
      body.push(RE.heading.test(raw) ? cleanLine(raw).replace(/^#+\s*/, '§ ') : factText(raw));
    }
    if (!body.length) continue;
    if (head && head !== lastHead && !(RE.heading.test(lines[a - 1]))) { out.push(`§ ${head}`); }
    if (head) lastHead = head;
    out.push(ptrTag(file, a, b));
    out.push(...body);
  }
  return out.join('\n');
}

function sectionMap(lines) {
  const map = new Array(lines.length).fill(null);
  let cur = null, inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (RE.fence.test(lines[i])) inFence = !inFence;
    else if (!inFence && RE.heading.test(lines[i])) cur = cleanLine(lines[i]).replace(/^#+\s*/, '').slice(0, 90);
    map[i] = cur;
  }
  return map;
}

/* --------------------------------------------------------- card plumbing */
function slugify(s) { return s.replace(/[\\/]/g, '__').replace(/[<>:"|?*\s]+/g, '_'); }
const hexScrub = (s) => s.replace(/[0-9a-fA-F]{64}/g, (h) => `${h.slice(0, 12)}…`);
const noiseScrub = (s) => s.replace(/`?debate_ref`?/g, 'debate record').replace(/`?evidence_hashes`?/g, 'evidence digests').replace(/`?evidence_sources`?/g, 'cited sources');

const WL = /\[\[([^\]]+?)\]\]/g;
const SPAN = /^(.+?)(?:#L(\d+)(?:-L?(\d+))?)?$/;
function parseRef(inner) {
  const target = inner.split('|')[0].trim();
  const alias = inner.includes('|') ? inner.split('|').slice(1).join('|').trim() : null;
  const m = target.match(SPAN);
  return { path: m[1].trim(), a: m[2] ? +m[2] : null, b: m[3] ? +m[3] : (m[2] ? +m[2] : null), alias };
}

function validSpan(store, p, a, b) {
  if (!p.startsWith('raw/') || a == null) return null;
  const f = store.load(p);
  if (!f) return null;
  if (a < 1 || b < a || b > f.lines.length) return null;
  return { path: p, a, b };
}

function cleanProse(text, store, ptrSink) {
  let out = text.replace(WL, (_m, inner) => {
    const r = parseRef(inner);
    if (r.path.startsWith('debates/') || r.path.startsWith('debates')) return '';
    if (r.path.startsWith('raw/')) {
      const v = validSpan(store, r.path, r.a, r.b);
      if (v) { ptrSink?.push(v); return ptrTag(v.path, v.a, v.b); }
      if (r.a != null) {
        const f = store.load(r.path);
        return `${r.path} (claimed lines ${r.a}-${r.b}${f ? `, invalid: file has only ${f.lines.length} lines` : ', file missing'})`;
      }
      return r.path;
    }
    return r.alias || r.path.replace(/\.md$/, '');
  });
  out = hexScrub(noiseScrub(out));
  out = out.split('\n').filter((l) => !/^\s*[-*]\s*(\*\*[^*]+\*\*)\s*[:：]\s*$/.test(l)).join('\n');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function statusBanner(status, zone) {
  if (status === 'refuted') return BANNERS.refuted;
  if (['agnostic', 'provisional', 'contested'].includes(status) || zone === 'auxiliary') return BANNERS.unverified;
  return BANNERS.verified;
}

/* --------------------------------------------------------- root compile */
function loadManifestEntry(id) {
  const man = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const e = man.roots.find((r) => r.root_id === id);
  if (!e) throw new Error(`root not in manifest: ${id}`);
  return e;
}

function parseEvidence(fm, store) {
  const spans = [], bad = [];
  for (const item of [].concat(fm.evidence_sources || [])) {
    const m = String(item).match(/\[\[([^\]]+)\]\]/);
    if (!m) continue;
    const r = parseRef(m[1]);
    if (!r.path.startsWith('raw/')) continue;
    if (r.a == null) { const f = store.load(r.path); if (f) spans.push({ path: r.path, a: 1, b: f.lines.length, whole: true }); else bad.push(item); continue; }
    const v = validSpan(store, r.path, r.a, r.b);
    if (v) spans.push(v); else bad.push(item);
  }
  const seen = new Set();
  return { spans: spans.filter((s) => { const k = `${s.path}#${s.a}-${s.b}`; if (seen.has(k)) return false; seen.add(k); return true; }), bad };
}

function anchorFacts(spans, store, cap) {
  const cands = []; // {file,n,score,text}
  const seenText = new Set();
  for (const sp of spans) {
    if (sp.whole) continue; // whole-file citation: too broad for an anchor; the atlas digests it
    const f = store.load(sp.path);
    const [lo, hi] = expandSpan(f.lines, sp.a, sp.b);
    for (let n = lo; n <= hi; n++) {
      const line = f.lines[n - 1];
      const sc = scoreLine(line) + (isTableHeader(f.lines, n) ? 3 : 0);
      const inside = n >= sp.a && n <= sp.b;
      if (sc < 3 && !(RE.heading.test(line) && inside && false)) continue;
      const key = `${sp.path}:${n}`;
      if (seenText.has(key)) continue;
      seenText.add(key);
      cands.push({ file: sp.path, n, score: sc + (inside ? 1.5 : 0) });
    }
  }
  const byFile = new Map();
  const sorted = [...cands].sort((x, y) => y.score - x.score || cmp(x.file, y.file) || x.n - y.n);
  const chosen = [];
  const render = (sel) => {
    const groups = new Map();
    for (const c of sel) { if (!groups.has(c.file)) groups.set(c.file, []); groups.get(c.file).push(c.n); }
    const parts = [];
    for (const [file, ns] of [...groups.entries()].sort((a, b) => cmp(a[0], b[0]))) {
      const f = store.load(file);
      parts.push(renderRuns(file, f.lines, ns, null));
    }
    return parts.filter(Boolean).join('\n');
  };
  let text = '';
  for (const c of sorted) {
    const trial = render([...chosen, c]);
    if (estTokens(trial) <= cap) { chosen.push(c); text = trial; }
  }
  const used = new Map();
  for (const c of chosen) { if (!used.has(c.file)) used.set(c.file, new Set()); used.get(c.file).add(c.n); }
  void byFile;
  return { text, used };
}

function typeFactor(rel) {
  if (/(status|readme|summary|report|benchmark|metrics?|results?|registry|sources|evidence|index|spec|design|plan|roadmap)/i.test(rel)) return 1.5;
  if (/\.(json|csv|ya?ml|ts|js|mjs|py)$/i.test(rel)) return 1.3;
  if (/(transcript|chat|dialog|conversation|log|dump|video|session|subtitle|raw-\d)/i.test(rel)) return 0.6;
  return 1.0;
}

function atlasCandidates(store, rel, covered) {
  const f = store.load(rel);
  const lines = f.lines;
  const ext = path.extname(rel).toLowerCase();
  const sections = sectionMap(lines);
  const cands = [];
  const sig = new Map();
  let inFence = false, csvHeaderDone = false;
  for (let i = 1; i <= lines.length; i++) {
    const line = lines[i - 1];
    if (RE.fence.test(line)) { inFence = !inFence; continue; }
    if (covered.has(i) || !line.trim()) continue;
    let sc;
    if (RE.heading.test(line) && !inFence && ext === '.md') sc = /^#\s/.test(line) ? 2.6 : 1.6;
    else if (ext === '.csv') { sc = !csvHeaderDone ? 8 : (i <= 4 ? 5 : 0); csvHeaderDone = true; }
    else sc = scoreLine(line) + (isTableHeader(lines, i) ? 3 : 0);
    if (sc < 1.5) continue;
    if (sc < 6 && !RE.tableRow.test(line) && sc >= 3) { // dedupe repetitive log / json signatures
      const k = line.replace(/\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim().slice(0, 80);
      const c = (sig.get(k) || 0) + 1;
      sig.set(k, c);
      if (c > 2) continue;
    }
    cands.push({ file: rel, n: i, score: sc, cost: estTokens(factText(line)) + 3 });
  }
  return { cands, lines, sections };
}

function overrideLines(slugs) {
  const lines = slugs.slice(0, MAX_OVERRIDE_LINES).map((s) => `[CONFLICT OVERRIDE: Adjudicated card ${s} supersedes naive single-file claims in this file — verify multi-run counterexamples in search-cards/${s}.md]`);
  if (slugs.length > MAX_OVERRIDE_LINES) lines.push(`[CONFLICT OVERRIDE: ${slugs.length - MAX_OVERRIDE_LINES} more adjudicated cards also supersede naive claims here: ${slugs.slice(MAX_OVERRIDE_LINES).join(', ')}]`);
  return lines;
}

export function compileRoot(entry, { write = true, outDir: outDirOverride = null } = {}) {
  const wikiAbs = entry.wiki_abs_root;
  const store = new RawStore(entry.raw_dir_paths);
  const outDir = outDirOverride ?? `${V22_DIR}/${entry.root_id}`;
  const ont = JSON.parse(fs.readFileSync(`${wikiAbs}/reports/derived/ontology/ontology.json`, 'utf8'));
  const zoneOf = new Map((ont.nodes || []).map((n) => [n.id, n.epistemic_zone || null]));

  /* ---- parse cards */
  const cards = [];
  for (const type of ['conclusion', 'entity', 'synthesis']) {
    for (const f of walk(`${wikiAbs}/${type}`).filter((x) => x.endsWith('.md'))) {
      const name = f.slice(`${wikiAbs}/${type}/`.length).replace(/\.md$/, '');
      const { fm, body } = parseCard(fs.readFileSync(f, 'utf8'));
      const id = `${type}/${name}`;
      const slug = slugify(`${type}-${name}`);
      const status = String(fm.status || 'unknown');
      const zone = zoneOf.get(id) ?? null;
      const ev = parseEvidence(fm, store);
      cards.push({ id, type, name, slug, fm, body, status, zone, ev, banner: statusBanner(status, zone) });
    }
  }
  const slugSeen = new Set();
  for (const c of cards) { if (slugSeen.has(c.slug)) throw new Error(`slug collision ${c.slug}`); slugSeen.add(c.slug); }

  /* ---- A1 search cards */
  const usedInCards = new Map(); // file -> Set(lines) already shown/covered
    const files = new Map();
  let anchorTokMax = 0, anchorTokSum = 0, withAnchor = 0;
  for (const c of cards) {
    const fm = c.fm;
    const head = [];
    head.push(c.banner);
    const bodyClean = cleanProse(c.body, store, null);
    const h1 = bodyClean.match(/^#\s+(.+)$/m);
    const title = h1 ? h1[1].trim() : (fm.claim ? String(fm.claim).slice(0, 80) : (fm.topic || c.name));
    head.push(`# ${title}`);
    head.push(`Card: ${c.id}. Adjudicated status: ${c.status}${fm.confidence ? `; confidence: ${fm.confidence}` : ''}${c.zone ? `; epistemic zone: ${c.zone === 'auxiliary' ? 'auxiliary (do-not-assert ledger)' : 'truth core (assertable)'}` : ''}.`);
    const L = (label, v) => { if (v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) head.push(`${label}: ${cleanProse(Array.isArray(v) ? v.join('; ') : String(v), store, null)}`); };
    L('Claim', fm.claim); L('Topic', fm.topic); L('Aliases', fm.aliases); L('Category', fm.category);
    L('Scope boundary', fm.scope_boundary);
    L('Falsification condition (counterexample that would overturn it)', fm.falsification_condition);
    L('Strongest dissent', fm.strongest_dissent);
    L('Agnostic reason', fm.agnostic_reason); L('Decisive test', fm.decisive_test);
    L('Supersedes', fm.supersedes); L('Superseded by', fm.superseded_by); L('Lineage parent', fm.lineage_parent);
    L('Applies to', fm.applies_to); L('Enforced by', fm.enforced_by);
    L('Depends on', fm.depends_on); L('Contrasts with', fm.contrasts_with);
    L('Related entities', fm.related_entities); L('Entities', fm.entities);
    const srcLine = uniq(c.ev.spans.filter((s) => !s.whole).map((s) => ptrTag(s.path, s.a, s.b)));
    const wholeSrc = uniq(c.ev.spans.filter((s) => s.whole).map((s) => s.path));
    if (srcLine.length || wholeSrc.length) head.push(`Sources: ${[...srcLine, ...wholeSrc].join(' ')}`);
    const bodyNoH1 = bodyClean.replace(/^#\s+.+\n?/m, '').trim();
    let text = `${head.join('\n')}\n\n${bodyNoH1}\n`;
    let anchorTok = 0;
    if (c.ev.spans.length) {
      const af = anchorFacts(c.ev.spans, store, CARD_ANCHOR_CAP);
      if (af.text) {
        text += `\n## Cited Raw Anchor Facts & Signatures\n${af.text}\n`;
        for (const [file, set] of af.used) for (const n of set) { if (!usedInCards.has(file)) usedInCards.set(file, new Set()); usedInCards.get(file).add(n); }
        anchorTok = estTokens(af.text);
        anchorTokSum += anchorTok; anchorTokMax = Math.max(anchorTokMax, anchorTok); withAnchor++;
      }
    }
    c.text = hexScrub(text).replace(/\n{3,}/g, '\n\n');
    c.file = `search-cards/${c.slug}.md`;
    c.anchorTok = anchorTok;
    for (const sp of c.ev.spans) {
      const e = files.get(sp.path) || { citers: [], conflict: [] };
      if (!e.citers.includes(c.slug)) e.citers.push(c.slug);
      if (CONFLICT_STATUSES.has(c.status) && !e.conflict.includes(c.slug)) e.conflict.push(c.slug);
      files.set(sp.path, e);
    }
  }

  /* ---- A2 fact atlas */
  const rawList = store.list();
  for (const sp of cards.flatMap((c) => c.ev.spans)) if (!rawList.includes(sp.path)) rawList.push(sp.path);
  rawList.sort();
  let rawTok = 0, rawBytes = 0;
  for (const rel of rawList) { const f = store.load(rel); if (f) { rawTok += estTokens(f.text); rawBytes += f.bytes; } }
  const cap = Math.floor(Math.min(ATLAS_ABS_CAP, rawTok * (rawTok >= SMALL_RAW ? ATLAS_RATIO_MEDIUM : ATLAS_RATIO_SMALL)));
  const perFile = new Map();
  for (const rel of rawList) {
    const f = store.load(rel);
    const covered = usedInCards.get(rel) || new Set();
    const ac = atlasCandidates(store, rel, covered);
    let unc = 0;
    for (let i = 1; i <= f.lines.length; i++) if (!covered.has(i) && f.lines[i - 1].trim()) unc += f.lines[i - 1].length;
    perFile.set(rel, { ...ac, unc, w: typeFactor(rel) * Math.pow(Math.max(unc, 1) / 3, 0.6), sel: new Set(), spent: 0, conflict: (files.get(rel)?.conflict || []).slice().sort() });
  }
  const sumW = [...perFile.values()].reduce((s, p) => s + p.w, 0) || 1;
  const nFiles = perFile.size || 1;
  const fixed = [...perFile.values()].reduce((s, p) => s + (p.conflict.length ? estTokens(overrideLines(p.conflict).join('\n')) : 0) + 28, 0);
  const budget = Math.max(0, cap - fixed);
  const floorQ = Math.min(90, budget / nFiles);
  // pass 1: per-file quotas
  for (const [rel, p] of [...perFile.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const quota = Math.max(floorQ, budget * 0.9 * p.w / sumW);
    p.cands.sort((x, y) => y.score - x.score || x.n - y.n);
    for (const c of p.cands) { if (p.spent + c.cost > quota) continue; p.sel.add(c.n); p.spent += c.cost; }
  }
  // pass 2: leftover globally by score
  let spent = [...perFile.values()].reduce((s, p) => s + p.spent, 0);
  const rest = [];
  for (const [rel, p] of perFile) for (const c of p.cands) if (!p.sel.has(c.n)) rest.push({ rel, c });
  rest.sort((x, y) => y.c.score - x.c.score || cmp(x.rel, y.rel) || x.c.n - y.c.n);
  const slack = 0.9; // leave room for tags, headings, bridge lines
  for (const { rel, c } of rest) { if (spent + c.cost > budget * slack) continue; perFile.get(rel).sel.add(c.n); perFile.get(rel).spent += c.cost; spent += c.cost; }
  // render + trim to hard cap
  const renderAtlas = () => {
    const docs = new Map();
    let tot = 0;
    for (const [rel, p] of [...perFile.entries()].sort((a, b) => cmp(a[0], b[0]))) {
      const lines = [];
      if (p.conflict.length) lines.push(...overrideLines(p.conflict));
      lines.push(`# Fact & Signature Digest: ${rel} (${p.lines.length} lines)`);
      const body = renderRuns(rel, p.lines, [...p.sel], p.sections);
      if (body) lines.push(body); else if (!p.conflict.length && !p.cands.length) continue; else lines.push(`(no further high-density facts beyond search-cards/ anchors; open with [ptr: ${rel}#L1-L${Math.min(15, p.lines.length)}])`);
      const text = hexScrub(lines.join('\n')) + '\n';
      docs.set(rel, text);
      tot += estTokens(text);
    }
    return { docs, tot };
  };
  let rendered = renderAtlas();
  let guard = 0;
  while (rendered.tot > cap && guard++ < 40) {
    const all = [];
    for (const [rel, p] of perFile) for (const c of p.cands) if (p.sel.has(c.n)) all.push({ rel, c });
    all.sort((x, y) => x.c.score - y.c.score || cmp(y.rel, x.rel) || y.c.n - x.c.n);
    const excess = rendered.tot - cap;
    let need = excess * 1.03 + 4;
    for (const { rel, c } of all) { if (need <= 0) break; const p = perFile.get(rel); if (p.sel.size <= 1 && !p.conflict.length) continue; p.sel.delete(c.n); need -= c.cost + 4; }
    rendered = renderAtlas();
  }
  const atlasSlug = new Map();
  const usedSlugs = new Set();
  for (const rel of rendered.docs.keys()) {
    let s = slugify(rel.replace(/^raw\//, '').replace(/\.[^.]+$/, ''));
    while (usedSlugs.has(s)) s += '_';
    usedSlugs.add(s); atlasSlug.set(rel, s);
  }

  /* ---- B pointer index */
  const pointers = new Map();
  const PTR = /\[ptr: (raw\/[^\]#\s]+)#L(\d+)-L(\d+)\]/g;
  const addPtrs = (text, surface) => {
    for (const m of text.matchAll(PTR)) {
      const k = `${m[1]}#L${m[2]}-L${m[3]}`;
      const e = pointers.get(k) || { path: m[1], start: +m[2], end: +m[3], surfaces: [] };
      if (!e.surfaces.includes(surface)) e.surfaces.push(surface);
      pointers.set(k, e);
    }
  };
  for (const c of cards) addPtrs(c.text, c.file);
  const atlasFiles = new Map();
  for (const [rel, text] of rendered.docs) { const f = `fact-atlas/${atlasSlug.get(rel)}.md`; atlasFiles.set(f, text); addPtrs(text, f); }
  const ptrOut = {};
  const conflictByFile = {};
  for (const [rel, info] of files) if (info.conflict.length) conflictByFile[rel] = info.conflict.slice().sort();
  let ptrBad = 0;
  for (const k of [...pointers.keys()].sort()) {
    const e = pointers.get(k);
    const f = store.load(e.path);
    const ok = !!f && e.start >= 1 && e.end >= e.start && e.end <= f.lines.length;
    if (!ok) ptrBad++;
    const slices = [];
    for (let a = e.start; a <= e.end; a += 15) slices.push([a, Math.min(e.end, a + 14)]);
    ptrOut[k] = { path: e.path, start: e.start, end: e.end, lines: e.end - e.start + 1, verified: ok, deref_slices: slices, surfaces: e.surfaces.sort(), conflict_override_cards: conflictByFile[e.path] || [] };
  }
  /* hash parity of v2.1 evidence_hashes vs raw spans (proves spans hit the right bytes) */
  let hChecked = 0, hMatched = 0; const hMismatch = [];
  for (const c of cards) for (const item of [].concat(c.fm.evidence_hashes || [])) {
    const m = String(item).match(/^(raw\/[^#]+)#L(\d+)-L(\d+):([0-9a-f]{64})$/);
    if (!m) continue;
    const f = store.load(m[1]); hChecked++;
    if (f && +m[3] <= f.lines.length) {
      const h = sha256(Buffer.from(f.lines.slice(+m[2] - 1, +m[3]).join('\n'), 'utf8'));
      if (h === m[4]) { hMatched++; continue; }
    }
    hMismatch.push(`${c.id}:${m[1]}#L${m[2]}-L${m[3]}`);
  }
  const rawFilesOut = {};
  for (const rel of rawList) {
    const f = store.load(rel); if (!f) continue;
    rawFilesOut[rel] = { sha256: f.sha256, bytes: f.bytes, line_count: f.lines.length, cited_by_cards: (files.get(rel)?.citers || []).slice().sort(), conflict_override_cards: conflictByFile[rel] || [], fact_atlas: rendered.docs.has(rel) ? `fact-atlas/${atlasSlug.get(rel)}.md` : null };
  }
  const conflictOverrides = cards.filter((c) => CONFLICT_STATUSES.has(c.status) && c.ev.spans.length).map((c) => ({ card: c.slug, status: c.status, raw_files: uniq(c.ev.spans.map((s) => s.path)).sort() })).sort((a, b) => cmp(a.card, b.card));
  const pointerIndex = {
    schema: 'openllmwiki-v22-pointer-index/v1', root_id: entry.root_id, raw_prefix: 'raw/',
    raw_dir_paths: entry.raw_dir_paths, max_deref_lines: 15,
    counts: { raw_files: Object.keys(rawFilesOut).length, pointers: Object.keys(ptrOut).length, invalid_pointers: ptrBad, conflict_override_files: Object.keys(conflictByFile).length },
    hash_parity_v21: { checked: hChecked, matched: hMatched, mismatched: hMismatch },
    conflict_overrides: conflictOverrides, raw_files: rawFilesOut, pointers: ptrOut,
  };
  if (ptrBad) throw new Error(`${entry.root_id}: ${ptrBad} invalid pointers`);

  /* ---- B ontology-v22 */
  const idToSlug = new Map(cards.map((c) => [c.id, c.slug]));
  const direct = new Map();
  for (const c of cards) for (const sp of c.ev.spans) { if (!direct.has(sp.path)) direct.set(sp.path, new Set()); direct.get(sp.path).add(c.id); }
  const origIdx = ont.source_withdrawal_index || {};
  const wIdx = {};
  const parityErrs = [];
  for (const rel of uniq([...Object.keys(origIdx), ...rawList]).sort()) {
    const o = origIdx[rel];
    const mine = [...(direct.get(rel) || [])].sort();
    const oUnion = o ? uniq([...(o.impactedTruthCore || []), ...(o.impactedAuxiliary || [])]).sort() : [];
    if (o && JSON.stringify(mine) !== JSON.stringify(oUnion)) parityErrs.push(`${rel}: cards ${JSON.stringify(mine)} != v2.1 ${JSON.stringify(oUnion)}`);
    if (!o && mine.length) parityErrs.push(`${rel}: cited by ${mine.length} cards but absent from v2.1 withdrawal index`);
    wIdx[rel] = {
      rawPath: rel, exists: !!store.abs(rel), impactedTruthCore: (o?.impactedTruthCore || []).slice().sort(), impactedAuxiliary: (o?.impactedAuxiliary || []).slice().sort(),
      canonicalRootIds: (o?.canonicalRootIds || []).slice().sort(), impactedExternal: o?.impactedExternal || [],
      impactedCardIds: mine, impactedSearchCards: mine.map((i) => idToSlug.get(i)).sort(),
    };
  }
  const ontologyV22 = {
    schema: 'openllmwiki-v22-ontology/v1', root_id: entry.root_id, derived_from_schema: ont.schema || null, derived_from_source_hash: ont.source_hash || null,
    counts: { cards: cards.length, search_cards: cards.length, fact_atlas_docs: atlasFiles.size, typed_edges: (ont.typed_edges || []).length, belief_chains: (ont.belief_chains || []).length, raw_files: rawList.length },
    cards: cards.map((c) => ({ id: c.id, slug: c.slug, type: c.type, status: c.status, confidence: c.fm.confidence || null, epistemic_zone: c.zone, banner: c.banner, search_card: c.file, evidence: c.ev.spans.map((s) => ({ path: s.path, start: s.a, end: s.b })), debate_ref: c.fm.debate_ref || null })).sort((a, b) => cmp(a.id, b.id)),
    typed_edges: ont.typed_edges || [], belief_chains: ont.belief_chains || [], truth_core: ont.truth_core || null, auxiliary_ledger: ont.auxiliary_ledger || null,
    source_withdrawal_index: wIdx,
    withdraw_parity: { v21_keys: Object.keys(origIdx).length, v22_keys: Object.keys(wIdx).length, mismatches: parityErrs },
    conflict_overrides: conflictOverrides,
  };
  if (parityErrs.length) throw new Error(`${entry.root_id}: withdrawal parity errors: ${parityErrs.slice(0, 3).join(' | ')}`);

  const stats = {
    root_id: entry.root_id, cards: cards.length, cards_with_anchor: withAnchor, anchor_tokens_est_max: anchorTokMax, anchor_tokens_est_mean: withAnchor ? Math.round(anchorTokSum / withAnchor) : 0,
    raw_files: rawList.length, raw_bytes: rawBytes, raw_tokens_est: rawTok, atlas_cap_est: cap, atlas_docs: atlasFiles.size, atlas_tokens_est: rendered.tot,
    conflict_override_files: Object.keys(conflictByFile).length, pointers: Object.keys(ptrOut).length, hash_parity: `${hMatched}/${hChecked}`,
  };

  if (write) {
    fs.rmSync(outDir, { recursive: true, force: true });
    for (const c of cards) writePureLf(`${outDir}/${c.file}`, c.text);
    for (const [f, t] of atlasFiles) writePureLf(`${outDir}/${f}`, t);
    writePureLf(`${outDir}/pointer-index.json`, `${JSON.stringify(pointerIndex, null, 2)}\n`);
    writePureLf(`${outDir}/ontology-v22.json`, `${JSON.stringify(ontologyV22, null, 2)}\n`);
    writePureLf(`${outDir}/compile-stats.json`, `${JSON.stringify(stats, null, 2)}\n`);
  }
  return stats;
}

/* ------------------------------------------------ snapshots + manifest */
const git = (wt, args, input) => execFileSync('git', ['-C', `${WT}/${wt}`, ...args], { maxBuffer: 1 << 28, input, stdio: ['pipe', 'pipe', 'pipe'] });
const V1_RE = /^(?:(?:conclusion|entity|synthesis)\/.+\.md|(?:INDEX|index|README|STATUS)\.md)$/;

export function buildSnapshotsAndManifest() {
  const roots = [];
  fs.rmSync(V1_DIR, { recursive: true, force: true });
  for (const r of ROOTS) {
    const base = git(r.wt, ['rev-parse', '--verify', `${r.base}^{commit}`]).toString().trim();
    const head = git(r.wt, ['rev-parse', 'HEAD']).toString().trim();
    const relPrefix = r.rel === '.' ? '' : `${r.rel}/`;
    // pre-v2 guard: base may carry the old lightweight ontology view (openllmwiki), but never the v2 dual-zone ontology
    let ontAtBase = null;
    try { ontAtBase = JSON.parse(git(r.wt, ['show', `${base}:${relPrefix}reports/derived/ontology/ontology.json`]).toString('utf8')); } catch { ontAtBase = null; }
    if (ontAtBase && (ontAtBase.truth_core || ontAtBase.source_withdrawal_index)) throw new Error(`${r.root_id}: base ${base} already has the v2 dual-zone ontology`);
    git(r.wt, ['merge-base', '--is-ancestor', base, head]);
    const listed = git(r.wt, ['ls-tree', '-r', '--name-only', '-z', base, '--', r.rel === '.' ? '.' : r.rel]).toString('utf8').split('\0').filter(Boolean);
    const keep = listed.filter((p) => p.startsWith(relPrefix) && V1_RE.test(p.slice(relPrefix.length)));
    if (!keep.length) throw new Error(`${r.root_id}: no v1 files at ${base}`);
    const out = git(r.wt, ['cat-file', '--batch'], Buffer.from(keep.map((p) => `${base}:${p}\n`).join(''), 'utf8'));
    let pos = 0, n = 0, bytes = 0;
    const files = [];
    for (const p of keep) {
      const nl = out.indexOf(0x0a, pos);
      const hdr = out.slice(pos, nl).toString('utf8').split(' ');
      if (hdr[1] !== 'blob') throw new Error(`bad cat-file header for ${p}: ${hdr.join(' ')}`);
      const size = +hdr[2];
      const content = out.slice(nl + 1, nl + 1 + size);
      pos = nl + 1 + size + 1;
      const rel = p.slice(relPrefix.length);
      writePureLf(`${V1_DIR}/${r.root_id}/${rel}`, content.toString('utf8'));
      files.push(rel); n++; bytes += size;
    }
    const wikiAbs = r.rel === '.' ? `${WT}/${r.wt}` : `${WT}/${r.wt}/${r.rel}`;
    let rawDirs = [`${wikiAbs}/raw`];
    let borrowed = null;
    if (!fs.existsSync(`${wikiAbs}/raw`)) {
      if (!r.raw_from) throw new Error(`${r.root_id}: raw/ missing and no raw_from`);
      const rf = r.raw_from.rel === '.' ? `${WT}/${r.raw_from.wt}` : `${WT}/${r.raw_from.wt}/${r.raw_from.rel}`;
      rawDirs = [`${rf}/raw`]; borrowed = `${WT}/${r.raw_from.wt}`;
    }
    roots.push({
      root_id: r.root_id, repo_slug: r.repo_slug, visibility: r.visibility, worktree_path: `${WT}/${r.wt}`, wiki_rel_root: r.rel, wiki_abs_root: wikiAbs,
      raw_dir_paths: rawDirs, raw_borrowed_from_worktree: borrowed, v1_base_sha: base, v21_head_sha: head,
      v1_snapshot_dir: `${V1_DIR}/${r.root_id}`, v1_file_count: n, v1_bytes: bytes, v22_compiled_dir: `${V22_DIR}/${r.root_id}`,
    });
  }
  writePureLf(MANIFEST_PATH, `${JSON.stringify({ schema: 'openllmwiki-v22-root-manifest/v1', root_count: roots.length, v1_definition: 'pre-v2 compiled wiki layer at v1_base_sha: conclusion|entity|synthesis/**/*.md + INDEX|index|README|STATUS.md; raw/ excluded (matches Phase 4B)', roots }, null, 2)}\n`);
  return roots;
}

/* ------------------------------------------------------------------- main */
function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) { console.log('Usage: node compile-v22.mjs [--src <wiki-dir> --out <out-dir>] [--snapshots] [--root <id>]'); return; }
  if (argv.includes('--src')) {
    const srcDir = path.resolve(argv[argv.indexOf('--src') + 1]);
    const outDir = path.resolve(argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : path.join(srcDir, 'reports/derived/v22-compiled'));
    const s = compileRoot({ root_id: path.basename(srcDir), repo_slug: path.basename(srcDir), visibility: 'public', wiki_abs_root: posix(srcDir), raw_dir_paths: [posix(path.join(srcDir, 'raw'))], v22_compiled_dir: posix(outDir) }, { write: true, outDir: posix(outDir) });
    console.log(JSON.stringify(s, null, 2));
    return;
  }
  if (argv.includes('--snapshots')) {
    const t0 = Date.now();
    const roots = buildSnapshotsAndManifest();
    console.log(`snapshots+manifest: ${roots.length} roots, ${roots.reduce((s, r) => s + r.v1_file_count, 0)} v1 files, ${Date.now() - t0} ms`);
    return;
  }
  if (!fs.existsSync(MANIFEST_PATH)) { console.error('root-manifest.json missing: run --snapshots first'); process.exit(2); }
  const man = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const only = argv.includes('--root') ? argv[argv.indexOf('--root') + 1] : null;
  const t0 = Date.now();
  const all = [];
  for (const e of man.roots) {
    if (only && e.root_id !== only) continue;
    const s = compileRoot(e);
    all.push(s);
    console.log(`${e.root_id}: cards=${s.cards} anchorMax=${s.anchor_tokens_est_max} raw≈${s.raw_tokens_est} atlas≈${s.atlas_tokens_est}/${s.atlas_cap_est} ptrs=${s.pointers} overrides=${s.conflict_override_files} hashes=${s.hash_parity}`);
  }
  console.log(`compiled ${all.length} roots in ${Date.now() - t0} ms`);
  if (argv.includes('--telemetry')) {
    const out = execFileSync(PYTHON, [`${HERE}/token-telemetry.py`], { encoding: 'utf8', maxBuffer: 1 << 26 });
    console.log(out.trim().split('\n').slice(-3).join('\n'));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
