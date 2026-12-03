// Nonogram solver for make.fun — Build the best nonogram solver, 2 December 2026.
//
// Strategy (all deterministic — the wall budget is spent by work counted in
// line solves, never by the clock, so two executions write the same bytes):
//   1. exact line solving (DP over block placements) to a fixed point;
//   2. failed-literal probing, work-capped: every unknown cell tried both
//      ways, a value that contradicts is ruled out, cells both trials
//      agree on are set;
//   3. depth-first search over line solving. At each node the search
//      alternates line solving with one failed-literal probing sweep
//      (global reasoning that line solving alone cannot do), then
//      branches on the first unknown cell of the most constrained line.
// A puzzle that is not finished within its work budget is answered with
// its partial grid (valid format, 0 points for that instance) so the whole
// set is always answered in format and the run stays inside the wall.
//
// Input:  /input/<id>/puzzle.txt — "<width> <height>", then one line of
//         block lengths per row, then per column; an empty clue is "0".
// Output: /output/<id>/solution.txt — one line per row, '#' filled,
//         '.' empty.
//
// Written from scratch for this bounty. The line DP is the standard
// forward/backward placement DP for nonogram lines.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---- puzzle parsing -------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ---- one line solved exactly ----------------------------------------------
// Shared scratch buffers (line solving is never re-entrant, so one set is
// enough; this avoids per-call allocation in the hot loop). Sized for the
// largest line this competition draws (70 cells, at most 35 blocks).

const MAXL = 80;
const MAXK = 40;
const _emptyBefore = new Int32Array(MAXL + 1);
const _filledBefore = new Int32Array(MAXL + 1);
const _fwd = new Uint8Array((MAXK + 1) * (MAXL + 1));
const _bwd = new Uint8Array((MAXK + 1) * (MAXL + 2));
const _canEmpty = new Uint8Array(MAXL);
const _fillMark = new Int32Array(MAXL + 1);
const _rowBuf = new Int8Array(MAXL);
const _rowOut = new Int8Array(MAXL);
const _colBuf = new Int8Array(MAXL);
const _colOut = new Int8Array(MAXL);

// `line` is the current cells, `clue` the block lengths. Writes into `out`
// every cell all consistent placements agree on. Returns false when no
// placement fits (contradiction).
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const emptyBefore = _emptyBefore;
  const filledBefore = _filledBefore;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;

  const W1 = L + 1;
  const fwd = _fwd;
  fwd.fill(0, 0, (k + 1) * W1);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = fwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1;
      }
      fwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  const W2 = L + 2;
  const bwd = _bwd;
  bwd.fill(0, 0, (k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[j * W2 + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      }
      bwd[j * W2 + i] = ok ? 1 : 0;
    }
  }

  const canEmpty = _canEmpty;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) {
      canEmpty[c] = 0;
      continue;
    }
    let e = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        e = 1;
        break;
      }
    }
    canEmpty[c] = e;
  }
  const fillMark = _fillMark;
  for (let c = 0; c <= L; c++) fillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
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
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ---- line solving to a fixed point ----------------------------------------

function lineSolve(puzzle, grid, budget, dirtyRows, dirtyCols) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = _rowBuf.subarray(0, W);
  const rowOut = _rowOut.subarray(0, W);
  const colBuf = _colBuf.subarray(0, H);
  const colOut = _colOut.subarray(0, H);
  let work = 0;
  for (let more = true; more; ) {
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
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(rowBuf, rows[y], rowOut)) return { status: 'contradiction', work };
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
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(colBuf, cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: verify(puzzle, grid) ? 'solved' : 'contradiction', work };
}

function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) {
    if (!same(lineClue(Array.from({ length: H }, (_, y) => grid[y * W + x])), cols[x])) return false;
  }
  return true;
}

// ---- failed-literal probing -------------------------------------------------

