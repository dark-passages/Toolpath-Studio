import type {
  BoundingBox,
  CutSide,
  GCodeSegment,
  GeneratedGCodeResult,
  ImageReliefAnalysis,
  MachineProfile,
  ParsedSvgPath,
  Point2D,
  SegmentType,
  ToolBit,
  ToolpathSettings,
} from '../types/cnc';
import { getColorLaserPowerPct, getColorPenS } from './laserCalculator';
import { calculatePenYOffsetMm } from './penOffset';
import type { ProcessedImageLayer } from './imageDither';
import { getGcodeOriginShift, getMachineOrigin, isCornerOrigin } from './bedOrigin';
import {
  analyzeReliefToolFit,
  buildSurfaceDepthField,
  computeSafeTipDepthField,
  computeSweptDepthField,
  extractSafePerimeterLoops,
  getEffectiveRadiusAtDepth,
  traceSafeLinkCells,
} from './reliefGouge';

function signedArea(pts: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    area += p1.x * p2.y - p2.x * p1.y;
  }
  return area / 2;
}

/**
 * Normalize a closed contour's winding order for consistent CNC routing
 * (conventional milling for a CW-spinning spindle: part/wall stays on the right).
 * - 'cw'  (signedArea < 0): outside profiles, closed on-path & center cuts
 * - 'ccw' (signedArea > 0): inside cutouts & pocket perimeter outlines
 */
function ensureClosedWinding<T extends Point2D>(pts: T[], direction: 'cw' | 'ccw'): T[] {
  if (pts.length < 3) return pts;
  const isClosedLoop =
    Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;
  const ring = isClosedLoop ? pts.slice(0, -1) : pts;
  if (ring.length < 3) return pts;
  const area = signedArea(ring);
  const needsReverse = direction === 'cw' ? area > 0 : area < 0;
  return needsReverse ? [...pts].reverse() : pts;
}

// Compute simple mitered offset polyline for closed contours (positive = outward for CCW)
function offsetClosedPolygon(points: Point2D[], offsetMm: number): Point2D[] {
  if (Math.abs(offsetMm) < 0.001 || points.length < 3) return points;

  // Remove duplicate closing point temporarily
  const closed =
    Math.hypot(
      points[0].x - points[points.length - 1].x,
      points[0].y - points[points.length - 1].y
    ) < 0.01
      ? points.slice(0, -1)
      : points.slice();

  if (closed.length < 3) return points;
  const area = signedArea(closed);
  // Outward normal direction depends on winding order
  const sign = area >= 0 ? 1 : -1;
  const dist = offsetMm * sign;
  const n = closed.length;
  const result: Point2D[] = [];

  for (let i = 0; i < n; i++) {
    const prev = closed[(i - 1 + n) % n];
    const curr = closed[i];
    const next = closed[(i + 1) % n];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const l1 = Math.hypot(v1x, v1y) || 1;
    const n1x = v1y / l1;
    const n1y = -v1x / l1;

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const l2 = Math.hypot(v2x, v2y) || 1;
    const n2x = v2y / l2;
    const n2y = -v2x / l2;

    let bx = n1x + n2x;
    let by = n1y + n2y;
    const blen = Math.hypot(bx, by);
    if (blen < 0.001) {
      result.push({ x: curr.x + n1x * dist, y: curr.y + n1y * dist });
    } else {
      bx /= blen;
      by /= blen;
      const dot = bx * n1x + by * n1y;
      const maxMiter = offsetMm < 0 ? 6.0 : 2.2;
      const miterLen =
        Math.min(Math.abs(dist / (dot || 1)), Math.abs(dist) * maxMiter) * Math.sign(dist);
      result.push({ x: curr.x + bx * miterLen, y: curr.y + by * miterLen });
    }
  }

  result.push({ ...result[0] });
  return result;
}

function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function minDistToPolygonEdges(pt: Point2D, closedPoly: Point2D[]): number {
  let minD = Infinity;
  const n = closedPoly.length;
  for (let i = 0; i < n; i++) {
    const a = closedPoly[i];
    const b = closedPoly[(i + 1) % n];
    const d = distToSegment(pt.x, pt.y, a.x, a.y, b.x, b.y);
    if (d < minD) minD = d;
  }
  return minD;
}

function segmentStaysInsidePocket(
  a: Point2D,
  b: Point2D,
  closedPoly: Point2D[],
  toolRadius: number
): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  if (dist < 0.05) return true;
  const clearance = Math.max(0.05, toolRadius - 0.15);
  const steps = Math.max(4, Math.min(40, Math.ceil(dist / 2)));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const pt = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (!pointInPolygon(pt, closedPoly) || minDistToPolygonEdges(pt, closedPoly) < clearance) {
      return false;
    }
  }
  return true;
}

function buildSafePocketOutline(closed: Point2D[], toolRadius: number): Point2D[] | null {
  if (closed.length < 3) return null;
  const safeClearance = Math.max(0.05, toolRadius - 0.15);
  const raw = offsetClosedPolygon([...closed, closed[0]], -toolRadius);
  const rawRing = ensureClosedUnique(raw);
  if (rawRing.length < 3) return null;

  const isVertexSafe = (pt: Point2D) =>
    pointInPolygon(pt, closed) && minDistToPolygonEdges(pt, closed) >= safeClearance;

  const isRingEdgesSafe = (ring: Point2D[]) => {
    for (let i = 0; i < ring.length; i++) {
      if (!segmentStaysInsidePocket(ring[i], ring[(i + 1) % ring.length], closed, toolRadius)) {
        return false;
      }
    }
    return true;
  };

  if (rawRing.every(isVertexSafe) && isRingEdgesSafe(rawRing)) {
    return [...rawRing, { ...rawRing[0] }];
  }

  // Filter out narrow-cusp vertices (e.g., heart tip or sharp slits) that collapse below tool radius
  const kept = rawRing.filter(isVertexSafe);
  if (kept.length >= 3 && isRingEdgesSafe(kept)) {
    return [...kept, { ...kept[0] }];
  }

  // Also test iteratively pruning any vertex whose outgoing chord exits the pocket
  if (kept.length >= 3) {
    const pruned = kept.slice();
    let changed = true;
    let guard = 0;
    while (changed && pruned.length >= 3 && guard < rawRing.length) {
      changed = false;
      guard++;
      for (let i = 0; i < pruned.length; i++) {
        const a = pruned[i];
        const b = pruned[(i + 1) % pruned.length];
        if (!segmentStaysInsidePocket(a, b, closed, toolRadius)) {
          const prev = pruned[(i - 1 + pruned.length) % pruned.length];
          const next = pruned[(i + 2) % pruned.length];
          const aScore = segmentStaysInsidePocket(prev, b, closed, toolRadius);
          const bScore = segmentStaysInsidePocket(a, next, closed, toolRadius);
          if (aScore && !bScore) {
            pruned.splice(i, 1);
          } else {
            pruned.splice((i + 1) % pruned.length, 1);
          }
          changed = true;
          break;
        }
      }
    }
    if (pruned.length >= 3 && isRingEdgesSafe(pruned)) {
      return [...pruned, { ...pruned[0] }];
    }
  }

  return null;
}

interface OutlineHit {
  edgeIdx: number;
  t: number;
  pt: Point2D;
  dist: number;
}

function findNearestReachableOutlineHit(
  fromPt: Point2D,
  outlineRing: Point2D[],
  closedPoly: Point2D[],
  toolRadius: number
): OutlineHit | null {
  const n = outlineRing.length;
  if (n < 3) return null;
  const candidates: OutlineHit[] = [];

  for (let i = 0; i < n; i++) {
    const a = outlineRing[i];
    const b = outlineRing[(i + 1) % n];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const lenSq = vx * vx + vy * vy;
    const t =
      lenSq < 1e-9
        ? 0
        : Math.max(0, Math.min(1, ((fromPt.x - a.x) * vx + (fromPt.y - a.y) * vy) / lenSq));
    const pt = { x: a.x + t * vx, y: a.y + t * vy };
    const dist = Math.hypot(fromPt.x - pt.x, fromPt.y - pt.y);
    candidates.push({ edgeIdx: i, t, pt, dist });
  }

  candidates.sort((c1, c2) => c1.dist - c2.dist);

  for (const c of candidates) {
    if (c.dist < 0.05 || segmentStaysInsidePocket(fromPt, c.pt, closedPoly, toolRadius)) {
      return c;
    }
  }
  return null;
}

/**
 * Find a safe path from `fromPt` to `toPt` staying entirely inside the already-cut pocket cavity
 * (preferring a straight line, otherwise sliding along the already-milled perimeter moat).
 * Returns null only if the two points are genuinely disconnected inside the pocket.
 */
function findPocketCavityRoute(
  fromPt: Point2D,
  toPt: Point2D,
  outlineRing: Point2D[],
  closedPoly: Point2D[],
  toolRadius: number
): Point2D[] | null {
  if (segmentStaysInsidePocket(fromPt, toPt, closedPoly, toolRadius)) {
    return [toPt];
  }

  const n = outlineRing.length;
  if (n < 3) return null;

  const hitA = findNearestReachableOutlineHit(fromPt, outlineRing, closedPoly, toolRadius);
  const hitB = findNearestReachableOutlineHit(toPt, outlineRing, closedPoly, toolRadius);
  if (!hitA || !hitB) return null;

  const buildPath = (forward: boolean): Point2D[] => {
    const pts: Point2D[] = [];
    const pushIfNew = (p: Point2D) => {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.02) {
        pts.push(p);
      }
    };

    if (hitA.dist > 0.02) pushIfNew(hitA.pt);

    if (hitA.edgeIdx !== hitB.edgeIdx || (forward ? hitB.t < hitA.t : hitB.t > hitA.t)) {
      if (forward) {
        let idx = (hitA.edgeIdx + 1) % n;
        const stopIdx = (hitB.edgeIdx + 1) % n;
        let guard = 0;
        while (idx !== stopIdx && guard <= n) {
          pushIfNew(outlineRing[idx]);
          idx = (idx + 1) % n;
          guard++;
        }
      } else {
        let idx = hitA.edgeIdx;
        let guard = 0;
        while (idx !== hitB.edgeIdx && guard <= n) {
          pushIfNew(outlineRing[idx]);
          idx = (idx - 1 + n) % n;
          guard++;
        }
      }
    }

    pushIfNew(hitB.pt);
    pushIfNew(toPt);
    return pts;
  };

  const pathLen = (pts: Point2D[]) => {
    let total = 0;
    let prev = fromPt;
    for (const p of pts) {
      total += Math.hypot(p.x - prev.x, p.y - prev.y);
      prev = p;
    }
    return total;
  };

  const fwd = buildPath(true);
  const bwd = buildPath(false);
  return pathLen(fwd) <= pathLen(bwd) ? fwd : bwd;
}

function ensureClosedUnique(points: Point2D[]): Point2D[] {
  const unique: Point2D[] = [];
  for (const pt of points) {
    if (
      unique.length === 0 ||
      Math.hypot(pt.x - unique[unique.length - 1].x, pt.y - unique[unique.length - 1].y) > 0.01
    ) {
      unique.push(pt);
    }
  }
  if (
    unique.length > 2 &&
    Math.hypot(
      unique[0].x - unique[unique.length - 1].x,
      unique[0].y - unique[unique.length - 1].y
    ) <= 0.01
  ) {
    unique.pop();
  }
  return unique;
}

function scanlineSpansForY(polyClosed: Point2D[], y: number): [number, number][] {
  const intersections: number[] = [];
  const n = polyClosed.length;
  for (let i = 0; i < n; i++) {
    const p1 = polyClosed[i];
    const p2 = polyClosed[(i + 1) % n];
    if ((p1.y <= y && p2.y > y) || (p2.y <= y && p1.y > y)) {
      const t = (y - p1.y) / (p2.y - p1.y);
      intersections.push(p1.x + t * (p2.x - p1.x));
    }
  }
  intersections.sort((a, b) => a - b);
  const spans: [number, number][] = [];
  for (let k = 0; k + 1 < intersections.length; k += 2) {
    spans.push([intersections[k], intersections[k + 1]]);
  }
  return spans;
}

function rotatePoint(p: Point2D, cosA: number, sinA: number): Point2D {
  return { x: p.x * cosA - p.y * sinA, y: p.x * sinA + p.y * cosA };
}

function generateHatchLines(
  poly: Point2D[],
  spacingMm: number,
  angleDeg = 45,
  holePolys: Point2D[][] = []
): Point2D[][] {
  if (poly.length < 3 || spacingMm < 0.1) return [];
  const rad = (angleDeg * Math.PI) / 180;
  const cosNeg = Math.cos(-rad);
  const sinNeg = Math.sin(-rad);
  const cosPos = Math.cos(rad);
  const sinPos = Math.sin(rad);

  const closedOuter = ensureClosedUnique(poly).map((p) => rotatePoint(p, cosNeg, sinNeg));
  if (closedOuter.length < 3) return [];
  const closedHoles = holePolys
    .map((hp) => ensureClosedUnique(hp).map((p) => rotatePoint(p, cosNeg, sinNeg)))
    .filter((hp) => hp.length >= 3);
  const allRings = [closedOuter, ...closedHoles];

  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of closedOuter) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const lines: Point2D[][] = [];
  let row = 0;
  for (let y = minY + spacingMm * 0.5; y < maxY; y += spacingMm) {
    // Collect even-odd intersections across outer + inner hole rings
    const xs: number[] = [];
    for (const ring of allRings) {
      for (let i = 0; i < ring.length; i++) {
        const p1 = ring[i];
        const p2 = ring[(i + 1) % ring.length];
        if ((p1.y <= y && p2.y > y) || (p2.y <= y && p1.y > y)) {
          const t = (y - p1.y) / (p2.y - p1.y);
          xs.push(p1.x + t * (p2.x - p1.x));
        }
      }
    }
    xs.sort((a, b) => a - b);
    const pairs: Point2D[][] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x1 = xs[i];
      const x2 = xs[i + 1];
      if (x2 - x1 > 0.25) {
        const a = rotatePoint({ x: x1, y }, cosPos, sinPos);
        const b = rotatePoint({ x: x2, y }, cosPos, sinPos);
        pairs.push(row % 2 === 0 ? [a, b] : [b, a]);
      }
    }
    if (row % 2 === 1) pairs.reverse();
    lines.push(...pairs);
    row++;
  }
  return lines;
}

// Trim a horizontal interior span inward so every point stays >= clearanceMm from pocket walls,
// splitting into separate safe sub-spans if a concave shelf or notch intrudes into the middle.
function trimSpanInward(
  x1: number,
  x2: number,
  y: number,
  closedPoly: Point2D[],
  clearanceMm: number
): [number, number][] {
  const safeClearance = Math.max(0.05, clearanceMm - 0.05);
  let left = x1 + safeClearance;
  let right = x2 - safeClearance;
  if (right - left <= 0.05) return [];

  const isSafeX = (tx: number) =>
    pointInPolygon({ x: tx, y }, closedPoly) &&
    minDistToPolygonEdges({ x: tx, y }, closedPoly) >= safeClearance;

  const sampleStep = Math.max(0.5, Math.min(2.0, (right - left) / 32));
  const numSteps = Math.max(8, Math.ceil((right - left) / sampleStep));
  const spans: [number, number][] = [];
  let inSpan = false;
  let spanStart = 0;

  for (let s = 0; s <= numSteps; s++) {
    const tx = left + ((right - left) * s) / numSteps;
    const safe = isSafeX(tx);
    if (safe && !inSpan) {
      // Refine left edge between previous unsafe sample and tx
      let lo = s === 0 ? tx : left + ((right - left) * (s - 1)) / numSteps;
      let hi = tx;
      if (s > 0) {
        for (let it = 0; it < 8; it++) {
          const m = (lo + hi) / 2;
          if (isSafeX(m)) hi = m;
          else lo = m;
        }
      }
      spanStart = hi;
      inSpan = true;
    } else if (!safe && inSpan) {
      // Refine right edge between previous safe sample and tx
      let lo = left + ((right - left) * (s - 1)) / numSteps;
      let hi = tx;
      for (let it = 0; it < 8; it++) {
        const m = (lo + hi) / 2;
        if (isSafeX(m)) lo = m;
        else hi = m;
      }
      if (lo - spanStart > 0.1) {
        spans.push([spanStart, lo]);
      }
      inSpan = false;
    }
  }
  if (inSpan && right - spanStart > 0.1) {
    spans.push([spanStart, right]);
  }
  return spans;
}

// True interior pocket generator: clears the ENTIRE interior (center included) with alternating zigzag
// passes inset strictly by toolRadius, then runs a clean perimeter finish pass inside the wall.
function generatePocketToolpaths(
  worldPts: Point2D[],
  toolRadius: number,
  stepoverMm: number
): Point2D[][] {
  const closed = ensureClosedUnique(worldPts);
  if (closed.length < 3) return [];

  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of closed) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const usableHeight = maxY - minY - toolRadius * 2;
  if (usableHeight < -0.1) return [];

  // Keep scanline step faithful to stepover while capping total rows for ultra-tiny tools (e.g. laser)
  const effectiveStep = Math.max(0.4, stepoverMm, usableHeight / 200);
  const startY = usableHeight <= 0.2 ? (minY + maxY) / 2 : minY + toolRadius;
  const endY = usableHeight <= 0.2 ? (minY + maxY) / 2 : maxY - toolRadius;

  const toolPolylines: Point2D[][] = [];
  let activeChain: Point2D[] = [];
  let rowIndex = 0;

  for (let y = startY; y <= endY + 0.01; y += effectiveStep) {
    const clampedY = Math.min(y, endY);
    const rawSpans = scanlineSpansForY(closed, clampedY);
    const trimmedSpans: [number, number][] = [];

    for (const [x1, x2] of rawSpans) {
      const trimmed = trimSpanInward(x1, x2, clampedY, closed, toolRadius);
      if (trimmed.length > 0) trimmedSpans.push(...trimmed);
    }

    if (trimmedSpans.length === 1) {
      const [lx, rx] = trimmedSpans[0];
      const pStart = rowIndex % 2 === 0 ? { x: lx, y: clampedY } : { x: rx, y: clampedY };
      const pEnd = rowIndex % 2 === 0 ? { x: rx, y: clampedY } : { x: lx, y: clampedY };

      if (activeChain.length > 0) {
        const prev = activeChain[activeChain.length - 1];
        const canLink =
          Math.hypot(pStart.x - prev.x, pStart.y - prev.y) <= effectiveStep * 4.5 &&
          segmentStaysInsidePocket(prev, pStart, closed, toolRadius);

        if (canLink) {
          activeChain.push(pStart, pEnd);
        } else {
          toolPolylines.push(activeChain);
          activeChain = [pStart, pEnd];
        }
      } else {
        activeChain = [pStart, pEnd];
      }
    } else if (trimmedSpans.length > 1) {
      if (activeChain.length > 0) {
        toolPolylines.push(activeChain);
        activeChain = [];
      }
      const ordered = rowIndex % 2 === 0 ? trimmedSpans : [...trimmedSpans].reverse();
      for (const [lx, rx] of ordered) {
        toolPolylines.push(
          rowIndex % 2 === 0
            ? [
                { x: lx, y: clampedY },
                { x: rx, y: clampedY },
              ]
            : [
                { x: rx, y: clampedY },
                { x: lx, y: clampedY },
              ]
        );
      }
    }

    rowIndex++;
    if (usableHeight <= 0.2) break;
  }

  if (activeChain.length > 0) {
    toolPolylines.push(activeChain);
  }

  // Final perimeter finish pass cleanly inside the pocket wall
  const safePerimeter = buildSafePocketOutline(closed, toolRadius);
  if (safePerimeter) {
    toolPolylines.push(safePerimeter);
  }

  return toolPolylines;
}

