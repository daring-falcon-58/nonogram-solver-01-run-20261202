// Nonogram solver, written from first principles for make.fun
// nonogram-solver-01-run-20261202. One program answers a whole set:
//   node main.ts            (reads /input, writes /output)
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the two dirs (local runs).
//
// Method: exact line solving by a forward/backward placement DP, iterated to a
// fixpoint over rows and columns, then deterministic depth-first search that
// branches on one cell of the most constrained line. Any grid satisfying every
// clue counts, so the search stops at the first full solution it finds.
// Determinism: every decision is a pure function of the puzzle; the only
// budget is a count of line solves, never the wall clock, so two runs write
// identical bytes. A puzzle that exhausts its budget still gets a valid-format
// answer (the propagated partial grid, unknowns written empty).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const UNKNOWN = 0;
export const FILLED = 1;
export const EMPTY = 2;

// Exact line solve. `line` holds UNKNOWN/FILLED/EMPTY per cell, `clue` the block
// lengths. Writes into `out` every cell all consistent placements agree on
// (UNKNOWN where placements disagree). Returns false when no placement fits.
// Scratch arrays are reused across calls (keyed by line length and block
// count); solveLine never calls itself, so sharing them is safe.
const lineScratch = new Map();
export function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const key = L + ',' + k;
  let sc = lineScratch.get(key);
  if (!sc) {
    sc = {
      nE: new Int32Array(L + 1), nF: new Int32Array(L + 1),
      fwd: new Uint8Array((k + 1) * (L + 1)), bwd: new Uint8Array((k + 1) * (L + 2)),
      canEmpty: new Uint8Array(L), fillMark: new Int32Array(L + 1),
    };
    lineScratch.set(key, sc);
  }
  const { nE, nF, fwd, bwd, canEmpty, fillMark } = sc;
  fwd.fill(0);
  bwd.fill(0);
  canEmpty.fill(0);
  fillMark.fill(0);
  // Prefix counts of known EMPTY / FILLED cells, so "no EMPTY in [a,b)" and
  // "no FILLED in [a,b)" are O(1) range queries.
  for (let i = 0; i < L; i++) {
    nE[i + 1] = nE[i] + (line[i] === EMPTY ? 1 : 0);
    nF[i + 1] = nF[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noE = (a, b) => nE[b] - nE[a] === 0;
  const noF = (a, b) => nF[b] - nF[a] === 0;
  // fwd[j*(L+1)+i]: blocks 0..j-1 fit entirely inside cells [0, i).
  const W = L + 1;
  for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noE(s, i)) {
        ok = j === 1 ? noF(0, s) : s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W + L] !== 1) return false;
  // bwd[j*(L+2)+i]: blocks j..k-1 fit entirely inside cells [i, L).
  const W2 = L + 2;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noF(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noE(i, e)) {
        ok = j === k - 1 ? noF(e, L) : e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  // A cell may be empty when some split of the blocks fits around it.
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  // A cell may be filled when some block placement covers it: for each block,
  // every start that fits marks its whole span (difference array, O(k*L)).
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noE(s, s + len)) continue;
      const left = j === 0 ? noF(0, s) : s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? noF(e, L) : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (line[c] === UNKNOWN) {
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    } else {
      out[c] = line[c];
      if (line[c] === FILLED && !f) return false;
      if (line[c] === EMPTY && !e) return false;
    }
  }
  return true;
}

