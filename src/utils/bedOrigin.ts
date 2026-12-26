import type { BedOrigin, MachineProfile } from '../types/cnc';

export interface OffsetBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ElementLocalBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface BedBoundsInStockCoords {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Machine origin (0,0) location in stock-centered world coordinates */
  originX: number;
  originY: number;
  /** Direction (+1 or -1) of positive axis arrows from origin into the bed */
  axisDirX: 1 | -1;
  axisDirY: 1 | -1;
}

const ORIGIN_LABELS: Record<BedOrigin, string> = {
  center: 'Center',
  'bottom-left': 'Bottom-Left',
  'bottom-right': 'Bottom-Right',
  'top-left': 'Top-Left',
  'top-right': 'Top-Right',
};

export function getMachineOrigin(machine: Pick<MachineProfile, 'origin'>): BedOrigin {
  return machine.origin ?? 'center';
}

export function isCornerOrigin(origin: BedOrigin): boolean {
  return origin !== 'center';
}

export function getOriginLabel(origin: BedOrigin): string {
  return ORIGIN_LABELS[origin];
}

function isRightOrigin(origin: BedOrigin): boolean {
  return origin === 'bottom-right' || origin === 'top-right';
}

function isTopOrigin(origin: BedOrigin): boolean {
  return origin === 'top-left' || origin === 'top-right';
}

function roundTenth(n: number): number {
  const r = Number(n.toFixed(1));
  return Math.abs(r) < 0.05 ? 0 : r;
}

function normalizeBounds(
  rawMinX: number,
  rawMaxX: number,
  rawMinY: number,
  rawMaxY: number
): OffsetBounds {
  let minX = Math.ceil(rawMinX * 10) / 10;
  let maxX = Math.floor(rawMaxX * 10) / 10;
  if (minX > maxX) {
    const midX = roundTenth((rawMinX + rawMaxX) / 2);
    minX = midX;
    maxX = midX;
  }
  let minY = Math.ceil(rawMinY * 10) / 10;
  let maxY = Math.floor(rawMaxY * 10) / 10;
  if (minY > maxY) {
    const midY = roundTenth((rawMinY + rawMaxY) / 2);
    minY = midY;
    maxY = midY;
  }
  return {
    minX: Math.abs(minX) < 0.05 ? 0 : minX,
    maxX: Math.abs(maxX) < 0.05 ? 0 : maxX,
    minY: Math.abs(minY) < 0.05 ? 0 : minY,
    maxY: Math.abs(maxY) < 0.05 ? 0 : maxY,
  };
}

/**
 * Returns the valid Job Offset range for placing the material relative to the
 * machine's origin.
 * - Center origin: artwork shift from stock center ([-bed/2, +bed/2]).
 * - Corner origin: inward distance from the bed's origin corner to the stock's closest corner.
 */
export function getJobOffsetBounds(
  origin: BedOrigin,
  workAreaX: number,
  workAreaY: number,
  stockWidthMm: number,
  stockHeightMm: number
): OffsetBounds {
  if (!isCornerOrigin(origin)) {
    return {
      minX: roundTenth(-workAreaX / 2),
      maxX: roundTenth(workAreaX / 2),
      minY: roundTenth(-workAreaY / 2),
      maxY: roundTenth(workAreaY / 2),
    };
  }
  return {
    minX: 0,
    maxX: Math.max(0, roundTenth(workAreaX - stockWidthMm)),
    minY: 0,
    maxY: Math.max(0, roundTenth(workAreaY - stockHeightMm)),
  };
}

/**
 * Computes the machine bed boundary and machine origin (0,0) point expressed in
 * canonical stock-centered world coordinates (where the stock sits at [-W/2, +W/2] x [-H/2, +H/2]).
 */
export function getBedBoundsInStockCoords(
  origin: BedOrigin,
  workAreaX: number,
  workAreaY: number,
  stockWidthMm: number,
  stockHeightMm: number,
  jobOffsetX: number,
  jobOffsetY: number
): BedBoundsInStockCoords {
  if (!isCornerOrigin(origin)) {
    return {
      minX: -workAreaX / 2,
      maxX: workAreaX / 2,
      minY: -workAreaY / 2,
      maxY: workAreaY / 2,
      originX: 0,
      originY: 0,
      axisDirX: 1,
      axisDirY: 1,
    };
  }

  const halfStockX = stockWidthMm / 2;
  const halfStockY = stockHeightMm / 2;
  const right = isRightOrigin(origin);
  const top = isTopOrigin(origin);

  const originX = right ? halfStockX + jobOffsetX : -halfStockX - jobOffsetX;
  const originY = top ? halfStockY + jobOffsetY : -halfStockY - jobOffsetY;

  const minX = right ? originX - workAreaX : originX;
  const maxX = right ? originX : originX + workAreaX;
  const minY = top ? originY - workAreaY : originY;
  const maxY = top ? originY : originY + workAreaY;

  return {
    minX,
    maxX,
    minY,
    maxY,
    originX,
    originY,
    axisDirX: right ? -1 : 1,
    axisDirY: top ? -1 : 1,
  };
}

