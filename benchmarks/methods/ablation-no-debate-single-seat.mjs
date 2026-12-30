/**
 * Leave-One-Out Ablation: (-) 3-Seat Debate (`ablation_no_debate`)
 * Single-agent self-critique directly targeting the OpenLLMWiki v2.1 Dual-Zone schema,
 * compiled via `--compat-v1` without physically isolated Counsel/Prosecutor/Judge receipts
 * or Tribunal split-auxiliary children.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  compileOntologyIntoOutDir,
  copyDirFiltered,
  copyEngineRuntime,
  copyFileSafe,
  ensureCleanDir,
  filterListBlockItems,
  isSplitChildFilename,
  listFilesRec,
  removeKeys,
  serializeFrontmatterAndBody,
  splitFrontmatterAndBody,
  writeManifest,
} from './common.mjs';

export function describeMethod() {
  return {
    id: 'ablation-no-debate-single-seat',
    arm: 'ablation_no_debate',
    label: 'Ablation (-): Single-Seat Self-Critique (No 3-Seat Debate)',
    category: 'leave_one_out_ablation',
    citation: 'OpenLLMWiki v2.1 Leave-One-Out Ablation (Full - 3-Seat Tribunal)',
    summary:
      'Preserves the Dual-Zone v2.1 schema and compiled ontology graph, but replaces the 3-seat Pro-Forum Tribunal with single-agent self-critique (no debates/*.md receipts, no Prosecutor mechanical quote gate, no split --refuted/--agnostic child cards).',
    components: {
      kb_cards: true,
      three_seat_tribunal: false,
      dual_zone_split: true,
      compiled_ontology_graph: true,
      query_time_debate: false,
    },
    query_cost_multiplier: 1,
    prompt_contract:
      'Read the single-seat v2-schema repository (including Dual-Zone statuses and reports/derived/ontology/ontology.json) and answer strictly in reader_output_schema JSON.',
  };
}

export function buildWorkspace({ srcDir, outDir }) {
  if (!srcDir || !outDir) {
    throw new Error('ablation-no-debate-single-seat: srcDir and outDir are required');
  }
  const resolvedSrc = path.resolve(srcDir);
  const resolvedOut = ensureCleanDir(outDir);
  const meta = describeMethod();

  const rawCount = copyDirFiltered(path.join(resolvedSrc, 'raw'), path.join(resolvedOut, 'raw'));
  copyDirFiltered(path.join(resolvedSrc, 'entity'), path.join(resolvedOut, 'entity'));
  copyDirFiltered(path.join(resolvedSrc, 'synthesis'), path.join(resolvedOut, 'synthesis'));
  copyEngineRuntime(resolvedSrc, resolvedOut, { includeTribunal: false, includeVisualize: true });

  for (const f of [
    'README.md',
    'AGENTS.md',
    'schema.json',
    'ontology-schema.json',
    'canonical-terms.json',
    'package.json',
  ]) {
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
    let blocks = removeKeys(parsed.blocks, ['debate_ref', 'lineage_parent']);
    for (const edgeKey of ['supersedes', 'superseded_by', 'contradicts', 'depends_on']) {
      blocks = filterListBlockItems(blocks, edgeKey, droppedSplitIds);
    }

    const outPath = path.join(resolvedOut, 'conclusion', baseName);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, serializeFrontmatterAndBody(blocks, parsed.body), 'utf8');
    conclusionCount += 1;
  }

  const compiled = compileOntologyIntoOutDir(resolvedOut, { strictV2: false });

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
      truth_core_conclusions: compiled.model.truth_core.conclusions.length,
      auxiliary_conclusions:
        compiled.model.auxiliary_ledger.refuted.length +
        compiled.model.auxiliary_ledger.agnostic.length,
      ontology_compiled: true,
      lint_ok: compiled.lintResult.ok,
    },
  };
  writeManifest(resolvedOut, manifest);
  return manifest;
}
