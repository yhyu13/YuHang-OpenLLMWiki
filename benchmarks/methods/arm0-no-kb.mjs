/**
 * Arm 0: Closed-Book Zero-KB Baseline (`no_kb`)
 * Parametric LLM prior only — zero repository files, zero raw corpus, zero cards.
 */

import path from 'node:path';
import fs from 'node:fs';
import { ensureCleanDir, writeManifest } from './common.mjs';

export function describeMethod() {
  return {
    id: 'arm0-no-kb',
    arm: 'no_kb',
    label: 'Arm 0: Closed-Book Parametric Prior (No-KB)',
    category: 'external_baseline',
    citation: null,
    summary:
      'Zero workspace files provided to the reader; relies strictly on parametric LLM weights without KB cards, raw evidence, or ontology graphs.',
    components: {
      kb_cards: false,
      three_seat_tribunal: false,
      dual_zone_split: false,
      compiled_ontology_graph: false,
      query_time_debate: false,
    },
    query_cost_multiplier: 1,
    prompt_contract:
      'Answer strictly from verifiable facts without workspace access. Never fabricate repository-specific file paths, card slugs, statuses, or metrics; set epistemic_classification="unknown" and return empty arrays [] when unverified.',
  };
}

export function buildWorkspace({ srcDir = null, outDir }) {
  if (!outDir) throw new Error('arm0-no-kb: outDir is required');
  const resolvedOut = ensureCleanDir(outDir);
  const meta = describeMethod();

  fs.writeFileSync(
    path.join(resolvedOut, 'README.md'),
    `# Arm 0: Closed-Book Zero-KB Sandbox\n\nNo repository files are staged here by design (${meta.summary}).\n`,
    'utf8',
  );

  const manifest = {
    method: meta.id,
    arm: meta.arm,
    srcDir: srcDir ? path.resolve(srcDir) : null,
    outDir: resolvedOut,
    counts: {
      raw_files: 0,
      conclusion_cards: 0,
      debate_receipts: 0,
      ontology_compiled: false,
    },
  };
  writeManifest(resolvedOut, manifest);
  return manifest;
}
