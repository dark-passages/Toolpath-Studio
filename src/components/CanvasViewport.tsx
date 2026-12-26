import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Move,
  Scan,
  Upload,
} from 'lucide-react';
import type {
  DiagnosticIssue,
  GeneratedGCodeResult,
  MachineProfile,
  OperationMode,
  ParsedSvgPath,
  ViewProjection,
} from '../types/cnc';
import {
  getBedBoundsInStockCoords,
  getGcodeOriginShift,
  getMachineOrigin,
  isCornerOrigin,
} from '../utils/bedOrigin';
import { ViewCube } from './ViewCube';
import { useI18n } from '../i18n/LanguageContext';

interface CanvasViewportProps {
  machine: MachineProfile;
  stockWidthMm: number;
  stockHeightMm: number;
  stockThicknessMm?: number;
  originOffsetX: number;
  originOffsetY: number;
  operation: OperationMode;
  paths: ParsedSvgPath[];
  diagnostics: DiagnosticIssue[];
  toolpath: GeneratedGCodeResult;
  selectedPathIds: Set<string>;
  highlightedPathId: string | null;
  onSelectPath: (id: string | null, additive?: boolean) => void;
  simulationTimeSec: number;
  isPlaying?: boolean;
  showRapids: boolean;
  onToggleRapids?: () => void;
  showToolpath: boolean;
  onToggleToolpath?: () => void;
  showOriginalSvg: boolean;
  onToggleOriginalSvg?: () => void;
  projection: ViewProjection;
  onProjectionChange: (proj: ViewProjection) => void;
  onDropSvgFile: (file: File) => void;
  fitTrigger: number;
  bedFitTrigger?: number;
  theme?: 'dark' | 'light';
  imagePreview?: {
    canvas: HTMLCanvasElement;
    xMm: number;
    yMm: number;
    widthMm: number;
    heightMm: number;
  } | null;
  hatchClickMode?: boolean;
  onToggleHatchClickMode?: () => void;
  onTogglePathHatch?: (id: string) => void;
  defaultHatchFill?: boolean;
  isLaserGrayscale?: boolean;
}

function pointInClosedPoly(pt: { x: number; y: number }, poly: { x: number; y: number }[], offX: number, offY: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x + offX;
    const yi = poly[i].y + offY;
    const xj = poly[j].x + offX;
    const yj = poly[j].y + offY;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closedPolyAbsArea(poly: { x: number; y: number }[]): number {
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  }
  return Math.abs(sum) / 2;
}

interface Camera {
  panX: number;
  panY: number;
  zoom: number; // px per mm
}

interface OrbitAngles {
  yaw: number;   // radians around Z
  pitch: number; // radians elevation from XY plane
}

const DEFAULT_ORBIT: OrbitAngles = { yaw: -0.48, pitch: 0.68 };

