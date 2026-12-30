import type { OperationMode, ToolKind } from '../types/cnc';

export type DitherMode =
  | 'grayscale'
  | 'atkinson'
  | 'burkes'
  | 'floyd-steinberg'
  | 'jarvis-judice-ninke'
  | 'bayer'
  | 'stucki'
  | 'threshold';

export interface DitherOption {
  id: DitherMode;
  label: string;
  description: string;
  isGrayscale?: boolean;
}

export const ALL_DITHER_OPTIONS: Record<DitherMode, DitherOption> = {
  grayscale: {
    id: 'grayscale',
    label: 'Grayscale (Heightmap)',
    description: 'Continuous shades mapped to Z depth (CNC), pen pressure, or laser power.',
    isGrayscale: true,
  },
  atkinson: {
    id: 'atkinson',
    label: 'Atkinson Dither',
    description: 'Clean high-contrast dots; great for wood laser engraving.',
  },
  burkes: {
    id: 'burkes',
    label: 'Burkes Dither',
    description: 'Fast, balanced error diffusion with soft horizontal transitions.',
  },
  'floyd-steinberg': {
    id: 'floyd-steinberg',
    label: 'Floyd-Steinberg',
    description: 'Balanced photo halftone for smooth gradients.',
  },
  'jarvis-judice-ninke': {
    id: 'jarvis-judice-ninke',
    label: 'Jarvis-Judice-Ninke',
    description: 'Wide 12-neighbor diffusion with rich photographic detail.',
  },
  bayer: {
    id: 'bayer',
    label: 'Ordered Bayer 4×4',
    description: 'Structured graphic pattern for logos and posters.',
  },
  stucki: {
    id: 'stucki',
    label: 'Stucki',
    description: 'Crisp fine detail for high-resolution portraits.',
  },
  threshold: {
    id: 'threshold',
    label: 'Threshold (B&W)',
    description: 'Sharp solid black-and-white cutout or stencil lines.',
  },
};

export function getDitherOptionsForOp(_op: OperationMode): DitherOption[] {
  const dithers = [
    ALL_DITHER_OPTIONS.atkinson,
    ALL_DITHER_OPTIONS.burkes,
    ALL_DITHER_OPTIONS['floyd-steinberg'],
    ALL_DITHER_OPTIONS['jarvis-judice-ninke'],
    ALL_DITHER_OPTIONS.bayer,
    ALL_DITHER_OPTIONS.stucki,
    ALL_DITHER_OPTIONS.threshold,
  ].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));

  // Keep Grayscale (Heightmap) prominently first alongside alphabetically sorted dithers
  return [ALL_DITHER_OPTIONS.grayscale, ...dithers];
}

export interface ImageLayerState {
  fileName: string;
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  baseWidthMm: number;
  scalePct: number;
  scaleYPct?: number;
  lockAspectRatio?: boolean;
  offsetXMm: number;
  offsetYMm: number;
  ditherMode: DitherMode;
  brightness: number; // -50..50
  contrast: number; // -50..50
  invert: boolean;
  lineSpacingMm: number; // 0.25..4.0 mm
  // Laser power range (%)
  minPowerPct?: number; // 0..100 (default 0)
  engravePowerPct: number; // 5..100 (max power %)
  // Pen pressure range (0..255 PWM)
  minPressureS?: number; // 0..255 (default 0)
  maxPressureS?: number; // 0..255 (default 255)
  // CNC heightmap depth range (mm below surface)
  minDepthMm?: number; // 0..stockThickness (default 0)
  maxDepthMm?: number; // 0.1..stockThickness (default 3)
  // CNC 3D heightmap gouge protection & roughing/finishing workflow
  carveMode?: 'full' | 'rough' | 'finish'; // default 'full'
  roughedWithBitMm?: number; // remembered diameter of the roughing bit for rest carving
  roughedWithBitKind?: ToolKind; // remembered shape of the roughing bit
  stockToLeaveMm?: number; // allowance left above final surface during roughing (default 0.25)
  roughStepoverPct?: number; // Y stepover % of bit diameter during roughing (default 70 endmill, 45 ballnose)
  roughPerimeter?: boolean; // trace safe perimeter loop(s) first during roughing (default true)
  finishStepoverPct?: number; // Y stepover % of bit diameter during finishing (default 20 ballnose, 30 endmill, 15 vbit)
  finishPerimeter?: boolean; // trace safe perimeter loop(s) first per rest region during finishing (default true)
  fullStepoverPct?: number; // Y stepover % of bit diameter during full carving (default 20 ballnose, 35 endmill, 15 vbit)
  fullPerimeter?: boolean; // trace safe perimeter loop(s) first during full carving (default true)
  engraveFeedMmMin: number; // 60..maxFeedXY
  enabled: boolean;
}