interface VCarvePoint extends Point2D {
  /** Inscribed radius (half the distance between opposite boundary lines) in mm */
  r: number;
}

/**
 * Generates smooth 3D V-carve centerlines (medial axis) inside a closed polygon
 * (optionally subtracting directly nested hole rings). Each point carries its exact
 * perpendicular distance `r` to the nearest vector boundary so depth = r / tan(angle / 2).
 */
function generateVCarveCenterlines(
  outerRing: Point2D[],
  holeRings: Point2D[][] = []
): VCarvePoint[][] {
  if (outerRing.length < 3) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of outerRing) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const w = Math.max(0.5, maxX - minX);
  const h = Math.max(0.5, maxY - minY);
  const maxDim = Math.max(w, h);
  const minDim = Math.min(w, h);

  let cell = Math.max(0.35, minDim / 24, maxDim / 150);
  while (Math.ceil(w / cell) * Math.ceil(h / cell) > 22000) {
    cell *= 1.15;
  }

  // Pad by 1 empty cell on each side so thinning never reads out of bounds
  const cols = Math.max(3, Math.ceil(w / cell) + 3);
  const rows = Math.max(3, Math.ceil(h / cell) + 3);
  const originX = minX - cell;
  const originY = minY - cell;

  const isInsideShape = (pt: Point2D) => {
    if (!pointInPolygon(pt, outerRing)) return false;
    for (const hole of holeRings) {
      if (pointInPolygon(pt, hole)) return false;
    }
    return true;
  };

  const exactDistToBoundary = (pt: Point2D) => {
    let d = minDistToPolygonEdges(pt, outerRing);
    for (const hole of holeRings) {
      const dh = minDistToPolygonEdges(pt, hole);
      if (dh < d) d = dh;
    }
    return d;
  };

  const mask = new Uint8Array(rows * cols);
  let filled = 0;
  for (let r = 1; r < rows - 1; r++) {
    const y = originY + (r + 0.5) * cell;
    for (let c = 1; c < cols - 1; c++) {
      const x = originX + (c + 0.5) * cell;
      if (isInsideShape({ x, y })) {
        mask[r * cols + c] = 1;
        filled++;
      }
    }
  }

  if (filled === 0) {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const center = { x: cx, y: cy };
    return isInsideShape(center) ? [[{ x: cx, y: cy, r: exactDistToBoundary(center) }]] : [];
  }

  // Zhang-Suen morphological thinning to a 1-pixel 8-connected medial-axis skeleton
  const toRemove: number[] = [];
  for (let iter = 0; iter < 120; iter++) {
    let changed = false;
    for (let sub = 0; sub < 2; sub++) {
      toRemove.length = 0;
      for (let r = 1; r < rows - 1; r++) {
        const rowOff = r * cols;
        for (let c = 1; c < cols - 1; c++) {
          const idx = rowOff + c;
          if (!mask[idx]) continue;
          const p2 = mask[idx - cols];
          const p3 = mask[idx - cols + 1];
          const p4 = mask[idx + 1];
          const p5 = mask[idx + cols + 1];
          const p6 = mask[idx + cols];
          const p7 = mask[idx + cols - 1];
          const p8 = mask[idx - 1];
          const p9 = mask[idx - cols - 1];

          const nCount = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (nCount < 2 || nCount > 6) continue;

          let trans = 0;
          if (p2 === 0 && p3 === 1) trans++;
          if (p3 === 0 && p4 === 1) trans++;
          if (p4 === 0 && p5 === 1) trans++;
          if (p5 === 0 && p6 === 1) trans++;
          if (p6 === 0 && p7 === 1) trans++;
          if (p7 === 0 && p8 === 1) trans++;
          if (p8 === 0 && p9 === 1) trans++;
          if (p9 === 0 && p2 === 1) trans++;
          if (trans !== 1) continue;

          if (sub === 0) {
            if (p2 * p4 * p6 !== 0) continue;
            if (p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0) continue;
            if (p2 * p6 * p8 !== 0) continue;
          }
          toRemove.push(idx);
        }
      }
      if (toRemove.length > 0) {
        changed = true;
        for (let i = 0; i < toRemove.length; i++) mask[toRemove[i]] = 0;
      }
    }
    if (!changed) break;
  }

  // Topology-preserving L-corner cleanup: remove redundant stair-step pixels that create
  // fake 3-way triangles after Zhang-Suen thinning without ever disconnecting the 8-connected skeleton.
  const canRemoveCorner = (idx: number): boolean => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const p2 = mask[idx - cols];
    const p4 = mask[idx + 1];
    const p6 = mask[idx + cols];
    const p8 = mask[idx - 1];
    const hasOrthoPair =
      (p2 && p4 && !p6 && !p8) ||
      (p4 && p6 && !p8 && !p2) ||
      (p6 && p8 && !p2 && !p4) ||
      (p8 && p2 && !p4 && !p6);
    if (!hasOrthoPair) return false;

    const nbrs: [number, number][] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        if (mask[(r + dr) * cols + (c + dc)]) nbrs.push([dr, dc]);
      }
    }
    if (nbrs.length < 2) return false;

    // Verify all 8-neighbors remain in a single 8-connected component without the center pixel
    const seen = new Uint8Array(nbrs.length);
    const queue = [0];
    seen[0] = 1;
    let count = 1;
    while (queue.length > 0) {
      const cur = queue.pop()!;
      const [cr, cc] = nbrs[cur];
      for (let j = 0; j < nbrs.length; j++) {
        if (seen[j]) continue;
        if (Math.abs(nbrs[j][0] - cr) <= 1 && Math.abs(nbrs[j][1] - cc) <= 1) {
          seen[j] = 1;
          count++;
          queue.push(j);
        }
      }
    }
    return count === nbrs.length;
  };

  for (let r = 1; r < rows - 1; r++) {
    const rowOff = r * cols;
    for (let c = 1; c < cols - 1; c++) {
      const idx = rowOff + c;
      if (mask[idx] && canRemoveCorner(idx)) {
        mask[idx] = 0;
      }
    }
  }

  // Collect 8-connected neighbors for each skeleton pixel
  const dirs: [number, number][] = [
    [-1, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, -1],
  ];

  const getNeighbors = (idx: number): number[] => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const out: number[] = [];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const nIdx = nr * cols + nc;
      if (mask[nIdx]) out.push(nIdx);
    }
    return out;
  };

  const deg = new Uint8Array(rows * cols);
  const activePixels: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    activePixels.push(i);
    deg[i] = getNeighbors(i).length;
  }

  if (activePixels.length === 0) return [];
  if (activePixels.length === 1) {
    const idx = activePixels[0];
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const pt = { x: originX + (c + 0.5) * cell, y: originY + (r + 0.5) * cell };
    return [[{ ...pt, r: exactDistToBoundary(pt) }]];
  }

  const visitedEdges = new Set<string>();
  const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

  const traceFrom = (start: number, next: number): number[] => {
    const chain = [start, next];
    visitedEdges.add(edgeKey(start, next));
    let prev = start;
    let curr = next;
    let guard = 0;
    while (guard < activePixels.length + 5) {
      guard++;
      if (deg[curr] !== 2) break;
      const nbrs = getNeighbors(curr);
      const cand = nbrs.find((n) => n !== prev && !visitedEdges.has(edgeKey(curr, n)));
      if (cand === undefined) break;
      visitedEdges.add(edgeKey(curr, cand));
      chain.push(cand);
      prev = curr;
      curr = cand;
    }
    return chain;
  };

  const rawChains: number[][] = [];
  // First trace all open chains & junction-to-junction branches
  for (const px of activePixels) {
    if (deg[px] === 1 || deg[px] >= 3) {
      for (const n of getNeighbors(px)) {
        if (!visitedEdges.has(edgeKey(px, n))) {
          rawChains.push(traceFrom(px, n));
        }
      }
    }
  }
  // Then trace any remaining pure closed loops (e.g., letter "O" or rings)
  for (const px of activePixels) {
    for (const n of getNeighbors(px)) {
      if (!visitedEdges.has(edgeKey(px, n))) {
        rawChains.push(traceFrom(px, n));
      }
    }
  }

  const idxToPt = (idx: number): Point2D => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    return { x: originX + (c + 0.5) * cell, y: originY + (r + 0.5) * cell };
  };

  // Prune tiny stair-step artifact spurs dangling from junctions
  const minSpurLen = cell * 2.2;
  const keptChains = rawChains.filter((c) => {
    if (c.length < 2) return false;
    const d0 = deg[c[0]];
    const d1 = deg[c[c.length - 1]];
    if ((d0 >= 3 && d1 === 1) || (d1 >= 3 && d0 === 1)) {
      let len = 0;
      for (let i = 1; i < c.length; i++) {
        const a = idxToPt(c[i - 1]);
        const b = idxToPt(c[i]);
        len += Math.hypot(b.x - a.x, b.y - a.y);
      }
      if (len < minSpurLen) return false;
    }
    return true;
  });

  // Refine pixel chains onto the exact continuous medial ridge and smooth out stair-stepping
  const result: VCarvePoint[][] = [];
  const eps = Math.max(0.08, cell * 0.25);

  for (const rawChain of keptChains) {
    const pts = rawChain.map(idxToPt);
    const isClosedLoop =
      pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;

    // 2 light Laplacian passes to eliminate diagonal raster wobble (pinning endpoints of open branches)
    for (let pass = 0; pass < 2; pass++) {
      if (pts.length < 3) break;
      const copy = pts.map((p) => ({ ...p }));
      const end = isClosedLoop ? pts.length - 1 : pts.length;
      for (let i = isClosedLoop ? 0 : 1; i < (isClosedLoop ? end : end - 1); i++) {
        const prev = copy[(i - 1 + end) % end];
        const next = copy[(i + 1) % end];
        const candidate = {
          x: prev.x * 0.25 + copy[i].x * 0.5 + next.x * 0.25,
          y: prev.y * 0.25 + copy[i].y * 0.5 + next.y * 0.25,
        };
        if (isInsideShape(candidate)) {
          pts[i] = candidate;
        }
      }
      if (isClosedLoop) pts[pts.length - 1] = { ...pts[0] };
    }

    // Sub-pixel snap toward exact ridge of the continuous vector distance field
    const maxShift = cell * 0.65;
    for (let i = 0; i < pts.length; i++) {
      if (!isClosedLoop && (i === 0 || i === pts.length - 1)) continue;
      if (isClosedLoop && i === pts.length - 1) continue;
      const orig = pts[i];
      let cur = { ...orig };
      let curD = exactDistToBoundary(cur);
      for (let it = 0; it < 3; it++) {
        const gx = exactDistToBoundary({ x: cur.x + eps, y: cur.y }) - exactDistToBoundary({ x: cur.x - eps, y: cur.y });
        const gy = exactDistToBoundary({ x: cur.x, y: cur.y + eps }) - exactDistToBoundary({ x: cur.x, y: cur.y - eps });
        const gLen = Math.hypot(gx, gy);
        if (gLen < 1e-4) break;
        const step = eps * 0.6;
        const cand = { x: cur.x + (gx / gLen) * step, y: cur.y + (gy / gLen) * step };
        if (Math.hypot(cand.x - orig.x, cand.y - orig.y) > maxShift) break;
        if (!isInsideShape(cand)) break;
        const cd = exactDistToBoundary(cand);
        if (cd > curD + 0.002) {
          cur = cand;
          curD = cd;
        } else {
          break;
        }
      }
      pts[i] = cur;
    }
    if (isClosedLoop) pts[pts.length - 1] = { ...pts[0] };

    // Simplify tiny collinear sub-segments while preserving smooth curves & depth changes
    const vPts: VCarvePoint[] = [];
    for (const p of pts) {
      const r = exactDistToBoundary(p);
      const last = vPts[vPts.length - 1];
      if (
        !last ||
        Math.hypot(p.x - last.x, p.y - last.y) >= 0.35 ||
        Math.abs(r - last.r) >= 0.1 ||
        p === pts[pts.length - 1]
      ) {
        vPts.push({ x: p.x, y: p.y, r });
      }
    }
    if (vPts.length >= 2) {
      result.push(vPts);
    }
  }

  // Merge open chains that meet strictly two-way at the same endpoint (e.g., after pruning spurs
  // or splitting a closed curve) so the V-bit stays continuous without unnecessary retracts.
  const endpointDist = (a: VCarvePoint, b: VCarvePoint) => Math.hypot(a.x - b.x, a.y - b.y);
  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    for (let i = 0; i < result.length; i++) {
      const a = result[i];
      if (a.length < 2) continue;
      if (a.length > 3 && endpointDist(a[0], a[a.length - 1]) < 0.05) continue; // already closed

      const aEnds: [VCarvePoint, boolean][] = [
        [a[0], true],
        [a[a.length - 1], false],
      ];
      for (const [endPt, atStartA] of aEnds) {
        const matches: { idx: number; atStart: boolean }[] = [];
        for (let j = 0; j < result.length; j++) {
          const b = result[j];
          if (b.length < 2) continue;
          if (endpointDist(b[0], endPt) <= 0.05) {
            if (!(j === i && atStartA)) matches.push({ idx: j, atStart: true });
          }
          if (endpointDist(b[b.length - 1], endPt) <= 0.05) {
            if (!(j === i && !atStartA)) matches.push({ idx: j, atStart: false });
          }
        }
        if (matches.length !== 1) continue;
        const m = matches[0];
        if (m.idx === i) continue; // skip self-loop
        const b = result[m.idx];
        const aAligned = atStartA ? [...a].reverse() : a;
        const bAligned = m.atStart ? b : [...b].reverse();
        const combined = [...aAligned, ...bAligned.slice(1)];
        result[i] = combined;
        result.splice(m.idx, 1);
        mergedAny = true;
        break;
      }
      if (mergedAny) break;
    }
  }

  return result;
}

function polylineLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

interface RampSplit {
  rampPts: Point2D[];
  rampDists: number[];
  rampLen: number;
  restPts: Point2D[];
  restDists: number[];
}

function splitPolylineAtDistance(pts: Point2D[], targetDist: number): RampSplit {
  if (pts.length < 2 || targetDist <= 0.001) {
    const restDists: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      restDists.push(
        i === 0 ? 0 : restDists[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
      );
    }
    return {
      rampPts: [pts[0]],
      rampDists: [0],
      rampLen: 0,
      restPts: pts.slice(),
      restDists,
    };
  }

  const rampPts: Point2D[] = [pts[0]];
  const rampDists: number[] = [0];
  let accum = 0;

  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const segLen = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    if (segLen < 1e-6) continue;

    if (accum + segLen >= targetDist) {
      const remain = targetDist - accum;
      const t = remain / segLen;
      const splitPt: Point2D = {
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
      };
      const lastRamp = rampPts[rampPts.length - 1];
      if (Math.hypot(splitPt.x - lastRamp.x, splitPt.y - lastRamp.y) > 0.001) {
        rampPts.push(splitPt);
        rampDists.push(targetDist);
      }
      const restPts: Point2D[] = [splitPt];
      const restDists: number[] = [targetDist];
      let restAccum = targetDist;
      for (let j = i; j < pts.length; j++) {
        const last = restPts[restPts.length - 1];
        const d = Math.hypot(pts[j].x - last.x, pts[j].y - last.y);
        if (d > 0.001) {
          restAccum += d;
          restPts.push(pts[j]);
          restDists.push(restAccum);
        }
      }
      return {
        rampPts,
        rampDists,
        rampLen: targetDist,
        restPts,
        restDists,
      };
    }

    accum += segLen;
    rampPts.push(curr);
    rampDists.push(accum);
  }

  return {
    rampPts,
    rampDists,
    rampLen: accum,
    restPts: [rampPts[rampPts.length - 1]],
    restDists: [accum],
  };
}

interface PolyBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
}

function dedupePolyline(pts: Point2D[], isClosed: boolean, eps = 0.005): Point2D[] {
  const out: Point2D[] = [];
  for (const pt of pts) {
    if (
      out.length === 0 ||
      Math.hypot(pt.x - out[out.length - 1].x, pt.y - out[out.length - 1].y) > eps
    ) {
      out.push(pt);
    }
  }
  if (isClosed && out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) > eps) {
      out.push({ x: first.x, y: first.y });
    }
  }
  return out;
}

function computePolyBounds(pts: Point2D[]): PolyBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

