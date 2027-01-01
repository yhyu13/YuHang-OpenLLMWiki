#!/usr/bin/env node
/**
 * Deterministic 0-LLM BM25 (`k = 4`, `~300` words per chunk) Raw-Corpus RAG Retriever
 * (`arm1_bm25_topk_raw_rag`)
 *
 * Indexes ONLY `raw/**` primary files per repository into ~300-effective-word overlapping
 * line-anchored chunks and retrieves top-4 chunks per MCQ question in a single deterministic
 * pass (`k1 = 1.5`, `b = 0.75`).
 *
 * Zero external dependencies; pure LF, UTF-8 without BOM.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

const ENGLISH_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'from', 'this', 'which', 'were', 'what',
  'when', 'while', 'into', 'under', 'across', 'only', 'both', 'after', 'than',
  'have', 'has', 'had', 'been', 'being', 'are', 'was', 'not', 'but', 'all',
  'any', 'can', 'will', 'just', 'should', 'now', 'also', 'between', 'each',
  'other', 'their', 'there', 'these', 'those', 'through', 'where', 'how', 'why',
  'following', 'statements', 'statement', 'best', 'describes', 'according',
  'project', 'projects', 'primary', 'documents', 'document', 'records', 'record'
]);

/**
 * Counts effective words across English/code tokens and CJK characters
 * (1 Latin/number token = 1 word; 1 CJK ideograph = 0.6 words, so ~500 CJK chars ≈ 300 words).
 */
export function countEffectiveWords(text) {
  const str = String(text || '');
  const latinMatches = str.match(/[A-Za-z0-9_.-]+/g);
  const cjkMatches = str.match(/[\u4e00-\u9fff]/g);
  const latinCount = latinMatches ? latinMatches.length : 0;
  const cjkCount = cjkMatches ? cjkMatches.length * 0.6 : 0;
  return Math.max(1, Math.round(latinCount + cjkCount));
}

export function tokenizeBM25(text) {
  const raw = String(text || '');
  // Split camelCase before lowercasing so `thinkingDepth` -> `thinkingDepth thinking depth`
  const expanded = raw.replace(/([a-z])([A-Z])/g, '$1 $2 $1$2');
  const lower = expanded.toLowerCase();
  const tokens = [];

  // Extract alphanumeric/identifier tokens (including decimals/hyphens and split sub-parts)
  const wordRe = /[a-z0-9_]+(?:[.-][a-z0-9_]+)*/g;
  let m;
  while ((m = wordRe.exec(lower)) !== null) {
    const full = m[0];
    if (full.length >= 2 && !ENGLISH_STOPWORDS.has(full)) {
      tokens.push(full);
    }
    if (full.includes('-') || full.includes('.') || full.includes('_')) {
      for (const part of full.split(/[._-]+/)) {
        if (part.length >= 2 && !ENGLISH_STOPWORDS.has(part)) {
          tokens.push(part);
        }
      }
    }
  }

  // Extract CJK character unigrams & bigrams for mixed-language matching
  const cjkSeqRe = /[\u4e00-\u9fff]+/g;
  while ((m = cjkSeqRe.exec(lower)) !== null) {
    const seq = m[0];
    for (let i = 0; i < seq.length; i++) {
      tokens.push(seq[i]);
      if (i + 1 < seq.length) tokens.push(seq.slice(i, i + 2));
    }
  }

  return tokens;
}

function listRawFilesForRepo(repoEntry) {
  const v2Dir = path.resolve(repoEntry.v2_dir);
  const results = [];
  const seen = new Set();

  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (ent.name === '.git' || ent.name === 'node_modules') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        const rel = path.relative(v2Dir, full).replace(/\\/g, '/');
        if ((rel.startsWith('raw/') || rel.includes('/raw/')) && !seen.has(rel)) {
          seen.add(rel);
          results.push({ fullPath: full, relPath: rel });
        }
      }
    }
  };

  for (const rootRel of repoEntry.wiki_roots || ['.']) {
    const rootDir = rootRel === '.' ? v2Dir : path.join(v2Dir, rootRel);
    walk(path.join(rootDir, 'raw'));
  }
  results.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return results;
}