// A puzzle: {width, height, rows, cols} with rows/cols arrays of block lengths.
export function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width, height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// Line solving to a fixpoint on `grid` (changed in place). budget is an object
// {n} counting line solves; it is decremented and the run stops 'budget' when
// it hits zero. dirtyRows/dirtyCols optionally seed which lines need solving
// (a trial that changed one cell seeds just its row and column); by default
// every line is dirty. Returns 'solved' | 'stuck' | 'contradiction' | 'budget'.
export function propagate(puzzle, grid, budget, dirtyRows = null, dirtyCols = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (budget.n-- <= 0) return 'budget';
      if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (budget.n-- <= 0) return 'budget';
      if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

// Probing: propagate, then try every unknown cell both ways, in row-major
// order, until a full pass moves nothing. A value that contradicts is ruled
// out (the other trial's propagated grid is adopted); cells both trials
// agree on are forced; a trial that solves ends the search. Returns the
// propagate status. Wide probing is what collapses the search tree: one
// forced cell can cascade through the whole grid.
export function probe(puzzle, grid, budget) {
  const { width: W, height: H } = puzzle;
  let status = propagate(puzzle, grid, budget);
  if (status !== 'stuck') return status;
  const trial = (cell, value) => {
    const g = grid.slice();
    g[cell] = value;
    const y = (cell / W) | 0;
    const x = cell % W;
    const dr = new Uint8Array(H);
    const dc = new Uint8Array(W);
    dr[y] = 1;
    dc[x] = 1;
    return { grid: g, status: propagate(puzzle, g, budget, dr, dc) };
  };
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(cell, FILLED);
      if (budget.n <= 0) return 'budget';
      if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
      const b = trial(cell, EMPTY);
      if (budget.n <= 0) return 'budget';
      if (b.status === 'solved') { grid.set(b.grid); return 'solved'; }
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      if (a.status === 'contradiction') { grid.set(b.grid); moved = true; continue; }
      if (b.status === 'contradiction') { grid.set(a.grid); moved = true; continue; }
      let agreed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
          grid[i] = b.grid[i];
          agreed = true;
        }
      }
      if (agreed) {
        moved = true;
        status = propagate(puzzle, grid, budget);
        if (status !== 'stuck') return status;
      }
    }
  }
  return 'stuck';
}

// Whether a complete grid satisfies every clue.
export function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClue(grid, y * W, 1, W), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    if (!sameClue(lineClue(grid, x, W, H), cols[x])) return false;
  }
  return true;
}

function lineClue(grid, start, step, len) {
  const out = [];
  let runLen = 0;
  for (let i = 0; i < len; i++) {
    if (grid[start + i * step] === FILLED) runLen++;
    else if (runLen > 0) { out.push(runLen); runLen = 0; }
  }
  if (runLen > 0) out.push(runLen);
  return out;
}

function sameClue(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// The unknown cell to branch on, and which value to try first. With beliefs
// (from belief propagation) it is the most confident unknown cell, likelier
// value first; without them it is the first unknown cell of the line with the
// fewest unknown cells, filled first. Deterministic either way.
function branchCell(puzzle, grid, beliefs) {
  if (beliefs) {
    let best = -1;
    let bestConf = -1;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] !== UNKNOWN) continue;
      const conf = Math.abs(beliefs[i] - 0.5);
      if (conf > bestConf) { bestConf = conf; best = i; }
    }
    return { cell: best, first: beliefs[best] >= 0.5 ? FILLED : EMPTY };
  }
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return { cell: best, first: FILLED };
}

