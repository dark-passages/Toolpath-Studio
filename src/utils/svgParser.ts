import type {
  BoundingBox,
  CutSide,
  DiagnosticFixType,
  DiagnosticIssue,
  MachineProfile,
  OperationMode,
  ParsedSvgDocument,
  ParsedSvgPath,
  Point2D,
} from '../types/cnc';
import { getBedBoundsInStockCoords, getMachineOrigin, isCornerOrigin } from './bedOrigin';

type Matrix2D = [number, number, number, number, number, number]; // [a, b, c, d, e, f]

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(pt: Point2D, m: Matrix2D): Point2D {
  return {
    x: m[0] * pt.x + m[2] * pt.y + m[4],
    y: m[1] * pt.x + m[3] * pt.y + m[5],
  };
}

function parseTransform(attr: string | null): Matrix2D {
  if (!attr) return IDENTITY;
  let result: Matrix2D = [...IDENTITY];
  const regex = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]+)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(attr)) !== null) {
    const fn = match[1].toLowerCase();
    const vals = match[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => Number.isFinite(n));
    let m: Matrix2D = IDENTITY;
    if (fn === 'matrix' && vals.length >= 6) {
      m = [vals[0], vals[1], vals[2], vals[3], vals[4], vals[5]];
    } else if (fn === 'translate') {
      m = [1, 0, 0, 1, vals[0] || 0, vals[1] || 0];
    } else if (fn === 'scale') {
      const sx = vals[0] ?? 1;
      const sy = vals[1] ?? sx;
      m = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate') {
      const ang = ((vals[0] || 0) * Math.PI) / 180;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      if (vals.length >= 3) {
        const cx = vals[1];
        const cy = vals[2];
        m = multiplyMatrix(
          multiplyMatrix([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]),
          [1, 0, 0, 1, -cx, -cy]
        );
      } else {
        m = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fn === 'skewx') {
      m = [1, 0, Math.tan(((vals[0] || 0) * Math.PI) / 180), 1, 0, 0];
    } else if (fn === 'skewy') {
      m = [1, Math.tan(((vals[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
    }
    result = multiplyMatrix(result, m);
  }
  return result;
}

function parseLengthToMm(value: string | null): { mm: number; unit: string } | null {
  if (!value) return null;
  const match = value.trim().match(/^([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\s*(mm|cm|in|pt|pc|px)?$/i);
  if (!match) return null;
  const num = parseFloat(match[1]);
  const unit = (match[2] || 'px').toLowerCase();
  const toMm: Record<string, number> = {
    mm: 1,
    cm: 10,
    in: 25.4,
    pt: 25.4 / 72,
    pc: 25.4 / 6,
    px: 25.4 / 96,
  };
  return { mm: num * (toMm[unit] ?? 25.4 / 96), unit };
}

function computePointsLength(points: Point2D[], isClosed: boolean): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  if (isClosed && points.length > 2) {
    const last = points[points.length - 1];
    const first = points[0];
    if (Math.hypot(last.x - first.x, last.y - first.y) > 0.01) {
      len += Math.hypot(last.x - first.x, last.y - first.y);
    }
  }
  return len;
}

export function computeBounds(points: Point2D[]): BoundingBox {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function mergeBounds(boxes: BoundingBox[]): BoundingBox | null {
  if (boxes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

// Convert SVG arc endpoint parameterization to center parameterization and flatten
function sampleSvgArc(
  x1: number,
  y1: number,
  rxInput: number,
  ryInput: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
  segments = 24
): Point2D[] {
  let rx = Math.abs(rxInput);
  let ry = Math.abs(ryInput);
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) {
    return [{ x: x2, y: y2 }];
  }

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(den === 0 ? 0 : num / den);

  const cxp = (coef * (rx * y1p)) / ry;
  const cyp = (coef * (-ry * x1p)) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const vectorAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
    const ang = Math.acos(Math.min(1, Math.max(-1, len === 0 ? 1 : dot / len)));
    return ux * vy - uy * vx < 0 ? -ang : ang;
  };

  const theta1 = vectorAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vectorAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (!sweepFlag && dTheta > 0) dTheta -= 2 * Math.PI;
  if (sweepFlag && dTheta < 0) dTheta += 2 * Math.PI;

  const steps = Math.max(8, Math.ceil((Math.abs(dTheta) / (Math.PI / 2)) * (segments / 2)));
  const out: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = theta1 + (dTheta * i) / steps;
    const px = rx * Math.cos(t);
    const py = ry * Math.sin(t);
    out.push({
      x: cosPhi * px - sinPhi * py + cx,
      y: sinPhi * px + cosPhi * py + cy,
    });
  }
  return out;
}

function sampleCubicBezier(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  steps = 16
): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    });
  }
  return out;
}

function sampleQuadBezier(p0: Point2D, p1: Point2D, p2: Point2D, steps = 12): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
  return out;
}

interface SubPath {
  points: Point2D[];
  isClosed: boolean;
}

function parsePathData(d: string): SubPath[] {
  const tokenRegex = /([a-df-zA-DF-Z])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  const tokens: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(d)) !== null) {
    tokens.push(m[0]);
  }

  const subpaths: SubPath[] = [];
  let current: Point2D[] = [];
  let isClosed = false;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCtrl: Point2D | null = null;
  let lastCmd = '';
  let idx = 0;

  const isCmd = (tok?: string) => !!tok && /^[a-df-zA-DF-Z]$/.test(tok);
  const nextNum = () => {
    const v = parseFloat(tokens[idx++]);
    return Number.isFinite(v) ? v : 0;
  };

  const commitSubpath = () => {
    if (current.length > 0) {
      subpaths.push({ points: current, isClosed });
    }
    current = [];
    isClosed = false;
  };

  let cmd = '';
  while (idx < tokens.length) {
    if (isCmd(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      idx++;
      continue;
    }

    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'M') {
      commitSubpath();
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      cx = x;
      cy = y;
      startX = x;
      startY = y;
      current.push({ x, y });
      lastCtrl = null;
      lastCmd = upper;
      cmd = isRel ? 'l' : 'L';
    } else if (upper === 'L') {
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      current.push({ x, y });
      cx = x;
      cy = y;
      lastCtrl = null;
      lastCmd = upper;
    } else if (upper === 'H') {
      const x = nextNum() + (isRel ? cx : 0);
      current.push({ x, y: cy });
      cx = x;
      lastCtrl = null;
      lastCmd = upper;
    } else if (upper === 'V') {
      const y = nextNum() + (isRel ? cy : 0);
      current.push({ x: cx, y });
      cy = y;
      lastCtrl = null;
      lastCmd = upper;
    } else if (upper === 'C') {
      const x1 = nextNum() + (isRel ? cx : 0);
      const y1 = nextNum() + (isRel ? cy : 0);
      const x2 = nextNum() + (isRel ? cx : 0);
      const y2 = nextNum() + (isRel ? cy : 0);
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      current.push(...sampleCubicBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }));
      lastCtrl = { x: x2, y: y2 };
      cx = x;
      cy = y;
      lastCmd = upper;
    } else if (upper === 'S') {
      const x1 = lastCmd === 'C' || lastCmd === 'S' ? 2 * cx - (lastCtrl?.x ?? cx) : cx;
      const y1 = lastCmd === 'C' || lastCmd === 'S' ? 2 * cy - (lastCtrl?.y ?? cy) : cy;
      const x2 = nextNum() + (isRel ? cx : 0);
      const y2 = nextNum() + (isRel ? cy : 0);
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      current.push(...sampleCubicBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }));
      lastCtrl = { x: x2, y: y2 };
      cx = x;
      cy = y;
      lastCmd = upper;
    } else if (upper === 'Q') {
      const x1 = nextNum() + (isRel ? cx : 0);
      const y1 = nextNum() + (isRel ? cy : 0);
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      current.push(...sampleQuadBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }));
      lastCtrl = { x: x1, y: y1 };
      cx = x;
      cy = y;
      lastCmd = upper;
    } else if (upper === 'T') {
      const x1: number = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cx - (lastCtrl?.x ?? cx) : cx;
      const y1: number = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cy - (lastCtrl?.y ?? cy) : cy;
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      current.push(...sampleQuadBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }));
      lastCtrl = { x: x1, y: y1 };
      cx = x;
      cy = y;
      lastCmd = upper;
    } else if (upper === 'A') {
      const rx = nextNum();
      const ry = nextNum();
      const rot = nextNum();
      const largeArc = nextNum();
      const sweep = nextNum();
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      current.push(...sampleSvgArc(cx, cy, rx, ry, rot, largeArc, sweep, x, y));
      cx = x;
      cy = y;
      lastCtrl = null;
      lastCmd = upper;
    } else if (upper === 'Z') {
      isClosed = true;
      if (current.length > 0) {
        const first = current[0];
        const last = current[current.length - 1];
        if (Math.hypot(first.x - last.x, first.y - last.y) > 0.01) {
          current.push({ x: first.x, y: first.y });
        }
      }
      cx = startX;
      cy = startY;
      commitSubpath();
      lastCtrl = null;
      lastCmd = upper;
    } else {
      idx++;
    }
  }
  commitSubpath();
  return subpaths;
}

