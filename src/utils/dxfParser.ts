import type { BoundingBox, ParsedSvgDocument, ParsedSvgPath, Point2D } from '../types/cnc';

const ACI_COLORS: Record<number, string> = {
  1: '#dc2626', // red
  2: '#eab308', // yellow
  3: '#16a34a', // green
  4: '#06b6d4', // cyan
  5: '#2563eb', // blue
  6: '#d946ef', // magenta
  7: '#000000', // black/white
  8: '#6b7280', // dark gray
  9: '#9ca3af', // light gray
};

interface DxfPair {
  code: number;
  value: string;
}

function parsePairs(text: string): DxfPair[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: DxfPair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push({ code, value: lines[i + 1].trim() });
  }
  return pairs;
}

function getUnitScaleMm(pairs: DxfPair[]): { scale: number; label: string } {
  let inHeader = false;
  for (let i = 0; i < pairs.length; i++) {
    const { code, value } = pairs[i];
    if (code === 0 && value === 'SECTION') {
      if (pairs[i + 1]?.code === 2 && pairs[i + 1]?.value === 'HEADER') {
        inHeader = true;
      }
      continue;
    }
    if (inHeader && code === 0 && value === 'ENDSEC') break;
    if (inHeader && code === 9 && value === '$INSUNITS' && pairs[i + 1]) {
      const unitCode = parseInt(pairs[i + 1].value, 10);
      switch (unitCode) {
        case 1: return { scale: 25.4, label: 'DXF (inches → mm)' };
        case 2: return { scale: 304.8, label: 'DXF (feet → mm)' };
        case 4: return { scale: 1, label: 'DXF (mm)' };
        case 5: return { scale: 10, label: 'DXF (cm → mm)' };
        case 6: return { scale: 1000, label: 'DXF (m → mm)' };
        default: return { scale: 1, label: 'DXF (mm default)' };
      }
    }
  }
  return { scale: 1, label: 'DXF (mm default)' };
}

function sampleArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  segments?: number
): Point2D[] {
  let sweep = endDeg - startDeg;
  while (sweep <= 0) sweep += 360;
  const count = segments ?? Math.max(8, Math.ceil((sweep / 360) * 48));
  const pts: Point2D[] = [];
  for (let i = 0; i <= count; i++) {
    const rad = ((startDeg + (sweep * i) / count) * Math.PI) / 180;
    pts.push({ x: cx + Math.cos(rad) * r, y: cy + Math.sin(rad) * r });
  }
  return pts;
}

function sampleBulgeSegment(p1: Point2D, p2: Point2D, bulge: number): Point2D[] {
  if (Math.abs(bulge) < 1e-4) return [p2];
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6) return [];
  const theta = 4 * Math.atan(bulge);
  const sinHalf = Math.sin(theta / 2);
  if (Math.abs(sinHalf) < 1e-6) return [p2];
  const radius = chord / (2 * sinHalf);
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const distToCenter = Math.cos(theta / 2) * radius;
  const cx = midX + nx * distToCenter;
  const cy = midY + ny * distToCenter;
  const startAngle = Math.atan2(p1.y - cy, p1.x - cx);
  const steps = Math.max(4, Math.ceil(Math.abs(theta) / (Math.PI / 16)));
  const pts: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const a = startAngle + (theta * i) / steps;
    pts.push({ x: cx + Math.cos(a) * Math.abs(radius), y: cy + Math.sin(a) * Math.abs(radius) });
  }
  return pts;
}

