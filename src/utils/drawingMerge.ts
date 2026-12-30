import type {
  BoundingBox,
  DiagnosticIssue,
  ImportedDrawing,
  ParsedSvgDocument,
  ParsedSvgPath,
  Point2D,
} from '../types/cnc';

function computeBounds(points: Point2D[]): BoundingBox {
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
  if (minX === Infinity) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function polylineLength(points: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

export function makeMergedPathId(drawingId: string, localPathId: string): string {
  return `${drawingId}::${localPathId}`;
}

export function splitMergedPathId(mergedId: string): { drawingId: string; localPathId: string } | null {
  const sep = mergedId.indexOf('::');
  if (sep < 0) return null;
  return {
    drawingId: mergedId.slice(0, sep),
    localPathId: mergedId.slice(sep + 2),
  };
}

export function mergeImportedDrawings(drawings: ImportedDrawing[]): ParsedSvgDocument {
  if (drawings.length === 0) {
    return {
      fileName: 'Untitled',
      rawSvg: '',
      widthMm: 0,
      heightMm: 0,
      hasViewBox: true,
      unitSource: 'mm',
      paths: [],
      diagnostics: [],
      bounds: null,
    };
  }

  const showPrefix = drawings.length > 1;
  const mergedPaths: ParsedSvgPath[] = [];
  const mergedDiagnostics: DiagnosticIssue[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const d of drawings) {
    if (!d.visible) continue;
    const lockAspect = d.lockAspectRatio ?? true;
    const scaleX = Math.max(0.01, d.scalePct / 100);
    const scaleY = Math.max(0.01, (lockAspect ? d.scalePct : (d.scaleYPct ?? d.scalePct)) / 100);
    const shortName = d.doc.fileName.replace(/\.(svg|dxf)$/i, '');

    for (const p of d.doc.paths) {
      const pts = p.points.map((pt) => ({
        x: pt.x * scaleX + d.offsetXMm,
        y: pt.y * scaleY + d.offsetYMm,
      }));
      const bounds = computeBounds(pts);
      if (bounds.minX < minX) minX = bounds.minX;
      if (bounds.minY < minY) minY = bounds.minY;
      if (bounds.maxX > maxX) maxX = bounds.maxX;
      if (bounds.maxY > maxY) maxY = bounds.maxY;

      mergedPaths.push({
        ...p,
        id: makeMergedPathId(d.id, p.id),
        label: showPrefix ? `${shortName} · ${p.label}` : p.label,
        points: pts,
        bounds,
        lengthMm: polylineLength(pts),
      });
    }

    for (const diag of d.doc.diagnostics) {
      mergedDiagnostics.push({
        ...diag,
        id: `${d.id}::${diag.id}`,
        pathId: diag.pathId ? makeMergedPathId(d.id, diag.pathId) : undefined,
      });
    }
  }

  const combinedBounds: BoundingBox | null =
    minX !== Infinity
      ? { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
      : null;

  const first = drawings[0].doc;
  return {
    fileName:
      drawings.length === 1
        ? first.fileName
        : `${drawings.length} drawings (${first.fileName} + ${drawings.length - 1})`,
    rawSvg: first.rawSvg,
    widthMm: combinedBounds ? Number(combinedBounds.width.toFixed(1)) : 0,
    heightMm: combinedBounds ? Number(combinedBounds.height.toFixed(1)) : 0,
    hasViewBox: first.hasViewBox,
    unitSource: first.unitSource,
    paths: mergedPaths,
    diagnostics: mergedDiagnostics,
    bounds: combinedBounds,
  };
}
