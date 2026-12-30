/**
 * Leave-One-Out Ablation: (-) Compiled Ontology Graph (`ablation_no_ontology_graph`)
 * Retains 3-seat adjudicated Dual-Zone Markdown cards (`conclusion/*`, including `--refuted`/`--agnostic`)
 * and sealed `debates/*.md` receipts, while stripping compiled `reports/derived/ontology/`
 * (`ontology.json`, `ontology.ttl`, `shapes.ttl`, `queries/*.rq`), `ontology-schema.json`,
 * `bin/query-ontology.mjs`, and `skills/wiki-visualize/`.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  copyDirFiltered,
  copyFileSafe,
  ensureCleanDir,
  listFilesRec,
  writeManifest,
} from './common.mjs';

export function describeMethod() {
  return {
    id: 'ablation-no-ontology-graph',
    arm: 'ablation_no_ontology_graph',
    label: 'Ablation (-): Dual-Zone Cards Without Compiled Ontology Graph',
    category: 'leave_one_out_ablation',
    citation: 'OpenLLMWiki v2.1 Leave-One-Out Ablation (Full - Compiled Ontology & RDF/SHACL Graph)',
    summary:
      'Preserves 3-seat adjudicated Dual-Zone Markdown cards and debate receipts, but strips ontology.json, W3C RDF/SHACL (ontology.ttl, shapes.ttl), SPARQL queries, and query-ontology.mjs. On 10Q, a frontier LLM agent scored 10/10 by scanning Markdown manually at 2.05M tokens / 18 turns, yet lacks 0-token <120 ms deterministic withdrawal and 10/10 static mutation killing.',
    components: {
      kb_cards: true,
      three_seat_tribunal: true,
      dual_zone_split: true,
      compiled_ontology_graph: false,
      query_time_debate: false,
    },
    query_cost_multiplier: 1,
    prompt_contract:
      'Read Dual-Zone conclusion/, entity/, synthesis/, debates/, and raw/ Markdown files directly (no compiled ontology.json or query-ontology.mjs CLI exists) and answer in reader_output_schema JSON.',
  };
}

export function buildWorkspace({ srcDir, outDir }) {
  if (!srcDir || !outDir) {
    throw new Error('ablation-no-ontology-graph: srcDir and outDir are required');
  }
  const resolvedSrc = path.resolve(srcDir);
  const resolvedOut = ensureCleanDir(outDir);
  const meta = describeMethod();

  const rawCount = copyDirFiltered(path.join(resolvedSrc, 'raw'), path.join(resolvedOut, 'raw'));
  copyDirFiltered(path.join(resolvedSrc, 'entity'), path.join(resolvedOut, 'entity'));
  copyDirFiltered(path.join(resolvedSrc, 'synthesis'), path.join(resolvedOut, 'synthesis'));
  copyDirFiltered(path.join(resolvedSrc, 'conclusion'), path.join(resolvedOut, 'conclusion'));
  copyDirFiltered(path.join(resolvedSrc, 'debates'), path.join(resolvedOut, 'debates'), {
    exclude: (name) => name === 'traces',
  });
  copyDirFiltered(
    path.join(resolvedSrc, 'skills', 'wiki-debate-tribunal'),
    path.join(resolvedOut, 'skills', 'wiki-debate-tribunal'),
  );

  for (const f of ['README.md', 'AGENTS.md', 'schema.json', 'canonical-terms.json']) {
    copyFileSafe(path.join(resolvedSrc, f), path.join(resolvedOut, f));
  }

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
    stripped_artifacts: [
      'reports/derived/ontology/ontology.json',
      'reports/derived/ontology/rdf/ontology.ttl',
      'reports/derived/ontology/rdf/shapes.ttl',
      'reports/derived/ontology/rdf/queries/*.rq',
      'ontology-schema.json',
      'bin/query-ontology.mjs',
      'skills/wiki-visualize/',
    ],
    counts: {
      raw_files: rawCount,
      conclusion_cards: conclusionCount,
      debate_receipts: debateCount,
      ontology_compiled: false,
    },
  };
  writeManifest(resolvedOut, manifest);
  return manifest;
}
