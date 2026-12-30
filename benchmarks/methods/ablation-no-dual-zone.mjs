/**
 * Leave-One-Out Ablation: (-) Dual-Zone Split (`ablation_no_dual_zone`)
 * Retains debate-informed scope_boundary / falsification_condition / strongest_dissent prose
 * and compiled ontology artifacts, but collapses all conclusions into single-zone `status: solid`
 * without Truth Core vs. Auxiliary (`--refuted` / `--agnostic`) epistemic quarantine.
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
  setScalarBlock,
  splitFrontmatterAndBody,
  writeManifest,
} from './common.mjs';

export function describeMethod() {
  return {
    id: 'ablation-no-dual-zone',
    arm: 'ablation_no_dual_zone',
    label: 'Ablation (-): Single-Zone Collapse (No Dual-Zone Split)',
    category: 'leave_one_out_ablation',
    citation: 'OpenLLMWiki v2.1 Leave-One-Out Ablation (Full - Dual-Zone Non-Assertion Split)',
    summary:
      'Preserves scope_boundary, falsification_condition, strongest_dissent, evidence_hashes, and compiled ontology JSON/RDF, but collapses all conclusion statuses into flat status: solid without Truth Core vs. Auxiliary (--refuted / --agnostic) quarantine.',
    components: {
      kb_cards: true,
      three_seat_tribunal: true,
      dual_zone_split: false,
      compiled_ontology_graph: true,
      query_time_debate: false,
    },
    query_cost_multiplier: 1,
    prompt_contract:
      'Read the single-zone collapsed repository (conclusion/*.md with status: solid and compiled ontology.json) and answer strictly in reader_output_schema JSON using exact YAML statuses.',
  };
}

export function buildWorkspace({ srcDir, outDir }) {
  if (!srcDir || !outDir) {
    throw new Error('ablation-no-dual-zone: srcDir and outDir are required');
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
    let blocks = removeKeys(parsed.blocks, [
      'debate_ref',
      'agnostic_reason',
      'decisive_test',
      'counterexample',
      'lineage_parent',
    ]);
    for (const edgeKey of ['supersedes', 'superseded_by', 'contradicts', 'depends_on']) {
      blocks = filterListBlockItems(blocks, edgeKey, droppedSplitIds);
    }
    setScalarBlock(blocks, 'status', 'solid');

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
      legacy_solid_conclusions: compiled.lintResult.counts.solidConclusions,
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