export function chunkTextByTargetWords(text, relPath, { targetWords = 300, overlapWords = 50 } = {}) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = clean.split('\n');
  if (rawLines.length === 0) return [];

  // Expand any ultra-long single line (e.g., compact JSON) into ~60-word segments with the same line number
  const segments = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    const lineNo = idx + 1;
    const lineText = rawLines[idx];
    if (!lineText.trim()) continue;
    const w = countEffectiveWords(lineText);
    if (w <= targetWords) {
      segments.push({ lineNo, text: lineText, words: w });
    } else {
      const tokens = lineText.split(/(\s+)/);
      let buf = '';
      let bufW = 0;
      for (const tok of tokens) {
        const tw = tok.trim() ? countEffectiveWords(tok) : 0;
        if (bufW + tw > Math.floor(targetWords * 0.8) && buf.trim()) {
          segments.push({ lineNo, text: buf.trim(), words: Math.max(1, bufW) });
          buf = tok;
          bufW = tw;
        } else {
          buf += tok;
          bufW += tw;
        }
      }
      if (buf.trim()) {
        segments.push({ lineNo, text: buf.trim(), words: Math.max(1, bufW) });
      }
    }
  }

  if (segments.length === 0) return [];

  const chunks = [];
  let startIdx = 0;
  let seq = 1;

  while (startIdx < segments.length) {
    let wordSum = 0;
    let endIdx = startIdx;
    while (endIdx < segments.length) {
      const nextW = segments[endIdx].words;
      if (endIdx > startIdx && wordSum + nextW > targetWords * 1.15 && wordSum >= targetWords * 0.6) {
        break;
      }
      wordSum += nextW;
      endIdx++;
      if (wordSum >= targetWords) break;
    }

    const slice = segments.slice(startIdx, endIdx);
    const chunkText = slice.map((s) => s.text).join('\n');
    const startLine = slice[0].lineNo;
    const endLine = slice[slice.length - 1].lineNo;
    const effWords = countEffectiveWords(chunkText);

    chunks.push({
      chunk_id: `${relPath}#L${startLine}-L${endLine}@c${seq}`,
      file: relPath,
      line_range: `L${startLine}-L${endLine}`,
      word_count: effWords,
      text: chunkText,
      tokens: tokenizeBM25(`${relPath} ${chunkText}`),
    });
    seq++;

    if (endIdx >= segments.length) break;

    // Step backward from endIdx to retain ~overlapWords
    let backWords = 0;
    let nextStart = endIdx;
    while (nextStart > startIdx + 1 && backWords + segments[nextStart - 1].words <= overlapWords) {
      nextStart--;
      backWords += segments[nextStart].words;
    }
    startIdx = Math.max(startIdx + 1, nextStart);
  }

  return chunks;
}

export function buildRepoChunkIndex(repoEntry, { targetWords = 300, overlapWords = 50 } = {}) {
  const rawFiles = listRawFilesForRepo(repoEntry);
  const allChunks = [];
  for (const rf of rawFiles) {
    const content = fs.readFileSync(rf.fullPath, 'utf8');
    const fileChunks = chunkTextByTargetWords(content, rf.relPath, { targetWords, overlapWords });
    allChunks.push(...fileChunks);
  }
  return {
    repo: repoEntry.repo,
    raw_file_count: rawFiles.length,
    chunk_count: allChunks.length,
    chunks: allChunks,
  };
}

export function retrieveTopKBM25(chunks, queryText, { topK = 4, k1 = 1.5, b = 0.75 } = {}) {
  if (!chunks || chunks.length === 0) return [];
  const qTokens = tokenizeBM25(queryText);
  const uniqueQ = [...new Set(qTokens)];
  const qTf = new Map();
  for (const qt of qTokens) qTf.set(qt, (qTf.get(qt) || 0) + 1);

  const N = chunks.length;
  const avgdl = chunks.reduce((acc, c) => acc + Math.max(1, c.tokens.length), 0) / N;

  const df = new Map();
  for (const qt of uniqueQ) {
    let n = 0;
    for (const c of chunks) {
      if (c._tokenSet ? c._tokenSet.has(qt) : c.tokens.includes(qt)) n++;
    }
    df.set(qt, n);
  }

  const scored = chunks.map((c) => {
    const dl = Math.max(1, c.tokens.length);
    if (!c._tfMap) {
      const m = new Map();
      for (const t of c.tokens) m.set(t, (m.get(t) || 0) + 1);
      c._tfMap = m;
    }
    let score = 0;
    for (const qt of uniqueQ) {
      const tf = c._tfMap.get(qt) || 0;
      if (tf === 0) continue;
      const nq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      const qWeight = 1 + Math.log(qTf.get(qt) || 1);
      score += qWeight * idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgdl))));
    }
    return {
      chunk_id: c.chunk_id,
      file: c.file,
      line_range: c.line_range,
      word_count: c.word_count,
      bm25_score: Number(score.toFixed(6)),
      text: c.text,
    };
  });

  scored.sort((a, bItem) => bItem.bm25_score - a.bm25_score || a.chunk_id.localeCompare(bItem.chunk_id));
  return scored.slice(0, topK);
}

