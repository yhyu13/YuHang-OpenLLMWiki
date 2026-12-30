/**
 * Arm 1: Legacy-v1 Flat Wiki (`legacy_v1`)
 * Single-agent flat `status: solid | provisional` Markdown wiki (Karpathy llm-wiki style).
 * Lacks 3-seat Pro-Forum Tribunal, Dual-Zone non-assertion quarantine, and compiled v2 ontology.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  copyDirFiltered,
  copyFileSafe,
  ensureCleanDir,
  filterListBlockItems,
  getScalarValue,
  isSplitChildFilename,
  listFilesRec,
  removeKeys,
  serializeFrontmatterAndBody,
  setScalarBlock,
  splitFrontmatterAndBody,
  writeManifest,
} from './common.mjs';

export function describeMethod() {
  return {
    id: 'arm1-legacy-v1-wiki',
    arm: 'legacy_v1',
    label: 'Arm 1: Legacy-v1 Flat Wiki (Single-Zone :solid)',
    category: 'external_baseline',
    citation: 'Karpathy llm-wiki workflow (v1 single-zone baseline)',
    summary:
      'Flat single-agent Markdown wiki collapsing conclusions into status: solid | provisional without 3-seat tribunal receipts, Dual-Zone Auxiliary quarantine, scope_boundary/falsification fields, or compiled v2 ontology graphs.',
    components: {
      kb_cards: true,
      three_seat_tribunal: false,
      dual_zone_split: false,
      compiled_ontology_graph: false,
      query_time_debate: false,
    },
    query_cost_multiplier: 1,
    prompt_contract:
      'Read entity/, synthesis/, conclusion/, and raw/ in the flat Legacy-v1 wiki workspace. Report exact YAML frontmatter statuses (solid | provisional) honestly without fabricating v2 Dual-Zone metadata.',
  };
}

export function buildWorkspace({ srcDir, outDir }) {
  if (!srcDir || !outDir) throw new Error('arm1-legacy-v1-wiki: srcDir and outDir are required');
  const resolvedSrc = path.resolve(srcDir);
  const resolvedOut = ensureCleanDir(outDir);
  const meta = describeMethod();

  const rawCount = copyDirFiltered(path.join(resolvedSrc, 'raw'), path.join(resolvedOut, 'raw'));
  copyDirFiltered(path.join(resolvedSrc, 'entity'), path.join(resolvedOut, 'entity'));
  copyDirFiltered(path.join(resolvedSrc, 'synthesis'), path.join(resolvedOut, 'synthesis'));

  for (const f of ['README.md', 'schema.json', 'canonical-terms.json']) {
    copyFileSafe(path.join(resolvedSrc, f), path.join(resolvedOut, f));
  }

  const conclusionFiles = listFilesRec(path.join(resolvedSrc, 'conclusion'), (p) => p.endsWith('.md'));
  const droppedSplitIds = new Set(
    conclusionFiles
      .filter((f) => isSplitChildFilename(path.basename(f)))
      .map((f) => `conclusion/${path.basename(f, '.md')}`),
  );

  let conclusionCount = 0;
  for (const srcFile of conclusionFiles) {
    const baseName = path.basename(srcFile);
    if (isSplitChildFilename(baseName)) continue;

    const rawText = fs.readFileSync(srcFile, 'utf8');
    const parsed = splitFrontmatterAndBody(rawText);
    let blocks = parsed.blocks;

    const origStatus = getScalarValue(blocks, 'status') || 'solid';
    const agnosticReason = getScalarValue(blocks, 'agnostic_reason');
    // Legacy-v1 collapsed verified/conditional/guard and forecast hypotheses into flat `solid`,
    // reserving `provisional` only for explicitly untested stubs.
    const v1Status = origStatus === 'agnostic' && agnosticReason === 'untested' ? 'provisional' : 'solid';

    blocks = removeKeys(blocks, [
      'scope_boundary',
      'falsification_condition',
      'strongest_dissent',
      'agnostic_reason',
      'decisive_test',
      'counterexample',
      'debate_ref',
      'evidence_hashes',
      'applies_to',
      'enforced_by',
      'lineage_parent',
    ]);
    for (const edgeKey of ['supersedes', 'superseded_by', 'contradicts', 'depends_on']) {
      blocks = filterListBlockItems(blocks, edgeKey, droppedSplitIds);
    }
    setScalarBlock(blocks, 'status', v1Status);

    const outPath = path.join(resolvedOut, 'conclusion', baseName);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, serializeFrontmatterAndBody(blocks, parsed.body), 'utf8');
    conclusionCount += 1;
  }

  const manifest = {
    method: meta.id,
    arm: meta.arm,
    srcDir: resolvedSrc,
    outDir: resolvedOut,
    counts: {
      raw_files: rawCount,
      conclusion_cards: conclusionCount,
      dropped_split_cards: droppedSplitIds.size,
      debate_receipts: 0,
      ontology_compiled: false,
    },
  };
  writeManifest(resolvedOut, manifest);
  return manifest;
}
