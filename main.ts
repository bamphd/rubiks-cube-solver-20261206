// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
// Kociemba two-phase search written for this entry: coordinates and pruning
// tables are generated at startup, the search is budgeted by node count
// (never by the clock), so two runs write identical bytes.
// Reads /input/<id>/cube.txt (54-letter facelet string, faces U R F D L B),
// writes /output/<id>/solution.txt (moves in half-turn metric).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Tunable constants (bench-tuned; see CHECKPOINT.md).
const TOTAL_NODES = 36000000;
const PHASE1_MAX_DEPTH = 12;
const STOP_AT = 15;

const FACES = 'URFDLB';
const SOLVED_FACELETS =
  'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// Cubie model (kit generator/subject/cube.mjs spec): corners URF UFL ULB UBR
// DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter turns as cubie permutations (kit spec, faces U R F D L B).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// All 18 moves (face * 3 + power) as single cubie transforms, composed once.
type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
function composeMove(a: Cubie, b: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = b.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = b.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
const IDENTITY: Cubie = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};
const MOVES: Cubie[] = [];
for (let face = 0; face < 6; face++) {
  let cur = IDENTITY;
  for (let power = 0; power < 3; power++) { cur = composeMove(cur, BASIC[face]); MOVES.push(cur); }
}
// Inverse move number: quarter <-> counter-quarter, half stays.
const INVERSE = MOVES.map((_, m) => (m % 3 === 1 ? m : m + (m % 3 === 0 ? 2 : -2)));

