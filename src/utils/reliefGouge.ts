import type { ImageReliefAnalysis, ToolBit, ToolKind } from '../types/cnc';
import type { HeightFieldData } from './imageDither';

interface KernelOffset {
  dc: number;
  dr: number;
  hOffset: number;
}

export interface ReliefToolSpec {
  kind: ToolKind;
  diameterMm: number;
  angleDeg?: number;
}

export function getEffectiveRadiusAtDepth(spec: ReliefToolSpec, maxDepthMm: number): number {
  const halfDia = Math.max(0.05, spec.diameterMm / 2);
  if (spec.kind === 'vbit') {
    const halfAngleRad = (Math.max(5, Math.min(80, (spec.angleDeg ?? 60) / 2)) * Math.PI) / 180;
    const coneR = Math.max(0.05, maxDepthMm * Math.tan(halfAngleRad));
    return Math.min(halfDia, coneR);
  }
  return halfDia;
}

/**
 * Builds the axial tool profile offset kernel (height above tool tip at each cell offset)
 * so sliding the kernel over a heightfield gives the maximum non-gouging Z plunge depth.
 */
function buildToolOffsetKernel(
  spec: ReliefToolSpec,
  cellW: number,
  cellH: number,
  maxDepthMm: number
): KernelOffset[] {
  const effR = getEffectiveRadiusAtDepth(spec, maxDepthMm);
  const rx = Math.min(48, Math.ceil(effR / Math.max(0.05, cellW)));
  const ry = Math.min(48, Math.ceil(effR / Math.max(0.05, cellH)));

  const isBall = spec.kind === 'ballnose';
  const isVBit = spec.kind === 'vbit';
  const halfAngleRad = (Math.max(5, Math.min(80, (spec.angleDeg ?? 60) / 2)) * Math.PI) / 180;
  const tanHalf = Math.tan(halfAngleRad);
  const ballR = Math.max(0.05, spec.diameterMm / 2);

  const offsets: KernelOffset[] = [{ dc: 0, dr: 0, hOffset: 0 }];
  for (let dr = -ry; dr <= ry; dr++) {
    const dy = dr * cellH;
    for (let dc = -rx; dc <= rx; dc++) {
      if (dr === 0 && dc === 0) continue;
      const dx = dc * cellW;
      const dist = Math.hypot(dx, dy);
      if (dist > effR + 1e-6) continue;
      let hOffset = 0;
      if (isBall) {
        hOffset = ballR - Math.sqrt(Math.max(0, ballR * ballR - dist * dist));
      } else if (isVBit) {
        hOffset = dist / tanHalf;
      }
      offsets.push({ dc, dr, hOffset });
    }
  }
  return offsets;
}

/**
 * Computes the deepest safe tip depth (positive downward mm from stock top Z=0) at every
 * heightfield cell such that NO part of the cutter body dips below `surfaceDepth`.
 * Every single pixel inside the cutter's circular footprint is checked so the highest
 * point always guides the bit. Cells outside image bounds are treated as uncut stock (0).
 */
export function computeSafeTipDepthField(
  surfaceDepth: Float32Array,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number,
  spec: ReliefToolSpec,
  maxDepthMm: number,
  rowIndices?: number[]
): Float32Array {
  const kernel = buildToolOffsetKernel(spec, cellW, cellH, maxDepthMm);
  const safeDepth = new Float32Array(cols * rows);

  const computeRow = (r: number) => {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) {
      let best = surfaceDepth[rowOff + c];
      if (best <= 0.001) {
        safeDepth[rowOff + c] = 0;
        continue;
      }
      for (let k = 1; k < kernel.length; k++) {
        const off = kernel[k];
        const nr = r + off.dr;
        const nc = c + off.dc;
        const neighborD =
          nr < 0 || nr >= rows || nc < 0 || nc >= cols ? 0 : surfaceDepth[nr * cols + nc];
        const limit = neighborD + off.hOffset;
        if (limit < best) {
          best = limit;
          if (best <= 0) {
            best = 0;
            break;
          }
        }
      }
      safeDepth[rowOff + c] = best;
    }
  };

  if (rowIndices) {
    for (let i = 0; i < rowIndices.length; i++) {
      computeRow(rowIndices[i]);
    }
  } else {
    for (let r = 0; r < rows; r++) {
      computeRow(r);
    }
  }
  return safeDepth;
}

/**
 * Computes the deepest material actually swept/removed across the heightfield by a
 * cutter whose tip travels at the depths stored in `tipDepthField`. This is the exact
 * dual (morphological dilation) of `computeSafeTipDepthField`: a cell covered by a
 * cutter centered at a neighbor with `tipD > 0.005` is cleared down to `tipD - hOffset`.
 * Because the tool offset kernel is symmetric, pull-form dilation is exact and fast.
 */