export function CanvasViewport({
  machine,
  stockWidthMm,
  stockHeightMm,
  stockThicknessMm = 12,
  originOffsetX,
  originOffsetY,
  operation,
  paths,
  diagnostics,
  toolpath,
  selectedPathIds,
  highlightedPathId,
  onSelectPath,
  simulationTimeSec,
  isPlaying = false,
  showRapids,
  onToggleRapids,
  showToolpath,
  onToggleToolpath,
  showOriginalSvg,
  onToggleOriginalSvg,
  projection,
  onProjectionChange,
  onDropSvgFile,
  fitTrigger,
  bedFitTrigger = 0,
  theme = 'dark',
  imagePreview = null,
  hatchClickMode = false,
  onToggleHatchClickMode,
  onTogglePathHatch,
  defaultHatchFill = false,
  isLaserGrayscale = false,
}: CanvasViewportProps) {
  const { t } = useI18n();
  const [hoveredHatchId, setHoveredHatchId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [camera, setCamera] = useState<Camera>({ panX: 0, panY: 0, zoom: 1.0 });
  const [orbit, setOrbit] = useState<OrbitAngles>(DEFAULT_ORBIT);
  const orbitRef = useRef<OrbitAngles>(DEFAULT_ORBIT);
  orbitRef.current = orbit;
  const orbitAnimRef = useRef<number | null>(null);
  const [cursorMm, setCursorMm] = useState<{ x: number; y: number } | null>(null);

  const cancelOrbitAnim = useCallback(() => {
    if (orbitAnimRef.current !== null) {
      cancelAnimationFrame(orbitAnimRef.current);
      orbitAnimRef.current = null;
    }
  }, []);

  useEffect(() => cancelOrbitAnim, [cancelOrbitAnim]);

  const animateOrbitTo = useCallback(
    (target: OrbitAngles) => {
      cancelOrbitAnim();
      const start = orbitRef.current;
      const dYaw = Math.atan2(Math.sin(target.yaw - start.yaw), Math.cos(target.yaw - start.yaw));
      const dPitch = target.pitch - start.pitch;
      if (Math.hypot(dYaw, dPitch) < 0.002) {
        setOrbit(target);
        return;
      }
      const durationMs = 240;
      const t0 = performance.now();
      const tick = (now: number) => {
        const rawT = Math.min(1, (now - t0) / durationMs);
        const eased = 1 - Math.pow(1 - rawT, 3);
        setOrbit({
          yaw: start.yaw + dYaw * eased,
          pitch: start.pitch + dPitch * eased,
        });
        if (rawT < 1) {
          orbitAnimRef.current = requestAnimationFrame(tick);
        } else {
          orbitAnimRef.current = null;
        }
      };
      orbitAnimRef.current = requestAnimationFrame(tick);
    },
    [cancelOrbitAnim]
  );

  const machineOrigin = getMachineOrigin(machine);
  const cornerMode = isCornerOrigin(machineOrigin);
  const artShiftX = cornerMode ? 0 : originOffsetX;
  const artShiftY = cornerMode ? 0 : originOffsetY;
  const bedBounds = useMemo(
    () =>
      getBedBoundsInStockCoords(
        machineOrigin,
        machine.workAreaX,
        machine.workAreaY,
        stockWidthMm,
        stockHeightMm,
        originOffsetX,
        originOffsetY
      ),
    [machineOrigin, machine.workAreaX, machine.workAreaY, stockWidthMm, stockHeightMm, originOffsetX, originOffsetY]
  );
  const gcodeShift = useMemo(
    () => getGcodeOriginShift(machineOrigin, stockWidthMm, stockHeightMm, originOffsetX, originOffsetY),
    [machineOrigin, stockWidthMm, stockHeightMm, originOffsetX, originOffsetY]
  );

  const laserPowerStats = useMemo(() => {
    if (operation !== 'laser' || toolpath.segments.length === 0) {
      return { usePowerColor: false, minPct: 0, maxPct: 100 };
    }
    let minS = Infinity;
    let maxS = -Infinity;
    for (let i = 0; i < toolpath.segments.length; i++) {
      const seg = toolpath.segments[i];
      if (seg.type !== 'cut') continue;
      const s = Math.max(0, Math.min(255, seg.spindleOrPower));
      if (s < minS) minS = s;
      if (s > maxS) maxS = s;
    }
    if (minS === Infinity) {
      return { usePowerColor: false, minPct: 0, maxPct: 100 };
    }
    const usePowerColor = isLaserGrayscale || maxS - minS > 1;
    return {
      usePowerColor,
      minPct: Math.round((minS / 255) * 100),
      maxPct: Math.round((maxS / 255) * 100),
    };
  }, [isLaserGrayscale, operation, toolpath.segments]);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [showOrigin, setShowOrigin] = useState(false);
  const dragStartRef = useRef<{
    mode: 'pan' | 'orbit';
    x: number;
    y: number;
    panX: number;
    panY: number;
    yaw: number;
    pitch: number;
    moved: boolean;
  } | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 900, height: 600 });

  // Measure container responsively across huge ultrawide / fullscreen monitors
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setCanvasSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Helper to project a world point through an arbitrary orbit (used for rendering & bounding-box fitting)
  const projectPoint3D = useCallback(
    (x: number, y: number, z: number, ang: OrbitAngles) => {
      const cosY = Math.cos(ang.yaw);
      const sinY = Math.sin(ang.yaw);
      const rx = x * cosY - y * sinY;
      const ry = x * sinY + y * cosY;
      const cosP = Math.cos(ang.pitch);
      const sinP = Math.sin(ang.pitch);
      return {
        screenX: rx,
        screenY: ry * sinP + z * cosP,
        depth: ry * cosP - z * sinP,
      };
    },
    []
  );

  // World (mm) -> screen (px) projection with Gordix table center at (0, 0)
  const project = useCallback(
    (x: number, y: number, z = 0, cam = camera, ang = orbit) => {
      if (projection === 'iso') {
        const p = projectPoint3D(x, y, z, ang);
        const camDist = 2800;
        const pScale = camDist / Math.max(400, camDist + p.depth);
        return {
          sx: canvasSize.width / 2 + cam.panX + p.screenX * cam.zoom * pScale,
          sy: canvasSize.height / 2 + cam.panY - p.screenY * cam.zoom * pScale,
          depth: p.depth,
        };
      }
      return {
        sx: canvasSize.width / 2 + cam.panX + x * cam.zoom,
        sy: canvasSize.height / 2 - cam.panY - y * cam.zoom,
        depth: 0,
      };
    },
    [camera, canvasSize.height, canvasSize.width, orbit, projectPoint3D, projection]
  );

  const screenToWorld2D = useCallback(
    (sx: number, sy: number) => {
      return {
        x: (sx - canvasSize.width / 2 - camera.panX) / camera.zoom,
        y: (canvasSize.height / 2 - camera.panY - sy) / camera.zoom,
      };
    },
    [camera.panX, camera.panY, camera.zoom, canvasSize.height, canvasSize.width]
  );

  const fitBox = useCallback(
    (
      minX: number,
      minY: number,
      minZ: number,
      maxX: number,
      maxY: number,
      maxZ: number,
      pad = 76,
      maxZoom = 5,
      ang = orbit
    ) => {
      const availW = Math.max(200, canvasSize.width - pad * 2);
      const availH = Math.max(200, canvasSize.height - pad * 2);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const cz = (minZ + maxZ) / 2;

      if (projection === 'iso') {
        const corners = [
          [minX, minY, minZ],
          [maxX, minY, minZ],
          [maxX, maxY, minZ],
          [minX, maxY, minZ],
          [minX, minY, maxZ],
          [maxX, minY, maxZ],
          [maxX, maxY, maxZ],
          [minX, maxY, maxZ],
        ];
        let sMinX = Infinity;
        let sMaxX = -Infinity;
        let sMinY = Infinity;
        let sMaxY = -Infinity;
        for (const [bx, by, bz] of corners) {
          const p = projectPoint3D(bx, by, bz, ang);
          sMinX = Math.min(sMinX, p.screenX);
          sMaxX = Math.max(sMaxX, p.screenX);
          sMinY = Math.min(sMinY, p.screenY);
          sMaxY = Math.max(sMaxY, p.screenY);
        }
        const spanW = Math.max(10, sMaxX - sMinX);
        const spanH = Math.max(10, sMaxY - sMinY);
        const zoom = Math.max(0.1, Math.min(maxZoom, Math.min(availW / spanW, availH / spanH)));
        const center = projectPoint3D(cx, cy, cz, ang);
        setCamera({
          panX: -center.screenX * zoom,
          panY: center.screenY * zoom,
          zoom,
        });
      } else {
        const spanW = Math.max(10, maxX - minX);
        const spanH = Math.max(10, maxY - minY);
        const zoom = Math.max(0.1, Math.min(maxZoom, Math.min(availW / spanW, availH / spanH)));
        setCamera({
          panX: -cx * zoom,
          panY: -cy * zoom,
          zoom,
        });
      }
    },
    [canvasSize.height, canvasSize.width, orbit, projectPoint3D, projection]
  );

  const fitToStock = useCallback(() => {
    const t = Math.max(1, stockThicknessMm);
    fitBox(-stockWidthMm / 2, -stockHeightMm / 2, -t, stockWidthMm / 2, stockHeightMm / 2, 10, 76, 5);
  }, [fitBox, stockHeightMm, stockThicknessMm, stockWidthMm]);

  const fitToBed = useCallback(() => {
    fitBox(bedBounds.minX, bedBounds.minY, -10, bedBounds.maxX, bedBounds.maxY, 10, 56, 2);
  }, [bedBounds.maxX, bedBounds.maxY, bedBounds.minX, bedBounds.minY, fitBox]);

  const fitToDrawing = useCallback(() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let minZ = -Math.max(1, stockThicknessMm);
    let maxZ = 8;

    for (const p of paths) {
      if (p.points.length === 0) continue;
      minX = Math.min(minX, p.bounds.minX + artShiftX);
      minY = Math.min(minY, p.bounds.minY + artShiftY);
      maxX = Math.max(maxX, p.bounds.maxX + artShiftX);
      maxY = Math.max(maxY, p.bounds.maxY + artShiftY);
    }

    // Include generated toolpath geometry (offsets, ramps, tabs, Z travel) without pulling out to origin (0,0)
    for (const seg of toolpath.segments) {
      if (!seg.pathId) continue;
      minZ = Math.min(minZ, seg.from.z, seg.to.z);
      maxZ = Math.max(maxZ, seg.from.z, seg.to.z);
      if (seg.type === 'retract') continue;
      if (seg.type !== 'rapid') {
        minX = Math.min(minX, seg.from.x);
        minY = Math.min(minY, seg.from.y);
        maxX = Math.max(maxX, seg.from.x);
        maxY = Math.max(maxY, seg.from.y);
      }
      minX = Math.min(minX, seg.to.x);
      minY = Math.min(minY, seg.to.y);
      maxX = Math.max(maxX, seg.to.x);
      maxY = Math.max(maxY, seg.to.y);
    }

    if (imagePreview) {
      minX = Math.min(minX, imagePreview.xMm);
      minY = Math.min(minY, imagePreview.yMm);
      maxX = Math.max(maxX, imagePreview.xMm + imagePreview.widthMm);
      maxY = Math.max(maxY, imagePreview.yMm + imagePreview.heightMm);
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      fitToStock();
      return;
    }

    fitBox(minX, minY, minZ, maxX, maxY, maxZ, 76, 12);
  }, [artShiftX, artShiftY, fitBox, fitToStock, imagePreview, paths, stockThicknessMm, toolpath.segments]);

  const hasDrawing = paths.length > 0 || imagePreview !== null;
  const fitToDrawingRef = useRef(fitToDrawing);
  fitToDrawingRef.current = fitToDrawing;
  const fitToStockRef = useRef(fitToStock);
  fitToStockRef.current = fitToStock;
  const fitToBedRef = useRef(fitToBed);
  fitToBedRef.current = fitToBed;

  const lastBedFitRef = useRef(0);
  const lastFitTriggerRef = useRef(fitTrigger);
  const fitModeRef = useRef<'drawing' | 'stock' | 'bed'>('stock');

  // Fit on initial load, stock change, table selection (Bed view), projection toggle, or keyboard F
  // Using refs prevents camera snap-back while orbiting in 3D mode.
  useEffect(() => {
    if (bedFitTrigger > 0 && bedFitTrigger !== lastBedFitRef.current) {
      lastBedFitRef.current = bedFitTrigger;
      fitModeRef.current = 'bed';
      fitToBedRef.current();
    } else if (fitTrigger !== lastFitTriggerRef.current) {
      lastFitTriggerRef.current = fitTrigger;
      fitModeRef.current = 'stock';
      fitToStockRef.current();
    } else if (fitModeRef.current === 'bed') {
      fitToBedRef.current();
    } else if (fitModeRef.current === 'drawing') {
      fitToDrawingRef.current();
    } else {
      fitToStockRef.current();
    }
  }, [bedFitTrigger, fitTrigger, projection, stockWidthMm, stockHeightMm]);

  // Compute simulated toolhead position at simulationTimeSec
  const getToolheadPos = useCallback(() => {
    const segs = toolpath.segments;
    if (segs.length === 0) return { x: bedBounds.originX, y: bedBounds.originY, z: 6, type: 'rapid' as const, activeSegIdx: -1 };
    if (simulationTimeSec <= 0) {
      return { ...segs[0].from, type: segs[0].type, activeSegIdx: 0 };
    }
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (simulationTimeSec <= seg.cumulativeTimeSec) {
        const startT = seg.cumulativeTimeSec - seg.durationSec;
        const frac = seg.durationSec > 0 ? Math.min(1, Math.max(0, (simulationTimeSec - startT) / seg.durationSec)) : 1;
        return {
          x: seg.from.x + (seg.to.x - seg.from.x) * frac,
          y: seg.from.y + (seg.to.y - seg.from.y) * frac,
          z: seg.from.z + (seg.to.z - seg.from.z) * frac,
          type: seg.type,
          activeSegIdx: i,
        };
      }
    }
    const last = segs[segs.length - 1];
    return { ...last.to, type: last.type, activeSegIdx: segs.length - 1 };
  }, [bedBounds.originX, bedBounds.originY, simulationTimeSec, toolpath.segments]);

  // Main High-DPI Canvas render
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(canvasSize.width * dpr);
    canvas.height = Math.round(canvasSize.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isLight = theme === 'light';

    // Background field
    ctx.fillStyle = isLight ? '#eef2f6' : '#0d0f13';
    ctx.fillRect(0, 0, canvasSize.width, canvasSize.height);

    // Diagnostic severity map by pathId
    const pathSeverity = new Map<string, 'error' | 'warning' | 'info'>();
    for (const d of diagnostics) {
      if (!d.pathId) continue;
      const existing = pathSeverity.get(d.pathId);
      if (d.severity === 'error' || (d.severity === 'warning' && existing !== 'error')) {
        pathSeverity.set(d.pathId, d.severity);
      } else if (!existing) {
        pathSeverity.set(d.pathId, d.severity);
      }
    }

    const halfStockX = stockWidthMm / 2;
    const halfStockY = stockHeightMm / 2;

    // 1. Machine bed grid, boundary, and label (2D mode only)
    if (projection === '2d') {
      const gridStep = camera.zoom < 0.35 ? 200 : camera.zoom < 0.7 ? 100 : camera.zoom < 1.5 ? 50 : 25;
      ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const startGx = Math.ceil((bedBounds.minX - bedBounds.originX) / gridStep) * gridStep + bedBounds.originX;
      const startGy = Math.ceil((bedBounds.minY - bedBounds.originY) / gridStep) * gridStep + bedBounds.originY;
      for (let gx = startGx; gx <= bedBounds.maxX; gx += gridStep) {
        const a = project(gx, bedBounds.minY, 0);
        const b = project(gx, bedBounds.maxY, 0);
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
      }
      for (let gy = startGy; gy <= bedBounds.maxY; gy += gridStep) {
        const a = project(bedBounds.minX, gy, 0);
        const b = project(bedBounds.maxX, gy, 0);
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
      }
      ctx.stroke();

      // 2. Full machine bed boundary
      const bedCorners = [
        project(bedBounds.minX, bedBounds.minY, 0),
        project(bedBounds.maxX, bedBounds.minY, 0),
        project(bedBounds.maxX, bedBounds.maxY, 0),
        project(bedBounds.minX, bedBounds.maxY, 0),
      ];
      ctx.save();
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = isLight ? '#475569' : '#94a3b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bedCorners[0].sx, bedCorners[0].sy);
      bedCorners.slice(1).forEach((c) => ctx.lineTo(c.sx, c.sy));
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      // Bed label
      const bedLabelPos = project(bedBounds.minX + 14, bedBounds.maxY - 26, 0);
      ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.fillText(`${machine.name} Bed ${machine.workAreaX} × ${machine.workAreaY} mm`, bedLabelPos.sx, bedLabelPos.sy);
    }

    // 3. Stock workpiece plate (with real Z thickness slab in 3D mode)
    const stockCorners = [
      project(-halfStockX, -halfStockY, 0),
      project(halfStockX, -halfStockY, 0),
      project(halfStockX, halfStockY, 0),
      project(-halfStockX, halfStockY, 0),
    ];
    if (projection === 'iso') {
      const zBot = -Math.max(1, stockThicknessMm);
      const botCorners = [
        project(-halfStockX, -halfStockY, zBot),
        project(halfStockX, -halfStockY, zBot),
        project(halfStockX, halfStockY, zBot),
        project(-halfStockX, halfStockY, zBot),
      ];
      const sideFaces = [
        { pts: [stockCorners[0], stockCorners[1], botCorners[1], botCorners[0]], shade: isLight ? '#d6dde6' : '#12161e' },
        { pts: [stockCorners[1], stockCorners[2], botCorners[2], botCorners[1]], shade: isLight ? '#cbd5e1' : '#10141b' },
        { pts: [stockCorners[2], stockCorners[3], botCorners[3], botCorners[2]], shade: isLight ? '#d6dde6' : '#12161e' },
        { pts: [stockCorners[3], stockCorners[0], botCorners[0], botCorners[3]], shade: isLight ? '#e2e8f0' : '#141821' },
      ];
      const allFaces = [
        {
          pts: botCorners,
          shade: isLight ? '#c2ccd9' : '#0f1218',
          avgDepth: botCorners.reduce((s, c) => s + c.depth, 0) / 4,
        },
        ...sideFaces.map((f) => ({
          ...f,
          avgDepth: f.pts.reduce((s, c) => s + c.depth, 0) / 4,
        })),
        {
          pts: stockCorners,
          shade: isLight ? '#ffffff' : '#181c24',
          avgDepth: stockCorners.reduce((s, c) => s + c.depth, 0) / 4,
        },
      ].sort((a, b) => b.avgDepth - a.avgDepth);

      const borderStroke = isLight ? '#0f172a' : '#cbd5e1';
      for (const face of allFaces) {
        ctx.fillStyle = face.shade;
        ctx.strokeStyle = borderStroke;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(face.pts[0].sx, face.pts[0].sy);
        face.pts.slice(1).forEach((c) => ctx.lineTo(c.sx, c.sy));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = isLight ? '#ffffff' : '#181c24';
      ctx.beginPath();
      ctx.moveTo(stockCorners[0].sx, stockCorners[0].sy);
      stockCorners.slice(1).forEach((c) => ctx.lineTo(c.sx, c.sy));
      ctx.closePath();
      ctx.fill();
    }

    // Stock fine grid (symmetric around 0,0)
    const stockGrid = camera.zoom < 0.5 ? 100 : 50;
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(226, 232, 240, 0.11)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const startSx = Math.ceil(-halfStockX / stockGrid) * stockGrid;
    const startSy = Math.ceil(-halfStockY / stockGrid) * stockGrid;
    for (let sx = startSx; sx <= halfStockX; sx += stockGrid) {
      const a = project(sx, -halfStockY, 0);
      const b = project(sx, halfStockY, 0);
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
    }
    for (let sy = startSy; sy <= halfStockY; sy += stockGrid) {
      const a = project(-halfStockX, sy, 0);
      const b = project(halfStockX, sy, 0);
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
    }
    ctx.stroke();

    ctx.strokeStyle = isLight ? '#0f172a' : '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(stockCorners[0].sx, stockCorners[0].sy);
    stockCorners.slice(1).forEach((c) => ctx.lineTo(c.sx, c.sy));
    ctx.closePath();
    ctx.stroke();

    // Origin XY datum axes at configured machine origin (0,0)
    if (showOrigin) {
      const orig = project(bedBounds.originX, bedBounds.originY, 0);
      const axisLen = Math.min(75, Math.min(stockWidthMm, stockHeightMm) * 0.18);
      const xEnd = project(bedBounds.originX + axisLen * bedBounds.axisDirX, bedBounds.originY, 0);
      const yEnd = project(bedBounds.originX, bedBounds.originY + axisLen * bedBounds.axisDirY, 0);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(148, 163, 184, 0.18)';
      const guideMinX = projection === 'iso' ? Math.min(-halfStockX, bedBounds.originX) : bedBounds.minX;
      const guideMaxX = projection === 'iso' ? Math.max(halfStockX, bedBounds.originX) : bedBounds.maxX;
      const guideMinY = projection === 'iso' ? Math.min(-halfStockY, bedBounds.originY) : bedBounds.minY;
      const guideMaxY = projection === 'iso' ? Math.max(halfStockY, bedBounds.originY) : bedBounds.maxY;
      const xLineA = project(guideMinX, bedBounds.originY, 0);
      const xLineB = project(guideMaxX, bedBounds.originY, 0);
      const yLineA = project(bedBounds.originX, guideMinY, 0);
      const yLineB = project(bedBounds.originX, guideMaxY, 0);
      ctx.beginPath();
      ctx.moveTo(xLineA.sx, xLineA.sy);
      ctx.lineTo(xLineB.sx, xLineB.sy);
      ctx.moveTo(yLineA.sx, yLineA.sy);
      ctx.lineTo(yLineB.sx, yLineB.sy);
      ctx.stroke();
      ctx.restore();

      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ef4444';
      ctx.beginPath();
      ctx.moveTo(orig.sx, orig.sy);
      ctx.lineTo(xEnd.sx, xEnd.sy);
      ctx.stroke();
      ctx.strokeStyle = '#10b981';
      ctx.beginPath();
      ctx.moveTo(orig.sx, orig.sy);
      ctx.lineTo(yEnd.sx, yEnd.sy);
      ctx.stroke();

      ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
      ctx.beginPath();
      ctx.arc(orig.sx, orig.sy, 3.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isLight ? '#334155' : '#94a3b8';
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      ctx.textAlign = bedBounds.axisDirX < 0 ? 'right' : 'left';
      ctx.fillText('0,0 (Start)', orig.sx + 6 * bedBounds.axisDirX, orig.sy + 14 * bedBounds.axisDirY);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ef4444';
      ctx.textAlign = bedBounds.axisDirX < 0 ? 'right' : 'left';
      ctx.fillText('X', xEnd.sx + 4 * bedBounds.axisDirX, xEnd.sy + 3);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#10b981';
      ctx.fillText('Y', yEnd.sx - 3, yEnd.sy - 6 * bedBounds.axisDirY);
      if (projection === 'iso') {
        const zEnd = project(bedBounds.originX, bedBounds.originY, Math.min(45, Math.max(20, machine.maxZTravel)));
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(orig.sx, orig.sy);
        ctx.lineTo(zEnd.sx, zEnd.sy);
        ctx.stroke();
        ctx.fillStyle = '#3b82f6';
        ctx.fillText('Z', zEnd.sx + 4, zEnd.sy - 4);
      }
    }

    // Stock dimensions label
    const dimTop = project(0, halfStockY + 12, 0);
    ctx.fillStyle = isLight ? '#1e293b' : '#e2e8f0';
    ctx.font = '600 11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${stockWidthMm} × ${stockHeightMm} mm`, dimTop.sx, dimTop.sy);
    ctx.textAlign = 'left';

    // 3b. Optional imported raster image layer (drawn beneath vector paths for alignment)
    if (showOriginalSvg && imagePreview) {
      if (projection === 'iso') {
        const p0 = project(imagePreview.xMm, imagePreview.yMm, 0);
        const p1 = project(imagePreview.xMm + imagePreview.widthMm, imagePreview.yMm, 0);
        const p2 = project(imagePreview.xMm + imagePreview.widthMm, imagePreview.yMm + imagePreview.heightMm, 0);
        const p3 = project(imagePreview.xMm, imagePreview.yMm + imagePreview.heightMm, 0);
        ctx.save();
        ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.lineTo(p3.sx, p3.sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else {
        const topLeft = project(imagePreview.xMm, imagePreview.yMm + imagePreview.heightMm, 0);
        const botRight = project(imagePreview.xMm + imagePreview.widthMm, imagePreview.yMm, 0);
        const drawW = botRight.sx - topLeft.sx;
        const drawH = botRight.sy - topLeft.sy;
        if (Math.abs(drawW) > 1 && Math.abs(drawH) > 1) {
          ctx.save();
          if (isLight) {
            ctx.globalAlpha = 0.85;
          } else {
            // Invert dark preview strokes to soft amber-ivory so dither dots pop on dark canvas
            ctx.filter = 'invert(0.92) sepia(0.25) saturate(1.4)';
            ctx.globalAlpha = 0.78;
          }
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(imagePreview.canvas, topLeft.sx, topLeft.sy, drawW, drawH);
          ctx.filter = 'none';
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1;
          ctx.strokeRect(topLeft.sx, topLeft.sy, drawW, drawH);
          ctx.restore();
        }
      }
    }

    // 4. Original SVG / DXF Paths (with diagnostic highlight overlays)
    if (showOriginalSvg) {
      for (const p of paths) {
        if (p.points.length < 2) continue;
        const sev = pathSeverity.get(p.id);
        const isSel = selectedPathIds.has(p.id);

        ctx.save();
        if (!p.included) {
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
          ctx.lineWidth = 1;
        } else if (sev === 'error') {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = isSel ? 3.2 : 2.2;
        } else if (sev === 'warning') {
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = isSel ? 3 : 2;
        } else if (isSel) {
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2.8;
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
          ctx.lineWidth = 1.25;
        }

        ctx.beginPath();
        const first = project(p.points[0].x + artShiftX, p.points[0].y + artShiftY, 0);
        ctx.moveTo(first.sx, first.sy);
        for (let i = 1; i < p.points.length; i++) {
          const pt = project(p.points[i].x + artShiftX, p.points[i].y + artShiftY, 0);
          ctx.lineTo(pt.sx, pt.sy);
        }
        if (isSel && p.id === highlightedPathId && (sev === 'error' || sev === 'warning')) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.shadowColor = sev === 'error' ? 'rgba(248, 113, 113, 0.7)' : 'rgba(251, 191, 36, 0.7)';
          ctx.shadowBlur = 8;
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.stroke();
        }

        // Highlight open contour endpoints clearly
        if (p.included && !p.isClosed && sev === 'warning') {
          const lastPt = p.points[p.points.length - 1];
          const endS = project(lastPt.x + artShiftX, lastPt.y + artShiftY, 0);
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.arc(first.sx, first.sy, 4, 0, Math.PI * 2);
          ctx.arc(endS.sx, endS.sy, 4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 4b. Hover fill preview when in click-to-hatch area mode
    if (
      hatchClickMode &&
      (operation === 'draw' || operation === 'laser') &&
      projection === '2d' &&
      hoveredHatchId
    ) {
      const hp = paths.find((p) => p.id === hoveredHatchId);
      if (hp && hp.isClosed && hp.points.length >= 3) {
        const isCurrentlyHatched = hp.overrideHatchFill ?? defaultHatchFill;
        ctx.save();
        ctx.beginPath();
        const first = project(hp.points[0].x + artShiftX, hp.points[0].y + artShiftY, 0);
        ctx.moveTo(first.sx, first.sy);
        for (let i = 1; i < hp.points.length; i++) {
          const pt = project(hp.points[i].x + artShiftX, hp.points[i].y + artShiftY, 0);
          ctx.lineTo(pt.sx, pt.sy);
        }
        ctx.closePath();
        ctx.fillStyle = isCurrentlyHatched
          ? 'rgba(239, 68, 68, 0.16)'
          : 'rgba(245, 158, 11, 0.20)';
        ctx.fill();
        ctx.strokeStyle = isCurrentlyHatched ? '#f87171' : '#fbbf24';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 5. Generated G-Code Toolpath segments
    const head = getToolheadPos();
    if (showToolpath && toolpath.segments.length > 0) {
      for (let i = 0; i < toolpath.segments.length; i++) {
        const seg = toolpath.segments[i];
        const isPast = simulationTimeSec > 0 && i <= head.activeSegIdx;
        if ((seg.type === 'rapid' || seg.type === 'retract') && !showRapids) continue;

        const a = project(seg.from.x, seg.from.y, seg.from.z);
        const b = project(seg.to.x, seg.to.y, seg.to.z);

        ctx.save();
        if (seg.type === 'rapid' || seg.type === 'retract') {
          ctx.setLineDash([4, 5]);
          ctx.strokeStyle = isPast ? 'rgba(148, 163, 184, 0.5)' : 'rgba(100, 116, 139, 0.25)';
          ctx.lineWidth = 1;
        } else if (seg.type === 'plunge') {
          ctx.strokeStyle = isPast ? '#a78bfa' : 'rgba(129, 140, 248, 0.55)';
          ctx.lineWidth = 1.4;
        } else if (seg.type === 'tab') {
          ctx.strokeStyle = isPast ? '#fbbf24' : 'rgba(245, 158, 11, 0.85)';
          ctx.lineWidth = 2.6;
        } else {
          // Cut move: bright amber when executed during sim, steel-sky when planned
          if (operation === 'laser') {
            if (laserPowerStats.usePowerColor) {
              const power01 = Math.max(0, Math.min(1, seg.spindleOrPower / 255));
              if (isLight) {
                const r = Math.round(isPast ? 251 - 71 * power01 : 253 - 59 * power01);
                const g = Math.round(isPast ? 146 - 93 * power01 : 186 - 121 * power01);
                const b = Math.round(isPast ? 60 - 51 * power01 : 116 - 104 * power01);
                const alpha = isPast ? 0.18 + 0.82 * power01 : 0.1 + 0.85 * power01;
                ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
              } else {
                const r = Math.round(isPast ? 180 + 75 * power01 : 120 + 135 * power01);
                const g = Math.round(isPast ? 83 + 132 * power01 : 53 + 117 * power01);
                const b = Math.round(isPast ? 9 + 121 * power01 : 15 + 61 * power01);
                const alpha = isPast ? 0.16 + 0.84 * power01 : 0.08 + 0.87 * power01;
                ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
              }
              ctx.lineWidth = isPast ? 1.05 + 1.5 * power01 : 0.8 + 1.15 * power01;
            } else {
              ctx.strokeStyle = isPast ? '#fb923c' : 'rgba(251, 146, 60, 0.45)';
              ctx.lineWidth = isPast ? 2.1 : 1.35;
            }
          } else if (operation === 'draw') {
            ctx.strokeStyle = isPast ? '#34d399' : 'rgba(52, 211, 153, 0.5)';
            ctx.lineWidth = isPast ? 2.1 : 1.35;
          } else {
            ctx.strokeStyle = isPast ? '#f59e0b' : 'rgba(56, 189, 248, 0.55)';
            ctx.lineWidth = isPast ? 2.1 : 1.35;
          }
        }
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 6. Simulated Toolhead reticle & height indicator
    if (toolpath.segments.length > 0 && (showOrigin || isPlaying || simulationTimeSec > 0)) {
      const tip = project(head.x, head.y, head.z);
      const shadow = project(head.x, head.y, 0);

      // Vertical Z drop line in iso view
      if (projection === 'iso' && Math.abs(head.z) > 0.1) {
        ctx.save();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
        ctx.beginPath();
        ctx.moveTo(shadow.sx, shadow.sy);
        ctx.lineTo(tip.sx, tip.sy);
        ctx.stroke();
        ctx.restore();
      }

      // Shadow ring on workpiece surface
      ctx.strokeStyle = 'rgba(15, 17, 21, 0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(shadow.sx, shadow.sy, 6, 0, Math.PI * 2);
      ctx.stroke();

      // Toolhead marker
      const headColor =
        operation === 'laser'
          ? head.type === 'cut'
            ? '#f97316'
            : '#cbd5e1'
          : operation === 'draw'
          ? '#10b981'
          : head.type === 'cut' || head.type === 'plunge'
          ? '#f59e0b'
          : '#38bdf8';

      ctx.fillStyle = headColor;
      ctx.beginPath();
      ctx.arc(tip.sx, tip.sy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isLight ? '#ffffff' : '#0f1115';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.strokeStyle = headColor;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(tip.sx, tip.sy, 11, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 7. Crisp millimeter ruler strip along top & left in 2D mode
    if (projection === '2d') {
      ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(15, 17, 21, 0.86)';
      ctx.fillRect(0, 0, canvasSize.width, 22);
      ctx.fillRect(0, 0, 34, canvasSize.height);
      ctx.strokeStyle = isLight ? '#cbd5e1' : '#262b36';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 22.5);
      ctx.lineTo(canvasSize.width, 22.5);
      ctx.moveTo(34.5, 0);
      ctx.lineTo(34.5, canvasSize.height);
      ctx.stroke();

      const rulerStep = camera.zoom < 0.35 ? 250 : camera.zoom < 0.7 ? 100 : camera.zoom < 1.8 ? 50 : 25;
      ctx.fillStyle = '#64748b';
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      const startRx = Math.ceil((bedBounds.minX - bedBounds.originX) / rulerStep) * rulerStep + bedBounds.originX;
      const startRy = Math.ceil((bedBounds.minY - bedBounds.originY) / rulerStep) * rulerStep + bedBounds.originY;
      for (let rx = startRx; rx <= bedBounds.maxX + 0.001; rx += rulerStep) {
        const sx = canvasSize.width / 2 + camera.panX + rx * camera.zoom;
        if (sx < 38 || sx > canvasSize.width - 20) continue;
        const labelVal = Math.round(rx + gcodeShift.x);
        ctx.fillText(String(labelVal), sx + 2, 14);
        ctx.beginPath();
        ctx.moveTo(sx, 17);
        ctx.lineTo(sx, 22);
        ctx.stroke();
      }
      for (let ry = startRy; ry <= bedBounds.maxY + 0.001; ry += rulerStep) {
        const sy = canvasSize.height / 2 - camera.panY - ry * camera.zoom;
        if (sy < 28 || sy > canvasSize.height - 10) continue;
        const labelVal = Math.round(ry + gcodeShift.y);
        ctx.fillText(String(labelVal), 4, sy + 3);
        ctx.beginPath();
        ctx.moveTo(29, sy);
        ctx.lineTo(34, sy);
        ctx.stroke();
      }
    }
  }, [
    camera,
    canvasSize,
    defaultHatchFill,
    diagnostics,
    getToolheadPos,
    hatchClickMode,
    highlightedPathId,
    hoveredHatchId,
    isPlaying,
    machine.maxZTravel,
    machine.workAreaX,
    machine.workAreaY,
    artShiftX,
    artShiftY,
    bedBounds,
    machine.name,
    operation,
    paths,
    project,
    projection,
    selectedPathIds,
    showOrigin,
    showOriginalSvg,
    showRapids,
    showToolpath,
    simulationTimeSec,
    stockHeightMm,
    stockThicknessMm,
    stockWidthMm,
    theme,
    imagePreview,
    laserPowerStats.usePowerColor,
    toolpath.segments,
  ]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;

    setCamera((prev) => {
      const nextZoom = Math.max(0.12, Math.min(12, prev.zoom * factor));
      if (projection === 'iso') {
        return { ...prev, zoom: nextZoom };
      }
      // Anchor zoom at mouse cursor around table center (0, 0)
      const worldX = (mx - canvasSize.width / 2 - prev.panX) / prev.zoom;
      const worldY = (canvasSize.height / 2 - prev.panY - my) / prev.zoom;
      return {
        zoom: nextZoom,
        panX: mx - canvasSize.width / 2 - worldX * nextZoom,
        panY: canvasSize.height / 2 - my - worldY * nextZoom,
      };
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    cancelOrbitAnim();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    const wantsPan = projection === '2d' || e.button === 1 || e.button === 2 || e.shiftKey;
    dragStartRef.current = {
      mode: wantsPan ? 'pan' : 'orbit',
      x: e.clientX,
      y: e.clientY,
      panX: camera.panX,
      panY: camera.panY,
      yaw: orbit.yaw,
      pitch: orbit.pitch,
      moved: false,
    };
  };

  const findClosedAreaAtPoint = (wPt: { x: number; y: number }): string | null => {
    let bestId: string | null = null;
    let bestArea = Infinity;
    for (const p of paths) {
      if (!p.included || !p.isClosed || p.points.length < 3) continue;
      if (pointInClosedPoly(wPt, p.points, artShiftX, artShiftY)) {
        const area = closedPolyAbsArea(p.points);
        if (area < bestArea) {
          bestArea = area;
          bestId = p.id;
        }
      }
    }
    return bestId;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (projection === '2d') {
      const wPt = screenToWorld2D(mx, my);
      setCursorMm(wPt);
      if (hatchClickMode && (operation === 'draw' || operation === 'laser')) {
        const hit = findClosedAreaAtPoint(wPt);
        setHoveredHatchId((prev) => (prev === hit ? prev : hit));
      } else if (hoveredHatchId !== null) {
        setHoveredHatchId(null);
      }
    }

    if (dragStartRef.current) {
      const start = dragStartRef.current;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > 4) start.moved = true;
      if (start.mode === 'orbit') {
        const nextYaw = start.yaw - dx * 0.008;
        const nextPitch = Math.max(-Math.PI / 2 + 0.03, Math.min(Math.PI / 2 - 0.03, start.pitch + dy * 0.008));
        setOrbit({ yaw: nextYaw, pitch: nextPitch });
      } else {
        const startPanX = start.panX;
        const startPanY = start.panY;
        setCamera((prev) => ({
          ...prev,
          panX: startPanX + dx,
          panY: projection === 'iso' ? startPanY + dy : startPanY - dy,
        }));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = dragStartRef.current;
    setIsDragging(false);
    dragStartRef.current = null;

    if (start && !start.moved && projection === '2d') {
      const rect = e.currentTarget.getBoundingClientRect();
      const wPt = screenToWorld2D(e.clientX - rect.left, e.clientY - rect.top);

      if (hatchClickMode && (operation === 'draw' || operation === 'laser') && onTogglePathHatch) {
        const areaId = findClosedAreaAtPoint(wPt);
        if (areaId) {
          onTogglePathHatch(areaId);
          return;
        }
      }

      // Hit-test clicked path edge
      const tolMm = Math.max(4, 9 / camera.zoom);
      let found: string | null = null;
      let bestDist = tolMm;

      for (const p of paths) {
        for (let i = 1; i < p.points.length; i++) {
          const ax = p.points[i - 1].x + artShiftX;
          const ay = p.points[i - 1].y + artShiftY;
          const bx = p.points[i].x + artShiftX;
          const by = p.points[i].y + artShiftY;
          const vx = bx - ax;
          const vy = by - ay;
          const lenSq = vx * vx + vy * vy || 1;
          const t = Math.max(0, Math.min(1, ((wPt.x - ax) * vx + (wPt.y - ay) * vy) / lenSq));
          const dist = Math.hypot(wPt.x - (ax + t * vx), wPt.y - (ay + t * vy));
          if (dist < bestDist) {
            bestDist = dist;
            found = p.id;
          }
        }
      }
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      onSelectPath(found, additive);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onDropSvgFile(file);
  };

  return (
    <div
      ref={containerRef}
      onDragOver={handleDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-[#0d0f13] select-none"
    >
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setCursorMm(null);
          setHoveredHatchId(null);
          setIsDragging(false);
          dragStartRef.current = null;
        }}
        onContextMenu={(e) => {
          if (projection === 'iso') e.preventDefault();
        }}
        className={`w-full h-full block ${
          isDragging
            ? 'cursor-grabbing'
            : projection === 'iso'
            ? 'cursor-grab'
            : hatchClickMode && hoveredHatchId
            ? 'cursor-pointer'
            : 'cursor-crosshair'
        }`}
      />

      {/* Top-left floating show/hide layer controls */}
      {(onToggleOriginalSvg || onToggleToolpath || onToggleRapids) && (
        <div
          aria-label="Show or hide drawing layers"
          className="absolute top-8 left-11 flex items-center gap-1 bg-[#161920]/92 backdrop-blur-sm border border-[#262b36] rounded-lg p-1 shadow-lg"
        >
          {onToggleOriginalSvg && (
            <button
              type="button"
              onClick={onToggleOriginalSvg}
              title={showOriginalSvg ? 'Hide vectors' : 'Show vectors'}
              className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                showOriginalSvg
                  ? 'bg-[#262b36] border-[#343b49] text-slate-100'
                  : 'border-transparent text-slate-500 hover:text-slate-300 hover:bg-[#1f2430]'
              }`}
            >
              {showOriginalSvg ? (
                <Eye className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              ) : (
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
              )}
              {t.vectorsLayer}
            </button>
          )}
          {onToggleToolpath && (
            <button
              type="button"
              onClick={onToggleToolpath}
              title={showToolpath ? 'Hide toolpath' : 'Show toolpath'}
              className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                showToolpath
                  ? 'bg-[#262b36] border-[#343b49] text-slate-100'
                  : 'border-transparent text-slate-500 hover:text-slate-300 hover:bg-[#1f2430]'
              }`}
            >
              {showToolpath ? (
                <Eye className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
              )}
              {t.toolpathLayer}
            </button>
          )}
          {onToggleRapids && (
            <button
              type="button"
              onClick={onToggleRapids}
              title={showRapids ? 'Hide rapid moves' : 'Show rapid moves'}
              className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                showRapids
                  ? 'bg-[#262b36] border-[#343b49] text-slate-100'
                  : 'border-transparent text-slate-500 hover:text-slate-300 hover:bg-[#1f2430]'
              }`}
            >
              {showRapids ? (
                <Eye className="w-3.5 h-3.5 text-slate-300 shrink-0" />
              ) : (
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
              )}
              {t.rapidsLayer}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowOrigin((v) => !v)}
            title={showOrigin ? 'Hide origin axes' : 'Show origin axes'}
            className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              showOrigin
                ? 'bg-[#262b36] border-[#343b49] text-slate-100'
                : 'border-transparent text-slate-500 hover:text-slate-300 hover:bg-[#1f2430]'
            }`}
          >
            {showOrigin ? (
              <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <EyeOff className="w-3.5 h-3.5 shrink-0" />
            )}
            {t.originLayer}
          </button>
          {onToggleHatchClickMode && (operation === 'draw' || operation === 'laser') && projection === '2d' && (
            <>
              <span className="h-4 w-px bg-[#262b36] mx-0.5" />
              <button
                type="button"
                onClick={onToggleHatchClickMode}
                title={
                  hatchClickMode
                    ? 'Click any closed area to toggle hatch fill on/off (click to exit)'
                    : 'Toggle click-to-hatch mode for closed areas'
                }
                className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  hatchClickMode
                    ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                    : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-[#1f2430]'
                }`}
              >
                <svg
                  className="w-3.5 h-3.5 shrink-0"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                >
                  <rect x="2" y="2" width="12" height="12" rx="1.5" />
                  <path d="M2.5 8.5L8.5 2.5M4.5 13.5L13.5 4.5M9.5 13.5L13.5 9.5" />
                </svg>
                {t.hatchLayer}
              </button>
            </>
          )}
        </div>
      )}

      {/* Top-right floating viewport controls */}
      <div className="absolute top-8 right-4 flex items-center gap-1.5 bg-[#161920]/92 backdrop-blur-sm border border-[#262b36] rounded-lg p-1 shadow-lg">
        <button
          onClick={() => onProjectionChange('2d')}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            projection === '2d'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-300 hover:bg-[#1f2430]'
          }`}
        >
          {t.view2dTop}
        </button>
        <button
          onClick={() => {
            if (projection === 'iso') {
              setOrbit(DEFAULT_ORBIT);
              fitToStockRef.current();
            } else {
              onProjectionChange('iso');
            }
          }}
          title={projection === 'iso' ? 'Click to reset 3D camera angle' : 'Switch to interactive 3D orbit view'}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            projection === 'iso'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-300 hover:bg-[#1f2430]'
          }`}
        >
          {t.view3d}
        </button>
        <span className="h-4 w-px bg-[#262b36] mx-0.5" />
        <button
          onClick={() => {
            fitModeRef.current = 'drawing';
            fitToDrawing();
          }}
          disabled={!hasDrawing}
          title="Fit imported drawing"
          className="px-2 py-1 text-xs text-slate-300 hover:bg-[#1f2430] hover:text-white disabled:opacity-40 disabled:pointer-events-none rounded-md transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Scan className="w-3.5 h-3.5" />
          {t.fitDrawing}
        </button>
        <button
          onClick={() => {
            fitModeRef.current = 'stock';
            fitToStock();
          }}
          title="Fit stock sheet (F)"
          className="px-2 py-1 text-xs text-slate-300 hover:bg-[#1f2430] hover:text-white rounded-md transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Crosshair className="w-3.5 h-3.5" />
          {t.fitStock}
        </button>
        <button
          onClick={() => {
            fitModeRef.current = 'bed';
            fitToBed();
          }}
          title={`Fit full ${machine.name} ${machine.workAreaX}×${machine.workAreaY} mm bed`}
          className="px-2 py-1 text-xs text-slate-300 hover:bg-[#1f2430] hover:text-white rounded-md transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Move className="w-3.5 h-3.5" />
          {t.fitBed}
        </button>
      </div>

      {/* Interactive 3D ViewCube (upper right, below viewport controls) */}
      {projection === 'iso' && (
        <ViewCube orbit={orbit} theme={theme} onSelectOrbit={animateOrbitTo} />
      )}

      {/* Bottom-left live legend + cursor readout */}
      <div className="absolute bottom-3 left-11 flex items-center gap-4 text-[11px] font-mono tabular-nums text-slate-400 bg-[#161920]/88 backdrop-blur-sm border border-[#262b36] rounded-md px-3 py-1.5">
        {projection === 'iso' ? (
          <span className="font-sans text-slate-400">{t.orbitHint}</span>
        ) : (
          cursorMm && (
            <span>
              X {(cursorMm.x + gcodeShift.x).toFixed(1)} · Y {(cursorMm.y + gcodeShift.y).toFixed(1)} mm
            </span>
          )
        )}
        <span>{Math.round(camera.zoom * 100)}%</span>
        <span className="text-slate-600">|</span>
        {showToolpath && laserPowerStats.usePowerColor ? (
          <span className="flex items-center gap-1.5 font-sans text-slate-300">
            <span>{t.legendPower} {laserPowerStats.minPct}%</span>
            <span
              className="w-10 h-1.5 rounded-sm inline-block"
              style={{
                background:
                  theme === 'light'
                    ? 'linear-gradient(90deg, rgba(253,186,116,0.22), rgba(194,65,12,0.95))'
                    : 'linear-gradient(90deg, rgba(120,53,15,0.2), rgba(255,170,76,0.95))',
              }}
            />
            <span>{laserPowerStats.maxPct}%</span>
          </span>
        ) : (
          <span className="flex items-center gap-1.5 font-sans text-slate-300">
            <span className="w-2.5 h-0.5 bg-sky-400 inline-block" /> {t.legendCut}
          </span>
        )}
        <span className="flex items-center gap-1.5 font-sans text-slate-300">
          <span className="w-2.5 h-0.5 bg-amber-500 inline-block" /> {t.legendActiveTab}
        </span>
        <span className="flex items-center gap-1.5 font-sans text-slate-300">
          <span className="w-2.5 h-0.5 bg-red-500 inline-block" /> {t.legendIssue}
        </span>
      </div>

      {/* Drag-and-drop SVG overlay */}
      {dragOver && (
        <div className="absolute inset-0 bg-amber-500/10 border-2 border-dashed border-amber-500 flex items-center justify-center z-30 pointer-events-none">
          <div className="bg-[#161920] border border-amber-500/60 rounded-xl px-6 py-4 flex items-center gap-3 shadow-2xl">
            <Upload className="w-5 h-5 text-amber-400" />
            <span className="text-sm font-medium text-slate-100">{t.dropSvgPrompt}</span>
          </div>
        </div>
      )}
    </div>
  );
}
