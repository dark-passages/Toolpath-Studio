import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  PenTool,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  LaserEngraveStyle,
  MachineProfile,
  MaterialCategory,
  MaterialPreset,
  OperationMode,
  ToolBit,
} from '../types/cnc';
import {
  calculateFeedsAndSpeeds,
  getMakitaDial,
  getMakitaDialRangeLabel,
} from '../utils/feedsCalculator';
import { NumericInput } from './NumericInput';
import {
  bitSpecFromTool,
  buildToolFromSpec,
  IMPERIAL_BIT_SIZES,
  METRIC_BIT_SIZES,
  VBIT_ANGLES,
  type BitShape,
  type BitSpec,
  type DiameterUnit,
} from '../utils/toolBuilder';
import { EndmillBitIcon } from './EndmillBitIcon';
import {
  calculateLaserSettings,
  formatLaserAirAssistLabel,
  LASER_ENGRAVE_STYLES,
  LASER_REF_THICKNESS_MM,
  type LaserTask,
} from '../utils/laserCalculator';
import { useI18n } from '../i18n/LanguageContext';

interface MaterialsViewProps {
  materials: MaterialPreset[];
  tools: ToolBit[];
  machine: MachineProfile;
  activeMaterialId: string;
  activeToolId: string;
  activeOperation: OperationMode;
  activeRpm: number;
  onApplyPreset: (params: {
    operation: OperationMode;
    materialId: string;
    toolId: string;
    customTool?: ToolBit;
    rpm: number;
    feedRateMmMin: number;
    plungeRateMmMin: number;
    depthPerPassMm: number;
    stockThicknessMm: number;
    laserTask?: LaserTask;
    laserEngraveStyle?: LaserEngraveStyle;
    laserPowerPct?: number;
    laserPasses?: number;
    penDiameterMm?: number;
    penLiftZMm?: number;
    hatchSpacingMm?: number;
  }) => void;
  onAddCustomMaterial: (mat: MaterialPreset) => void;
  onDeleteCustomMaterial: (id: string) => void;
  onAddCustomTool: (tool: ToolBit) => void;
  onDeleteCustomTool: (id: string) => void;
}

function BitProfileIcon({ shape, className }: { shape: BitShape; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {shape === 'square' && <path d="M7 3h10v16H7z" />}
      {shape === 'round' && <path d="M7 3h10v11a5 5 0 0 1-10 0V3z" />}
      {shape === 'vbit' && <path d="M6 3h12v7l-6 11-6-11V3z" />}
    </svg>
  );
}

function getDefaultRouteTool(tools: ToolBit[]): ToolBit | undefined {
  return tools.find((t) => t.kind === 'endmill' || t.kind === 'ballnose' || t.kind === 'vbit');
}

