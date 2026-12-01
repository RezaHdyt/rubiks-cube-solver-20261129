# Rubik's Cube solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/RezaHdyt/rubiks-cube-solver-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/RezaHdyt/rubiks-cube-solver-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver built for [make.fun](https://make.fun)'s
"Build the best Rubik's Cube solver, 29 November 2026" bounty
(`rubiks-cube-solver-01-run-20261129`, $175 in USDC).

## What it is

An original implementation of Herbert Kociemba's two-phase algorithm,
written from scratch in TypeScript (Node 22, no dependencies):

- **Cubie model** — corner/edge permutation and orientation, with move
  tables generated programmatically from the six face turns.
- **Phase 1** — reaches the G1 subgroup (all corners and edges oriented,
  E-slice edges in the slice) by IDA* over the twist (2187), flip (2048)
  and E-slice (495) coordinates, guided by pruning tables generated at
  runtime by breadth-first search.
- **Phase 2** — solves inside G1 by IDA* over corner permutation (40320),
  U/D-edge permutation (40320) and E-slice permutation (24), again with
  runtime-generated pruning tables.
- **Search strategy** — endpoints are enumerated depth by depth from the
  minimal phase-1 depth, in canonical move order (no face twice running,
  opposite faces only U→D, R→L, F→B), and tried in order of increasing
  lower bound on the total length, so the search spends its work on the
  endpoints most likely to give a short solution.
- **Deterministic** — all work is budgeted by fixed node counts, never by
  the wall clock, so two runs write byte-identical output.

## Usage

The program reads every cube under `$MAKEFUN_INPUT_DIR/<id>/cube.txt`
(a 54-letter facelet string) and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` for each (defaults `/input` and
`/output`, the kit's convention):

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Results (practice set, kit scorer)

- **Score 649,343** of 1,000,000 (house baseline two-phase 1.0.0: 564,967)
- Solution lengths: 18, 20, 20, 21, 19, 20, 20, 19, 20, 20 (mean 19.7)
- Three freshly drawn random sets (30 cubes): 30/30 solved, mean length
  19.87, median 20, max 22; scores 660,058 / 678,517 / 665,077
- Runtime on the practice set: ~7 s locally (limit 60 s); deterministic
  across runs (byte-identical outputs)
