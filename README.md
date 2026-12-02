# Nonogram Solver

[![Nonogram Solver](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/daring-falcon-58/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/daring-falcon-58/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

Built for the make.fun competition [nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202): solve 10 nonograms (15–70 cells per side) in 60 s, Node 22, `node /bot/main.ts`, deterministic output. Own work from first principles — no existing solver code.

## Method

1. **Exact line solver.** For each row/column, a forward/backward placement DP over the clue computes every cell forced by the clue and the known cells. A dirty-line fixpoint propagates forced cells until no line changes.
2. **Probing.** Try each unknown cell both ways with propagation; a contradiction forces the other value. Used at shallow search nodes only — a full probe pass costs ~100+ line solves.
3. **Belief propagation + decimation.** Loopy BP over the cell/factor graph (weighted placement DP per line, damped messages, 80 sweeps) gives a marginal per cell. Cells with marginal ≤ 0.03 / ≥ 0.97 are fixed in batches of 64, then BP re-runs; two rounds. On solved puzzles, 0 of ~4,000 confident cells per puzzle were wrong.
4. **BP-guided DFS.** Branch on a line's placements when a line has 1–6 unknowns and 2–32 placements (ordered by BP score), else on the most confident unknown cell. On exhaustion, pop the last decimation batches and retry (batch-pop backtracking).
5. **Min-conflicts local search + hybrid finish.** If DFS stalls, min-conflicts search (energy = min flips to satisfy each line) runs on the residual core, and its best assignment is frozen outside the violated lines for an exact finish.

All budgets are work counts (line solves), never the clock, and the local-search PRNG is fixed-seed — two runs write identical bytes.

## Measured numbers

| Set | Score | Solved | Bot time |
|---|---|---|---|
| Practice (kit) | **900,000** | 9/10 (i008 fails) | 31.6 s |
| Fresh set 1 (kit generator, new seed) | **900,000** | 9/10 (i009 fails) | 20.7 s |
| Fresh set 2 (kit generator, new seed) | **900,000** | 9/10 (i008 fails) | 20.3 s |
| House baseline line-guess 1.0.0 (practice) | 200,000 | 2/10 | 4.0 s |

Gap vs baseline: **+700,000 (4.5×)**. Determinism verified on all three sets (two runs, identical bytes). Every puzzle is answered in valid format, so no puzzle ranks below a passing entry.

Practice per-puzzle: i001–i007, i009, i010 solve (0.01–3.6 s each); i008 (60×67) fails. Per-puzzle line solves: solved big puzzles use 2,061–9,365; the per-puzzle cap is 40,000.

## Honest gap

One 60–70 puzzle per set stays unsolved. Its decimated core (~150 cells, one ~130-cell component of ~30 loosely coupled binary lines) defeats every method tried: cell DFS, line-placement DFS (372,687 nodes / 3M line solves, neither solved nor exhausted), randomized DFS (3 seeds), min-conflicts (stalls at energy 2), pair flips, and hybrid finish. The entry is 9/10, not 10/10.

## Run

```
node main.ts   # reads $MAKEFUN_INPUT_DIR (default /input), writes $MAKEFUN_OUTPUT_DIR (default /output)
```
