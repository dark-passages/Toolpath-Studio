import { calculateLaserSettings } from './laserCalculator';
import type {
  FeedsCalculationResult,
  LaserEngraveStyle,
  LaserTask,
  MachineProfile,
  MaterialPreset,
  OperationMode,
  ToolBit,
} from '../types/cnc';

/**
 * Maps Makita RT0700 RPM to the router's physical speed dial (1–6).
 * Matches the original Gordix Parameters Guide thresholds.
 */
export function getMakitaDial(rpm: number): number {
  if (rpm < 11000) return 1;
  if (rpm < 14500) return 2;
  if (rpm < 19500) return 3;
  if (rpm < 24500) return 4;
  if (rpm < 28500) return 5;
  return 6;
}

export function getMakitaDialRangeLabel(minRpm: number, maxRpm: number): string {
  const minDial = getMakitaDial(minRpm);
  const maxDial = getMakitaDial(maxRpm);
  return minDial === maxDial ? `${minDial}` : `${minDial}–${maxDial}`;
}

export function calculateFeedsAndSpeeds(params: {
  operation: OperationMode;
  material: MaterialPreset;
  tool: ToolBit;
  rpm: number;
  machine: MachineProfile;
  stockThicknessMm?: number;
  laserPowerPct?: number;
  laserTask?: LaserTask;
  laserEngraveStyle?: LaserEngraveStyle;
}): FeedsCalculationResult {
  const {
    operation,
    material,
    tool,
    rpm,
    machine,
    stockThicknessMm,
    laserPowerPct,
    laserTask,
    laserEngraveStyle = 'medium',
  } = params;
  const notes: string[] = [];

  if (operation === 'laser') {
    const requestedTask: LaserTask = laserTask ?? 'engrave';
    const task: LaserTask =
      requestedTask === 'cut' && material.laserCutPowerPct === 0 && material.laserEngravePowerPct > 0
        ? 'engrave'
        : requestedTask;
    const thicknessMm = stockThicknessMm ?? material.defaultThicknessMm;
    const laserRes = calculateLaserSettings({
      material,
      task,
      thicknessMm,
      powerPct: laserPowerPct,
      engraveStyle: laserEngraveStyle,
      machine,
    });
    const isUnsupported = laserRes.isUnsupported;
    const fallbackFeed =
      task === 'engrave'
        ? material.laserEngraveFeedMmMin || material.laserCutFeedMmMin || 1200
        : material.laserCutFeedMmMin || material.laserEngraveFeedMmMin || 300;
    const rawFeed = isUnsupported ? fallbackFeed : laserRes.feedRateMmMin;
    const effectiveFeed = Math.min(Math.max(rawFeed, 60), machine.maxFeedXY);
    const isClamped = rawFeed > machine.maxFeedXY;
    notes.push(laserRes.note);
    if (!isUnsupported && task === 'engrave' && material.laserCutPowerPct > 0) {
      notes.push(
        `Cut baseline (${material.laserCutRefThicknessMm ?? 3} mm): ${material.laserCutPowerPct}% power at ${material.laserCutFeedMmMin} mm/min (${material.laserCutPasses}p).`
      );
    } else if (!isUnsupported && task === 'cut' && material.laserEngravePowerPct > 0) {
      notes.push(
        `Engrave baseline: ${material.laserEngravePowerPct}% power at ${material.laserEngraveFeedMmMin} mm/min.`
      );
    }
    return {
      rawCalculatedFeedMmMin: rawFeed,
      effectiveFeedMmMin: effectiveFeed,
      isSpeedClamped: isClamped,
      clampReason: isClamped
        ? `Exceeds ${machine.name} XY hardware ceiling of ${machine.maxFeedXY.toLocaleString()} mm/min.`
        : undefined,
      recommendedPlungeMmMin: machine.maxFeedZ,
      recommendedStepdownMm: 0,
      recommendedLaserPasses: isUnsupported ? undefined : laserRes.passes,
      recommendedLaserPowerPct: isUnsupported ? undefined : laserRes.recommendedPowerPct,
      recommendedLaserAirAssist: isUnsupported ? undefined : laserRes.recommendedAirAssist,
      surfaceSpeedMMin: 0,
      effectiveChipLoadMm: 0,
      targetChipLoadMm: 0,
      status: isUnsupported ? 'caution' : isClamped ? 'clamped' : 'optimal',
      notes,
    };
  }

  if (operation === 'draw') {
    const rawFeed = material.drawFeedMmMin || 1400;
    const effectiveFeed = Math.min(rawFeed, machine.maxFeedXY);
    const isClamped = rawFeed > machine.maxFeedXY;
    notes.push('Pen plotting skips spindle RPM; keep Z lift between 3–5 mm for rapid corner transitions.');
    return {
      rawCalculatedFeedMmMin: rawFeed,
      effectiveFeedMmMin: effectiveFeed,
      isSpeedClamped: isClamped,
      clampReason: isClamped
        ? `Clamped to ${machine.maxFeedXY.toLocaleString()} mm/min machine XY maximum.`
        : undefined,
      recommendedPlungeMmMin: Math.min(500, machine.maxFeedZ),
      recommendedStepdownMm: 0,
      surfaceSpeedMMin: 0,
      effectiveChipLoadMm: 0,
      targetChipLoadMm: 0,
      status: isClamped ? 'clamped' : 'optimal',
      notes,
    };
  }

  // Milling / routing physics: Feed = RPM * flutes * chipLoad * cutterTypeFactor
  const safeFlutes = Math.max(1, tool.flutes);
  const safeRpm = Math.max(6000, rpm);
  const makitaDial = getMakitaDial(safeRpm);
  const minRpmFloor = material.category === 'metal' ? 12000 : 15000;
  const minDialFloor = material.category === 'metal' ? 2 : 3;

  const cutterFeedFactor =
    tool.kind === 'endmill'
      ? tool.cutterType === 'straight'
        ? 0.9
        : tool.cutterType === 'upcut'
        ? 1.05
        : 1.0
      : 1.0;
  const cutterDocFactor = tool.kind === 'endmill' && tool.cutterType === 'straight' ? 0.9 : 1.0;

  const targetChipLoad = Number((material.targetChipLoadMm * tool.chipLoadScale).toFixed(4));
  const rawCalculatedFeed = Math.round(safeRpm * safeFlutes * targetChipLoad * cutterFeedFactor);
  const isSpeedClamped = rawCalculatedFeed > machine.maxFeedXY;
  const effectiveFeed = Math.min(rawCalculatedFeed, machine.maxFeedXY);

  const effectiveChipLoad = Number((effectiveFeed / (safeRpm * safeFlutes)).toFixed(4));
  const recommendedPlunge = Math.min(
    Math.max(Math.round(effectiveFeed * material.plungeRatio), 60),
    machine.maxFeedZ
  );
  const surfaceSpeedMMin = Number(((Math.PI * tool.diameterMm * safeRpm) / 1000).toFixed(1));

  // Cap DOC to match original Gordix guidelines (0.3 mm soft metals, 4.0 mm non-metals)
  const docCap = material.category === 'metal' ? 0.3 : 4.0;
  const diameterFactor = tool.diameterMm > 4.5 ? 0.85 : 1.0;
  const recommendedStepdown = Math.min(
    docCap,
    Math.max(0.1, Number((material.maxDepthPerPassMm * diameterFactor * cutterDocFactor).toFixed(2))),
    machine.maxZTravel
  );

  let suggestedLowerRpm: number | undefined;
  let rpmWarning: string | undefined;
  let status: 'optimal' | 'clamped' | 'caution' = 'optimal';

  if (safeRpm < minRpmFloor) {
    status = 'caution';
    rpmWarning = `Makita RT0700 warning: keep speed at Dial ${minDialFloor}+ (≥${minRpmFloor.toLocaleString()} RPM) for ${material.name}. Prolonged low-speed operation can overload the motor.`;
    notes.push(rpmWarning);
  }

  if (isSpeedClamped) {
    if (status === 'optimal') status = 'clamped';
    const idealRpm = Math.round(machine.maxFeedXY / (safeFlutes * targetChipLoad * cutterFeedFactor) / 500) * 500;
    suggestedLowerRpm = Math.max(minRpmFloor, material.recommendedRpmMin, idealRpm);
    if (suggestedLowerRpm < safeRpm) {
      notes.push(
        `Lowering router RPM toward ${suggestedLowerRpm.toLocaleString()} RPM (Dial ${getMakitaDial(suggestedLowerRpm)}) or using a 1-flute bit keeps chip load ideal for a cleaner finish.`
      );
    } else if (!rpmWarning) {
      notes.push(`Feed capped at ${machine.maxFeedXY.toLocaleString()} mm/min — balanced for ${material.name}.`);
    }
  } else if (effectiveChipLoad < targetChipLoad * 0.65) {
    status = 'caution';
    notes.push('Chip load is low — bit may rub instead of slicing cleanly.');
  } else if (!rpmWarning) {
    notes.push(`Balanced feed rate ready for ${material.name} (Makita Dial ${makitaDial}).`);
  }

  if (material.category === 'metal') {
    notes.push('Soft metal on rail-free belt drive: keep stepdown 0.1–0.3 mm, clear chips with air, and stay at Dial 2+.');
  } else if (tool.kind === 'vbit') {
    notes.push('V-bit surface speed uses outer shoulder diameter; effective cutting speed near the tip is much lower.');
  } else if (tool.kind === 'ballnose') {
    notes.push('Round ball-nose tip cuts slower near the center; shallower passes improve curved surface finish.');
  } else if (tool.kind === 'endmill' && tool.cutterType) {
    if (tool.cutterType === 'downcut') {
      notes.push('Down-cut presses chips down, protecting the surface from tear-out.');
    } else if (tool.cutterType === 'upcut') {
      notes.push('Up-cut lifts chips out, running cool and clear of sticking.');
    } else {
      notes.push('Straight bits exert no up or down force (feed and DOC reduced 10%).');
    }
  }

  return {
    rawCalculatedFeedMmMin: rawCalculatedFeed,
    effectiveFeedMmMin: effectiveFeed,
    isSpeedClamped,
    clampReason: isSpeedClamped
      ? `Capped from ${rawCalculatedFeed.toLocaleString()} to ${machine.maxFeedXY.toLocaleString()} mm/min (${machine.name} max XY speed).`
      : undefined,
    recommendedPlungeMmMin: recommendedPlunge,
    suggestedLowerRpm,
    recommendedStepdownMm: recommendedStepdown,
    surfaceSpeedMMin,
    effectiveChipLoadMm: effectiveChipLoad,
    targetChipLoadMm: targetChipLoad,
    makitaDial,
    rpmWarning,
    status,
    notes,
  };
}