export interface HeightFieldData {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  halfW: number;
  halfH: number;
  /** Normalized depth 0..1 per pixel (row 0 = top, col 0 = left); 0 = uncut stock top. */
  heights01: Float32Array;
}

export interface RasterRun {
  yMm: number;
  x1Mm: number;
  x2Mm: number;
  intensity01: number; // 0 = white/light, 1 = full black/deep
}

export interface ProcessedImageLayer {
  layer: ImageLayerState;
  previewCanvas: HTMLCanvasElement;
  widthMm: number;
  heightMm: number;
  runs: RasterRun[];
  heightField: HeightFieldData;
}

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function processImageToLayer(
  img: HTMLImageElement,
  layer: ImageLayerState
): ProcessedImageLayer {
  const lockAspect = layer.lockAspectRatio ?? true;
  const scaleX = layer.scalePct / 100;
  const scaleY = (lockAspect ? layer.scalePct : (layer.scaleYPct ?? layer.scalePct)) / 100;
  const widthMm = Math.max(5, layer.baseWidthMm * scaleX);
  const aspect = layer.naturalHeight > 0 ? layer.naturalHeight / layer.naturalWidth : 1;
  const heightMm = Math.max(5, layer.baseWidthMm * aspect * scaleY);

  // Keep raster grid sharp while ensuring fast live preview and manageable G-code
  const spacing = Math.max(0.25, Math.min(4, layer.lineSpacingMm));
  const cols = Math.max(16, Math.min(240, Math.round(widthMm / spacing)));
  const rows = Math.max(12, Math.min(240, Math.round(heightMm / spacing)));

  const off = document.createElement('canvas');
  off.width = cols;
  off.height = rows;
  const ctx = off.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cols, rows);
  ctx.drawImage(img, 0, 0, cols, rows);

  const imgData = ctx.getImageData(0, 0, cols, rows);
  const src = imgData.data;
  const gray = new Float32Array(cols * rows);
  const contrastFactor = (259 * (layer.contrast * 2.2 + 255)) / (255 * (259 - layer.contrast * 2.2));
  const brightShift = layer.brightness * 2.0;

  for (let i = 0; i < cols * rows; i++) {
    const r = src[i * 4];
    const g = src[i * 4 + 1];
    const b = src[i * 4 + 2];
    const a = src[i * 4 + 3] / 255;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) * a + 255 * (1 - a);
    let val = clamp255(contrastFactor * (lum - 128) + 128 + brightShift);
    if (layer.invert) val = 255 - val;
    gray[i] = val;
  }

  const out = new Uint8Array(cols * rows);
  const mode = layer.ditherMode;

  if (mode === 'grayscale') {
    for (let i = 0; i < gray.length; i++) out[i] = Math.round(gray[i]);
  } else if (mode === 'threshold') {
    for (let i = 0; i < gray.length; i++) out[i] = gray[i] < 128 ? 0 : 255;
  } else if (mode === 'bayer') {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const idx = y * cols + x;
        const t = ((BAYER_4X4[y % 4][x % 4] + 0.5) / 16) * 255;
        out[idx] = gray[idx] < t ? 0 : 255;
      }
    }
  } else {
    const buf = new Float32Array(gray);
    const distribute = (x: number, y: number, err: number, weight: number) => {
      if (x >= 0 && x < cols && y >= 0 && y < rows) {
        buf[y * cols + x] += err * weight;
      }
    };
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const idx = y * cols + x;
        const oldVal = clamp255(buf[idx]);
        const newVal = oldVal < 128 ? 0 : 255;
        out[idx] = newVal;
        const err = oldVal - newVal;

        if (mode === 'atkinson') {
          const w = 1 / 8;
          distribute(x + 1, y, err, w);
          distribute(x + 2, y, err, w);
          distribute(x - 1, y + 1, err, w);
          distribute(x, y + 1, err, w);
          distribute(x + 1, y + 1, err, w);
          distribute(x, y + 2, err, w);
        } else if (mode === 'burkes') {
          distribute(x + 1, y, err, 8 / 32);
          distribute(x + 2, y, err, 4 / 32);
          distribute(x - 2, y + 1, err, 2 / 32);
          distribute(x - 1, y + 1, err, 4 / 32);
          distribute(x, y + 1, err, 8 / 32);
          distribute(x + 1, y + 1, err, 4 / 32);
          distribute(x + 2, y + 1, err, 2 / 32);
        } else if (mode === 'floyd-steinberg') {
          distribute(x + 1, y, err, 7 / 16);
          distribute(x - 1, y + 1, err, 3 / 16);
          distribute(x, y + 1, err, 5 / 16);
          distribute(x + 1, y + 1, err, 1 / 16);
        } else if (mode === 'jarvis-judice-ninke') {
          distribute(x + 1, y, err, 7 / 48);
          distribute(x + 2, y, err, 5 / 48);
          distribute(x - 2, y + 1, err, 3 / 48);
          distribute(x - 1, y + 1, err, 5 / 48);
          distribute(x, y + 1, err, 7 / 48);
          distribute(x + 1, y + 1, err, 5 / 48);
          distribute(x + 2, y + 1, err, 3 / 48);
          distribute(x - 2, y + 2, err, 1 / 48);
          distribute(x - 1, y + 2, err, 3 / 48);
          distribute(x, y + 2, err, 5 / 48);
          distribute(x + 1, y + 2, err, 3 / 48);
          distribute(x + 2, y + 2, err, 1 / 48);
        } else if (mode === 'stucki') {
          distribute(x + 1, y, err, 8 / 42);
          distribute(x + 2, y, err, 4 / 42);
          distribute(x - 2, y + 1, err, 2 / 42);
          distribute(x - 1, y + 1, err, 4 / 42);
          distribute(x, y + 1, err, 8 / 42);
          distribute(x + 1, y + 1, err, 4 / 42);
          distribute(x + 2, y + 1, err, 2 / 42);
          distribute(x - 2, y + 2, err, 1 / 42);
          distribute(x - 1, y + 2, err, 2 / 42);
          distribute(x, y + 2, err, 4 / 42);
          distribute(x + 1, y + 2, err, 2 / 42);
          distribute(x + 2, y + 2, err, 1 / 42);
        }
      }
    }
  }

  // Write preview bitmap (transparent background for white pixels so vector stays clear underneath)
  for (let i = 0; i < out.length; i++) {
    const v = out[i];
    src[i * 4] = 20;
    src[i * 4 + 1] = 20;
    src[i * 4 + 2] = 24;
    src[i * 4 + 3] = Math.round((255 - v) * 0.92);
  }
  ctx.putImageData(imgData, 0, 0);

  // Build bidirectional horizontal raster runs (Y-up world coordinates, centered at 0,0)
  // Grayscale uses 64 levels for smooth CNC Z relief, pen pressure, and laser power ramps
  const grayLevels = 64;
  const darkCutoff = mode === 'grayscale' ? 4 : 18;
  const cellW = widthMm / cols;
  const cellH = heightMm / rows;
  const halfW = widthMm / 2;
  const halfH = heightMm / 2;
  const runs: RasterRun[] = [];
  for (let row = 0; row < rows; row++) {
    const yMm = (rows - 1 - row + 0.5) * cellH - halfH;
    const leftToRight = row % 2 === 0;
    let c = leftToRight ? 0 : cols - 1;
    const step = leftToRight ? 1 : -1;
    const inBounds = (x: number) => x >= 0 && x < cols;

    while (inBounds(c)) {
      const darkVal = 255 - out[row * cols + c];
      if (darkVal < darkCutoff) {
        c += step;
        continue;
      }
      const qLevel =
        mode === 'grayscale'
          ? Math.max(1, Math.min(grayLevels, Math.round((darkVal / 255) * grayLevels)))
          : grayLevels;
      const runStart = c;
      while (inBounds(c)) {
        const d = 255 - out[row * cols + c];
        if (d < darkCutoff) break;
        const ql =
          mode === 'grayscale'
            ? Math.max(1, Math.min(grayLevels, Math.round((d / 255) * grayLevels)))
            : grayLevels;
        if (ql !== qLevel) break;
        c += step;
      }
      const runEnd = c - step;
      const x1 = Math.min(runStart, runEnd) * cellW - halfW;
      const x2 = (Math.max(runStart, runEnd) + 1) * cellW - halfW;
      runs.push({
        yMm,
        x1Mm: leftToRight ? x1 : x2,
        x2Mm: leftToRight ? x2 : x1,
        intensity01: qLevel / grayLevels,
      });
    }
  }

  const heights01 = new Float32Array(cols * rows);
  for (let i = 0; i < out.length; i++) {
    const darkVal = 255 - out[i];
    if (darkVal < darkCutoff) {
      heights01[i] = 0;
    } else if (mode === 'grayscale') {
      const ql = Math.max(1, Math.min(grayLevels, Math.round((darkVal / 255) * grayLevels)));
      heights01[i] = ql / grayLevels;
    } else {
      heights01[i] = 1;
    }
  }

  return {
    layer,
    previewCanvas: off,
    widthMm,
    heightMm,
    runs,
    heightField: {
      cols,
      rows,
      cellW,
      cellH,
      halfW,
      halfH,
      heights01,
    },
  };
}