// --- Line-placement branching -------------------------------------------
// A line with few unknown cells has few consistent placements; branching on
// a whole placement fixes many cells at once and propagates hard, where
// branching on one cell barely moves. Enumerate a line's placements (up to
// `cap`, in belief-score order) with a feasibility DP pruning the search.
// Returns {placements, truncated}: placements are full line assignments
// (FILLED/EMPTY), best first by agreement with `beliefs`; truncated is true
// when more than `cap` placements exist (the line is a bad branch).
export function linePlacements(cells, clue, beliefs, cap) {
  const L = cells.length;
  const k = clue.length;
  const nE = new Int32Array(L + 1);
  const nF = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    nE[i + 1] = nE[i] + (cells[i] === EMPTY ? 1 : 0);
    nF[i + 1] = nF[i] + (cells[i] === FILLED ? 1 : 0);
  }
  const noE = (a, b) => nE[b] - nE[a] === 0;
  const noF = (a, b) => nF[b] - nF[a] === 0;
  const W = L + 1;
  const fwd = new Uint8Array((k + 1) * W);
  for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && cells[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noE(s, i)) {
        ok = j === 1 ? noF(0, s) : s >= 1 && cells[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W + L] !== 1) return { placements: [], truncated: false };
  const W2 = L + 2;
  const bwd = new Uint8Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noF(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = cells[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noE(i, e)) {
        ok = j === k - 1 ? noF(e, L) : e < L && cells[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  const placements = [];
  let truncated = false;
  // Record the chosen start of each block; a placement is built from the
  // starts only when complete, so no stale cell survives backtracking.
  const starts = new Int32Array(k);
  const rec = (j, pos) => {
    if (truncated) return;
    if (placements.length > cap) { truncated = true; return; }
    if (j === k) {
      if (pos <= L && !noF(pos, L)) return;
      const pl = new Int8Array(L).fill(EMPTY);
      for (let b = 0; b < k; b++) {
        const s = starts[b];
        for (let i = s; i < s + clue[b]; i++) pl[i] = FILLED;
      }
      placements.push(pl);
      return;
    }
    const len = clue[j];
    for (let s = pos; s + len <= L; s++) {
      if (!noE(s, s + len)) continue;
      // The gap before this block (from the previous block's end, plus its
      // separator cell) must hold no FILLED cell: the prefix is the blocks
      // already chosen, not any feasible placement the DP tables allow.
      const before = j === 0 ? noF(0, s) : noF(pos - 1, s);
      if (!before) continue;
      const e = s + len;
      const after = j === k - 1 ? noF(e, L) : e < L && cells[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!after) continue;
      starts[j] = s;
      rec(j + 1, e + 1);
      if (truncated) return;
    }
  };
  rec(0, 0);
  if (truncated) return { placements: [], truncated: true };
  // Order by agreement with the beliefs (log score), ties by bytes.
  const scored = placements.map((pl) => {
    let s = 0;
    for (let i = 0; i < L; i++) {
      const p = Math.max(1e-9, Math.min(1 - 1e-9, beliefs ? beliefs[i] : 0.5));
      s += pl[i] === FILLED ? Math.log(p) : Math.log(1 - p);
    }
    return { pl, s };
  });
  scored.sort((a, b) => {
    if (b.s !== a.s) return b.s - a.s;
    const sa = '' + a.pl;
    const sb = '' + b.pl;
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
  return { placements: scored.map((x) => x.pl), truncated: false };
}

// The best line to branch on: among lines with 1..6 unknown cells, the one
// with the fewest consistent placements (more than one, at most 32). Returns
// {isRow, index, placements} or null when no line qualifies.
function bestLineBranch(puzzle, grid, beliefs) {
  const { width: W, height: H, rows, cols } = puzzle;
  let best = null;
  let bestCount = 33;
  const tryLine = (isRow, idx, cells, clue, lineBeliefs) => {
    let unk = 0;
    for (let i = 0; i < cells.length; i++) if (cells[i] === UNKNOWN) unk++;
    if (unk === 0 || unk > 6) return;
    const { placements, truncated } = linePlacements(cells, clue, lineBeliefs, 32);
    if (truncated || placements.length <= 1 || placements.length >= bestCount) return;
    bestCount = placements.length;
    best = { isRow, index: idx, placements };
  };
  const rowCells = new Int8Array(W);
  const rowBeliefs = new Float64Array(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) { rowCells[x] = grid[y * W + x]; if (beliefs) rowBeliefs[x] = beliefs[y * W + x]; }
    tryLine(true, y, rowCells, rows[y], beliefs ? rowBeliefs : null);
  }
  const colCells = new Int8Array(H);
  const colBeliefs = new Float64Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) { colCells[y] = grid[y * W + x]; if (beliefs) colBeliefs[y] = beliefs[y * W + x]; }
    tryLine(false, x, colCells, cols[x], beliefs ? colBeliefs : null);
  }
  return best;
}

// Depth-first search for one solution: probe at shallow nodes (where it
// pays), plain propagation deeper, then branch on a line's placements when
// one is tight, else on one cell. Returns the solved grid, or null when the
// tree is exhausted or the budget runs out (tell them apart by budget.n:
// <= 0 means the budget ran out).
export function search(puzzle, grid, budget, beliefs, depth) {
  budget.nodes = (budget.nodes || 0) + 1;
  depth = depth || 0;
  const status = depth <= 1 ? probe(puzzle, grid, budget) : propagate(puzzle, grid, budget);
  if (status === 'solved') return grid;
  if (status !== 'stuck') return null;
  const { width: W, height: H } = puzzle;
  const line = bestLineBranch(puzzle, grid, beliefs);
  if (line) {
    budget.lineBranches = (budget.lineBranches || 0) + 1;
    for (const pl of line.placements) {
      const g = grid.slice();
      if (line.isRow) {
        for (let x = 0; x < W; x++) g[line.index * W + x] = pl[x];
      } else {
        for (let y = 0; y < H; y++) g[y * W + line.index] = pl[y];
      }
      const r = search(puzzle, g, budget, beliefs, depth + 1);
      if (r) return r;
      if (budget.n <= 0) return null;
    }
    return null;
  }
  const { cell, first } = branchCell(puzzle, grid, beliefs);
  for (const v of [first, first === FILLED ? EMPTY : FILLED]) {
    const g = grid.slice();
    g[cell] = v;
    const r = search(puzzle, g, budget, beliefs, depth + 1);
    if (r) return r;
    if (budget.n <= 0) return null;
  }
  return null;
}

// --- Belief propagation -------------------------------------------------
// The puzzle is a planted problem: line solving alone barely moves, but the
// row/column clues together pin almost every cell down. Loopy belief
// propagation over the cell/factor graph recovers that: each line factor sends
// every cell a log-odds message from a weighted placement DP (weights = the
// cell's belief from the other factor). Marginals come out strongly polarized,
// so decimation (fix the most confident cells, propagate, repeat) collapses
// the puzzle to a small uncertain core that plain search finishes.
function sigmoid(x) {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
}

// Weighted placement DP for one line, in linear space. `cells` holds the
// line's current values (UNKNOWN/FILLED/EMPTY), `clue` its block lengths,
// `p[i]` the cavity probability that cell i is filled (belief from the other
// factor). Returns the line factor's extrinsic log-odds message per cell:
// positive means the line wants the cell filled. Fixed cells are hard
// constraints, never merely down-weighted. Weights stay in range because the
// placements that matter agree with the beliefs; a placement fighting dozens
// of confident cells underflows to zero, which is its true weight for any
// practical purpose.
export function lineMessage(cells, clue, p) {
  const L = cells.length;
  const k = clue.length;
  const wp = new Float64Array(L);
  const we = new Float64Array(L);
  const nE = new Int32Array(L + 1);
  const nF = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    const pi = Math.max(1e-9, Math.min(1 - 1e-9, p[i]));
    wp[i] = pi;
    we[i] = 1 - pi;
    nE[i + 1] = nE[i] + (cells[i] === EMPTY ? 1 : 0);
    nF[i + 1] = nF[i] + (cells[i] === FILLED ? 1 : 0);
  }
  const noE = (a, b) => nE[b] - nE[a] === 0;
  const noF = (a, b) => nF[b] - nF[a] === 0;
  const prodW = (a, b) => { let v = 1; for (let t = a; t < b; t++) v *= wp[t]; return v; };
  const qE = new Float64Array(L + 1);
  qE[0] = 1;
  for (let i = 0; i < L; i++) qE[i + 1] = qE[i] * we[i];
  const sE = new Float64Array(L + 1);
  sE[L] = 1;
  for (let i = L - 1; i >= 0; i--) sE[i] = sE[i + 1] * we[i];
  // fwd[j][i]: weight of placing blocks 0..j-1 inside [0, i).
  const Wd = L + 1;
  const fwd = new Float64Array((k + 1) * Wd);
  for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? qE[i] : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * Wd;
    const prev = (j - 1) * Wd;
    for (let i = 1; i <= L; i++) {
      let v = cells[i - 1] !== FILLED ? fwd[base + i - 1] * we[i - 1] : 0;
      const s = i - len;
      if (s >= 0 && noE(s, i)) {
        let before;
        if (j === 1) before = noF(0, s) ? qE[s] : 0;
        else before = s >= 1 && cells[s - 1] !== FILLED ? fwd[prev + s - 1] * we[s - 1] : 0;
        if (before !== 0) v += before * prodW(s, i);
      }
      fwd[base + i] = v;
    }
  }
  // bwd[j][i]: weight of placing blocks j..k-1 inside [i, L).
  const W2 = L + 2;
  const bwd = new Float64Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noF(i, L) ? sE[i] : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let v = cells[i] !== FILLED ? bwd[base + i + 1] * we[i] : 0;
      const e = i + len;
      if (e <= L && noE(i, e)) {
        let after;
        if (j === k - 1) after = noF(e, L) ? sE[e] : 0;
        else after = e < L && cells[e] !== FILLED ? bwd[next + e + 1] * we[e] : 0;
        if (after !== 0) v += prodW(i, e) * after;
      }
      bwd[base + i] = v;
    }
  }
  const msg = new Float64Array(L);
  for (let c = 0; c < L; c++) {
    let wE = 0;
    let wF = 0;
    for (let j = 0; j <= k; j++) {
      if (cells[c] !== FILLED) wE += fwd[j * Wd + c] * we[c] * bwd[j * W2 + c + 1];
    }
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = Math.max(0, c - len + 1); s <= Math.min(c, L - len); s++) {
        if (!noE(s, s + len)) continue;
        let before;
        if (j === 0) before = noF(0, s) ? qE[s] : 0;
        else before = s >= 1 && cells[s - 1] !== FILLED ? fwd[j * Wd + s - 1] * we[s - 1] : 0;
        if (before === 0) continue;
        const e = s + len;
        let after;
        if (j === k - 1) after = noF(e, L) ? sE[e] : 0;
        else after = e < L && cells[e] !== FILLED ? bwd[(j + 1) * W2 + e + 1] * we[e] : 0;
        if (after === 0) continue;
        wF += before * prodW(s, e) * after;
      }
    }
    // Extrinsic message: divide out this cell's own cavity prior.
    const rF = wF / wp[c];
    const rE = wE / we[c];
    msg[c] = rF > 0 && rE > 0 ? Math.max(-20, Math.min(20, Math.log(rF / rE))) : rF > 0 ? 20 : rE > 0 ? -20 : 0;
  }
  return msg;
}

