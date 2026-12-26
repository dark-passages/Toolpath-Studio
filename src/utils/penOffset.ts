import type { PenHolderConfig } from '../types/cnc';

/**
 * Default Gordix pen holder geometry (configured in src/data/devices.ts):
 * A cylindrical pen barrel rests against the holder reference wall at Y = -12.60 mm.
 * The pen tip Y-offset relative to the spindle axis is therefore:
 *   yOffsetMm = -12.60 + (penDiameterMm / 2)
 *
 * Verified reference points:
 *   - 10 mm barrel diameter → Y-Offset: -7.60 mm
 *   -  5 mm barrel diameter → Y-Offset: -10.10 mm
 */
export const PEN_HOLDER_BASE_Y_OFFSET_MM = -12.6;
export const DEFAULT_PEN_DIAMETER_MM = 10;
export const MIN_PEN_DIAMETER_MM = 1;
export const MAX_PEN_DIAMETER_MM = 13;

export function calculatePenYOffsetMm(
  diameterMm: number,
  penHolder?: PenHolderConfig
): number {
  const base = penHolder?.baseYOffsetMm ?? PEN_HOLDER_BASE_Y_OFFSET_MM;
  const defDia = penHolder?.defaultDiameterMm ?? DEFAULT_PEN_DIAMETER_MM;
  const minDia = penHolder?.minDiameterMm ?? MIN_PEN_DIAMETER_MM;
  const maxDia = penHolder?.maxDiameterMm ?? MAX_PEN_DIAMETER_MM;
  const raw = Number.isFinite(diameterMm) ? diameterMm : defDia;
  const safeDiameter = Math.max(minDia, Math.min(maxDia, raw));
  return Number((base + safeDiameter / 2).toFixed(2));
}

export function formatPenYOffset(yOffsetMm: number): string {
  return `${yOffsetMm.toFixed(3)} mm`;
}

export function getDefaultPenDiameterMm(toolId: string): number {
  if (toolId === 'marker-20') return 12;
  if (toolId === 'pencil-07') return 8;
  return DEFAULT_PEN_DIAMETER_MM;
}