function isPolyContainedIn(
  innerPts: Point2D[],
  innerBBox: PolyBounds,
  innerArea: number,
  outerClosed: Point2D[],
  outerBBox: PolyBounds,
  outerArea: number
): boolean {
  if (outerArea <= innerArea * 1.01) return false;
  const tol = 0.02;
  if (
    innerBBox.minX < outerBBox.minX - tol ||
    innerBBox.maxX > outerBBox.maxX + tol ||
    innerBBox.minY < outerBBox.minY - tol ||
    innerBBox.maxY > outerBBox.maxY + tol
  ) {
    return false;
  }

  const count = innerPts.length;
  const sampleCount = Math.min(count, 8);
  for (let s = 0; s < sampleCount; s++) {
    const idx =
      sampleCount === 1 ? 0 : Math.floor((s * (count - 1)) / (sampleCount - 1));
    if (!pointInPolygon(innerPts[idx], outerClosed)) {
      return false;
    }
  }
  return true;
}

/**
 * Rotate a closed polyline so it enters at the point (existing vertex or perpendicular edge projection)
 * closest to (refX, refY), minimizing useless rapid travel between cuts while preserving shape & winding.
 */
function optimizeClosedEntry(
  pts: Point2D[],
  refX: number,
  refY: number
): { poly: Point2D[]; distSq: number } {
  const ring = ensureClosedUnique(pts);
  const n = ring.length;
  if (n < 3) {
    return { poly: pts, distSq: pts.length > 0 ? (pts[0].x - refX) ** 2 + (pts[0].y - refY) ** 2 : Infinity };
  }

  let bestVertexIdx = 0;
  let bestVertexDistSq = Infinity;
  for (let i = 0; i < n; i++) {
    const dx = ring[i].x - refX;
    const dy = ring[i].y - refY;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestVertexDistSq) {
      bestVertexDistSq = dSq;
      bestVertexIdx = i;
    }
  }
  const bestVertexDist = Math.sqrt(bestVertexDistSq);

  // Check if projecting orthogonally onto an edge saves meaningful travel (> 0.25 mm)
  let bestEdgeIdx = -1;
  let bestEdgePt: Point2D | null = null;
  let bestEdgeDist = bestVertexDist - 0.25;

  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const lenSq = vx * vx + vy * vy;
    if (lenSq < 1) continue;
    const t = ((refX - a.x) * vx + (refY - a.y) * vy) / lenSq;
    if (t <= 0.02 || t >= 0.98) continue;
    const px = a.x + t * vx;
    const py = a.y + t * vy;
    if (Math.hypot(px - a.x, py - a.y) < 0.05 || Math.hypot(px - b.x, py - b.y) < 0.05) {
      continue;
    }
    const d = Math.hypot(px - refX, py - refY);
    if (d < bestEdgeDist) {
      bestEdgeDist = d;
      bestEdgeIdx = i;
      bestEdgePt = { x: px, y: py };
    }
  }

  if (bestEdgeIdx >= 0 && bestEdgePt) {
    const rotated: Point2D[] = [bestEdgePt];
    for (let k = 1; k <= n; k++) {
      rotated.push(ring[(bestEdgeIdx + k) % n]);
    }
    rotated.push({ x: bestEdgePt.x, y: bestEdgePt.y });
    return { poly: rotated, distSq: bestEdgeDist * bestEdgeDist };
  }

  const rotated: Point2D[] = [];
  for (let k = 0; k < n; k++) {
    rotated.push(ring[(bestVertexIdx + k) % n]);
  }
  rotated.push({ x: rotated[0].x, y: rotated[0].y });
  return { poly: rotated, distSq: bestVertexDistSq };
}

function optimizeOpenEntry(
  pts: Point2D[],
  refX: number,
  refY: number
): { poly: Point2D[]; distSq: number } {
  if (pts.length < 2) {
    return { poly: pts, distSq: pts.length > 0 ? (pts[0].x - refX) ** 2 + (pts[0].y - refY) ** 2 : Infinity };
  }
  const s = pts[0];
  const e = pts[pts.length - 1];
  const ds = (s.x - refX) ** 2 + (s.y - refY) ** 2;
  const de = (e.x - refX) ** 2 + (e.y - refY) ** 2;
  if (de < ds) {
    return { poly: [...pts].reverse(), distSq: de };
  }
  return { poly: pts, distSq: ds };
}

function orderOpenPolylinesNearest(
  polylines: Point2D[][],
  startX: number,
  startY: number
): Point2D[][] {
  if (polylines.length <= 1) {
    return polylines.length === 1 ? [optimizeOpenEntry(polylines[0], startX, startY).poly] : [];
  }
  const remaining = polylines.slice();
  const ordered: Point2D[][] = [];
  let rx = startX;
  let ry = startY;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    let bestPoly = remaining[0];
    for (let i = 0; i < remaining.length; i++) {
      const candidate = optimizeOpenEntry(remaining[i], rx, ry);
      if (candidate.distSq < bestDistSq) {
        bestDistSq = candidate.distSq;
        bestIdx = i;
        bestPoly = candidate.poly;
      }
    }
    remaining.splice(bestIdx, 1);
    ordered.push(bestPoly);
    const last = bestPoly[bestPoly.length - 1];
    rx = last.x;
    ry = last.y;
  }
  return ordered;
}

function bboxMinDistSq(b: PolyBounds, x: number, y: number): number {
  const dx = x < b.minX ? b.minX - x : x > b.maxX ? x - b.maxX : 0;
  const dy = y < b.minY ? b.minY - y : y > b.maxY ? y - b.maxY : 0;
  return dx * dx + dy * dy;
}

interface FlatOptimizableStroke {
  pts: Point2D[];
  isClosed: boolean;
  isRoundTrip: boolean;
  bbox: PolyBounds;
}

/**
 * Globally optimize an unordered set of pen/laser-engrave strokes (no inner-first constraint):
 * 1. Fast bbox-pruned nearest-neighbor tour from (startX, startY) with exact entry-point selection.
 * 2. Open-path (or return-to-home) 2-opt untangling to further reduce rapid travel.
 * 3. Final sequential entry-point / direction re-optimization along the resulting tour.
 */
function optimizeFlatStrokes<T extends FlatOptimizableStroke>(
  strokes: T[],
  startX: number,
  startY: number,
  returnHome?: Point2D | null
): T[] {
  const n = strokes.length;
  if (n === 0) return [];
  if (n === 1) {
    const s = strokes[0];
    const opt = s.isClosed
      ? optimizeClosedEntry(s.pts, startX, startY)
      : optimizeOpenEntry(s.pts, startX, startY);
    return [{ ...s, pts: opt.poly }];
  }

  // 1. Greedy nearest-neighbor using O(1) swap-remove and bbox lower-bound pruning
  const pool: T[] = strokes.slice();
  const tour: T[] = new Array(n);
  let rx = startX;
  let ry = startY;

  for (let step = 0; step < n; step++) {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    let bestPoly = pool[0].pts;

    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      if (bboxMinDistSq(cand.bbox, rx, ry) >= bestDistSq) continue;
      const opt = cand.isClosed
        ? optimizeClosedEntry(cand.pts, rx, ry)
        : optimizeOpenEntry(cand.pts, rx, ry);
      if (opt.distSq < bestDistSq) {
        bestDistSq = opt.distSq;
        bestIdx = i;
        bestPoly = opt.poly;
      }
    }

    const chosen = pool[bestIdx];
    const lastIdx = pool.length - 1;
    pool[bestIdx] = pool[lastIdx];
    pool.pop();

    const orderedStroke: T = { ...chosen, pts: bestPoly };
    tour[step] = orderedStroke;
    const exit = chosen.isRoundTrip ? bestPoly[0] : bestPoly[bestPoly.length - 1];
    rx = exit.x;
    ry = exit.y;
  }

  // 2. Fast 2-opt untangling on stroke endpoints (bounded for very large hatch sets)
  if (n >= 3 && n <= 1500) {
    const startsX = new Float64Array(n);
    const startsY = new Float64Array(n);
    const endsX = new Float64Array(n);
    const endsY = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const s = tour[i];
      const p0 = s.pts[0];
      const p1 = s.isRoundTrip ? p0 : s.pts[s.pts.length - 1];
      startsX[i] = p0.x;
      startsY[i] = p0.y;
      endsX[i] = p1.x;
      endsY[i] = p1.y;
    }

    const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(bx - ax, by - ay);
    const hasHome = Boolean(returnHome);
    const hx = returnHome?.x ?? 0;
    const hy = returnHome?.y ?? 0;
    const maxPasses = Math.min(8, Math.max(2, Math.ceil(360 / Math.max(1, n))));

    for (let pass = 0; pass < maxPasses; pass++) {
      let improved = false;
      for (let i = 0; i < n - 1; i++) {
        const ax = i === 0 ? startX : endsX[i - 1];
        const ay = i === 0 ? startY : endsY[i - 1];
        const dA = dist(ax, ay, startsX[i], startsY[i]);

        for (let j = i + 1; j < n; j++) {
          const dANew = dist(ax, ay, endsX[j], endsY[j]);
          let delta: number;
          if (j < n - 1) {
            const dx = startsX[j + 1];
            const dy = startsY[j + 1];
            delta = dANew + dist(startsX[i], startsY[i], dx, dy) - (dA + dist(endsX[j], endsY[j], dx, dy));
          } else if (hasHome) {
            delta = dANew + dist(startsX[i], startsY[i], hx, hy) - (dA + dist(endsX[j], endsY[j], hx, hy));
          } else {
            delta = dANew - dA;
          }

          if (delta < -0.05) {
            // Reverse tour[i..j] and flip each reversed stroke's entry/exit endpoints
            let lo = i;
            let hi = j;
            while (lo < hi) {
              const tmpS = tour[lo];
              tour[lo] = tour[hi];
              tour[hi] = tmpS;

              const tmpSx = startsX[lo];
              const tmpSy = startsY[lo];
              const tmpEx = endsX[lo];
              const tmpEy = endsY[lo];

              startsX[lo] = endsX[hi];
              startsY[lo] = endsY[hi];
              endsX[lo] = startsX[hi];
              endsY[lo] = startsY[hi];

              startsX[hi] = tmpEx;
              startsY[hi] = tmpEy;
              endsX[hi] = tmpSx;
              endsY[hi] = tmpSy;

              lo++;
              hi--;
            }
            if (lo === hi) {
              const tmpSx = startsX[lo];
              const tmpSy = startsY[lo];
              startsX[lo] = endsX[lo];
              startsY[lo] = endsY[lo];
              endsX[lo] = tmpSx;
              endsY[lo] = tmpSy;
            }
            improved = true;
            break;
          }
        }
        if (improved) break;
      }
      if (!improved) break;
    }

    // 3. Re-optimize exact seam / direction along the improved tour
    let curRx = startX;
    let curRy = startY;
    for (let i = 0; i < n; i++) {
      const s = tour[i];
      const opt = s.isClosed
        ? optimizeClosedEntry(s.pts, curRx, curRy)
        : optimizeOpenEntry(s.pts, curRx, curRy);
      tour[i] = { ...s, pts: opt.poly };
      const exit = s.isRoundTrip ? opt.poly[0] : opt.poly[opt.poly.length - 1];
      curRx = exit.x;
      curRy = exit.y;
    }
  }

  return tour;
}

interface StraightRun {
  startDist: number;
  endDist: number;
  length: number;
}

const STRAIGHT_RUN_COS_TOL = Math.cos((1.5 * Math.PI) / 180);

function findStraightRuns(
  poly: Point2D[],
  isClosed: boolean,
  totalLen: number
): StraightRun[] {
  if (poly.length < 2 || totalLen < 1e-5) return [];

  interface RawRun {
    startDist: number;
    endDist: number;
    ux: number;
    uy: number;
  }

  const runs: RawRun[] = [];
  let dist = 0;

  for (let i = 1; i < poly.length; i++) {
    const dx = poly[i].x - poly[i - 1].x;
    const dy = poly[i].y - poly[i - 1].y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-5) continue;
    const ux = dx / len;
    const uy = dy / len;
    const prev = runs[runs.length - 1];
    // Compare against the run's anchor direction so gradual curves never merge into a fake straight line
    if (prev && prev.ux * ux + prev.uy * uy >= STRAIGHT_RUN_COS_TOL) {
      prev.endDist = dist + len;
    } else {
      runs.push({ startDist: dist, endDist: dist + len, ux, uy });
    }
    dist += len;
  }

  if (
    isClosed &&
    runs.length >= 2 &&
    runs[runs.length - 1].ux * runs[0].ux + runs[runs.length - 1].uy * runs[0].uy >=
      STRAIGHT_RUN_COS_TOL
  ) {
    const last = runs.pop()!;
    const first = runs[0];
    runs[0] = {
      startDist: last.startDist,
      endDist: first.endDist + totalLen,
      ux: first.ux,
      uy: first.uy,
    };
  }

  return runs.map((r) => ({
    startDist: r.startDist,
    endDist: r.endDist,
    length: r.endDist - r.startDist,
  }));
}

function wrapDist(d: number, totalLen: number): number {
  const m = d % totalLen;
  return m < 0 ? m + totalLen : m;
}

function circularDist(a: number, b: number, totalLen: number, isClosed: boolean): number {
  const diff = Math.abs(a - b);
  return isClosed ? Math.min(diff, totalLen - diff) : diff;
}

function getTabWindows(
  poly: Point2D[],
  isClosed: boolean,
  totalLen: number,
  tabCount: number,
  tabWidthMm: number,
  tabOffsetMm = 0
): [number, number][] {
  if (tabCount <= 0 || totalLen < tabWidthMm * 2.5) return [];
  const half = tabWidthMm / 2;
  const spacing = totalLen / tabCount;

  // Base evenly spaced target centers
  const targets: number[] = [];
  for (let i = 0; i < tabCount; i++) {
    targets.push(spacing * (i + 0.5));
  }

  // Prefer the midpoint of straight segments long enough to hold the full centerline tab span
  const qualifyingRuns = findStraightRuns(poly, isClosed, totalLen).filter(
    (r) => r.length >= tabWidthMm
  );

  let centers: number[];
  if (qualifyingRuns.length === 0) {
    centers = targets;
  } else {
    const buckets = new Map<number, number>();
    for (const target of targets) {
      let bestRunIdx = 0;
      let bestDist = Infinity;
      for (let rIdx = 0; rIdx < qualifyingRuns.length; rIdx++) {
        const run = qualifyingRuns[rIdx];
        const mid = wrapDist(run.startDist + run.length / 2, totalLen);
        const d = circularDist(target, mid, totalLen, isClosed);
        if (d < bestDist) {
          bestDist = d;
          bestRunIdx = rIdx;
        }
      }
      buckets.set(bestRunIdx, (buckets.get(bestRunIdx) ?? 0) + 1);
    }

    centers = [];
    for (const [rIdx, count] of buckets.entries()) {
      const run = qualifyingRuns[rIdx];
      const minC = run.startDist + half;
      const maxC = run.endDist - half;
      if (count === 1) {
        centers.push(run.startDist + run.length / 2);
      } else {
        for (let j = 0; j < count; j++) {
          const raw = run.startDist + (run.length * (j + 0.5)) / count;
          centers.push(Math.max(minC, Math.min(maxC, raw)));
        }
      }
    }
  }

  // Apply user offset smoothly along the contour (0 keeps tabs centered on straight segments)
  const windows: [number, number][] = [];
  for (const baseCenter of centers) {
    const shifted = baseCenter + tabOffsetMm;
    if (isClosed) {
      const c = wrapDist(shifted, totalLen);
      const start = c - half;
      const end = c + half;
      if (start < 0) {
        windows.push([0, end]);
        windows.push([totalLen + start, totalLen]);
      } else if (end > totalLen) {
        windows.push([start, totalLen]);
        windows.push([0, end - totalLen]);
      } else {
        windows.push([start, end]);
      }
    } else {
      const c = Math.max(half, Math.min(totalLen - half, shifted));
      windows.push([Math.max(0, c - half), Math.min(totalLen, c + half)]);
    }
  }

  return windows;
}

function isInTabWindows(distAlong: number, windows: [number, number][]): boolean {
  for (let i = 0; i < windows.length; i++) {
    if (distAlong >= windows[i][0] && distAlong <= windows[i][1]) return true;
  }
  return false;
}