export function computeSweptDepthField(
  tipDepthField: Float32Array,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number,
  spec: ReliefToolSpec,
  maxDepthMm: number,
  targetDepth?: Float32Array
): Float32Array {
  const kernel = buildToolOffsetKernel(spec, cellW, cellH, maxDepthMm);
  const swept = new Float32Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) {
      const idx = rowOff + c;
      const target = targetDepth ? targetDepth[idx] : maxDepthMm;
      if (targetDepth && target <= 0.02) {
        swept[idx] = tipDepthField[idx];
        continue;
      }
      let best = tipDepthField[idx];
      if (best < target - 0.01) {
        for (let k = 1; k < kernel.length; k++) {
          const off = kernel[k];
          const nr = r + off.dr;
          const nc = c + off.dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const tipD = tipDepthField[nr * cols + nc];
          if (tipD <= 0.005) continue;
          const cleared = tipD - off.hOffset;
          if (cleared > best) {
            best = cleared;
            if (best >= target - 0.01) break;
          }
        }
      }
      swept[idx] = best;
    }
  }
  return swept;
}

export function buildSurfaceDepthField(
  heightField: HeightFieldData,
  minD: number,
  maxD: number
): Float32Array {
  const { heights01 } = heightField;
  const out = new Float32Array(heights01.length);
  const span = Math.max(0, maxD - minD);
  for (let i = 0; i < heights01.length; i++) {
    const h = heights01[i];
    out[i] = h > 0 ? minD + h * span : 0;
  }
  return out;
}

function measureBlockedStats(
  surfaceDepth: Float32Array,
  safeDepth: Float32Array,
  maxD: number
): { activeCount: number; blockedCount: number; blockedAreaPct: number; maxBlockedMm: number; avgBlockedMm: number } {
  const tol = Math.max(0.12, maxD * 0.05);
  let activeCount = 0;
  let blockedCount = 0;
  let maxBlockedMm = 0;
  let sumBlocked = 0;

  for (let i = 0; i < surfaceDepth.length; i++) {
    const target = surfaceDepth[i];
    if (target <= 0.05) continue;
    activeCount++;
    const err = Math.max(0, target - safeDepth[i]);
    sumBlocked += err;
    if (err > maxBlockedMm) maxBlockedMm = err;
    if (err > tol) blockedCount++;
  }

  return {
    activeCount,
    blockedCount,
    blockedAreaPct: activeCount > 0 ? (blockedCount / activeCount) * 100 : 0,
    maxBlockedMm,
    avgBlockedMm: activeCount > 0 ? sumBlocked / activeCount : 0,
  };
}

/**
 * Evaluates how well the active CNC bit captures a 3D heightmap relief under gouge protection
 * and suggests the largest smaller ball-nose diameter that recovers fine detail.
 */