const TMP_CP = new Array(8), TMP_CO = new Array(8), TMP_EP = new Array(12), TMP_EO = new Array(12);
function applyMove(c: Cubie, m: number): void {
  const mv = MOVES[m];
  for (let i = 0; i < 8; i++) { TMP_CP[i] = c.cp[i]; TMP_CO[i] = c.co[i]; }
  for (let i = 0; i < 12; i++) { TMP_EP[i] = c.ep[i]; TMP_EO[i] = c.eo[i]; }
  for (let to = 0; to < 8; to++) { const f = mv.cp[to]; c.cp[to] = TMP_CP[f]; c.co[to] = (TMP_CO[f] + mv.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = mv.ep[to]; c.ep[to] = TMP_EP[f]; c.eo[to] = (TMP_EO[f] + mv.eo[to]) % 2; }
}
function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet string -> cubie (kit spec); null when it names no real cube.
function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = cloneCubie(IDENTITY);
  const seenC = new Set<number>(), seenE = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- Coordinates ----
// Phase 1: twist (2187), flip (2048), UD-slice combination (495).
// Phase 2 (inside G1): corner perm (40320), UD-edge perm (40320), slice perm (24).
const COMB: number[][] = [];
for (let n = 0; n <= 12; n++) { COMB.push([]); for (let k = 0; k <= 12; k++) COMB[n].push(k === 0 || k === n ? 1 : (k > n ? 0 : 0)); }
for (let n = 1; n <= 12; n++) for (let k = 1; k < n; k++) COMB[n][k] = COMB[n - 1][k - 1] + COMB[n - 1][k];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function coOfTwist(t: number): number[] {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function eoOfFlip(f: number): number[] {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f = (f / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
function sliceOf(ep: number[]): number {
  const p: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  const v = COMB[p[3]][4] + COMB[p[2]][3] + COMB[p[1]][2] + COMB[p[0]][1];
  return 494 - v;
}
function epOfSlice(s: number): number[] {
  let v = 494 - s;
  const p = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (COMB[n + 1][k] <= v) n++;
    p[k - 1] = n;
    v -= COMB[n][k];
  }
  const ep = new Array(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[p[i]] = 8 + i;
  let next = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
  return ep;
}
function permIndex(p: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function permOfIndex(idx: number, n: number): number[] {
  const avail = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (idx / f) | 0;
    idx -= k * f;
    p[i] = avail.splice(k, 1)[0];
  }
  return p;
}
const cornerOf = (cp: number[]): number => permIndex(cp, 8);
const udEdgeOf = (ep: number[]): number => permIndex(ep.slice(0, 8), 8);
const slicePermOf = (ep: number[]): number => permIndex(ep.slice(8).map((x) => x - 8), 4);

// ---- Move tables (coord x 18), built by decode -> apply -> encode ----
function buildMoveTable(size: number, decode: (c: number) => Cubie, encode: (c: Cubie) => number): Uint32Array {
  const table = new Uint32Array(size * 18);
  for (let c = 0; c < size; c++) {
    const base = decode(c);
    for (let m = 0; m < 18; m++) {
      const cc = cloneCubie(base);
      applyMove(cc, m);
      table[c * 18 + m] = encode(cc);
    }
  }
  return table;
}
const twistMove = buildMoveTable(2187, (c) => ({ ...cloneCubie(IDENTITY), co: coOfTwist(c) }), (c) => twistOf(c.co));
const flipMove = buildMoveTable(2048, (c) => ({ ...cloneCubie(IDENTITY), eo: eoOfFlip(c) }), (c) => flipOf(c.eo));
const sliceMove = buildMoveTable(495, (c) => ({ ...cloneCubie(IDENTITY), ep: epOfSlice(c) }), (c) => sliceOf(c.ep));
const cornerMove = buildMoveTable(40320, (c) => ({ ...cloneCubie(IDENTITY), cp: permOfIndex(c, 8) }), (c) => cornerOf(c.cp));
const udEdgeMove = buildMoveTable(40320, (c) => {
  const ep = permOfIndex(c, 8).concat([8, 9, 10, 11]);
  return { ...cloneCubie(IDENTITY), ep };
}, (c) => udEdgeOf(c.ep));
const slicePermMove = buildMoveTable(24, (c) => {
  const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permOfIndex(c, 4).map((x) => x + 8));
  return { ...cloneCubie(IDENTITY), ep };
}, (c) => slicePermOf(c.ep));

// ---- Pruning tables by BFS from the solved coordinate ----
function buildPruning(sizeA: number, sizeB: number, moveA: Uint32Array, moveB: Uint32Array, moves: number[]): Uint8Array {
  const total = sizeA * sizeB;
  const dist = new Uint8Array(total).fill(255);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const state = queue[head++];
    const a = (state / sizeB) | 0, b = state % sizeB;
    const d = dist[state] + 1;
    for (const m of moves) {
      const ns = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
      if (dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const pruneTwistSlice = buildPruning(2187, 495, twistMove, sliceMove, ALL_MOVES);
const pruneFlipSlice = buildPruning(2048, 495, flipMove, sliceMove, ALL_MOVES);
const pruneCornerSlice = buildPruning(40320, 24, cornerMove, slicePermMove, PHASE2_MOVES);
const pruneEdgeSlice = buildPruning(40320, 24, udEdgeMove, slicePermMove, PHASE2_MOVES);

// ---- Search: anytime two-phase IDA* under a global node budget ----
// Per-depth move-ordering scratch (phase 1 depth <= 12, phase 2 depth <= 24).
const CAND1: Int32Array[] = [], CANDH1: Int32Array[] = [];
for (let d = 0; d <= 12; d++) { CAND1.push(new Int32Array(18)); CANDH1.push(new Int32Array(18)); }
const CAND2: Int32Array[] = [], CANDH2: Int32Array[] = [];
for (let d = 0; d <= 24; d++) { CAND2.push(new Int32Array(10)); CANDH2.push(new Int32Array(10)); }
let nodes = 0;
let nodeLimit = Number.POSITIVE_INFINITY;
let aborted = false;
function countNode(): void {
  nodes++;
  if ((nodes & 2047) === 0 && nodes >= nodeLimit) aborted = true;
}
function allowedFace(face: number, lastFace: number): boolean {
  if (lastFace < 0) return true;
  if (face === lastFace) return false;
  const opp = lastFace < 3 ? lastFace + 3 : lastFace - 3;
  if (face === opp && face < lastFace) return false;
  return true;
}

// Phase 2 solve inside G1, at most maxDepth moves. optimal=true runs IDA*
// (bounds h0, h0+1, ...); optimal=false takes the first solution under one
// generous bound (fast fallback for pass A).
function phase2Solve(corner: number, udEdge: number, slicePerm: number,
  maxDepth: number, lastFace: number, optimal: boolean): number[] | null {
  const h0 = Math.max(pruneCornerSlice[corner * 24 + slicePerm], pruneEdgeSlice[udEdge * 24 + slicePerm]);
  if (h0 > maxDepth) return null;
  const path: number[] = [];
  let found: number[] | null = null;
  function dfs(c: number, e: number, s: number, depth: number, bound: number, lf: number): boolean {
    if (aborted) return true;
    countNode();
    if (c === 0 && e === 0 && s === 0) { found = path.slice(); return true; }
    const h = Math.max(pruneCornerSlice[c * 24 + s], pruneEdgeSlice[e * 24 + s]);
    if (depth + h > bound) return false;
    // Order moves by child heuristic (ascending), ties by move number.
    // Scratch rows are per-depth so recursion never clobbers a parent's list.
    const cand = CAND2[depth], candH = CANDH2[depth];
    let nCand = 0;
    for (const m of PHASE2_MOVES) {
      const face = (m / 3) | 0;
      if (!allowedFace(face, lf)) continue;
      const nc = cornerMove[c * 18 + m], ne = udEdgeMove[e * 18 + m], ns = slicePermMove[s * 18 + m];
      const nh = Math.max(pruneCornerSlice[nc * 24 + ns], pruneEdgeSlice[ne * 24 + ns]);
      if (depth + 1 + nh > bound) continue;
      let k = nCand++;
      cand[k] = m; candH[k] = nh;
      while (k > 0 && candH[k - 1] > nh) { cand[k] = cand[k - 1]; candH[k] = candH[k - 1]; k--; }
      cand[k] = m; candH[k] = nh;
    }
    for (let ci = 0; ci < nCand; ci++) {
      const m = cand[ci];
      const face = (m / 3) | 0;
      path.push(m);
      if (dfs(cornerMove[c * 18 + m], udEdgeMove[e * 18 + m], slicePermMove[s * 18 + m], depth + 1, bound, face)) return true;
      path.pop();
      if (aborted) return true;
    }
    return false;
  }
  if (!optimal) {
    return dfs(corner, udEdge, slicePerm, 0, Math.min(maxDepth, h0 + 8), lastFace) ? found : null;
  }
  for (let bound = h0; bound <= maxDepth; bound++) {
    if (dfs(corner, udEdge, slicePerm, 0, bound, lastFace)) return found;
    if (aborted) return null;
  }
  return null;
}

// Inverse cubie: solving the inverse and inverting the move list solves the
// original. Gives the search a second, different set of phase-1 endpoints.
function inverseCubie(c: Cubie): Cubie {
  const inv = cloneCubie(IDENTITY);
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
function invertMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) out.push(INVERSE[moves[i]]);
  return out;
}

// Solve one cube. firstOnly stops at the first complete solution; otherwise
// searches for a total strictly below bestTotal. Returns the best move list
// found (or null when none was found within the node budget).
// Phase 1 runs on coordinates only; the cubie is rebuilt from the move path
// at G1 endpoints, where phase 2 needs it.
function solveCube(start: Cubie, firstOnly: boolean, bestTotal: number): number[] | null {
  if (isSolved(start)) return [];
  const twist0 = twistOf(start.co), flip0 = flipOf(start.eo), slice0 = sliceOf(start.ep);
  let best: number[] | null = null;
  let bestLen = bestTotal;
  const path: number[] = [];

  function tryPhase2(depth: number, lastFace: number): void {
    const maxDepth2 = firstOnly ? 24 : bestLen - depth - 1;
    if (maxDepth2 < 0) return;
    const work = cloneCubie(start);
    for (const m of path) applyMove(work, m);
    const corner = cornerOf(work.cp), udEdge = udEdgeOf(work.ep), slicePerm = slicePermOf(work.ep);
    const sol2 = phase2Solve(corner, udEdge, slicePerm, maxDepth2, lastFace, !firstOnly);
    if (sol2 !== null) {
      const total = path.concat(sol2);
      if (total.length < bestLen) { best = total; bestLen = total.length; }
    }
  }
  // Single branch-and-bound DFS: greedy descent (child-heuristic order) finds
  // a complete solution early; the incumbent then prunes the rest. Every G1
  // node triggers a phase-2 attempt bounded by the incumbent.
  function dfs1(twist: number, flip: number, slice: number, depth: number, lf: number): boolean {
    if (aborted) return true;
    countNode();
    if (twist === 0 && flip === 0 && slice === 0 && depth > 0) {
      tryPhase2(depth, lf);
      if (firstOnly && best !== null) return true;
      if (aborted) return true;
    }
    if (depth >= PHASE1_MAX_DEPTH) return false;
    const h = Math.max(pruneTwistSlice[twist * 495 + slice], pruneFlipSlice[flip * 495 + slice]);
    if (depth + h > PHASE1_MAX_DEPTH) return false;
    if (!firstOnly && depth + h >= bestLen) return false;
    // Order moves by child heuristic (ascending), ties by move number.
    // Scratch rows are per-depth so recursion never clobbers a parent's list.
    const cand = CAND1[depth], candH = CANDH1[depth];
    let nCand = 0;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (!allowedFace(face, lf)) continue;
      const nt = twistMove[twist * 18 + m], nf = flipMove[flip * 18 + m], ns = sliceMove[slice * 18 + m];
      const nh = Math.max(pruneTwistSlice[nt * 495 + ns], pruneFlipSlice[nf * 495 + ns]);
      if (depth + 1 + nh > PHASE1_MAX_DEPTH) continue;
      if (!firstOnly && depth + 1 + nh >= bestLen) continue;
      let k = nCand++;
      cand[k] = m; candH[k] = nh;
      while (k > 0 && candH[k - 1] > nh) { cand[k] = cand[k - 1]; candH[k] = candH[k - 1]; k--; }
      cand[k] = m; candH[k] = nh;
    }
    for (let ci = 0; ci < nCand; ci++) {
      const m = cand[ci];
      const face = (m / 3) | 0;
      path.push(m);
      const stop = dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, face);
      path.pop();
      if (stop) return true;
    }
    return false;
  }
  // Already inside G1: phase 2 alone may beat everything.
  if (twist0 === 0 && flip0 === 0 && slice0 === 0) {
    tryPhase2(0, -1);
    if (firstOnly && best !== null) return best;
  }
  dfs1(twist0, flip0, slice0, 0, -1);
  return best;
}

// ---- Whole-cube rotations for multi-axis search ----
// Rotating the physical cube maps the UD two-phase subgroup to the FB or RL
// subgroup, so the same solver searches a different axis. Facelets are
// rotated by 3D geometry, colours relabelled so centres match the standard
// scheme again, and solution moves mapped back face by face.
type Vec = [number, number, number];
const FACE_NORM: Vec[] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletPos(face: number, r: number, c: number): Vec {
  switch (face) {
    case 0: return [c - 1, 1, r - 1];       // U: rows B->F, cols L->R
    case 1: return [1, 1 - r, 1 - c];       // R: cols F->B
    case 2: return [c - 1, 1 - r, 1];       // F: cols L->R
    case 3: return [c - 1, -1, 1 - r];      // D: rows F->B, cols L->R
    case 4: return [-1, 1 - r, c - 1];      // L: cols B->F
    default: return [1 - c, 1 - r, -1];     // B: cols R->L
  }
}
const POS_KEY = new Map<string, number>();
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const p = faceletPos(f, r, c);
      POS_KEY.set(p.join(',') + '|' + FACE_NORM[f].join(','), 9 * f + 3 * r + c);
    }
  }
}
function rotationPerm(rot: (v: Vec) => Vec): number[] {
  const perm = new Array(54);
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const p = rot(faceletPos(f, r, c));
        const n = rot(FACE_NORM[f]);
        perm[9 * f + 3 * r + c] = POS_KEY.get(p.join(',') + '|' + n.join(',')) as number;
      }
    }
  }
  return perm;
}
// Rx: U->F, F->D, D->B, B->U (FB axis). Rz: U->R, R->D, D->L, L->U (RL axis).
const ROT_X = rotationPerm(([x, y, z]) => [x, -z, y]);
const ROT_Z = rotationPerm(([x, y, z]) => [-y, x, z]);
function rotateFacelets(s: string, perm: number[]): { text: string; moveMap: number[] } {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = s[i];
  const relabel = new Map<string, string>();
  const moveMap = new Array(6);
  for (let f = 0; f < 6; f++) {
    relabel.set(out[9 * f + 4], FACES[f]);
    moveMap[f] = FACES.indexOf(out[9 * f + 4]);
  }
  return { text: out.map((ch) => relabel.get(ch) as string).join(''), moveMap };
}
function mapMovesBack(moves: number[], moveMap: number[]): number[] {
  return moves.map((m) => moveMap[(m / 3) | 0] * 3 + (m % 3));
}

