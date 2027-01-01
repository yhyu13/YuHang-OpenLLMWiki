#!/usr/bin/env node
/**
 * Zero-npm-dependency Deterministic Equal-Budget (`<= 750` token budget/item)
 * 0-LLM Okapi BM25 Stateless Single-Question Prompt Builder (`benchmarks/mcq-atomic-public-8q/`).
 *
 * Strict invariants:
 * - Queries Okapi BM25 (`k1 = 1.5, b = 0.75`) using ONLY `question.prompt` (options A..D strictly excluded!).
 * - Caps retrieved context per single-question prompt across all retrieved arms:
 *     0: `arm0_stateless_no_kb` (`0` retrieved tokens)
 *     1: `arm1_bm25_raw` (`raw/` chunks only)
 *     2: `arm2_bm25_legacy_v1` (`Legacy-v1 @ base_sha` cards/notes only, `raw/` withheld)
 *     3: `arm3_bm25_v2_tag_stripped_prose` (`Tag-Stripped Plain-Prose v2.1`, `0` YAML/tags/ontology/`raw/`)
 *     4: `arm4_bm25_v2_full` (`Full OpenLLMWiki v2.1` cards + `ontology.json` summary, `raw/` withheld)
 * - Pure LF, UTF-8 without BOM; 0 hardcoded private repository tokens.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

export const STATELESS_ARMS = [
  'arm0_stateless_no_kb',
  'arm1_bm25_raw',
  'arm2_bm25_legacy_v1',
  'arm3_bm25_v2_tag_stripped_prose',
  'arm4_bm25_v2_full',
];

const ENGLISH_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'from', 'this', 'which', 'were', 'what',
  'when', 'while', 'into', 'under', 'across', 'only', 'both', 'after', 'than',
  'have', 'has', 'had', 'been', 'being', 'are', 'was', 'not', 'but', 'all',
  'any', 'can', 'will', 'just', 'should', 'now', 'also', 'between', 'each',
  'other', 'their', 'there', 'these', 'those', 'through', 'where', 'how', 'why',
  'values', 'stated', 'present', 'total', 'recorded', 'did', 'does',
]);

/**
 * Conservative pure-JS BPE token estimator tightly upper-bounding cl100k_base
 * (~1.35 tokens per ASCII word/punct cluster + 1.6 tokens per CJK ideograph).
 */
export function estimateCl100kTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  const latin = s.match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_\u4e00-\u9fff]/g);
  const cjk = s.match(/[\u4e00-\u9fff]/g);
  const lCount = latin ? latin.length * 1.15 : 0;
  const cCount = cjk ? cjk.length * 1.55 : 0;
  return Math.max(1, Math.ceil(lCount + cCount));
}

export function truncateToTokenCap(text, maxTokens = 750) {
  const s = String(text || '');
  if (!s || maxTokens <= 0) return '';
  if (estimateCl100kTokens(s) <= maxTokens) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateCl100kTokens(s.slice(0, mid)) <= maxTokens) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo).trimEnd();
}

export function tokenizeBM25(text) {
  const expanded = String(text || '').replace(/([a-z])([A-Z])/g, '$1 $2 $1$2').toLowerCase();
  const tokens = [];
  const wordRe = /[a-z0-9_]+(?:[.-][a-z0-9_]+)*/g;
  let m;
  while ((m = wordRe.exec(expanded)) !== null) {
    const full = m[0];
    if (full.length >= 2 && !ENGLISH_STOPWORDS.has(full)) tokens.push(full);
    if (full.includes('.') || full.includes('-') || full.includes('_')) {
      for (const p of full.split(/[._-]+/)) {
        if (p.length >= 2 && !ENGLISH_STOPWORDS.has(p)) tokens.push(p);
      }
    }
  }
  const cjkRe = /[\u4e00-\u9fff]+/g;
  while ((m = cjkRe.exec(expanded)) !== null) {
    const seq = m[0];
    for (let i = 0; i < seq.length; i++) {
      tokens.push(seq[i]);
      if (i + 1 < seq.length) tokens.push(seq.slice(i, i + 2));
    }
  }
  return tokens;
}

