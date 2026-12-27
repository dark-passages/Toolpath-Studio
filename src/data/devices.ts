import type { MachineProfile, MaterialPreset } from '../types/cnc';
import { STEPCRAFT_2_600_DEVICE_PROFILE } from './stepcraft-2-600';

/**
 * Device configuration registry.
 * Add future machines (e.g. Trotec laser, Stepcraft CNC) to DEVICE_PROFILES
 * with their own capabilities, limits, pen holder geometry, startup/end G-code,
 * and recommended material feeds / depths / laser power settings.
 */
export const GORDIX_DEVICE_PROFILE: MachineProfile = {
  id: 'gordix-v1',
  name: 'Gordix 3-in-1 Portable CNC',
  manufacturer: 'Muherz',
  description:
    'Rail-free portable 3-in-1 machine combining CNC routing, 10W 450nm diode laser, and pen plotting.',
  capabilities: ['route', 'laser', 'draw'],
  supportsTableConfigurator: true,
  origin: 'center',
  workAreaX: 2280,
  workAreaY: 1180,
  maxZTravel: 30,
  maxFeedXY: 2000,
  maxFeedZ: 600,
  rapidRateXY: 2000,
  statedAccuracyMm: 0.5,
  safeZDefault: 2,
  maxSafeZMm: 2,
  routerBodyDiameterMm: 65,
  laserMaxPowerW: 10,
  laserType: 'diode',
  supportsDynamicLaser: false,
  fixedLaserPowerPct: 100,
  penHolder: {
    baseYOffsetMm: -12.6,
    defaultDiameterMm: 10,
    minDiameterMm: 1,
    maxDiameterMm: 13,
  },
  gcode: {
    startGcode: {
      route: ['G21', 'G90'],
      laser: ['G21', 'G90'],
      draw: ['G21', 'G90'],
    },
    endGcode: {
      route: [],
      laser: ['M05'],
      draw: [],
    },
  },
  materials: {
    overrides: {
      'birch-plywood': {
        targetChipLoadMm: 0.032, recommendedRpmMin: 18000, recommendedRpmMax: 22000, recommendedRpm: 20000, maxDepthPerPassMm: 3.0, plungeRatio: 0.35, recommendedStepoverPct: 40,
        laserCutFeedMmMin: 350, laserCutPowerPct: 90, laserCutPasses: 2, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1500, laserEngravePowerPct: 25, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1400,
      },
      'basswood-plywood-5mm': {
        targetChipLoadMm: 0.032, recommendedRpmMin: 18000, recommendedRpmMax: 22000, recommendedRpm: 20000, maxDepthPerPassMm: 3.0, plungeRatio: 0.35, recommendedStepoverPct: 40,
        laserCutFeedMmMin: 150, laserCutPowerPct: 95, laserCutPasses: 3, laserCutRefThicknessMm: 5, laserAirAssist: true, laserEngraveFeedMmMin: 1500, laserEngravePowerPct: 25, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1400,
      },
      mdf: {
        targetChipLoadMm: 0.035, recommendedRpmMin: 20000, recommendedRpmMax: 24000, recommendedRpm: 22000, maxDepthPerPassMm: 4.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 200, laserCutPowerPct: 95, laserCutPasses: 3, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1500, laserEngravePowerPct: 30, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1600,
      },
      'soft-pine': {
        targetChipLoadMm: 0.035, recommendedRpmMin: 20000, recommendedRpmMax: 24000, recommendedRpm: 22000, maxDepthPerPassMm: 4.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 240, laserCutPowerPct: 90, laserCutPasses: 2, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1200, laserEngravePowerPct: 35, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1500,
      },
      'white-oak': {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 240, laserCutPowerPct: 90, laserCutPasses: 2, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1200, laserEngravePowerPct: 35, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1400,
      },
      walnut: {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 240, laserCutPowerPct: 90, laserCutPasses: 2, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1200, laserEngravePowerPct: 35, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1400,
      },
      bamboo: {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 260, laserCutPowerPct: 90, laserCutPasses: 2, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1400, laserEngravePowerPct: 30, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1400,
      },
      'maple-light-wood': {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 240, laserCutPowerPct: 90, laserCutPasses: 2, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1300, laserEngravePowerPct: 35, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1400,
      },
      'tooling-board': {
        targetChipLoadMm: 0.036, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 3.5, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0,
        drawFeedMmMin: 1500,
      },
      'cast-acrylic': {
        targetChipLoadMm: 0.056, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 16000, maxDepthPerPassMm: 2.5, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 250, laserCutPowerPct: 95, laserCutPasses: 2, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1600, laserEngravePowerPct: 20, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1200,
      },
      'abs-engraving-plastic': {
        targetChipLoadMm: 0.065, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 15000, maxDepthPerPassMm: 0.8, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0,
        drawFeedMmMin: 1200,
      },
      hdpe: {
        targetChipLoadMm: 0.06, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 15000, maxDepthPerPassMm: 2.5, plungeRatio: 0.35, recommendedStepoverPct: 40,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0,
        drawFeedMmMin: 1300,
      },
      'pvc-foam': {
        targetChipLoadMm: 0.065, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 15000, maxDepthPerPassMm: 3.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, isLaserUnsafe: true,
        drawFeedMmMin: 1600,
      },
      'aluminum-6061': {
        targetChipLoadMm: 0.07, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.2, plungeRatio: 0.2, recommendedStepoverPct: 25,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 1800, laserEngravePowerPct: 60, laserEngraveAirAssist: 'none',
        drawFeedMmMin: 1000,
      },
      'brass-c360': {
        targetChipLoadMm: 0.06, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.15, plungeRatio: 0.2, recommendedStepoverPct: 25,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0,
        drawFeedMmMin: 1000,
      },
      'stainless-304-bare': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 20,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 600, laserEngravePowerPct: 95, laserEngraveAirAssist: 'none',
        drawFeedMmMin: 1000,
      },
      'coated-metal': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 20,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 1800, laserEngravePowerPct: 65, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1000,
      },
      'corrugated-cardboard': {
        targetChipLoadMm: 0.09, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 4.0, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 800, laserCutPowerPct: 70, laserCutPasses: 1, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1600, laserEngravePowerPct: 25, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1800,
      },
      'black-cardstock-250g': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 1200, laserCutPowerPct: 80, laserCutPasses: 1, laserCutRefThicknessMm: 0.5, laserAirAssist: true, laserEngraveFeedMmMin: 1600, laserEngravePowerPct: 20, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1800,
      },
      'veg-tanned-leather': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 2.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 600, laserCutPowerPct: 80, laserCutPasses: 1, laserCutRefThicknessMm: 2, laserAirAssist: true, laserEngraveFeedMmMin: 1500, laserEngravePowerPct: 25, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1600,
      },
      'felt-2mm': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 2.0, plungeRatio: 0.45, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 700, laserCutPowerPct: 75, laserCutPasses: 1, laserCutRefThicknessMm: 2, laserAirAssist: true, laserEngraveFeedMmMin: 1500, laserEngravePowerPct: 20, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1600,
      },
      'cork-sheet': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 3.0, plungeRatio: 0.45, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 520, laserCutPowerPct: 80, laserCutPasses: 1, laserCutRefThicknessMm: 3, laserAirAssist: true, laserEngraveFeedMmMin: 1500, laserEngravePowerPct: 25, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1700,
      },
      'slate-dark-stone': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.2, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 1400, laserEngravePowerPct: 80, laserEngraveAirAssist: 'none',
        drawFeedMmMin: 1200,
      },
      'glass-pretreated': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 1000, laserEngravePowerPct: 90, laserEngraveAirAssist: 'none',
        drawFeedMmMin: 1000,
      },
      'ceramic-tile': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 1000, laserEngravePowerPct: 85, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1000,
      },
      'kraft-paper': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 1000, laserCutPowerPct: 65, laserCutPasses: 1, laserCutRefThicknessMm: 0.5, laserAirAssist: true, laserEngraveFeedMmMin: 1800, laserEngravePowerPct: 20, laserEngraveAirAssist: 'low',
        drawFeedMmMin: 1800,
      },
      'denim-canvas': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 1900, laserEngravePowerPct: 15, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1600,
      },
      'rubber-stamp': {
        targetChipLoadMm: 0.04, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 260, laserCutPowerPct: 90, laserCutPasses: 2, laserCutRefThicknessMm: 2.3, laserAirAssist: true, laserEngraveFeedMmMin: 800, laserEngravePowerPct: 80, laserEngraveAirAssist: 'on',
        drawFeedMmMin: 1200,
      },
      'granite-marble': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 1200, laserEngravePowerPct: 85, laserEngraveAirAssist: 'off',
        drawFeedMmMin: 1000,
      },
    },
  },
};