// Run belief propagation on the current grid; returns per-cell probability
// of being filled. Stops early when the messages stop moving (max change
// under 0.005) or after maxSweeps. Deterministic: fixed sweep order, fixed
// damping, no clock, no randomness.
export function beliefPropagation(puzzle, grid, maxSweeps) {
  const { width: W, height: H } = puzzle;
  const N = W * H;
  const msgRow = new Float64Array(N);
  const msgCol = new Float64Array(N);
  const rowCells = new Int8Array(W);
  const rowP = new Float64Array(W);
  const colCells = new Int8Array(H);
  const colP = new Float64Array(H);
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let change = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) { rowCells[x] = grid[y * W + x]; rowP[x] = sigmoid(msgCol[y * W + x]); }
      const m = lineMessage(rowCells, puzzle.rows[y], rowP);
      for (let x = 0; x < W; x++) {
        const nv = 0.5 * msgRow[y * W + x] + 0.5 * Math.max(-20, Math.min(20, m[x]));
        const d = Math.abs(nv - msgRow[y * W + x]);
        if (d > change) change = d;
        msgRow[y * W + x] = nv;
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) { colCells[y] = grid[y * W + x]; colP[y] = sigmoid(msgRow[y * W + x]); }
      const m = lineMessage(colCells, puzzle.cols[x], colP);
      for (let y = 0; y < H; y++) {
        const nv = 0.5 * msgCol[y * W + x] + 0.5 * Math.max(-20, Math.min(20, m[y]));
        const d = Math.abs(nv - msgCol[y * W + x]);
        if (d > change) change = d;
        msgCol[y * W + x] = nv;
      }
    }
    if (change < 0.00005) break;
  }
  const beliefs = new Float64Array(N);
  for (let i = 0; i < N; i++) beliefs[i] = sigmoid(msgRow[i] + msgCol[i]);
  return beliefs;
}