function computeBounds(pts: Point2D[]): BoundingBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function polylineLength(pts: Point2D[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

export function parseDxfDocument(dxfText: string, fileName: string): ParsedSvgDocument {
  const pairs = parsePairs(dxfText);
  const { scale, label: unitSource } = getUnitScaleMm(pairs);

  const rawPaths: Array<{
    tag: string;
    points: Point2D[];
    isClosed: boolean;
    strokeColor: string;
  }> = [];

  let inEntities = false;
  let i = 0;
  while (i < pairs.length) {
    const { code, value } = pairs[i];
    if (code === 0 && value === 'SECTION') {
      if (pairs[i + 1]?.code === 2 && pairs[i + 1]?.value === 'ENTITIES') {
        inEntities = true;
        i += 2;
        continue;
      }
    }
    if (inEntities && code === 0 && value === 'ENDSEC') {
      break;
    }
    if (!inEntities || code !== 0) {
      i++;
      continue;
    }

    const entityType = value;
    const entityPairs: DxfPair[] = [];
    i++;
    while (i < pairs.length && pairs[i].code !== 0) {
      entityPairs.push(pairs[i]);
      i++;
    }

    const getNum = (c: number, fallback = 0): number => {
      const found = entityPairs.find((p) => p.code === c);
      return found ? Number(found.value) || fallback : fallback;
    };
    const aciColor = getNum(62, 7);
    const strokeColor = ACI_COLORS[Math.abs(aciColor)] || '#000000';

    if (entityType === 'LINE') {
      const x1 = getNum(10) * scale;
      const y1 = getNum(20) * scale;
      const x2 = getNum(11) * scale;
      const y2 = getNum(21) * scale;
      if (Math.hypot(x2 - x1, y2 - y1) > 0.01) {
        rawPaths.push({
          tag: 'LINE',
          points: [{ x: x1, y: y1 }, { x: x2, y: y2 }],
          isClosed: false,
          strokeColor,
        });
      }
    } else if (entityType === 'CIRCLE') {
      const cx = getNum(10) * scale;
      const cy = getNum(20) * scale;
      const r = Math.abs(getNum(40)) * scale;
      if (r > 0.05) {
        const pts = sampleArc(cx, cy, r, 0, 360, 64);
        rawPaths.push({ tag: 'CIRCLE', points: pts, isClosed: true, strokeColor });
      }
    } else if (entityType === 'ARC') {
      const cx = getNum(10) * scale;
      const cy = getNum(20) * scale;
      const r = Math.abs(getNum(40)) * scale;
      const a0 = getNum(50, 0);
      const a1 = getNum(51, 360);
      if (r > 0.05) {
        const pts = sampleArc(cx, cy, r, a0, a1);
        rawPaths.push({ tag: 'ARC', points: pts, isClosed: false, strokeColor });
      }
    } else if (entityType === 'ELLIPSE') {
      const cx = getNum(10) * scale;
      const cy = getNum(20) * scale;
      const mx = getNum(11) * scale;
      const my = getNum(21) * scale;
      const ratio = Math.max(0.01, getNum(40, 1));
      const majorLen = Math.hypot(mx, my);
      const rot = Math.atan2(my, mx);
      const t0 = getNum(41, 0);
      const t1 = getNum(42, Math.PI * 2);
      const steps = 64;
      const pts: Point2D[] = [];
      for (let s = 0; s <= steps; s++) {
        const t = t0 + ((t1 - t0) * s) / steps;
        const ex = Math.cos(t) * majorLen;
        const ey = Math.sin(t) * majorLen * ratio;
        pts.push({
          x: cx + ex * Math.cos(rot) - ey * Math.sin(rot),
          y: cy + ex * Math.sin(rot) + ey * Math.cos(rot),
        });
      }
      const isClosed = Math.abs(t1 - t0) >= Math.PI * 2 - 0.01;
      rawPaths.push({ tag: 'ELLIPSE', points: pts, isClosed, strokeColor });
    } else if (entityType === 'LWPOLYLINE') {
      const flags = getNum(70, 0);
      const isClosed = (flags & 1) === 1;
      const verts: Array<{ x: number; y: number; bulge: number }> = [];
      for (let k = 0; k < entityPairs.length; k++) {
        const p = entityPairs[k];
        if (p.code === 10) {
          const x = (Number(p.value) || 0) * scale;
          const yPair = entityPairs.slice(k + 1).find((q) => q.code === 20 || q.code === 10);
          const y = yPair?.code === 20 ? (Number(yPair.value) || 0) * scale : 0;
          verts.push({ x, y, bulge: 0 });
        } else if (p.code === 42 && verts.length > 0) {
          verts[verts.length - 1].bulge = Number(p.value) || 0;
        }
      }
      if (verts.length >= 2) {
        const pts: Point2D[] = [{ x: verts[0].x, y: verts[0].y }];
        const segCount = isClosed ? verts.length : verts.length - 1;
        for (let v = 0; v < segCount; v++) {
          const cur = verts[v];
          const nxt = verts[(v + 1) % verts.length];
          pts.push(...sampleBulgeSegment(cur, nxt, cur.bulge));
        }
        rawPaths.push({ tag: 'LWPOLYLINE', points: pts, isClosed, strokeColor });
      }
    } else if (entityType === 'POLYLINE') {
      const flags = getNum(70, 0);
      const isClosed = (flags & 1) === 1;
      const verts: Array<{ x: number; y: number; bulge: number }> = [];
      while (i < pairs.length) {
        if (pairs[i].code === 0 && pairs[i].value === 'SEQEND') {
          i++;
          break;
        }
        if (pairs[i].code === 0 && pairs[i].value === 'VERTEX') {
          i++;
          let vx = 0, vy = 0, vb = 0;
          while (i < pairs.length && pairs[i].code !== 0) {
            if (pairs[i].code === 10) vx = (Number(pairs[i].value) || 0) * scale;
            if (pairs[i].code === 20) vy = (Number(pairs[i].value) || 0) * scale;
            if (pairs[i].code === 42) vb = Number(pairs[i].value) || 0;
            i++;
          }
          verts.push({ x: vx, y: vy, bulge: vb });
          continue;
        }
        i++;
      }
      if (verts.length >= 2) {
        const pts: Point2D[] = [{ x: verts[0].x, y: verts[0].y }];
        const segCount = isClosed ? verts.length : verts.length - 1;
        for (let v = 0; v < segCount; v++) {
          const cur = verts[v];
          const nxt = verts[(v + 1) % verts.length];
          pts.push(...sampleBulgeSegment(cur, nxt, cur.bulge));
        }
        rawPaths.push({ tag: 'POLYLINE', points: pts, isClosed, strokeColor });
      }
    }
  }

  // Normalize so design center sits cleanly at table origin (0, 0)
  let globalMinX = Infinity, globalMinY = Infinity, globalMaxX = -Infinity, globalMaxY = -Infinity;
  for (const rp of rawPaths) {
    for (const p of rp.points) {
      if (p.x < globalMinX) globalMinX = p.x;
      if (p.y < globalMinY) globalMinY = p.y;
      if (p.x > globalMaxX) globalMaxX = p.x;
      if (p.y > globalMaxY) globalMaxY = p.y;
    }
  }
  const shiftX = globalMinX !== Infinity ? (globalMinX + globalMaxX) / 2 : 0;
  const shiftY = globalMinY !== Infinity ? (globalMinY + globalMaxY) / 2 : 0;

  const paths: ParsedSvgPath[] = rawPaths.map((rp, idx) => {
    const pts = rp.points.map((p) => ({
      x: Number((p.x - shiftX).toFixed(3)),
      y: Number((p.y - shiftY).toFixed(3)),
    }));
    const bounds = computeBounds(pts);
    return {
      id: `dxf-${idx + 1}`,
      sourceTag: rp.tag.toLowerCase(),
      label: `${rp.tag} ${idx + 1}`,
      points: pts,
      isClosed: rp.isClosed,
      lengthMm: Number(polylineLength(pts).toFixed(2)),
      bounds,
      included: true,
      strokeColor: rp.strokeColor,
      hasFill: false,
    };
  });

  const allPts = paths.flatMap((p) => p.points);
  const docBounds = allPts.length > 0 ? computeBounds(allPts) : null;

  return {
    fileName,
    rawSvg: '',
    widthMm: docBounds ? Math.max(1, Number(docBounds.width.toFixed(2))) : 100,
    heightMm: docBounds ? Math.max(1, Number(docBounds.height.toFixed(2))) : 100,
    hasViewBox: Boolean(docBounds),
    unitSource,
    paths,
    diagnostics: [],
    bounds: docBounds,
  };
}
