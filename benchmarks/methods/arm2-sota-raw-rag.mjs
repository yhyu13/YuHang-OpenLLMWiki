/**
 * Arm 2: Direct Raw-Corpus RAG (`sota_raw_rag`, Lewis et al., NeurIPS 2020)
 * Stateless BM25/TF-IDF chunk retrieval directly over immutable `raw/**` documents.
 * Zero compiled wiki cards, zero debate receipts, zero ontology graph.
 */

import fs from 'node:fs';
import path from 'node:path';
import { copyDirFiltered, ensureCleanDir, listFilesRec, writeManifest } from './common.mjs';

export function describeMethod() {
  return {
    id: 'arm2-sota-raw-rag',
    arm: 'sota_raw_rag',
    label: 'Arm 2: Direct Raw-Corpus RAG (Lewis et al., 2020)',
    category: 'external_baseline',
    citation: 'Lewis et al., Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (NeurIPS 2020)',
    summary:
      'Indexes only raw/** into overlapping line-anchored chunks and retrieves top-k passages via BM25 without compiled wiki cards, debate adjudication, or dependency graphs.',
    components: {
      kb_cards: false,
      three_seat_tribunal: false,
      dual_zone_split: false,
      compiled_ontology_graph: false,
      query_time_debate: false,
    },
    query_cost_multiplier: 1,
    prompt_contract:
      'Retrieve top-k line-anchored chunks from raw/** via BM25 (rag-chunks.json). Answer strictly from retrieved raw spans; report [] for reported_card_statuses because no curated conclusion cards exist.',
  };
}

export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_\u4e00-\u9fff.-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export function buildChunksFromRawDir(rawDir, { chunkSize = 24, overlap = 6 } = {}) {
  const files = listFilesRec(rawDir);
  const chunks = [];
  const step = Math.max(1, chunkSize - overlap);

  for (const fullPath of files) {
    const rel = path.relative(path.dirname(rawDir), fullPath).replace(/\\/g, '/');
    const lines = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    if (lines.length === 0) continue;

    for (let start = 0; start < lines.length; start += step) {
      const end = Math.min(lines.length, start + chunkSize);
      const text = lines.slice(start, end).join('\n').trim();
      if (!text) continue;
      const startLine = start + 1;
      const endLine = end;
      chunks.push({
        chunk_id: `${rel}#L${startLine}-L${endLine}`,
        source_span: `${rel}#L${startLine}-L${endLine}`,
        start_line: startLine,
        end_line: endLine,
        text,
        tokens: tokenize(text),
      });
      if (end >= lines.length) break;
    }
  }
  return chunks;
}

export function retrieveChunks({ workspaceDir, query, topK = 5, k1 = 1.5, b = 0.75 }) {
  const indexPath = path.join(path.resolve(workspaceDir), 'rag-chunks.json');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Missing rag-chunks.json in ${workspaceDir}`);
  }
  const indexDoc = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const chunks = indexDoc.chunks || [];
  if (chunks.length === 0) return [];

  const qTokens = tokenize(query);
  const N = chunks.length;
  const avgdl =
    chunks.reduce((sum, c) => sum + (c.tokens ? c.tokens.length : 0), 0) / Math.max(1, N);

  const df = new Map();
  for (const qt of new Set(qTokens)) {
    let count = 0;
    for (const c of chunks) {
      if ((c.tokens || []).includes(qt)) count += 1;
    }
    df.set(qt, count);
  }

  const scored = chunks.map((c) => {
    const docTokens = c.tokens || [];
    const dl = docTokens.length || 1;
    const tfMap = new Map();
    for (const t of docTokens) tfMap.set(t, (tfMap.get(t) || 0) + 1);

    let score = 0;
    for (const qt of qTokens) {
      const tf = tfMap.get(qt) || 0;
      if (tf === 0) continue;
      const nq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgdl))));
    }
    return {
      chunk_id: c.chunk_id,
      source_span: c.source_span,
      score: Number(score.toFixed(6)),
      text: c.text,
    };
  });

  scored.sort((a, bItem) => bItem.score - a.score || a.chunk_id.localeCompare(bItem.chunk_id));
  return scored.slice(0, topK);
}

export function buildWorkspace({ srcDir, outDir, chunkSize = 24, overlap = 6 }) {
  if (!srcDir || !outDir) throw new Error('arm2-sota-raw-rag: srcDir and outDir are required');
  const resolvedSrc = path.resolve(srcDir);
  const resolvedOut = ensureCleanDir(outDir);
  const meta = describeMethod();

  const rawOut = path.join(resolvedOut, 'raw');
  const rawCount = copyDirFiltered(path.join(resolvedSrc, 'raw'), rawOut);
  const chunks = buildChunksFromRawDir(rawOut, { chunkSize, overlap });

  fs.writeFileSync(
    path.join(resolvedOut, 'rag-chunks.json'),
    JSON.stringify(
      {
        schema: 'sota-raw-rag/bm25-chunks/v1',
        chunk_size_lines: chunkSize,
        overlap_lines: overlap,
        total_chunks: chunks.length,
        chunks,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  fs.writeFileSync(
    path.join(resolvedOut, 'README.md'),
    `# Arm 2: Direct Raw-Corpus RAG Sandbox\n\nContains raw/** (${rawCount} files) indexed into ${chunks.length} line-anchored BM25 chunks (rag-chunks.json). No compiled wiki cards exist.\n`,
    'utf8',
  );

  const manifest = {
    method: meta.id,
    arm: meta.arm,
    srcDir: resolvedSrc,
    outDir: resolvedOut,
    counts: {
      raw_files: rawCount,
      rag_chunks: chunks.length,
      conclusion_cards: 0,
      debate_receipts: 0,
      ontology_compiled: false,
    },
  };
  writeManifest(resolvedOut, manifest);
  return manifest;
}