export function MaterialsView({
  materials,
  tools,
  machine,
  activeMaterialId,
  activeToolId,
  activeOperation,
  activeRpm,
  onAddCustomMaterial,
  onDeleteCustomMaterial,
  onAddCustomTool,
  onDeleteCustomTool,
}: MaterialsViewProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | MaterialCategory>('all');
  const [calcMatId, setCalcMatId] = useState(activeMaterialId);
  const [libraryOp, setLibraryOp] = useState<OperationMode>(activeOperation);

  // Route state (configurable cutting bit geometry + RPM)
  const [bitSpec, setBitSpec] = useState<BitSpec>(() => {
    const active = tools.find((t) => t.id === activeToolId);
    if (active && (active.kind === 'endmill' || active.kind === 'ballnose' || active.kind === 'vbit')) {
      return bitSpecFromTool(active);
    }
    const def = getDefaultRouteTool(tools) || tools[0];
    return bitSpecFromTool(def);
  });
  const [calcRpm, setCalcRpm] = useState(activeRpm);
  const [speedDisplayMode, setSpeedDisplayMode] = useState<'rpm' | 'dial'>('rpm');

  // Laser library column filters (table display only)
  const [laserTask, setLaserTask] = useState<LaserTask>('engrave');
  const [laserEngraveStyle, setLaserEngraveStyle] = useState<LaserEngraveStyle>('medium');

  // Add custom preset form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<MaterialCategory>('wood');
  const [newThickness, setNewThickness] = useState(12);
  const [newChipLoad, setNewChipLoad] = useState(0.075);
  const [newStepdown, setNewStepdown] = useState(3);
  const [newRpm, setNewRpm] = useState(15000);

  const filtered = useMemo(() => {
    return materials
      .filter((m) => {
        if (catFilter !== 'all' && m.category !== catFilter) return false;
        if (
          search &&
          !m.name.toLowerCase().includes(search.toLowerCase()) &&
          !m.description.toLowerCase().includes(search.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }, [materials, catFilter, search]);

  const routeTools = useMemo(
    () => tools.filter((t) => t.kind === 'endmill' || t.kind === 'ballnose' || t.kind === 'vbit'),
    [tools]
  );

  const calcTool = useMemo(
    () => buildToolFromSpec(bitSpec, routeTools),
    [bitSpec, routeTools]
  );

  const calcMat = materials.find((m) => m.id === calcMatId) || materials[0];

  const handleToggleBitUnit = (nextUnit: DiameterUnit) => {
    if (nextUnit === bitSpec.unit) return;
    const converted =
      nextUnit === 'in'
        ? Number((bitSpec.diameterValue / 25.4).toFixed(4))
        : Number((bitSpec.diameterValue * 25.4).toFixed(3));
    setBitSpec((prev) => ({ ...prev, unit: nextUnit, diameterValue: converted }));
  };

  const handleSelectMaterial = (mat: MaterialPreset) => {
    setCalcMatId(mat.id);
    setCalcRpm(mat.recommendedRpm);
    if (mat.recommendedToolDiameterMm && mat.recommendedFlutes && mat.recommendedCutterType) {
      setBitSpec({
        shape: 'square',
        unit: 'mm',
        diameterValue: mat.recommendedToolDiameterMm,
        flutes: mat.recommendedFlutes,
        angleDeg: 60,
        cutterType: mat.recommendedCutterType,
      });
    }
  };

  const calc = useMemo(
    () =>
      calculateFeedsAndSpeeds({
        operation: 'route',
        material: calcMat,
        tool: calcTool,
        rpm: calcRpm,
        machine,
      }),
    [calcMat, calcTool, calcRpm, machine]
  );

  const handleCreateCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const preset: MaterialPreset = {
      id: `custom-${Date.now()}`,
      name: newName.trim(),
      category: newCategory,
      description: 'User-defined custom material preset saved locally.',
      isCustom: true,
      defaultThicknessMm: Math.max(1, newThickness),
      targetChipLoadMm: Math.max(0.01, newChipLoad),
      recommendedRpmMin: newCategory === 'metal' ? 12000 : 15000,
      recommendedRpmMax: newCategory === 'metal' ? 15000 : 22000,
      recommendedRpm: Math.max(newCategory === 'metal' ? 12000 : 15000, newRpm),
      maxDepthPerPassMm: Math.min(newCategory === 'metal' ? 0.3 : 4.0, Math.max(0.1, newStepdown)),
      plungeRatio: 0.35,
      recommendedStepoverPct: 40,
      laserCutFeedMmMin: 240,
      laserCutPowerPct: 90,
      laserCutPasses: 2,
      laserCutRefThicknessMm: 3,
      laserAirAssist: true,
      laserEngraveFeedMmMin: 1500,
      laserEngravePowerPct: 30,
      laserEngraveAirAssist: 'low',
      drawFeedMmMin: 1500,
    };
    onAddCustomMaterial(preset);
    handleSelectMaterial(preset);
    setNewName('');
    setShowAddForm(false);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0f1115]">
      <div className="max-w-[1440px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: CNC Cutting Bits & Feeds & Speeds Calculator */}
        <div className="lg:col-span-5 bg-[#161920] border border-[#262b36] rounded-xl p-6 space-y-5 lg:sticky lg:top-6">
          <div>
            <h1 className="text-xl font-semibold text-slate-100">{t.matBitCollectionTitle}</h1>
            <p className="text-xs text-slate-400 mt-1">
              {t.matBitCollectionSubtitle}
            </p>
          </div>

          {(() => {
            const myCollectionBits = routeTools
              .filter((t) => t.isCustom)
              .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
            const matchingSaved = myCollectionBits.find(
              (t) =>
                t.kind === calcTool.kind &&
                Math.abs(t.diameterMm - calcTool.diameterMm) < 0.03 &&
                (t.kind === 'vbit'
                  ? Math.abs((t.angleDeg || 60) - (calcTool.angleDeg || 60)) < 0.5
                  : t.flutes === calcTool.flutes)
            );
            const handleAddToCollection = () => {
              if (matchingSaved) return;
              const id =
                calcTool.kind === 'vbit'
                  ? `my-vbit-${String(calcTool.diameterMm).replace('.', '_')}-${calcTool.angleDeg || 60}d`
                  : `my-${calcTool.kind}-${String(calcTool.diameterMm).replace('.', '_')}-${calcTool.flutes}f`;
              const entry: ToolBit = {
                ...calcTool,
                id,
                name:
                  calcTool.kind === 'vbit'
                    ? `${calcTool.diameterMm} mm ${calcTool.angleDeg || 60}° V-Bit`
                    : `${calcTool.diameterMm} mm ${calcTool.kind === 'ballnose' ? 'Round' : 'Square'} · ${calcTool.flutes}F`,
                isCustom: true,
              };
              onAddCustomTool(entry);
            };

            return (
              <div className="space-y-4">
                <div className="space-y-3 bg-[#0f1115] border border-[#262b36] rounded-lg p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-300">{t.matBitGeometry}</span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                      {bitSpec.shape === 'vbit'
                        ? `${bitSpec.angleDeg}° ${t.matShapeVbit} · ${calcTool.diameterMm} mm`
                        : `${bitSpec.shape === 'round' ? t.matShapeRound : t.matShapeSquare} · ${calcTool.diameterMm} mm · ${bitSpec.flutes}F`}
                    </span>
                  </div>

                  {/* Shape selector */}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">{t.matTipShape}</label>
                    <div className="grid grid-cols-3 gap-1 bg-[#161920] border border-[#262b36] rounded-md p-0.5">
                      {(
                        [
                          { id: 'square', label: t.matShapeSquare },
                          { id: 'round', label: t.matShapeRound },
                          { id: 'vbit', label: t.matShapeVbit },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setBitSpec((prev) => ({ ...prev, shape: opt.id }))}
                          className={`py-1.5 px-2 text-xs font-medium rounded flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                            bitSpec.shape === opt.id
                              ? 'bg-[#262b36] text-amber-400'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <BitProfileIcon shape={opt.id} className="w-3.5 h-3.5 shrink-0" />
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Diameter (Metric / Imperial) + Flutes (Square/Round) or Angle (V-Bit) */}
                  <div className="grid grid-cols-12 gap-2.5 items-end">
                    <div className="col-span-8">
                      <div className="flex items-center justify-between mb-1">
                        <label htmlFor="bit-diam-input" className="text-[11px] text-slate-400">
                          {t.matDiameter} {bitSpec.unit === 'in' ? `(= ${calcTool.diameterMm} mm)` : `(${(calcTool.diameterMm / 25.4).toFixed(3)}")`}
                        </label>
                        <div className="flex items-center bg-[#161920] border border-[#262b36] rounded p-0.5 text-[10px] font-mono">
                          <button
                            type="button"
                            onClick={() => handleToggleBitUnit('mm')}
                            className={`px-1.5 py-0.5 rounded transition-colors ${
                              bitSpec.unit === 'mm' ? 'bg-[#262b36] text-amber-400' : 'text-slate-500 hover:text-slate-200'
                            }`}
                          >
                            mm
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleBitUnit('in')}
                            className={`px-1.5 py-0.5 rounded transition-colors ${
                              bitSpec.unit === 'in' ? 'bg-[#262b36] text-amber-400' : 'text-slate-500 hover:text-slate-200'
                            }`}
                          >
                            in
                          </button>
                        </div>
                      </div>
                      <NumericInput
                        min={bitSpec.unit === 'in' ? 0.01 : 0.2}
                        max={bitSpec.unit === 'in' ? 2 : 50}
                        decimals={bitSpec.unit === 'in' ? 4 : 2}
                        value={bitSpec.diameterValue}
                        onCommit={(val) =>
                          setBitSpec((prev) => ({
                            ...prev,
                            diameterValue: val,
                          }))
                        }
                        className="w-full h-8 leading-normal bg-[#161920] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1 text-xs font-mono tabular-nums text-slate-100"
                      />
                    </div>
                    <div className="col-span-4">
                      {bitSpec.shape === 'vbit' ? (
                        <>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            {t.matAngle}
                          </label>
                          <NumericInput
                            min={10}
                            max={150}
                            integer
                            value={bitSpec.angleDeg}
                            onCommit={(val) =>
                              setBitSpec((prev) => ({
                                ...prev,
                                angleDeg: val,
                              }))
                            }
                            className="w-full h-8 leading-normal bg-[#161920] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1 text-xs font-mono tabular-nums text-slate-100"
                          />
                        </>
                      ) : (
                        <>
                          <label htmlFor="bit-flutes-select" className="block text-[11px] text-slate-400 mb-1">
                            {t.matFlutes}
                          </label>
                          <select
                            id="bit-flutes-select"
                            value={bitSpec.flutes}
                            onChange={(e) => setBitSpec((prev) => ({ ...prev, flutes: Number(e.target.value) }))}
                            className="w-full bg-[#161920] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1.5 text-xs font-mono text-slate-100"
                          >
                            <option value={1}>1F</option>
                            <option value={2}>2F</option>
                            <option value={3}>3F</option>
                            <option value={4}>4F</option>
                          </select>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Quick-pick standard diameters */}
                  <div className="flex flex-wrap gap-1">
                    {bitSpec.unit === 'mm'
                      ? METRIC_BIT_SIZES.map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setBitSpec((prev) => ({ ...prev, diameterValue: sz }))}
                            className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                              Math.abs(bitSpec.diameterValue - sz) < 0.01
                                ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                                : 'bg-[#161920] border-[#262b36] text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {sz}
                          </button>
                        ))
                      : IMPERIAL_BIT_SIZES.map((sz) => (
                          <button
                            key={sz.label}
                            type="button"
                            onClick={() => setBitSpec((prev) => ({ ...prev, diameterValue: sz.value }))}
                            className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                              Math.abs(bitSpec.diameterValue - sz.value) < 0.002
                                ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                                : 'bg-[#161920] border-[#262b36] text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {sz.label}
                          </button>
                        ))}
                  </div>

                  {/* Cutter flute type (Square flat endmills) */}
                  {bitSpec.shape === 'square' && (
                    <div className="pt-2 border-t border-[#262b36]">
                      <label className="block text-[11px] text-slate-400 mb-1">{t.matCutterType}</label>
                      <div className="grid grid-cols-3 gap-1 bg-[#161920] border border-[#262b36] rounded-md p-0.5">
                        {(
                          [
                            { id: 'upcut', label: t.matUpcut },
                            { id: 'downcut', label: t.matDowncut },
                            { id: 'straight', label: t.matStraight },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setBitSpec((prev) => ({ ...prev, cutterType: opt.id }))}
                            className={`py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                              (bitSpec.cutterType || 'upcut') === opt.id
                                ? 'bg-[#262b36] text-amber-400'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Quick-pick angles (V-Bit only) */}
                  {bitSpec.shape === 'vbit' && (
                    <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-[#262b36]">
                      <span className="text-[11px] text-slate-500 mr-1">Angle:</span>
                      {VBIT_ANGLES.map((deg) => (
                        <button
                          key={deg}
                          type="button"
                          onClick={() => setBitSpec((prev) => ({ ...prev, angleDeg: deg }))}
                          className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                            bitSpec.angleDeg === deg
                              ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                              : 'bg-[#161920] border-[#262b36] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {deg}°
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Add configured bit button */}
                  <div className="pt-2 border-t border-[#262b36] flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      {matchingSaved ? t.matSavedInCollection : t.matSaveThisConfig}
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(matchingSaved)}
                      onClick={handleAddToCollection}
                      className={`px-2.5 py-1.5 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
                        matchingSaved
                          ? 'bg-[#161920] border-[#262b36] text-slate-500 cursor-default'
                          : 'bg-[#1f2430] hover:bg-[#2a3140] border-[#323846] text-slate-100'
                      }`}
                    >
                      <Plus className={`w-3.5 h-3.5 shrink-0 ${matchingSaved ? 'text-slate-500' : 'text-amber-400'}`} />
                      {matchingSaved ? t.matAlreadyInCollection : t.matAddToCollection}
                    </button>
                  </div>
                </div>

                {/* My Collection Table */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-medium text-slate-300">
                      {t.matMyCollection} ({myCollectionBits.length})
                    </h2>
                    {myCollectionBits.length > 0 && (
                      <span className="text-[11px] text-slate-500">{t.matClickRowToLoad}</span>
                    )}
                  </div>
                  <div className="bg-[#0f1115] border border-[#262b36] rounded-lg overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#262b36] text-[11px] text-slate-400 font-medium">
                          <th className="py-2 px-3">{t.matBitCol}</th>
                          <th className="py-2 px-2.5 text-right">{t.matDiameter}</th>
                          <th className="py-2 px-2.5 text-right">{t.matDetailsCol}</th>
                          <th className="py-2 px-3 w-10 text-right" aria-label="Actions" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#20242e] text-xs">
                        {myCollectionBits.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="py-5 px-3 text-center text-[11px] text-slate-500">
                              {t.matNoBitsYet}
                            </td>
                          </tr>
                        ) : (
                          myCollectionBits.map((bit) => {
                            const isActive = matchingSaved?.id === bit.id;
                            const shape: BitShape =
                              bit.kind === 'vbit' ? 'vbit' : bit.kind === 'ballnose' ? 'round' : 'square';
                            const cutterLabel =
                              bit.cutterType === 'downcut'
                                ? 'Down-cut'
                                : bit.cutterType === 'straight'
                                ? 'Straight'
                                : bit.cutterType === 'upcut'
                                ? 'Up-cut'
                                : '';
                            return (
                              <tr
                                key={bit.id}
                                onClick={() => setBitSpec(bitSpecFromTool(bit))}
                                className={`cursor-pointer transition-colors ${
                                  isActive ? 'bg-amber-500/10' : 'hover:bg-[#1c2029]'
                                }`}
                              >
                                <td className="py-2.5 px-3">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <BitProfileIcon
                                      shape={shape}
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        isActive ? 'text-amber-400' : 'text-slate-400'
                                      }`}
                                    />
                                    <span
                                      className={`font-medium truncate ${
                                        isActive ? 'text-amber-300' : 'text-slate-100'
                                      }`}
                                    >
                                      {bit.name}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                                  {bit.diameterMm} mm
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                                  {bit.kind === 'vbit'
                                    ? `${bit.angleDeg || 60}°`
                                    : `${bit.flutes}F${cutterLabel ? ` · ${cutterLabel}` : ''}`}
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteCustomTool(bit.id);
                                    }}
                                    title={`Remove ${bit.name} from My Collection`}
                                    className="p-1 text-slate-500 hover:text-red-400 transition-colors rounded"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Calculation output readout */}
          <div className="bg-[#0f1115] border border-[#262b36] rounded-lg p-4 space-y-4">
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 pb-2 border-b border-[#262b36]">
              <span className="truncate">{calcMat.name}</span>
              <span className="font-mono tabular-nums text-amber-400 shrink-0">
                Dial {getMakitaDial(calcRpm)} · {calcRpm.toLocaleString()} RPM
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="text-[11px] text-slate-400">{t.matRecommendedFeed}</div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                  {calc.effectiveFeedMmMin.toLocaleString()}
                  <span className="text-xs font-normal text-slate-400 ml-1">mm/min</span>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">{t.matPlungeStepdown}</div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                  {calc.recommendedStepdownMm}
                  <span className="text-xs font-normal text-slate-400 ml-1">mm/pass</span>
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                  {calc.recommendedPlungeMmMin} mm/min
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#262b36] text-xs font-mono tabular-nums">
              <div>
                <span className="text-slate-500 block font-sans text-[11px]">{t.matEffectiveChipLoad}</span>
                <span className="text-slate-200">{calc.effectiveChipLoadMm} mm/tooth</span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans text-[11px]">{t.matSurfaceSpeed}</span>
                <span className="text-slate-200">{calc.surfaceSpeedMMin} m/min</span>
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[#262b36]">
              {calc.notes.map((n, i) => {
                const isWarning =
                  n.startsWith('Makita RT0700 warning') ||
                  n.startsWith('Chip load is low') ||
                  n.startsWith('Lowering router RPM') ||
                  n.startsWith('Soft metal');
                return (
                  <div
                    key={i}
                    className={`flex items-start gap-2 text-xs leading-relaxed ${
                      isWarning ? 'text-amber-400' : 'text-slate-300'
                    }`}
                  >
                    {isWarning ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    <span>{n}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {calc.suggestedLowerRpm && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCalcRpm(calc.suggestedLowerRpm!)}
                className="flex-1 py-2.5 px-3 bg-[#1f2430] hover:bg-[#2a3140] border border-[#323846] text-slate-100 text-xs font-medium rounded-md transition-colors whitespace-nowrap"
              >
                Use {calc.suggestedLowerRpm.toLocaleString()} RPM
              </button>
            </div>
          )}
        </div>

        {/* Right: Searchable Material Preset Library */}
        <div className="lg:col-span-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-100">{t.matLibraryTitle}</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {materials.length} {t.matLibrarySubtitleSuffix}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {libraryOp === 'route' && (
                <button
                  type="button"
                  onClick={() => setSpeedDisplayMode((m) => (m === 'rpm' ? 'dial' : 'rpm'))}
                  className="px-3 py-2 bg-[#161920] hover:bg-[#1f2430] border border-[#262b36] text-amber-400 text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                >
                  {speedDisplayMode === 'rpm' ? t.matShowDial : t.matShowRpm}
                </button>
              )}
              <button
                onClick={() => setShowAddForm((v) => !v)}
                className="px-3.5 py-2 bg-[#1f2430] hover:bg-[#2a3140] text-slate-100 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-amber-400" />
                {t.matNewCustomPreset}
              </button>
            </div>
          </div>

          {/* Table reference mode switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 bg-[#161920] border border-[#262b36] rounded-lg p-1">
              {(
                [
                  { id: 'route', label: t.opCncRoute, icon: EndmillBitIcon },
                  { id: 'laser', label: `${machine.laserMaxPowerW}W ${t.opLaser}`, icon: Flame },
                  { id: 'draw', label: t.opPenPlot, icon: PenTool },
                ] as const
              )
                .filter((tab) =>
                  machine.capabilities?.length ? machine.capabilities.includes(tab.id) : true
                )
                .map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLibraryOp(id)}
                  className={`py-1.5 px-3 text-xs font-medium rounded-md flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    libraryOp === id
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>

            {libraryOp === 'laser' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-0.5 bg-[#161920] border border-[#262b36] rounded-md p-0.5">
                  {(
                    [
                      { id: 'engrave', label: t.engrave },
                      { id: 'cut', label: t.cutLabel },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLaserTask(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        laserTask === opt.id
                          ? 'bg-[#262b36] text-amber-400'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="inline-flex items-center gap-0.5 bg-[#161920] border border-[#262b36] rounded-md p-0.5">
                  {LASER_ENGRAVE_STYLES.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => setLaserEngraveStyle(style.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        laserEngraveStyle === style.id
                          ? 'bg-[#262b36] text-amber-400'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {style.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {libraryOp === 'laser' && (
            <div className="flex items-start gap-2.5 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3.5 py-2.5 text-xs text-amber-300 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>{t.matSafetyTitle}</strong> {t.matSafetyBody}
              </span>
            </div>
          )}

          {showAddForm && (
            <form
              onSubmit={handleCreateCustom}
              className="bg-[#161920] border border-[#262b36] rounded-xl p-4 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{t.matPresetName}</label>
                  <input
                    required
                    placeholder="e.g. Bamboo Cutting Board"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="w-full bg-[#0f1115] border border-[#262b36] rounded-md px-3 py-1.5 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{t.matCategory}</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as MaterialCategory)}
                    className="w-full bg-[#0f1115] border border-[#262b36] rounded-md px-3 py-1.5 text-xs text-slate-100"
                  >
                    <option value="wood">{t.matCatWood}</option>
                    <option value="plastic">{t.matCatPlastic}</option>
                    <option value="metal">{t.matCatMetal}</option>
                    <option value="craft">{t.matCatCraft}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{t.matThicknessMm}</label>
                  <NumericInput
                    min={1}
                    decimals={1}
                    value={newThickness}
                    onCommit={(val) => setNewThickness(val)}
                    className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{t.matChipLoadMm}</label>
                  <NumericInput
                    min={0.01}
                    decimals={3}
                    value={newChipLoad}
                    onCommit={(val) => setNewChipLoad(val)}
                    className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{t.matStepdownMm}</label>
                  <NumericInput
                    min={0.1}
                    decimals={2}
                    value={newStepdown}
                    onCommit={(val) => setNewStepdown(val)}
                    className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">RPM</label>
                  <NumericInput
                    min={10000}
                    max={30000}
                    integer
                    value={newRpm}
                    onCommit={(val) => setNewRpm(val)}
                    className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3 py-1.5 bg-[#1f2430] hover:bg-[#2a3140] border border-[#323846] rounded-md text-xs font-medium text-slate-200 transition-colors"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-md"
                >
                  {t.matSavePreset}
                </button>
              </div>
            </form>
          )}

          {/* Filter bar */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                placeholder={t.matSearchPlaceholder}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full bg-[#161920] border border-[#262b36] rounded-md pl-9 pr-3 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1 bg-[#161920] border border-[#262b36] rounded-md p-0.5">
              {(['all', 'craft', 'metal', 'plastic', 'wood'] as const).map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCatFilter(cat)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    catFilter === cat
                      ? 'bg-[#262b36] text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat === 'all'
                    ? t.all
                    : cat === 'craft'
                    ? t.matCatCraft
                    : cat === 'metal'
                    ? t.matCatMetal
                    : cat === 'plastic'
                    ? t.matCatPlastic
                    : t.matCatWood}
                </button>
              ))}
            </div>
          </div>

          {/* Preset table (columns adapt to active mode) */}
          <div className="bg-[#161920] border border-[#262b36] rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#262b36] text-[11px] text-slate-400 font-medium">
                  <th className="py-2.5 px-4">{t.matMaterialCol}</th>
                  {libraryOp === 'route' && (
                    <>
                      <th className="py-2.5 px-3 text-right">{t.matDocCol}</th>
                      <th className="py-2.5 px-3 text-right">{t.matChipLoadCol}</th>
                      <th className="py-2.5 px-3 text-right">
                        {speedDisplayMode === 'rpm' ? t.matRpmRangeCol : t.matMakitaDialCol}
                      </th>
                    </>
                  )}
                  {libraryOp === 'laser' && (
                    <>
                      <th className="py-2.5 px-3 text-right">
                        {t.engrave} ({laserEngraveStyle.charAt(0).toUpperCase() + laserEngraveStyle.slice(1)})
                      </th>
                      <th className="py-2.5 px-3 text-right">{t.cutLabel} (ref)</th>
                      <th className="py-2.5 px-3 text-right">{t.airAssist} ({laserTask === 'engrave' ? t.engrave : t.cutLabel})</th>
                    </>
                  )}
                  {libraryOp === 'draw' && (
                    <th className="py-2.5 px-4 text-right">{t.matPlotFeedCol}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#20242e] text-xs">
                {filtered.map((m) => {
                  const isSel = calcMat.id === m.id;
                  return (
                    <tr
                      key={m.id}
                      onClick={() => handleSelectMaterial(m)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? 'bg-amber-500/10' : 'hover:bg-[#1c2029]'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <div>
                            <div className="font-medium text-slate-100">{m.name}</div>
                            <div className="text-[11px] text-slate-500 capitalize">
                              {m.category} · {m.defaultThicknessMm} mm typical
                              {m.isCustom ? ' · Custom' : ''}
                            </div>
                          </div>
                          {m.isCustom && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteCustomMaterial(m.id);
                              }}
                              title="Delete custom preset"
                              className="p-1 text-slate-500 hover:text-red-400 transition-colors shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>

                      {libraryOp === 'route' && (
                        <>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                            {m.maxDepthPerPassMm} mm
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                            {m.targetChipLoadMm} mm
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                            {speedDisplayMode === 'rpm'
                              ? `${m.recommendedRpmMin.toLocaleString()}–${m.recommendedRpmMax.toLocaleString()}`
                              : `Dial ${getMakitaDialRangeLabel(m.recommendedRpmMin, m.recommendedRpmMax)}`}
                          </td>
                        </>
                      )}

                      {libraryOp === 'laser' && (() => {
                        const rowEng = calculateLaserSettings({
                          material: m,
                          task: 'engrave',
                          engraveStyle: laserEngraveStyle,
                          thicknessMm: m.defaultThicknessMm,
                          machine,
                        });
                        const isAirUnsupported =
                          m.isLaserUnsafe ||
                          (laserTask === 'engrave'
                            ? rowEng.isUnsupported
                            : m.laserCutPowerPct === 0);
                        const rowAir =
                          laserTask === 'engrave'
                            ? rowEng.recommendedAirAssist
                            : m.laserAirAssist === false
                            ? 'off'
                            : 'on';
                        const rowAirLabel =
                          rowAir === 'none'
                            ? 'Off'
                            : formatLaserAirAssistLabel(rowAir).replace('Air ', '');
                        return (
                          <>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                              {m.isLaserUnsafe
                                ? 'Unsafe'
                                : rowEng.isUnsupported
                                ? '—'
                                : `${rowEng.recommendedPowerPct}% @ ${rowEng.feedRateMmMin}${rowEng.passes > 1 ? ` · ${rowEng.passes}p` : ''}`}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-400">
                              {m.isLaserUnsafe
                                ? 'Unsafe'
                                : m.laserCutPowerPct > 0
                                ? `${m.laserCutPowerPct}% @ ${m.laserCutFeedMmMin} · ${m.laserCutPasses}p (${m.laserCutRefThicknessMm ?? LASER_REF_THICKNESS_MM}mm)`
                                : 'No cut'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-400">
                              {isAirUnsupported ? '—' : rowAirLabel}
                            </td>
                          </>
                        );
                      })()}

                      {libraryOp === 'draw' && (
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                          {m.drawFeedMmMin.toLocaleString()} mm/m
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