export function buildBM25RagBundle({
  questions,
  reposManifest,
  topK = 4,
  targetWords = 300,
  overlapWords = 50,
}) {
  const repoMap = new Map();
  for (const r of reposManifest.repos) {
    repoMap.set(r.repo, r);
  }

  const indexCache = new Map();
  const repoStats = {};

  const items = questions.map((q) => {
    const repoEntry = repoMap.get(q.repo);
    if (!repoEntry) {
      throw new Error(`Repository "${q.repo}" for question "${q.id}" not found in repos manifest`);
    }
    if (!indexCache.has(q.repo)) {
      const idx = buildRepoChunkIndex(repoEntry, { targetWords, overlapWords });
      for (const c of idx.chunks) c._tokenSet = new Set(c.tokens);
      indexCache.set(q.repo, idx);
      repoStats[q.repo] = {
        raw_file_count: idx.raw_file_count,
        chunk_count: idx.chunk_count,
        mean_chunk_words:
          idx.chunk_count > 0
            ? Number((idx.chunks.reduce((s, c) => s + c.word_count, 0) / idx.chunk_count).toFixed(1))
            : 0,
      };
    }

    const idx = indexCache.get(q.repo);
    const fullQuery = [q.prompt, q.options.A, q.options.B, q.options.C, q.options.D].join('\n');
    const retrieved = retrieveTopKBM25(idx.chunks, fullQuery, { topK });

    return {
      id: q.id,
      subset: q.subset,
      repo: q.repo,
      prompt: q.prompt,
      options: q.options,
      retrieved_chunks: retrieved,
    };
  });

  return {
    schema: 'openllmwiki-mcq-bm25-raw-rag/v1',
    arm: 'arm1_bm25_topk_raw_rag',
    retriever: {
      algorithm: 'Okapi BM25 (0-LLM deterministic single-pass)',
      k1: 1.5,
      b: 0.75,
      top_k: topK,
      target_chunk_words: targetWords,
      overlap_words: overlapWords,
      corpus_scope: 'raw/** primary documents only (0 wiki cards, 0 ontology, 0 debates)',
    },
    question_count: items.length,
    repo_index_stats: repoStats,
    questions: items,
  };
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcq-bm25-selftest-'));
  try {
    const rawDir = path.join(tmp, 'raw');
    fs.mkdirSync(rawDir, { recursive: true });
    const filler = Array.from({ length: 280 }, (_, i) => `token${i}`).join(' ');
    fs.writeFileSync(
      path.join(rawDir, 'alpha.md'),
      `# Alpha Experiment\n${filler}\nExact measurement: Scaffold-GS achieves 10-20x compression and 87.3% backtest score.\n${filler}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(rawDir, 'beta.md'),
      `# Beta Log\n${filler}\nUnrelated networking notes about packet queuing.\n`,
      'utf8'
    );

    const bundle = buildBM25RagBundle({
      questions: [
        {
          id: 'MCQ-P01',
          subset: 'public',
          repo: 'yuhang-openllmwiki',
          prompt: 'Which compression measurement was recorded for Scaffold-GS?',
          options: {
            A: 'Scaffold-GS achieves 10-20x compression and 87.3% backtest score.',
            B: 'Scaffold-GS achieves 2x compression.',
            C: 'Scaffold-GS achieves 50x compression.',
            D: 'Scaffold-GS achieves 100x compression.',
          },
        },
      ],
      reposManifest: {
        repos: [{ repo: 'yuhang-openllmwiki', subset: 'public', v2_dir: tmp, wiki_roots: ['.'] }],
      },
      topK: 4,
      targetWords: 300,
      overlapWords: 50,
    });

    const top = bundle.questions[0].retrieved_chunks;
    if (top.length === 0 || top.length > 4) {
      throw new Error(`Expected 1..4 retrieved chunks, got ${top.length}`);
    }
    if (!top[0].text.includes('87.3%')) {
      throw new Error('Top-1 BM25 chunk failed to retrieve target primary evidence');
    }
    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          mode: 'self-test',
          retrieved_count: top.length,
          top1_chunk_id: top[0].chunk_id,
          top1_words: top[0].word_count,
        },
        null,
        2
      )
    );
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
  let manifestPath = null;
  let outPath = null;
  let topK = 4;
  let targetWords = 300;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--questions' && args[i + 1]) questionsPath = path.resolve(args[++i]);
    else if (args[i] === '--repos-manifest' && args[i + 1]) manifestPath = path.resolve(args[++i]);
    else if (args[i] === '--out' && args[i + 1]) outPath = path.resolve(args[++i]);
    else if (args[i] === '--top-k' && args[i + 1]) topK = Number(args[++i]);
    else if (args[i] === '--target-words' && args[i + 1]) targetWords = Number(args[++i]);
  }

  if (!questionsPath || !manifestPath || !outPath) {
    throw new Error(
      'Usage: node bm25-raw-rag.mjs --questions <questions-only.json> --repos-manifest <repos.json> --out <r1-bm25-raw-rag.json> | --self-test'
    );
  }

  const questions = JSON.parse(fs.readFileSync(questionsPath, 'utf8'));
  const reposManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const bundle = buildBM25RagBundle({ questions, reposManifest, topK, targetWords });
  const jsonText = JSON.stringify(bundle, null, 2) + '\n';
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(jsonText, 'utf8'));
  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        out: outPath,
        questions: bundle.question_count,
        repo_index_stats: bundle.repo_index_stats,
      },
      null,
      2
    )
  );
}

if (path.resolve(process.argv[1] || '') === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`[BM25-RAW-RAG FAIL] ${err.message}`);
    process.exit(1);
  }
}
