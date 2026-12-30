/**
 * Arm 4: Full OpenLLMWiki v2.1 (`full_v2`)
 * 3-Seat Blinded Veto Tribunal + Dual-Zone Epistemic Compilation (Truth Core vs. Auxiliary)
 * + Deterministic JSON & W3C RDF/SHACL Ontology Graph + Session Trace Archival support.
 */

import path from 'node:path';
import {
  compileOntologyIntoOutDir,
  copyDirFiltered,
  copyEngineRuntime,
  copyFileSafe,
  ensureCleanDir,
  listFilesRec,
  writeManifest,
} from './common.mjs';

export function describeMethod() {
  return {
    id: 'arm4-openllmwiki-v2-full',
    arm: 'full_v2',
    label: 'Arm 4: Full OpenLLMWiki v2.1 (Tribunal + Dual-Zone + Ontology Graph)',
    category: 'full_system',
    citation: 'OpenLLMWiki v2.1 (This Work)',
    summary:
      'Complete system combining physically isolated 3-seat Pro-Forum Tribunal (Counsel, Prosecutor, Epistemic Judge with Mechanical Quote Gate & One-Counterexample Veto), Dual-Zone Truth Core vs. Auxiliary (do_not_assert) partitioning, zero-LLM JSON/W3C RDF+SHACL compilation, and deterministic source-withdrawal closure.',
    components: {
      kb_cards: true,
      three_seat_tribunal: true,
      dual_zone_split: true,
      compiled_ontology_graph: true,
      query_time_debate: false,
    },
    query_cost_multiplier: 1,
    prompt_contract:
      'Read Dual-Zone cards, sealed debates/*.md receipts, raw/** spans, and compiled reports/derived/ontology/ontology.json (or bin/query-ontology.mjs) to answer strictly in reader_output_schema JSON.',
  };
}

export function buildWorkspace({ srcDir, outDir }) {
  if (!srcDir || !outDir) throw new Error('arm4-openllmwiki-v2-full: srcDir and outDir are required');
  const resolvedSrc = path.resolve(srcDir);
  const resolvedOut = ensureCleanDir(outDir);
  const meta = describeMethod();

  const rawCount = copyDirFiltered(path.join(resolvedSrc, 'raw'), path.join(resolvedOut, 'raw'));
  copyDirFiltered(path.join(resolvedSrc, 'entity'), path.join(resolvedOut, 'entity'));
  copyDirFiltered(path.join(resolvedSrc, 'synthesis'), path.join(resolvedOut, 'synthesis'));
  copyDirFiltered(path.join(resolvedSrc, 'conclusion'), path.join(resolvedOut, 'conclusion'));
  copyDirFiltered(path.join(resolvedSrc, 'debates'), path.join(resolvedOut, 'debates'));
  copyEngineRuntime(resolvedSrc, resolvedOut, { includeTribunal: true, includeVisualize: true });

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

  const compiled = compileOntologyIntoOutDir(resolvedOut, { strictV2: true });
  const conclusionCount = listFilesRec(path.join(resolvedOut, 'conclusion'), (p) =>
    p.endsWith('.md'),
  ).length;
  const debateCount = listFilesRec(path.join(resolvedOut, 'debates'), (p) =>
    p.endsWith('.md'),
  ).length;

  const manifest = {
    method: meta.id,
    arm: meta.arm,
    srcDir: resolvedSrc,
    outDir: resolvedOut,
    counts: {
      raw_files: rawCount,
      conclusion_cards: conclusionCount,
      debate_receipts: debateCount,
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
