// Entry point: read every cube under $MAKEFUN_INPUT_DIR/<id>/cube.txt and
// write $MAKEFUN_OUTPUT_DIR/<id>/solution.txt for each. Deterministic: the
// solver budgets work by fixed node counts and never reads the wall clock.
// Only subdirectories are treated as instances, so a stray file in the
// input directory can never abort the run; a cube that fails to parse
// still gets a (zero-point but well-formed) empty answer, so the run
// always answers every instance it was given.
//
// Work is budgeted across the whole set in two passes. Pass 1 solves
// every cube with a moderate node budget. Pass 2 spends a shared extra
// pool on the cubes whose pass-1 solutions are longest, re-solving them
// with a larger budget (the same deterministic search with a higher
// spending cap, so it can only match or shorten the pass-1 answer).
// Every budget is a fixed node count, so two executions of the program
// produce byte-identical output.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { solveCube } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const PASS1_BUDGET = 11000000;
const PASS2_POOL = 70000000;
const PASS2_GRANT = 40000000;
const PASS3_POOL = 35000000;
const PASS3_GRANT = 20000000;

interface Answer {
  id: string;
  facelets: string;
  solution: string;
  moves: number;
}

function moveCount(solution: string): number {
  const t = solution.trim();
  return t === '' ? 999 : t.split(/\s+/).length;
}

const answers: Answer[] = [];
for (const id of readdirSync(I).sort()) {
  let st;
  try {
    st = statSync(join(I, id));
  } catch {
    continue;
  }
  if (!st.isDirectory()) continue;
  let facelets = '';
  let solution = '';
  try {
    facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8');
    solution = solveCube(facelets, PASS1_BUDGET);
  } catch {
    solution = '';
  }
  answers.push({ id, facelets, solution, moves: moveCount(solution) });
}

// Later passes: longest solutions first (ties broken by instance id,
// so the order is deterministic), until the shared pool is spent.
// Because every pool and grant is a fixed node count, the answers
// written below are byte-identical from run to run.
// Pass 2 re-solves hard cubes with a deep own-axis budget; pass 3
// re-solves the ones still hard with the conjugated-axis landscapes.
function improvePass(poolSize: number, grantSize: number, mode: 'main' | 'axes', threshold: number): void {
  let pool = poolSize;
  const byLength = answers
    .filter((a) => a.moves > threshold && a.facelets !== '')
    .sort((a, b) => b.moves - a.moves || (a.id < b.id ? -1 : 1));
  for (const a of byLength) {
    if (pool <= 0) break;
    const grant = Math.min(grantSize, pool);
    pool -= grant;
    try {
      const retry = solveCube(a.facelets, grant, mode);
      if (moveCount(retry) < a.moves) {
        a.solution = retry;
        a.moves = moveCount(retry);
      }
    } catch {
      // Keep the earlier answer.
    }
  }
}
improvePass(PASS2_POOL, PASS2_GRANT, 'main', 18);
improvePass(PASS3_POOL, PASS3_GRANT, 'axes', 18);

for (const a of answers) {
  mkdirSync(join(O, a.id), { recursive: true });
  writeFileSync(join(O, a.id, 'solution.txt'), a.solution + '\n');
}