export function analyzeReliefToolFit(params: {
  heightField: HeightFieldData;
  surfaceDepth: Float32Array;
  safeDepth: Float32Array;
  maxD: number;
  activeTool: ToolBit;
  carveMode: 'full' | 'rough' | 'finish';
  roughedWithBitMm?: number;
  stockToLeaveMm?: number;
}): ImageReliefAnalysis {
  const {
    heightField,
    surfaceDepth,
    safeDepth,
    maxD,
    activeTool,
    carveMode,
    roughedWithBitMm,
    stockToLeaveMm,
  } = params;
  const stats = measureBlockedStats(surfaceDepth, safeDepth, maxD);
  const currentEffDia = 2 * getEffectiveRadiusAtDepth(activeTool, maxD);

  const needsSmallerBit =
    stats.activeCount > 0 &&
    (stats.blockedAreaPct >= 8 || stats.maxBlockedMm >= Math.max(0.25, maxD * 0.15));

  let suggestedBitDiameterMm: number | undefined;
  let suggestedBitKind: 'ballnose' | 'vbit' | undefined;

  if (needsSmallerBit) {
    const candidates = [4.0, 3.175, 3.0, 2.0, 1.5, 1.0, 0.8, 0.5].filter(
      (d) => d < currentEffDia - 0.15
    );
    // Test largest -> smallest and pick the largest bit that gets blockedAreaPct < 10%
    let bestImprovement = 0;
    let fallbackDia: number | undefined;
    for (const d of candidates) {
      const testSafe = computeSafeTipDepthField(
        surfaceDepth,
        heightField.cols,
        heightField.rows,
        heightField.cellW,
        heightField.cellH,
        { kind: 'ballnose', diameterMm: d },
        maxD
      );
      const testStats = measureBlockedStats(surfaceDepth, testSafe, maxD);
      const improvement = stats.blockedAreaPct - testStats.blockedAreaPct;
      if (improvement > bestImprovement) {
        bestImprovement = improvement;
        fallbackDia = d;
      }
      if (testStats.blockedAreaPct < 10 && improvement >= 4) {
        suggestedBitDiameterMm = d;
        suggestedBitKind = 'ballnose';
        break;
      }
    }
    if (suggestedBitDiameterMm === undefined && fallbackDia !== undefined && bestImprovement >= 4) {
      suggestedBitDiameterMm = fallbackDia;
      suggestedBitKind = fallbackDia <= 1.0 ? 'vbit' : 'ballnose';
    }
    // If no candidate meaningfully improved, don't nag with a false recommendation
    if (suggestedBitDiameterMm === undefined) {
      return {
        activeToolDiameterMm: activeTool.diameterMm,
        activeToolKind: activeTool.kind,
        carveMode,
        roughedWithBitMm,
        stockToLeaveMm,
        blockedAreaPct: Number(stats.blockedAreaPct.toFixed(1)),
        maxBlockedMm: Number(stats.maxBlockedMm.toFixed(2)),
        avgBlockedMm: Number(stats.avgBlockedMm.toFixed(2)),
        reachableDetailPct: Number(Math.max(0, 100 - stats.blockedAreaPct).toFixed(1)),
        needsSmallerBit: false,
      };
    }
  }

  return {
    activeToolDiameterMm: activeTool.diameterMm,
    activeToolKind: activeTool.kind,
    carveMode,
    roughedWithBitMm,
    stockToLeaveMm,
    blockedAreaPct: Number(stats.blockedAreaPct.toFixed(1)),
    maxBlockedMm: Number(stats.maxBlockedMm.toFixed(2)),
    avgBlockedMm: Number(stats.avgBlockedMm.toFixed(2)),
    reachableDetailPct: Number(Math.max(0, 100 - stats.blockedAreaPct).toFixed(1)),
    needsSmallerBit,
    suggestedBitDiameterMm,
    suggestedBitKind,
  };
}

export interface ReliefPerimeterPoint {
  x: number;
  y: number;
  depth: number;
  col: number;
  row: number;
}

interface BoundaryEdge {
  fromC: number;
  fromR: number;
  toC: number;
  toR: number;
  cellC: number;
  cellR: number;
  dirIdx: number; // 0=left(-1,0), 1=down(0,1), 2=right(1,0), 3=up(0,-1)
  used: boolean;
}

/**
 * Extracts closed, gouge-safe perimeter contour loops directly from active cell centers
 * bordering inactive cells. Because every vertex is strictly an owning active cell center
 * with verified safe depth, the perimeter loop can never gouge into any raised surface.
 */