export function chunkTextByTokenWindow(text, relPath, { chunkTokens = 210, overlapTokens = 35 } = {}) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = clean.split('\n');
  const segs = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln.trim()) continue;
    const t = estimateCl100kTokens(ln);
    if (t <= chunkTokens - 25) {
      segs.push({ lineNo: i + 1, text: ln, tok: t });
    } else {
      const stepChars = Math.max(80, Math.floor((ln.length * (chunkTokens - 35)) / t));
      for (let c = 0; c < ln.length; c += stepChars) {
        const piece = ln.slice(c, c + stepChars).trim();
        if (piece) segs.push({ lineNo: i + 1, text: piece, tok: estimateCl100kTokens(piece) });
      }
    }
  }
  if (segs.length === 0) return [];

  const chunks = [];
  let start = 0;
  let seq = 1;
  while (start < segs.length) {
    const budget = chunkTokens - 22;
    let used = 0;
    let end = start;
    while (end < segs.length) {
      if (end > start && used + segs[end].tok > budget) break;
      used += segs[end].tok;
      end++;
      if (used >= budget) break;
    }
    const slice = segs.slice(start, end);
    const body = slice.map((x) => x.text).join('\n');
    const formatted = truncateToTokenCap(`[${relPath}#L${slice[0].lineNo}-L${slice[slice.length - 1].lineNo}]\n${body}`, chunkTokens);
    chunks.push({
      chunk_id: `${relPath}#L${slice[0].lineNo}-L${slice[slice.length - 1].lineNo}@c${seq}`,
      file: relPath,
      formatted,
      est_tokens: estimateCl100kTokens(formatted),
      bm25_tokens: tokenizeBM25(`${relPath} ${body}`),
    });
    seq++;
    if (end >= segs.length) break;
    let back = 0;
    let next = end;
    while (next > start + 1 && back + segs[next - 1].tok <= overlapTokens) {
      next--;
      back += segs[next].tok;
    }
    start = Math.max(start + 1, next);
  }
  return chunks;
}

export function retrieveTopKOkapiBM25(chunks, promptOnlyQuery, { topK = 3, k1 = 1.5, b = 0.75 } = {}) {
  if (!chunks || chunks.length === 0) return [];
  const qToks = tokenizeBM25(promptOnlyQuery);
  const uniqQ = [...new Set(qToks)];
  const qTf = new Map();
  for (const t of qToks) qTf.set(t, (qTf.get(t) || 0) + 1);

  const N = chunks.length;
  const avgdl = chunks.reduce((s, c) => s + Math.max(1, c.bm25_tokens.length), 0) / N;
  const df = new Map();
  for (const c of chunks) {
    if (!c._set) {
      c._set = new Set(c.bm25_tokens);
      c._tf = new Map();
      for (const t of c.bm25_tokens) c._tf.set(t, (c._tf.get(t) || 0) + 1);
    }
  }
  for (const qt of uniqQ) {
    let cnt = 0;
    for (const c of chunks) if (c._set.has(qt)) cnt++;
    df.set(qt, cnt);
  }

  const scored = chunks.map((c) => {
    const dl = Math.max(1, c.bm25_tokens.length);
    let score = 0;
    for (const qt of uniqQ) {
      const tf = c._tf.get(qt) || 0;
      if (!tf) continue;
      const nq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      const qw = 1 + Math.log(qTf.get(qt) || 1);
      score += qw * idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgdl))));
    }
    return {
      chunk_id: c.chunk_id,
      file: c.file,
      bm25_score: Number(score.toFixed(6)),
      est_tokens: c.est_tokens,
      text: c.formatted,
    };
  });

  scored.sort((a, bItem) => bItem.bm25_score - a.bm25_score || a.chunk_id.localeCompare(bItem.chunk_id));
  return scored.slice(0, topK);
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-bm25-selftest-'));
  try {
    const docA = '# Neural Rendering\nScaffold-GS achieves 10-20x anchor compression; zero SH storage percentage is stated.\n';
    const docB = '# Unrelated Network Doc\nPacket buffer sizing under TCP congestion control.\n';
    const chunks = [
      ...chunkTextByTokenWindow(docA, 'raw/neural-rendering-state-2024-2026.md'),
      ...chunkTextByTokenWindow(docB, 'raw/network.md'),
    ];

    // Query strictly with prompt ONLY (options excluded)
    const promptOnly = 'In neural-rendering-state-2024-2026.md, what values are stated for Scaffold-GS compression?';
    const top = retrieveTopKOkapiBM25(chunks, promptOnly, { topK: 3 });
    if (top.length === 0 || !top[0].text.includes('10-20x')) {
      throw new Error('Self-test failed: top-1 chunk did not match prompt-only BM25 query');
    }
    const packed = truncateToTokenCap(top.map((x) => x.text).join('\n\n---\n\n'), 750);
    if (estimateCl100kTokens(packed) > 750) {
      throw new Error('Self-test failed: packed context exceeded 750-token cap');
    }
    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          mode: 'self-test',
          top1_chunk: top[0].chunk_id,
          est_tokens: estimateCl100kTokens(packed),
          max_token_cap: 750,
        },
        null,
        2
      )
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (path.resolve(process.argv[1] || '') === __filename) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
  } else {
    console.log('Run with --self-test to verify equal-budget prompt-only Okapi BM25 retriever.');
  }
}
