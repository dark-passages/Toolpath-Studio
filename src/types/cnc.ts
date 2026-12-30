export type OperationMode = 'route' | 'laser' | 'draw';
export type UiMode = 'beginner' | 'advanced';
export type AppTab = 'workspace' | 'table' | 'materials' | 'diagnostics' | 'updates' | 'changelog';
export type CutSide = 'outside' | 'inside' | 'on' | 'pocket' | 'center';
export type ViewProjection = '2d' | 'iso';
export type LaserTask = 'cut' | 'engrave';
export type LaserEngraveStyle = 'light' | 'medium' | 'deep';

export interface Point2D {
  x: number;
  y: number;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface DeviceGCodeConfig {
  /** Startup G-code lines emitted before the job toolpath (per operation) */
  startGcode: Partial<Record<OperationMode, string[]>>;
  /** End G-code lines emitted after the job toolpath (per operation) */
  endGcode: Partial<Record<OperationMode, string[]>>;
}

export interface PenHolderConfig {
  /** Barrel reference wall Y-offset relative to spindle/datum axis (mm) */
  baseYOffsetMm: number;
  defaultDiameterMm: number;
  minDiameterMm: number;
  maxDiameterMm: number;
}

export type LaserSourceType = 'diode' | 'co2' | 'fiber';

export type DeviceMaterialOverride = Partial<
  Pick<
    MaterialPreset,
    | 'description'
    | 'defaultThicknessMm'
    | 'targetChipLoadMm'
    | 'recommendedRpmMin'
    | 'recommendedRpmMax'
    | 'recommendedRpm'
    | 'maxDepthPerPassMm'
    | 'plungeRatio'
    | 'recommendedStepoverPct'
    | 'recommendedToolDiameterMm'
    | 'recommendedFlutes'
    | 'recommendedCutterType'
    | 'laserCutFeedMmMin'
    | 'laserCutPowerPct'
    | 'laserCutPasses'
    | 'laserCutRefThicknessMm'
    | 'laserAirAssist'
    | 'laserEngraveFeedMmMin'
    | 'laserEngravePowerPct'
    | 'laserEngraveAirAssist'
    | 'isLaserUnsafe'
    | 'drawFeedMmMin'
  >
>;

export interface DeviceMaterialsConfig {
  /** Per-material overrides keyed by built-in material id */
  overrides?: Record<string, DeviceMaterialOverride>;
  /** Additional machine-specific material presets */
  extraPresets?: MaterialPreset[];
  /** Built-in material ids to exclude for this machine */
  excludeIds?: string[];
}

export interface DeviceKinematicsConfig {
  /** Stepper motor steps per revolution */
  axisResolutionStepsPerRev: number;
  /** Stepping mode (e.g., Half stepping mode) */
  steppingMode: string;
  /** Linear travel distance per revolution (mm/rev) */
  distancePerRevMm: number;
  /** Fast manual jog speeds (mm/s) */
  manualFastSpeedXYMmSec: number;
  manualFastSpeedZMmSec: number;
  /** Slow manual jog speed (mm/s) */
  manualSlowSpeedMmSec: number;
  /** Homing / reference drive search speed (mm/s) */
  refSearchSpeedMmSec: number;
  /** Homing / reference drive retract speed (mm/s) */
  refRetractSpeedMmSec: number;
  /** Shortest acceleration ramp / slope (ms) */
  shortestRampMs: number;
  /** End-stop reference switch side per axis */
  refSwitchEnd: {
    x: 'negative' | 'positive';
    y: 'negative' | 'positive';
    z: 'negative' | 'positive';
  };
  /** Homing / reference drive axis sequence (e.g., 'Z-X-Y') */
  refDriveOrder: string;
  /** Machine reference position coordinates after homing (mm) */
  refPositionMm: {
    x: number;
    y: number;
    z: number;
  };
}

export type BedOrigin =
  | 'center'
  | 'bottom-left'
  | 'bottom-right'
  | 'top-left'
  | 'top-right';

export interface MachineProfile {
  id: string;
  name: string;
  manufacturer?: string;
  description?: string;
  /** Supported operations for this device (e.g., CNC route, laser, pen plot) */
  capabilities: OperationMode[];
  /** Whether the machine uses a configurable cable/anchor table (Gordix-specific) */
  supportsTableConfigurator?: boolean;
  /** Machine bed coordinate origin (0,0 location); defaults to 'center' */
  origin?: BedOrigin;
  /** Physical bed / work envelope limits (mm) */
  workAreaX: number;
  workAreaY: number;
  maxZTravel: number;
  /** Motion & feed limits (mm/min) */
  maxFeedXY: number;
  maxFeedZ: number;
  rapidRateXY: number;
  /** Hardware specs */
  statedAccuracyMm: number;
  safeZDefault: number;
  /** Optional cap on positive safe Z retract height (mm); defaults to maxZTravel */
  maxSafeZMm?: number;
  routerBodyDiameterMm: number;
  laserMaxPowerW: number;
  laserType?: LaserSourceType;
  /** Whether the machine supports GRBL M4 dynamic laser power mode; defaults to true */
  supportsDynamicLaser?: boolean;
  /** Optional locked laser power percentage (e.g., 100 for fixed-power Gordix laser) */
  fixedLaserPowerPct?: number;
  /** Optional physical pen holder offset geometry */
  penHolder?: PenHolderConfig;
  /** Optional stepper, jog, ramp, and homing parameters from manufacturer datasheet */
  kinematics?: DeviceKinematicsConfig;
  /** Device-specific startup and end G-code sequences per operation mode */
  gcode: DeviceGCodeConfig;
  /** Device-specific recommended material feeds, depths, passes, and power levels */
  materials?: DeviceMaterialsConfig;
}

export type MaterialCategory = 'wood' | 'plastic' | 'metal' | 'craft';

export type CutterType = 'upcut' | 'downcut' | 'straight';

export interface MaterialPreset {
  id: string;
  name: string;
  category: MaterialCategory;
  description: string;
  isCustom?: boolean;
  defaultThicknessMm: number;
  // Recommended milling parameters (chip load per tooth in mm for ~3.175mm baseline)
  targetChipLoadMm: number;
  recommendedRpmMin: number;
  recommendedRpmMax: number;
  recommendedRpm: number;
  maxDepthPerPassMm: number;
  plungeRatio: number; // e.g., 0.35 of feed rate
  recommendedStepoverPct: number;
  recommendedToolDiameterMm?: number;
  recommendedFlutes?: number;
  recommendedCutterType?: CutterType;
  // Recommended laser parameters (10W 450nm diode)
  laserCutFeedMmMin: number;
  laserCutPowerPct: number;
  laserCutPasses: number;
  laserCutRefThicknessMm?: number;
  laserAirAssist?: boolean;
  laserEngraveFeedMmMin: number;
  laserEngravePowerPct: number;
  laserEngraveAirAssist?: 'off' | 'low' | 'on' | 'none';
  isLaserUnsafe?: boolean;
  // Drawing parameter
  drawFeedMmMin: number;
}

export type ToolKind = 'endmill' | 'ballnose' | 'vbit' | 'laser' | 'pen';

export interface ToolBit {
  id: string;
  name: string;
  kind: ToolKind;
  diameterMm: number;
  flutes: number;
  cutterType?: CutterType;
  angleDeg?: number; // for V-bit
  fluteLengthMm: number;
  chipLoadScale: number; // relative factor to 3.175mm baseline
  notes: string;
  isCustom?: boolean;
}

export interface ParsedSvgPath {
  id: string;
  sourceTag: string;
  sourceId?: string;
  label: string;
  points: Point2D[];
  isClosed: boolean;
  lengthMm: number;
  bounds: BoundingBox;
  included: boolean;
  strokeColor?: string;
  fillColor?: string;
  hasFill: boolean;
  groupId?: string;
  groupName?: string;
  overrideCutSide?: CutSide;
  overrideTotalDepthMm?: number;
  overrideDepthPerPassMm?: number;
  overrideFeedRateMmMin?: number;
  overrideEnableTabs?: boolean;
  overrideTabCount?: number;
  overrideTabWidthMm?: number;
  overrideTabHeightMm?: number;
  overrideTabOffsetMm?: number;
  overrideRampEntry?: boolean;
  overrideLaserTask?: LaserTask;
  overrideLaserEngraveStyle?: LaserEngraveStyle;
  overrideLaserPowerPct?: number;
  overrideLaserPasses?: number;
  overrideLaserColorPowerMap?: boolean;
  overrideHatchFill?: boolean;
  overrideHatchSpacingMm?: number;
  overrideHatchAngleDeg?: number;
  overrideHatchLaserPowerPct?: number;
  overrideHatchPenS?: number;
  overrideDrawOutline?: boolean;
  overrideDrawGrayscale?: boolean;
  overrideDrawGrayscaleMinS?: number;
  overrideDrawGrayscaleMaxS?: number;
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export type DiagnosticCode =
  | 'UNSUPPORTED_TEXT'
  | 'EMBEDDED_RASTER'
  | 'UNSUPPORTED_EFFECT'
  | 'OPEN_PROFILE_PATH'
  | 'OUT_OF_BED'
  | 'OUT_OF_STOCK'
  | 'DEGENERATE_PATH'
  | 'DENSE_NODES'
  | 'DUPLICATE_PATH'
  | 'MISSING_VIEWBOX'
  | 'TINY_FEATURE'
  | 'SPEED_CLAMPED'
  | 'DEPTH_EXCEEDS_Z';

export type DiagnosticFixType =
  | 'REMOVE_ELEMENT'
  | 'SWITCH_TO_ON_PATH'
  | 'CLOSE_CONTOUR'
  | 'SCALE_TO_STOCK'
  | 'SIMPLIFY_PATH'
  | 'REMOVE_DUPLICATE'
  | 'CLAMP_DEPTH';

export interface DiagnosticIssue {
  id: string;
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  title: string;
  message: string;
  suggestion: string;
  pathId?: string;
  elementTag?: string;
  fixType?: DiagnosticFixType;
  fixLabel?: string;
}

export interface ParsedSvgDocument {
  fileName: string;
  rawSvg: string;
  widthMm: number;
  heightMm: number;
  hasViewBox: boolean;
  unitSource: string;
  paths: ParsedSvgPath[];
  diagnostics: DiagnosticIssue[];
  bounds: BoundingBox | null;
}

export interface ImportedDrawing {
  id: string;
  doc: ParsedSvgDocument;
  scalePct: number;
  scaleYPct?: number;
  lockAspectRatio?: boolean;
  offsetXMm: number;
  offsetYMm: number;
  visible: boolean;
}

export interface ToolpathSettings {
  operation: OperationMode;
  materialId: string;
  toolId: string;
  // Stock dimensions (mm)
  stockWidthMm: number;
  stockHeightMm: number;
  stockThicknessMm: number;
  originOffsetX: number;
  originOffsetY: number;
  // Shared motion
  feedRateMmMin: number;
  plungeRateMmMin: number;
  rapidRateMmMin: number;
  safeZMm: number;
  // Milling
  cutSide: CutSide;
  totalDepthMm: number;
  depthPerPassMm: number;
  spindleRpm: number;
  stepoverPct: number;
  enableTabs: boolean;
  tabCount: number;
  tabWidthMm: number;
  tabHeightMm: number;
  tabOffsetMm?: number;
  rampEntry: boolean;
  // Laser
  laserTask: LaserTask;
  laserEngraveStyle: LaserEngraveStyle;
  laserPowerPct: number;
  laserPasses: number;
  laserAirAssist: boolean;
  laserColorPowerMap: boolean;
  laserDynamicPower: boolean;
  // Draw / Plotter
  penDiameterMm: number;
  penTipWidthMm?: number;
  penDownZMm: number;
  penLiftZMm: number;
  drawColorFilter: string | null;
  hatchFill: boolean;
  hatchSpacingMm: number;
  hatchAngleDeg: number;
  hatchLaserPowerPct?: number;
  hatchPenS?: number;
  drawOutline: boolean;
  drawGrayscale: boolean;
  drawGrayscaleMinS: number;
  drawGrayscaleMaxS: number;
  // Advanced G-code
  includeHeaderComments: boolean;
  returnHomeOnFinish: boolean;
  decimalPlaces: number;
}

export interface FeedsCalculationResult {
  rawCalculatedFeedMmMin: number;
  effectiveFeedMmMin: number;
  isSpeedClamped: boolean;
  clampReason?: string;
  recommendedPlungeMmMin: number;
  suggestedLowerRpm?: number;
  recommendedStepdownMm: number;
  recommendedLaserPasses?: number;
  recommendedLaserPowerPct?: number;
  recommendedLaserAirAssist?: 'off' | 'low' | 'on' | 'none';
  surfaceSpeedMMin: number;
  effectiveChipLoadMm: number;
  targetChipLoadMm: number;
  makitaDial?: number;
  rpmWarning?: string;
  status: 'optimal' | 'clamped' | 'caution';
  notes: string[];
}

export type SegmentType = 'rapid' | 'cut' | 'plunge' | 'retract' | 'tab';

export interface GCodeSegment {
  index: number;
  lineNumber: number;
  type: SegmentType;
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  feedMmMin: number;
  spindleOrPower: number; // RPM or laser S value
  passIndex: number;
  pathId?: string;
  lengthMm: number;
  durationSec: number;
  cumulativeTimeSec: number;
  wasClamped: boolean;
}

export interface ImageReliefAnalysis {
  activeToolDiameterMm: number;
  activeToolKind: ToolKind;
  carveMode: 'full' | 'rough' | 'finish';
  roughedWithBitMm?: number;
  stockToLeaveMm?: number;
  blockedAreaPct: number;
  maxBlockedMm: number;
  avgBlockedMm: number;
  reachableDetailPct: number;
  needsSmallerBit: boolean;
  suggestedBitDiameterMm?: number;
  suggestedBitKind?: 'ballnose' | 'vbit';
  restSkippedPct?: number;
  restSpanCount?: number;
  roughStepoverMm?: number;
  roughRowCount?: number;
  totalRowCount?: number;
  roughPerimeterLoops?: number;
  finishStepoverMm?: number;
  finishRowCount?: number;
  finishPerimeterLoops?: number;
  fullStepoverMm?: number;
  fullRowCount?: number;
  fullPerimeterLoops?: number;
}

export interface GeneratedGCodeResult {
  gcode: string;
  lines: string[];
  segments: GCodeSegment[];
  totalDurationSec: number;
  totalCutDistanceMm: number;
  totalRapidDistanceMm: number;
  maxFeedUsedMmMin: number;
  maxDepthMm: number;
  passCount: number;
  clampedMoveCount: number;
  bounds: BoundingBox | null;
  reliefAnalysis?: ImageReliefAnalysis;
}

export interface TableProfile {
  id: string;
  name: string;
  northMm: number; // NW -> NE
  southMm: number; // SW -> SE
  eastMm: number; // SE -> NE
  westMm: number; // SW -> NW
  diagNwSeMm: number; // Single measured diagonal: NW -> SE (TABLE{n}D)
  diagNeSwMm?: number; // Legacy optional; auto-computed from quad geometry
  scaleX?: number; // X axis calibration multiplier (TABLE{n}X, default 1.0000)
  scaleY?: number; // Y axis calibration multiplier (TABLE{n}Y, default 1.0000)
  anchorClearanceMm: number; // Belt / anchor base setback per side
}
