#!/usr/bin/env node
// run-phase5-public.mjs — public reproducibility runner for Phase 5 N=16 (8-way + 6-multi).
// Usage:
//   node run-phase5-public.mjs --reproduce
//   node run-phase5-public.mjs --self-test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUBRIC_PATH = path.join(HERE, 'phase5-public-16q-rubric.json');

function runReproduce() {
  execFileSync(process.execPath, [path.join(HERE, 'verify-phase5-bench.mjs'), '--self-test'], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(HERE, 'verify-phase5-bench.mjs'), '--no-sources'], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(HERE, 'grade-phase5.mjs'), '--self-test'], { stdio: 'inherit' });

  const rubric = JSON.parse(fs.readFileSync(RUBRIC_PATH, 'utf8'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p5-pub-'));
  try {
    const goldPath = path.join(tmpDir, 'gold.json');
    const constPath = path.join(tmpDir, 'const.json');
    const outPath = path.join(tmpDir, 'report.json');
    fs.writeFileSync(
      goldPath,
      JSON.stringify({
        arm: 'gold_upper_bound',
        answers: Object.fromEntries(
          rubric.items.map((it) => [it.id, it.question_type === 'single_8way' ? it.correct : it.correct_choices]),
        ),
      }),
    );
    fs.writeFileSync(
      constPath,
      JSON.stringify({
        arm: 'constant_baseline',
        answers: Object.fromEntries(
          rubric.items.map((it) => [it.id, it.question_type === 'single_8way' ? 'A' : ['A', 'B']]),
        ),
      }),
    );
    execFileSync(
      process.execPath,
      [path.join(HERE, 'grade-phase5.mjs'), '--rubric', RUBRIC_PATH, '--responses', goldPath, constPath, '--out', outPath],
      { stdio: 'inherit' },
    );
    const report = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(report.arms[0].correct, 16);
    assert.equal(report.arms[0].n, 16);
    console.log(
      JSON.stringify(
        {
          reproduce: 'PASS',
          items: rubric.items.length,
          combined_random_chance: report.combined_random_chance,
          monte_carlo_mean: report.monte_carlo_random_baseline.mean,
          gold: `${report.arms[0].correct}/${report.arms[0].n}`,
          constant_baseline: `${report.arms[1].correct}/${report.arms[1].n}`,
        },
        null,
        2,
      ),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (process.argv.includes('--self-test') || process.argv.includes('--reproduce')) {
  runReproduce();
} else {
  console.log('Usage: node run-phase5-public.mjs [--reproduce|--self-test]');
}