// ---- Main: pass A secures a valid solution for every cube, pass B improves ----
function verified(cube: Cubie, moves: number[]): boolean {
  const c = cloneCubie(cube);
  for (const m of moves) applyMove(c, m);
  return isSolved(c);
}

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(inputDir).sort();
const facelets: string[] = ids.map((id) =>
  readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim());
const cubes: (Cubie | null)[] = facelets.map((s) => fromFacelets(s));
const solutions: (number[] | null)[] = cubes.map(() => null);

nodeLimit = TOTAL_NODES;
for (let i = 0; i < cubes.length; i++) {
  const cube = cubes[i];
  if (cube === null) continue;
  aborted = false;
  const sol = solveCube(cube, true, Number.POSITIVE_INFINITY);
  if (sol !== null && verified(cube, sol)) solutions[i] = sol;
}
for (let i = 0; i < cubes.length; i++) {
  const cube = cubes[i];
  let current = solutions[i];
  if (cube === null || current === null) continue;
  if (current.length <= STOP_AT) continue;
  const remaining = TOTAL_NODES - nodes;
  if (remaining <= 0) break;
  const share = Math.floor(remaining / (cubes.length - i));
  if (share <= 0) break;
  // Split the share over three axes (UD, FB, RL) plus the inverse cube:
  // each searches a different set of phase-1 endpoints.
  const variants: { cube: Cubie; moveMap: number[] | null; flip: boolean }[] = [
    { cube, moveMap: null, flip: false },
  ];
  for (const perm of [ROT_X, ROT_Z]) {
    const rotated = rotateFacelets(facelets[i], perm);
    const rc = fromFacelets(rotated.text);
    if (rc !== null) variants.push({ cube: rc, moveMap: rotated.moveMap, flip: false });
  }
  variants.push({ cube: inverseCubie(cube), moveMap: null, flip: true });
  const perVariant = Math.floor(share / variants.length);
  for (const v of variants) {
    if (current.length <= STOP_AT) break;
    nodeLimit = nodes + perVariant;
    aborted = false;
    const sol = solveCube(v.cube, false, current.length);
    if (sol === null) continue;
    let mapped = v.moveMap === null ? sol : mapMovesBack(sol, v.moveMap);
    if (v.flip) mapped = invertMoves(mapped);
    if (mapped.length < current.length && verified(cube, mapped)) {
      solutions[i] = mapped;
      current = mapped;
    }
  }
}
for (let i = 0; i < ids.length; i++) {
  mkdirSync(join(outputDir, ids[i]), { recursive: true });
  const sol = solutions[i];
  const text = sol === null ? '\n' : sol.map(moveName).join(' ') + '\n';
  writeFileSync(join(outputDir, ids[i], 'solution.txt'), text);
}
