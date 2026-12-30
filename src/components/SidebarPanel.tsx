import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  AlignCenter,
  Box,
  Calculator,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  Flame,
  Folder,
  FolderOpen,
  FolderPlus,
  Gauge,
  Image as ImageIcon,
  Info,
  Layers,
  LayoutGrid,
  Lock,
  Pencil,
  PenTool,
  RotateCcw,
  Sliders,
  SlidersHorizontal,
  Trash2,
  Ungroup,
  Unlock,
  Upload,
  Wrench,
} from 'lucide-react';
import { NumericInput } from './NumericInput';
import type {
  DiagnosticIssue,
  FeedsCalculationResult,
  ImportedDrawing,
  MachineProfile,
  MaterialPreset,
  OperationMode,
  ParsedSvgDocument,
  ParsedSvgPath,
  TableProfile,
  ToolBit,
  ToolpathSettings,
} from '../types/cnc';
import type { SampleSvgProject } from '../data/presets';
import {
  calculatePenYOffsetMm,
  formatPenYOffset,
  MAX_PEN_DIAMETER_MM,
  MIN_PEN_DIAMETER_MM,
} from '../utils/penOffset';
import { ALL_DITHER_OPTIONS, type ImageLayerState } from '../utils/imageDither';
import { EndmillBitIcon } from './EndmillBitIcon';
import { formatLaserAirAssistLabel } from '../utils/laserCalculator';
import {
  elementDisplayToInternalOffset,
  elementInternalToDisplayOffset,
  getElementDisplayOffsetBounds,
  getJobOffsetBounds,
  getMachineOrigin,
  getOriginLabel,
  isCornerOrigin,
} from '../utils/bedOrigin';
import { useI18n } from '../i18n/LanguageContext';

interface SidebarPanelProps {
  document: ParsedSvgDocument;
  activeSubTab: 'setup' | 'paths';
  onSubTabChange: (tab: 'setup' | 'paths') => void;
  locateTrigger?: number;
  highlightedPathId?: string | null;
  drawings: ImportedDrawing[];
  onUpdateDrawing: (
    id: string,
    patch: Partial<
      Pick<
        ImportedDrawing,
        'scalePct' | 'scaleYPct' | 'lockAspectRatio' | 'offsetXMm' | 'offsetYMm' | 'visible'
      >
    >
  ) => void;
  onRemoveDrawing: (id: string) => void;
  onCenterDrawing: (id: string) => void;
  samples: SampleSvgProject[];
  onLoadSample: (sample: SampleSvgProject) => void;
  onImportClick: () => void;
  // Image layer summary & alignment
  imageLayer: ImageLayerState | null;
  imageSizeMm: { widthMm: number; heightMm: number } | null;
  onUpdateImageLayer: (patch: Partial<ImageLayerState>) => void;
  onRemoveImageLayer: () => void;
  onCenterImageOnVector: () => void;
  // Table, material, machine & global toolpath settings
  tableProfiles: TableProfile[];
  activeTableId: string;
  onSelectTableProfile: (id: string) => void;
  materials: MaterialPreset[];
  tools: ToolBit[];
  machine: MachineProfile;
  settings: ToolpathSettings;
  onOperationChange: (op: OperationMode) => void;
  onUpdateSettings: (patch: Partial<ToolpathSettings>) => void;
  feedsCalc: FeedsCalculationResult;
  onApplyRecommendedFeeds: () => void;
  onOpenCalculator: () => void;
  // Paths tab
  selectedPathIds: Set<string>;
  isImageSelected?: boolean;
  onSelectImage?: (additive?: boolean) => void;
  onSetImageSelected?: (selected: boolean) => void;
  onSelectPath: (id: string | null, additive?: boolean) => void;
  onSelectPathsBulk: (ids: string[]) => void;
  onTogglePathIncluded: (id: string) => void;
  onRenamePath: (id: string, label: string) => void;
  onDeletePath: (id: string) => void;
  onSetSelectedIncluded: (included: boolean) => void;
  onDeleteSelectedPaths: () => void;
  onGroupSelectedPaths: () => { id: string; name: string } | null;
  onUngroupPaths: (groupId: string) => void;
  onUngroupSelectedPaths: () => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onSetGroupIncluded: (groupId: string, included: boolean) => void;
  diagnostics: DiagnosticIssue[];
  onOpenDiagnostics: () => void;
  onQuickFix: (issue: DiagnosticIssue) => void;
}

function hasPathOverrides(path: ParsedSvgPath): boolean {
  return (
    path.overrideCutSide !== undefined ||
    path.overrideTotalDepthMm !== undefined ||
    path.overrideDepthPerPassMm !== undefined ||
    path.overrideFeedRateMmMin !== undefined ||
    path.overrideEnableTabs !== undefined ||
    path.overrideTabCount !== undefined ||
    path.overrideTabWidthMm !== undefined ||
    path.overrideTabHeightMm !== undefined ||
    path.overrideTabOffsetMm !== undefined ||
    path.overrideRampEntry !== undefined ||
    path.overrideLaserTask !== undefined ||
    path.overrideLaserEngraveStyle !== undefined ||
    path.overrideLaserPowerPct !== undefined ||
    path.overrideLaserPasses !== undefined ||
    path.overrideLaserColorPowerMap !== undefined ||
    path.overrideHatchFill !== undefined ||
    path.overrideHatchSpacingMm !== undefined ||
    path.overrideHatchAngleDeg !== undefined ||
    path.overrideHatchLaserPowerPct !== undefined ||
    path.overrideHatchPenS !== undefined ||
    path.overrideDrawOutline !== undefined ||
    path.overrideDrawGrayscale !== undefined ||
    path.overrideDrawGrayscaleMinS !== undefined ||
    path.overrideDrawGrayscaleMaxS !== undefined
  );
}

