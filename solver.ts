// Two-phase Rubik's Cube solver, written from scratch for make.fun's
// rubiks-cube-solver-01 bounty.
//
// The algorithm is Herbert Kociemba's two-phase algorithm, implemented here
// from its published description: a cubie model (corner/edge permutation and
// orientation), coordinates for the phase-1 subgroup G1 (corner twist,
// edge flip, E-slice position) and for the phase-2 coordinates inside G1
// (corner permutation, U/D-edge permutation, E-slice permutation), move
// tables and pruning tables generated at runtime by breadth-first search,
// and iterative-deepening A* (IDA*) in both phases with fixed, deterministic
// node budgets (never the wall clock, so two runs agree byte for byte).
//
// Move numbering: move = face * 3 + power, faces U R F D L B in that order,
// power 0 = clockwise quarter turn, 1 = half turn, 2 = counter-clockwise
// quarter turn. That matches the kit's cube.mjs, which is the spec for the
// facelet string and the 18 moves.

export const FACES = 'URFDLB';
export const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAMES.push(FACES[f] + ['', '2', "'"][p]);
}

// The six basic face turns as cubie transforms, in the kit's convention:
// applying a transform t to a cubie state s gives
//   cp[to] = s.cp[t.cp[to]], co[to] = (s.co[t.cp[to]] + t.co[to]) % 3
//   ep[to] = s.ep[t.ep[to]], eo[to] = (s.eo[t.ep[to]] + t.eo[to]) % 2
// Corners are URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges are
// UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

interface Transform {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function identityTransform(): Transform {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Compose transforms: apply a first, then b.
function compose(a: Transform, b: Transform): Transform {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = a.cp[b.cp[to]];
    co[to] = (a.co[b.cp[to]] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = a.ep[b.ep[to]];
    eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// All 18 move transforms.
const MOVES: Transform[] = [];
for (let f = 0; f < 6; f++) {
  const basic: Transform = { cp: BASIC_CP[f], co: BASIC_CO[f], ep: BASIC_EP[f], eo: BASIC_EO[f] };
  let t = identityTransform();
  for (let k = 0; k < 3; k++) {
    t = compose(t, basic);
    MOVES.push(t);
  }
}
// Phase-2 moves (the G1 generators): U U2 U' D D2 D' R2 L2 F2 B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---- factorials, binomials -------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) CNK[n][k] = 0;
    else if (k === 0 || k === n) CNK[n][k] = 1;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// ---- coordinate encode / decode -------------------------------------------
// Corner twist: base-3 number of co[0..6]; co[7] follows from the sum rule.
function twistEncode(co: number[]): number {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
}
function twistDecode(idx: number, co: number[]): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = idx % 3;
    sum += co[i];
    idx = (idx / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
}
// Edge flip: base-2 number of eo[0..10]; eo[11] follows from the parity rule.
function flipEncode(eo: number[]): number {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
}
function flipDecode(idx: number, eo: number[]): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = idx % 2;
    sum += eo[i];
    idx = (idx / 2) | 0;
  }
  eo[11] = sum % 2;
}
// E-slice coordinate: combination rank of the positions of the four slice
// edges (FR FL BL BR, ids 8..11) among the twelve edge positions.
// Solved slice = positions 8,9,10,11 -> rank 494.
const SLICE_SOLVED = 494;
function sliceEncode(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}
function sliceDecode(idx: number, isSlice: boolean[]): void {
  for (let i = 0; i < 12; i++) isSlice[i] = false;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CNK[p + 1][k] <= idx) p++;
    isSlice[p] = true;
    idx -= CNK[p][k];
  }
}
// Permutation coordinate: Lehmer code (factorial number system).
function permEncode(p: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[n - 1 - i];
  }
  return idx;
}
function permDecode(idx: number, n: number, p: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    p[i] = avail[d];
    avail.splice(d, 1);
  }
}