export { STEPCRAFT_2_600_DEVICE_PROFILE };

export const DEVICE_PROFILES: MachineProfile[] = [
  GORDIX_DEVICE_PROFILE,
  STEPCRAFT_2_600_DEVICE_PROFILE,
];

export const DEFAULT_DEVICE_ID = GORDIX_DEVICE_PROFILE.id;

export function getDeviceProfileById(id?: string): MachineProfile {
  return DEVICE_PROFILES.find((device) => device.id === id) ?? GORDIX_DEVICE_PROFILE;
}

/**
 * Resolves the active material preset list for a specific device by filtering out
 * excluded materials, applying per-device speed/depth/power overrides, appending
 * device-specific presets, and finally including user-created custom presets.
 */
export function resolveMaterialsForDevice(
  baseMaterials: MaterialPreset[],
  device: MachineProfile,
  customMaterials: MaterialPreset[] = []
): MaterialPreset[] {
  const cfg = device.materials;
  const excludeSet = new Set(cfg?.excludeIds ?? []);
  const overrides = cfg?.overrides ?? {};

  const resolvedBase = baseMaterials
    .filter((mat) => !excludeSet.has(mat.id))
    .map((mat) => {
      const ov = overrides[mat.id];
      return ov ? { ...mat, ...ov } : mat;
    });

  return [...resolvedBase, ...(cfg?.extraPresets ?? []), ...customMaterials];
}
