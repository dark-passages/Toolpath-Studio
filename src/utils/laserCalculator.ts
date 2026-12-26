import type { LaserEngraveStyle, LaserTask, MachineProfile, MaterialPreset } from '../types/cnc';

export type { LaserEngraveStyle, LaserTask };

export const LASER_ENGRAVE_STYLES: {
  id: LaserEngraveStyle;
  label: string;
  description: string;
  powerFactor: number;
  feedFactor: number;
  deepPasses: boolean;
}[] = [
  {
    id: 'light',
    label: 'Light',
    description: 'Subtle surface mark & crisp shading',
    powerFactor: 0.7,
    feedFactor: 1.15,
    deepPasses: false,
  },
  {
    id: 'medium',
    label: 'Medium',
    description: 'Balanced contrast (material baseline)',
    powerFactor: 1.0,
    feedFactor: 1.0,
    deepPasses: false,
  },
  {
    id: 'deep',
    label: 'Deep',
    description: 'Dark burn or deeper relief',
    powerFactor: 1.25,
    feedFactor: 0.75,
    deepPasses: true,
  },
];

const SINGLE_PASS_ENGRAVE_ONLY_IDS = new Set([
  'kraft-paper',
  'black-cardstock-250g',
  'denim-canvas',
  'felt-2mm',
  'glass-pretreated',
  'ceramic-tile',
]);

export function formatLaserAirAssistLabel(
  air?: 'off' | 'low' | 'on' | 'none'
): string {
  if (air === 'on') return 'Air On';
  if (air === 'low') return 'Air Off/Low';
  if (air === 'off') return 'Air Off';
  return 'Air None';
}

export interface LaserCalculationResult {
  task: LaserTask;
  engraveStyle?: LaserEngraveStyle;
  feedRateMmMin: number;
  passes: number;
  powerWatts: number;
  recommendedPowerPct: number;
  recommendedAirAssist: 'off' | 'low' | 'on' | 'none';
  energyPerMmJ: number;
  isUnsupported: boolean;
  isThickForDiode: boolean;
  note: string;
  tip: string;
}

const NAMED_COLORS: Record<string, [number, number, number]> = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [220, 38, 38],
  green: [22, 163, 74],
  blue: [37, 99, 235],
  yellow: [234, 179, 8],
  orange: [249, 115, 22],
  cyan: [6, 182, 212],
  magenta: [217, 70, 239],
  purple: [147, 51, 234],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  brown: [120, 53, 15],
};

function parseColorToRgb(color?: string): [number, number, number] | null {
  if (!color) return null;
  const c = color.trim().toLowerCase();
  if (c === 'none' || c === 'transparent') return null;
  if (NAMED_COLORS[c]) return NAMED_COLORS[c];

  if (c.startsWith('#')) {
    const hex = c.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if ([r, g, b].every((n) => !Number.isNaN(n))) return [r, g, b];
    } else if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if ([r, g, b].every((n) => !Number.isNaN(n))) return [r, g, b];
    }
  }

  const rgbMatch = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3])),
    ];
  }
  return null;
}

/**
 * Returns perceptual luminance in 0..1 (0 = black, 1 = white). Defaults to 0 (black) when unknown.
 */
