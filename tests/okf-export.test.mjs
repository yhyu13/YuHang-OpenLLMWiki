import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { exportOkfBundle, validateOkfBundle } from '../bin/export-okf.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..');

test('OKF v0.3 export preserves Dual-Zone isolation and valid frontmatter', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okf-test-'));
  try {
    const outDir = path.join(tmp, 'okf');
    const summary = exportOkfBundle(REPO_ROOT, outDir);
    assert.equal(summary.okf_version, '0.3');
    assert.equal(summary.counts.conclusions, 1);
    assert.equal(summary.counts.aux_do_not_assert, 5);
    assert.ok(summary.counts.concepts >= 9);
    assert.ok(summary.counts.debates >= 6);

    const errs = validateOkfBundle(outDir);
    assert.deepEqual(errs, []);

    const rootIdx = fs.readFileSync(path.join(outDir, 'index.md'), 'utf8');
    assert.match(rootIdx, /okf_version:\s*"0\.3"/);
    assert.match(rootIdx, /aux-do-not-assert\/index\.md/);

    // Auxiliary cards carry explicit DO NOT ASSERT caution banner
    const auxFile = path.join(outDir, 'aux-do-not-assert', '2027-hardware-rt-native-gaussians.md');
    const auxTxt = fs.readFileSync(auxFile, 'utf8');
    assert.match(auxTxt, /DO NOT ASSERT/);
    assert.match(auxTxt, /do_not_assert:\s*true/);
    // Wikilinks converted to relative markdown links
    assert.doesNotMatch(auxTxt, /\[\[entity\//);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('OKF validator --self-test-fail exits 1 on missing type and Dual-Zone bleed', () => {
  let exitCode = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, [path.join(REPO_ROOT, 'bin', 'export-okf.mjs'), '--self-test-fail'], {
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (err) {
    exitCode = err.status;
    stderr = String(err.stderr || '');
  }
  assert.equal(exitCode, 1);
  assert.match(stderr, /PASS_CAUGHT_FAULTS/);
});