// Decimation: fix the most confident cells (belief outside [0.03, 0.97]) in
// batches, propagating after each batch. Returns {status, snaps}: status is
// 'solved' | 'stuck' | 'contradiction' | 'budget', and snaps holds the grid
// state before each batch that was applied, most confident first — the
// caller can pop batches to undo decimation decisions. A belief is a
// marginal, not a proof, so a confident cell can still be wrong; a batch
// that contradicts is rolled back at once, and a wrong cell that slips
// through is caught later when search proves the core unsatisfiable, which
// is when the caller pops batches. On contradiction the grid is left at the
// last good state.
export function decimate(puzzle, grid, budget) {
  const N = grid.length;
  const snaps = [];
  for (let round = 0; round < 2; round++) {
    const beliefs = beliefPropagation(puzzle, grid, 80);
    const order = [];
    for (let i = 0; i < N; i++) {
      if (grid[i] === UNKNOWN && (beliefs[i] <= 0.03 || beliefs[i] >= 0.97)) order.push(i);
    }
    if (order.length === 0) return { status: 'stuck', snaps };
    order.sort((a, b) => Math.abs(beliefs[b] - 0.5) - Math.abs(beliefs[a] - 0.5) || a - b);
    let fixedAny = false;
    for (let start = 0; start < order.length; start += 64) {
      const snap = grid.slice();
      const end = Math.min(start + 64, order.length);
      for (let t = start; t < end; t++) {
        const cell = order[t];
        if (grid[cell] === UNKNOWN) grid[cell] = beliefs[cell] >= 0.5 ? FILLED : EMPTY;
      }
      const st = propagate(puzzle, grid, budget);
      if (st === 'solved') return { status: 'solved', snaps };
      if (st === 'contradiction') { grid.set(snap); return { status: 'contradiction', snaps }; }
      if (st === 'budget') return { status: 'budget', snaps };
      snaps.push(snap);
      fixedAny = true;
    }
    if (!fixedAny) return { status: 'stuck', snaps };
  }
  return { status: 'stuck', snaps };
}