export function getColorLuminance(color?: string): number {
  const rgb = parseColorToRgb(color);
  if (!rgb) return 0;
  const [r, g, b] = rgb;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Maps an SVG stroke color to a 0.15..1.0 power multiplier using perceptual luminance.
 * Dark strokes (e.g. #000000) receive 100% of base laser power; bright/light strokes receive less.
 */
export function getColorPowerFactor(color?: string): number {
  const rgb = parseColorToRgb(color);
  if (!rgb) return 1.0;
  const luminance = getColorLuminance(color);
  return Number(Math.max(0.15, Math.min(1.0, 1 - luminance * 0.85)).toFixed(2));
}

export function getColorLaserPowerPct(basePowerPct: number, color?: string): number {
  const factor = getColorPowerFactor(color);
  return Math.max(5, Math.min(100, Math.round(basePowerPct * factor)));
}

/**
 * Maps an SVG stroke color to a 0..255 pen-down S value (White → S Min, Black → S Max).
 */
export function getColorPenS(sMin: number, sMax: number, color?: string): number {
  const lo = Math.max(0, Math.min(255, Math.round(Math.min(sMin, sMax))));
  const hi = Math.max(0, Math.min(255, Math.round(Math.max(sMin, sMax))));
  const luminance = getColorLuminance(color);
  return Math.round(lo + (1 - luminance) * (hi - lo));
}

/** Reference sheet thickness (mm) that the built-in material laserCut baselines correspond to. */
export const LASER_REF_THICKNESS_MM = 3;

export function calculateLaserSettings(params: {
  material: MaterialPreset;
  task: LaserTask;
  thicknessMm: number;
  powerPct?: number;
  engraveStyle?: LaserEngraveStyle;
  machine: MachineProfile;
}): LaserCalculationResult {
  const { material, task, thicknessMm, machine, engraveStyle = 'medium' } = params;

  if (task === 'engrave') {
    const unsupported = Boolean(material.isLaserUnsafe) || material.laserEngravePowerPct === 0;
    const recommendedAirAssist = material.laserEngraveAirAssist ?? 'low';
    if (unsupported) {
      const safePowerPct = Math.max(5, Math.min(100, params.powerPct ?? 50));
      const powerWatts = Number(((safePowerPct / 100) * machine.laserMaxPowerW).toFixed(1));
      return {
        task,
        engraveStyle,
        feedRateMmMin: 0,
        passes: 1,
        powerWatts,
        recommendedPowerPct: 0,
        recommendedAirAssist: 'none',
        energyPerMmJ: 0,
        isUnsupported: true,
        isThickForDiode: false,
        note: material.isLaserUnsafe
          ? `Never process ${material.name} with a laser: it releases corrosive chlorine gas.`
          : `${material.name} is not recommended for the 10W diode laser (fume or reflection risk).`,
        tip: 'Work in a ventilated space with a carbon extractor, and use CNC Route for PVC or bare soft metals.',
      };
    }

    const styleCfg =
      LASER_ENGRAVE_STYLES.find((s) => s.id === engraveStyle) ?? LASER_ENGRAVE_STYLES[1];
    const basePower = Math.max(5, material.laserEngravePowerPct);
    const baseFeed = Math.max(120, material.laserEngraveFeedMmMin || 1200);
    const recommendedPowerPct = Math.max(
      5,
      Math.min(100, Math.round((basePower * styleCfg.powerFactor) / 5) * 5)
    );
    const safePowerPct = Math.max(5, Math.min(100, params.powerPct ?? recommendedPowerPct));
    const powerWatts = Number(((safePowerPct / 100) * machine.laserMaxPowerW).toFixed(1));

    const styleFeed = Math.max(
      120,
      Math.min(machine.maxFeedXY, Math.round((baseFeed * styleCfg.feedFactor) / 20) * 20)
    );
    // Keep energy per mm constant relative to the material + style baseline
    const scaledFeed = styleFeed * (safePowerPct / recommendedPowerPct);
    const feedRateMmMin = Math.min(
      machine.maxFeedXY,
      Math.max(120, Math.round(scaledFeed / 20) * 20)
    );
    const passes =
      styleCfg.deepPasses &&
      material.category !== 'metal' &&
      !SINGLE_PASS_ENGRAVE_ONLY_IDS.has(material.id)
        ? 2
        : 1;
    const energyPerMmJ = Number(((powerWatts * 60) / feedRateMmMin).toFixed(2));
    const airTip =
      recommendedAirAssist === 'off'
        ? 'Air assist off for crisp engraving contrast.'
        : recommendedAirAssist === 'low'
        ? 'Air assist off or low to keep edges clean without blowing smoke marks.'
        : recommendedAirAssist === 'on'
        ? 'Air assist on to clear debris and prevent scorching during deep engraving.'
        : 'No air assist needed for surface marking.';

    return {
      task,
      engraveStyle,
      feedRateMmMin,
      passes,
      powerWatts,
      recommendedPowerPct,
      recommendedAirAssist,
      energyPerMmJ,
      isUnsupported: false,
      isThickForDiode: false,
      note: `${styleCfg.label} engraving (${passes} pass${passes === 1 ? '' : 'es'}): ${safePowerPct}% at ${feedRateMmMin} mm/min (${energyPerMmJ} J/mm). Sheet thickness is ignored.`,
      tip: airTip,
    };
  }

  // Cut Through math: scale energy/mm from the material's reference thickness (default 3 mm)
  // using a 1.35 thickness exponent for diode beam divergence and kerf smoke losses.
  const unsupported = Boolean(material.isLaserUnsafe) || material.laserCutPowerPct === 0;
  const recommendedAirAssist: 'off' | 'low' | 'on' | 'none' =
    material.laserAirAssist === false ? 'off' : 'on';
  if (unsupported) {
    const bothUnsupported = Boolean(material.isLaserUnsafe) || material.laserEngravePowerPct === 0;
    const safePowerPct = Math.max(5, Math.min(100, params.powerPct ?? 80));
    const powerWatts = Number(((safePowerPct / 100) * machine.laserMaxPowerW).toFixed(1));
    return {
      task,
      feedRateMmMin: 0,
      passes: 1,
      powerWatts,
      recommendedPowerPct: 0,
      recommendedAirAssist: 'none',
      energyPerMmJ: 0,
      isUnsupported: true,
      isThickForDiode: false,
      note: material.isLaserUnsafe
        ? `Never process ${material.name} with a laser: it releases corrosive chlorine gas.`
        : bothUnsupported
        ? `${material.name} is not recommended for the 10W diode laser (fume or hazard risk).`
        : `${material.name} cannot be cleanly cut through with a 10W diode laser.`,
      tip: bothUnsupported
        ? 'Use CNC Route instead. Never laser PVC or synthetic leather.'
        : 'Switch to Engrave mode for surface marking, or CNC Route to cut through.',
    };
  }

  const recommendedPowerPct = Math.max(5, Math.min(100, material.laserCutPowerPct));
  const safePowerPct = Math.max(5, Math.min(100, params.powerPct ?? recommendedPowerPct));
  const powerWatts = Number(((safePowerPct / 100) * machine.laserMaxPowerW).toFixed(1));

  const refThickness = Math.max(0.5, material.laserCutRefThicknessMm ?? LASER_REF_THICKNESS_MM);
  const safeThickness = Math.max(0.5, Math.min(30, thicknessMm || material.defaultThicknessMm));
  const basePower = Math.max(10, material.laserCutPowerPct);
  const baseFeed = Math.max(60, material.laserCutFeedMmMin || 240);
  const basePasses = Math.max(1, material.laserCutPasses || 1);
  const baseWatts = (basePower / 100) * machine.laserMaxPowerW;

  // Baseline total energy per mm of cut for the reference sheet thickness (J/mm)
  const baseTotalEnergyPerMm = ((baseWatts * 60) / baseFeed) * basePasses;
  const thicknessFactor = Math.pow(safeThickness / refThickness, 1.35);
  const requiredTotalEnergyPerMm = baseTotalEnergyPerMm * thicknessFactor;

  // Pick a practical pass count so each pass stays near a clean cutting speed (140–550 mm/min)
  const targetSinglePassSpeed = Math.max(140, Math.min(1200, baseFeed * (powerWatts / baseWatts)));
  const energyPerPassAtTarget = (powerWatts * 60) / targetSinglePassSpeed;
  const passes = Math.max(1, Math.min(12, Math.ceil(requiredTotalEnergyPerMm / energyPerPassAtTarget)));

  // Solve exact per-pass feed speed from chosen power & pass count
  const energyPerPassRequired = requiredTotalEnergyPerMm / passes;
  const rawFeed = (powerWatts * 60) / energyPerPassRequired;
  const feedRateMmMin = Math.min(machine.maxFeedXY, Math.max(60, Math.round(rawFeed / 10) * 10));
  const actualEnergyPerMmJ = Number(((powerWatts * 60) / feedRateMmMin).toFixed(2));

  const maxRecommendedThickness =
    material.category === 'plastic' ? 6 : material.category === 'craft' ? 8 : 10;
  const isThickForDiode = safeThickness > maxRecommendedThickness;

  return {
    task,
    feedRateMmMin,
    passes,
    powerWatts,
    recommendedPowerPct,
    recommendedAirAssist,
    energyPerMmJ: actualEnergyPerMmJ,
    isUnsupported: false,
    isThickForDiode,
    note: isThickForDiode
      ? `At ${safeThickness} mm, a 10W diode needs heavy multi-pass cutting (${passes} passes). CNC routing is usually faster and cleaner.`
      : `Cut-through for ${safeThickness} mm ${material.name}: ${passes} pass${passes === 1 ? '' : 'es'} at ${feedRateMmMin} mm/min (${actualEnergyPerMmJ} J/mm per pass).`,
    tip:
      material.laserAirAssist === false
        ? 'Ventilate the workspace with a carbon extractor.'
        : 'Air Assist On: clears embers, protects the lens, and reduces charring. Ventilate with a carbon extractor.',
  };
}

export const LASER_COLOR_SWATCH_LEGEND = [
  { hex: '#000000', label: 'Black' },
  { hex: '#374151', label: 'Dark gray' },
  { hex: '#6b7280', label: 'Mid gray' },
  { hex: '#dc2626', label: 'Red' },
  { hex: '#2563eb', label: 'Blue' },
  { hex: '#d1d5db', label: 'Light gray' },
];