export function extractSafePerimeterLoops(params: {
  cutDepthField: Float32Array;
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  halfW: number;
  halfH: number;
  imgOffX: number;
  imgOffY: number;
  minDepthThreshold: number;
}): ReliefPerimeterPoint[][] {
  const {
    cutDepthField,
    cols,
    rows,
    cellW,
    cellH,
    halfW,
    halfH,
    imgOffX,
    imgOffY,
    minDepthThreshold,
  } = params;

  const isActive = (c: number, r: number) =>
    c >= 0 && c < cols && r >= 0 && r < rows && cutDepthField[r * cols + c] > minDepthThreshold;

  const strideV = cols + 1;
  const outgoing = new Map<number, BoundaryEdge[]>();
  const allEdges: BoundaryEdge[] = [];

  const pushEdge = (
    fromC: number,
    fromR: number,
    toC: number,
    toR: number,
    cellC: number,
    cellR: number,
    dirIdx: number
  ) => {
    const edge: BoundaryEdge = { fromC, fromR, toC, toR, cellC, cellR, dirIdx, used: false };
    allEdges.push(edge);
    const key = fromR * strideV + fromC;
    const list = outgoing.get(key);
    if (list) list.push(edge);
    else outgoing.set(key, [edge]);
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!isActive(c, r)) continue;
      // Active cell stays on the left of each directed edge (in col-right, row-down coords)
      if (!isActive(c, r - 1)) pushEdge(c + 1, r, c, r, c, r, 0); // top edge -> left
      if (!isActive(c - 1, r)) pushEdge(c, r, c, r + 1, c, r, 1); // left edge -> down
      if (!isActive(c, r + 1)) pushEdge(c, r + 1, c + 1, r + 1, c, r, 2); // bottom edge -> right
      if (!isActive(c + 1, r)) pushEdge(c + 1, r + 1, c + 1, r, c, r, 3); // right edge -> up
    }
  }

  const loops: ReliefPerimeterPoint[][] = [];
  for (let i = 0; i < allEdges.length; i++) {
    const startEdge = allEdges[i];
    if (startEdge.used) continue;

    const rawCells: { c: number; r: number }[] = [];
    let cur: BoundaryEdge | undefined = startEdge;
    let guard = allEdges.length + 1;

    while (cur && !cur.used && guard-- > 0) {
      cur.used = true;
      const last = rawCells[rawCells.length - 1];
      if (!last || last.c !== cur.cellC || last.r !== cur.cellR) {
        rawCells.push({ c: cur.cellC, r: cur.cellR });
      }
      const nextList = outgoing.get(cur.toR * strideV + cur.toC);
      if (!nextList || nextList.length === 0) break;
      const unused = nextList.filter((e) => !e.used);
      if (unused.length === 0) break;
      if (unused.length === 1) {
        cur = unused[0];
      } else {
        // At saddle corners, prefer sharpest left turn to keep islands tightly separated
        const prevDir = cur.dirIdx;
        unused.sort((a, b) => {
          const turnA = (a.dirIdx - prevDir + 4) % 4;
          const turnB = (b.dirIdx - prevDir + 4) % 4;
          const rank = (t: number) => (t === 1 ? 0 : t === 0 ? 1 : t === 3 ? 2 : 3);
          return rank(turnA) - rank(turnB);
        });
        cur = unused[0];
      }
    }

    if (rawCells.length < 2) continue;
    // Remove closing duplicate if last cell equals first cell
    if (
      rawCells.length > 1 &&
      rawCells[rawCells.length - 1].c === rawCells[0].c &&
      rawCells[rawCells.length - 1].r === rawCells[0].r
    ) {
      rawCells.pop();
    }
    if (rawCells.length < 2) continue;

    // Convert to world coordinates and merge consecutive collinear segments of equal depth
    const pts: ReliefPerimeterPoint[] = rawCells.map(({ c, r }) => ({
      col: c,
      row: r,
      x: (c + 0.5) * cellW - halfW + imgOffX,
      y: (rows - 1 - r + 0.5) * cellH - halfH + imgOffY,
      depth: Math.round(cutDepthField[r * cols + c] * 100) / 100,
    }));

    const simplified: ReliefPerimeterPoint[] = [];
    for (let k = 0; k < pts.length; k++) {
      const prev = simplified[simplified.length - 1];
      const curPt = pts[k];
      const nextPt = pts[(k + 1) % pts.length];
      if (prev && simplified.length >= 1) {
        const dc1 = curPt.col - prev.col;
        const dr1 = curPt.row - prev.row;
        const dc2 = nextPt.col - curPt.col;
        const dr2 = nextPt.row - curPt.row;
        const sameDepth =
          Math.abs(curPt.depth - prev.depth) < 0.02 &&
          Math.abs(nextPt.depth - curPt.depth) < 0.02;
        if (sameDepth && dc1 * dr2 === dr1 * dc2 && (dc1 * dc2 + dr1 * dr2) > 0) {
          continue;
        }
      }
      simplified.push(curPt);
    }

    if (simplified.length >= 2) {
      loops.push(simplified);
    }
  }

  return loops;
}

/**
 * Checks whether a straight link between two carved cell centers stays completely inside
 * gouge-safe carved cells (> minDepthThreshold). Returns simplified intermediate points
 * with safe depths if clear, or null if the tool must retract over an obstacle.
 */
export function traceSafeLinkCells(params: {
  fromCol: number;
  fromRow: number;
  toCol: number;
  toRow: number;
  cutDepthField: Float32Array;
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  halfW: number;
  halfH: number;
  imgOffX: number;
  imgOffY: number;
  minDepthThreshold: number;
}): ReliefPerimeterPoint[] | null {
  const {
    fromCol,
    fromRow,
    toCol,
    toRow,
    cutDepthField,
    cols,
    rows,
    cellW,
    cellH,
    halfW,
    halfH,
    imgOffX,
    imgOffY,
    minDepthThreshold,
  } = params;

  const steps = Math.max(Math.abs(toCol - fromCol), Math.abs(toRow - fromRow));
  if (steps === 0) return [];

  const result: ReliefPerimeterPoint[] = [];
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const c = Math.round(fromCol + (toCol - fromCol) * t);
    const r = Math.round(fromRow + (toRow - fromRow) * t);
    if (c < 0 || c >= cols || r < 0 || r >= rows) return null;
    const d = cutDepthField[r * cols + c];
    if (d <= minDepthThreshold) return null;
    const qDepth = Math.round(d * 100) / 100;
    const x = (c + 0.5) * cellW - halfW + imgOffX;
    const y = (rows - 1 - r + 0.5) * cellH - halfH + imgOffY;
    result.push({ col: c, row: r, x, y, depth: qDepth });
  }
  return result;
}