/**
 * Shift added to canonical stock-centered coordinates (x, y) to emit machine G-code
 * coordinates relative to the device's configured origin.
 */
export function getGcodeOriginShift(
  origin: BedOrigin,
  stockWidthMm: number,
  stockHeightMm: number,
  jobOffsetX: number,
  jobOffsetY: number
): { x: number; y: number } {
  if (!isCornerOrigin(origin)) {
    return { x: 0, y: 0 };
  }
  const halfStockX = stockWidthMm / 2;
  const halfStockY = stockHeightMm / 2;
  return {
    x: isRightOrigin(origin) ? -(halfStockX + jobOffsetX) : halfStockX + jobOffsetX,
    y: isTopOrigin(origin) ? -(halfStockY + jobOffsetY) : halfStockY + jobOffsetY,
  };
}

/**
 * Converts a drawing/image's internal offset (relative to stock center) into the
 * displayed UI offset:
 * - Center origin: identical to internal offset (distance from center, adjusted by job offset bounds).
 * - Corner origin: inward distance from the stock's closest corner to the element's closest corner.
 */
export function elementInternalToDisplayOffset(
  origin: BedOrigin,
  stockWidthMm: number,
  stockHeightMm: number,
  elemBounds: ElementLocalBounds,
  internalOffX: number,
  internalOffY: number
): { x: number; y: number } {
  if (!isCornerOrigin(origin)) {
    return { x: roundTenth(internalOffX), y: roundTenth(internalOffY) };
  }
  const halfStockX = stockWidthMm / 2;
  const halfStockY = stockHeightMm / 2;
  const x = isRightOrigin(origin)
    ? halfStockX - (elemBounds.maxX + internalOffX)
    : elemBounds.minX + internalOffX + halfStockX;
  const y = isTopOrigin(origin)
    ? halfStockY - (elemBounds.maxY + internalOffY)
    : elemBounds.minY + internalOffY + halfStockY;
  return { x: roundTenth(x), y: roundTenth(y) };
}

/**
 * Converts a user-entered UI offset back into canonical internal offset (relative to stock center).
 */
export function elementDisplayToInternalOffset(
  origin: BedOrigin,
  stockWidthMm: number,
  stockHeightMm: number,
  elemBounds: ElementLocalBounds,
  displayOffX: number,
  displayOffY: number
): { x: number; y: number } {
  if (!isCornerOrigin(origin)) {
    return { x: roundTenth(displayOffX), y: roundTenth(displayOffY) };
  }
  const halfStockX = stockWidthMm / 2;
  const halfStockY = stockHeightMm / 2;
  const x = isRightOrigin(origin)
    ? halfStockX - displayOffX - elemBounds.maxX
    : displayOffX - halfStockX - elemBounds.minX;
  const y = isTopOrigin(origin)
    ? halfStockY - displayOffY - elemBounds.maxY
    : displayOffY - halfStockY - elemBounds.minY;
  return { x: roundTenth(x), y: roundTenth(y) };
}

/**
 * Returns the valid displayed offset bounds so the element stays inside the stock sheet.
 */
export function getElementDisplayOffsetBounds(
  origin: BedOrigin,
  stockWidthMm: number,
  stockHeightMm: number,
  elemBounds: ElementLocalBounds,
  jobOffsetX: number,
  jobOffsetY: number
): OffsetBounds {
  const halfStockX = stockWidthMm / 2;
  const halfStockY = stockHeightMm / 2;
  if (!isCornerOrigin(origin)) {
    return normalizeBounds(
      -halfStockX - jobOffsetX - elemBounds.minX,
      halfStockX - jobOffsetX - elemBounds.maxX,
      -halfStockY - jobOffsetY - elemBounds.minY,
      halfStockY - jobOffsetY - elemBounds.maxY
    );
  }
  const elemW = Math.max(0, elemBounds.maxX - elemBounds.minX);
  const elemH = Math.max(0, elemBounds.maxY - elemBounds.minY);
  return normalizeBounds(0, stockWidthMm - elemW, 0, stockHeightMm - elemH);
}
