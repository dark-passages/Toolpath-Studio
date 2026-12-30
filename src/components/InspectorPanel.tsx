import { useState } from 'react';
import {
  AlertTriangle,
  AlignCenter,
  Calculator,
  Check,
  Contrast,
  Copy,
  Download,
  Flame,
  Gauge,
  Grid3x3,
  Image as ImageIcon,
  Lock,
  MousePointerClick,
  PenTool,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Square,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useI18n } from '../i18n/LanguageContext';
import type {
  CutSide,
  FeedsCalculationResult,
  GeneratedGCodeResult,
  LaserEngraveStyle,
  LaserTask,
  MachineProfile,
  MaterialPreset,
  ParsedSvgPath,
  ToolBit,
  ToolpathSettings,
} from '../types/cnc';
import { getDitherOptionsForOp, type ImageLayerState } from '../utils/imageDither';
import { getEffectiveRadiusAtDepth } from '../utils/reliefGouge';
import { NumericInput } from './NumericInput';
import {
  calculateLaserSettings,
  formatLaserAirAssistLabel,
  getColorLaserPowerPct,
  getColorPenS,
  LASER_COLOR_SWATCH_LEGEND,
  LASER_ENGRAVE_STYLES,
} from '../utils/laserCalculator';
import { EndmillBitIcon } from './EndmillBitIcon';
import {
  elementDisplayToInternalOffset,
  elementInternalToDisplayOffset,
  getElementDisplayOffsetBounds,
  getMachineOrigin,
  getOriginLabel,
  isCornerOrigin,
} from '../utils/bedOrigin';

export type PathOverridePatch = Partial<
  Pick<
    ParsedSvgPath,
    | 'overrideCutSide'
    | 'overrideTotalDepthMm'
    | 'overrideDepthPerPassMm'
    | 'overrideFeedRateMmMin'
    | 'overrideEnableTabs'
    | 'overrideTabCount'
    | 'overrideTabWidthMm'
    | 'overrideTabHeightMm'
    | 'overrideTabOffsetMm'
    | 'overrideRampEntry'
    | 'overrideLaserTask'
    | 'overrideLaserEngraveStyle'
    | 'overrideLaserPowerPct'
    | 'overrideLaserPasses'
    | 'overrideLaserColorPowerMap'
    | 'overrideHatchFill'
    | 'overrideHatchSpacingMm'
    | 'overrideHatchAngleDeg'
    | 'overrideHatchLaserPowerPct'
    | 'overrideHatchPenS'
    | 'overrideDrawOutline'
    | 'overrideDrawGrayscale'
    | 'overrideDrawGrayscaleMinS'
    | 'overrideDrawGrayscaleMaxS'
  >
>;

interface InspectorPanelProps {
  activeSubTab?: 'setup' | 'gcode';
  onSubTabChange?: (tab: 'setup' | 'gcode') => void;
  settings: ToolpathSettings;
  activeMaterial?: MaterialPreset;
  activeTool?: ToolBit;
  allTools?: ToolBit[];
  feedsCalc?: FeedsCalculationResult;
  selectedPaths: ParsedSvgPath[];
  onUpdateSelectedPaths: (patch: PathOverridePatch) => void;
  onClearSelection: () => void;
  machine: MachineProfile;
  toolpath: GeneratedGCodeResult;
  imageLayer?: ImageLayerState | null;
  isImageSelected?: boolean;
  imageSizeMm?: { widthMm: number; heightMm: number } | null;
  onUpdateImageLayer?: (patch: Partial<ImageLayerState>) => void;
  onRemoveImageLayer?: () => void;
  onCenterImageOnVector?: () => void;
  onUpdateSettings?: (patch: Partial<ToolpathSettings>) => void;
  onExportGCode?: () => void;
  onRegenerateToolpaths?: () => void;
  isCalculating?: boolean;
}

function getSharedValue<T>(items: ParsedSvgPath[], getter: (p: ParsedSvgPath) => T): T | 'mixed' | undefined {
  if (items.length === 0) return undefined;
  const first = getter(items[0]);
  for (let i = 1; i < items.length; i++) {
    if (getter(items[i]) !== first) return 'mixed';
  }
  return first;
}