export function generateGCodeAndToolpath(params: {
  paths: ParsedSvgPath[];
  settings: ToolpathSettings;
  tool: ToolBit;
  machine: MachineProfile;
  imageLayer?: Pick<ProcessedImageLayer, 'layer' | 'widthMm' | 'heightMm' | 'runs' | 'heightField'> | null;
}): GeneratedGCodeResult {
  const { paths, settings, tool, machine, imageLayer } = params;
  const dec = settings.decimalPlaces;
  const fmt = (n: number) => n.toFixed(dec);
  const machineOrigin = getMachineOrigin(machine);
  const cornerOriginMode = isCornerOrigin(machineOrigin);
  const gcodeShift = getGcodeOriginShift(
    machineOrigin,
    settings.stockWidthMm,
    settings.stockHeightMm,
    settings.originOffsetX,
    settings.originOffsetY
  );
  const toGcodeX = (x: number) => x + gcodeShift.x;
  const toGcodeY = (y: number) => y + gcodeShift.y;

  // Enforce Gordix hardware limits on feed/rapid/Z!
  const feedRequested = settings.feedRateMmMin;
  const feedXY = Math.min(Math.max(feedRequested, 30), machine.maxFeedXY);
  const feedClamped = feedRequested > machine.maxFeedXY;
  const plungeFeed = Math.min(Math.max(settings.plungeRateMmMin, 20), machine.maxFeedZ);
  const rapidXY = Math.min(Math.max(settings.rapidRateMmMin, 100), machine.maxFeedXY);
  const maxSafeZ = Math.min(machine.maxSafeZMm ?? machine.maxZTravel, machine.maxZTravel);
  const safeZ = Math.min(Math.max(settings.safeZMm, Math.min(2, maxSafeZ)), maxSafeZ);
  const maxAllowedDepth = Math.min(Math.max(settings.totalDepthMm, 0.1), machine.maxZTravel);
  const stepdown = Math.min(Math.max(settings.depthPerPassMm, 0.1), maxAllowedDepth);
  const toolRadius = tool.diameterMm / 2;

  const lines: string[] = [];
  const segments: GCodeSegment[] = [];

  let curX = -gcodeShift.x;
  let curY = -gcodeShift.y;
  let curZ = safeZ;
  let cumulativeTimeSec = 0;
  let totalCutDist = 0;
  let totalRapidDist = 0;
  let clampedMoveCount = 0;
  let maxFeedUsed = 0;
  let maxDepth = 0;
  let reliefAnalysis: ImageReliefAnalysis | undefined;
  let lastModalX: string | null = null;
  let lastModalY: string | null = null;
  let lastModalZ: string | null = null;
  let lastModalFeed: number | null = null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const trackBounds = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const emitLine = (line: string) => {
    lines.push(line);
  };

  const emitMove = (
    type: SegmentType,
    tx: number,
    ty: number,
    tz: number,
    requestedSpeed: number,
    spindleOrPower: number,
    passIndex: number,
    pathId?: string,
    gcodeOverride?: string
  ) => {
    const dx = tx - curX;
    const dy = ty - curY;
    const dz = tz - curZ;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 0.0005 && !gcodeOverride) return;

    const effectiveSpeed = Math.min(
      requestedSpeed,
      Math.abs(dz) > Math.abs(dx) + Math.abs(dy) ? machine.maxFeedZ : machine.maxFeedXY
    );
    const wasClamped = type !== 'rapid' && feedClamped && effectiveSpeed === machine.maxFeedXY;
    if (wasClamped) clampedMoveCount++;

    const durationSec = (len / Math.max(effectiveSpeed, 10)) * 60;
    cumulativeTimeSec += durationSec;
    if (type === 'rapid' || type === 'retract') {
      totalRapidDist += len;
    } else {
      totalCutDist += len;
    }
    if (effectiveSpeed > maxFeedUsed) maxFeedUsed = effectiveSpeed;
    if (tz < 0 && Math.abs(tz) > maxDepth) maxDepth = Math.abs(tz);

    trackBounds(tx, ty);

    const roundedSpeed = Math.round(effectiveSpeed);
    let gLine = gcodeOverride;
    if (gLine === undefined) {
      const fx = fmt(toGcodeX(tx));
      const fy = fmt(toGcodeY(ty));
      const fz = fmt(tz);
      const parts: string[] = [];
      if (fx !== lastModalX) parts.push(`X${fx}`);
      if (fy !== lastModalY) parts.push(`Y${fy}`);
      if (fz !== lastModalZ) parts.push(`Z${fz}`);
      if (parts.length === 0) {
        gLine = '';
      } else if (type === 'rapid' || type === 'retract') {
        gLine = `G0 ${parts.join(' ')}`;
      } else {
        if (roundedSpeed !== lastModalFeed) {
          parts.push(`F${roundedSpeed}`);
          lastModalFeed = roundedSpeed;
        }
        gLine = `G1 ${parts.join(' ')}`;
      }
      if (parts.length > 0) {
        lastModalX = fx;
        lastModalY = fy;
        lastModalZ = fz;
      }
    }
    if (gLine) {
      emitLine(gLine);
    }

    segments.push({
      index: segments.length,
      lineNumber: lines.length,
      type,
      from: { x: curX, y: curY, z: curZ },
      to: { x: tx, y: ty, z: tz },
      feedMmMin: roundedSpeed,
      spindleOrPower,
      passIndex,
      pathId,
      lengthMm: len,
      durationSec,
      cumulativeTimeSec,
      wasClamped,
    });

    curX = tx;
    curY = ty;
    curZ = tz;
  };

  const penYOffsetMm =
    settings.operation === 'draw'
      ? calculatePenYOffsetMm(settings.penDiameterMm, machine.penHolder)
      : 0;
  // Ground-truth Gordix Draw Converter adds the negative Y-offset directly (e.g. -25 + -7.600 = -32.600).
  const penCarriageShiftY = settings.operation === 'draw' ? penYOffsetMm : 0;
  const fmtDraw = (n: number) => n.toFixed(3);
  const drawGlobalFeed = Math.round(Math.min(Math.max(feedRequested, 30), machine.maxFeedXY));
  let lastDrawFeed = drawGlobalFeed;
  let lastLaserFeed = drawGlobalFeed;

  const normalizedColorFilter =
    settings.operation === 'draw' && settings.drawColorFilter
      ? settings.drawColorFilter.trim().toLowerCase()
      : null;

  const activePaths = paths.filter((p) => {
    if (!p.included || p.points.length < 2) return false;
    if (normalizedColorFilter) {
      const c = (p.strokeColor || '').trim().toLowerCase();
      return c === normalizedColorFilter;
    }
    return true;
  });

  const supportsDynamicLaser = machine.supportsDynamicLaser !== false;
  const fixedLaserPowerPct = machine.fixedLaserPowerPct;
  const useDynamicLaser =
    settings.operation === 'laser' &&
    supportsDynamicLaser &&
    Boolean(settings.laserDynamicPower);

  if (settings.operation === 'draw') {
    if (settings.includeHeaderComments) {
      emitLine(`(Generated by Toolpath Studio 2.0)`);
      emitLine(`(Tool: Pen Body ${settings.penDiameterMm}mm)`);
      emitLine(`(Y Offset Applied: ${penYOffsetMm.toFixed(3)}mm)`);
      if (normalizedColorFilter) {
        emitLine(`(Color Filter: ${settings.drawColorFilter} - ${activePaths.length} path(s))`);
      }
      if (settings.drawGrayscale) {
        const lo = Math.min(settings.drawGrayscaleMinS, settings.drawGrayscaleMaxS);
        const hi = Math.max(settings.drawGrayscaleMinS, settings.drawGrayscaleMaxS);
        emitLine(`(Grayscale Power Range: S${lo} - S${hi})`);
      }
      if (feedClamped) {
        emitLine(`(NOTICE: Requested feed ${feedRequested} mm/min clamped to ${machine.maxFeedXY} mm/min)`);
      }
    }
    const drawStartLines = machine.gcode?.startGcode?.draw ?? ['G21', 'G90'];
    for (const line of drawStartLines) {
      if (line.trim()) emitLine(line.trim());
    }
    emitLine(`G1 F${drawGlobalFeed}`);
  } else if (settings.operation === 'laser') {
    if (settings.includeHeaderComments) {
      emitLine(`(Generated by Toolpath Studio 2.0)`);
      emitLine(`(Device: ${machine.name})`);
      emitLine(`(Tool: Laser)`);
      emitLine(`(Y Offset Applied: 0.000mm)`);
      const modeLabel =
        settings.laserTask === 'engrave'
          ? `ENGRAVE - ${settings.laserEngraveStyle}`
          : 'CUT THROUGH';
      emitLine(`(Laser Mode: ${modeLabel})`);
      if (useDynamicLaser) {
        emitLine(`(Laser Power Mode: M4 Dynamic - grayscale & corner scaling)`);
      }
      if (settings.laserColorPowerMap && fixedLaserPowerPct === undefined) {
        emitLine(`(Laser Color Mapping: ON - up to ${settings.laserPowerPct}%)`);
      }
      if (feedClamped) {
        emitLine(`(NOTICE: Requested feed ${feedRequested} mm/min clamped to ${machine.maxFeedXY} mm/min)`);
      }
    }
    const laserStartLines = machine.gcode?.startGcode?.laser ?? ['G21', 'G90'];
    for (const line of laserStartLines) {
      if (line.trim()) emitLine(line.trim());
    }
    emitLine(`G1 F${drawGlobalFeed}`);
    if (useDynamicLaser) {
      emitLine('M4 S0');
    }
  } else {
    if (settings.includeHeaderComments) {
      emitLine(`; Generated by Toolpath Studio 2.0`);
      emitLine(`; Machine: ${machine.name} (${machine.workAreaX}x${machine.workAreaY}mm, Max XY ${machine.maxFeedXY} mm/min)`);
      emitLine(`; Operation: ${settings.operation.toUpperCase()} | Tool: ${tool.name}`);
      if (feedClamped) {
        emitLine(`; NOTICE: Requested feed ${feedRequested} mm/min clamped to ${machine.maxFeedXY} mm/min limit`);
      }
      emitLine(`; Stock: ${settings.stockWidthMm}x${settings.stockHeightMm}x${settings.stockThicknessMm}mm`);
      emitLine(`; Optimized: inner-to-outer order, nearest-neighbor travel, smart entry points`);
    }

    const routeStartLines = machine.gcode?.startGcode?.route ?? ['G21', 'G90'];
    for (const line of routeStartLines) {
      if (line.trim()) emitLine(line.trim());
    }
    emitLine(`G0 X0 Y0 F${Math.round(rapidXY)}`);
    emitLine(`G0 Z${fmt(safeZ)}`);
    lastModalX = fmt(0);
    lastModalY = fmt(0);
    lastModalZ = fmt(safeZ);
    lastModalFeed = Math.round(rapidXY);
  }

  let passCount = 1;

  if (settings.operation === 'route') {
    passCount = Math.max(1, Math.ceil(maxAllowedDepth / stepdown - 1e-9));
  } else if (settings.operation === 'laser') {
    passCount = Math.max(1, Math.round(settings.laserPasses));
  }

  const ox = cornerOriginMode ? 0 : settings.originOffsetX;
  const oy = cornerOriginMode ? 0 : settings.originOffsetY;

  // Emit raster image engraving / heightmap runs FIRST so vector cuts do not loosen the workpiece early
  if (
    imageLayer &&
    imageLayer.layer.enabled &&
    imageLayer.runs.length > 0
  ) {
    const layer = imageLayer.layer;
    const imgOffX = ox + layer.offsetXMm;
    const imgOffY = oy + layer.offsetYMm;
    const rasterFeed = Math.round(
      Math.min(Math.max(layer.engraveFeedMmMin, 60), machine.maxFeedXY)
    );
    if (settings.includeHeaderComments) {
      emitLine(`(Image Layer: ${layer.fileName} - ${layer.ditherMode})`);
    }

    // Group contiguous touching runs on the same scanline so grayscale heightmaps stay smooth
    // without retracting or toggling M05/M03 between adjacent shades.
    const groupedSpans: (typeof imageLayer.runs)[] = [];
    for (const run of imageLayer.runs) {
      const prevSpan = groupedSpans[groupedSpans.length - 1];
      const prevRun = prevSpan?.[prevSpan.length - 1];
      if (
        prevRun &&
        Math.abs(run.yMm - prevRun.yMm) < 0.001 &&
        Math.abs(run.x1Mm - prevRun.x2Mm) < 0.05
      ) {
        prevSpan.push(run);
      } else {
        groupedSpans.push([run]);
      }
    }

    if (settings.operation === 'route') {
      const maxAllowed = Math.max(0.1, settings.stockThicknessMm);
      const minD = Math.max(0, Math.min(maxAllowed, layer.minDepthMm ?? 0));
      const maxD = Math.max(minD, Math.min(maxAllowed, layer.maxDepthMm ?? Math.min(3, maxAllowed)));
      const stepdown = Math.max(0.1, settings.depthPerPassMm);
      const rasterPasses = Math.max(1, Math.ceil(Math.max(0.01, maxD) / stepdown));
      const pathPlungeFeed = Math.min(plungeFeed, rasterFeed);
      if (rasterPasses > passCount) passCount = rasterPasses;

      const hf = imageLayer.heightField;
      if (hf && hf.heights01.length === hf.cols * hf.rows) {
        const carveMode: 'full' | 'rough' | 'finish' = layer.carveMode ?? 'full';
        const stockLeave =
          carveMode === 'rough'
            ? Math.max(0, Math.min(2, layer.stockToLeaveMm ?? 0.25))
            : 0;
        const surfaceDepth = buildSurfaceDepthField(hf, minD, maxD);
        const safeDepth = computeSafeTipDepthField(
          surfaceDepth,
          hf.cols,
          hf.rows,
          hf.cellW,
          hf.cellH,
          tool,
          maxD
        );

        let cutDepthField = safeDepth;
        let activeMask: Uint8Array | null = null;
        let roughDiaUsed: number | undefined;
        let restSkippedPct: number | undefined;
        let restSpanCount = 0;
        let roughStepoverMm: number | undefined;
        let finishStepoverMm: number | undefined;
        let fullStepoverMm: number | undefined;
        let rowsToEmit: number[];

        if (carveMode === 'rough') {
          cutDepthField = new Float32Array(safeDepth.length);
          for (let i = 0; i < safeDepth.length; i++) {
            cutDepthField[i] = Math.max(0, safeDepth[i] - stockLeave);
          }
          const effDia = 2 * getEffectiveRadiusAtDepth(tool, maxD);
          const defaultRoughStepPct =
            tool.kind === 'endmill' ? 70 : tool.kind === 'ballnose' ? 45 : 30;
          const roughStepPct = Math.max(
            15,
            Math.min(90, layer.roughStepoverPct ?? defaultRoughStepPct)
          );
          const targetStepMm = Math.max(
            hf.cellH,
            Math.min(effDia * 0.9, effDia * (roughStepPct / 100))
          );
          const rowStride = Math.max(1, Math.floor(targetStepMm / hf.cellH));
          roughStepoverMm = Number((rowStride * hf.cellH).toFixed(2));
          rowsToEmit = [];
          for (let r = 0; r < hf.rows; r += rowStride) {
            rowsToEmit.push(r);
          }
          if (rowsToEmit.length === 0 || rowsToEmit[rowsToEmit.length - 1] !== hf.rows - 1) {
            rowsToEmit.push(hf.rows - 1);
          }
          if (settings.includeHeaderComments) {
            emitLine(
              `(Heightmap Carve: ROUGHING - ${tool.diameterMm.toFixed(2)}mm ${tool.kind}, stepover ${roughStepoverMm.toFixed(2)}mm [${roughStepPct}%], ${rowsToEmit.length}/${hf.rows} lines, every pixel height checked, leaving ${stockLeave.toFixed(2)}mm stock)`
            );
          }
        } else if (carveMode === 'finish') {
          const effDia = 2 * getEffectiveRadiusAtDepth(tool, maxD);
          const defaultFinishStepPct =
            tool.kind === 'ballnose' ? 20 : tool.kind === 'endmill' ? 30 : 15;
          const finishStepPct = Math.max(
            5,
            Math.min(70, layer.finishStepoverPct ?? defaultFinishStepPct)
          );
          const targetStepMm = Math.max(
            hf.cellH,
            Math.min(effDia * 0.9, effDia * (finishStepPct / 100))
          );
          const rowStride = Math.max(1, Math.floor(targetStepMm / hf.cellH));
          finishStepoverMm = Number((rowStride * hf.cellH).toFixed(2));
          rowsToEmit = [];
          for (let r = 0; r < hf.rows; r += rowStride) {
            rowsToEmit.push(r);
          }
          if (rowsToEmit.length === 0 || rowsToEmit[rowsToEmit.length - 1] !== hf.rows - 1) {
            rowsToEmit.push(hf.rows - 1);
          }

          const roughDia = Math.max(0.5, layer.roughedWithBitMm ?? Math.max(tool.diameterMm * 2, 6));
          const roughKind = layer.roughedWithBitKind ?? 'endmill';
          const roughSpec = { kind: roughKind, diameterMm: roughDia };
          roughDiaUsed = roughDia;
          const roughSafeDepth = computeSafeTipDepthField(
            surfaceDepth,
            hf.cols,
            hf.rows,
            hf.cellW,
            hf.cellH,
            roughSpec,
            maxD
          );

          // If roughing ran with perimeter enabled (default), the cutter swept its full
          // safe envelope including straight outer borders. If perimeter was disabled,
          // only count material cleared along the roughing scanlines.
          const roughHadPerimeter = layer.roughPerimeter ?? true;
          let roughVisitedDepth = roughSafeDepth;
          if (!roughHadPerimeter) {
            const roughEffDia = 2 * getEffectiveRadiusAtDepth(roughSpec, maxD);
            const defaultRoughStepPct =
              roughKind === 'endmill' ? 70 : roughKind === 'ballnose' ? 45 : 30;
            const roughStepPct = Math.max(
              15,
              Math.min(90, layer.roughStepoverPct ?? defaultRoughStepPct)
            );
            const roughTargetStepMm = Math.max(
              hf.cellH,
              Math.min(roughEffDia * 0.9, roughEffDia * (roughStepPct / 100))
            );
            const roughRowStride = Math.max(1, Math.floor(roughTargetStepMm / hf.cellH));
            roughVisitedDepth = new Float32Array(roughSafeDepth.length);
            for (let r = 0; r < hf.rows; r += roughRowStride) {
              const off = r * hf.cols;
              roughVisitedDepth.set(roughSafeDepth.subarray(off, off + hf.cols), off);
            }
            const lastOff = (hf.rows - 1) * hf.cols;
            roughVisitedDepth.set(roughSafeDepth.subarray(lastOff, lastOff + hf.cols), lastOff);
          }

          // Compare against the actual material swept by the roughing bit body
          // rather than its centerline, so straight edges already cleared by the
          // roughing perimeter are skipped and finishing targets corners, raised edges, and fine detail.
          const sweptRoughDepth = computeSweptDepthField(
            roughVisitedDepth,
            hf.cols,
            hf.rows,
            hf.cellW,
            hf.cellH,
            roughSpec,
            maxD,
            safeDepth
          );

          const rawNeed = new Uint8Array(safeDepth.length);
          let totalCarvedCells = 0;
          let keptCarvedCells = 0;
          for (let i = 0; i < safeDepth.length; i++) {
            if (safeDepth[i] > 0.02) {
              totalCarvedCells++;
              if (safeDepth[i] - sweptRoughDepth[i] > 0.06) {
                rawNeed[i] = 1;
              }
            }
          }
          // 1-cell horizontal overlap so finishing blends cleanly into the roughed floor
          activeMask = new Uint8Array(safeDepth.length);
          for (let r = 0; r < hf.rows; r++) {
            const rowOff = r * hf.cols;
            for (let c = 0; c < hf.cols; c++) {
              const keep =
                rawNeed[rowOff + c] ||
                (c > 0 && rawNeed[rowOff + c - 1]) ||
                (c + 1 < hf.cols && rawNeed[rowOff + c + 1]);
              if (keep && safeDepth[rowOff + c] > 0.01) {
                activeMask[rowOff + c] = 1;
                keptCarvedCells++;
              }
            }
          }
          restSkippedPct =
            totalCarvedCells > 0
              ? Number((((totalCarvedCells - keptCarvedCells) / totalCarvedCells) * 100).toFixed(1))
              : 0;
          if (settings.includeHeaderComments) {
            emitLine(
              `(Heightmap Carve: FINISHING - Rest carving after ${roughDia.toFixed(2)}mm ${roughKind}, stepover ${finishStepoverMm.toFixed(2)}mm [${finishStepPct}%], ${rowsToEmit.length}/${hf.rows} lines, skipping ${restSkippedPct}% already cleared)`
            );
          }
        } else {
          const effDia = 2 * getEffectiveRadiusAtDepth(tool, maxD);
          const defaultFullStepPct =
            tool.kind === 'ballnose' ? 20 : tool.kind === 'endmill' ? 35 : 15;
          const fullStepPct = Math.max(
            5,
            Math.min(90, layer.fullStepoverPct ?? defaultFullStepPct)
          );
          const targetStepMm = Math.max(
            hf.cellH,
            Math.min(effDia * 0.9, effDia * (fullStepPct / 100))
          );
          const rowStride = Math.max(1, Math.floor(targetStepMm / hf.cellH));
          fullStepoverMm = Number((rowStride * hf.cellH).toFixed(2));
          rowsToEmit = [];
          for (let r = 0; r < hf.rows; r += rowStride) {
            rowsToEmit.push(r);
          }
          if (rowsToEmit.length === 0 || rowsToEmit[rowsToEmit.length - 1] !== hf.rows - 1) {
            rowsToEmit.push(hf.rows - 1);
          }
          if (settings.includeHeaderComments) {
            emitLine(
              `(Heightmap Carve: FULL - Gouge protected for ${tool.diameterMm.toFixed(2)}mm ${tool.kind}, stepover ${fullStepoverMm.toFixed(2)}mm [${fullStepPct}%], ${rowsToEmit.length}/${hf.rows} lines)`
            );
          }
        }

        const roughPerimeterEnabled = carveMode === 'rough' && (layer.roughPerimeter ?? true);
        const finishPerimeterEnabled = carveMode === 'finish' && (layer.finishPerimeter ?? true);
        const fullPerimeterEnabled = carveMode === 'full' && (layer.fullPerimeter ?? true);
        const usePerimeterAndLink = roughPerimeterEnabled || finishPerimeterEnabled || fullPerimeterEnabled;
        let roughPerimeterLoops = 0;
        let finishPerimeterLoops = 0;
        let fullPerimeterLoops = 0;

        let loopDepthField = cutDepthField;
        if (carveMode === 'finish' && activeMask) {
          loopDepthField = new Float32Array(cutDepthField.length);
          for (let i = 0; i < cutDepthField.length; i++) {
            if (activeMask[i] === 1) loopDepthField[i] = cutDepthField[i];
          }
        }

        // Build contiguous serpentine spans from the gouge-protected heightfield
        interface ReliefSpan {
          row: number;
          startCol: number;
          endCol: number;
          y: number;
          points: { xStart: number; xEnd: number; depth: number }[];
          maxDepth: number;
        }
        const reliefSpans: ReliefSpan[] = [];
        for (let rIdx = 0; rIdx < rowsToEmit.length; rIdx++) {
          const row = rowsToEmit[rIdx];
          const yMm = (hf.rows - 1 - row + 0.5) * hf.cellH - hf.halfH + imgOffY;
          const leftToRight = rIdx % 2 === 0;
          const step = leftToRight ? 1 : -1;
          let c = leftToRight ? 0 : hf.cols - 1;
          const inBounds = (idx: number) => idx >= 0 && idx < hf.cols;
          const rowOff = row * hf.cols;

          while (inBounds(c)) {
            const cellIdx = rowOff + c;
            const dVal = cutDepthField[cellIdx];
            const isActive = dVal > 0.005 && (!activeMask || activeMask[cellIdx] === 1);
            if (!isActive) {
              c += step;
              continue;
            }
            const spanStartCol = c;
            let spanEndCol = c;
            const spanPoints: { xStart: number; xEnd: number; depth: number }[] = [];
            let spanMaxD = 0;
            while (inBounds(c)) {
              const curIdx = rowOff + c;
              const curD = cutDepthField[curIdx];
              const curActive = curD > 0.005 && (!activeMask || activeMask[curIdx] === 1);
              if (!curActive) break;
              const qDepth = Math.round(curD * 100) / 100;
              const runStart = c;
              while (inBounds(c)) {
                const nextIdx = rowOff + c;
                const nextD = cutDepthField[nextIdx];
                const nextActive = nextD > 0.005 && (!activeMask || activeMask[nextIdx] === 1);
                if (!nextActive || Math.round(nextD * 100) / 100 !== qDepth) break;
                c += step;
              }
              const runEnd = c - step;
              spanEndCol = runEnd;
              const x1 = Math.min(runStart, runEnd) * hf.cellW - hf.halfW + imgOffX;
              const x2 = (Math.max(runStart, runEnd) + 1) * hf.cellW - hf.halfW + imgOffX;
              spanPoints.push({
                xStart: leftToRight ? x1 : x2,
                xEnd: leftToRight ? x2 : x1,
                depth: qDepth,
              });
              if (qDepth > spanMaxD) spanMaxD = qDepth;
            }
            if (spanPoints.length > 0) {
              reliefSpans.push({
                row,
                startCol: spanStartCol,
                endCol: spanEndCol,
                y: yMm,
                points: spanPoints,
                maxDepth: spanMaxD,
              });
            }
          }
        }
        restSpanCount = reliefSpans.length;

        let effectiveMaxCut = reliefSpans.reduce((m, s) => Math.max(m, s.maxDepth), 0);
        if (finishPerimeterEnabled || fullPerimeterEnabled) {
          for (let i = 0; i < loopDepthField.length; i++) {
            if (loopDepthField[i] > effectiveMaxCut) effectiveMaxCut = loopDepthField[i];
          }
        }
        const effPasses = effectiveMaxCut > 0.005 ? Math.max(1, Math.ceil(effectiveMaxCut / stepdown)) : 0;
        if (effPasses > passCount) passCount = effPasses;

        if (carveMode === 'finish' && restSpanCount === 0 && effectiveMaxCut <= 0.005 && settings.includeHeaderComments) {
          emitLine(
            `(NOTE: Active ${tool.diameterMm.toFixed(2)}mm ${tool.kind} reaches no deeper detail than the ${(roughDiaUsed ?? 6).toFixed(2)}mm roughing bit)`
          );
        }

        const emitRampOrCut = (x: number, y: number, zTarget: number, pIdx: number) => {
          if (Math.abs(zTarget - curZ) > 0.001) {
            const dz = Math.abs(zTarget - curZ);
            const dxy = Math.hypot(x - curX, y - curY);
            const rampFeed =
              dz > 0.001 && dxy > 0.001
                ? Math.min(rasterFeed, pathPlungeFeed * (Math.hypot(dxy, dz) / dz))
                : rasterFeed;
            emitMove('cut', x, y, zTarget, rampFeed, settings.spindleRpm, pIdx);
          } else {
            emitMove('cut', x, y, zTarget, rasterFeed, settings.spindleRpm, pIdx);
          }
        };

        const activeStepoverMm =
          carveMode === 'rough'
            ? roughStepoverMm
            : carveMode === 'finish'
            ? finishStepoverMm
            : fullStepoverMm;

        for (let pIdx = 0; pIdx < effPasses; pIdx++) {
          const prevCeiling = pIdx * stepdown;
          const passCeiling = Math.min(maxD, (pIdx + 1) * stepdown);
          let lastCarvedCell: { col: number; row: number } | null = null;

          if (usePerimeterAndLink) {
            const loops = extractSafePerimeterLoops({
              cutDepthField: loopDepthField,
              cols: hf.cols,
              rows: hf.rows,
              cellW: hf.cellW,
              cellH: hf.cellH,
              halfW: hf.halfW,
              halfH: hf.halfH,
              imgOffX,
              imgOffY,
              minDepthThreshold: prevCeiling + 0.005,
            });
            if (roughPerimeterEnabled && loops.length > roughPerimeterLoops) {
              roughPerimeterLoops = loops.length;
            }
            if (finishPerimeterEnabled && loops.length > finishPerimeterLoops) {
              finishPerimeterLoops = loops.length;
            }
            if (fullPerimeterEnabled && loops.length > fullPerimeterLoops) {
              fullPerimeterLoops = loops.length;
            }
            if (loops.length > 0 && settings.includeHeaderComments && pIdx === 0) {
              const modeLabel =
                carveMode === 'finish' ? 'Finishing' : carveMode === 'rough' ? 'Roughing' : 'Full carve';
              emitLine(
                `(${modeLabel} perimeter: ${loops.length} closed gouge-safe loop${loops.length === 1 ? '' : 's'} before inner passes)`
              );
            }
            for (const loop of loops) {
              const first = loop[0];
              const startD = Math.min(passCeiling, first.depth);
              if (curZ < safeZ - 0.001) {
                emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx);
              }
              emitMove('rapid', first.x, first.y, safeZ, rapidXY, settings.spindleRpm, pIdx);
              emitMove('plunge', first.x, first.y, -startD, pathPlungeFeed, settings.spindleRpm, pIdx);
              for (let k = 1; k < loop.length; k++) {
                const pt = loop[k];
                emitRampOrCut(pt.x, pt.y, -Math.min(passCeiling, pt.depth), pIdx);
              }
              emitRampOrCut(first.x, first.y, -startD, pIdx);
              lastCarvedCell = { col: first.col, row: first.row };
            }
          }

          for (const span of reliefSpans) {
            if (span.maxDepth <= prevCeiling + 0.001) continue;
            const firstPt = span.points[0];
            const startDepth = Math.min(passCeiling, firstPt.depth);

            let linkedSmoothly = false;
            if (usePerimeterAndLink && lastCarvedCell && curZ < -0.001) {
              const linkDist = Math.hypot(firstPt.xStart - curX, span.y - curY);
              const maxLinkDist = Math.max((activeStepoverMm ?? tool.diameterMm) * 2.5, tool.diameterMm * 2.5);
              if (linkDist <= maxLinkDist) {
                const linkPts = traceSafeLinkCells({
                  fromCol: lastCarvedCell.col,
                  fromRow: lastCarvedCell.row,
                  toCol: span.startCol,
                  toRow: span.row,
                  cutDepthField: loopDepthField,
                  cols: hf.cols,
                  rows: hf.rows,
                  cellW: hf.cellW,
                  cellH: hf.cellH,
                  halfW: hf.halfW,
                  halfH: hf.halfH,
                  imgOffX,
                  imgOffY,
                  minDepthThreshold: prevCeiling + 0.005,
                });
                if (linkPts !== null) {
                  for (const lp of linkPts) {
                    emitRampOrCut(lp.x, lp.y, -Math.min(passCeiling, lp.depth), pIdx);
                  }
                  emitRampOrCut(firstPt.xStart, span.y, -startDepth, pIdx);
                  linkedSmoothly = true;
                }
              }
            }

            if (!linkedSmoothly) {
              if (curZ < safeZ - 0.001) {
                emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx);
              }
              emitMove('rapid', firstPt.xStart, span.y, safeZ, rapidXY, settings.spindleRpm, pIdx);
              emitMove('plunge', firstPt.xStart, span.y, -startDepth, pathPlungeFeed, settings.spindleRpm, pIdx);
            }

            for (const pt of span.points) {
              emitRampOrCut(pt.xEnd, span.y, -Math.min(passCeiling, pt.depth), pIdx);
            }
            lastCarvedCell = { col: span.endCol, row: span.row };
          }
        }
        if (curZ < safeZ - 0.001) {
          emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, Math.max(0, effPasses - 1));
        }

        reliefAnalysis = {
          ...analyzeReliefToolFit({
            heightField: hf,
            surfaceDepth,
            safeDepth,
            maxD,
            activeTool: tool,
            carveMode,
            roughedWithBitMm: roughDiaUsed,
            stockToLeaveMm: carveMode === 'rough' ? stockLeave : undefined,
          }),
          ...(carveMode === 'finish'
            ? {
                restSkippedPct,
                restSpanCount,
                finishStepoverMm,
                finishRowCount: rowsToEmit.length,
                totalRowCount: hf.rows,
                finishPerimeterLoops,
              }
            : {}),
          ...(carveMode === 'rough'
            ? {
                roughStepoverMm,
                roughRowCount: rowsToEmit.length,
                totalRowCount: hf.rows,
                roughPerimeterLoops,
              }
            : {}),
          ...(carveMode === 'full'
            ? {
                fullStepoverMm,
                fullRowCount: rowsToEmit.length,
                totalRowCount: hf.rows,
                fullPerimeterLoops,
              }
            : {}),
        };
      } else {
        for (let pIdx = 0; pIdx < rasterPasses; pIdx++) {
          const passCeiling = Math.min(maxD, (pIdx + 1) * stepdown);
          for (const span of groupedSpans) {
            const first = span[0];
            const y = first.yMm + imgOffY;
            const startX = first.x1Mm + imgOffX;
            const startDepth = Math.min(passCeiling, minD + first.intensity01 * (maxD - minD));

            if (curZ < safeZ - 0.001) {
              emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx);
            }
            emitMove('rapid', startX, y, safeZ, rapidXY, settings.spindleRpm, pIdx);
            emitMove('plunge', startX, y, -startDepth, pathPlungeFeed, settings.spindleRpm, pIdx);

            for (const run of span) {
              const targetDepth = Math.min(passCeiling, minD + run.intensity01 * (maxD - minD));
              const xEnd = run.x2Mm + imgOffX;
              const zTarget = -targetDepth;
              if (Math.abs(zTarget - curZ) > 0.001) {
                const dz = Math.abs(zTarget - curZ);
                const dx = Math.abs(xEnd - curX);
                const rampFeed =
                  dz > 0.001 && dx > 0.001
                    ? Math.min(rasterFeed, pathPlungeFeed * (Math.hypot(dx, dz) / dz))
                    : rasterFeed;
                emitMove('cut', xEnd, y, zTarget, rampFeed, settings.spindleRpm, pIdx);
              } else {
                emitMove('cut', xEnd, y, zTarget, rasterFeed, settings.spindleRpm, pIdx);
              }
            }
          }
        }
        if (curZ < safeZ - 0.001) {
          emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, Math.max(0, rasterPasses - 1));
        }
      }
    } else if (settings.operation === 'draw') {
      if (rasterFeed !== lastDrawFeed) {
        emitLine(`G1 F${rasterFeed}`);
        lastDrawFeed = rasterFeed;
      }
      const rawLo = layer.minPressureS ?? (settings.drawGrayscale ? settings.drawGrayscaleMinS : 0);
      const rawHi = layer.maxPressureS ?? (settings.drawGrayscale ? settings.drawGrayscaleMaxS : 255);
      const loS = Math.max(0, Math.min(255, Math.min(rawLo, rawHi)));
      const hiS = Math.max(0, Math.min(255, Math.max(rawLo, rawHi)));
      const calcS = (intensity01: number) =>
        Math.max(0, Math.min(255, Math.round(loS + intensity01 * (hiS - loS))));

      for (const span of groupedSpans) {
        const first = span[0];
        const y = first.yMm + imgOffY;
        const yGcode = y + penCarriageShiftY;
        const startX = first.x1Mm + imgOffX;
        const firstS = calcS(first.intensity01);
        curZ = 4;
        emitMove('rapid', startX, y, 4, rapidXY, 0, 0, undefined, `G0 X${fmtDraw(toGcodeX(startX))} Y${fmtDraw(toGcodeY(yGcode))}`);
        emitLine(`M03 S${firstS}`);
        curZ = 0;
        for (const run of span) {
          const x2 = run.x2Mm + imgOffX;
          const sVal = calcS(run.intensity01);
          emitMove('cut', x2, y, 0, rasterFeed, sVal, 0, undefined, `G1 X${fmtDraw(toGcodeX(x2))} Y${fmtDraw(toGcodeY(yGcode))} S${sVal}`);
        }
        emitLine('M05');
        curZ = 4;
      }
      if (drawGlobalFeed !== lastDrawFeed) {
        emitLine(`G1 F${drawGlobalFeed}`);
        lastDrawFeed = drawGlobalFeed;
      }
    } else {
      if (rasterFeed !== lastLaserFeed) {
        emitLine(`G1 F${rasterFeed}`);
        lastLaserFeed = rasterFeed;
      }
      const rawMinPct =
        fixedLaserPowerPct !== undefined
          ? fixedLaserPowerPct
          : Math.max(0, Math.min(100, layer.minPowerPct ?? 0));
      const rawMaxPct =
        fixedLaserPowerPct !== undefined
          ? fixedLaserPowerPct
          : Math.max(5, Math.min(100, layer.engravePowerPct));
      const minS = Math.round((Math.min(rawMinPct, rawMaxPct) / 100) * 255);
      const maxS = Math.round((Math.max(rawMinPct, rawMaxPct) / 100) * 255);
      const calcLaserS = (intensity01: number) =>
        Math.max(1, Math.min(255, Math.round(minS + intensity01 * (maxS - minS))));

      for (const span of groupedSpans) {
        const first = span[0];
        const y = first.yMm + imgOffY;
        const startX = first.x1Mm + imgOffX;
        const firstS = calcLaserS(first.intensity01);
        if (useDynamicLaser) {
          if (Math.hypot(startX - curX, y - curY) > 0.001) {
            emitMove('rapid', startX, y, 0, rapidXY, 0, 0, undefined, `G0 X${fmtDraw(toGcodeX(startX))} Y${fmtDraw(toGcodeY(y))} S0`);
          }
          for (const run of span) {
            const x2 = run.x2Mm + imgOffX;
            const sVal = calcLaserS(run.intensity01);
            emitMove('cut', x2, y, 0, rasterFeed, sVal, 0, undefined, `G1 X${fmtDraw(toGcodeX(x2))} Y${fmtDraw(toGcodeY(y))} S${sVal}`);
          }
        } else {
          emitMove('rapid', startX, y, 0, rapidXY, 0, 0, undefined, `G0 X${fmtDraw(toGcodeX(startX))} Y${fmtDraw(toGcodeY(y))}`);
          emitLine(`M03 S${firstS}`);
          for (const run of span) {
            const x2 = run.x2Mm + imgOffX;
            const sVal = calcLaserS(run.intensity01);
            emitMove('cut', x2, y, 0, rasterFeed, sVal, 0, undefined, `G1 X${fmtDraw(toGcodeX(x2))} Y${fmtDraw(toGcodeY(y))} S${sVal}`);
          }
          emitLine('M05');
        }
      }
      if (drawGlobalFeed !== lastLaserFeed) {
        emitLine(`G1 F${drawGlobalFeed}`);
        lastLaserFeed = drawGlobalFeed;
      }
    }
  }

  // Build clean, non-degenerate work items and compute nesting depth (inner-to-outer priority)
  interface PathWorkItem {
    path: ParsedSvgPath;
    worldPts: Point2D[];
    closedRing: Point2D[];
    bbox: PolyBounds;
    area: number;
    length: number;
    nestingDepth: number;
    opTier: number;
    pathFeedXY: number;
    pathDepth: number;
    pathMaxStepdown: number;
    pathStepdown: number;
    pathPassCount: number;
    pathLaserS: number;
    pathLaserPower: number;
    pathTabs: boolean;
    pathTabCount: number;
    pathTabWidth: number;
    pathTabHeight: number;
    pathTabOffset: number;
    pathRampEntry: boolean;
    pathHatch: boolean;
    pathOutline: boolean;
    pathHatchLaserS: number;
    side: CutSide;
    vCarveHoleRings: Point2D[][];
  }

  const workItems: PathWorkItem[] = [];

  for (const path of activePaths) {
    const rawWorld = path.points.map((pt) => ({
      x: pt.x + ox,
      y: pt.y + oy,
    }));
    const worldPts = dedupePolyline(rawWorld, path.isClosed);
    if (worldPts.length < 2) continue;
    const length = polylineLength(worldPts);
    if (length < 0.01) continue;

    const closedRing = path.isClosed ? ensureClosedUnique(worldPts) : [];
    const bbox = computePolyBounds(worldPts);
    const area = path.isClosed && closedRing.length >= 3 ? Math.abs(signedArea(closedRing)) : 0;

    const pathFeedReq = path.overrideFeedRateMmMin ?? feedRequested;
    const pathFeedXY = Math.min(Math.max(pathFeedReq, 30), machine.maxFeedXY);
    const pathDepth = Math.min(Math.max(path.overrideTotalDepthMm ?? maxAllowedDepth, 0.1), machine.maxZTravel);
    const pathMaxStepdown = Math.min(Math.max(path.overrideDepthPerPassMm ?? stepdown, 0.1), pathDepth);
    const pathPassCount =
      settings.operation === 'route'
        ? Math.max(1, Math.ceil(pathDepth / pathMaxStepdown - 1e-9))
        : settings.operation === 'laser'
        ? Math.max(1, Math.round(path.overrideLaserPasses ?? settings.laserPasses))
        : 1;
    // Distribute passes evenly so the final pass never leaves an awkward sliver cut
    const pathStepdown = settings.operation === 'route' ? pathDepth / pathPassCount : pathMaxStepdown;
    if (pathPassCount > passCount) passCount = pathPassCount;

    const useColorPowerMap =
      fixedLaserPowerPct === undefined &&
      (path.overrideLaserColorPowerMap ?? settings.laserColorPowerMap);
    const baseColorPower =
      settings.operation === 'laser' && useColorPowerMap
        ? getColorLaserPowerPct(settings.laserPowerPct, path.strokeColor)
        : settings.laserPowerPct;
    const pathLaserPower =
      fixedLaserPowerPct !== undefined
        ? fixedLaserPowerPct
        : Math.min(Math.max(path.overrideLaserPowerPct ?? baseColorPower, 0), 100);
    const pathLaserS = Math.max(0, Math.min(255, Math.round((pathLaserPower / 100) * 255)));
    const baseHatchPower = settings.hatchLaserPowerPct ?? pathLaserPower;
    const pathHatchLaserPower =
      fixedLaserPowerPct !== undefined
        ? fixedLaserPowerPct
        : Math.min(Math.max(path.overrideHatchLaserPowerPct ?? baseHatchPower, 0), 100);
    const pathHatchLaserS = Math.max(0, Math.min(255, Math.round((pathHatchLaserPower / 100) * 255)));
    const side: CutSide = path.overrideCutSide ?? settings.cutSide;
    const defaultTabsForSide = path.isClosed && side === 'outside' ? settings.enableTabs : false;

    workItems.push({
      path,
      worldPts,
      closedRing,
      bbox,
      area,
      length,
      nestingDepth: 0,
      opTier: 0,
      pathFeedXY,
      pathDepth,
      pathMaxStepdown,
      pathStepdown,
      pathPassCount,
      pathLaserS,
      pathLaserPower,
      pathTabs: path.overrideEnableTabs ?? defaultTabsForSide,
      pathTabCount: path.overrideTabCount ?? settings.tabCount,
      pathTabWidth: path.overrideTabWidthMm ?? settings.tabWidthMm,
      pathTabHeight: path.overrideTabHeightMm ?? settings.tabHeightMm,
      pathTabOffset: path.overrideTabOffsetMm ?? settings.tabOffsetMm ?? 0,
      pathRampEntry: path.overrideRampEntry ?? settings.rampEntry,
      pathHatch: path.overrideHatchFill ?? settings.hatchFill,
      pathOutline: path.overrideDrawOutline ?? settings.drawOutline ?? true,
      pathHatchLaserS,
      side,
      vCarveHoleRings: [],
    });
  }

  // Compute strict containment depth (how many closed contours enclose each item)
  // so inner paths cut before outer contours and the piece stays solid as long as possible.
  // Note:
  //  - 'route': inner-to-outer across all closed contours.
  //  - 'laser': all engraving finishes first (fully optimized, no inner-first rule),
  //             then cut lines run inner-to-outer (nesting computed against cut contours only).
  //  - 'draw':  no inner-first rule (fully optimized across all strokes).
  const closedContainers = workItems.filter((it) => it.path.isClosed && it.closedRing.length >= 3 && it.area > 0.01);
  if (settings.operation === 'laser') {
    for (const item of workItems) {
      const pathTask = item.path.overrideLaserTask ?? settings.laserTask;
      item.opTier = pathTask === 'engrave' ? 0 : 1;
    }
    const laserCutContainers = workItems.filter(
      (it) => it.opTier === 1 && it.path.isClosed && it.closedRing.length >= 3 && it.area > 0.01
    );
    for (const item of workItems) {
      if (item.opTier === 0) {
        item.nestingDepth = 0;
        continue;
      }
      let depth = 0;
      for (const outer of laserCutContainers) {
        if (outer.path.id === item.path.id) continue;
        if (isPolyContainedIn(item.worldPts, item.bbox, item.area, outer.closedRing, outer.bbox, outer.area)) {
          depth++;
        }
      }
      item.nestingDepth = depth;
    }
  } else {
    for (const item of workItems) {
      if (settings.operation === 'route') {
        let depth = 0;
        for (const outer of closedContainers) {
          if (outer.path.id === item.path.id) continue;
          if (isPolyContainedIn(item.worldPts, item.bbox, item.area, outer.closedRing, outer.bbox, outer.area)) {
            depth++;
          }
        }
        item.nestingDepth = depth;

        if (!item.path.isClosed) {
          item.opTier = 2;
        } else if (item.side === 'pocket' || item.side === 'center') {
          item.opTier = 0;
        } else if (item.side === 'inside') {
          item.opTier = 1;
        } else if (item.side === 'on') {
          item.opTier = 2;
        } else {
          item.opTier = 3; // outside perimeter cuts last within each nesting level
        }
      } else {
        item.nestingDepth = 0;
        item.opTier = 0;
      }
    }
  }

  // Pair directly nested V-carve 'center' holes (e.g., letter "O" or rings) with their enclosing contour
  const consumedVCarveHoleIds = new Set<string>();
  if (settings.operation === 'route' && tool.kind === 'vbit') {
    const centerClosed = workItems.filter(
      (it) => it.side === 'center' && it.path.isClosed && it.closedRing.length >= 3 && it.area > 0.01
    );
    for (const outer of centerClosed) {
      for (const inner of centerClosed) {
        if (inner.path.id === outer.path.id) continue;
        if (inner.nestingDepth !== outer.nestingDepth + 1) continue;
        if (
          isPolyContainedIn(
            inner.worldPts,
            inner.bbox,
            inner.area,
            outer.closedRing,
            outer.bbox,
            outer.area
          )
        ) {
          outer.vCarveHoleRings.push(inner.closedRing);
          consumedVCarveHoleIds.add(inner.path.id);
        }
      }
    }
  }

  // Compute overall artwork center to start working from the center outward
  let jobMinX = Infinity;
  let jobMinY = Infinity;
  let jobMaxX = -Infinity;
  let jobMaxY = -Infinity;
  for (const it of workItems) {
    if (consumedVCarveHoleIds.has(it.path.id)) continue;
    if (it.bbox.minX < jobMinX) jobMinX = it.bbox.minX;
    if (it.bbox.minY < jobMinY) jobMinY = it.bbox.minY;
    if (it.bbox.maxX > jobMaxX) jobMaxX = it.bbox.maxX;
    if (it.bbox.maxY > jobMaxY) jobMaxY = it.bbox.maxY;
  }
  const jobCenterX = jobMinX !== Infinity ? (jobMinX + jobMaxX) / 2 : 0;
  const jobCenterY = jobMinY !== Infinity ? (jobMinY + jobMaxY) / 2 : 0;

  // Helper to collect nested closed sibling polygons strictly inside a hatched contour as holes
  const getHatchHolePolys = (item: PathWorkItem): Point2D[][] => {
    const outerArea = item.area;
    const holePolys: Point2D[][] = [];
    for (const other of closedContainers) {
      if (other.path.id === item.path.id) continue;
      if (
        isPolyContainedIn(
          other.worldPts,
          other.bbox,
          other.area,
          item.closedRing,
          item.bbox,
          outerArea
        )
      ) {
        holePolys.push(other.worldPts);
      }
    }
    return holePolys;
  };

  const homePoint: Point2D | null = settings.returnHomeOnFinish
    ? { x: -gcodeShift.x, y: -gcodeShift.y }
    : null;

  const remainingItems = workItems.filter((it) => !consumedVCarveHoleIds.has(it.path.id));

  if (settings.operation === 'draw') {
    // Pen Plot / Draw mode — matches original Gordix Draw Converter format:
    // No inner-first constraint; optimize all hatch and outline strokes globally.
    const simZUp = 4;
    const simZDown = 0;

    interface DrawStrokeTask extends FlatOptimizableStroke {
      pathId: string;
      feedXY: number;
      roundedFeed: number;
      strokeS: number;
      includeSOnMove: boolean;
    }

    const drawTasks: DrawStrokeTask[] = [];
    for (const item of remainingItems) {
      const { path, worldPts, pathFeedXY, pathHatch, pathOutline } = item;
      const roundedFeed = Math.round(pathFeedXY);
      const pathGrayscale = path.overrideDrawGrayscale ?? settings.drawGrayscale;
      const pathMinS = path.overrideDrawGrayscaleMinS ?? settings.drawGrayscaleMinS;
      const pathMaxS = path.overrideDrawGrayscaleMaxS ?? settings.drawGrayscaleMaxS;
      const penS = pathGrayscale ? getColorPenS(pathMinS, pathMaxS, path.strokeColor) : 255;
      const pathHatchPenS = Math.max(
        0,
        Math.min(255, Math.round(path.overrideHatchPenS ?? settings.hatchPenS ?? penS))
      );

      if (pathHatch && path.isClosed) {
        const rawHatches = generateHatchLines(
          worldPts,
          path.overrideHatchSpacingMm ?? settings.hatchSpacingMm,
          path.overrideHatchAngleDeg ?? settings.hatchAngleDeg,
          getHatchHolePolys(item)
        );
        for (const seg of rawHatches) {
          if (seg.length < 2) continue;
          drawTasks.push({
            pts: seg,
            isClosed: false,
            isRoundTrip: false,
            bbox: computePolyBounds(seg),
            pathId: path.id,
            feedXY: pathFeedXY,
            roundedFeed,
            strokeS: pathHatchPenS,
            includeSOnMove: true,
          });
        }
      }

      if (pathOutline) {
        drawTasks.push({
          pts: worldPts,
          isClosed: path.isClosed,
          isRoundTrip: path.isClosed,
          bbox: item.bbox,
          pathId: path.id,
          feedXY: pathFeedXY,
          roundedFeed,
          strokeS: penS,
          includeSOnMove: false,
        });
      }
    }

    const optimizedDrawTasks = optimizeFlatStrokes(drawTasks, curX, curY, homePoint);
    for (const task of optimizedDrawTasks) {
      const { pts, pathId, feedXY: taskFeed, roundedFeed, strokeS, includeSOnMove } = task;
      if (pts.length < 2) continue;
      const start = pts[0];
      curZ = simZUp;
      emitMove(
        'rapid',
        start.x,
        start.y,
        simZUp,
        rapidXY,
        0,
        0,
        pathId,
        `G0 X${fmtDraw(toGcodeX(start.x))} Y${fmtDraw(toGcodeY(start.y + penCarriageShiftY))}`
      );
      if (roundedFeed !== lastDrawFeed) {
        emitLine(`G1 F${roundedFeed}`);
        lastDrawFeed = roundedFeed;
      }
      emitLine(`M03 S${strokeS}`);
      curZ = simZDown;
      const emitS = includeSOnMove || pts.length === 2;
      for (let i = 1; i < pts.length; i++) {
        const pt = pts[i];
        const yGcode = pt.y + penCarriageShiftY;
        emitMove(
          'cut',
          pt.x,
          pt.y,
          simZDown,
          taskFeed,
          strokeS,
          0,
          pathId,
          emitS
            ? `G1 X${fmtDraw(toGcodeX(pt.x))} Y${fmtDraw(toGcodeY(yGcode))} S${strokeS}`
            : `G1 X${fmtDraw(toGcodeX(pt.x))} Y${fmtDraw(toGcodeY(yGcode))}`
        );
      }
      emitLine('M05');
      curZ = simZUp;
    }
  } else if (settings.operation === 'laser') {
    // Laser mode:
    //  Stage 0: ALL engraving (engrave outlines + all hatch fills) fully optimized without inner-first order.
    //  Stage 1: ALL cut lines strictly AFTER engraving, ordered inner-to-outer (nestingDepth DESC).
    const emitLaserStrokeForItem = (
      pathId: string,
      pts: Point2D[],
      strokeLaserS: number,
      taskFeed: number,
      roundedFeed: number,
      pIdx: number,
      forceRapid = false,
      includeSOnTwoPoint = false
    ) => {
      if (pts.length < 2) return;
      const start = pts[0];
      const needsRapid = forceRapid || Math.hypot(start.x - curX, start.y - curY) > 0.01;
      if (needsRapid) {
        emitMove(
          'rapid',
          start.x,
          start.y,
          0,
          rapidXY,
          0,
          pIdx,
          pathId,
          useDynamicLaser
            ? `G0 X${fmtDraw(toGcodeX(start.x))} Y${fmtDraw(toGcodeY(start.y))} S0`
            : `G0 X${fmtDraw(toGcodeX(start.x))} Y${fmtDraw(toGcodeY(start.y))}`
        );
      }
      if (roundedFeed !== lastLaserFeed) {
        emitLine(`G1 F${roundedFeed}`);
        lastLaserFeed = roundedFeed;
      }
      if (useDynamicLaser) {
        for (let i = 1; i < pts.length; i++) {
          const pt = pts[i];
          emitMove(
            'cut',
            pt.x,
            pt.y,
            0,
            taskFeed,
            strokeLaserS,
            pIdx,
            pathId,
            `G1 X${fmtDraw(toGcodeX(pt.x))} Y${fmtDraw(toGcodeY(pt.y))} S${strokeLaserS}`
          );
        }
      } else {
        emitLine(`M03 S${strokeLaserS}`);
        const emitS = includeSOnTwoPoint || pts.length === 2;
        for (let i = 1; i < pts.length; i++) {
          const pt = pts[i];
          emitMove(
            'cut',
            pt.x,
            pt.y,
            0,
            taskFeed,
            strokeLaserS,
            pIdx,
            pathId,
            emitS
              ? `G1 X${fmtDraw(toGcodeX(pt.x))} Y${fmtDraw(toGcodeY(pt.y))} S${strokeLaserS}`
              : `G1 X${fmtDraw(toGcodeX(pt.x))} Y${fmtDraw(toGcodeY(pt.y))}`
          );
        }
        emitLine('M05');
      }
    };

    interface LaserEngraveTask extends FlatOptimizableStroke {
      pathId: string;
      feedXY: number;
      roundedFeed: number;
      laserS: number;
      passes: number;
      includeSOnTwoPoint: boolean;
    }

    const engraveTasks: LaserEngraveTask[] = [];
    const cutItems: PathWorkItem[] = [];

    for (const item of remainingItems) {
      const { path, worldPts, pathFeedXY, pathPassCount, pathLaserS, pathHatch, pathOutline, pathHatchLaserS } = item;
      const roundedFeed = Math.round(pathFeedXY);

      if (pathHatch && path.isClosed) {
        const rawHatches = generateHatchLines(
          worldPts,
          path.overrideHatchSpacingMm ?? settings.hatchSpacingMm,
          path.overrideHatchAngleDeg ?? settings.hatchAngleDeg,
          getHatchHolePolys(item)
        );
        for (const seg of rawHatches) {
          if (seg.length < 2) continue;
          engraveTasks.push({
            pts: seg,
            isClosed: false,
            isRoundTrip: false,
            bbox: computePolyBounds(seg),
            pathId: path.id,
            feedXY: pathFeedXY,
            roundedFeed,
            laserS: pathHatchLaserS,
            passes: 1,
            includeSOnTwoPoint: true,
          });
        }
      }

      if (item.opTier === 0) {
        if (pathOutline) {
          engraveTasks.push({
            pts: worldPts,
            isClosed: path.isClosed,
            isRoundTrip: path.isClosed || pathPassCount % 2 === 0,
            bbox: item.bbox,
            pathId: path.id,
            feedXY: pathFeedXY,
            roundedFeed,
            laserS: pathLaserS,
            passes: pathPassCount,
            includeSOnTwoPoint: false,
          });
        }
      } else if (pathOutline) {
        cutItems.push(item);
      }
    }

    // Stage 0: Optimize & emit all engraving strokes globally
    const optimizedEngraveTasks = optimizeFlatStrokes(
      engraveTasks,
      curX,
      curY,
      cutItems.length === 0 ? homePoint : null
    );
    for (const task of optimizedEngraveTasks) {
      for (let pIdx = 0; pIdx < task.passes; pIdx++) {
        const passPts = !task.isClosed && pIdx % 2 === 1 ? [...task.pts].reverse() : task.pts;
        emitLaserStrokeForItem(
          task.pathId,
          passPts,
          task.laserS,
          task.feedXY,
          task.roundedFeed,
          pIdx,
          pIdx === 0,
          task.includeSOnTwoPoint
        );
      }
    }

    // Stage 1: Emit all laser cut lines strictly inner-to-outer (nestingDepth DESC)
    if (cutItems.length > 0) {
      const cutDepths = Array.from(new Set(cutItems.map((it) => it.nestingDepth))).sort((a, b) => b - a);
      const cutPool = cutItems.slice();

      for (const depth of cutDepths) {
        while (true) {
          let bestIdx = -1;
          let bestDistSq = Infinity;
          let bestPts: Point2D[] = [];

          for (let i = 0; i < cutPool.length; i++) {
            const it = cutPool[i];
            if (it.nestingDepth !== depth) continue;
            if (bboxMinDistSq(it.bbox, curX, curY) >= bestDistSq) continue;
            const entry = it.path.isClosed
              ? optimizeClosedEntry(it.worldPts, curX, curY)
              : optimizeOpenEntry(it.worldPts, curX, curY);
            if (entry.distSq < bestDistSq) {
              bestDistSq = entry.distSq;
              bestIdx = i;
              bestPts = entry.poly;
            }
          }

          if (bestIdx === -1) break;
          const item = cutPool.splice(bestIdx, 1)[0];
          const roundedFeed = Math.round(item.pathFeedXY);
          for (let pIdx = 0; pIdx < item.pathPassCount; pIdx++) {
            const passPts = !item.path.isClosed && pIdx % 2 === 1 ? [...bestPts].reverse() : bestPts;
            emitLaserStrokeForItem(
              item.path.id,
              passPts,
              item.pathLaserS,
              item.pathFeedXY,
              roundedFeed,
              pIdx,
              pIdx === 0,
              false
            );
          }
        }
      }
    }
  } else {
  // Route mode: group items by (nestingDepth DESC, opTier ASC)
  const groupKeysMap = new Map<string, { nestingDepth: number; opTier: number }>();
  for (const it of remainingItems) {
    const key = `${it.nestingDepth}:${it.opTier}`;
    if (!groupKeysMap.has(key)) {
      groupKeysMap.set(key, { nestingDepth: it.nestingDepth, opTier: it.opTier });
    }
  }
  const sortedGroups = Array.from(groupKeysMap.values()).sort((a, b) =>
    a.nestingDepth !== b.nestingDepth ? b.nestingDepth - a.nestingDepth : a.opTier - b.opTier
  );

  let isFirstDispatched = true;

  for (const group of sortedGroups) {
    while (true) {
      let bestIdx = -1;
      let bestScore = Infinity;

      for (let i = 0; i < remainingItems.length; i++) {
        const it = remainingItems[i];
        if (it.nestingDepth !== group.nestingDepth || it.opTier !== group.opTier) continue;

        let score: number;
        if (isFirstDispatched) {
          // Prefer starting near the center of the artwork
          score = (it.bbox.cx - jobCenterX) ** 2 + (it.bbox.cy - jobCenterY) ** 2;
        } else {
          // Pick item with the shortest travel from the current actual tool position to its optimal entry point
          const entry = it.path.isClosed
            ? optimizeClosedEntry(it.worldPts, curX, curY)
            : optimizeOpenEntry(it.worldPts, curX, curY);
          score = entry.distSq;
        }

        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      if (bestIdx === -1) break;
      const item = remainingItems.splice(bestIdx, 1)[0];
      const { path, worldPts, pathFeedXY, pathDepth, pathMaxStepdown, pathStepdown, pathPassCount, pathTabs, pathTabCount, pathTabWidth, pathTabHeight, pathTabOffset, pathRampEntry, side, vCarveHoleRings } = item;
      const entryRefX = isFirstDispatched ? jobCenterX : curX;
      const entryRefY = isFirstDispatched ? jobCenterY : curY;
      isFirstDispatched = false;

      if (settings.includeHeaderComments) {
        const hasCustom =
          path.overrideCutSide !== undefined ||
          path.overrideTotalDepthMm !== undefined ||
          path.overrideDepthPerPassMm !== undefined ||
          path.overrideFeedRateMmMin !== undefined ||
          path.overrideEnableTabs !== undefined ||
          path.overrideTabCount !== undefined ||
          path.overrideTabWidthMm !== undefined ||
          path.overrideTabHeightMm !== undefined ||
          path.overrideTabOffsetMm !== undefined ||
          path.overrideRampEntry !== undefined ||
          path.overrideLaserPowerPct !== undefined ||
          path.overrideLaserPasses !== undefined ||
          path.overrideLaserColorPowerMap !== undefined ||
          path.overrideHatchFill !== undefined ||
          path.overrideHatchSpacingMm !== undefined ||
          path.overrideHatchAngleDeg !== undefined ||
          path.overrideHatchLaserPowerPct !== undefined ||
          path.overrideHatchPenS !== undefined ||
          path.overrideDrawOutline !== undefined ||
          path.overrideDrawGrayscale !== undefined ||
          path.overrideDrawGrayscaleMinS !== undefined ||
          path.overrideDrawGrayscaleMaxS !== undefined;
        emitLine(
          `; --- Path: ${path.label} (${path.isClosed ? 'closed' : 'open'}, depth ${item.nestingDepth}${hasCustom ? ', custom overrides' : ''}) ---`
        );
      }

      if (settings.operation === 'route') {
        // Cut speed is always the ceiling for both plunge and ramp moves across all milling modes
        const pathPlungeFeed = Math.min(plungeFeed, pathFeedXY);
        let clearingPolylines: Point2D[][] = [];
        let finishPolylines: Point2D[][] = [];

        if (path.isClosed && side === 'on') {
          finishPolylines = [ensureClosedWinding(worldPts, 'cw')];
        } else if (side === 'on' || !path.isClosed) {
          finishPolylines = [worldPts];
        } else if (side === 'outside') {
          finishPolylines = [ensureClosedWinding(offsetClosedPolygon(worldPts, toolRadius), 'cw')];
        } else if (side === 'inside') {
          finishPolylines = [ensureClosedWinding(offsetClosedPolygon(worldPts, -toolRadius), 'ccw')];
        } else if (side === 'center') {
          if (tool.kind !== 'vbit' || !path.isClosed) {
            finishPolylines = [
              path.isClosed ? ensureClosedWinding(worldPts, 'cw') : worldPts,
            ];
          }
        } else if (side === 'pocket') {
          const step = Math.max(0.5, tool.diameterMm * (settings.stepoverPct / 100));
          const pocketAll = generatePocketToolpaths(worldPts, toolRadius, step);
          const rawClearing: Point2D[][] = [];
          for (const pp of pocketAll) {
            const ppClosed =
              pp.length > 2 &&
              Math.hypot(pp[0].x - pp[pp.length - 1].x, pp[0].y - pp[pp.length - 1].y) < 0.05;
            if (ppClosed) {
              finishPolylines.push(ensureClosedWinding(pp, 'ccw'));
            } else {
              rawClearing.push(pp);
            }
          }
          clearingPolylines = rawClearing;
        }

        const runRoutePolyline = (rawPoly: Point2D[], isFinish: boolean) => {
          if (rawPoly.length < 2) return;
          const polyClosed =
            rawPoly.length > 2 &&
            Math.hypot(rawPoly[0].x - rawPoly[rawPoly.length - 1].x, rawPoly[0].y - rawPoly[rawPoly.length - 1].y) < 0.05;
          const cleanPoly = dedupePolyline(rawPoly, polyClosed);
          if (cleanPoly.length < 2) return;
          const totalLen = polylineLength(cleanPoly);
          if (totalLen < 0.01) return;

          // Pick optimal entry point closest to current tool position (or center for first cut)
          const poly = polyClosed
            ? optimizeClosedEntry(cleanPoly, isFinish ? curX : entryRefX, isFinish ? curY : entryRefY).poly
            : optimizeOpenEntry(cleanPoly, isFinish ? curX : entryRefX, isFinish ? curY : entryRefY).poly;

          const startPt = poly[0];
          const xyDistToStart = Math.hypot(startPt.x - curX, startPt.y - curY);
          // Retract and rapid only when moving to a different XY position (never between depth passes)
          if (xyDistToStart > 0.02) {
            emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, 0, path.id);
            emitMove('rapid', startPt.x, startPt.y, safeZ, rapidXY, settings.spindleRpm, 0, path.id);
          } else if (curZ < 0) {
            emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, 0, path.id);
          }

          let prevZ = 0;

          for (let pIdx = 0; pIdx < pathPassCount; pIdx++) {
            const isFinalPass = pIdx === pathPassCount - 1;
            const targetZ = isFinalPass ? -pathDepth : -((pIdx + 1) * pathStepdown);
            // For open polylines, alternate direction each pass so the bit stays at depth without retracting
            const passPoly = !polyClosed && pIdx % 2 === 1 ? [...poly].reverse() : poly;
            // Tabs apply to outside, inside, and on-the-line cuts (never inside pocket clearing/finish)
            const useTabs = pathTabs && isFinalPass && side !== 'pocket';
            // Compensate centerline tab span by the tool diameter so the remaining
            // physical tab matches pathTabWidth (each side loses tool.diameterMm / 2).
            const effectiveTabWidth = pathTabWidth + tool.diameterMm;
            const tabWindows = useTabs
              ? getTabWindows(passPoly, polyClosed, totalLen, pathTabCount, effectiveTabWidth, pathTabOffset)
              : [];
            const tabTopZ = Math.min(0, targetZ + pathTabHeight);

            const emitSegmentedCutWithTabs = (
              fromPt: Point2D,
              toPt: Point2D,
              d0: number,
              d1: number,
              baseZ: number
            ) => {
              const segLen = d1 - d0;
              if (!useTabs || tabWindows.length === 0 || segLen < 1e-5) {
                emitMove('cut', toPt.x, toPt.y, baseZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                return;
              }
              const splits: number[] = [d0];
              for (const [wStart, wEnd] of tabWindows) {
                if (wStart > d0 + 0.01 && wStart < d1 - 0.01) splits.push(wStart);
                if (wEnd > d0 + 0.01 && wEnd < d1 - 0.01) splits.push(wEnd);
              }
              splits.push(d1);
              splits.sort((a, b) => a - b);

              for (let s = 0; s < splits.length - 1; s++) {
                const sa = splits[s];
                const sb = splits[s + 1];
                if (sb - sa < 1e-5) continue;
                const mid = (sa + sb) / 2;
                const inTab = isInTabWindows(mid, tabWindows);
                const zLevel = inTab ? Math.max(baseZ, tabTopZ) : baseZ;
                const tA = (sa - d0) / segLen;
                const tB = (sb - d0) / segLen;
                const ax = fromPt.x + (toPt.x - fromPt.x) * tA;
                const ay = fromPt.y + (toPt.y - fromPt.y) * tA;
                const bx = fromPt.x + (toPt.x - fromPt.x) * tB;
                const by = fromPt.y + (toPt.y - fromPt.y) * tB;
                if (Math.abs(curZ - zLevel) > 0.01) {
                  emitMove(
                    inTab ? 'tab' : 'plunge',
                    ax,
                    ay,
                    zLevel,
                    inTab ? pathFeedXY : pathPlungeFeed,
                    settings.spindleRpm,
                    pIdx,
                    path.id
                  );
                }
                emitMove(
                  inTab ? 'tab' : 'cut',
                  bx,
                  by,
                  zLevel,
                  pathFeedXY,
                  settings.spindleRpm,
                  pIdx,
                  path.id
                );
              }
            };

            const entryZ = pIdx === 0 ? 0 : prevZ;
            const passDeltaZ = Math.abs(entryZ - targetZ);
            const desiredRampLen = Math.min(25, Math.max(3, passDeltaZ * 4));
            const rampLen = Math.min(totalLen * 0.4, desiredRampLen);
            const useRamp = pathRampEntry && rampLen > 0.25 && passDeltaZ > 0.01;

            if (useRamp) {
              if (pIdx === 0 && curZ > 0) {
                // Descend to material surface before ramping so the ramp engages stock instead of air
                emitMove('plunge', passPoly[0].x, passPoly[0].y, 0, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
              }

              const split = splitPolylineAtDistance(passPoly, rampLen);
              const effRampLen = Math.max(split.rampLen, 0.001);

              // Sloped ramp entry from entryZ down to targetZ over the short leading distance
              for (let i = 1; i < split.rampPts.length; i++) {
                const pt = split.rampPts[i];
                const d = split.rampDists[i];
                const frac = Math.min(1, d / effRampLen);
                const rampZ = entryZ + (targetZ - entryZ) * frac;
                const inTab = useTabs && isInTabWindows(d, tabWindows);
                const zLevel = inTab ? Math.max(rampZ, tabTopZ) : rampZ;
                emitMove('plunge', pt.x, pt.y, zLevel, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
              }

              if (polyClosed) {
                // Cut the remainder of the closed contour back to the start point at full pass depth
                for (let i = 1; i < split.restPts.length; i++) {
                  emitSegmentedCutWithTabs(
                    split.restPts[i - 1],
                    split.restPts[i],
                    split.restDists[i - 1],
                    split.restDists[i],
                    targetZ
                  );
                }

                // On the final pass, finish cutting across the initial ramp segment at full depth
                // so the entire contour is processed and the path ends where a full-depth cut was made
                if (isFinalPass) {
                  for (let i = 1; i < split.rampPts.length; i++) {
                    emitSegmentedCutWithTabs(
                      split.rampPts[i - 1],
                      split.rampPts[i],
                      split.rampDists[i - 1],
                      split.rampDists[i],
                      targetZ
                    );
                  }
                }
              } else {
                // Open path: clear the short wedge underneath the ramp back to the start at targetZ,
                // then cut the entire pass smoothly from start to end so it ends at full depth
                for (let i = split.rampPts.length - 2; i >= 0; i--) {
                  const pt = split.rampPts[i];
                  const dA = split.rampDists[i + 1];
                  const dB = split.rampDists[i];
                  const inTab = useTabs && isInTabWindows((dA + dB) / 2, tabWindows);
                  emitMove(
                    inTab ? 'tab' : 'cut',
                    pt.x,
                    pt.y,
                    inTab ? Math.max(targetZ, tabTopZ) : targetZ,
                    pathFeedXY,
                    settings.spindleRpm,
                    pIdx,
                    path.id
                  );
                }
                let distSoFar = 0;
                for (let i = 1; i < passPoly.length; i++) {
                  const prev = passPoly[i - 1];
                  const pt = passPoly[i];
                  const nextDist = distSoFar + Math.hypot(pt.x - prev.x, pt.y - prev.y);
                  emitSegmentedCutWithTabs(prev, pt, distSoFar, nextDist, targetZ);
                  distSoFar = nextDist;
                }
              }
            } else {
              // Direct plunge from current height to targetZ (no retract between passes)
              emitMove('plunge', passPoly[0].x, passPoly[0].y, targetZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);

              let distSoFar = 0;
              for (let i = 1; i < passPoly.length; i++) {
                const prev = passPoly[i - 1];
                const pt = passPoly[i];
                const nextDist = distSoFar + Math.hypot(pt.x - prev.x, pt.y - prev.y);
                emitSegmentedCutWithTabs(prev, pt, distSoFar, nextDist, targetZ);
                distSoFar = nextDist;
              }
            }

            prevZ = targetZ;
          }
          emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pathPassCount - 1, path.id);
        };

        if (side === 'pocket' && finishPolylines.length > 0) {
          // True outline-first pocket cutting:
          // One ramp/plunge along the pocket outline per depth pass, then clear the entire interior
          // directly at that pass depth without retracting or re-ramping.
          const pocketOutlineRaw = dedupePolyline(finishPolylines[0], true);
          const outlineLen = polylineLength(pocketOutlineRaw);
          const cleanClearing = clearingPolylines
            .map((cp) => dedupePolyline(cp, false))
            .filter((cp) => cp.length >= 2 && polylineLength(cp) >= 0.01);
          const pocketClosedRing = item.closedRing;

          if (pocketOutlineRaw.length >= 3 && outlineLen >= 0.01) {
            const outlineRing = ensureClosedUnique(pocketOutlineRaw);
            let prevZ = 0;

            for (let pIdx = 0; pIdx < pathPassCount; pIdx++) {
              const targetZ = pIdx === pathPassCount - 1 ? -pathDepth : -((pIdx + 1) * pathStepdown);
              const entryZ = pIdx === 0 ? 0 : prevZ;
              const passDeltaZ = Math.abs(entryZ - targetZ);
              const desiredRampLen = Math.min(25, Math.max(3, passDeltaZ * 4));
              const rampLen = Math.min(outlineLen * 0.4, desiredRampLen);
              const useRamp = pathRampEntry && rampLen > 0.25 && passDeltaZ > 0.01;

              const outlinePoly = optimizeClosedEntry(
                pocketOutlineRaw,
                pIdx === 0 ? entryRefX : curX,
                pIdx === 0 ? entryRefY : curY
              ).poly;
              const startPt = outlinePoly[0];

              if (pIdx === 0) {
                if (Math.hypot(startPt.x - curX, startPt.y - curY) > 0.02) {
                  emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                  emitMove('rapid', startPt.x, startPt.y, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                } else if (curZ < 0) {
                  emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                }
              } else if (Math.hypot(startPt.x - curX, startPt.y - curY) > 0.02) {
                // Stay inside the already-cleared pocket cavity at prevZ (following the moat if needed)
                const route = findPocketCavityRoute(
                  { x: curX, y: curY },
                  startPt,
                  outlineRing,
                  pocketClosedRing,
                  toolRadius
                );
                if (route) {
                  for (const wp of route) {
                    emitMove('cut', wp.x, wp.y, entryZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                  }
                } else {
                  emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                  emitMove('rapid', startPt.x, startPt.y, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                  emitMove('plunge', startPt.x, startPt.y, entryZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                }
              }

              // 1. Single ramp/plunge along the pocket outline to targetZ, then full outline cut (plus ramp cleanup)
              if (useRamp) {
                if (pIdx === 0 && curZ > 0) {
                  emitMove('plunge', startPt.x, startPt.y, 0, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                }
                const split = splitPolylineAtDistance(outlinePoly, rampLen);
                const effRampLen = Math.max(split.rampLen, 0.001);
                for (let i = 1; i < split.rampPts.length; i++) {
                  const pt = split.rampPts[i];
                  const frac = Math.min(1, split.rampDists[i] / effRampLen);
                  const rampZ = entryZ + (targetZ - entryZ) * frac;
                  emitMove('plunge', pt.x, pt.y, rampZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                }
                for (let i = 1; i < split.restPts.length; i++) {
                  const pt = split.restPts[i];
                  emitMove('cut', pt.x, pt.y, targetZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                }
                // Finish clearing across the ramp segment so the entire outline moat is flat at targetZ
                for (let i = 1; i < split.rampPts.length; i++) {
                  const pt = split.rampPts[i];
                  emitMove('cut', pt.x, pt.y, targetZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                }
              } else {
                emitMove('plunge', startPt.x, startPt.y, targetZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                for (let i = 1; i < outlinePoly.length; i++) {
                  const pt = outlinePoly[i];
                  emitMove('cut', pt.x, pt.y, targetZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                }
              }

              // 2. Clear the entire pocket interior at targetZ — sliding along the already-cut moat if concave
              if (cleanClearing.length > 0) {
                const orderedChains = orderOpenPolylinesNearest(cleanClearing, curX, curY);
                for (const chain of orderedChains) {
                  const chainStart = chain[0];
                  if (Math.hypot(chainStart.x - curX, chainStart.y - curY) > 0.02) {
                    const route = findPocketCavityRoute(
                      { x: curX, y: curY },
                      chainStart,
                      outlineRing,
                      pocketClosedRing,
                      toolRadius
                    );
                    if (route) {
                      for (const wp of route) {
                        emitMove('cut', wp.x, wp.y, targetZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                      }
                    } else {
                      emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                      emitMove('rapid', chainStart.x, chainStart.y, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                      emitMove('plunge', chainStart.x, chainStart.y, targetZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                    }
                  }
                  for (let i = 1; i < chain.length; i++) {
                    const pt = chain[i];
                    emitMove('cut', pt.x, pt.y, targetZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                  }
                }
              }

              prevZ = targetZ;
            }
            emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pathPassCount - 1, path.id);
          } else {
            for (const poly of cleanClearing) {
              runRoutePolyline(poly, false);
            }
          }
        } else if (side === 'center' && tool.kind === 'vbit' && path.isClosed) {
          // V-Bit Centerline (V-Carve): Z depth adapts to line spacing (r / tan(angle / 2)), capped by pathDepth & bit shoulder
          const angleDeg = Math.max(10, Math.min(150, tool.angleDeg ?? 60));
          const tanHalf = Math.tan(((angleDeg / 2) * Math.PI) / 180);
          const maxBitDepth = Math.max(0.1, tool.diameterMm / 2 / tanHalf);
          const rawChains = generateVCarveCenterlines(item.closedRing, vCarveHoleRings);
          const depthChains = rawChains.map((ch) =>
            ch.map((p) => ({
              x: p.x,
              y: p.y,
              depth: Math.min(p.r / tanHalf, pathDepth, maxBitDepth),
            }))
          );

          if (depthChains.length > 0) {
            let maxVDepth = 0;
            for (const ch of depthChains) {
              for (const p of ch) {
                if (p.depth > maxVDepth) maxVDepth = p.depth;
              }
            }
            const vPasses = Math.max(1, Math.ceil(maxVDepth / pathMaxStepdown - 1e-9));
            const evenVStep = maxVDepth / vPasses;
            if (vPasses > passCount) passCount = vPasses;

            const maxRampSlope = 0.35; // ~19° gentle entry ramp along the centerline
            const rampFeed = Math.min(
              pathFeedXY,
              Math.max(pathPlungeFeed, pathPlungeFeed / maxRampSlope)
            );
            type DepthPt = { x: number; y: number; depth: number };

            // Build a short prefix [0 .. rampDist] along `pts`, returning exact points ending at `rampDist`
            const buildPrefix = (pts: DepthPt[], maxDist: number): DepthPt[] => {
              if (pts.length < 2 || maxDist <= 0.02) return [pts[0]];
              const out: DepthPt[] = [pts[0]];
              let acc = 0;
              for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1];
                const b = pts[i];
                const seg = Math.hypot(b.x - a.x, b.y - a.y);
                if (seg < 1e-6) continue;
                if (acc + seg >= maxDist) {
                  const t = (maxDist - acc) / seg;
                  out.push({
                    x: a.x + (b.x - a.x) * t,
                    y: a.y + (b.y - a.y) * t,
                    depth: a.depth + (b.depth - a.depth) * t,
                  });
                  break;
                }
                out.push(b);
                acc += seg;
              }
              return out;
            };

            const chainLength = (pts: DepthPt[]): number => {
              let len = 0;
              for (let i = 1; i < pts.length; i++) {
                len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
              }
              return len;
            };

            // Chain ordering nearest-neighbor starting from current tool position / artwork center
            const remaining = depthChains.slice();
            let rx = entryRefX;
            let ry = entryRefY;
            let isEngaged = false;

            while (remaining.length > 0) {
              let bestIdx = 0;
              let bestDistSq = Infinity;
              let bestReverse = false;
              for (let i = 0; i < remaining.length; i++) {
                const ch = remaining[i];
                const s = ch[0];
                const e = ch[ch.length - 1];
                const ds = (s.x - rx) ** 2 + (s.y - ry) ** 2;
                const de = (e.x - rx) ** 2 + (e.y - ry) ** 2;
                if (ds < bestDistSq) {
                  bestDistSq = ds;
                  bestIdx = i;
                  bestReverse = false;
                }
                if (de < bestDistSq) {
                  bestDistSq = de;
                  bestIdx = i;
                  bestReverse = true;
                }
              }
              const baseChain = remaining.splice(bestIdx, 1)[0];
              const chain = bestReverse ? [...baseChain].reverse() : baseChain;
              const chainTotalLen = chainLength(chain);
              const startPt = chain[0];
              const connectedToCur =
                isEngaged && Math.hypot(startPt.x - curX, startPt.y - curY) <= 0.05 && curZ <= 0.001;

              const chainMaxDepth = chain.reduce((m, p) => (p.depth > m ? p.depth : m), 0);
              const chainPasses = Math.max(1, Math.ceil(chainMaxDepth / pathMaxStepdown - 1e-9));
              const chainStep = chainMaxDepth / chainPasses;
              const isClosedChain =
                chain.length > 3 &&
                Math.hypot(
                  chain[0].x - chain[chain.length - 1].x,
                  chain[0].y - chain[chain.length - 1].y
                ) < 0.05;
              const orientedChain = isClosedChain ? ensureClosedWinding(chain, 'cw') : chain;

              for (let pIdx = 0; pIdx < chainPasses; pIdx++) {
                const passCap = pIdx === chainPasses - 1 ? chainMaxDepth : (pIdx + 1) * chainStep;
                const passChain = !isClosedChain && pIdx % 2 === 1 ? [...orientedChain].reverse() : orientedChain;
                const entryPt = passChain[0];
                const entryTargetZ = -Math.min(entryPt.depth, passCap);
                const stayInLine = pIdx > 0 || connectedToCur;

                if (!stayInLine) {
                  // Fresh disconnected entry: rapid over stock to a ramp start point along the line,
                  // descend gently to Z=0, then ramp down along the centerline to reach full depth at entryPt.
                  const desiredRamp = Math.abs(entryTargetZ) / maxRampSlope;
                  const rampDist =
                    chainTotalLen > 0.2 ? Math.min(chainTotalLen * 0.45, desiredRamp) : 0;
                  const prefix = rampDist > 0.05 ? buildPrefix(passChain, rampDist) : [];
                  const useRamp = prefix.length >= 2 && Math.abs(entryTargetZ) > 0.05;
                  const rapidPt = useRamp ? prefix[prefix.length - 1] : entryPt;

                  if (curZ < safeZ - 0.001) {
                    emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                  }
                  if (Math.hypot(rapidPt.x - curX, rapidPt.y - curY) > 0.02) {
                    emitMove('rapid', rapidPt.x, rapidPt.y, safeZ, rapidXY, settings.spindleRpm, pIdx, path.id);
                  }
                  if (useRamp) {
                    emitMove('plunge', rapidPt.x, rapidPt.y, 0, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                    const back = [...prefix].reverse();
                    const backLen = chainLength(back);
                    let acc = 0;
                    for (let i = 1; i < back.length; i++) {
                      const prev = back[i - 1];
                      const pt = back[i];
                      acc += Math.hypot(pt.x - prev.x, pt.y - prev.y);
                      const frac = backLen > 1e-6 ? Math.min(1, acc / backLen) : 1;
                      const rampZ = entryTargetZ * frac;
                      const localCap = -Math.min(pt.depth, passCap);
                      const z = Math.max(rampZ, localCap);
                      emitMove('cut', pt.x, pt.y, z, rampFeed, settings.spindleRpm, pIdx, path.id);
                    }
                  } else {
                    emitMove('plunge', entryPt.x, entryPt.y, entryTargetZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                  }
                } else {
                  // Already engaged on the line (next pass or connected junction): no retract!
                  const depthDrop = curZ - entryTargetZ; // > 0 when target is deeper than curZ
                  if (depthDrop < -0.005) {
                    // Transitioning into a shallower section: lift in-place right at the junction
                    // so the V-bit never widens the narrower section.
                    emitMove('cut', entryPt.x, entryPt.y, entryTargetZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                  } else if (depthDrop > 0.005 && chainTotalLen > 0.2) {
                    // Transitioning deeper: ramp smoothly along the line without retracting or plunging vertically.
                    if (isClosedChain) {
                      let zNow = curZ;
                      const finishPrefix: DepthPt[] = [passChain[0]];
                      for (let i = 1; i < passChain.length; i++) {
                        const prev = passChain[i - 1];
                        const pt = passChain[i];
                        const segLen = Math.hypot(pt.x - prev.x, pt.y - prev.y);
                        const targetZ = -Math.min(pt.depth, passCap);
                        if (targetZ < zNow - 0.005) {
                          const need = (zNow - targetZ) / maxRampSlope;
                          if (segLen > need + 0.25 && need > 0.02) {
                            const t = need / segLen;
                            const midPt = {
                              x: prev.x + (pt.x - prev.x) * t,
                              y: prev.y + (pt.y - prev.y) * t,
                              depth: prev.depth + (pt.depth - prev.depth) * t,
                            };
                            emitMove('cut', midPt.x, midPt.y, targetZ, rampFeed, settings.spindleRpm, pIdx, path.id);
                            finishPrefix.push(midPt);
                            zNow = targetZ;
                            emitMove('cut', pt.x, pt.y, targetZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                          } else {
                            const nextZ = Math.max(targetZ, zNow - segLen * maxRampSlope);
                            emitMove('cut', pt.x, pt.y, nextZ, rampFeed, settings.spindleRpm, pIdx, path.id);
                            if (nextZ > targetZ + 0.005) finishPrefix.push(pt);
                            zNow = nextZ;
                          }
                        } else {
                          emitMove('cut', pt.x, pt.y, targetZ, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                          zNow = targetZ;
                        }
                      }
                      // Finish only the short ramped entry section cleanly at full target depth (no retract)
                      if (finishPrefix.length >= 2) {
                        for (let i = 1; i < finishPrefix.length; i++) {
                          const pt = finishPrefix[i];
                          const z = -Math.min(pt.depth, passCap);
                          emitMove('cut', pt.x, pt.y, z, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                        }
                        // Return smoothly to loop seam if loop finish extended past start
                        const lastFinish = finishPrefix[finishPrefix.length - 1];
                        if (Math.hypot(lastFinish.x - entryPt.x, lastFinish.y - entryPt.y) > 0.05) {
                          for (let i = finishPrefix.length - 2; i >= 0; i--) {
                            const pt = finishPrefix[i];
                            const z = -Math.min(pt.depth, passCap);
                            emitMove('cut', pt.x, pt.y, z, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                          }
                        }
                      }
                      continue;
                    } else {
                      // Open chain: ramp down along prefix [entry -> rampEnd], then reverse back to entry at full depth
                      // so the full pass from entry -> end cuts smoothly at exact target depth with zero vertical plunge.
                      const desiredRamp = depthDrop / maxRampSlope;
                      const rampDist = Math.min(chainTotalLen * 0.45, desiredRamp);
                      const prefix = buildPrefix(passChain, rampDist);
                      if (prefix.length >= 2) {
                        let zNow = curZ;
                        for (let i = 1; i < prefix.length; i++) {
                          const prev = prefix[i - 1];
                          const pt = prefix[i];
                          const segLen = Math.hypot(pt.x - prev.x, pt.y - prev.y);
                          const targetZ = -Math.min(pt.depth, passCap);
                          const nextZ = targetZ < zNow ? Math.max(targetZ, zNow - segLen * maxRampSlope) : targetZ;
                          emitMove('cut', pt.x, pt.y, nextZ, rampFeed, settings.spindleRpm, pIdx, path.id);
                          zNow = nextZ;
                        }
                        // Trace back to entryPt reaching full passCap depth gradually (never exceeding -pt.depth)
                        const back = [...prefix].reverse();
                        const backLen = chainLength(back);
                        let acc = 0;
                        for (let i = 1; i < back.length; i++) {
                          const prev = back[i - 1];
                          const pt = back[i];
                          acc += Math.hypot(pt.x - prev.x, pt.y - prev.y);
                          const frac = backLen > 1e-6 ? Math.min(1, acc / backLen) : 1;
                          const localCap = -Math.min(pt.depth, passCap);
                          const rampZ = zNow + (entryTargetZ - zNow) * frac;
                          const z = Math.max(rampZ, localCap);
                          emitMove('cut', pt.x, pt.y, z, rampFeed, settings.spindleRpm, pIdx, path.id);
                        }
                      } else {
                        emitMove('cut', entryPt.x, entryPt.y, entryTargetZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                      }
                    }
                  } else if (depthDrop > 0.005) {
                    emitMove('cut', entryPt.x, entryPt.y, entryTargetZ, pathPlungeFeed, settings.spindleRpm, pIdx, path.id);
                  }
                }

                for (let i = 1; i < passChain.length; i++) {
                  const pt = passChain[i];
                  const z = -Math.min(pt.depth, passCap);
                  emitMove('cut', pt.x, pt.y, z, pathFeedXY, settings.spindleRpm, pIdx, path.id);
                }
              }

              isEngaged = true;
              rx = curX;
              ry = curY;
              void evenVStep;
            }
            if (curZ < safeZ - 0.001) {
              emitMove('retract', curX, curY, safeZ, rapidXY, settings.spindleRpm, Math.min(vPasses - 1, passCount - 1), path.id);
            }
          }
        } else {
          for (const poly of clearingPolylines) {
            runRoutePolyline(poly, false);
          }
          for (const poly of finishPolylines) {
            runRoutePolyline(poly, true);
          }
        }
      }
    }
  }
  }

  const opEndLines = machine.gcode?.endGcode?.[settings.operation];
  const laserEndLines =
    settings.operation === 'laser' ? (opEndLines ?? ['M05']) : [];

  if (settings.operation === 'laser') {
    for (const rawLine of laserEndLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (trimmed === 'M05' && lines[lines.length - 1] === 'M05') continue;
      emitLine(trimmed);
    }
  }

  if (settings.operation === 'route') {
    if (curZ < safeZ - 0.0005) {
      emitMove('retract', curX, curY, safeZ, rapidXY, 0, passCount - 1);
    }
    if (settings.returnHomeOnFinish) {
      emitMove('rapid', -gcodeShift.x, -gcodeShift.y, safeZ, rapidXY, 0, passCount - 1, undefined, 'G0 X0 Y0');
    }
    for (const rawLine of opEndLines ?? []) {
      const trimmed = rawLine.trim();
      if (trimmed) emitLine(trimmed);
    }
  } else if (settings.operation === 'draw') {
    if (settings.returnHomeOnFinish) {
      curZ = 4;
      emitMove('rapid', -gcodeShift.x, -gcodeShift.y, 4, rapidXY, 0, passCount - 1, undefined, 'G0 X0 Y0');
    }
    for (const rawLine of opEndLines ?? []) {
      const trimmed = rawLine.trim();
      if (trimmed) emitLine(trimmed);
    }
  } else if (settings.operation === 'laser' && settings.returnHomeOnFinish) {
    emitMove('rapid', -gcodeShift.x, -gcodeShift.y, 0, rapidXY, 0, passCount - 1, undefined, 'G0 X0 Y0');
  }

  const bounds: BoundingBox | null =
    minX !== Infinity
      ? { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
      : null;

  return {
    gcode: lines.join('\n'),
    lines,
    segments,
    totalDurationSec: cumulativeTimeSec,
    totalCutDistanceMm: totalCutDist,
    totalRapidDistanceMm: totalRapidDist,
    maxFeedUsedMmMin: maxFeedUsed,
    maxDepthMm: maxDepth,
    passCount,
    clampedMoveCount,
    bounds,
    reliefAnalysis,
  };
}
