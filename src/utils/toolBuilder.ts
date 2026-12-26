import type { CutterType, ToolBit, ToolKind } from '../types/cnc';

export type BitShape = 'square' | 'round' | 'vbit';
export type DiameterUnit = 'mm' | 'in';

export interface BitSpec {
  shape: BitShape;
  unit: DiameterUnit;
  diameterValue: number; // stored in active unit (mm or in)
  flutes: number;
  angleDeg: number; // used when shape === 'vbit'
  cutterType?: CutterType; // used when shape === 'square'
}

export const METRIC_BIT_SIZES = [1.5, 2, 3, 3.175, 4, 6, 6.35, 8, 12.7];

export const IMPERIAL_BIT_SIZES: { value: number; label: string }[] = [
  { value: 0.0625, label: '1/16"' },
  { value: 0.125, label: '1/8"' },
  { value: 0.1875, label: '3/16"' },
  { value: 0.25, label: '1/4"' },
  { value: 0.375, label: '3/8"' },
  { value: 0.5, label: '1/2"' },
];

export const VBIT_ANGLES = [15, 20, 30, 45, 60, 90, 120];

export function shapeToToolKind(shape: BitShape): ToolKind {
  if (shape === 'round') return 'ballnose';
  if (shape === 'vbit') return 'vbit';
  return 'endmill';
}

export function toolKindToShape(kind: ToolKind): BitShape {
  if (kind === 'ballnose') return 'round';
  if (kind === 'vbit') return 'vbit';
  return 'square';
}

export function formatImperialFraction(inches: number): string {
  const match = IMPERIAL_BIT_SIZES.find((s) => Math.abs(s.value - inches) < 0.002);
  if (match) return match.label;
  return `${Number(inches.toFixed(4))}"`;
}

export function formatCutterType(cutterType?: CutterType): string {
  if (cutterType === 'downcut') return 'Down-cut';
  if (cutterType === 'straight') return 'Straight';
  return 'Up-cut';
}

export function bitSpecFromTool(tool: ToolBit): BitSpec {
  const shape = toolKindToShape(tool.kind);
  return {
    shape,
    unit: 'mm',
    diameterValue: Number(tool.diameterMm.toFixed(3)),
    flutes: Math.max(1, Math.min(4, tool.flutes || 2)),
    angleDeg: tool.angleDeg || 60,
    cutterType: tool.cutterType || (shape === 'square' && tool.diameterMm >= 5.5 ? 'downcut' : 'upcut'),
  };
}

export function buildToolFromSpec(spec: BitSpec, existingTools: ToolBit[]): ToolBit {
  const rawMm = spec.unit === 'in' ? spec.diameterValue * 25.4 : spec.diameterValue;
  const diameterMm = Number(Math.max(0.2, Math.min(50, rawMm || 3.175)).toFixed(3));
  const flutes = spec.shape === 'vbit' ? 2 : Math.max(1, Math.min(4, Math.round(spec.flutes || 1)));
  const angleDeg = Math.max(10, Math.min(150, Math.round(spec.angleDeg || 60)));
  const kind = shapeToToolKind(spec.shape);
  const cutterType: CutterType | undefined =
    spec.shape === 'square' ? spec.cutterType || 'upcut' : undefined;

  // Reuse an exact built-in/existing match when available
  const exact = existingTools.find(
    (t) =>
      t.kind === kind &&
      Math.abs(t.diameterMm - diameterMm) < 0.03 &&
      (kind === 'vbit'
        ? Math.abs((t.angleDeg || 60) - angleDeg) < 0.5
        : t.flutes === flutes &&
          (kind !== 'endmill' || !cutterType || (t.cutterType || 'upcut') === cutterType))
  );
  if (exact) return exact;

  // Estimate relative chip load factor vs. 3.175mm square endmill baseline
  const diamFactor = Math.max(0.4, Math.min(1.6, Math.pow(diameterMm / 3.175, 0.45)));
  const shapeFactor = spec.shape === 'vbit' ? 0.65 : spec.shape === 'round' ? 0.88 : 1.0;
  const chipLoadScale = Number((diamFactor * shapeFactor).toFixed(2));

  const diamLabel =
    spec.unit === 'in'
      ? `${formatImperialFraction(spec.diameterValue)} (${diameterMm} mm)`
      : `${diameterMm} mm`;

  const cutterLabel = cutterType ? ` ${formatCutterType(cutterType)}` : '';
  const shapeLabel =
    spec.shape === 'vbit'
      ? `${angleDeg}° V-Bit`
      : spec.shape === 'round'
      ? 'Round (Ball-Nose)'
      : `Square (Flat)${cutterLabel}`;

  const id =
    spec.shape === 'vbit'
      ? `custom-vbit-${String(diameterMm).replace('.', '_')}-${angleDeg}d`
      : `custom-${kind}-${String(diameterMm).replace('.', '_')}-${flutes}f${cutterType ? `-${cutterType}` : ''}`;

  return {
    id,
    name: spec.shape === 'vbit' ? `${diamLabel} ${shapeLabel}` : `${diamLabel} ${shapeLabel} · ${flutes}F`,
    kind,
    diameterMm,
    flutes,
    ...(cutterType ? { cutterType } : {}),
    ...(spec.shape === 'vbit' ? { angleDeg } : {}),
    fluteLengthMm: Number(Math.max(8, Math.min(30, diameterMm * 3.5)).toFixed(0)),
    chipLoadScale,
    notes:
      spec.shape === 'vbit'
        ? `Custom ${angleDeg}° V-bit for engraving, chamfering, and fine lettering.`
        : spec.shape === 'round'
        ? 'Custom round ball-nose bit for 3D contours, smooth pockets, and fillets.'
        : cutterType === 'downcut'
        ? 'Down-cut presses chips down, protecting the top surface from tear-out.'
        : cutterType === 'straight'
        ? 'Straight flutes exert no upward or downward force.'
        : 'Up-cut lifts chips out, running cool and clear of sticking.',
    isCustom: true,
  };
}