// --- Local search on the residual core -----------------------------------
// After decimation a small core of uncertain cells can remain that cell-DFS
// cannot crack (wrong branches contradict too late). Min-conflicts search
// finishes it: start the core from the BP beliefs, energy = the sum over
// lines of the minimum flips needed to satisfy the clue (fixed cells are
// unflippable), and repeatedly flip the core cell of a violated line that
// most reduces the energy, with a random-walk step to escape minima and
// restarts from a noised assignment. Deterministic: fixed-seed PRNG, fixed
// step cap, no clock.
export function lineMinFlips(cells, clue, flip) {
  const L = cells.length;
  const k = clue.length;
  const INF = 1e9;
  const costF = new Float64Array(L);
  const costE = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    costF[i] = cells[i] === FILLED ? 0 : flip[i] ? 1 : INF;
    costE[i] = cells[i] === EMPTY ? 0 : flip[i] ? 1 : INF;
  }
  const preF = new Float64Array(L + 1);
  const preE = new Float64Array(L + 1);
  for (let i = 0; i < L; i++) { preF[i + 1] = preF[i] + costF[i]; preE[i + 1] = preE[i] + costE[i]; }
  const W = L + 1;
  const fwd = new Float64Array((k + 1) * W).fill(INF);
  for (let i = 0; i <= L; i++) fwd[i] = preE[i];
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let v = fwd[base + i - 1] + costE[i - 1];
      const s = i - len;
      if (s >= 0) {
        const blockCost = preF[i] - preF[s];
        const before = j === 1 ? preE[s] : s >= 1 ? fwd[prev + s - 1] + costE[s - 1] : INF;
        const cand = before + blockCost;
        if (cand < v) v = cand;
      }
      fwd[base + i] = v;
    }
  }
  return fwd[k * W + L];
}

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Local search on the grid's unknown cells (the rest are fixed). `beliefs`
// seeds the starting assignment. Returns a solved grid, or null. When
// `stats` is given it is filled with {steps, energy, restarts} for diagnosis.
export function localSearch(puzzle, grid, beliefs, maxSteps, stats) {
  const { width: W, height: H, rows, cols } = puzzle;
  const N = W * H;
  const core = [];
  for (let i = 0; i < N; i++) if (grid[i] === UNKNOWN) core.push(i);
  if (core.length === 0) return verify(puzzle, grid) ? grid.slice() : null;
  const assign = grid.slice();
  const rng = mulberry32((W * 1000003 + H * 9176 + core.length * 131) | 0);
  const rowFlip = [];
  const colFlip = [];
  for (let y = 0; y < H; y++) {
    const f = new Uint8Array(W);
    for (let x = 0; x < W; x++) f[x] = grid[y * W + x] === UNKNOWN ? 1 : 0;
    rowFlip.push(f);
  }
  for (let x = 0; x < W; x++) {
    const f = new Uint8Array(H);
    for (let y = 0; y < H; y++) f[y] = grid[y * W + x] === UNKNOWN ? 1 : 0;
    colFlip.push(f);
  }
  const rowBuf = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const rowCost = new Float64Array(H);
  const colCost = new Float64Array(W);
  const lineCells = (isRow, idx, out) => {
    if (isRow) { for (let x = 0; x < W; x++) out[x] = assign[idx * W + x]; }
    else { for (let y = 0; y < H; y++) out[y] = assign[y * W + idx]; }
  };
  const costOf = (isRow, idx) => {
    if (isRow) { lineCells(true, idx, rowBuf); return lineMinFlips(rowBuf, rows[idx], rowFlip[idx]); }
    lineCells(false, idx, colBuf);
    return lineMinFlips(colBuf, cols[idx], colFlip[idx]);
  };
  const seedAssign = (noise, base) => {
    for (const cell of core) {
      let v = base ? base[cell] : beliefs[cell] >= 0.5 ? FILLED : EMPTY;
      if (noise > 0 && rng() < noise) v = v === FILLED ? EMPTY : FILLED;
      assign[cell] = v;
    }
  };
  let total = 0;
  const recompute = () => {
    total = 0;
    for (let y = 0; y < H; y++) { rowCost[y] = costOf(true, y); total += rowCost[y]; }
    for (let x = 0; x < W; x++) { colCost[x] = costOf(false, x); total += colCost[x]; }
  };
  seedAssign(0);
  recompute();
  let bestEnergy = total;
  let bestAssign = assign.slice();
  if (stats) { stats.energyStart = total; stats.energy = total; stats.steps = 0; stats.restarts = 0; stats.bestEnergy = total; stats.best = bestAssign; }
  if (total === 0 && verify(puzzle, assign)) return assign;
  let sinceBest = 0;
  let restarts = 0;
  for (let step = 0; step < maxSteps; step++) {
    if (total === 0) return verify(puzzle, assign) ? assign : null;
    // A violated line, chosen at random.
    const bad = [];
    for (let y = 0; y < H; y++) if (rowCost[y] > 0) bad.push(y * 2);
    for (let x = 0; x < W; x++) if (colCost[x] > 0) bad.push(x * 2 + 1);
    if (bad.length === 0) return verify(puzzle, assign) ? assign : null;
    const pick = bad[(rng() * bad.length) | 0];
    const isRow = pick % 2 === 0;
    const idx = (pick / 2) | 0;
    // Its flippable cells.
    const cells = [];
    if (isRow) { for (let x = 0; x < W; x++) if (rowFlip[idx][x]) cells.push(idx * W + x); }
    else { for (let y = 0; y < H; y++) if (colFlip[idx][y]) cells.push(y * W + idx); }
    if (cells.length === 0) continue;
    let chosen;
    if (rng() < 0.15) {
      chosen = cells[(rng() * cells.length) | 0];
    } else {
      // Best flip by energy delta; candidates in random order, strictly
      // better wins, so ties break randomly but deterministically. At most
      // 12 candidates are evaluated, so a long line stays cheap.
      for (let t = cells.length - 1; t > 0; t--) {
        const u = (rng() * (t + 1)) | 0;
        const tmp = cells[t]; cells[t] = cells[u]; cells[u] = tmp;
      }
      let bestDelta = Infinity;
      chosen = cells[0];
      const evalCells = cells.slice(0, 12);
      for (const cell of evalCells) {
        const y = (cell / W) | 0;
        const x = cell % W;
        const oldV = assign[cell];
        const newV = oldV === FILLED ? EMPTY : FILLED;
        assign[cell] = newV;
        const nr = costOf(true, y);
        const nc = costOf(false, x);
        assign[cell] = oldV;
        const delta = nr + nc - rowCost[y] - colCost[x];
        if (delta < bestDelta) { bestDelta = delta; chosen = cell; }
      }
    }
    const y = (chosen / W) | 0;
    const x = chosen % W;
    assign[chosen] = assign[chosen] === FILLED ? EMPTY : FILLED;
    rowCost[y] = costOf(true, y);
    colCost[x] = costOf(false, x);
    total = 0;
    for (let i = 0; i < H; i++) total += rowCost[i];
    for (let i = 0; i < W; i++) total += colCost[i];
    if (total < bestEnergy) {
      bestEnergy = total;
      bestAssign = assign.slice();
      if (stats) { stats.bestEnergy = total; stats.best = bestAssign; }
      sinceBest = 0;
    } else sinceBest++;
    if (sinceBest > 800 && restarts < 5) {
      restarts++;
      sinceBest = 0;
      seedAssign(0.15, bestAssign);
      recompute();
    }
    if (stats) { stats.steps = step + 1; stats.energy = total; stats.restarts = restarts; }
  }
  return total === 0 && verify(puzzle, assign) ? assign : null;
}