// ---- facelet string -> cubie state -----------------------------------------
// Corner facelet positions (Kociemba order, faces U R F D L B).
const F = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [F('U', 9), F('R', 1), F('F', 3)],
  [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)],
  [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)],
  [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)],
  [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [F('U', 6), F('R', 2)],
  [F('U', 8), F('F', 2)],
  [F('U', 4), F('L', 2)],
  [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)],
  [F('D', 2), F('F', 8)],
  [F('D', 4), F('L', 8)],
  [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)],
  [F('F', 4), F('L', 6)],
  [F('B', 6), F('L', 4)],
  [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export function cubeFromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply move m to a cubie state in place (temp arrays reused by caller).
function applyMove(c: Cubie, m: number, tcp: number[], tep: number[]): void {
  const t = MOVES[m];
  for (let to = 0; to < 8; to++) {
    tcp[to] = c.cp[t.cp[to]];
  }
  for (let to = 0; to < 8; to++) {
    c.cp[to] = tcp[to];
  }
  for (let to = 0; to < 8; to++) {
    tcp[to] = (c.co[t.cp[to]] + t.co[to]) % 3;
  }
  for (let to = 0; to < 8; to++) c.co[to] = tcp[to];
  for (let to = 0; to < 12; to++) tep[to] = c.ep[t.ep[to]];
  for (let to = 0; to < 12; to++) c.ep[to] = tep[to];
  for (let to = 0; to < 12; to++) tep[to] = (c.eo[t.ep[to]] + t.eo[to]) % 2;
  for (let to = 0; to < 12; to++) c.eo[to] = tep[to];
}

function inverseMove(m: number): number {
  return (m / 3 | 0) * 3 + (2 - (m % 3));
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---- move tables ------------------------------------------------------------
// Phase-1 coordinate move tables: twistMove[2187 * 18], flipMove[2048 * 18],
// sliceMove[495 * 18], indexed coord * 18 + move.
let twistMove: Uint16Array;
let flipMove: Uint16Array;
let sliceMove: Uint16Array;
// Phase-2 coordinate move tables over the 10 G1 moves:
// cpMove[40320 * 10], epMove[40320 * 10] (U/D edges), spMove[24 * 10].
let cpMove: Uint16Array;
let epMove: Uint16Array;
let spMove: Uint8Array;
// Pruning tables (Int8, -1 = unreached by the BFS, otherwise the depth):
// sliceTwist[slice * 2187 + twist], sliceFlip[slice * 2048 + flip],
// cpSlice[cp * 24 + slicePerm], epSlice[ep * 24 + slicePerm].
let sliceTwistPrune: Int8Array;
let sliceFlipPrune: Int8Array;
let cpSlicePrune: Int8Array;
let epSlicePrune: Int8Array;
let tablesReady = false;

function buildMoveTables(): void {
  twistMove = new Uint16Array(2187 * 18);
  const co = new Array(8);
  const nco = new Array(8);
  for (let t = 0; t < 2187; t++) {
    twistDecode(t, co);
    for (let m = 0; m < 18; m++) {
      const tr = MOVES[m];
      for (let to = 0; to < 8; to++) nco[to] = (co[tr.cp[to]] + tr.co[to]) % 3;
      twistMove[t * 18 + m] = twistEncode(nco);
    }
  }
  flipMove = new Uint16Array(2048 * 18);
  const eo = new Array(12);
  const neo = new Array(12);
  for (let f = 0; f < 2048; f++) {
    flipDecode(f, eo);
    for (let m = 0; m < 18; m++) {
      const tr = MOVES[m];
      for (let to = 0; to < 12; to++) neo[to] = (eo[tr.ep[to]] + tr.eo[to]) % 2;
      flipMove[f * 18 + m] = flipEncode(neo);
    }
  }
  sliceMove = new Uint16Array(495 * 18);
  const isSlice = new Array(12);
  const nSlice = new Array(12);
  for (let s = 0; s < 495; s++) {
    sliceDecode(s, isSlice);
    for (let m = 0; m < 18; m++) {
      const tr = MOVES[m];
      for (let to = 0; to < 12; to++) nSlice[to] = isSlice[tr.ep[to]];
      // encode from the boolean array: positions of the slice edges
      let idx = 0;
      let k = 1;
      for (let pos = 0; pos < 12; pos++) {
        if (nSlice[pos]) {
          idx += CNK[pos][k];
          k++;
        }
      }
      sliceMove[s * 18 + m] = idx;
    }
  }
  cpMove = new Uint16Array(40320 * 10);
  const cp = new Array(8);
  const ncp = new Array(8);
  for (let c = 0; c < 40320; c++) {
    permDecode(c, 8, cp);
    for (let i = 0; i < 10; i++) {
      const tr = MOVES[P2_MOVES[i]];
      for (let to = 0; to < 8; to++) ncp[to] = cp[tr.cp[to]];
      cpMove[c * 10 + i] = permEncode(ncp, 8);
    }
  }
  epMove = new Uint16Array(40320 * 10);
  const ep8 = new Array(8);
  const nep8 = new Array(8);
  for (let e = 0; e < 40320; e++) {
    permDecode(e, 8, ep8);
    for (let i = 0; i < 10; i++) {
      const tr = MOVES[P2_MOVES[i]];
      for (let to = 0; to < 8; to++) nep8[to] = ep8[tr.ep[to]];
      epMove[e * 10 + i] = permEncode(nep8, 8);
    }
  }
  spMove = new Uint8Array(24 * 10);
  const sp = new Array(4);
  const nsp = new Array(4);
  for (let s = 0; s < 24; s++) {
    permDecode(s, 4, sp);
    for (let i = 0; i < 10; i++) {
      const tr = MOVES[P2_MOVES[i]];
      for (let to = 0; to < 4; to++) nsp[to] = sp[tr.ep[8 + to] - 8];
      spMove[s * 10 + i] = permEncode(nsp, 4);
    }
  }
}

// Breadth-first search over a pair of coordinates. moveA / moveB are the
// move tables (stride nMoves), sizes sizeA / sizeB; the start pair is
// (startA, startB). Returns an Int8Array of depths indexed a * sizeB + b.
function bfsPair(
  sizeA: number,
  sizeB: number,
  moveA: Uint16Array | Uint8Array,
  moveB: Uint16Array | Uint8Array,
  nMoves: number,
  startA: number,
  startB: number,
): Int8Array {
  const total = sizeA * sizeB;
  const depth = new Int8Array(total);
  depth.fill(-1);
  const qA = new Int32Array(total);
  const qB = new Int32Array(total);
  let head = 0;
  let tail = 0;
  depth[startA * sizeB + startB] = 0;
  qA[tail] = startA;
  qB[tail] = startB;
  tail++;
  while (head < tail) {
    const a = qA[head];
    const b = qB[head];
    head++;
    const d = depth[a * sizeB + b];
    const nd = d + 1;
    for (let m = 0; m < nMoves; m++) {
      const na = moveA[a * nMoves + m];
      const nb = moveB[b * nMoves + m];
      const idx = na * sizeB + nb;
      if (depth[idx] < 0) {
        depth[idx] = nd;
        qA[tail] = na;
        qB[tail] = nb;
        tail++;
      }
    }
  }
  return depth;
}

export function initTables(): void {
  if (tablesReady) return;
  buildMoveTables();
  sliceTwistPrune = bfsPair(495, 2187, sliceMove, twistMove, 18, SLICE_SOLVED, 0);
  sliceFlipPrune = bfsPair(495, 2048, sliceMove, flipMove, 18, SLICE_SOLVED, 0);
  cpSlicePrune = bfsPair(40320, 24, cpMove, spMove, 10, 0, 0);
  epSlicePrune = bfsPair(40320, 24, epMove, spMove, 10, 0, 0);
  tablesReady = true;
}

// ---- search -----------------------------------------------------------------
// Fixed deterministic node budgets: the search never reads the clock, so two
// runs produce identical output. One shared per-cube budget caps the total
// work; the improvement rounds only run while budget remains.
const PER_CUBE_NODE_BUDGET = 20000000;

// Allowed next moves after a move of face `last` (index last + 1, so 0 is
// "no previous move"): no face twice running, and opposite faces only in
// the order U D, R L, F B. The opposite faces commute (they move disjoint
// cubies), so a sequence with D immediately after U reaches the same state
// as U immediately after D; keeping only one order removes every duplicate
// sequence without losing any state or length. The same rule draws the
// competition's scrambles.
// NEXT2 holds positions into P2_MOVES rather than move numbers.
const NEXT2: number[][] = [];
for (let last = -1; last < 6; last++) {
  const idx: number[] = [];
  for (let i = 0; i < P2_MOVES.length; i++) {
    const face = (P2_MOVES[i] / 3) | 0;
    if (last >= 0 && (face === last || (last >= 3 && face === last - 3))) continue;
    idx.push(i);
  }
  NEXT2.push(idx);
}
// True for the ten phase-2 moves.
const IS_P2_MOVE: boolean[] = new Array(18).fill(false);
for (const m of P2_MOVES) IS_P2_MOVE[m] = true;

// Deterministic phase-1 move orders. Different orders visit different
// parts of the search tree first, so later enumeration rounds collect
// fresh, diverse G1 endpoints instead of the same cluster again.
const MOVE_ORDER_0 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const MOVE_ORDER_1 = [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
const MOVE_ORDER_2 = [3, 4, 5, 0, 1, 2, 9, 10, 11, 6, 7, 8, 15, 16, 17, 12, 13, 14];

interface Endpoint {
  moves: number[];
  cp: number;
  ep: number;
  sp: number;
  key: number;
}

interface SearchState {
  spent: number;
  limit: number;
  aborted: boolean;
}

function phase2Heuristic(cp: number, ep: number, sp: number): number {
  const a = cpSlicePrune[cp * 24 + sp];
  const b = epSlicePrune[ep * 24 + sp];
  return a > b ? a : b;
}

// IDA* inside G1 from one endpoint, searching depths from the heuristic
// up to maxDepthLimit. Returns the phase-2 move list, or null when the node
// budget ran out before a solution was found. The node cap is cumulative
// across the deepening iterations, so one call can never spend more than
// nodeCap nodes in total. lastFace1 is the face of the last phase-1 move:
// the first phase-2 move must not repeat it or its lower opposite, so the
// joined sequence stays in canonical form.
function solvePhase2(ep0: Endpoint, st: SearchState, nodeCap: number, maxDepthLimit: number, lastFace1: number): number[] | null {
  const path: number[] = [];
  const cap = Math.min(nodeCap, st.limit - st.spent);
  let used = 0;
  let aborted = false;
  let result: number[] | null = null;

  function dfs(cp: number, ep: number, sp: number, depth: number, maxDepth: number, prevFace: number): boolean {
    if (aborted || result !== null) return result !== null;
    used++;
    if (used > cap) {
      aborted = true;
      return false;
    }
    if (cp === 0 && ep === 0 && sp === 0) {
      result = path.slice();
      return true;
    }
    if (depth === maxDepth) return false;
    const h = phase2Heuristic(cp, ep, sp);
    if (depth + h > maxDepth) return false;
    const next = NEXT2[prevFace + 1];
    for (let ni = 0; ni < next.length; ni++) {
      const i = next[ni];
      const m = P2_MOVES[i];
      path.push(m);
      if (
        dfs(cpMove[cp * 10 + i], epMove[ep * 10 + i], spMove[sp * 10 + i], depth + 1, maxDepth, (m / 3) | 0)
      ) {
        return true;
      }
      path.pop();
      if (aborted) return false;
    }
    return false;
  }

  const h0 = phase2Heuristic(ep0.cp, ep0.ep, ep0.sp);
  for (let maxDepth = h0; maxDepth <= maxDepthLimit; maxDepth++) {
    aborted = false;
    result = null;
    path.length = 0;
    if (dfs(ep0.cp, ep0.ep, ep0.sp, 0, maxDepth, lastFace1)) break;
    if (aborted) {
      st.spent += used;
      return null;
    }
    if (result !== null) break;
  }
  st.spent += used;
  return result;
}

// Merge adjacent moves on the same face (e.g. U followed by U2 becomes U').
function simplify(moves: number[]): number[] {
  const stack: number[] = []; // quarter-turn counts 1..3 per entry
  const faces: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const q = (m % 3) + 1;
    const n = faces.length;
    if (n > 0 && faces[n - 1] === face) {
      const sum = (stack[n - 1] + q) % 4;
      if (sum === 0) {
        stack.pop();
        faces.pop();
      } else {
        stack[n - 1] = sum;
      }
    } else {
      faces.push(face);
      stack.push(q);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < faces.length; i++) out.push(faces[i] * 3 + (stack[i] - 1));
  return out;
}

export function solveCube(facelets: string): string {
  initTables();
  const start = cubeFromFacelets(facelets.trim());
  if (start === null) return '';
  if (isSolved(start)) return '';
  const st: SearchState = { spent: 0, limit: PER_CUBE_NODE_BUDGET, aborted: false };

  const tw0 = twistEncode(start.co);
  const fl0 = flipEncode(start.eo);
  const sl0 = sliceEncode(start.ep);
  const h0 = Math.max(sliceTwistPrune[sl0 * 2187 + tw0], sliceFlipPrune[sl0 * 2048 + fl0]);

  // Phase-1 DFS that records every G1 state it reaches (at any depth up to
  // maxDepth) as an endpoint, in the given move order. Different orders
  // visit different parts of the tree first, so later rounds see fresh,
  // diverse endpoints instead of the same cluster again. The search tracks
  // only the three phase-1 coordinates; the cubie state of an endpoint is
  // rebuilt by replaying its path, which keeps the per-node cost to a few
  // table lookups.
  function collectEndpoints(maxDepth: number, maxCount: number, order: number[], nodeCap: number): Endpoint[] {
    const found: Endpoint[] = [];
    const keys = new Set<number>();
    const path: number[] = [];
    let used = 0;
    let aborted = false;
    const cap = Math.min(nodeCap, st.limit - st.spent);

    function record(): void {
      // An endpoint whose last move is itself a phase-2 move is covered by
      // the G1 state one move earlier (a phase-2 move keeps a G1 state in
      // G1, and vice versa), which is shorter and can start its phase 2
      // with that same move, so it is skipped to save work.
      if (path.length > 0 && IS_P2_MOVE[path[path.length - 1]]) return;
      const c: Cubie = {
        cp: start.cp.slice(),
        co: start.co.slice(),
        ep: start.ep.slice(),
        eo: start.eo.slice(),
      };
      const tcp = new Array(8);
      const tep = new Array(12);
      for (const m of path) applyMove(c, m, tcp, tep);
      const ep8 = new Array(8);
      const sp = new Array(4);
      for (let i = 0; i < 8; i++) ep8[i] = c.ep[i];
      for (let i = 0; i < 4; i++) sp[i] = c.ep[8 + i] - 8;
      const cpC = permEncode(c.cp, 8);
      const epC = permEncode(ep8, 8);
      const spC = permEncode(sp, 4);
      const key = cpC * 40320 * 24 + epC * 24 + spC;
      if (keys.has(key)) return;
      keys.add(key);
      found.push({ moves: path.slice(), cp: cpC, ep: epC, sp: spC, key });
    }

    function dfs(tw: number, fl: number, sl: number, depth: number, prevFace: number): void {
      if (aborted || found.length >= maxCount) return;
      used++;
      if (used > cap) {
        aborted = true;
        return;
      }
      if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) {
        record();
        // Do not return: deeper G1 states below this one are different
        // endpoints and may have an easier phase 2.
      }
      if (depth === maxDepth) return;
      const h = Math.max(sliceTwistPrune[sl * 2187 + tw], sliceFlipPrune[sl * 2048 + fl]);
      if (depth + h > maxDepth) return;
      for (let oi = 0; oi < 18; oi++) {
        const m = order[oi];
        const face = (m / 3) | 0;
        if (face === prevFace || (prevFace >= 3 && face === prevFace - 3)) continue;
        path.push(m);
        dfs(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, face);
        path.pop();
        if (aborted || found.length >= maxCount) return;
      }
    }

    dfs(tw0, fl0, sl0, 0, -1);
    st.spent += used;
    return found;
  }

  // The shortest phase-1 depth, found cheaply (one endpoint per depth).
  let d1min = -1;
  for (let depth = h0; depth <= 12; depth++) {
    const eps = collectEndpoints(depth, 1, MOVE_ORDER_0, 400000);
    if (eps.length > 0) {
      d1min = depth;
      break;
    }
    if (st.spent >= st.limit) break;
  }
  if (d1min < 0) d1min = h0;

  let best: number[] | null = null;
  let bestLen = 99;
  // What each endpoint has already been tried at: the deepest phase-2
  // bound attempted, and how many nodes that attempt spent. An endpoint
  // that failed cheaply (no solution at that depth) is worth retrying at
  // a deeper bound; one that already burned a large budget is not.
  const triedMax = new Map<number, number>();
  const triedNodes = new Map<number, number>();

  // Try a batch of endpoints in order of increasing lower bound on the
  // total (phase-1 depth + phase-2 heuristic), and only up to the depth
  // that would reach the target total. An endpoint is only searched when
  // it can still beat the best total found so far.
  function tryEndpoints(eps: Endpoint[], nodeCap: number, targetTotal: number): void {
    const scored = eps.map((e) => ({
      e,
      d1: e.moves.length,
      h2: phase2Heuristic(e.cp, e.ep, e.sp),
    }));
    scored.sort((a, b) => a.d1 + a.h2 - (b.d1 + b.h2) || a.h2 - b.h2);
    for (const s of scored) {
      if (bestLen <= 19) return;
      if (st.spent >= st.limit) return;
      const maxD2 = Math.min(18, Math.min(bestLen - 1, targetTotal) - s.d1);
      if (maxD2 < s.h2) continue;
      const prevMax = triedMax.get(s.e.key) ?? -1;
      const prevNodes = triedNodes.get(s.e.key) ?? 0;
      if (maxD2 <= prevMax) continue;
      if (prevMax >= 0 && prevNodes >= 50000) continue;
      const lastFace1 = s.e.moves.length === 0 ? -1 : (s.e.moves[s.e.moves.length - 1] / 3) | 0;
      const before = st.spent;
      const p2 = solvePhase2(s.e, st, nodeCap, maxD2, lastFace1);
      triedMax.set(s.e.key, maxD2);
      triedNodes.set(s.e.key, st.spent - before);
      if (p2 === null) continue;
      const total = simplify(s.e.moves.concat(p2));
      if (total.length < bestLen) {
        best = total;
        bestLen = total.length;
      }
    }
  }

  // Enumerate endpoints depth by depth, starting at the minimal phase-1
  // depth: the best totals come from small phase-1 depths (a deeper
  // phase 1 rarely pays for itself in phase 2), so the shallow endpoints
  // are tried first, then one and two depths deeper for fresh ones. The
  // enumeration caps are generous because the phase-1 search now costs
  // only a few table lookups per node (the cubie state is rebuilt only
  // for endpoints), so a million-plus nodes still run in well under a
  // second per cube on this machine.
  let first: Endpoint[] = [];
  for (let d = d1min; d <= Math.min(12, d1min + 3) && bestLen > 19 && st.spent < st.limit; d++) {
    const eps = collectEndpoints(d, 2500, MOVE_ORDER_0, 8000000);
    if (d === d1min) first = eps;
    tryEndpoints(eps, 600000, 21);
    // Hard cubes have no endpoint at all under 21; retry the same batch
    // one move deeper (cheap failures are retried, expensive ones are not).
    if (best === null && st.spent < st.limit) tryEndpoints(eps, 600000, 22);
  }

  // A diverse batch (reversed move order) at one depth deeper if still long.
  if ((bestLen > 20 || best === null) && st.spent < st.limit) {
    const second = collectEndpoints(Math.min(12, d1min + 2), 2500, MOVE_ORDER_1, 8000000);
    tryEndpoints(second, 600000, best === null ? 22 : 20);
  }
  // One more diverse batch (rotated face order) if still nothing or long.
  if ((bestLen > 21 || best === null) && st.spent < st.limit) {
    const third = collectEndpoints(Math.min(12, d1min + 1), 2500, MOVE_ORDER_2, 8000000);
    tryEndpoints(third, 600000, best === null ? 22 : 21);
  }
  if (best === null) {
    // Safety net: a fresh large budget on the first endpoint found, so an
    // answer is still produced even on a pathological cube.
    const eps = first.length > 0 ? first : collectEndpoints(d1min, 1, MOVE_ORDER_0, 400000);
    if (eps.length > 0) {
      const saveLimit = st.limit;
      st.limit = st.spent + 10000000;
      const lastFace1 = eps[0].moves.length === 0 ? -1 : (eps[0].moves[eps[0].moves.length - 1] / 3) | 0;
      const p2 = solvePhase2(eps[0], st, 10000000, 18, lastFace1);
      st.limit = saveLimit;
      if (p2 !== null) best = simplify(eps[0].moves.concat(p2));
    }
  }
  if (best === null) return '';
  // Verify by replaying the moves on the cube.
  const tcp = new Array(8);
  const tep = new Array(12);
  const check: Cubie = {
    cp: start.cp.slice(),
    co: start.co.slice(),
    ep: start.ep.slice(),
    eo: start.eo.slice(),
  };
  for (const m of best) applyMove(check, m, tcp, tep);
  if (!isSolved(check)) {
    throw new Error('internal error: solution does not solve the cube');
  }
  return best.map((m) => MOVE_NAMES[m]).join(' ');
}
