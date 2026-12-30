/**
 * Shared deterministic workspace-transformation & YAML-frontmatter helpers
 * for OpenLLMWiki v2.1 benchmark baselines and leave-one-out ablations.
 * Zero npm dependencies, Node.js v22+ ESM, UTF-8 without BOM.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWikiLint } from '../../bin/wiki-lint.mjs';
import {
  buildOntologyModel,
  emitRdfArtifacts,
  renderHtml,
} from '../../skills/wiki-visualize/scripts/generate-ontology.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '../..');

export function ensureCleanDir(dirPath) {
  const resolved = path.resolve(dirPath);
  fs.rmSync(resolved, { recursive: true, force: true });
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

export function copyFileSafe(srcFile, dstFile) {
  if (!fs.existsSync(srcFile)) return false;
  fs.mkdirSync(path.dirname(dstFile), { recursive: true });
  fs.copyFileSync(srcFile, dstFile);
  return true;
}

export function copyDirFiltered(srcDir, dstDir, { exclude = null } = {}) {
  if (!fs.existsSync(srcDir)) return 0;
  let count = 0;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (exclude && exclude(entry.name, srcPath, entry.isDirectory())) continue;
    if (entry.isDirectory()) {
      count += copyDirFiltered(srcPath, dstPath, { exclude });
    } else {
      fs.copyFileSync(srcPath, dstPath);
      count += 1;
    }
  }
  return count;
}

export function listFilesRec(dir, pred = null) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.worktrees') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRec(full, pred));
    else if (!pred || pred(full)) out.push(full);
  }
  return out.sort();
}

export function splitFrontmatterAndBody(content) {
  const clean = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = clean.match(/^---\n([\s\S]*?)\n---(\n[\s\S]*)?$/);
  if (!m) {
    return { blocks: [], body: clean, hasFrontmatter: false };
  }
  const yamlLines = m[1].split('\n');
  const blocks = [];
  for (const line of yamlLines) {
    const topMatch = line.match(/^([A-Za-z0-9_.-]+):(.*)$/);
    if (topMatch && !line.startsWith(' ') && !line.startsWith('\t')) {
      blocks.push({
        key: topMatch[1].trim(),
        lines: [line],
      });
    } else if (blocks.length > 0) {
      blocks[blocks.length - 1].lines.push(line);
    }
  }
  return {
    blocks,
    body: m[2] ?? '\n',
    hasFrontmatter: true,
  };
}

export function serializeFrontmatterAndBody(blocks, body) {
  const yamlText = blocks.flatMap((b) => b.lines).join('\n');
  const cleanBody = String(body ?? '\n').replace(/^\uFEFF/, '');
  return `---\n${yamlText}\n---${cleanBody.startsWith('\n') ? cleanBody : '\n' + cleanBody}`;
}

export function getScalarValue(blocks, key) {
  const blk = blocks.find((b) => b.key === key);
  if (!blk || blk.lines.length === 0) return null;
  const first = blk.lines[0];
  const idx = first.indexOf(':');
  if (idx === -1) return null;
  return first
    .slice(idx + 1)
    .trim()
    .replace(/^["']|["']$/g, '');
}

export function setScalarBlock(blocks, key, value) {
  const line = `${key}: ${value}`;
  const idx = blocks.findIndex((b) => b.key === key);
  if (idx >= 0) {
    blocks[idx] = { key, lines: [line] };
  } else {
    blocks.push({ key, lines: [line] });
  }
}

export function removeKeys(blocks, keysToRemove) {
  const drop = new Set(keysToRemove);
  return blocks.filter((b) => !drop.has(b.key));
}

export function filterListBlockItems(blocks, key, dropIdSet) {
  const idx = blocks.findIndex((b) => b.key === key);
  if (idx === -1) return blocks;
  const blk = blocks[idx];
  if (blk.lines.length <= 1) {
    const raw = blk.lines[0].slice(blk.lines[0].indexOf(':') + 1).trim();
    for (const id of dropIdSet) {
      if (raw.includes(id)) {
        return blocks.filter((_, i) => i !== idx);
      }
    }
    return blocks;
  }
  const kept = [blk.lines[0]];
  for (let i = 1; i < blk.lines.length; i++) {
    const itemLine = blk.lines[i];
    const hit = [...dropIdSet].some((id) => itemLine.includes(id));
    if (!hit) kept.push(itemLine);
  }
  if (kept.length <= 1) {
    return blocks.filter((_, i) => i !== idx);
  }
  const out = [...blocks];
  out[idx] = { key, lines: kept };
  return out;
}

export function isSplitChildFilename(filename) {
  return /--(refuted|agnostic)\.md$/i.test(filename);
}

export function writeManifest(outDir, manifest) {
  const outPath = path.join(outDir, 'method-manifest.json');
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return outPath;
}

export function compileOntologyIntoOutDir(outDir, { strictV2 = true } = {}) {
  const model = buildOntologyModel(outDir, { strictV2 });
  const lintResult = runWikiLint(outDir, { checkGitRaw: false, strictV2 });
  const ontoDir = path.join(outDir, 'reports', 'derived', 'ontology');
  const rdfDir = path.join(ontoDir, 'rdf');
  fs.mkdirSync(ontoDir, { recursive: true });
  fs.writeFileSync(
    path.join(ontoDir, 'ontology.json'),
    JSON.stringify(model, null, 2) + '\n',
    'utf8',
  );
  fs.writeFileSync(path.join(ontoDir, 'index.html'), renderHtml(model), 'utf8');
  emitRdfArtifacts(model, lintResult, rdfDir);
  return { model, lintResult, ontoDir };
}

export function copyEngineRuntime(srcDir, outDir, { includeTribunal = true, includeVisualize = true } = {}) {
  const binSrc = fs.existsSync(path.join(srcDir, 'bin'))
    ? path.join(srcDir, 'bin')
    : path.join(REPO_ROOT, 'bin');
  copyDirFiltered(binSrc, path.join(outDir, 'bin'));

  if (includeVisualize) {
    const visSrc = fs.existsSync(path.join(srcDir, 'skills', 'wiki-visualize'))
      ? path.join(srcDir, 'skills', 'wiki-visualize')
      : path.join(REPO_ROOT, 'skills', 'wiki-visualize');
    copyDirFiltered(visSrc, path.join(outDir, 'skills', 'wiki-visualize'));
  }

  if (includeTribunal) {
    const tribSrc = fs.existsSync(path.join(srcDir, 'skills', 'wiki-debate-tribunal'))
      ? path.join(srcDir, 'skills', 'wiki-debate-tribunal')
      : path.join(REPO_ROOT, 'skills', 'wiki-debate-tribunal');
    copyDirFiltered(tribSrc, path.join(outDir, 'skills', 'wiki-debate-tribunal'));
  }
}