// Hybrid finish: local search's best assignment is usually right everywhere
// except in the few violated lines. Freeze every core cell outside those
// lines to the assignment's values and let exact search finish the free
// cells (a handful). Returns a solved grid, or null.
export function finishFromBest(puzzle, grid, best, budget) {
  const { width: W, height: H, rows, cols } = puzzle;
  if (verify(puzzle, best)) return best.slice();
  const free = new Set();
  const rowBuf = new Int8Array(W);
  const colBuf = new Int8Array(H);
  for (let y = 0; y < H; y++) {
    const flip = new Uint8Array(W);
    for (let x = 0; x < W; x++) { rowBuf[x] = best[y * W + x]; flip[x] = grid[y * W + x] === UNKNOWN ? 1 : 0; }
    if (lineMinFlips(rowBuf, rows[y], flip) > 0) {
      for (let x = 0; x < W; x++) if (flip[x]) free.add(y * W + x);
    }
  }
  for (let x = 0; x < W; x++) {
    const flip = new Uint8Array(H);
    for (let y = 0; y < H; y++) { colBuf[y] = best[y * W + x]; flip[y] = grid[y * W + x] === UNKNOWN ? 1 : 0; }
    if (lineMinFlips(colBuf, cols[x], flip) > 0) {
      for (let y = 0; y < H; y++) if (flip[y]) free.add(y * W + x);
    }
  }
  if (free.size === 0 || free.size > 40) return null;
  const g2 = grid.slice();
  for (let i = 0; i < g2.length; i++) {
    if (g2[i] === UNKNOWN && !free.has(i)) g2[i] = best[i];
  }
  return search(puzzle, g2, budget);
}

