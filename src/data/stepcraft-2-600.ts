import type { MachineProfile } from '../types/cnc';

/**
 * STEPCRAFT 2 - 600 (D-Series D.600) device configuration.
 *
 * Motion, table envelope, and homing values are taken directly from:
 * "STEPCRAFT D-Series Machine parameters" (D.600 column):
 * - Axis resolution: 400 steps / rotation (Half stepping mode)
 * - Distance / rotation: 3 mm / rotation
 * - Speed (fast): 50 mm/s -> 3000 mm/min
 * - Manual drive fast: X/Y = 50 mm/s (3000 mm/min), Z = 30 mm/s (1800 mm/min)
 * - Manual drive slow: X/Y/Z = 5 mm/s (300 mm/min)
 * - Reference drive search: X/Y/Z = 15 mm/s (900 mm/min)
 * - Reference drive retract: X/Y/Z = 2 mm/s (120 mm/min)
 * - Shortest ramp / slope: 200 ms
 * - Reference switch ends: X negative, Y positive, Z negative
 * - Order reference drive: Z-X-Y
 * - Machine table travel: X 0..422 mm, Y 0..599 mm, Z 0..142 mm
 * - Reference position: X = 0 mm, Y = 598 mm, Z = 0 mm
 */
export const STEPCRAFT_2_600_DEVICE_PROFILE: MachineProfile = {
  id: 'stepcraft-2-600',
  name: 'Stepcraft 2 - 600 (D.600)',
  manufacturer: 'STEPCRAFT',
  description:
    'D-Series desktop 3-axis portal CNC machine with 422 × 599 × 142 mm travel, 3 mm/rev leadscrews, and fixed bed.',
  capabilities: ['route'],
  supportsTableConfigurator: false,
  origin: 'bottom-left',
  workAreaX: 422,
  workAreaY: 599,
  maxZTravel: 142,
  maxFeedXY: 3000,
  maxFeedZ: 1800,
  rapidRateXY: 3000,
  // Stated mechanical accuracy is not specified in the D-Series parameter sheet;
  // 0.05 mm is a conservative general-purpose reference tolerance (theoretical step = 0.0075 mm).
  statedAccuracyMm: 0.05,
  safeZDefault: 6,
  // Standard Euro-neck clamping collar used on STEPCRAFT D-Series machines
  routerBodyDiameterMm: 43,
  laserMaxPowerW: 0,
  kinematics: {
    axisResolutionStepsPerRev: 400,
    steppingMode: 'Half stepping mode',
    distancePerRevMm: 3,
    manualFastSpeedXYMmSec: 50,
    manualFastSpeedZMmSec: 30,
    manualSlowSpeedMmSec: 5,
    refSearchSpeedMmSec: 15,
    refRetractSpeedMmSec: 2,
    shortestRampMs: 200,
    refSwitchEnd: {
      x: 'negative',
      y: 'positive',
      z: 'negative',
    },
    refDriveOrder: 'Z-X-Y',
    refPositionMm: {
      x: 0,
      y: 598,
      z: 0,
    },
  },
  gcode: {
    startGcode: {
      route: ['G21', 'G90'],
    },
    endGcode: {
      route: ['M05'],
    },
  },
  materials: {
    overrides: {
      'birch-plywood': {
        targetChipLoadMm: 0.032, recommendedRpmMin: 18000, recommendedRpmMax: 22000, recommendedRpm: 20000, maxDepthPerPassMm: 3.0, plungeRatio: 0.35, recommendedStepoverPct: 40,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'basswood-plywood-5mm': {
        targetChipLoadMm: 0.032, recommendedRpmMin: 18000, recommendedRpmMax: 22000, recommendedRpm: 20000, maxDepthPerPassMm: 3.0, plungeRatio: 0.35, recommendedStepoverPct: 40,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      mdf: {
        targetChipLoadMm: 0.035, recommendedRpmMin: 20000, recommendedRpmMax: 24000, recommendedRpm: 22000, maxDepthPerPassMm: 4.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'soft-pine': {
        targetChipLoadMm: 0.035, recommendedRpmMin: 20000, recommendedRpmMax: 24000, recommendedRpm: 22000, maxDepthPerPassMm: 4.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'white-oak': {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      walnut: {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      bamboo: {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'maple-light-wood': {
        targetChipLoadMm: 0.028, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'tooling-board': {
        targetChipLoadMm: 0.036, recommendedRpmMin: 16000, recommendedRpmMax: 20000, recommendedRpm: 18000, maxDepthPerPassMm: 3.5, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'cast-acrylic': {
        targetChipLoadMm: 0.056, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 16000, maxDepthPerPassMm: 2.0, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'abs-engraving-plastic': {
        targetChipLoadMm: 0.065, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 15000, maxDepthPerPassMm: 0.8, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      hdpe: {
        targetChipLoadMm: 0.06, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 15000, maxDepthPerPassMm: 2.5, plungeRatio: 0.35, recommendedStepoverPct: 40,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'pvc-foam': {
        targetChipLoadMm: 0.065, recommendedRpmMin: 15000, recommendedRpmMax: 17000, recommendedRpm: 15000, maxDepthPerPassMm: 3.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, isLaserUnsafe: true, drawFeedMmMin: 0,
      },
      'aluminum-6061': {
        targetChipLoadMm: 0.04, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.2, plungeRatio: 0.2, recommendedStepoverPct: 25,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'brass-c360': {
        targetChipLoadMm: 0.035, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.15, plungeRatio: 0.2, recommendedStepoverPct: 25,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'stainless-304-bare': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 20,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'coated-metal': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 12000, recommendedRpmMax: 15000, recommendedRpm: 13500, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 20,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'corrugated-cardboard': {
        targetChipLoadMm: 0.09, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 4.0, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'black-cardstock-250g': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'veg-tanned-leather': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 2.0, plungeRatio: 0.4, recommendedStepoverPct: 45,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'felt-2mm': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 2.0, plungeRatio: 0.45, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'cork-sheet': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 3.0, plungeRatio: 0.45, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'slate-dark-stone': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.2, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'glass-pretreated': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'ceramic-tile': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'kraft-paper': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'denim-canvas': {
        targetChipLoadMm: 0.08, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.5, recommendedStepoverPct: 50,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'rubber-stamp': {
        targetChipLoadMm: 0.04, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.5, plungeRatio: 0.3, recommendedStepoverPct: 35,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
      'granite-marble': {
        targetChipLoadMm: 0.02, recommendedRpmMin: 15000, recommendedRpmMax: 18000, recommendedRpm: 15000, maxDepthPerPassMm: 0.1, plungeRatio: 0.2, recommendedStepoverPct: 30,
        laserCutFeedMmMin: 0, laserCutPowerPct: 0, laserCutPasses: 0, laserEngraveFeedMmMin: 0, laserEngravePowerPct: 0, drawFeedMmMin: 0,
      },
    },
  },
};