export function SidebarPanel({
  document,
  activeSubTab,
  onSubTabChange,
  locateTrigger = 0,
  highlightedPathId = null,
  drawings,
  onUpdateDrawing,
  onRemoveDrawing,
  onCenterDrawing,
  samples,
  onLoadSample,
  onImportClick,
  imageLayer,
  imageSizeMm,
  onUpdateImageLayer,
  onRemoveImageLayer,
  onCenterImageOnVector,
  tableProfiles,
  activeTableId,
  onSelectTableProfile,
  materials,
  tools,
  machine,
  settings,
  onOperationChange,
  onUpdateSettings,
  feedsCalc,
  onApplyRecommendedFeeds,
  onOpenCalculator,
  selectedPathIds,
  isImageSelected = false,
  onSelectImage,
  onSetImageSelected,
  onSelectPath,
  onSelectPathsBulk,
  onTogglePathIncluded,
  onRenamePath,
  onDeletePath,
  onSetSelectedIncluded,
  onDeleteSelectedPaths,
  onGroupSelectedPaths,
  onUngroupPaths,
  onUngroupSelectedPaths,
  onRenameGroup,
  onSetGroupIncluded,
  diagnostics,
  onOpenDiagnostics,
  onQuickFix,
}: SidebarPanelProps) {
  const { t } = useI18n();
  const subTab = activeSubTab;
  const setSubTab = onSubTabChange;
  const pathListRef = useRef<HTMLDivElement>(null);
  const [shapeFilter, setShapeFilter] = useState<'all' | 'closed' | 'open'>('all');
  const [editingPathId, setEditingPathId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set());

  const startRename = (path: ParsedSvgPath) => {
    setEditingGroupId(null);
    setEditingGroupName('');
    setEditingPathId(path.id);
    setEditingLabel(path.label);
  };

  const commitRename = () => {
    if (!editingPathId) return;
    const trimmed = editingLabel.trim();
    if (trimmed) {
      onRenamePath(editingPathId, trimmed);
    }
    setEditingPathId(null);
    setEditingLabel('');
  };

  const cancelRename = () => {
    setEditingPathId(null);
    setEditingLabel('');
  };

  const startGroupRename = (groupId: string, name: string) => {
    setEditingPathId(null);
    setEditingLabel('');
    setEditingGroupId(groupId);
    setEditingGroupName(name);
  };

  const commitGroupRename = () => {
    if (!editingGroupId) return;
    const trimmed = editingGroupName.trim();
    if (trimmed) {
      onRenameGroup(editingGroupId, trimmed);
    }
    setEditingGroupId(null);
    setEditingGroupName('');
  };

  const cancelGroupRename = () => {
    setEditingGroupId(null);
    setEditingGroupName('');
  };

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const pendingLocateRef = useRef(0);

  useEffect(() => {
    if (!locateTrigger || !highlightedPathId) return;
    pendingLocateRef.current = locateTrigger;
    setShapeFilter('all');
    const target = document.paths.find((p) => p.id === highlightedPathId);
    if (target?.groupId) {
      setCollapsedGroupIds((prev) => {
        if (!prev.has(target.groupId!)) return prev;
        const next = new Set(prev);
        next.delete(target.groupId!);
        return next;
      });
    }
  }, [locateTrigger, highlightedPathId, document.paths]);

  useEffect(() => {
    if (!pendingLocateRef.current || !highlightedPathId || shapeFilter !== 'all') return;
    const raf = requestAnimationFrame(() => {
      const container = pathListRef.current;
      if (!container) return;
      const row = container.querySelector<HTMLElement>(
        `[data-path-id="${CSS.escape(highlightedPathId)}"]`
      );
      if (row) {
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        pendingLocateRef.current = 0;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [locateTrigger, highlightedPathId, shapeFilter, subTab, collapsedGroupIds]);

  const errCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warnCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const hasHealthIssues = errCount > 0 || warnCount > 0;
  const opTools = tools.filter((t) => {
    if (settings.operation === 'laser') return t.kind === 'laser';
    if (settings.operation === 'draw') return t.kind === 'pen';
    return t.kind === 'endmill' || t.kind === 'ballnose' || t.kind === 'vbit';
  });
  const customOpTools = opTools.filter((t) => t.isCustom);
  const filteredTools = (customOpTools.length > 0 ? customOpTools : opTools)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const pctOfMax = Math.min(100, Math.round((settings.feedRateMmMin / machine.maxFeedXY) * 100));
  const isFeedOverLimit = settings.feedRateMmMin > machine.maxFeedXY;
  const activeSampleId =
    drawings.length === 1 ? samples.find((s) => s.name === drawings[0].doc.fileName)?.id || '' : '';

  const pathSeverity = (path: ParsedSvgPath): 'error' | 'warning' | 'info' | null => {
    let best: 'error' | 'warning' | 'info' | null = null;
    for (const d of diagnostics) {
      if (d.pathId !== path.id) continue;
      if (d.severity === 'error') return 'error';
      if (d.severity === 'warning') best = 'warning';
      else if (!best) best = 'info';
    }
    return best;
  };

  return (
    <aside className="w-[312px] shrink-0 bg-[#161920] border-r border-[#262b36] flex flex-col min-h-0 overflow-hidden">
      {/* Two-tab header matching right panel */}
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
            {t.jobSetup}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('paths')}
            className={`flex-1 py-1 text-xs font-medium rounded transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              subTab === 'paths'
                ? 'tps-zone-tabs-active'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            {t.pathsTab} ({document.paths.length})
            {errCount > 0 ? (
              <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
            ) : warnCount > 0 ? (
              <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
            ) : null}
          </button>
        </div>
      </div>

      {subTab === 'setup' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-3.5">
          {/* Operation mode switcher (filtered by active device capabilities) */}
          {(() => {
            const caps = machine.capabilities?.length ? machine.capabilities : (['route', 'laser', 'draw'] as OperationMode[]);
            const gridCols = caps.length === 1 ? 'grid-cols-1' : caps.length === 2 ? 'grid-cols-2' : 'grid-cols-3';
            return (
              <div className={`tps-zone-jobtype rounded-lg p-1 grid ${gridCols} gap-1`}>
                {caps.includes('route') && (
                  <button
                    type="button"
                    onClick={() => onOperationChange('route')}
                    className={`py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      settings.operation === 'route'
                        ? 'tps-op-route-active'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-[#1c2029] border border-transparent'
                    }`}
                  >
                    <EndmillBitIcon className="w-3.5 h-3.5" />
                    {t.opRoute}
                  </button>
                )}
                {caps.includes('laser') && (
                  <button
                    type="button"
                    onClick={() => onOperationChange('laser')}
                    className={`py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      settings.operation === 'laser'
                        ? 'tps-op-laser-active'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-[#1c2029] border border-transparent'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    {t.opLaser}
                  </button>
                )}
                {caps.includes('draw') && (
                  <button
                    type="button"
                    onClick={() => onOperationChange('draw')}
                    className={`py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      settings.operation === 'draw'
                        ? 'tps-op-draw-active'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-[#1c2029] border border-transparent'
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    {t.opDraw}
                  </button>
                )}
              </div>
            );
          })()}

          {/* 1. Table profile (only for machines with configurable tables, e.g., Gordix) */}
          {machine.supportsTableConfigurator && (
            <section className="tps-zone-table rounded-lg overflow-hidden">
              <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                  <LayoutGrid className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  {t.tableSection}
                </h3>
              </div>
              <div className="p-3 space-y-2">
                <select
                  aria-label={t.selectTableProfile}
                  value={activeTableId}
                  onChange={(e) => onSelectTableProfile(e.target.value)}
                  className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1.5 text-xs text-slate-100"
                >
                  {[...tableProfiles]
                    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
                    .map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {tp.name}
                    </option>
                  ))}
                </select>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  {t.usableAreaLabel}: {machine.workAreaX} × {machine.workAreaY} mm {t.atCenterSuffix}
                </div>
              </div>
            </section>
          )}

          {/* 2. Material & Stock Size (X, Y, Z) */}
          <section className="tps-zone-material rounded-lg overflow-hidden">
            <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                <Box className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                {t.materialAndSize}
              </h3>
              <button
                type="button"
                onClick={onOpenCalculator}
                className="text-[11px] font-medium text-amber-400 hover:text-amber-300 flex items-center gap-1 transition-colors"
              >
                <Calculator className="w-3 h-3" />
                {t.libraryBtn}
              </button>
            </div>
            <div className="p-3 space-y-2.5">
              <select
                aria-label={t.selectMaterial}
                value={settings.materialId}
                onChange={(e) => {
                  const mat = materials.find((m) => m.id === e.target.value);
                  if (!mat) return;
                  onUpdateSettings({
                    materialId: mat.id,
                    stockThicknessMm: mat.defaultThicknessMm,
                    totalDepthMm: Math.min(mat.defaultThicknessMm, machine.maxZTravel),
                    spindleRpm: mat.recommendedRpm,
                    stepoverPct: mat.recommendedStepoverPct,
                  });
                }}
                className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1.5 text-xs text-slate-100"
              >
                {[...materials]
                  .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
                  .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.category})
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">{t.widthX}</label>
                  <NumericInput
                    min={50}
                    max={machine.workAreaX}
                    decimals={1}
                    value={settings.stockWidthMm}
                    onCommit={(val) => {
                      const orig = getMachineOrigin(machine);
                      const nextBounds = getJobOffsetBounds(
                        orig,
                        machine.workAreaX,
                        machine.workAreaY,
                        val,
                        settings.stockHeightMm
                      );
                      onUpdateSettings({
                        stockWidthMm: val,
                        originOffsetX: Math.max(nextBounds.minX, Math.min(nextBounds.maxX, settings.originOffsetX)),
                      });
                    }}
                    className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">{t.lengthY}</label>
                  <NumericInput
                    min={50}
                    max={machine.workAreaY}
                    decimals={1}
                    value={settings.stockHeightMm}
                    onCommit={(val) => {
                      const orig = getMachineOrigin(machine);
                      const nextBounds = getJobOffsetBounds(
                        orig,
                        machine.workAreaX,
                        machine.workAreaY,
                        settings.stockWidthMm,
                        val
                      );
                      onUpdateSettings({
                        stockHeightMm: val,
                        originOffsetY: Math.max(nextBounds.minY, Math.min(nextBounds.maxY, settings.originOffsetY)),
                      });
                    }}
                    className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">{t.thickZ}</label>
                  <NumericInput
                    min={1}
                    max={50}
                    decimals={1}
                    value={settings.stockThicknessMm}
                    onCommit={(val) => onUpdateSettings({ stockThicknessMm: val })}
                    className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              {(() => {
                const origin = getMachineOrigin(machine);
                const cornerMode = isCornerOrigin(origin);
                const originLbl = getOriginLabel(origin);
                const jobBounds = getJobOffsetBounds(
                  origin,
                  machine.workAreaX,
                  machine.workAreaY,
                  settings.stockWidthMm,
                  settings.stockHeightMm
                );
                return (
                  <div className="space-y-1">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-1">
                          {t.jobOffsetX}
                        </label>
                        <NumericInput
                          min={jobBounds.minX}
                          max={jobBounds.maxX}
                          decimals={1}
                          value={Math.max(jobBounds.minX, Math.min(jobBounds.maxX, settings.originOffsetX))}
                          onCommit={(val) =>
                            onUpdateSettings({
                              originOffsetX: Math.max(jobBounds.minX, Math.min(jobBounds.maxX, val)),
                            })
                          }
                          title={
                            cornerMode
                              ? `Distance from bed ${originLbl.toLowerCase()} origin to stock ${originLbl.toLowerCase()} corner (${jobBounds.minX} to ${jobBounds.maxX} mm)`
                              : `Shift artwork from center (${jobBounds.minX} to ${jobBounds.maxX} mm)`
                          }
                          className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-1">
                          {t.jobOffsetY}
                        </label>
                        <NumericInput
                          min={jobBounds.minY}
                          max={jobBounds.maxY}
                          decimals={1}
                          value={Math.max(jobBounds.minY, Math.min(jobBounds.maxY, settings.originOffsetY))}
                          onCommit={(val) =>
                            onUpdateSettings({
                              originOffsetY: Math.max(jobBounds.minY, Math.min(jobBounds.maxY, val)),
                            })
                          }
                          title={
                            cornerMode
                              ? `Distance from bed ${originLbl.toLowerCase()} origin to stock ${originLbl.toLowerCase()} corner (${jobBounds.minY} to ${jobBounds.maxY} mm)`
                              : `Shift artwork from center (${jobBounds.minY} to ${jobBounds.maxY} mm)`
                          }
                          className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-500">
                      {t.originLabel}: {originLbl}
                      {cornerMode ? ` ${t.originCornerHint}` : ` ${t.originCenterHint}`}
                    </p>
                  </div>
                );
              })()}
            </div>
          </section>

          {/* 3. Imported Files, Demo Artwork, Sizing & Multi-Drawing Alignment */}
          <section className="tps-zone-files rounded-lg overflow-hidden">
            <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                {t.filesAndArtwork}
              </h3>
              <button
                type="button"
                onClick={onImportClick}
                className="px-2.5 py-1 text-[11px] font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-md shadow-sm flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                {t.importBtn}
              </button>
            </div>

            <div className="p-3 space-y-2.5">
              <div>
                <label htmlFor="sample-picker" className="block text-[10px] text-slate-400 mb-1">
                  {t.loadExampleArtwork}
                </label>
                <select
                  id="sample-picker"
                  value={activeSampleId}
                  onChange={(e) => {
                    const found = samples.find((s) => s.id === e.target.value);
                    if (found) onLoadSample(found);
                  }}
                  className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1.5 text-xs text-slate-100"
                >
                  <option value="" disabled>
                    {t.selectExampleArtwork}
                  </option>
                  {[...samples]
                    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
                    .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Imported Vector Drawings (SVG / DXF) */}
              {drawings.length > 0 && (
                <div className="space-y-2">
                  {[...drawings]
                    .sort((a, b) =>
                      a.doc.fileName.localeCompare(b.doc.fileName, undefined, {
                        numeric: true,
                        sensitivity: 'base',
                      })
                    )
                    .map((d) => {
                    const baseW = d.doc.bounds?.width || d.doc.widthMm || 1;
                    const baseH = d.doc.bounds?.height || d.doc.heightMm || 1;
                    const lockAspect = d.lockAspectRatio ?? true;
                    const curScaleX = d.scalePct;
                    const curScaleY = lockAspect ? d.scalePct : (d.scaleYPct ?? d.scalePct);
                    const curW = baseW * (curScaleX / 100);
                    const curH = baseH * (curScaleY / 100);

                    const machineOrigin = getMachineOrigin(machine);
                    const cornerMode = isCornerOrigin(machineOrigin);
                    const originLbl = getOriginLabel(machineOrigin);
                    const unscaledMinX = d.doc.bounds?.minX ?? -baseW / 2;
                    const unscaledMaxX = d.doc.bounds?.maxX ?? baseW / 2;
                    const unscaledMinY = d.doc.bounds?.minY ?? -baseH / 2;
                    const unscaledMaxY = d.doc.bounds?.maxY ?? baseH / 2;

                    const getScaledElemBounds = (sxPct: number, syPct: number) => {
                      const sx = Math.max(0.01, sxPct / 100);
                      const sy = Math.max(0.01, syPct / 100);
                      return {
                        minX: unscaledMinX * sx,
                        maxX: unscaledMaxX * sx,
                        minY: unscaledMinY * sy,
                        maxY: unscaledMaxY * sy,
                      };
                    };

                    const curElemBounds = getScaledElemBounds(curScaleX, curScaleY);
                    const displayOffset = elementInternalToDisplayOffset(
                      machineOrigin,
                      settings.stockWidthMm,
                      settings.stockHeightMm,
                      curElemBounds,
                      d.offsetXMm,
                      d.offsetYMm
                    );
                    const { minX, maxX, minY, maxY } = getElementDisplayOffsetBounds(
                      machineOrigin,
                      settings.stockWidthMm,
                      settings.stockHeightMm,
                      curElemBounds,
                      settings.originOffsetX,
                      settings.originOffsetY
                    );
                    const commitDrawingScale = (rawScaleX: number, rawScaleY: number, nextLock = lockAspect) => {
                      const nextScaleX = Math.max(5, Math.min(1000, rawScaleX));
                      const nextScaleY = nextLock ? nextScaleX : Math.max(5, Math.min(1000, rawScaleY));
                      const nextElemBounds = getScaledElemBounds(nextScaleX, nextScaleY);
                      const nextDispBounds = getElementDisplayOffsetBounds(
                        machineOrigin,
                        settings.stockWidthMm,
                        settings.stockHeightMm,
                        nextElemBounds,
                        settings.originOffsetX,
                        settings.originOffsetY
                      );
                      const curDisp = elementInternalToDisplayOffset(
                        machineOrigin,
                        settings.stockWidthMm,
                        settings.stockHeightMm,
                        nextElemBounds,
                        d.offsetXMm,
                        d.offsetYMm
                      );
                      const clampedDispX = Math.max(nextDispBounds.minX, Math.min(nextDispBounds.maxX, curDisp.x));
                      const clampedDispY = Math.max(nextDispBounds.minY, Math.min(nextDispBounds.maxY, curDisp.y));
                      const nextInt = elementDisplayToInternalOffset(
                        machineOrigin,
                        settings.stockWidthMm,
                        settings.stockHeightMm,
                        nextElemBounds,
                        clampedDispX,
                        clampedDispY
                      );
                      onUpdateDrawing(d.id, {
                        scalePct: nextScaleX,
                        scaleYPct: nextScaleY,
                        lockAspectRatio: nextLock,
                        offsetXMm: nextInt.x,
                        offsetYMm: nextInt.y,
                      });
                    };

                    return (
                      <div
                        key={d.id}
                        className="bg-[#161920] border border-[#323846] rounded-md p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            <span
                              className={`text-[11px] font-medium truncate ${
                                d.visible ? 'text-slate-200' : 'text-slate-500 line-through'
                              }`}
                              title={d.doc.fileName}
                            >
                              {d.doc.fileName}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onUpdateDrawing(d.id, { visible: !d.visible })}
                              title={d.visible ? 'Hide drawing' : 'Show drawing'}
                              className="p-1 rounded border border-[#323846] bg-[#0f1115] hover:bg-[#1f2430] text-slate-400 hover:text-slate-100 transition-colors"
                            >
                              {d.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveDrawing(d.id)}
                              title="Remove drawing"
                              className="p-1 rounded border border-[#323846] bg-[#0f1115] hover:bg-red-500/20 hover:border-red-500/50 text-slate-400 hover:text-red-300 transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-[1fr_auto_1fr_1fr] gap-1 items-end">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5">{t.width}</label>
                            <NumericInput
                              min={5}
                              decimals={1}
                              value={curW}
                              onCommit={(nextW) => {
                                const nextSX = (nextW / baseW) * 100;
                                commitDrawingScale(nextSX, lockAspect ? nextSX : curScaleY);
                              }}
                              className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              commitDrawingScale(curScaleX, curScaleX, !lockAspect)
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
                                : 'border-[#323846] bg-[#0f1115] text-slate-500 hover:text-slate-200 hover:bg-[#1f2430]'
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
                                commitDrawingScale(lockAspect ? nextSY : curScaleX, nextSY);
                              }}
                              className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5">{t.scalePct}</label>
                            <NumericInput
                              min={5}
                              max={1000}
                              decimals={1}
                              value={d.scalePct}
                              onCommit={(val) => {
                                const ratio = curScaleX > 0 ? curScaleY / curScaleX : 1;
                                commitDrawingScale(val, lockAspect ? val : val * ratio);
                              }}
                              className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                            />
                          </div>
                        </div>

                        <div className="pt-1.5 border-t border-[#262b36] space-y-1.5">
                          <div className="flex items-center justify-between text-[10px] text-slate-400">
                            <span>
                              {cornerMode ? `${t.offsetFromPrefix} ${originLbl.toLowerCase()} (mm)` : t.alignmentOffsetMm}
                            </span>
                            <button
                              type="button"
                              onClick={() => onCenterDrawing(d.id)}
                              className="px-1.5 py-0.5 rounded border border-[#323846] bg-[#0f1115] hover:bg-[#1f2430] text-slate-300 flex items-center gap-1 transition-colors"
                            >
                              <AlignCenter className="w-2.5 h-2.5 text-amber-400" />
                              {t.center}
                            </button>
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
                                value={Math.max(minX, Math.min(maxX, displayOffset.x))}
                                onCommit={(val) => {
                                  const clamped = Math.max(minX, Math.min(maxX, val));
                                  const nextInt = elementDisplayToInternalOffset(
                                    machineOrigin,
                                    settings.stockWidthMm,
                                    settings.stockHeightMm,
                                    curElemBounds,
                                    clamped,
                                    displayOffset.y
                                  );
                                  onUpdateDrawing(d.id, { offsetXMm: nextInt.x });
                                }}
                                title={
                                  cornerMode
                                    ? `Distance from stock ${originLbl.toLowerCase()} corner to drawing ${originLbl.toLowerCase()} corner (${minX} to ${maxX} mm)`
                                    : `Valid X offset to stay inside stock: ${minX} to ${maxX} mm`
                                }
                                className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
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
                                value={Math.max(minY, Math.min(maxY, displayOffset.y))}
                                onCommit={(val) => {
                                  const clamped = Math.max(minY, Math.min(maxY, val));
                                  const nextInt = elementDisplayToInternalOffset(
                                    machineOrigin,
                                    settings.stockWidthMm,
                                    settings.stockHeightMm,
                                    curElemBounds,
                                    displayOffset.x,
                                    clamped
                                  );
                                  onUpdateDrawing(d.id, { offsetYMm: nextInt.y });
                                }}
                                title={
                                  cornerMode
                                    ? `Distance from stock ${originLbl.toLowerCase()} corner to drawing ${originLbl.toLowerCase()} corner (${minY} to ${maxY} mm)`
                                    : `Valid Y offset to stay inside stock: ${minY} to ${maxY} mm`
                                }
                                className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Imported Raster Image Layer size & alignment matching vector drawings */}
              {imageLayer && (() => {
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
                  onUpdateImageLayer({
                    scalePct: nextScaleX,
                    scaleYPct: nextScaleY,
                    lockAspectRatio: nextLock,
                    offsetXMm: nextInt.x,
                    offsetYMm: nextInt.y,
                  });
                };

                return (
                  <div className="bg-[#161920] border border-amber-500/40 rounded-md p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ImageIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span
                          className={`text-[11px] font-medium truncate ${
                            imageLayer.enabled ? 'text-slate-200' : 'text-slate-500 line-through'
                          }`}
                          title={imageLayer.fileName}
                        >
                          {imageLayer.fileName}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onUpdateImageLayer({ enabled: !imageLayer.enabled })}
                          title={imageLayer.enabled ? 'Hide image layer' : 'Show image layer'}
                          className="p-1 rounded border border-[#323846] bg-[#0f1115] hover:bg-[#1f2430] text-slate-400 hover:text-slate-100 transition-colors"
                        >
                          {imageLayer.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={onRemoveImageLayer}
                          title="Remove image layer"
                          className="p-1 rounded border border-[#323846] bg-[#0f1115] hover:bg-red-500/20 hover:border-red-500/50 text-slate-400 hover:text-red-300 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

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
                          className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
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
                            : 'border-[#323846] bg-[#0f1115] text-slate-500 hover:text-slate-200 hover:bg-[#1f2430]'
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
                          className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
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
                          className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="pt-1.5 border-t border-[#262b36] space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] text-slate-400">
                        <span>
                          {cornerMode ? `${t.offsetFromPrefix} ${originLbl.toLowerCase()} (mm)` : t.alignmentOffsetMm}
                        </span>
                        <button
                          type="button"
                          onClick={onCenterImageOnVector}
                          className="px-1.5 py-0.5 rounded border border-[#323846] bg-[#0f1115] hover:bg-[#1f2430] text-slate-300 flex items-center gap-1 transition-colors"
                        >
                          <AlignCenter className="w-2.5 h-2.5 text-amber-400" />
                          {t.center}
                        </button>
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
                              onUpdateImageLayer({ offsetXMm: nextInt.x });
                            }}
                            title={
                              cornerMode
                                ? `Distance from stock ${originLbl.toLowerCase()} corner to image ${originLbl.toLowerCase()} corner (${minX} to ${maxX} mm)`
                                : `Valid X offset to stay inside stock: ${minX} to ${maxX} mm`
                            }
                            className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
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
                              onUpdateImageLayer({ offsetYMm: nextInt.y });
                            }}
                            title={
                              cornerMode
                                ? `Distance from stock ${originLbl.toLowerCase()} corner to image ${originLbl.toLowerCase()} corner (${minY} to ${maxY} mm)`
                                : `Valid Y offset to stay inside stock: ${minY} to ${maxY} mm`
                            }
                            className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </section>

          {/* 4. Active Tool, Feeds & Operation Defaults */}
          <section className="tps-zone-tool rounded-lg overflow-hidden">
            <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Gauge className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <h3 className="text-xs font-semibold text-slate-100 truncate">
                  {t.toolAndFeeds}
                </h3>
                <span className="text-[10px] text-slate-400 whitespace-nowrap">
                  {t.defaultsLabel}
                </span>
              </div>
              {settings.operation === 'route' && (
                <button
                  type="button"
                  onClick={onApplyRecommendedFeeds}
                  title="Fill recommended feeds and speeds"
                  className="text-[11px] font-medium text-indigo-400 hover:text-indigo-300 transition-colors shrink-0 whitespace-nowrap"
                >
                  {t.autoFill}
                </button>
              )}
            </div>

            <div className="p-3 space-y-2.5">
              <select
                aria-label={t.activeTool}
                value={filteredTools.some((t) => t.id === settings.toolId) ? settings.toolId : filteredTools[0]?.id}
                onChange={(e) => {
                  const nextToolId = e.target.value;
                  if (settings.operation === 'draw') {
                    const nextTool = filteredTools.find((t) => t.id === nextToolId);
                    onUpdateSettings({
                      toolId: nextToolId,
                      ...(nextTool ? { penTipWidthMm: nextTool.diameterMm } : {}),
                    });
                  } else {
                    onUpdateSettings({ toolId: nextToolId });
                  }
                }}
                className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1.5 text-xs text-slate-100"
              >
                {filteredTools.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>

              {settings.operation === 'laser' && (() => {
                const activeMat = materials.find((m) => m.id === settings.materialId) || materials[0];
                const canCut = !activeMat?.isLaserUnsafe && (activeMat?.laserCutPowerPct ?? 0) > 0;
                const canEngrave = !activeMat?.isLaserUnsafe && (activeMat?.laserEngravePowerPct ?? 0) > 0;
                const airLabel = formatLaserAirAssistLabel(feedsCalc.recommendedLaserAirAssist);
                return (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] bg-[#161920] border border-[#323846] rounded-md px-2.5 py-1.5">
                      <span className="text-slate-400">{t.airAssist}</span>
                      <span className="font-mono text-slate-200">
                        {canEngrave || canCut ? airLabel : t.unsafe}
                      </span>
                    </div>
                    {feedsCalc.status === 'caution' && (
                      <div className="flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1.5 leading-snug">
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                        <span>{feedsCalc.notes[0]}</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {settings.operation === 'route' && (
                <>
                  <div className="bg-[#161920] border border-[#323846] rounded-md p-2.5 space-y-1.5">
                    <div className="flex items-baseline justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-slate-400 font-sans">{t.activeXyFeed}</span>
                      <span className={isFeedOverLimit || feedsCalc.isSpeedClamped ? 'text-amber-400 font-semibold' : 'text-slate-100 font-semibold'}>
                        {Math.min(settings.feedRateMmMin, machine.maxFeedXY)} / {machine.maxFeedXY}
                      </span>
                    </div>
                    <div className="h-1.5 bg-[#1c2029] rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-150 ${
                          isFeedOverLimit || feedsCalc.isSpeedClamped ? 'bg-amber-500' : 'bg-sky-400'
                        }`}
                        style={{ width: `${Math.min(100, pctOfMax)}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="block text-[10px] text-slate-400">{t.feedLabel}</label>
                    {Math.round(settings.feedRateMmMin) !== Math.round(feedsCalc.effectiveFeedMmMin) && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ feedRateMmMin: feedsCalc.effectiveFeedMmMin })}
                        title={`Reset to recommended ${feedsCalc.effectiveFeedMmMin} mm/min`}
                        aria-label={`Reset feed to recommended ${feedsCalc.effectiveFeedMmMin} mm/min`}
                        className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <NumericInput
                    min={30}
                    max={4000}
                    integer
                    value={settings.feedRateMmMin}
                    onCommit={(val) => onUpdateSettings({ feedRateMmMin: val })}
                    className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="block text-[10px] text-slate-400">{t.plungeLabel}</label>
                    {Math.round(settings.plungeRateMmMin) !== Math.round(feedsCalc.recommendedPlungeMmMin) && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ plungeRateMmMin: feedsCalc.recommendedPlungeMmMin })}
                        title={`Reset to recommended ${feedsCalc.recommendedPlungeMmMin} mm/min`}
                        aria-label={`Reset plunge to recommended ${feedsCalc.recommendedPlungeMmMin} mm/min`}
                        className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <NumericInput
                    min={20}
                    max={machine.maxFeedZ}
                    integer
                    value={settings.plungeRateMmMin}
                    onCommit={(val) => onUpdateSettings({ plungeRateMmMin: val })}
                    className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums"
                  />
                </div>
                {settings.operation === 'route' && (
                  <>
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[10px] text-slate-400">{t.spindleRpm}</label>
                        <div className="flex items-center gap-1.5">
                          {feedsCalc.makitaDial && (
                            <span className={`text-[10px] font-mono tabular-nums ${feedsCalc.rpmWarning ? 'text-amber-400 font-semibold' : 'text-amber-400/90'}`}>
                              {t.dialLabel} {feedsCalc.makitaDial}
                            </span>
                          )}
                          {(() => {
                            const recRpm =
                              feedsCalc.suggestedLowerRpm ??
                              materials.find((m) => m.id === settings.materialId)?.recommendedRpm;
                            if (!recRpm || Math.round(settings.spindleRpm) === Math.round(recRpm)) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => onUpdateSettings({ spindleRpm: recRpm })}
                                title={`Reset to recommended ${recRpm.toLocaleString()} RPM`}
                                aria-label={`Reset spindle RPM to recommended ${recRpm} RPM`}
                                className="text-slate-400 hover:text-amber-400 transition-colors shrink-0"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                      <NumericInput
                        min={6000}
                        max={30000}
                        integer
                        value={settings.spindleRpm}
                        onCommit={(val) => onUpdateSettings({ spindleRpm: val })}
                        className={`w-full bg-[#161920] border focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums ${
                          feedsCalc.rpmWarning ? 'border-amber-500/70' : 'border-[#323846]'
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">{t.safeZ}</label>
                      <NumericInput
                        min={Math.min(2, machine.maxSafeZMm ?? machine.maxZTravel)}
                        max={Math.min(machine.maxSafeZMm ?? machine.maxZTravel, machine.maxZTravel)}
                        decimals={1}
                        value={settings.safeZMm}
                        onCommit={(val) => onUpdateSettings({ safeZMm: val })}
                        className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums"
                      />
                    </div>
                    {feedsCalc.rpmWarning && (
                      <div className="col-span-2 flex items-start gap-1.5 text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1.5 leading-snug">
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                        <span>{feedsCalc.rpmWarning}</span>
                      </div>
                    )}
                  </>
                )}
                  </div>
                </>
              )}

              {settings.operation === 'draw' && (() => {
                const activePenTool = filteredTools.find((t) => t.id === settings.toolId) || filteredTools[0];
                const tipWidthMm = settings.penTipWidthMm ?? activePenTool?.diameterMm ?? 0.5;
                return (
                  <div className="pt-2 border-t border-[#262b36] space-y-2.5">
                    <div className="grid grid-cols-2 gap-2 items-end">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-1">{t.penDiameter}</label>
                        <NumericInput
                          min={machine.penHolder?.minDiameterMm ?? MIN_PEN_DIAMETER_MM}
                          max={machine.penHolder?.maxDiameterMm ?? MAX_PEN_DIAMETER_MM}
                          decimals={1}
                          value={settings.penDiameterMm}
                          onCommit={(val) => onUpdateSettings({ penDiameterMm: val })}
                          className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 mb-1">{t.internalYOffset}</div>
                        <div className="h-[26px] flex items-center bg-[#161920] border border-[#323846] rounded px-2 text-xs font-mono tabular-nums text-amber-400">
                          {formatPenYOffset(calculatePenYOffsetMm(settings.penDiameterMm, machine.penHolder))}
                        </div>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-1">{t.penTipDiameter}</label>
                      <NumericInput
                        min={0.05}
                        max={10}
                        decimals={2}
                        value={tipWidthMm}
                        onCommit={(val) => onUpdateSettings({ penTipWidthMm: val })}
                        className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums"
                      />
                    </div>
                  </div>
                );
              })()}
            </div>
          </section>
        </div>
      ) : (
        /* PATHS TAB: Path Health, Layer Toggles, Path Filters, Path List */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Path Health summary (only shown when issues exist) */}
          {hasHealthIssues && (
            <div className="tps-zone-health mx-2.5 mt-2.5 rounded-lg overflow-hidden shrink-0">
              <div className="tps-zone-hdr px-3 py-2 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-rose-300 tracking-wide">{t.pathHealth}</h2>
                <button
                  type="button"
                  onClick={onOpenDiagnostics}
                  className="text-[11px] font-medium text-rose-400 hover:text-rose-300 transition-colors whitespace-nowrap shrink-0"
                >
                  {t.viewReport} ({diagnostics.length})
                </button>
              </div>
              <div className="p-2.5 space-y-2">
                  <div className="flex items-center gap-3 text-xs tabular-nums">
                    {errCount > 0 && (
                      <span className="text-red-400 flex items-center gap-1 font-medium">
                        <AlertCircle className="w-3.5 h-3.5" />
                        {errCount} {errCount === 1 ? t.errorSingular : t.errorPlural}
                      </span>
                    )}
                    {warnCount > 0 && (
                      <span className="text-amber-400 flex items-center gap-1 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {warnCount} {warnCount === 1 ? t.warningSingular : t.warningPlural}
                      </span>
                    )}
                  </div>

                  {diagnostics.slice(0, 2).map((issue) => (
                    <div
                      key={issue.id}
                      onClick={() => issue.pathId && onSelectPath(issue.pathId, false)}
                      className="bg-[#0f1115] border border-[#262b36] hover:border-[#343b49] rounded-md p-2 text-[11px] space-y-1.5 cursor-pointer transition-colors"
                    >
                      <div className="flex items-start gap-1.5 text-slate-200 font-medium leading-snug">
                        {issue.severity === 'error' ? (
                          <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                        ) : issue.severity === 'warning' ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        ) : (
                          <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                        )}
                        <span className="truncate">{issue.title}</span>
                      </div>
                      {issue.fixType && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickFix(issue);
                          }}
                          className="text-[11px] font-medium text-amber-400 hover:text-amber-300 flex items-center gap-1"
                        >
                          <Wrench className="w-3 h-3" />
                          {issue.fixLabel || t.quickFix}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
          )}

          {/* Path filters & selection card */}
          {(() => {
            const colorCounts = new Map<string, number>();
            for (const p of document.paths) {
              const c = (p.strokeColor || '').trim();
              if (!c || c === 'none' || c === 'transparent') continue;
              colorCounts.set(c.toLowerCase(), (colorCounts.get(c.toLowerCase()) || 0) + 1);
            }
            const activeColor = settings.drawColorFilter?.trim().toLowerCase() || null;
            const colorMatchedPaths = activeColor
              ? document.paths.filter((p) => (p.strokeColor || '').trim().toLowerCase() === activeColor)
              : document.paths;
            const closedCount = colorMatchedPaths.filter((p) => p.isClosed).length;
            const openCount = colorMatchedPaths.length - closedCount;
            const visiblePaths =
              shapeFilter === 'closed'
                ? colorMatchedPaths.filter((p) => p.isClosed)
                : shapeFilter === 'open'
                ? colorMatchedPaths.filter((p) => !p.isClosed)
                : colorMatchedPaths;
            const hasActiveFilter = shapeFilter !== 'all' || Boolean(activeColor);

            return (
              <>
                <div className="tps-zone-filters mx-2.5 mt-2.5 mb-1.5 p-2.5 rounded-lg space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-cyan-400 tracking-wide">
                      {t.filterPaths}
                    </span>
                    {hasActiveFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setShapeFilter('all');
                          onUpdateSettings({ drawColorFilter: null });
                        }}
                        className="text-[10px] font-medium text-amber-400 hover:text-amber-300 transition-colors"
                      >
                        {t.reset}
                      </button>
                    )}
                  </div>

                  {/* Shape filter buttons */}
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    {(
                      [
                        { id: 'all', label: `${t.all} (${colorMatchedPaths.length})` },
                        { id: 'closed', label: `${t.closed} (${closedCount})` },
                        { id: 'open', label: `${t.open} (${openCount})` },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setShapeFilter(opt.id)}
                        className={`py-1 px-1.5 rounded border text-center font-medium transition-colors whitespace-nowrap ${
                          shapeFilter === opt.id
                            ? 'bg-amber-500 border-amber-500 text-slate-950 font-semibold'
                            : 'bg-[#1b2029] border-[#343b49] text-slate-200 hover:bg-[#262c38]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Color filter chips */}
                  {colorCounts.size > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ drawColorFilter: null })}
                        className={`px-2 py-1 rounded border text-[10px] font-medium transition-colors ${
                          !activeColor
                            ? 'bg-amber-500 border-amber-500 text-slate-950 font-semibold'
                            : 'bg-[#1b2029] border-[#343b49] text-slate-200 hover:bg-[#262c38]'
                        }`}
                      >
                        {t.allColors}
                      </button>
                      {Array.from(colorCounts.entries()).map(([color, count]) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              drawColorFilter: activeColor === color ? null : color,
                            })
                          }
                          title={`Show only paths colored ${color}`}
                          className={`px-1.5 py-1 rounded border text-[10px] font-mono flex items-center gap-1 transition-colors ${
                            activeColor === color
                              ? 'bg-amber-500 border-amber-500 text-slate-950 font-semibold'
                              : 'bg-[#1b2029] border-[#343b49] text-slate-200 hover:bg-[#262c38]'
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-sm border border-black/30 shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          ({count})
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Selection actions for currently shown paths */}
                  {(() => {
                    const imgSelected = Boolean(isImageSelected && imageLayer);
                    const totalSelected = selectedPathIds.size + (imgSelected ? 1 : 0);
                    const hasSelection = totalSelected > 0;
                    const hasSelectableItems = visiblePaths.length > 0 || Boolean(imageLayer);
                    const hasPathSelection = selectedPathIds.size > 0;
                    const anySelectedGrouped = document.paths.some(
                      (p) => selectedPathIds.has(p.id) && Boolean(p.groupId)
                    );
                    return (
                      <div className="pt-2 border-t border-[#262b36] space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-400 font-medium tabular-nums">
                            {hasSelection
                              ? `${totalSelected} ${t.selectedCountSuffix}`
                              : `${visiblePaths.length + (imageLayer ? 1 : 0)} ${t.shownCountSuffix}`}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPathsBulk(visiblePaths.map((p) => p.id));
                                if (imageLayer) onSetImageSelected?.(true);
                              }}
                              disabled={!hasSelectableItems}
                              className="px-2 py-0.5 whitespace-nowrap rounded border border-[#343b49] bg-[#1b2029] hover:bg-[#262c38] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-slate-200 font-medium transition-colors"
                            >
                              {t.selectAll}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const next = new Set(selectedPathIds);
                                for (const p of visiblePaths) {
                                  if (next.has(p.id)) next.delete(p.id);
                                  else next.add(p.id);
                                }
                                onSelectPathsBulk([...next]);
                                if (imageLayer) onSetImageSelected?.(!isImageSelected);
                              }}
                              disabled={!hasSelectableItems}
                              className="px-2 py-0.5 whitespace-nowrap rounded border border-[#343b49] bg-[#1b2029] hover:bg-[#262c38] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-slate-200 font-medium transition-colors"
                            >
                              {t.invert}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPathsBulk([]);
                                onSetImageSelected?.(false);
                              }}
                              disabled={!hasSelection}
                              className="px-2 py-0.5 whitespace-nowrap rounded border border-amber-500/50 bg-[#1b2029] hover:bg-amber-500/15 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-amber-400 font-medium transition-colors"
                            >
                              {t.clear}
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSetSelectedIncluded(true)}
                              disabled={!hasSelection}
                              className="flex-1 py-1 text-[10px] font-medium border border-[#343b49] bg-[#1b2029] hover:bg-[#262c38] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-slate-200 rounded transition-colors"
                            >
                              {t.show}
                            </button>
                            <button
                              type="button"
                              onClick={() => onSetSelectedIncluded(false)}
                              disabled={!hasSelection}
                              className="flex-1 py-1 text-[10px] font-medium border border-[#343b49] bg-[#1b2029] hover:bg-[#262c38] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-slate-200 rounded transition-colors"
                            >
                              {t.hide}
                            </button>
                            <button
                              type="button"
                              onClick={onDeleteSelectedPaths}
                              disabled={!hasSelection}
                              className="flex-1 py-1 text-[10px] font-medium border border-red-500/40 bg-[#1b2029] hover:bg-red-500/15 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-red-400 rounded transition-colors flex items-center justify-center gap-1"
                            >
                              <Trash2 className="w-3 h-3 shrink-0" />
                              {t.delete}
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!hasPathSelection}
                              onClick={() => {
                                const created = onGroupSelectedPaths();
                                if (!created) return;
                                setCollapsedGroupIds((prev) => {
                                  if (!prev.has(created.id)) return prev;
                                  const next = new Set(prev);
                                  next.delete(created.id);
                                  return next;
                                });
                                startGroupRename(created.id, created.name);
                              }}
                              className="flex-1 py-1 text-[10px] font-medium border border-amber-500/40 bg-[#1b2029] hover:bg-amber-500/15 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-amber-300 rounded transition-colors flex items-center justify-center gap-1"
                            >
                              <FolderPlus className="w-3 h-3 shrink-0" />
                              {t.group}
                            </button>
                            <button
                              type="button"
                              onClick={onUngroupSelectedPaths}
                              disabled={!anySelectedGrouped}
                              className="flex-1 py-1 text-[10px] font-medium border border-[#343b49] bg-[#1b2029] hover:bg-[#262c38] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1b2029] text-slate-200 rounded transition-colors flex items-center justify-center gap-1"
                            >
                              <Ungroup className="w-3 h-3 shrink-0" />
                              {t.ungroup}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Parsed paths list */}
                <div
                  ref={pathListRef}
                  className="flex-1 min-h-0 overflow-y-auto px-2 py-2 border-t border-[#262b36] space-y-1"
                >
                  {imageLayer && (() => {
                    const baseW = Math.max(1, imageLayer.baseWidthMm);
                    const aspect =
                      imageLayer.naturalWidth > 0
                        ? imageLayer.naturalHeight / imageLayer.naturalWidth
                        : 1;
                    const effScaleY =
                      (imageLayer.lockAspectRatio ?? true)
                        ? imageLayer.scalePct
                        : (imageLayer.scaleYPct ?? imageLayer.scalePct);
                    const curW = imageSizeMm?.widthMm ?? baseW * (imageLayer.scalePct / 100);
                    const curH = imageSizeMm?.heightMm ?? baseW * aspect * (effScaleY / 100);
                    const modeLabel = ALL_DITHER_OPTIONS[imageLayer.ditherMode]?.label ?? imageLayer.ditherMode;
                    return (
                      <div
                        data-image-layer="true"
                        onClick={(e) => onSelectImage?.(e.shiftKey || e.ctrlKey || e.metaKey)}
                        className={`group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
                          isImageSelected
                            ? 'bg-amber-500/15 text-slate-100'
                            : 'hover:bg-[#1f2430] text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isImageSelected}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => onSelectImage?.(true)}
                          aria-label={`Select ${imageLayer.fileName}`}
                          className="accent-amber-500 w-3.5 h-3.5 rounded shrink-0 cursor-pointer"
                        />
                        <ImageIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs truncate">
                            <span
                              title={imageLayer.fileName}
                              className={`truncate ${!imageLayer.enabled ? 'line-through text-slate-500' : ''}`}
                            >
                              {imageLayer.fileName}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 truncate">
                            {t.imageWord} · {curW.toFixed(0)} × {curH.toFixed(0)} mm · {modeLabel}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveImageLayer();
                          }}
                          title="Remove image"
                          aria-label={`Remove ${imageLayer.fileName}`}
                          className="p-1 rounded text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-red-400 hover:bg-red-500/10 transition-all shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateImageLayer({ enabled: !imageLayer.enabled });
                          }}
                          title={imageLayer.enabled ? 'Hide from toolpath' : 'Show in toolpath'}
                          aria-label={imageLayer.enabled ? `Hide ${imageLayer.fileName}` : `Show ${imageLayer.fileName}`}
                          className="p-1 rounded text-slate-500 hover:text-slate-100 hover:bg-[#2a3140] transition-colors shrink-0"
                        >
                          {imageLayer.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    );
                  })()}

                  {document.paths.length === 0 && !imageLayer ? (
                    <div className="p-4 text-center text-xs text-slate-500">
                      {t.noVectorPaths}
                    </div>
                  ) : document.paths.length === 0 ? null : visiblePaths.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500">
                      {t.noPathsMatchFilter}
                    </div>
                  ) : (() => {
                    const sortByLabel = (a: ParsedSvgPath, b: ParsedSvgPath) =>
                      a.label.localeCompare(b.label, undefined, {
                        numeric: true,
                        sensitivity: 'base',
                      });

                    const renderPathRow = (path: ParsedSvgPath) => {
                      const sev = pathSeverity(path);
                      const isSel = selectedPathIds.has(path.id);
                      const customized = hasPathOverrides(path);
                      const isEditing = editingPathId === path.id;
                      return (
                        <div
                          key={path.id}
                          data-path-id={path.id}
                          onClick={(e) => {
                            if (isEditing) return;
                            onSelectPath(path.id, e.shiftKey || e.ctrlKey || e.metaKey);
                          }}
                          className={`group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-amber-500/15 text-slate-100'
                              : 'hover:bg-[#1f2430] text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isSel}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => onSelectPath(path.id, true)}
                            aria-label={`Select ${path.label}`}
                            className="accent-amber-500 w-3.5 h-3.5 rounded shrink-0 cursor-pointer"
                          />
                          <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs truncate">
                              {sev === 'error' && <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />}
                              {sev === 'warning' && <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />}
                              {isEditing ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingLabel}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setEditingLabel(e.target.value)}
                                  onBlur={commitRename}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === 'Enter') {
                                      commitRename();
                                    } else if (e.key === 'Escape') {
                                      cancelRename();
                                    }
                                  }}
                                  onFocus={(e) => e.target.select()}
                                  aria-label="Rename path"
                                  className="w-full min-w-0 bg-[#0f1115] border border-amber-500 rounded px-1.5 py-0.5 text-xs text-slate-100 focus:outline-none"
                                />
                              ) : (
                                <span
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    startRename(path);
                                  }}
                                  title={t.doubleClickRename}
                                  className={`truncate ${!path.included ? 'line-through text-slate-500' : ''}`}
                                >
                                  {path.label}
                                </span>
                              )}
                              {!isEditing && customized && (
                                <SlidersHorizontal
                                  className="w-3 h-3 text-amber-400 shrink-0"
                                  aria-label="Custom parameters"
                                />
                              )}
                            </div>
                            <div className="text-[10px] font-mono tabular-nums text-slate-500">
                              {path.isClosed ? t.closed : t.open} · {path.lengthMm.toFixed(0)} mm
                              {path.overrideCutSide ? ` · ${path.overrideCutSide}` : ''}
                              {path.overrideTotalDepthMm !== undefined ? ` · ${path.overrideTotalDepthMm}mm` : ''}
                            </div>
                          </div>
                          {!isEditing && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                startRename(path);
                              }}
                              title="Rename path"
                              aria-label={`Rename ${path.label}`}
                              className="p-1 rounded text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-slate-100 hover:bg-[#2a3140] transition-all shrink-0"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          {!isEditing && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeletePath(path.id);
                              }}
                              title="Delete path"
                              aria-label={`Delete ${path.label}`}
                              className="p-1 rounded text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-red-400 hover:bg-red-500/10 transition-all shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePathIncluded(path.id);
                            }}
                            title={path.included ? 'Hide from toolpath' : 'Show in toolpath'}
                            className="p-1 rounded text-slate-500 hover:text-slate-100 hover:bg-[#2a3140] transition-colors shrink-0"
                          >
                            {path.included ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      );
                    };

                    const groupMap = new Map<string, { id: string; name: string; paths: ParsedSvgPath[] }>();
                    const ungrouped: ParsedSvgPath[] = [];
                    for (const path of visiblePaths) {
                      if (path.groupId) {
                        const existing = groupMap.get(path.groupId);
                        if (existing) {
                          existing.paths.push(path);
                        } else {
                          groupMap.set(path.groupId, {
                            id: path.groupId,
                            name: path.groupName || 'Group',
                            paths: [path],
                          });
                        }
                      } else {
                        ungrouped.push(path);
                      }
                    }

                    const groups = [...groupMap.values()].sort((a, b) =>
                      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
                    );
                    ungrouped.sort(sortByLabel);

                    if (groups.length === 0) {
                      return <div className="space-y-0.5">{ungrouped.map(renderPathRow)}</div>;
                    }

                    return (
                      <div className="space-y-1.5">
                        {groups.map((grp) => {
                          const isCollapsed = collapsedGroupIds.has(grp.id);
                          const isEditingGrp = editingGroupId === grp.id;
                          const allGroupMembers = document.paths.filter((p) => p.groupId === grp.id);
                          const visibleIds = grp.paths.map((p) => p.id);
                          const selectedInGrp = visibleIds.filter((id) => selectedPathIds.has(id)).length;
                          const allSelected = visibleIds.length > 0 && selectedInGrp === visibleIds.length;
                          const someSelected = selectedInGrp > 0 && !allSelected;
                          const anyIncluded = allGroupMembers.some((p) => p.included);
                          const sortedMembers = [...grp.paths].sort(sortByLabel);

                          return (
                            <div
                              key={grp.id}
                              className="tps-zone-group rounded-md overflow-hidden"
                            >
                              <div
                                onClick={() => {
                                  if (isEditingGrp) return;
                                  toggleGroupCollapsed(grp.id);
                                }}
                                className={`tps-zone-group-hdr group flex items-center gap-1.5 px-1.5 py-1.5 cursor-pointer transition-colors ${
                                  !isCollapsed ? 'border-b border-[#262b36]' : ''
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleGroupCollapsed(grp.id);
                                  }}
                                  aria-label={isCollapsed ? `Expand ${grp.name}` : `Collapse ${grp.name}`}
                                  className="p-0.5 text-slate-400 hover:text-slate-100 shrink-0"
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <input
                                  type="checkbox"
                                  checked={allSelected}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someSelected;
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => {
                                    const next = new Set(selectedPathIds);
                                    if (allSelected) {
                                      for (const id of visibleIds) next.delete(id);
                                    } else {
                                      for (const id of visibleIds) next.add(id);
                                    }
                                    onSelectPathsBulk([...next]);
                                  }}
                                  aria-label={`Select group ${grp.name}`}
                                  className="accent-amber-500 w-3.5 h-3.5 rounded shrink-0 cursor-pointer"
                                />
                                {isCollapsed ? (
                                  <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                ) : (
                                  <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                )}
                                <div className="min-w-0 flex-1 flex items-center gap-1.5">
                                  {isEditingGrp ? (
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingGroupName}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={(e) => setEditingGroupName(e.target.value)}
                                      onBlur={commitGroupRename}
                                      onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === 'Enter') {
                                          commitGroupRename();
                                        } else if (e.key === 'Escape') {
                                          cancelGroupRename();
                                        }
                                      }}
                                      onFocus={(e) => e.target.select()}
                                      aria-label="Rename group"
                                      className="w-full min-w-0 bg-[#0f1115] border border-amber-500 rounded px-1.5 py-0.5 text-xs text-slate-100 focus:outline-none"
                                    />
                                  ) : (
                                    <>
                                      <span
                                        onDoubleClick={(e) => {
                                          e.stopPropagation();
                                          startGroupRename(grp.id, grp.name);
                                        }}
                                        title="Double-click to rename group"
                                        className={`text-xs font-semibold truncate ${
                                          !anyIncluded ? 'line-through text-slate-500' : 'text-slate-100'
                                        }`}
                                      >
                                        {grp.name}
                                      </span>
                                      <span className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0">
                                        {grp.paths.length}
                                      </span>
                                    </>
                                  )}
                                </div>
                                {!isEditingGrp && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      startGroupRename(grp.id, grp.name);
                                    }}
                                    title="Rename group"
                                    aria-label={`Rename group ${grp.name}`}
                                    className="p-1 rounded text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-slate-100 hover:bg-[#2a3140] transition-all shrink-0"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                )}
                                {!isEditingGrp && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onUngroupPaths(grp.id);
                                    }}
                                    title="Ungroup paths"
                                    aria-label={`Ungroup ${grp.name}`}
                                    className="p-1 rounded text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-amber-300 hover:bg-[#2a3140] transition-all shrink-0"
                                  >
                                    <Ungroup className="w-3 h-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSetGroupIncluded(grp.id, !anyIncluded);
                                  }}
                                  title={anyIncluded ? 'Hide group from toolpath' : 'Show group in toolpath'}
                                  aria-label={anyIncluded ? `Hide ${grp.name}` : `Show ${grp.name}`}
                                  className="p-1 rounded text-slate-500 hover:text-slate-100 hover:bg-[#2a3140] transition-colors shrink-0"
                                >
                                  {anyIncluded ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                              {!isCollapsed && (
                                <div className="p-1 space-y-0.5">
                                  {sortedMembers.map(renderPathRow)}
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {ungrouped.length > 0 && (
                          <div className="pt-1 space-y-0.5">
                            <div className="px-2 py-0.5 text-[10px] font-medium text-slate-500">
                              {t.ungrouped} ({ungrouped.length})
                            </div>
                            {ungrouped.map(renderPathRow)}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </>
            );
          })()}
        </div>
      )}
    </aside>
  );
}