function trial(puzzle, grid, cell, value, budget) {
  const g = grid.slice();
  g[cell] = value;
  const { width: W, height: H } = puzzle;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = lineSolve(puzzle, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

function probe(puzzle, grid, budget) {
  let work = 0;
  let r = lineSolve(puzzle, grid, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work > budget) return { status: 'stuck', work };
      const a = trial(puzzle, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved', work };
      }
      const b = trial(puzzle, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work };
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          r = lineSolve(puzzle, grid, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

// ---- per-puzzle solve with a work budget -------------------------------------

// The unknown cell to branch on: the first unknown cell of the line with
// the fewest unknown cells (most constrained line first).
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// One probing sweep over the unknown cells (no repeat-until-fixpoint):
// each cell tried both ways, a contradicting value ruled out, cells both
// trials agree on set. Used at DFS nodes, where a full probe would cost
// too much; the caller re-runs line solving afterwards.
function probeOnce(puzzle, grid, budget) {
  let work = 0;
  let changed = false;
  for (let cell = 0; cell < grid.length; cell++) {
    if (grid[cell] !== UNKNOWN) continue;
    if (work > budget) return { status: 'stuck', work, changed };
    const a = trial(puzzle, grid, cell, FILLED, budget - work);
    work += a.work;
    if (a.status === 'solved') {
      grid.set(a.grid);
      return { status: 'solved', work, changed: true };
    }
    const b = trial(puzzle, grid, cell, EMPTY, budget - work);
    work += b.work;
    if (work > budget) return { status: 'stuck', work, changed };
    if (b.status === 'solved' && a.status === 'contradiction') {
      grid.set(b.grid);
      return { status: 'solved', work, changed: true };
    }
    if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work, changed };
    if (a.status === 'contradiction') {
      grid.set(b.grid);
      changed = true;
    } else if (b.status === 'contradiction') {
      grid.set(a.grid);
      changed = true;
    } else {
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
          grid[i] = a.grid[i];
          changed = true;
        }
      }
    }
  }
  return { status: 'stuck', work, changed };
}

// Work a single probe sweep may spend at one DFS node.
const NODE_PROBE_WORK = 15000;

function solvePuzzle(puzzle, budget) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  let work = 0;
  // Phase 1: full probing from the start (includes line solving).
  const p = probe(puzzle, grid, budget);
  work += p.work;
  if (p.status === 'solved') return { grid, solved: true, work };
  if (p.status === 'contradiction') return { grid, solved: false, work };
  // Phase 2: iterative DFS. At each node, line-solve, then probe one
  // sweep (cheap global reasoning), then branch on the most constrained
  // cell, FILLED first. An explicit stack: a deep tree must not blow the
  // call stack. The work budget — never the clock — cuts the search off.
  let solvedGrid = null;
  const stack = [{ grid, branch: -1, tried: 0 }];
  while (stack.length > 0 && !solvedGrid && work <= budget) {
    const frame = stack[stack.length - 1];
    if (frame.branch < 0) {
      // Settle this node: alternate line solving and one probing sweep
      // until neither moves anything.
      let settled = false;
      for (let round = 0; round < 4 && !settled; round++) {
        const r = lineSolve(puzzle, frame.grid, budget - work);
        work += r.work;
        if (work > budget) break;
        if (r.status === 'contradiction') {
          settled = true;
          stack.pop();
          break;
        }
        if (r.status === 'solved') {
          solvedGrid = frame.grid;
          settled = true;
          break;
        }
        const q = probeOnce(puzzle, frame.grid, Math.min(NODE_PROBE_WORK, budget - work));
        work += q.work;
        if (work > budget) break;
        if (q.status === 'solved') {
          solvedGrid = frame.grid;
          settled = true;
          break;
        }
        if (q.status === 'contradiction') {
          settled = true;
          stack.pop();
          break;
        }
        if (!q.changed) settled = true;
      }
      if (solvedGrid || stack.length === 0 || stack[stack.length - 1] !== frame) continue;
      if (work > budget) break;
      const cell = branchCell(puzzle, frame.grid);
      if (cell < 0) {
        stack.pop();
        continue;
      }
      frame.branch = cell;
      frame.tried = 0;
    }
    if (frame.tried < 2) {
      const v = frame.tried === 0 ? FILLED : EMPTY;
      frame.tried++;
      const h = frame.grid.slice();
      h[frame.branch] = v;
      stack.push({ grid: h, branch: -1, tried: 0 });
    } else {
      stack.pop();
    }
  }
  if (solvedGrid) return { grid: solvedGrid, solved: true, work };
  return { grid, solved: false, work };
}

// ---- main: one wall, budgeted by work ---------------------------------------
// Fixed per-puzzle work budgets (no clock is read anywhere, so two runs
// agree). Calibrated on the practice set; see SOLVER-NOTES.md.

function budgetFor(puzzle) {
  const side = Math.max(puzzle.width, puzzle.height);
  if (side <= 30) return 40000;
  if (side <= 50) return 100000;
  return 80000;
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(puzzle, budgetFor(puzzle));
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puzzle, grid));
}