// Solve one puzzle; always returns a grid (a solution when found, else the
// propagated partial grid with unknowns left empty, which is valid format).
// `budget` is this puzzle's own work allowance, in line solves (a count,
// never the clock); main() sizes it from the set-wide allowance.
export function solvePuzzle(puzzle, budget) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const st0 = propagate(puzzle, grid, budget);
  if (st0 === 'solved') return { grid, solved: true, budgetLeft: budget.n };
  // Small puzzles: plain search is fast; large ones go straight to BP, where
  // search alone explodes.
  if (puzzle.width * puzzle.height <= 1600) {
    const solved = search(puzzle, grid, budget);
    if (solved) return { grid: solved, solved: true, budgetLeft: budget.n };
    if (budget.n <= 0) return { grid, solved: false, budgetLeft: budget.n };
  }
  const { status: dst, snaps } = decimate(puzzle, grid, budget);
  if (dst === 'solved') return { grid, solved: true, budgetLeft: budget.n };
  if (dst !== 'budget' && budget.n > 0) {
    const beliefs = beliefPropagation(puzzle, grid, 80);
    // Local search cracks the residual core that cell-DFS thrashes on.
    const stats = {};
    const found = localSearch(puzzle, grid, beliefs, 15000, stats);
    if (found) return { grid: found, solved: true, budgetLeft: budget.n };
    // Nearly there: finish the few cells of the violated lines exactly.
    if (stats.best && stats.bestEnergy <= 8) {
      const fin = finishFromBest(puzzle, grid, stats.best, { n: 30000 });
      if (fin) return { grid: fin, solved: true, budgetLeft: budget.n };
    }
    // Search the remaining core with BP-guided branching; if the search
    // proves the core unsatisfiable, a decimation fix was wrong — pop the
    // least confident batches and try again.
    for (;;) {
      const solved = search(puzzle, grid, budget, beliefs);
      if (solved) return { grid: solved, solved: true, budgetLeft: budget.n };
      if (budget.n <= 0 || snaps.length === 0) break;
      grid.set(snaps.pop());
    }
  }
  return { grid, solved: false, budgetLeft: budget.n };
}

export function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  // Work allowances, in line solves (counts, never the clock): the set-wide
  // allowance keeps the whole run far inside the 60 s wall, and no one
  // puzzle may spend more than its cap of it, so a hard puzzle cannot starve
  // the rest of the set. Small puzzles spend almost nothing of theirs.
  const GLOBAL_BUDGET = 700000;
  // Per-puzzle cap: a puzzle that burns the whole cap still scores 0, so
  // cap the waste. i008's core defeats even a 3M-solve DFS (372k nodes,
  // neither solved nor exhausted), so 40k loses nothing there.
  const PER_PUZZLE_CAP = 40000;
  const global = { n: GLOBAL_BUDGET };
  for (const id of readdirSync(I).sort()) {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const start = Math.min(PER_PUZZLE_CAP, global.n);
    const local = { n: start };
    const { grid } = solvePuzzle(puzzle, local);
    global.n -= start - local.n;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