export function InspectorPanel({
  activeSubTab,
  onSubTabChange,
  settings,
  activeMaterial,
  activeTool,
  allTools = [],
  feedsCalc,
  selectedPaths,
  onUpdateSelectedPaths,
  onClearSelection,
  machine,
  toolpath,
  imageLayer = null,
  isImageSelected = false,
  imageSizeMm = null,
  onUpdateImageLayer,
  onRemoveImageLayer,
  onCenterImageOnVector,
  onUpdateSettings,
  onExportGCode,
  onRegenerateToolpaths,
  isCalculating = false,
}: InspectorPanelProps) {
  const { t } = useI18n();
  const [internalSubTab, setInternalSubTab] = useState<'setup' | 'gcode'>('setup');
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = onSubTabChange ?? setInternalSubTab;
  const [copied, setCopied] = useState(false);

  const handleCopyGCode = async () => {
    try {
      await navigator.clipboard.writeText(toolpath.gcode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  // Shared override values across current multi-selection
  const selCutSide = getSharedValue(selectedPaths, (p) => p.overrideCutSide);
  const selDepth = getSharedValue(selectedPaths, (p) => p.overrideTotalDepthMm);
  const selStepdown = getSharedValue(selectedPaths, (p) => p.overrideDepthPerPassMm);
  const selFeed = getSharedValue(selectedPaths, (p) => p.overrideFeedRateMmMin);
  const selTabs = getSharedValue(selectedPaths, (p) => p.overrideEnableTabs);
  const selTabCount = getSharedValue(selectedPaths, (p) => p.overrideTabCount);
  const selTabWidth = getSharedValue(selectedPaths, (p) => p.overrideTabWidthMm);
  const selTabHeight = getSharedValue(selectedPaths, (p) => p.overrideTabHeightMm);
  const selTabOffset = getSharedValue(selectedPaths, (p) => p.overrideTabOffsetMm);
  const selRampEntry = getSharedValue(selectedPaths, (p) => p.overrideRampEntry);
  const selLaserTask = getSharedValue(selectedPaths, (p) => p.overrideLaserTask);
  const selLaserStyle = getSharedValue(selectedPaths, (p) => p.overrideLaserEngraveStyle);
  const selLaserPower = getSharedValue(selectedPaths, (p) => p.overrideLaserPowerPct);
  const selLaserPasses = getSharedValue(selectedPaths, (p) => p.overrideLaserPasses);
  const selLaserColorMap = getSharedValue(selectedPaths, (p) => p.overrideLaserColorPowerMap);
  const selHatch = getSharedValue(selectedPaths, (p) => p.overrideHatchFill);
  const selHatchSpacing = getSharedValue(selectedPaths, (p) => p.overrideHatchSpacingMm);
  const selHatchAngle = getSharedValue(selectedPaths, (p) => p.overrideHatchAngleDeg);
  const selHatchLaserPower = getSharedValue(selectedPaths, (p) => p.overrideHatchLaserPowerPct);
  const selHatchPenS = getSharedValue(selectedPaths, (p) => p.overrideHatchPenS);
  const selDrawOutline = getSharedValue(selectedPaths, (p) => p.overrideDrawOutline);
  const selGrayscale = getSharedValue(selectedPaths, (p) => p.overrideDrawGrayscale);
  const selGrayMinS = getSharedValue(selectedPaths, (p) => p.overrideDrawGrayscaleMinS);
  const selGrayMaxS = getSharedValue(selectedPaths, (p) => p.overrideDrawGrayscaleMaxS);

  const effectiveCutSide: CutSide | 'mixed' =
    selCutSide === 'mixed'
      ? 'mixed'
      : selCutSide ?? settings.cutSide;
  const defaultTabsEnabled = selectedPaths.some(
    (p) =>
      p.isClosed &&
      (p.overrideCutSide ?? settings.cutSide) === 'outside' &&
      settings.enableTabs
  );
  const effectiveTabsEnabled =
    selTabs === true || (selTabs === undefined && defaultTabsEnabled);
  const effectiveRampEnabled =
    selRampEntry === true || (selRampEntry === undefined && settings.rampEntry);
  const isM4Unsupported =
    settings.operation === 'laser' && machine.supportsDynamicLaser === false;
  const lockedLaserPowerPct =
    settings.operation === 'laser' ? machine.fixedLaserPowerPct : undefined;
  const isLaserPowerLocked = lockedLaserPowerPct !== undefined;
  const effectiveLaserColorMap =
    !isLaserPowerLocked &&
    (selLaserColorMap === true ||
      (selLaserColorMap === undefined && settings.laserColorPowerMap));
  const effectiveLaserTask: LaserTask =
    selLaserTask === 'mixed'
      ? settings.laserTask
      : selLaserTask ?? settings.laserTask;
  const effectiveLaserStyle: LaserEngraveStyle =
    selLaserStyle === 'mixed'
      ? settings.laserEngraveStyle
      : selLaserStyle ?? settings.laserEngraveStyle;
  const activeLaserPower =
    lockedLaserPowerPct !== undefined
      ? lockedLaserPowerPct
      : typeof selLaserPower === 'number'
      ? selLaserPower
      : settings.laserPowerPct;
  const activeLaserRec =
    settings.operation === 'laser' && activeMaterial
      ? calculateLaserSettings({
          material: activeMaterial,
          task: effectiveLaserTask,
          engraveStyle: effectiveLaserStyle,
          thicknessMm: settings.stockThicknessMm,
          powerPct: activeLaserPower,
          machine,
        })
      : null;
  const effectiveHatchEnabled =
    selHatch === true || (selHatch === undefined && settings.hatchFill);
  const defaultOutline = settings.drawOutline ?? true;
  const effectiveOutlineEnabled =
    selDrawOutline === true || (selDrawOutline === undefined && defaultOutline);
  const activeHatchLaserPower =
    lockedLaserPowerPct !== undefined
      ? lockedLaserPowerPct
      : typeof selHatchLaserPower === 'number'
      ? selHatchLaserPower
      : settings.hatchLaserPowerPct ?? activeLaserPower;
  const effectiveGrayscaleEnabled =
    selGrayscale === true || (selGrayscale === undefined && settings.drawGrayscale);
  const activeGrayMinS =
    typeof selGrayMinS === 'number' ? selGrayMinS : settings.drawGrayscaleMinS;
  const activeGrayMaxS =
    typeof selGrayMaxS === 'number' ? selGrayMaxS : settings.drawGrayscaleMaxS;
  const activePenS =
    effectiveGrayscaleEnabled && selectedPaths.length > 0
      ? getColorPenS(activeGrayMinS, activeGrayMaxS, selectedPaths[0].strokeColor)
      : 255;
  const activeHatchPenS =
    typeof selHatchPenS === 'number'
      ? selHatchPenS
      : settings.hatchPenS ?? activePenS;

  const modeToggleBtnClass = (isOverride: boolean, isEffective: boolean) => {
    if (isOverride || isEffective) return 'bg-amber-500 text-slate-950 font-semibold';
    return 'text-slate-400 hover:text-slate-200 border border-transparent';
  };

  const isVBit = activeTool?.kind === 'vbit';
  const vBitAngleDeg = activeTool?.angleDeg ?? 60;
  const anySelectedClosed = selectedPaths.some((p) => p.isClosed);
  const canSelectedUseTabs = selectedPaths.some((p) => {
    const s = p.overrideCutSide ?? settings.cutSide;
    return !p.isClosed || (s !== 'pocket' && s !== 'center');
  });

  return (
    <aside className="w-[316px] shrink-0 bg-[#161920] border-l border-[#262b36] flex flex-col min-h-0 overflow-hidden">
      {/* Sub-navigation: Job Setup (Selected Path) vs G-Code */}
      <div className="px-3.5 py-2.5 border-b border-[#262b36] flex items-center gap-2 shrink-0">
        <div className="tps-zone-tabs flex items-center gap-1 rounded-md p-0.5 flex-1">
          <button
            type="button"
            onClick={() => setSubTab('setup')}
            className={`flex-1 py-1 text-xs font-medium rounded transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              subTab === 'setup'
                ? 'tps-zone-tabs-active'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            {t.pathSetupTab}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('gcode')}
            className={`flex-1 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              subTab === 'gcode'
                ? 'tps-zone-tabs-active'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {t.gCodeTab} ({toolpath.lines.length})
          </button>
        </div>
      </div>

      {subTab === 'gcode' ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-4 py-2.5 border-b border-[#262b36] flex items-center justify-between text-xs shrink-0">
            <span className="text-slate-400 font-mono tabular-nums">
              {Math.ceil(toolpath.totalDurationSec / 60)} min · {(toolpath.totalCutDistanceMm / 1000).toFixed(2)} m
            </span>
            <button
              type="button"
              onClick={handleCopyGCode}
              className="flex items-center gap-1 text-amber-400 hover:text-amber-300 font-medium"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t.copied : t.copy}
            </button>
          </div>
          <pre className="flex-1 min-h-0 overflow-auto p-3 text-[11px] leading-relaxed font-mono text-slate-300 bg-[#0d0f13]">
            {toolpath.lines.slice(0, 600).map((line, i) => (
              <div
                key={i}
                className={
                  line.startsWith(';') || line.startsWith('(')
                    ? 'text-slate-500'
                    : line.startsWith('G0')
                    ? 'text-sky-400/80'
                    : line.startsWith('M')
                    ? 'text-amber-400'
                    : 'text-slate-200'
                }
              >
                <span className="inline-block w-8 text-slate-600 select-none text-right pr-2 tabular-nums">
                  {i + 1}
                </span>
                {line}
              </div>
            ))}
            {toolpath.lines.length > 600 && (
              <div className="pt-2 text-slate-500 italic">
                … {toolpath.lines.length - 600} {t.moreLinesSuffix}
              </div>
            )}
          </pre>
          {onExportGCode && (
            <div className="shrink-0 p-3 border-t border-[#262b36] bg-[#161920]">
              <button
                type="button"
                onClick={onExportGCode}
                className="w-full px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-md flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                {t.exportGCode}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-3.5">
          {selectedPaths.length > 0 ? (
            <>
            <section
              className={`rounded-lg overflow-hidden ${
                settings.operation === 'laser'
                  ? 'tps-zone-op-laser'
                  : settings.operation === 'draw'
                  ? 'tps-zone-op-draw'
                  : 'tps-zone-op-route'
              }`}
            >
              <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3
                    className={`text-xs font-semibold flex items-center gap-1.5 min-w-0 ${
                      settings.operation === 'laser'
                        ? 'text-rose-400'
                        : settings.operation === 'draw'
                        ? 'text-sky-400'
                        : 'text-amber-400'
                    }`}
                  >
                    {settings.operation === 'laser' ? (
                      <Flame className="w-3.5 h-3.5 shrink-0" />
                    ) : settings.operation === 'draw' ? (
                      <PenTool className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <EndmillBitIcon className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {selectedPaths.length === 1
                        ? selectedPaths[0].label
                        : `${selectedPaths.length} ${t.pathsSelectedSuffix}`}
                    </span>
                  </h3>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={onClearSelection}
                    className="px-2 py-0.5 text-[11px] text-slate-200 hover:text-white rounded border border-[#323846] bg-[#161920] hover:bg-[#1f2430] transition-colors"
                  >
                    {t.done}
                  </button>
                </div>
              </div>

              {selectedPaths.length === 1 && (
                <div
                  className={`px-3 py-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] font-mono tabular-nums text-slate-400 ${
                    settings.operation !== 'draw' ? 'border-b border-[#262b36]' : ''
                  }`}
                >
                  <div>{t.typeLabel}: <span className="text-slate-200">{selectedPaths[0].isClosed ? t.closed : t.open}</span></div>
                  <div>{t.lenLabel}: <span className="text-slate-200">{selectedPaths[0].lengthMm.toFixed(1)} mm</span></div>
                  <div>W: <span className="text-slate-200">{selectedPaths[0].bounds.width.toFixed(1)} mm</span></div>
                  <div>H: <span className="text-slate-200">{selectedPaths[0].bounds.height.toFixed(1)} mm</span></div>
                </div>
              )}

              {settings.operation !== 'draw' && (
              <div className="p-3 space-y-3">
              {settings.operation === 'route' && (
                <div className="space-y-2.5">
                  {anySelectedClosed ? (
                    <div>
                      <span className="block text-[10px] text-slate-400 mb-1">
                        {t.cutSide}{' '}
                        {selCutSide === 'mixed' ? (
                          <span className="text-amber-400">({t.mixed})</span>
                        ) : selCutSide === undefined ? (
                          <span className="text-slate-500">({t.defaultLabel})</span>
                        ) : null}
                      </span>
                      <div
                        className={`grid gap-1 bg-[#161920] border border-[#323846] rounded-md p-0.5 ${
                          isVBit ? 'grid-cols-5' : 'grid-cols-4'
                        }`}
                      >
                        {(
                          (isVBit
                            ? ['outside', 'inside', 'on', 'pocket', 'center']
                            : ['outside', 'inside', 'on', 'pocket']) as CutSide[]
                        ).map((side) => (
                          <button
                            key={side}
                            type="button"
                            onClick={() =>
                              onUpdateSelectedPaths({
                                overrideCutSide: side,
                                ...(side === 'pocket' || side === 'center'
                                  ? { overrideEnableTabs: undefined }
                                  : {}),
                              })
                            }
                            className={`py-1 text-[10px] rounded transition-colors ${modeToggleBtnClass(
                              selCutSide === side,
                              selCutSide === undefined && effectiveCutSide === side
                            )}`}
                          >
                            {side === 'outside'
                              ? t.cutOutside
                              : side === 'inside'
                              ? t.cutInside
                              : side === 'on'
                              ? t.cutOn
                              : side === 'pocket'
                              ? t.cutPocket
                              : t.cutCenter}
                          </button>
                        ))}
                      </div>
                      {isVBit && effectiveCutSide === 'center' && (
                        <p className="text-[10px] text-slate-400 mt-1 leading-snug">
                          {vBitAngleDeg}° V-bit centerline carving: depth adapts to the distance between lines (capped by Depth mm).
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-400">
                      {t.openPathsOnPathHint}
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">
                        {t.depthMm} {selDepth === 'mixed' ? `(${t.mixed})` : ''}
                      </label>
                      <NumericInput
                        min={0.1}
                        max={machine.maxZTravel}
                        decimals={2}
                        placeholder={selDepth === 'mixed' ? t.mixed : undefined}
                        value={selDepth === 'mixed' ? undefined : (selDepth ?? settings.totalDepthMm)}
                        onCommit={(val) => onUpdateSelectedPaths({ overrideTotalDepthMm: val })}
                        className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[10px] text-slate-400">
                          {t.maxPassMm} {selStepdown === 'mixed' ? `(${t.mixed})` : ''}
                        </label>
                        {(() => {
                          const recStep = feedsCalc?.recommendedStepdownMm;
                          if (!recStep || recStep <= 0) return null;
                          const curStep = selStepdown === 'mixed' ? undefined : (selStepdown ?? settings.depthPerPassMm);
                          if (curStep !== undefined && Math.abs(curStep - recStep) < 0.005) return null;
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSelectedPaths({
                                  overrideDepthPerPassMm:
                                    Math.abs(recStep - settings.depthPerPassMm) < 0.005 ? undefined : recStep,
                                })
                              }
                              title={`Reset to recommended ${recStep.toFixed(2)} mm`}
                              aria-label={`Reset max pass depth to recommended ${recStep.toFixed(2)} mm`}
                              className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          );
                        })()}
                      </div>
                      <NumericInput
                        min={0.1}
                        max={15}
                        decimals={2}
                        placeholder={selStepdown === 'mixed' ? t.mixed : undefined}
                        value={selStepdown === 'mixed' ? undefined : (selStepdown ?? settings.depthPerPassMm)}
                        onCommit={(val) => onUpdateSelectedPaths({ overrideDepthPerPassMm: val })}
                        className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                      />
                    </div>
                  </div>
                  {selDepth !== 'mixed' && selStepdown !== 'mixed' && (() => {
                    const effDepth = Math.min(Math.max(selDepth ?? settings.totalDepthMm, 0.1), machine.maxZTravel);
                    const effMaxStep = Math.min(Math.max(selStepdown ?? settings.depthPerPassMm, 0.1), effDepth);
                    const passes = Math.max(1, Math.ceil(effDepth / effMaxStep - 1e-9));
                    const perPass = effDepth / passes;
                    return (
                      <p className="text-[10px] text-slate-400 font-mono tabular-nums -mt-1">
                        {passes} {passes === 1 ? t.passSingular : t.passPlural} × {perPass.toFixed(2)} mm
                      </p>
                    );
                  })()}

                  {canSelectedUseTabs && (
                    <div className="tps-expand-group rounded-md p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] text-slate-300">
                          {t.holdingTabs}{' '}
                          {selTabs === 'mixed' ? (
                            <span className="text-amber-400">({t.mixed})</span>
                          ) : selTabs === undefined ? (
                            <span className="text-slate-500">({t.defaultLabel})</span>
                          ) : null}
                        </label>
                        <div className="flex items-center gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => onUpdateSelectedPaths({ overrideEnableTabs: true })}
                            className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                              selTabs === true,
                              selTabs === undefined && effectiveTabsEnabled
                            )}`}
                          >
                            {t.on}
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateSelectedPaths({ overrideEnableTabs: false })}
                            className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                              selTabs === false,
                              selTabs === undefined && !effectiveTabsEnabled
                            )}`}
                          >
                            {t.off}
                          </button>
                        </div>
                      </div>
                      {effectiveTabsEnabled && (() => {
                        const activeTabOffset =
                          selTabOffset === 'mixed'
                            ? 0
                            : (selTabOffset ?? settings.tabOffsetMm ?? 0);
                        return (
                          <div className="tps-expand-group-body pt-2 space-y-1.5">
                            <div className="grid grid-cols-3 gap-1.5">
                              <div>
                                <label className="block text-[10px] text-slate-500 mb-0.5">
                                  {t.tabCount} {selTabCount === 'mixed' ? '*' : ''}
                                </label>
                                <NumericInput
                                  min={1}
                                  max={12}
                                  integer
                                  placeholder={selTabCount === 'mixed' ? t.mixed : undefined}
                                  value={selTabCount === 'mixed' ? undefined : (selTabCount ?? settings.tabCount)}
                                  onCommit={(val) => onUpdateSelectedPaths({ overrideTabCount: val })}
                                  className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-slate-500 mb-0.5">
                                  {t.tabWidth} {selTabWidth === 'mixed' ? '*' : ''}
                                </label>
                                <NumericInput
                                  min={2}
                                  max={20}
                                  decimals={1}
                                  placeholder={selTabWidth === 'mixed' ? t.mixed : undefined}
                                  value={selTabWidth === 'mixed' ? undefined : (selTabWidth ?? settings.tabWidthMm)}
                                  onCommit={(val) => onUpdateSelectedPaths({ overrideTabWidthMm: val })}
                                  className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-slate-500 mb-0.5">
                                  {t.tabHeight} {selTabHeight === 'mixed' ? '*' : ''}
                                </label>
                                <NumericInput
                                  min={0.5}
                                  max={6}
                                  decimals={1}
                                  placeholder={selTabHeight === 'mixed' ? t.mixed : undefined}
                                  value={selTabHeight === 'mixed' ? undefined : (selTabHeight ?? settings.tabHeightMm)}
                                  onCommit={(val) => onUpdateSelectedPaths({ overrideTabHeightMm: val })}
                                  className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-100"
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-[10px] text-slate-500 whitespace-nowrap">
                                {t.tabOffset} {selTabOffset === 'mixed' ? '*' : ''}
                              </label>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  title="Shift tabs -10 mm along contour"
                                  onClick={() =>
                                    onUpdateSelectedPaths({
                                      overrideTabOffsetMm: Number((activeTabOffset - 10).toFixed(1)),
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded border border-[#323846] bg-[#161920] hover:bg-[#1f2430] text-[11px] font-mono text-slate-300 transition-colors"
                                >
                                  −
                                </button>
                                <NumericInput
                                  min={-5000}
                                  max={5000}
                                  decimals={1}
                                  placeholder={selTabOffset === 'mixed' ? t.mixed : undefined}
                                  value={
                                    selTabOffset === 'mixed'
                                      ? undefined
                                      : (selTabOffset ?? settings.tabOffsetMm ?? 0)
                                  }
                                  onCommit={(val) =>
                                    onUpdateSelectedPaths({
                                      overrideTabOffsetMm: val === 0 ? undefined : val,
                                    })
                                  }
                                  className="w-16 bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-100 text-right"
                                />
                                <button
                                  type="button"
                                  title="Shift tabs +10 mm along contour"
                                  onClick={() =>
                                    onUpdateSelectedPaths({
                                      overrideTabOffsetMm: Number((activeTabOffset + 10).toFixed(1)),
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded border border-[#323846] bg-[#161920] hover:bg-[#1f2430] text-[11px] font-mono text-slate-300 transition-colors"
                                >
                                  +
                                </button>
                                {(selTabOffset === 'mixed' || activeTabOffset !== 0) && (
                                  <button
                                    type="button"
                                    title="Reset tab offset to 0 mm (centered on straight lines)"
                                    aria-label="Reset tab offset"
                                    onClick={() =>
                                      onUpdateSelectedPaths({ overrideTabOffsetMm: undefined })
                                    }
                                    className="text-slate-400 hover:text-amber-400 transition-colors shrink-0 ml-0.5"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] text-slate-300">
                      {t.slopedRampEntry}{' '}
                      {selRampEntry === 'mixed' ? (
                        <span className="text-amber-400">({t.mixed})</span>
                      ) : selRampEntry === undefined ? (
                        <span className="text-slate-500">({t.defaultLabel})</span>
                      ) : null}
                    </label>
                    <div className="flex items-center gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => onUpdateSelectedPaths({ overrideRampEntry: true })}
                        className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                          selRampEntry === true,
                          selRampEntry === undefined && effectiveRampEnabled
                        )}`}
                      >
                        {t.on}
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSelectedPaths({ overrideRampEntry: false })}
                        className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                          selRampEntry === false,
                          selRampEntry === undefined && !effectiveRampEnabled
                        )}`}
                      >
                        {t.off}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {settings.operation === 'laser' && (() => {
                const canCut = !activeMaterial?.isLaserUnsafe && (activeMaterial?.laserCutPowerPct ?? 0) > 0;
                const applyLaserModeCalc = (nextTask: LaserTask, nextStyle: LaserEngraveStyle) => {
                  const patch: PathOverridePatch = {
                    overrideLaserTask: nextTask === settings.laserTask ? undefined : nextTask,
                    overrideLaserEngraveStyle:
                      nextTask === 'engrave'
                        ? nextStyle === settings.laserEngraveStyle
                          ? undefined
                          : nextStyle
                        : undefined,
                  };
                  if (activeMaterial) {
                    const res = calculateLaserSettings({
                      material: activeMaterial,
                      task: nextTask,
                      engraveStyle: nextStyle,
                      thicknessMm: settings.stockThicknessMm,
                      machine,
                    });
                    if (!res.isUnsupported) {
                      if (!isLaserPowerLocked) {
                        patch.overrideLaserPowerPct =
                          Math.round(res.recommendedPowerPct) === Math.round(settings.laserPowerPct)
                            ? undefined
                            : res.recommendedPowerPct;
                      }
                      patch.overrideFeedRateMmMin =
                        Math.round(res.feedRateMmMin) === Math.round(settings.feedRateMmMin)
                          ? undefined
                          : Math.min(machine.maxFeedXY, res.feedRateMmMin);
                      patch.overrideLaserPasses =
                        res.passes === settings.laserPasses ? undefined : res.passes;
                    }
                  }
                  onUpdateSelectedPaths(patch);
                };

                return (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-300">
                      {t.laserMode}{' '}
                      {selLaserTask === 'mixed' ? (
                        <span className="text-amber-400 font-normal">({t.mixed})</span>
                      ) : selLaserTask === undefined ? (
                        <span className="text-slate-500 font-normal">({t.defaultLabel})</span>
                      ) : null}
                    </span>
                    {activeMaterial && activeLaserRec && !activeLaserRec.isUnsupported && (
                      <button
                        type="button"
                        onClick={() => {
                          const patch: PathOverridePatch = {
                            overrideFeedRateMmMin:
                              Math.round(activeLaserRec.feedRateMmMin) === Math.round(settings.feedRateMmMin)
                                ? undefined
                                : Math.min(machine.maxFeedXY, activeLaserRec.feedRateMmMin),
                            overrideLaserPasses:
                              activeLaserRec.passes === settings.laserPasses
                                ? undefined
                                : activeLaserRec.passes,
                          };
                          if (!isLaserPowerLocked) {
                            patch.overrideLaserPowerPct =
                              Math.round(activeLaserRec.recommendedPowerPct) === Math.round(settings.laserPowerPct)
                                ? undefined
                                : activeLaserRec.recommendedPowerPct;
                          }
                          onUpdateSelectedPaths(patch);
                        }}
                        title={
                          effectiveLaserTask === 'engrave'
                            ? `Calculate ${effectiveLaserStyle} engraving settings for ${activeMaterial.name}`
                            : `Calculate cut-through settings for ${settings.stockThicknessMm} mm ${activeMaterial.name}`
                        }
                        className="px-2 py-0.5 rounded border border-[#323846] bg-[#161920] hover:bg-[#1f2430] text-[10px] font-medium text-amber-400 flex items-center gap-1 transition-colors whitespace-nowrap"
                      >
                        <Calculator className="w-3 h-3" />
                        {effectiveLaserTask === 'engrave' ? t.calcEngrave : t.calcCut}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-1 bg-[#161920] border border-[#323846] rounded-md p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => applyLaserModeCalc('engrave', effectiveLaserStyle)}
                      className={`py-1 rounded font-medium transition-colors ${modeToggleBtnClass(
                        selLaserTask === 'engrave',
                        selLaserTask === undefined && effectiveLaserTask === 'engrave'
                      )}`}
                    >
                      {t.engrave}
                    </button>
                    <button
                      type="button"
                      disabled={!canCut}
                      onClick={() => applyLaserModeCalc('cut', effectiveLaserStyle)}
                      title={
                        canCut
                          ? `Switch selected path to cut through (${settings.stockThicknessMm} mm)`
                          : `${activeMaterial?.name || 'Material'} is not suitable for diode cutting`
                      }
                      className={`py-1 rounded font-medium transition-colors ${
                        !canCut
                          ? 'text-slate-600 cursor-not-allowed'
                          : modeToggleBtnClass(
                              selLaserTask === 'cut',
                              selLaserTask === undefined && effectiveLaserTask === 'cut'
                            )
                      }`}
                    >
                      {t.cutThrough}
                    </button>
                  </div>

                  {effectiveLaserTask === 'engrave' && (
                    <div>
                      <span className="block text-[10px] text-slate-400 mb-1">
                        {t.finishLabel}{' '}
                        {selLaserStyle === 'mixed' ? (
                          <span className="text-amber-400">({t.mixed})</span>
                        ) : selLaserStyle === undefined ? (
                          <span className="text-slate-500">({t.defaultLabel})</span>
                        ) : null}
                      </span>
                      <div className="grid grid-cols-3 gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                        {LASER_ENGRAVE_STYLES.map((style) => (
                          <button
                            key={style.id}
                            type="button"
                            title={style.description}
                            onClick={() => applyLaserModeCalc('engrave', style.id)}
                            className={`py-1 rounded font-medium transition-colors ${modeToggleBtnClass(
                              selLaserStyle === style.id,
                              selLaserStyle === undefined && effectiveLaserStyle === style.id
                            )}`}
                          >
                            {style.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeLaserRec?.isUnsupported ? (
                    <p className="text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1.5 leading-snug">
                      {activeLaserRec.note}
                    </p>
                  ) : activeLaserRec ? (
                    <p className="text-[10px] text-slate-400 leading-snug">
                      {formatLaserAirAssistLabel(activeLaserRec.recommendedAirAssist)} · {activeLaserRec.energyPerMmJ} J/mm
                      {effectiveLaserTask === 'cut' ? ` · ${settings.stockThicknessMm} mm sheet` : ' · surface mark'}
                    </p>
                  ) : null}

                  <div
                    className={isLaserPowerLocked ? 'opacity-60' : undefined}
                    title={
                      isLaserPowerLocked
                        ? `${machine.name} laser power is fixed at ${lockedLaserPowerPct}%`
                        : undefined
                    }
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] mb-0.5">
                      <span className="text-slate-400">
                        {t.powerLabel}{' '}
                        {!isLaserPowerLocked &&
                          (selLaserPower === 'mixed'
                            ? `(${t.mixed})`
                            : selLaserPower === undefined
                            ? `(${t.defaultLabel})`
                            : '')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-amber-400 tabular-nums">
                          {!isLaserPowerLocked && selLaserPower === 'mixed'
                            ? t.mixed
                            : `${activeLaserPower}% (${((activeLaserPower / 100) * machine.laserMaxPowerW).toFixed(1)} W)`}
                        </span>
                        {!isLaserPowerLocked &&
                          activeLaserRec &&
                          !activeLaserRec.isUnsupported &&
                          (selLaserPower === 'mixed' ||
                            Math.round(activeLaserPower) !== Math.round(activeLaserRec.recommendedPowerPct)) && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSelectedPaths({
                                  overrideLaserPowerPct:
                                    Math.round(activeLaserRec.recommendedPowerPct) === Math.round(settings.laserPowerPct)
                                      ? undefined
                                      : activeLaserRec.recommendedPowerPct,
                                })
                              }
                              title={`Reset power to recommended ${activeLaserRec.recommendedPowerPct}%`}
                              aria-label={`Reset power to recommended ${activeLaserRec.recommendedPowerPct}%`}
                              className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      step={5}
                      disabled={isLaserPowerLocked}
                      value={activeLaserPower}
                      onChange={(e) =>
                        onUpdateSelectedPaths({ overrideLaserPowerPct: Number(e.target.value) })
                      }
                      className={`w-full ${isLaserPowerLocked ? 'cursor-not-allowed' : ''}`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 items-end">
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[10px] text-slate-400">
                          {t.passesLabel} {selLaserPasses === 'mixed' ? `(${t.mixed})` : ''}
                        </label>
                        {activeLaserRec &&
                          !activeLaserRec.isUnsupported &&
                          (selLaserPasses === 'mixed' ||
                            Math.round(selLaserPasses ?? settings.laserPasses) !== activeLaserRec.passes) && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSelectedPaths({
                                  overrideLaserPasses:
                                    activeLaserRec.passes === settings.laserPasses
                                      ? undefined
                                      : activeLaserRec.passes,
                                })
                              }
                              title={`Reset passes to recommended ${activeLaserRec.passes}`}
                              aria-label={`Reset passes to recommended ${activeLaserRec.passes}`}
                              className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                      </div>
                      <NumericInput
                        min={1}
                        max={12}
                        integer
                        placeholder={selLaserPasses === 'mixed' ? t.mixed : undefined}
                        value={selLaserPasses === 'mixed' ? undefined : (selLaserPasses ?? settings.laserPasses)}
                        onCommit={(val) => onUpdateSelectedPaths({ overrideLaserPasses: val })}
                        className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                      />
                    </div>
                    <div
                      className={isLaserPowerLocked ? 'opacity-60' : undefined}
                      title={
                        isLaserPowerLocked
                          ? `${machine.name} laser power is fixed at ${lockedLaserPowerPct}%`
                          : undefined
                      }
                    >
                      <label className="block text-[10px] text-slate-400 mb-1">
                        {t.colorToPower}{' '}
                        {!isLaserPowerLocked &&
                          (selLaserColorMap === 'mixed'
                            ? `(${t.mixed})`
                            : selLaserColorMap === undefined
                            ? `(${t.defaultLabel})`
                            : '')}
                      </label>
                      <div className="flex items-center gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px] h-[26px]">
                        <button
                          type="button"
                          disabled={isLaserPowerLocked}
                          onClick={() => onUpdateSelectedPaths({ overrideLaserColorPowerMap: true })}
                          className={`flex-1 h-full rounded transition-colors ${
                            isLaserPowerLocked ? 'cursor-not-allowed ' : ''
                          }${modeToggleBtnClass(
                            !isLaserPowerLocked && selLaserColorMap === true,
                            !isLaserPowerLocked && selLaserColorMap === undefined && effectiveLaserColorMap
                          )}`}
                        >
                          {t.on}
                        </button>
                        <button
                          type="button"
                          disabled={isLaserPowerLocked}
                          onClick={() => onUpdateSelectedPaths({ overrideLaserColorPowerMap: false })}
                          className={`flex-1 h-full rounded transition-colors ${
                            isLaserPowerLocked ? 'cursor-not-allowed ' : ''
                          }${modeToggleBtnClass(
                            isLaserPowerLocked || selLaserColorMap === false,
                            !isLaserPowerLocked && selLaserColorMap === undefined && !effectiveLaserColorMap
                          )}`}
                        >
                          {t.off}
                        </button>
                      </div>
                    </div>
                  </div>

                  {effectiveLaserColorMap && (
                    <div className="bg-[#161920] border border-[#323846] rounded p-2 space-y-1">
                      {LASER_COLOR_SWATCH_LEGEND.slice(0, 4).map((s) => (
                        <div key={s.hex} className="flex items-center justify-between text-[10px]">
                          <span className="flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm border border-[#323846]" style={{ backgroundColor: s.hex }} />
                            <span className="text-slate-300">{s.label}</span>
                          </span>
                          <span className="font-mono text-amber-400">
                            {getColorLaserPowerPct(activeLaserPower, s.hex)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="pt-2 border-t border-[#262b36] space-y-2">
                    {onUpdateSettings && (
                      <div
                        className={isM4Unsupported ? 'opacity-60' : undefined}
                        title={
                          isM4Unsupported
                            ? `${machine.name} does not support M4 dynamic laser power (M03 only)`
                            : undefined
                        }
                      >
                        <span className="block text-[10px] text-slate-400 mb-1">{t.powerMode}</span>
                        <div className="grid grid-cols-2 gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                          <button
                            type="button"
                            disabled={isM4Unsupported}
                            onClick={() => onUpdateSettings({ laserDynamicPower: false })}
                            title={
                              isM4Unsupported
                                ? `${machine.name} uses M03 constant power only`
                                : 'Original Gordix M03/M05 constant power per stroke (S0–S255)'
                            }
                            className={`py-1 rounded font-medium transition-colors ${
                              isM4Unsupported ? 'cursor-not-allowed ' : ''
                            }${
                              isM4Unsupported || !settings.laserDynamicPower
                                ? 'bg-[#262b36] text-amber-400'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {t.m03Constant}
                          </button>
                          <button
                            type="button"
                            disabled={isM4Unsupported}
                            onClick={() => onUpdateSettings({ laserDynamicPower: true })}
                            title={
                              isM4Unsupported
                                ? `${machine.name} does not support M4 dynamic power`
                                : 'GRBL M4 dynamic power scales output with speed for grayscale engraving and clean corners (S0–S255)'
                            }
                            className={`py-1 rounded font-medium transition-colors ${
                              isM4Unsupported ? 'cursor-not-allowed ' : ''
                            }${
                              !isM4Unsupported && settings.laserDynamicPower
                                ? 'bg-amber-500 text-slate-950 font-semibold'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {t.m4Dynamic}
                          </button>
                        </div>
                      </div>
                    )}

                  </div>
                </div>
                );
              })()}
              </div>
              )}
            </section>

              {(settings.operation === 'laser' || settings.operation === 'draw') && (
                <>
                  {/* Outline */}
                  <section className="tps-zone-outline rounded-lg overflow-hidden">
                    <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                        <Square className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        {t.outlineSection}
                      </h3>
                    </div>
                    <div className="p-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] text-slate-300">
                          {t.drawOutline}{' '}
                          {selDrawOutline === 'mixed' ? (
                            <span className="text-amber-400">({t.mixed})</span>
                          ) : selDrawOutline === undefined ? (
                            <span className="text-slate-500">({t.defaultLabel})</span>
                          ) : null}
                        </label>
                        <div className="flex items-center gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => onUpdateSelectedPaths({ overrideDrawOutline: true })}
                            className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                              selDrawOutline === true,
                              selDrawOutline === undefined && effectiveOutlineEnabled
                            )}`}
                          >
                            {t.on}
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateSelectedPaths({ overrideDrawOutline: false })}
                            className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                              selDrawOutline === false,
                              selDrawOutline === undefined && !effectiveOutlineEnabled
                            )}`}
                          >
                            {t.off}
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Hatch */}
                  {anySelectedClosed && (
                    <section className="tps-zone-hatch rounded-lg overflow-hidden">
                      <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                          <Grid3x3 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                          {t.hatchSection}
                        </h3>
                      </div>
                      <div className="p-3 space-y-2.5">
                        <div className="tps-expand-group rounded-md p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[11px] text-slate-300">
                              {t.hatchFillClosed}{' '}
                              {selHatch === 'mixed' ? (
                                <span className="text-amber-400">({t.mixed})</span>
                              ) : selHatch === undefined ? (
                                <span className="text-slate-500">({t.defaultLabel})</span>
                              ) : null}
                            </label>
                            <div className="flex items-center gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                              <button
                                type="button"
                                onClick={() => onUpdateSelectedPaths({ overrideHatchFill: true })}
                                className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                                  selHatch === true,
                                  selHatch === undefined && effectiveHatchEnabled
                                )}`}
                              >
                                {t.on}
                              </button>
                              <button
                                type="button"
                                onClick={() => onUpdateSelectedPaths({ overrideHatchFill: false })}
                                className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                                  selHatch === false,
                                  selHatch === undefined && !effectiveHatchEnabled
                                )}`}
                              >
                                {t.off}
                              </button>
                            </div>
                          </div>

                          {effectiveHatchEnabled && (
                            <div className="tps-expand-group-body pt-2 space-y-2.5">
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] text-slate-400 mb-0.5">
                                  {t.spacingMm} {selHatchSpacing === 'mixed' ? `(${t.mixed})` : ''}
                                </label>
                                <NumericInput
                                  min={0.15}
                                  max={15}
                                  decimals={2}
                                  placeholder={selHatchSpacing === 'mixed' ? t.mixed : undefined}
                                  value={
                                    selHatchSpacing === 'mixed'
                                      ? undefined
                                      : (selHatchSpacing ?? settings.hatchSpacingMm)
                                  }
                                  onCommit={(val) =>
                                    onUpdateSelectedPaths({ overrideHatchSpacingMm: val })
                                  }
                                  className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-slate-400 mb-0.5">
                                  {t.angleDeg} {selHatchAngle === 'mixed' ? `(${t.mixed})` : ''}
                                </label>
                                <NumericInput
                                  min={0}
                                  max={180}
                                  decimals={1}
                                  placeholder={selHatchAngle === 'mixed' ? t.mixed : undefined}
                                  value={
                                    selHatchAngle === 'mixed'
                                      ? undefined
                                      : (selHatchAngle ?? settings.hatchAngleDeg)
                                  }
                                  onCommit={(val) =>
                                    onUpdateSelectedPaths({ overrideHatchAngleDeg: val })
                                  }
                                  className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                                />
                              </div>
                            </div>

                            {settings.operation === 'laser' ? (
                              <div
                                className={isLaserPowerLocked ? 'opacity-60' : undefined}
                                title={
                                  isLaserPowerLocked
                                    ? `${machine.name} laser power is fixed at ${lockedLaserPowerPct}%`
                                    : undefined
                                }
                              >
                                <div className="flex items-center justify-between gap-1 text-[10px] mb-0.5">
                                  <span className="text-slate-400">
                                    {t.hatchPower}{' '}
                                    {!isLaserPowerLocked &&
                                      (selHatchLaserPower === 'mixed'
                                        ? `(${t.mixed})`
                                        : selHatchLaserPower === undefined
                                        ? `(${t.matchesPath})`
                                        : '')}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-amber-400 tabular-nums">
                                      {!isLaserPowerLocked && selHatchLaserPower === 'mixed'
                                        ? t.mixed
                                        : `${activeHatchLaserPower}% (${((activeHatchLaserPower / 100) * machine.laserMaxPowerW).toFixed(1)} W)`}
                                    </span>
                                    {!isLaserPowerLocked && selHatchLaserPower !== undefined && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateSelectedPaths({ overrideHatchLaserPowerPct: undefined })
                                        }
                                        title="Reset hatch power to match path power"
                                        aria-label="Reset hatch power to match path power"
                                        className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <input
                                  type="range"
                                  min={5}
                                  max={100}
                                  step={5}
                                  disabled={isLaserPowerLocked}
                                  value={activeHatchLaserPower}
                                  onChange={(e) =>
                                    onUpdateSelectedPaths({
                                      overrideHatchLaserPowerPct: Number(e.target.value),
                                    })
                                  }
                                  className={`w-full ${isLaserPowerLocked ? 'cursor-not-allowed' : ''}`}
                                />
                              </div>
                            ) : (
                              <div>
                                <div className="flex items-center justify-between gap-1 text-[10px] mb-0.5">
                                  <span className="text-slate-400">
                                    {t.hatchPressure}{' '}
                                    {selHatchPenS === 'mixed'
                                      ? `(${t.mixed})`
                                      : selHatchPenS === undefined
                                      ? `(${t.matchesPath})`
                                      : ''}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-amber-400 tabular-nums">
                                      {selHatchPenS === 'mixed' ? t.mixed : `${activeHatchPenS}`}
                                    </span>
                                    {selHatchPenS !== undefined && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateSelectedPaths({ overrideHatchPenS: undefined })
                                        }
                                        title="Reset hatch pressure to match path pressure"
                                        aria-label="Reset hatch pressure to match path pressure"
                                        className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <input
                                  type="range"
                                  min={0}
                                  max={255}
                                  step={1}
                                  value={activeHatchPenS}
                                  onChange={(e) =>
                                    onUpdateSelectedPaths({
                                      overrideHatchPenS: Number(e.target.value),
                                    })
                                  }
                                  className="w-full"
                                />
                              </div>
                            )}
                          </div>
                        )}
                        </div>
                      </div>
                    </section>
                  )}

                  {/* Grayscale (Pen mode) */}
                  {settings.operation === 'draw' && (
                    <section className="tps-zone-grayscale rounded-lg overflow-hidden">
                      <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                          <Contrast className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                          {t.grayscaleSection}
                        </h3>
                      </div>
                      <div className="p-3 space-y-2.5">
                        <div className="tps-expand-group rounded-md p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[11px] text-slate-300">
                              {t.grayscalePressureRange}{' '}
                              {selGrayscale === 'mixed' ? (
                                <span className="text-amber-400">({t.mixed})</span>
                              ) : selGrayscale === undefined ? (
                                <span className="text-slate-500">({t.defaultLabel})</span>
                              ) : null}
                            </label>
                            <div className="flex items-center gap-1 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                              <button
                                type="button"
                                onClick={() => onUpdateSelectedPaths({ overrideDrawGrayscale: true })}
                                className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                                  selGrayscale === true,
                                  selGrayscale === undefined && effectiveGrayscaleEnabled
                                )}`}
                              >
                                {t.on}
                              </button>
                              <button
                                type="button"
                                onClick={() => onUpdateSelectedPaths({ overrideDrawGrayscale: false })}
                                className={`px-2 py-0.5 rounded transition-colors ${modeToggleBtnClass(
                                  selGrayscale === false,
                                  selGrayscale === undefined && !effectiveGrayscaleEnabled
                                )}`}
                              >
                                {t.off}
                              </button>
                            </div>
                          </div>

                          {effectiveGrayscaleEnabled && (
                            <div className="tps-expand-group-body pt-2 space-y-1.5 text-[10px]">
                            <div className="flex justify-between">
                              <span className="text-slate-400">{t.rangeLabel}</span>
                              <span className="font-mono text-amber-400">
                                {activeGrayMinS} – {activeGrayMaxS}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={255}
                              step={5}
                              value={activeGrayMinS}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                onUpdateSelectedPaths({
                                  overrideDrawGrayscaleMinS: next,
                                  overrideDrawGrayscaleMaxS: Math.max(next, activeGrayMaxS),
                                });
                              }}
                              className="w-full"
                            />
                            <input
                              type="range"
                              min={0}
                              max={255}
                              step={5}
                              value={activeGrayMaxS}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                onUpdateSelectedPaths({
                                  overrideDrawGrayscaleMaxS: next,
                                  overrideDrawGrayscaleMinS: Math.min(next, activeGrayMinS),
                                });
                              }}
                              className="w-full"
                            />
                            <div className="flex justify-between text-slate-500">
                              <span>{t.blackLabel} → {getColorPenS(activeGrayMinS, activeGrayMaxS, '#000000')}</span>
                              <span>{t.whiteLabel} → {getColorPenS(activeGrayMinS, activeGrayMaxS, '#ffffff')}</span>
                            </div>
                          </div>
                        )}
                        </div>
                      </div>
                    </section>
                  )}
                </>
              )}

              {/* Shared Feed Rate override */}
              <section className="tps-zone-feed rounded-lg overflow-hidden">
                <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                    {t.feedOverride}
                  </h3>
                  {(() => {
                    const recFeed =
                      activeLaserRec && !activeLaserRec.isUnsupported
                        ? activeLaserRec.feedRateMmMin
                        : feedsCalc?.effectiveFeedMmMin;
                    if (!recFeed || recFeed <= 0) return null;
                    const clampedRec = Math.min(recFeed, machine.maxFeedXY);
                    const curFeed =
                      selFeed === 'mixed'
                        ? undefined
                        : (selFeed ?? Math.min(settings.feedRateMmMin, machine.maxFeedXY));
                    if (curFeed !== undefined && Math.round(curFeed) === Math.round(clampedRec)) return null;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSelectedPaths({
                            overrideFeedRateMmMin:
                              Math.round(clampedRec) === Math.round(settings.feedRateMmMin)
                                ? undefined
                                : Math.round(clampedRec),
                          })
                        }
                        title={`Reset to recommended ${Math.round(clampedRec)} mm/min`}
                        aria-label={`Reset feed to recommended ${Math.round(clampedRec)} mm/min`}
                        className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    );
                  })()}
                </div>
                <div className="p-3">
                  <label className="block text-[10px] text-slate-400 mb-0.5">
                    mm/min {selFeed === 'mixed' ? `(${t.mixed})` : `(max ${machine.maxFeedXY})`}
                  </label>
                  <NumericInput
                    min={30}
                    max={machine.maxFeedXY}
                    integer
                    placeholder={selFeed === 'mixed' ? t.mixed : undefined}
                    value={
                      selFeed === 'mixed'
                        ? undefined
                        : (selFeed ?? Math.min(settings.feedRateMmMin, machine.maxFeedXY))
                    }
                    onCommit={(val) => onUpdateSelectedPaths({ overrideFeedRateMmMin: val })}
                    className="w-full bg-[#161920] border border-[#323846] placeholder:text-slate-400 focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                  />
                </div>
              </section>
            </>
          ) : !(imageLayer && isImageSelected) ? (
            <div className="h-56 flex flex-col items-center justify-center text-center px-4 bg-[#0f1115] border border-dashed border-[#262b36] rounded-lg space-y-2">
              <MousePointerClick className="w-6 h-6 text-slate-500" />
              <div className="text-xs font-medium text-slate-200">{t.noPathSelected}</div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {t.noPathSelectedHint}
              </p>
              {onRegenerateToolpaths && (
                <button
                  type="button"
                  disabled={isCalculating}
                  onClick={onRegenerateToolpaths}
                  className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#323846] bg-[#161920] hover:bg-[#1f2430] hover:border-amber-500/50 text-[11px] font-medium text-slate-200 hover:text-amber-400 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isCalculating ? 'animate-spin' : ''}`} />
                  {t.regenerateAllToolpaths}
                </button>
              )}
            </div>
          ) : null}

          {/* Image Engraving / Dithering settings when the raster image is selected */}
          {imageLayer && isImageSelected && (() => {
            const ditherOptions = getDitherOptionsForOp(settings.operation);
            const activeOption =
              ditherOptions.find((o) => o.id === imageLayer.ditherMode) || ditherOptions[0];
            const maxAllowedDepth = Math.max(0.5, settings.stockThicknessMm);
            const minDepth = Math.min(imageLayer.minDepthMm ?? 0, maxAllowedDepth);
            const maxDepth = Math.max(
              minDepth,
              Math.min(imageLayer.maxDepthMm ?? Math.min(3, maxAllowedDepth), maxAllowedDepth)
            );
            const minPressure = imageLayer.minPressureS ?? (settings.drawGrayscale ? settings.drawGrayscaleMinS : 0);
            const maxPressure = imageLayer.maxPressureS ?? (settings.drawGrayscale ? settings.drawGrayscaleMaxS : 255);
            const minPower = isLaserPowerLocked ? lockedLaserPowerPct : (imageLayer.minPowerPct ?? 0);
            const maxPower = isLaserPowerLocked ? lockedLaserPowerPct : imageLayer.engravePowerPct;
            return (
              <section className="tps-zone-files rounded-lg overflow-hidden">
                <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5 min-w-0">
                    <ImageIcon className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                    <span className="truncate" title={imageLayer.fileName}>
                      {imageLayer.fileName}
                    </span>
                  </h3>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={imageLayer.enabled}
                        onChange={(e) => onUpdateImageLayer?.({ enabled: e.target.checked })}
                        className="accent-amber-500 w-3.5 h-3.5 rounded"
                      />
                      {t.on}
                    </label>
                    {onRemoveImageLayer && (
                      <button
                        type="button"
                        onClick={onRemoveImageLayer}
                        title="Remove image layer"
                        className="p-1 rounded border border-[#323846] bg-[#161920] hover:bg-red-500/20 hover:border-red-500/50 text-slate-400 hover:text-red-300 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onClearSelection}
                      className="px-2 py-0.5 text-[11px] text-slate-200 hover:text-white rounded border border-[#323846] bg-[#161920] hover:bg-[#1f2430] transition-colors"
                    >
                      {t.done}
                    </button>
                  </div>
                </div>

                <div className="p-3 space-y-2.5">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">{t.conversionMode}</label>
                  <select
                    value={activeOption.id}
                    onChange={(e) =>
                      onUpdateImageLayer?.({
                        ditherMode: e.target.value as ImageLayerState['ditherMode'],
                      })
                    }
                    className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1.5 text-xs text-slate-100"
                  >
                    {ditherOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                    {activeOption.description}
                  </p>
                  {settings.operation === 'laser' && activeOption.id === 'grayscale' && (
                    !isM4Unsupported && settings.laserDynamicPower ? (
                      <p className="text-[10px] text-emerald-400 mt-1.5 leading-snug">
                        {t.m4ActiveHint}
                      </p>
                    ) : (
                      <div
                        className={`mt-1.5 flex items-center justify-between gap-2 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1.5 text-[10px] ${
                          isM4Unsupported ? 'opacity-60' : ''
                        }`}
                        title={
                          isM4Unsupported
                            ? `${machine.name} does not support M4 dynamic laser power`
                            : undefined
                        }
                      >
                        <span className="text-amber-300 leading-snug">
                          {t.m4EnableHint}
                        </span>
                        {onUpdateSettings && (
                          <button
                            type="button"
                            disabled={isM4Unsupported}
                            onClick={() => onUpdateSettings({ laserDynamicPower: true })}
                            className={`shrink-0 px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-semibold transition-colors ${
                              isM4Unsupported ? 'cursor-not-allowed opacity-60' : 'hover:bg-amber-400'
                            }`}
                          >
                            {t.enableM4}
                          </button>
                        )}
                      </div>
                    )
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">{t.stepMm}</label>
                    <NumericInput
                      min={0.25}
                      max={4}
                      decimals={2}
                      value={imageLayer.lineSpacingMm}
                      onCommit={(val) => onUpdateImageLayer?.({ lineSpacingMm: val })}
                      className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">{t.feedMmMin}</label>
                    <NumericInput
                      min={60}
                      max={machine.maxFeedXY}
                      integer
                      value={imageLayer.engraveFeedMmMin}
                      onCommit={(val) => onUpdateImageLayer?.({ engraveFeedMmMin: val })}
                      className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                    />
                  </div>
                </div>

                {settings.operation === 'route' && (() => {
                  const carveMode: 'full' | 'rough' | 'finish' = imageLayer.carveMode ?? 'full';
                  const stockLeave = imageLayer.stockToLeaveMm ?? 0.25;
                  const rememberedRoughDia =
                    imageLayer.roughedWithBitMm ??
                    Math.max(activeTool ? Math.round(activeTool.diameterMm * 2 * 10) / 10 : 6, 6);
                  const relief = toolpath.reliefAnalysis;
                  const suggestedDia = relief?.suggestedBitDiameterMm;
                  const curEffDia = activeTool
                    ? 2 * getEffectiveRadiusAtDepth(activeTool, maxDepth)
                    : 6;
                  const cncOpTools = allTools.filter(
                    (tl) => tl.kind === 'endmill' || tl.kind === 'ballnose' || tl.kind === 'vbit'
                  );
                  const customCncTools = cncOpTools.filter((tl) => tl.isCustom);
                  const visibleCncTools = customCncTools.length > 0 ? customCncTools : cncOpTools;
                  const smallerTools = visibleCncTools
                    .filter((tl) => {
                      if (activeTool && tl.id === activeTool.id) return false;
                      const effDia = 2 * getEffectiveRadiusAtDepth(tl, maxDepth);
                      return effDia < curEffDia - 0.15;
                    })
                    .sort((a, b) => {
                      const target = suggestedDia ?? curEffDia * 0.5;
                      const aEff = 2 * getEffectiveRadiusAtDepth(a, maxDepth);
                      const bEff = 2 * getEffectiveRadiusAtDepth(b, maxDepth);
                      const aDiff = Math.abs(aEff - target);
                      const bDiff = Math.abs(bEff - target);
                      if (Math.abs(aDiff - bDiff) > 0.25) return aDiff - bDiff;
                      const rank = (k: ToolBit['kind']) => (k === 'ballnose' ? 0 : k === 'vbit' ? 1 : 2);
                      return rank(a.kind) - rank(b.kind);
                    });
                  const matchingTools = smallerTools.filter((tl) => {
                    if (suggestedDia === undefined) return true;
                    const effDia = 2 * getEffectiveRadiusAtDepth(tl, maxDepth);
                    return effDia <= suggestedDia + 0.15;
                  });
                  const bestMatchingTool = matchingTools[0];
                  const bestFallbackTool = !bestMatchingTool ? smallerTools[0] : undefined;
                  const formatToolLabel = (tl: ToolBit) =>
                    tl.kind === 'vbit'
                      ? `${tl.angleDeg ?? 60}° V-bit`
                      : tl.kind === 'ballnose'
                      ? `${tl.diameterMm} mm ball-nose`
                      : `${tl.diameterMm} mm bit`;
                  const recommendedFinishBitLabel =
                    suggestedDia !== undefined
                      ? `≤ ${suggestedDia} mm ${relief?.suggestedBitKind === 'vbit' ? '60° V-bit' : 'ball-nose'}`
                      : undefined;

                  return (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-0.5">{t.minDepthMm}</label>
                          <NumericInput
                            min={0}
                            max={maxDepth}
                            decimals={2}
                            value={minDepth}
                            onCommit={(val) => onUpdateImageLayer?.({ minDepthMm: val })}
                            className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-0.5">{t.maxDepthMm}</label>
                          <NumericInput
                            min={Math.max(0.1, minDepth)}
                            max={maxAllowedDepth}
                            decimals={2}
                            value={maxDepth}
                            onCommit={(val) => onUpdateImageLayer?.({ maxDepthMm: val })}
                            className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="tps-expand-group rounded-md p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-300 flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            {t.carvePass}
                          </span>
                          <div className="flex items-center gap-0.5 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                            {(['full', 'rough', 'finish'] as const).map((mode) => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() =>
                                  onUpdateImageLayer?.({
                                    carveMode: mode,
                                    ...(mode === 'rough' && activeTool
                                      ? {
                                          roughedWithBitMm: activeTool.diameterMm,
                                          roughedWithBitKind: activeTool.kind,
                                        }
                                      : {}),
                                  })
                                }
                                className={`px-2 py-0.5 rounded transition-colors ${
                                  carveMode === mode
                                    ? 'bg-amber-500 text-slate-950 font-semibold'
                                    : 'text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                {mode === 'full'
                                  ? t.carveFull
                                  : mode === 'rough'
                                  ? t.carveRough
                                  : t.carveFinish}
                              </button>
                            ))}
                          </div>
                        </div>

                        {carveMode === 'full' && (() => {
                          const defaultFullStepPct =
                            activeTool?.kind === 'ballnose'
                              ? 20
                              : activeTool?.kind === 'endmill'
                              ? 35
                              : 15;
                          const fullStepPct = imageLayer.fullStepoverPct ?? defaultFullStepPct;
                          const fullPerimOn = imageLayer.fullPerimeter ?? true;
                          return (
                            <div className="tps-expand-group-body pt-2 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.roughStepoverPct}</label>
                                <NumericInput
                                  min={5}
                                  max={90}
                                  integer
                                  value={fullStepPct}
                                  onCommit={(val) => onUpdateImageLayer?.({ fullStepoverPct: val })}
                                  className="w-20 bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-100 text-right"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.roughPerimeterFirst}</label>
                                <div className="flex items-center gap-0.5 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => onUpdateImageLayer?.({ fullPerimeter: true })}
                                    className={`px-2 py-0.5 rounded transition-colors ${
                                      fullPerimOn
                                        ? 'bg-amber-500 text-slate-950 font-semibold'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    {t.on}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateImageLayer?.({ fullPerimeter: false })}
                                    className={`px-2 py-0.5 rounded transition-colors ${
                                      !fullPerimOn
                                        ? 'bg-amber-500 text-slate-950 font-semibold'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    {t.off}
                                  </button>
                                </div>
                              </div>
                              {relief && relief.carveMode === 'full' && relief.fullRowCount !== undefined && (
                                <p className="text-[10px] text-slate-400 leading-snug">
                                  {relief.fullStepoverMm} mm spacing · {relief.fullRowCount} of {relief.totalRowCount} lines
                                  {fullPerimOn && (relief.fullPerimeterLoops ?? 0) > 0
                                    ? ` · ${relief.fullPerimeterLoops} perimeter loop${relief.fullPerimeterLoops === 1 ? '' : 's'}`
                                    : ''}
                                </p>
                              )}
                            </div>
                          );
                        })()}

                        {carveMode === 'rough' && (() => {
                          const defaultRoughStepPct =
                            activeTool?.kind === 'endmill'
                              ? 70
                              : activeTool?.kind === 'ballnose'
                              ? 45
                              : 30;
                          const roughStepPct = imageLayer.roughStepoverPct ?? defaultRoughStepPct;
                          const roughPerimOn = imageLayer.roughPerimeter ?? true;
                          return (
                            <div className="tps-expand-group-body pt-2 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.stockToLeaveMm}</label>
                                <NumericInput
                                  min={0.05}
                                  max={2}
                                  decimals={2}
                                  value={stockLeave}
                                  onCommit={(val) => onUpdateImageLayer?.({ stockToLeaveMm: val })}
                                  className="w-20 bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-100 text-right"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.roughStepoverPct}</label>
                                <NumericInput
                                  min={15}
                                  max={90}
                                  integer
                                  value={roughStepPct}
                                  onCommit={(val) => onUpdateImageLayer?.({ roughStepoverPct: val })}
                                  className="w-20 bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-100 text-right"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.roughPerimeterFirst}</label>
                                <div className="flex items-center gap-0.5 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => onUpdateImageLayer?.({ roughPerimeter: true })}
                                    className={`px-2 py-0.5 rounded transition-colors ${
                                      roughPerimOn
                                        ? 'bg-amber-500 text-slate-950 font-semibold'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    {t.on}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateImageLayer?.({ roughPerimeter: false })}
                                    className={`px-2 py-0.5 rounded transition-colors ${
                                      !roughPerimOn
                                        ? 'bg-amber-500 text-slate-950 font-semibold'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    {t.off}
                                  </button>
                                </div>
                              </div>
                              {relief && relief.carveMode === 'rough' && relief.roughRowCount !== undefined && (
                                <p className="text-[10px] text-slate-400 leading-snug">
                                  {relief.roughStepoverMm} mm spacing · {relief.roughRowCount} of {relief.totalRowCount} lines
                                  {roughPerimOn && (relief.roughPerimeterLoops ?? 0) > 0
                                    ? ` · ${relief.roughPerimeterLoops} perimeter loop${relief.roughPerimeterLoops === 1 ? '' : 's'}`
                                    : ''}
                                </p>
                              )}
                            </div>
                          );
                        })()}

                        {carveMode === 'finish' && (() => {
                          const defaultFinishStepPct =
                            activeTool?.kind === 'ballnose'
                              ? 20
                              : activeTool?.kind === 'endmill'
                              ? 30
                              : 15;
                          const finishStepPct = imageLayer.finishStepoverPct ?? defaultFinishStepPct;
                          const finishPerimOn = imageLayer.finishPerimeter ?? true;
                          const hasFinishWork =
                            ((relief?.restSpanCount ?? 0) > 0) ||
                            ((relief?.finishPerimeterLoops ?? 0) > 0);
                          return (
                            <div className="tps-expand-group-body pt-2 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.roughedWithBitMm}</label>
                                <NumericInput
                                  min={0.5}
                                  max={25}
                                  decimals={2}
                                  value={rememberedRoughDia}
                                  onCommit={(val) =>
                                    onUpdateImageLayer?.({
                                      roughedWithBitMm: val,
                                      roughedWithBitKind: imageLayer.roughedWithBitKind ?? 'endmill',
                                    })
                                  }
                                  className="w-20 bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-100 text-right"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.roughStepoverPct}</label>
                                <NumericInput
                                  min={5}
                                  max={70}
                                  integer
                                  value={finishStepPct}
                                  onCommit={(val) => onUpdateImageLayer?.({ finishStepoverPct: val })}
                                  className="w-20 bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-100 text-right"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[10px] text-slate-400">{t.roughPerimeterFirst}</label>
                                <div className="flex items-center gap-0.5 bg-[#161920] border border-[#323846] rounded p-0.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => onUpdateImageLayer?.({ finishPerimeter: true })}
                                    className={`px-2 py-0.5 rounded transition-colors ${
                                      finishPerimOn
                                        ? 'bg-amber-500 text-slate-950 font-semibold'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    {t.on}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateImageLayer?.({ finishPerimeter: false })}
                                    className={`px-2 py-0.5 rounded transition-colors ${
                                      !finishPerimOn
                                        ? 'bg-amber-500 text-slate-950 font-semibold'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    {t.off}
                                  </button>
                                </div>
                              </div>
                              {relief && relief.carveMode === 'finish' && (
                                <p
                                  className={`text-[10px] leading-snug ${
                                    !hasFinishWork ? 'text-amber-400' : 'text-slate-400'
                                  }`}
                                >
                                  {!hasFinishWork
                                    ? `No deeper detail left than the ${rememberedRoughDia.toFixed(2)} mm roughing bit.`
                                    : (
                                      <>
                                        Rest pass skips {relief.restSkippedPct ?? 0}% already cleared by the {rememberedRoughDia.toFixed(2)} mm bit.
                                        {relief.finishRowCount !== undefined && (
                                          <>
                                            <br />
                                            {relief.finishStepoverMm} mm spacing · {relief.finishRowCount} of {relief.totalRowCount} lines
                                            {finishPerimOn && (relief.finishPerimeterLoops ?? 0) > 0
                                              ? ` · ${relief.finishPerimeterLoops} perimeter loop${relief.finishPerimeterLoops === 1 ? '' : 's'}`
                                              : ''}
                                          </>
                                        )}
                                      </>
                                    )}
                                </p>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {relief && relief.needsSmallerBit && carveMode !== 'finish' && (
                        <div className="bg-amber-500/10 border border-amber-500/35 rounded-md p-2.5 space-y-2">
                          <div className="flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <div className="space-y-0.5 min-w-0">
                              <div className="text-[11px] font-semibold text-amber-300 leading-tight">
                                {t.smallerBitNeeded}
                              </div>
                              <p className="text-[10px] text-slate-300 leading-snug">
                                Gouge protection leaves <span className="font-mono">{relief.blockedAreaPct}%</span> of fine detail uncut (up to <span className="font-mono">{relief.maxBlockedMm} mm</span> deep).
                                {recommendedFinishBitLabel && (
                                  <>
                                    {' '}Suggested: <span className="font-mono text-amber-300">{recommendedFinishBitLabel}</span>.
                                  </>
                                )}
                              </p>
                              {!bestMatchingTool && recommendedFinishBitLabel && (
                                <p className="text-[10px] text-slate-400 leading-snug">
                                  No bit ≤ {suggestedDia} mm is in your tool library yet.
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {carveMode === 'full' && activeTool && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateImageLayer?.({
                                    carveMode: 'rough',
                                    roughedWithBitMm: activeTool.diameterMm,
                                    roughedWithBitKind: activeTool.kind,
                                    stockToLeaveMm: stockLeave,
                                  })
                                }
                                className="px-2 py-1 rounded border border-amber-500/40 bg-[#161920] hover:bg-[#1f2430] text-[10px] font-medium text-amber-300 transition-colors"
                              >
                                Rough with {activeTool.diameterMm} mm
                              </button>
                            )}
                            {bestMatchingTool && onUpdateSettings && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (activeTool) {
                                    onUpdateImageLayer?.({
                                      carveMode: 'finish',
                                      roughedWithBitMm: activeTool.diameterMm,
                                      roughedWithBitKind: activeTool.kind,
                                    });
                                  }
                                  onUpdateSettings({ toolId: bestMatchingTool.id });
                                }}
                                className="px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-[10px] font-semibold text-slate-950 transition-colors"
                              >
                                Finish with {formatToolLabel(bestMatchingTool)}
                              </button>
                            )}
                            {bestFallbackTool && onUpdateSettings && (
                              <button
                                type="button"
                                title="Smaller than the current bit, though still larger than the recommended size"
                                onClick={() => {
                                  if (activeTool) {
                                    onUpdateImageLayer?.({
                                      carveMode: 'finish',
                                      roughedWithBitMm: activeTool.diameterMm,
                                      roughedWithBitKind: activeTool.kind,
                                    });
                                  }
                                  onUpdateSettings({ toolId: bestFallbackTool.id });
                                }}
                                className="px-2 py-1 rounded border border-[#323846] bg-[#161920] hover:bg-[#1f2430] text-[10px] font-medium text-slate-200 transition-colors"
                              >
                                Step down to {formatToolLabel(bestFallbackTool)}
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {relief && !relief.needsSmallerBit && (
                        <p className="text-[10px] text-emerald-400/90 flex items-center gap-1 leading-snug">
                          <ShieldCheck className="w-3 h-3 shrink-0" />
                          {t.gougeProtected} · {relief.reachableDetailPct}% of relief detail reachable
                        </p>
                      )}
                    </div>
                  );
                })()}

                {settings.operation === 'draw' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">{t.minPressure}</label>
                      <NumericInput
                        min={0}
                        max={maxPressure}
                        integer
                        value={minPressure}
                        onCommit={(val) => onUpdateImageLayer?.({ minPressureS: val })}
                        className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">{t.maxPressure}</label>
                      <NumericInput
                        min={minPressure}
                        max={255}
                        integer
                        value={maxPressure}
                        onCommit={(val) => onUpdateImageLayer?.({ maxPressureS: val })}
                        className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                      />
                    </div>
                  </div>
                )}

                {settings.operation === 'laser' && (
                  <div
                    className={`grid grid-cols-2 gap-2 ${isLaserPowerLocked ? 'opacity-60' : ''}`}
                    title={
                      isLaserPowerLocked
                        ? `${machine.name} laser power is fixed at ${lockedLaserPowerPct}%`
                        : undefined
                    }
                  >
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">{t.minPowerPct}</label>
                      <NumericInput
                        min={0}
                        max={maxPower}
                        integer
                        disabled={isLaserPowerLocked}
                        value={minPower}
                        onCommit={(val) => onUpdateImageLayer?.({ minPowerPct: val })}
                        className={`w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100 ${
                          isLaserPowerLocked ? 'cursor-not-allowed' : ''
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">{t.maxPowerPct}</label>
                      <NumericInput
                        min={Math.max(5, minPower)}
                        max={100}
                        integer
                        disabled={isLaserPowerLocked}
                        value={maxPower}
                        onCommit={(val) => onUpdateImageLayer?.({ engravePowerPct: val })}
                        className={`w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1 text-xs font-mono tabular-nums text-slate-100 ${
                          isLaserPowerLocked ? 'cursor-not-allowed' : ''
                        }`}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div>
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>{t.brightness}</span>
                      <span className="font-mono tabular-nums">{imageLayer.brightness}</span>
                    </div>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={imageLayer.brightness}
                      onChange={(e) => onUpdateImageLayer?.({ brightness: Number(e.target.value) })}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>{t.contrast}</span>
                      <span className="font-mono tabular-nums">{imageLayer.contrast}</span>
                    </div>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={imageLayer.contrast}
                      onChange={(e) => onUpdateImageLayer?.({ contrast: Number(e.target.value) })}
                      className="w-full"
                    />
                  </div>
                  <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer pt-0.5">
                    <span>{t.invertImage}</span>
                    <input
                      type="checkbox"
                      checked={imageLayer.invert}
                      onChange={(e) => onUpdateImageLayer?.({ invert: e.target.checked })}
                      className="accent-amber-500 w-3.5 h-3.5 rounded"
                    />
                  </label>
                </div>

                {(() => {
                  const baseW = Math.max(1, imageLayer.baseWidthMm);
                  const aspect =
                    imageLayer.naturalWidth > 0
                      ? imageLayer.naturalHeight / imageLayer.naturalWidth
                      : 1;
                  const baseH = Math.max(1, baseW * aspect);
                  const lockAspect = imageLayer.lockAspectRatio ?? true;
                  const curScaleX = imageLayer.scalePct;
                  const curScaleY = lockAspect ? imageLayer.scalePct : (imageLayer.scaleYPct ?? imageLayer.scalePct);
                  const curW = imageSizeMm?.widthMm ?? baseW * (curScaleX / 100);
                  const curH = imageSizeMm?.heightMm ?? baseH * (curScaleY / 100);
                  const machineOrigin = getMachineOrigin(machine);
                  const cornerMode = isCornerOrigin(machineOrigin);
                  const originLbl = getOriginLabel(machineOrigin);

                  const getImgElemBounds = (sxPct: number, syPct: number) => {
                    const sx = Math.max(0.01, sxPct / 100);
                    const sy = Math.max(0.01, syPct / 100);
                    const wScaled = Math.max(5, baseW * sx);
                    const hScaled = Math.max(5, baseH * sy);
                    return {
                      minX: -wScaled / 2,
                      maxX: wScaled / 2,
                      minY: -hScaled / 2,
                      maxY: hScaled / 2,
                    };
                  };

                  const curImgBounds = getImgElemBounds(curScaleX, curScaleY);
                  const imgDisplayOffset = elementInternalToDisplayOffset(
                    machineOrigin,
                    settings.stockWidthMm,
                    settings.stockHeightMm,
                    curImgBounds,
                    imageLayer.offsetXMm,
                    imageLayer.offsetYMm
                  );
                  const { minX, maxX, minY, maxY } = getElementDisplayOffsetBounds(
                    machineOrigin,
                    settings.stockWidthMm,
                    settings.stockHeightMm,
                    curImgBounds,
                    settings.originOffsetX,
                    settings.originOffsetY
                  );
                  const commitImgScale = (rawScaleX: number, rawScaleY: number, nextLock = lockAspect) => {
                    const nextScaleX = Math.max(5, Math.min(1000, rawScaleX));
                    const nextScaleY = nextLock ? nextScaleX : Math.max(5, Math.min(1000, rawScaleY));
                    const nextImgBounds = getImgElemBounds(nextScaleX, nextScaleY);
                    const nextDispBounds = getElementDisplayOffsetBounds(
                      machineOrigin,
                      settings.stockWidthMm,
                      settings.stockHeightMm,
                      nextImgBounds,
                      settings.originOffsetX,
                      settings.originOffsetY
                    );
                    const curDisp = elementInternalToDisplayOffset(
                      machineOrigin,
                      settings.stockWidthMm,
                      settings.stockHeightMm,
                      nextImgBounds,
                      imageLayer.offsetXMm,
                      imageLayer.offsetYMm
                    );
                    const nextInt = elementDisplayToInternalOffset(
                      machineOrigin,
                      settings.stockWidthMm,
                      settings.stockHeightMm,
                      nextImgBounds,
                      Math.max(nextDispBounds.minX, Math.min(nextDispBounds.maxX, curDisp.x)),
                      Math.max(nextDispBounds.minY, Math.min(nextDispBounds.maxY, curDisp.y))
                    );
                    onUpdateImageLayer?.({
                      scalePct: nextScaleX,
                      scaleYPct: nextScaleY,
                      lockAspectRatio: nextLock,
                      offsetXMm: nextInt.x,
                      offsetYMm: nextInt.y,
                    });
                  };

                  return (
                    <div className="pt-2 border-t border-[#262b36] space-y-2">
                      <div className="grid grid-cols-[1fr_auto_1fr_1fr] gap-1 items-end">
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-0.5">{t.width}</label>
                          <NumericInput
                            min={5}
                            decimals={1}
                            value={curW}
                            onCommit={(nextW) => {
                              const nextSX = (nextW / baseW) * 100;
                              commitImgScale(nextSX, lockAspect ? nextSX : curScaleY);
                            }}
                            className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            commitImgScale(curScaleX, curScaleX, !lockAspect)
                          }
                          title={
                            lockAspect
                              ? 'Aspect ratio locked — click to unlock'
                              : 'Aspect ratio unlocked — click to lock and restore aspect ratio'
                          }
                          aria-label={lockAspect ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                          aria-pressed={lockAspect}
                          className={`h-[26px] w-[24px] flex items-center justify-center rounded border transition-colors ${
                            lockAspect
                              ? 'border-amber-500/50 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                              : 'border-[#323846] bg-[#161920] text-slate-500 hover:text-slate-200 hover:bg-[#1f2430]'
                          }`}
                        >
                          {lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        </button>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-0.5">{t.height}</label>
                          <NumericInput
                            min={5}
                            decimals={1}
                            value={curH}
                            onCommit={(nextH) => {
                              const nextSY = (nextH / baseH) * 100;
                              commitImgScale(lockAspect ? nextSY : curScaleX, nextSY);
                            }}
                            className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-0.5">{t.scalePct}</label>
                          <NumericInput
                            min={5}
                            max={1000}
                            decimals={1}
                            value={imageLayer.scalePct}
                            onCommit={(val) => {
                              const ratio = curScaleX > 0 ? curScaleY / curScaleX : 1;
                              commitImgScale(val, lockAspect ? val : val * ratio);
                            }}
                            className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span>
                            {cornerMode ? `${t.offsetFromPrefix} ${originLbl.toLowerCase()} (mm)` : t.alignmentOffsetMm}
                          </span>
                          {onCenterImageOnVector && (
                            <button
                              type="button"
                              onClick={onCenterImageOnVector}
                              className="px-1.5 py-0.5 text-[10px] font-medium text-slate-300 bg-[#161920] hover:bg-[#1f2430] border border-[#323846] rounded flex items-center gap-1 transition-colors"
                            >
                              <AlignCenter className="w-2.5 h-2.5 text-amber-400" />
                              {t.center}
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              {t.offsetX} <span className="font-mono text-[9px] text-slate-600">({minX}…{maxX})</span>
                            </label>
                            <NumericInput
                              min={minX}
                              max={maxX}
                              decimals={1}
                              value={Math.max(minX, Math.min(maxX, imgDisplayOffset.x))}
                              onCommit={(val) => {
                                const clamped = Math.max(minX, Math.min(maxX, val));
                                const nextInt = elementDisplayToInternalOffset(
                                  machineOrigin,
                                  settings.stockWidthMm,
                                  settings.stockHeightMm,
                                  curImgBounds,
                                  clamped,
                                  imgDisplayOffset.y
                                );
                                onUpdateImageLayer?.({ offsetXMm: nextInt.x });
                              }}
                              title={
                                cornerMode
                                  ? `Distance from stock ${originLbl.toLowerCase()} corner to image ${originLbl.toLowerCase()} corner (${minX} to ${maxX} mm)`
                                  : `Valid X offset to stay inside stock: ${minX} to ${maxX} mm`
                              }
                              className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              {t.offsetY} <span className="font-mono text-[9px] text-slate-600">({minY}…{maxY})</span>
                            </label>
                            <NumericInput
                              min={minY}
                              max={maxY}
                              decimals={1}
                              value={Math.max(minY, Math.min(maxY, imgDisplayOffset.y))}
                              onCommit={(val) => {
                                const clamped = Math.max(minY, Math.min(maxY, val));
                                const nextInt = elementDisplayToInternalOffset(
                                  machineOrigin,
                                  settings.stockWidthMm,
                                  settings.stockHeightMm,
                                  curImgBounds,
                                  imgDisplayOffset.x,
                                  clamped
                                );
                                onUpdateImageLayer?.({ offsetYMm: nextInt.y });
                              }}
                              title={
                                cornerMode
                                  ? `Distance from stock ${originLbl.toLowerCase()} corner to image ${originLbl.toLowerCase()} corner (${minY} to ${maxY} mm)`
                                  : `Valid Y offset to stay inside stock: ${minY} to ${maxY} mm`
                              }
                              className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
                </div>
              </section>
            );
          })()}

          {/* Compact job estimate footer */}
          <section className="tps-zone-estimate rounded-lg p-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">{t.estimatedRuntime}</span>
              <span className="font-mono tabular-nums text-slate-100">
                {Math.floor(toolpath.totalDurationSec / 60)}m {Math.round(toolpath.totalDurationSec % 60)}s
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t.cuttingDistance}</span>
              <span className="font-mono tabular-nums text-slate-100">
                {(toolpath.totalCutDistanceMm / 1000).toFixed(2)} m
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t.maxPasses}</span>
              <span className="font-mono tabular-nums text-slate-100">{toolpath.passCount}</span>
            </div>
          </section>
        </div>
      )}
    </aside>
  );
}