function buildRoundedRectPoints(x: number, y: number, w: number, h: number, rxIn: number, ryIn: number): Point2D[] {
  const rx = Math.min(Math.max(0, rxIn), w / 2);
  const ry = Math.min(Math.max(0, ryIn), h / 2);
  if (rx <= 0.01 || ry <= 0.01) {
    return [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
      { x, y },
    ];
  }
  const pts: Point2D[] = [];
  const seg = 6;
  const corner = (cx: number, cy: number, a0: number, a1: number) => {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg;
      pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
    }
  };
  corner(x + w - rx, y + ry, -Math.PI / 2, 0);
  corner(x + w - rx, y + h - ry, 0, Math.PI / 2);
  corner(x + rx, y + h - ry, Math.PI / 2, Math.PI);
  corner(x + rx, y + ry, Math.PI, Math.PI * 1.5);
  pts.push({ ...pts[0] });
  return pts;
}

function buildEllipsePoints(cx: number, cy: number, rx: number, ry: number, steps = 48): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return pts;
}

function parsePointsAttr(attr: string | null): Point2D[] {
  if (!attr) return [];
  const nums = attr
    .trim()
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  const out: Point2D[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    out.push({ x: nums[i], y: nums[i + 1] });
  }
  return out;
}

export function parseSvgDocument(rawSvg: string, fileName: string): ParsedSvgDocument {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawSvg, 'image/svg+xml');
  const parseError = doc.querySelector('parsererror');
  const svgEl = doc.querySelector('svg');

  if (parseError || !svgEl) {
    return {
      fileName,
      rawSvg,
      widthMm: 100,
      heightMm: 100,
      hasViewBox: false,
      unitSource: 'invalid',
      paths: [],
      diagnostics: [
        {
          id: 'err-parse',
          severity: 'error',
          code: 'DEGENERATE_PATH',
          title: 'Invalid SVG markup',
          message: 'The file could not be parsed as valid XML/SVG.',
          suggestion: 'Re-export the design as a standard plain SVG from Inkscape, Illustrator, or Figma.',
        },
      ],
      bounds: null,
    };
  }

  const widthParsed = parseLengthToMm(svgEl.getAttribute('width'));
  const heightParsed = parseLengthToMm(svgEl.getAttribute('height'));
  const viewBoxAttr = svgEl.getAttribute('viewBox');
  let vb: [number, number, number, number] | null = null;
  if (viewBoxAttr) {
    const nums = viewBoxAttr
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) {
      vb = [nums[0], nums[1], nums[2], nums[3]];
    }
  }

  const widthMm = widthParsed ? widthParsed.mm : vb ? vb[2] * (25.4 / 96) : 300;
  const heightMm = heightParsed ? heightParsed.mm : vb ? vb[3] * (25.4 / 96) : 200;
  const unitSource = widthParsed ? widthParsed.unit : vb ? 'viewBox (assumed 96 DPI)' : 'assumed mm';

  // Scale user units to mm
  const scaleX = vb ? widthMm / vb[2] : widthParsed?.unit === 'mm' ? 1 : widthMm / (widthParsed?.mm || widthMm);
  const scaleY = vb ? heightMm / vb[3] : heightParsed?.unit === 'mm' ? 1 : heightMm / (heightParsed?.mm || heightMm);
  const rootTx = vb ? -vb[0] * scaleX : 0;
  const rootTy = vb ? -vb[1] * scaleY : 0;
  const rootMatrix: Matrix2D = [scaleX, 0, 0, scaleY, rootTx, rootTy];

  const paths: ParsedSvgPath[] = [];
  const rawDiagnostics: DiagnosticIssue[] = [];
  let idCounter = 1;

  const nextId = (prefix: string) => `${prefix}-${idCounter++}`;

  const walk = (el: Element, parentMatrix: Matrix2D) => {
    const tag = el.tagName.toLowerCase();
    const elemId = el.getAttribute('id') || undefined;
    const localMatrix = parseTransform(el.getAttribute('transform'));
    const combined = multiplyMatrix(parentMatrix, localMatrix);

    // Check unsupported / ignored elements explicitly!
    if (tag === 'text' || tag === 'tspan') {
      if (tag === 'text') {
        const previewText = (el.textContent || '').trim().slice(0, 28);
        rawDiagnostics.push({
          id: nextId('diag'),
          severity: 'error',
          code: 'UNSUPPORTED_TEXT',
          title: `Unconverted text element${elemId ? ` (#${elemId})` : ''}`,
          message: `Found live <text>${previewText ? ` "${previewText}"` : ''}. Standard CAM ignores font glyphs unless converted to outlines.`,
          suggestion: 'In Inkscape use Path → Object to Path (or Illustrator: Create Outlines), then re-import.',
          elementTag: 'text',
          fixType: 'REMOVE_ELEMENT',
          fixLabel: 'Ignore text element',
        });
      }
      return;
    }

    if (tag === 'image') {
      rawDiagnostics.push({
        id: nextId('diag'),
        severity: 'error',
        code: 'EMBEDDED_RASTER',
        title: `Embedded raster image${elemId ? ` (#${elemId})` : ''}`,
        message: 'Found an <image> bitmap inside the SVG. Vector routing and plotting require closed vector paths.',
        suggestion: 'Trace the bitmap into vector paths first (e.g. Trace Bitmap) or remove it before generating G-code.',
        elementTag: 'image',
        fixType: 'REMOVE_ELEMENT',
        fixLabel: 'Remove raster tag',
      });
      return;
    }

    if (tag === 'clippath' || tag === 'mask' || tag === 'filter' || tag === 'pattern') {
      rawDiagnostics.push({
        id: nextId('diag'),
        severity: 'warning',
        code: 'UNSUPPORTED_EFFECT',
        title: `Unsupported SVG <${tag}> definition`,
        message: `<${tag}> visual effects are skipped during G-code export and may cause unexpected full-shape cuts.`,
        suggestion: 'Flatten or expand appearances and boolean operations before exporting.',
        elementTag: tag,
      });
      return;
    }

    if (tag === 'use') {
      rawDiagnostics.push({
        id: nextId('diag'),
        severity: 'warning',
        code: 'UNSUPPORTED_EFFECT',
        title: `Cloned <use> symbol${elemId ? ` (#${elemId})` : ''}`,
        message: 'Referenced <use> clones are not expanded automatically.',
        suggestion: 'Unlink clones into real geometry paths in your vector editor.',
        elementTag: 'use',
      });
      return;
    }

    if (tag === 'defs' || tag === 'style' || tag === 'metadata' || tag === 'title' || tag === 'desc') {
      return;
    }

    const stroke = el.getAttribute('stroke') || undefined;
    const fill = el.getAttribute('fill') || undefined;
    const hasFill = !!fill && fill !== 'none' && fill !== 'transparent';

    const pushPath = (pts: Point2D[], isClosed: boolean, suffix = '') => {
      if (pts.length === 0) return;
      const worldPts = pts.map((p) => applyMatrix(p, combined));
      const bounds = computeBounds(worldPts);
      const lengthMm = computePointsLength(worldPts, isClosed);
      const pathId = elemId ? `${elemId}${suffix}` : nextId('path');
      const label = elemId
        ? `${elemId}${suffix}`
        : `${tag.charAt(0).toUpperCase() + tag.slice(1)} #${idCounter - 1}`;

      paths.push({
        id: pathId,
        sourceTag: tag,
        sourceId: elemId,
        label,
        points: worldPts,
        isClosed,
        lengthMm,
        bounds,
        included: true,
        strokeColor: stroke,
        fillColor: fill,
        hasFill,
      });
    };

    if (tag === 'path') {
      const d = el.getAttribute('d');
      if (d) {
        const subpaths = parsePathData(d);
        subpaths.forEach((sp, sIdx) => {
          const autoClosed =
            sp.isClosed ||
            (sp.points.length > 2 &&
              Math.hypot(
                sp.points[0].x - sp.points[sp.points.length - 1].x,
                sp.points[0].y - sp.points[sp.points.length - 1].y
              ) < 0.25);
          pushPath(sp.points, autoClosed, subpaths.length > 1 ? `-${sIdx + 1}` : '');
        });
      }
      return;
    }

    if (tag === 'rect') {
      const x = parseFloat(el.getAttribute('x') || '0');
      const y = parseFloat(el.getAttribute('y') || '0');
      const w = parseFloat(el.getAttribute('width') || '0');
      const h = parseFloat(el.getAttribute('height') || '0');
      const rx = parseFloat(el.getAttribute('rx') || el.getAttribute('ry') || '0');
      const ry = parseFloat(el.getAttribute('ry') || el.getAttribute('rx') || '0');
      if (w > 0 && h > 0) {
        pushPath(buildRoundedRectPoints(x, y, w, h, rx, ry), true);
      }
      return;
    }

    if (tag === 'circle') {
      const cx = parseFloat(el.getAttribute('cx') || '0');
      const cy = parseFloat(el.getAttribute('cy') || '0');
      const r = parseFloat(el.getAttribute('r') || '0');
      if (r > 0) pushPath(buildEllipsePoints(cx, cy, r, r), true);
      return;
    }

    if (tag === 'ellipse') {
      const cx = parseFloat(el.getAttribute('cx') || '0');
      const cy = parseFloat(el.getAttribute('cy') || '0');
      const rx = parseFloat(el.getAttribute('rx') || '0');
      const ry = parseFloat(el.getAttribute('ry') || '0');
      if (rx > 0 && ry > 0) pushPath(buildEllipsePoints(cx, cy, rx, ry), true);
      return;
    }

    if (tag === 'line') {
      const x1 = parseFloat(el.getAttribute('x1') || '0');
      const y1 = parseFloat(el.getAttribute('y1') || '0');
      const x2 = parseFloat(el.getAttribute('x2') || '0');
      const y2 = parseFloat(el.getAttribute('y2') || '0');
      pushPath(
        [
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ],
        false
      );
      return;
    }

    if (tag === 'polyline' || tag === 'polygon') {
      const pts = parsePointsAttr(el.getAttribute('points'));
      if (pts.length > 1) {
        const closed = tag === 'polygon';
        if (closed) pts.push({ ...pts[0] });
        pushPath(pts, closed);
      }
      return;
    }

    for (const child of Array.from(el.children)) {
      walk(child, combined);
    }
  };

  for (const child of Array.from(svgEl.children)) {
    walk(child, rootMatrix);
  }

  // Flip SVG Y-axis into Y-up CNC coordinates and center design at table origin (0, 0)
  const rawBounds = mergeBounds(paths.map((p) => p.bounds));
  if (rawBounds) {
    const flipY = rawBounds.maxY;
    const centerX = (rawBounds.minX + rawBounds.maxX) / 2;
    const centerY = (flipY - rawBounds.minY) / 2;
    for (const p of paths) {
      p.points = p.points.map((pt) => ({
        x: pt.x - centerX,
        y: flipY - pt.y - centerY,
      }));
      p.bounds = computeBounds(p.points);
    }
  }

  if (!vb) {
    rawDiagnostics.push({
      id: nextId('diag'),
      severity: 'info',
      code: 'MISSING_VIEWBOX',
      title: 'Missing SVG viewBox attribute',
      message: `No explicit viewBox found; interpreted units as ${unitSource}.`,
      suggestion: 'Verify part dimensions on the millimeter grid before cutting.',
    });
  }

  const finalBounds = mergeBounds(paths.map((p) => p.bounds));

  return {
    fileName,
    rawSvg,
    widthMm: Number(widthMm.toFixed(1)),
    heightMm: Number(heightMm.toFixed(1)),
    hasViewBox: !!vb,
    unitSource,
    paths,
    diagnostics: rawDiagnostics,
    bounds: finalBounds,
  };
}

export function runPathDiagnostics(params: {
  doc: ParsedSvgDocument;
  operation: OperationMode;
  cutSide: CutSide;
  stockWidthMm: number;
  stockHeightMm: number;
  originOffsetX: number;
  originOffsetY: number;
  totalDepthMm: number;
  machine: MachineProfile;
  dismissedIds: Set<string>;
}): DiagnosticIssue[] {
  const {
    doc,
    operation,
    cutSide,
    stockWidthMm,
    stockHeightMm,
    originOffsetX,
    originOffsetY,
    totalDepthMm,
    machine,
    dismissedIds,
  } = params;

  const issues: DiagnosticIssue[] = doc.diagnostics.filter((d) => !dismissedIds.has(d.id));
  let counter = 100;
  const makeId = (code: string, pathId?: string) => `dyn-${code}-${pathId || counter++}`;

  // Duplicate detection signature
  const seenSignatures = new Map<string, string>();

  for (const p of doc.paths) {
    if (!p.included) continue;

    // Degenerate zero-length check
    if (p.lengthMm < 0.05 || p.points.length < 2) {
      const id = makeId('DEGENERATE_PATH', p.id);
      if (!dismissedIds.has(id)) {
        issues.push({
          id,
          severity: 'error',
          code: 'DEGENERATE_PATH',
          title: `Zero-length geometry (${p.label})`,
          message: `Path measures only ${p.lengthMm.toFixed(2)} mm and produces no motion.`,
          suggestion: 'Exclude or remove this degenerate stray node.',
          pathId: p.id,
          fixType: 'REMOVE_DUPLICATE',
          fixLabel: 'Exclude path',
        });
      }
      continue;
    }

    // Duplicate contour detection
    const sig = `${p.bounds.minX.toFixed(1)}_${p.bounds.minY.toFixed(1)}_${p.bounds.maxX.toFixed(1)}_${p.bounds.maxY.toFixed(1)}_${p.lengthMm.toFixed(1)}`;
    const prevId = seenSignatures.get(sig);
    if (prevId) {
      const id = makeId('DUPLICATE_PATH', p.id);
      if (!dismissedIds.has(id)) {
        issues.push({
          id,
          severity: 'warning',
          code: 'DUPLICATE_PATH',
          title: `Duplicate overlapping path (${p.label})`,
          message: `Exact overlap with "${prevId}". The machine would cut or burn this contour twice.`,
          suggestion: 'Disable the duplicate path to halve runtime and prevent scorching.',
          pathId: p.id,
          fixType: 'REMOVE_DUPLICATE',
          fixLabel: 'Exclude duplicate',
        });
      }
    } else {
      seenSignatures.set(sig, p.label);
    }

    // Open path check on profile / pocket milling
    const effectiveSide = p.overrideCutSide ?? cutSide;
    if (operation === 'route' && !p.isClosed && effectiveSide !== 'on') {
      const gapMm = Math.hypot(
        p.points[0].x - p.points[p.points.length - 1].x,
        p.points[0].y - p.points[p.points.length - 1].y
      );
      const id = makeId('OPEN_PROFILE_PATH', p.id);
      if (!dismissedIds.has(id)) {
        issues.push({
          id,
          severity: 'warning',
          code: 'OPEN_PROFILE_PATH',
          title: `Open contour on ${effectiveSide} cut (${p.label})`,
          message: `Endpoints are ${gapMm.toFixed(1)} mm apart. Inside/outside cutter compensation requires a closed loop.`,
          suggestion:
            gapMm < 20
              ? 'Switch this path to On-Path or close the contour endpoints.'
              : 'Switch this path to On-Path to cut directly along the line.',
          pathId: p.id,
          fixType: gapMm < 5 ? 'CLOSE_CONTOUR' : 'SWITCH_TO_ON_PATH',
          fixLabel: gapMm < 5 ? 'Close contour' : 'Switch to On-Path',
        });
      }
    }

    // Tiny feature relative to Gordix ±0.5mm stated accuracy
    if (Math.max(p.bounds.width, p.bounds.height) < machine.statedAccuracyMm * 3) {
      const id = makeId('TINY_FEATURE', p.id);
      if (!dismissedIds.has(id)) {
        issues.push({
          id,
          severity: 'info',
          code: 'TINY_FEATURE',
          title: `Feature below accuracy threshold (${p.label})`,
          message: `Geometry spans ${p.bounds.width.toFixed(1)} × ${p.bounds.height.toFixed(1)} mm (${machine.name} stated accuracy ±${machine.statedAccuracyMm} mm).`,
          suggestion: 'Enlarge detail or expect softened corner fidelity.',
          pathId: p.id,
        });
      }
    }

    // Dense node count warning
    if (p.points.length > 450) {
      const id = makeId('DENSE_NODES', p.id);
      if (!dismissedIds.has(id)) {
        issues.push({
          id,
          severity: 'info',
          code: 'DENSE_NODES',
          title: `Dense curve segments (${p.label})`,
          message: `${p.points.length} nodes may cause micro-stuttering on SD-card G-code playback.`,
          suggestion: 'Simplify nodes within 0.15 mm tolerance for smoother motion.',
          pathId: p.id,
          fixType: 'SIMPLIFY_PATH',
          fixLabel: 'Simplify nodes',
        });
      }
    }

    // Stock / machine bed bounds check relative to active machine origin
    const machineOrigin = getMachineOrigin(machine);
    const cornerOrigin = isCornerOrigin(machineOrigin);
    const artShiftX = cornerOrigin ? 0 : originOffsetX;
    const artShiftY = cornerOrigin ? 0 : originOffsetY;
    const xMin = p.bounds.minX + artShiftX;
    const xMax = p.bounds.maxX + artShiftX;
    const yMin = p.bounds.minY + artShiftY;
    const yMax = p.bounds.maxY + artShiftY;
    const bed = getBedBoundsInStockCoords(
      machineOrigin,
      machine.workAreaX,
      machine.workAreaY,
      stockWidthMm,
      stockHeightMm,
      originOffsetX,
      originOffsetY
    );
    const halfStockX = stockWidthMm / 2;
    const halfStockY = stockHeightMm / 2;

    const EPS = 0.05;
    if (
      xMin < bed.minX - EPS ||
      yMin < bed.minY - EPS ||
      xMax > bed.maxX + EPS ||
      yMax > bed.maxY + EPS
    ) {
      const id = makeId('OUT_OF_BED', p.id);
      if (!dismissedIds.has(id)) {
        issues.push({
          id,
          severity: 'error',
          code: 'OUT_OF_BED',
          title: `Exceeds ${machine.name} bed (${p.label})`,
          message: cornerOrigin
            ? `Path falls outside ${machine.name}'s ${machine.workAreaX} × ${machine.workAreaY} mm bed.`
            : `Path spans X[${xMin.toFixed(0)}, ${xMax.toFixed(0)}] Y[${yMin.toFixed(0)}, ${yMax.toFixed(0)}] mm, outside ${machine.name}'s ±${machine.workAreaX / 2} × ±${machine.workAreaY / 2} mm workspace.`,
          suggestion: 'Scale artwork to fit inside stock or adjust job offset.',
          pathId: p.id,
          fixType: 'SCALE_TO_STOCK',
          fixLabel: 'Scale to fit stock',
        });
      }
    } else if (
      xMin < -halfStockX - EPS ||
      yMin < -halfStockY - EPS ||
      xMax > halfStockX + EPS ||
      yMax > halfStockY + EPS
    ) {
      const id = makeId('OUT_OF_STOCK', p.id);
      if (!dismissedIds.has(id)) {
        issues.push({
          id,
          severity: 'warning',
          code: 'OUT_OF_STOCK',
          title: `Extends past stock sheet (${p.label})`,
          message: `Path extends beyond the ${stockWidthMm} × ${stockHeightMm} mm workpiece.`,
          suggestion: 'Resize the stock sheet or scale the design down to fit with margin.',
          pathId: p.id,
          fixType: 'SCALE_TO_STOCK',
          fixLabel: 'Fit inside stock',
        });
      }
    }
  }

  // Z-axis travel limit check
  if (operation === 'route' && totalDepthMm > machine.maxZTravel) {
    const id = 'dyn-DEPTH_EXCEEDS_Z';
    if (!dismissedIds.has(id)) {
      issues.push({
        id,
        severity: 'error',
        code: 'DEPTH_EXCEEDS_Z',
        title: 'Cut depth exceeds Z-axis travel',
        message: `Target depth (${totalDepthMm.toFixed(1)} mm) exceeds ${machine.name}'s ${machine.maxZTravel} mm automatic Z-axis range.`,
        suggestion: `Clamp depth to ≤ ${machine.maxZTravel} mm or perform manual router collet repositioning.`,
        fixType: 'CLAMP_DEPTH',
        fixLabel: `Clamp to ${machine.maxZTravel} mm`,
      });
    }
  }

  // Sort: errors first, then warnings, then info
  const order = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}

// Perpendicular distance simplification (Ramer-Douglas-Peucker)
export function simplifyPoints(points: Point2D[], tolerance = 0.2): Point2D[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const first = points[0];
  const last = points[points.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const lineLenSq = dx * dx + dy * dy;

  for (let i = 1; i < points.length - 1; i++) {
    let dist = 0;
    if (lineLenSq === 0) {
      dist = Math.hypot(points[i].x - first.x, points[i].y - first.y);
    } else {
      const t = Math.max(
        0,
        Math.min(1, ((points[i].x - first.x) * dx + (points[i].y - first.y) * dy) / lineLenSq)
      );
      dist = Math.hypot(points[i].x - (first.x + t * dx), points[i].y - (first.y + t * dy));
    }
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }

  if (maxDist > tolerance) {
    const left = simplifyPoints(points.slice(0, index + 1), tolerance);
    const right = simplifyPoints(points.slice(index), tolerance);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

export function scaleDocumentToFitStock(
  doc: ParsedSvgDocument,
  stockWidthMm: number,
  stockHeightMm: number,
  originOffsetX: number,
  originOffsetY: number,
  marginMm = 15
): ParsedSvgDocument {
  const b = mergeBounds(doc.paths.map((p) => p.bounds));
  if (!b || b.width <= 0 || b.height <= 0) return doc;

  const availW = Math.max(20, stockWidthMm - Math.abs(originOffsetX) * 2 - marginMm * 2);
  const availH = Math.max(20, stockHeightMm - Math.abs(originOffsetY) * 2 - marginMm * 2);
  const scale = Math.min(availW / b.width, availH / b.height);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;

  const nextPaths = doc.paths.map((p) => {
    const pts = p.points.map((pt) => ({
      x: (pt.x - cx) * scale,
      y: (pt.y - cy) * scale,
    }));
    return {
      ...p,
      points: pts,
      bounds: computeBounds(pts),
      lengthMm: computePointsLength(pts, p.isClosed),
    };
  });

  return {
    ...doc,
    paths: nextPaths,
    bounds: mergeBounds(nextPaths.map((p) => p.bounds)),
  };
}

export function applyFixTypeToDocument(
  doc: ParsedSvgDocument,
  fixType: DiagnosticFixType,
  pathId: string | undefined,
  stockWidthMm: number,
  stockHeightMm: number,
  originOffsetX: number,
  originOffsetY: number
): ParsedSvgDocument {
  if (fixType === 'SCALE_TO_STOCK') {
    return scaleDocumentToFitStock(doc, stockWidthMm, stockHeightMm, originOffsetX, originOffsetY);
  }
  if (!pathId) return doc;

  const nextPaths = doc.paths.map((p) => {
    if (p.id !== pathId) return p;
    if (fixType === 'REMOVE_DUPLICATE') {
      return { ...p, included: false };
    }
    if (fixType === 'SWITCH_TO_ON_PATH') {
      return { ...p, overrideCutSide: 'on' as CutSide };
    }
    if (fixType === 'CLOSE_CONTOUR') {
      const closedPts = [...p.points, { ...p.points[0] }];
      return {
        ...p,
        points: closedPts,
        isClosed: true,
        lengthMm: computePointsLength(closedPts, true),
        bounds: computeBounds(closedPts),
      };
    }
    if (fixType === 'SIMPLIFY_PATH') {
      const simp = simplifyPoints(p.points, 0.25);
      return {
        ...p,
        points: simp,
        lengthMm: computePointsLength(simp, p.isClosed),
        bounds: computeBounds(simp),
      };
    }
    return p;
  });

  return {
    ...doc,
    paths: nextPaths,
    bounds: mergeBounds(nextPaths.map((p) => p.bounds)),
  };
}
