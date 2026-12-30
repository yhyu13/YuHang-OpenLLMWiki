/**
 * Registry of all 8 benchmark methods & leave-one-out ablations.
 */

import * as arm0 from './arm0-no-kb.mjs';
import * as arm1 from './arm1-legacy-v1-wiki.mjs';
import * as arm2 from './arm2-sota-raw-rag.mjs';
import * as arm3 from './arm3-sota-mad-majority.mjs';
import * as ablNoDebate from './ablation-no-debate-single-seat.mjs';
import * as ablNoDualZone from './ablation-no-dual-zone.mjs';
import * as ablNoOnto from './ablation-no-ontology-graph.mjs';
import * as arm4 from './arm4-openllmwiki-v2-full.mjs';

export const METHOD_MODULES = [
  arm0,
  arm1,
  arm2,
  arm3,
  ablNoDebate,
  ablNoDualZone,
  ablNoOnto,
  arm4,
];

const BY_NAME = new Map();
for (const mod of METHOD_MODULES) {
  const desc = mod.describeMethod();
  BY_NAME.set(desc.id, mod);
  BY_NAME.set(desc.arm, mod);
}

export function resolveMethod(name) {
  const key = String(name || '').trim();
  const found = BY_NAME.get(key);
  if (!found) {
    const available = METHOD_MODULES.map((m) => m.describeMethod().id).join(', ');
    throw new Error(`Unknown method "${key}". Available methods: ${available}`);
  }
  return found;
}

export function listMethods() {
  return METHOD_MODULES.map((m) => m.describeMethod());
}
