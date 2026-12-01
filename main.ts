// Entry point: read every cube under $MAKEFUN_INPUT_DIR/<id>/cube.txt and
// write $MAKEFUN_OUTPUT_DIR/<id>/solution.txt for each. Deterministic: the
// solver budgets work by fixed node counts and never reads the wall clock.
// Only subdirectories are treated as instances, so a stray file in the
// input directory can never abort the run; a cube that fails to parse
// still gets a (zero-point but well-formed) empty answer, so the run
// always answers every instance it was given.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { solveCube } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(I).sort()) {
  let st;
  try {
    st = statSync(join(I, id));
  } catch {
    continue;
  }
  if (!st.isDirectory()) continue;
  let solution = '';
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8');
    solution = solveCube(facelets);
  } catch {
    solution = '';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solution + '\n');
}
