import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { TableProfile } from '../types/cnc';
import { NumericInput } from './NumericInput';
import { useI18n } from '../i18n/LanguageContext';

interface TableConfiguratorViewProps {
  profiles: TableProfile[];
  activeProfileId: string;
  onSelectActiveProfile: (id: string) => void;
  onAddProfile: (profile: TableProfile) => void;
  onUpdateProfile: (id: string, patch: Partial<TableProfile>) => void;
  onDeleteProfile: (id: string) => void;
  onReplaceProfiles?: (profiles: TableProfile[]) => void;
  onApplyToWorkspace: (usableX: number, usableY: number) => void;
}

interface SolvedGeometry {
  valid: boolean;
  error?: string;
  sw: { x: number; y: number };
  se: { x: number; y: number };
  nw: { x: number; y: number };
  ne: { x: number; y: number };
  computedDiagNeSw: number;
  diagErrorMm: number;
  skewDeg: number;
  usableMinX: number;
  usableMaxX: number;
  usableMinY: number;
  usableMaxY: number;
  usableWidthMm: number;
  usableHeightMm: number;
}

export const MIN_TABLE_SIDE_MM = 600;
export const MAX_TABLE_SIDE_MM = 2600;
export const MIN_TABLE_DIAG_MM = 800;
export const MAX_TABLE_DIAG_MM = 3750;

// Triangulate 4 corner anchors (SW, SE, NW, NE) from N/S/E/W side lengths and single diagonal D (NW-SE)
export function solveTableGeometry(profile: TableProfile): SolvedGeometry {
  const { northMm: N, southMm: S, eastMm: E, westMm: W, diagNwSeMm: D1, anchorClearanceMm } = profile;

  const fail = (error: string): SolvedGeometry => ({
    valid: false,
    error,
    sw: { x: 0, y: 0 },
    se: { x: S || 1000, y: 0 },
    nw: { x: 0, y: W || 1000 },
    ne: { x: N || 1000, y: E || 1000 },
    computedDiagNeSw: 0,
    diagErrorMm: 0,
    skewDeg: 0,
    usableMinX: 0,
    usableMaxX: 0,
    usableMinY: 0,
    usableMaxY: 0,
    usableWidthMm: 0,
    usableHeightMm: 0,
  });

  if (
    N < MIN_TABLE_SIDE_MM || N > MAX_TABLE_SIDE_MM ||
    S < MIN_TABLE_SIDE_MM || S > MAX_TABLE_SIDE_MM ||
    E < MIN_TABLE_SIDE_MM || E > MAX_TABLE_SIDE_MM ||
    W < MIN_TABLE_SIDE_MM || W > MAX_TABLE_SIDE_MM
  ) {
    return fail(`All anchor side lengths must be between ${MIN_TABLE_SIDE_MM} and ${MAX_TABLE_SIDE_MM} mm.`);
  }
  if (D1 < MIN_TABLE_DIAG_MM || D1 > MAX_TABLE_DIAG_MM) {
    return fail(`Diagonal NW–SE must be between ${MIN_TABLE_DIAG_MM} and ${MAX_TABLE_DIAG_MM} mm.`);
  }

  // Triangle 1: SW-SE-NW with sides S, W, D1 (check triangle inequality)
  if (S + W <= D1 || S + D1 <= W || W + D1 <= S) {
    return fail('South, West, and Diagonal NW–SE do not form a valid triangle. Re-measure with a tape measure.');
  }
  const cosSw = (S * S + W * W - D1 * D1) / (2 * S * W);
  if (Math.abs(cosSw) > 0.999) {
    return fail('Corner SW angle is invalid. Check your NW–SE diagonal measurement.');
  }
  const sinSw = Math.sqrt(Math.max(0, 1 - cosSw * cosSw));
  const sw = { x: 0, y: 0 };
  const se = { x: S, y: 0 };
  const nw = { x: W * cosSw, y: W * sinSw };

  // Triangle 2: NW-SE-NE with sides D1, N, E
  if (N + E <= D1 || N + D1 <= E || E + D1 <= N) {
    return fail('North, East, and Diagonal NW–SE do not form a valid triangle. Re-measure with a tape measure.');
  }
  const vx = se.x - nw.x;
  const vy = se.y - nw.y;
  const d = Math.hypot(vx, vy);
  const a = (N * N - E * E + d * d) / (2 * d);
  const hSq = N * N - a * a;
  if (hSq < 0) {
    return fail('Cannot triangulate the NE anchor from those measurements.');
  }
  const h = Math.sqrt(hSq);
  const mx = nw.x + (a * vx) / d;
  const my = nw.y + (a * vy) / d;
  // Choose the outward/upper-right side relative to NW->SE vector
  const rx = -vy / d;
  const ry = vx / d;
  const ne = { x: mx + h * rx, y: my + h * ry };

  const computedDiagNeSw = Math.hypot(ne.x - sw.x, ne.y - sw.y);
  const diagErrorMm = Math.abs(computedDiagNeSw - D1);
  const swAngleDeg = (Math.acos(Math.min(1, Math.max(-1, cosSw))) * 180) / Math.PI;
  const skewDeg = Math.abs(90 - swAngleDeg);

  // Conservative inscribed safe rectangle accounting for anchor base / belt carriage clearance
  const pad = Math.max(140, anchorClearanceMm);
  const usableMinX = Math.max(sw.x, nw.x) + pad;
  const usableMaxX = Math.min(se.x, ne.x) - pad;
  const usableMinY = Math.max(sw.y, se.y) + pad;
  const usableMaxY = Math.min(nw.y, ne.y) - pad;

  const usableWidthMm = Math.max(0, Math.round(usableMaxX - usableMinX));
  const usableHeightMm = Math.max(0, Math.round(usableMaxY - usableMinY));

  return {
    valid: true,
    sw,
    se,
    nw,
    ne,
    computedDiagNeSw,
    diagErrorMm,
    skewDeg,
    usableMinX,
    usableMaxX,
    usableMinY,
    usableMaxY,
    usableWidthMm,
    usableHeightMm,
  };
}

function formatTableCfg(profiles: TableProfile[]): string {
  return profiles
    .map((p, idx) => {
      const n = idx + 1;
      const sx = (p.scaleX ?? 1).toFixed(4);
      const sy = (p.scaleY ?? 1).toFixed(4);
      return [
        `TABLE${n}E ${Math.round(p.eastMm)}`,
        `TABLE${n}S ${Math.round(p.southMm)}`,
        `TABLE${n}W ${Math.round(p.westMm)}`,
        `TABLE${n}N ${Math.round(p.northMm)}`,
        `TABLE${n}D ${Math.round(p.diagNwSeMm)}`,
        `TABLE${n}X ${sx}`,
        `TABLE${n}Y ${sy}`,
      ].join('\n');
    })
    .join('\n\n')
    .concat('\n');
}

function parseTableCfg(raw: string, defaultClearanceMm: number): TableProfile[] {
  const buckets = new Map<number, Partial<TableProfile>>();
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^TABLE(\d+)([ESWNDXY])\s+([+-]?\d+(?:\.\d+)?)$/i);
    if (!match) continue;
    const index = Number(match[1]);
    const key = match[2].toUpperCase();
    const val = Number(match[3]);
    if (!Number.isFinite(index) || !Number.isFinite(val)) continue;
    const entry = buckets.get(index) ?? {};
    if (key === 'E') entry.eastMm = Math.round(val);
    else if (key === 'S') entry.southMm = Math.round(val);
    else if (key === 'W') entry.westMm = Math.round(val);
    else if (key === 'N') entry.northMm = Math.round(val);
    else if (key === 'D') entry.diagNwSeMm = Math.round(val);
    else if (key === 'X') entry.scaleX = val;
    else if (key === 'Y') entry.scaleY = val;
    buckets.set(index, entry);
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, e]) => {
      const northMm = e.northMm ?? e.southMm ?? 1000;
      const southMm = e.southMm ?? northMm;
      const eastMm = e.eastMm ?? e.westMm ?? 1000;
      const westMm = e.westMm ?? eastMm;
      const diagNwSeMm = e.diagNwSeMm ?? Math.round(Math.hypot(southMm, westMm));
      return {
        id: `table-${index}`,
        name: `Table ${index} (${southMm} × ${eastMm})`,
        northMm,
        southMm,
        eastMm,
        westMm,
        diagNwSeMm,
        scaleX: e.scaleX ?? 1.0,
        scaleY: e.scaleY ?? 1.0,
        anchorClearanceMm: Math.max(140, defaultClearanceMm),
      };
    });
}

export function TableConfiguratorView({
  profiles,
  activeProfileId,
  onSelectActiveProfile,
  onAddProfile,
  onUpdateProfile,
  onDeleteProfile,
  onReplaceProfiles,
  onApplyToWorkspace,
}: TableConfiguratorViewProps) {
  const { t } = useI18n();
  const cfgInputRef = useRef<HTMLInputElement>(null);
  const [appliedBanner, setAppliedBanner] = useState(false);
  const [cfgStatus, setCfgStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [newProfileName, setNewProfileName] = useState('');

  const active = profiles.find((p) => p.id === activeProfileId) || profiles[0];
  const geo = useMemo(() => solveTableGeometry(active), [active]);

  const handleSquareDiagonals = () => {
    const avgX = Math.round((active.northMm + active.southMm) / 2);
    const avgY = Math.round((active.eastMm + active.westMm) / 2);
    const idealDiag = Math.round(Math.hypot(avgX, avgY));
    onUpdateProfile(active.id, {
      northMm: avgX,
      southMm: avgX,
      eastMm: avgY,
      westMm: avgY,
      diagNwSeMm: idealDiag,
    });
  };

  const handleCreateProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProfileName.trim();
    if (!trimmed) return;
    const p: TableProfile = {
      id: `table-${Date.now()}`,
      name: trimmed,
      northMm: active.northMm,
      southMm: active.southMm,
      eastMm: active.eastMm,
      westMm: active.westMm,
      diagNwSeMm: active.diagNwSeMm,
      scaleX: active.scaleX ?? 1.0,
      scaleY: active.scaleY ?? 1.0,
      anchorClearanceMm: active.anchorClearanceMm,
    };
    onAddProfile(p);
    onSelectActiveProfile(p.id);
    setNewProfileName('');
  };

  const handleApply = () => {
    if (!geo.valid || geo.usableWidthMm < 150 || geo.usableHeightMm < 150) return;
    onApplyToWorkspace(geo.usableWidthMm, geo.usableHeightMm);
    setAppliedBanner(true);
    setTimeout(() => setAppliedBanner(false), 2400);
  };

  const handleExportCfg = () => {
    const cfgText = formatTableCfg(profiles);
    const blob = new Blob([cfgText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'table.cfg';
    a.click();
    URL.revokeObjectURL(url);
    setCfgStatus({ kind: 'ok', text: `Exported ${profiles.length} tables to table.cfg` });
    setTimeout(() => setCfgStatus(null), 2600);
  };

  const handleImportCfgFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onReplaceProfiles) return;
    try {
      const text = await file.text();
      const parsed = parseTableCfg(text, Math.max(140, active.anchorClearanceMm || 140));
      if (parsed.length === 0) {
        setCfgStatus({ kind: 'err', text: 'No valid TABLE entries found in file.' });
        return;
      }
      onReplaceProfiles(parsed);
      setCfgStatus({ kind: 'ok', text: `Imported ${parsed.length} tables from ${file.name}` });
      setTimeout(() => setCfgStatus(null), 2800);
    } catch {
      setCfgStatus({ kind: 'err', text: 'Could not read table.cfg file.' });
    }
  };

  // SVG viewport transform
  const svgW = 620;
  const svgH = 440;
  const padPx = 56;
  const pts = [geo.sw, geo.se, geo.nw, geo.ne];
  const minX = Math.min(...pts.map((p) => p.x));
  const maxX = Math.max(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y));
  const spanX = Math.max(100, maxX - minX);
  const spanY = Math.max(100, maxY - minY);
  const scale = Math.min((svgW - padPx * 2) / spanX, (svgH - padPx * 2) / spanY);
  const cx = (svgW - spanX * scale) / 2;
  const cy = (svgH - spanY * scale) / 2;

  const toSvg = (pt: { x: number; y: number }) => ({
    x: cx + (pt.x - minX) * scale,
    y: svgH - (cy + (pt.y - minY) * scale),
  });

  const pSW = toSvg(geo.sw);
  const pSE = toSvg(geo.se);
  const pNW = toSvg(geo.nw);
  const pNE = toSvg(geo.ne);
  const center = toSvg({
    x: (geo.sw.x + geo.se.x + geo.nw.x + geo.ne.x) / 4,
    y: (geo.sw.y + geo.se.y + geo.nw.y + geo.ne.y) / 4,
  });

  const uBL = toSvg({ x: geo.usableMinX, y: geo.usableMinY });
  const uTR = toSvg({ x: geo.usableMaxX, y: geo.usableMaxY });

  const statusLevel: 'good' | 'warn' | 'bad' = !geo.valid
    ? 'bad'
    : geo.skewDeg <= 0.5
    ? 'good'
    : geo.skewDeg <= 1.5
    ? 'warn'
    : 'bad';

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0f1115]">
      <div className="max-w-[1380px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left column: saved tables & N/S/E/W + diagonal inputs */}
        <div className="lg:col-span-5 space-y-5">
          <div>
            <h1 className="text-xl font-semibold text-slate-100">{t.tblTitle}</h1>
            <p className="text-xs text-slate-400 mt-1">
              Enter anchor-to-anchor side lengths (outside the sheet) and the NW–SE diagonal,
              matching Gordix <span className="font-mono text-slate-300">table.cfg</span>.
            </p>
          </div>

          {/* Saved table profiles */}
          <div className="bg-[#161920] border border-[#262b36] rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-200">{t.tblSavedTables}</h2>
              <span className="text-[11px] font-mono text-slate-500">{profiles.length} {t.tblProfiles}</span>
            </div>

            <div className="space-y-1.5">
              {[...profiles]
                .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
                .map((p) => {
                const isSel = p.id === active.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => onSelectActiveProfile(p.id)}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-md cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-amber-500/15 border border-amber-500/40 text-slate-100'
                        : 'bg-[#0f1115] border border-[#262b36] hover:border-[#343b49] text-slate-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{p.name}</div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-500">
                        N/S {p.northMm}/{p.southMm} · E/W {p.eastMm}/{p.westMm} · D {p.diagNwSeMm} mm
                      </div>
                    </div>
                    {profiles.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteProfile(p.id);
                        }}
                        title="Delete table profile"
                        className="p-1 text-slate-500 hover:text-red-400 transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleCreateProfile} className="flex gap-2 pt-1">
              <input
                placeholder={t.tblNewNamePlaceholder}
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                className="flex-1 bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1.5 text-xs text-slate-100"
              />
              <button
                type="submit"
                className="px-3 py-1.5 bg-[#1f2430] hover:bg-[#2a3140] text-slate-100 text-xs font-medium rounded-md flex items-center gap-1 transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-amber-400" />
                {t.save}
              </button>
            </form>
          </div>

          {/* Anchor measurements form */}
          <div className="bg-[#161920] border border-[#262b36] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-slate-200">{t.tblAnchorMeasurements}</h2>
              <button
                onClick={handleSquareDiagonals}
                className="text-[11px] font-medium text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap"
              >
                {t.tblAutoSquare}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {t.tblNorthSide}{' '}
                  <span className="font-mono text-[10px] text-slate-500">({MIN_TABLE_SIDE_MM}–{MAX_TABLE_SIDE_MM})</span>
                </label>
                <NumericInput
                  min={MIN_TABLE_SIDE_MM}
                  max={MAX_TABLE_SIDE_MM}
                  decimals={1}
                  value={active.northMm}
                  onCommit={(val) => onUpdateProfile(active.id, { northMm: val })}
                  className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {t.tblSouthSide}{' '}
                  <span className="font-mono text-[10px] text-slate-500">({MIN_TABLE_SIDE_MM}–{MAX_TABLE_SIDE_MM})</span>
                </label>
                <NumericInput
                  min={MIN_TABLE_SIDE_MM}
                  max={MAX_TABLE_SIDE_MM}
                  decimals={1}
                  value={active.southMm}
                  onCommit={(val) => onUpdateProfile(active.id, { southMm: val })}
                  className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {t.tblWestSide}{' '}
                  <span className="font-mono text-[10px] text-slate-500">({MIN_TABLE_SIDE_MM}–{MAX_TABLE_SIDE_MM})</span>
                </label>
                <NumericInput
                  min={MIN_TABLE_SIDE_MM}
                  max={MAX_TABLE_SIDE_MM}
                  decimals={1}
                  value={active.westMm}
                  onCommit={(val) => onUpdateProfile(active.id, { westMm: val })}
                  className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {t.tblEastSide}{' '}
                  <span className="font-mono text-[10px] text-slate-500">({MIN_TABLE_SIDE_MM}–{MAX_TABLE_SIDE_MM})</span>
                </label>
                <NumericInput
                  min={MIN_TABLE_SIDE_MM}
                  max={MAX_TABLE_SIDE_MM}
                  decimals={1}
                  value={active.eastMm}
                  onCommit={(val) => onUpdateProfile(active.id, { eastMm: val })}
                  className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {t.tblDiagonalD}{' '}
                  <span className="font-mono text-[10px] text-slate-500">({MIN_TABLE_DIAG_MM}–{MAX_TABLE_DIAG_MM})</span>
                </label>
                <NumericInput
                  min={MIN_TABLE_DIAG_MM}
                  max={MAX_TABLE_DIAG_MM}
                  decimals={1}
                  value={active.diagNwSeMm}
                  onCommit={(val) => onUpdateProfile(active.id, { diagNwSeMm: val })}
                  className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t.tblComputedDiag}</label>
                <div className="w-full bg-[#0d0f13] border border-[#262b36] rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-400">
                  {geo.valid ? `${Math.round(geo.computedDiagNeSw)} mm` : '—'}
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t.tblScaleX}</label>
                <NumericInput
                  min={0.5}
                  max={1.5}
                  decimals={4}
                  value={active.scaleX ?? 1}
                  onCommit={(val) => onUpdateProfile(active.id, { scaleX: val })}
                  className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t.tblScaleY}</label>
                <NumericInput
                  min={0.5}
                  max={1.5}
                  decimals={4}
                  value={active.scaleY ?? 1}
                  onCommit={(val) => onUpdateProfile(active.id, { scaleY: val })}
                  className="w-full bg-[#0f1115] border border-[#262b36] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-400">{t.tblClearanceInset}</span>
                <span className="font-mono tabular-nums text-slate-200">{active.anchorClearanceMm} mm</span>
              </div>
              <input
                type="range"
                min={140}
                max={300}
                step={5}
                value={Math.max(140, active.anchorClearanceMm)}
                onChange={(e) => onUpdateProfile(active.id, { anchorClearanceMm: Number(e.target.value) })}
                className="w-full"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <input
                ref={cfgInputRef}
                type="file"
                accept=".cfg,.txt"
                className="hidden"
                onChange={handleImportCfgFile}
              />
              {onReplaceProfiles && (
                <button
                  type="button"
                  onClick={() => cfgInputRef.current?.click()}
                  className="px-3 py-2 bg-[#1f2430] hover:bg-[#2a3140] border border-[#343b49] text-slate-200 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {t.tblImportCfg}
                </button>
              )}
              <button
                type="button"
                onClick={handleExportCfg}
                className="px-3 py-2 bg-[#1f2430] hover:bg-[#2a3140] border border-[#343b49] text-slate-200 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {t.tblExportCfg}
              </button>
              <button
                type="button"
                onClick={handleApply}
                disabled={!geo.valid || geo.usableWidthMm < 150 || geo.usableHeightMm < 150}
                className="flex-1 py-2 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-md flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                {appliedBanner ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    {t.tblAppliedWorkspace}
                  </>
                ) : (
                  t.tblApplyWorkspace
                )}
              </button>
            </div>
            {cfgStatus && (
              <div
                className={`text-[11px] font-medium ${
                  cfgStatus.kind === 'ok' ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {cfgStatus.text}
              </div>
            )}
          </div>
        </div>

        {/* Right column: live interactive anchor schematic & squareness readout */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-[#161920] border border-[#262b36] rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">{t.tblLayoutPreview}</h2>
                <p className="text-[11px] text-slate-400">
                  <span className="text-slate-200">{active.name}</span>
                </p>
              </div>
              <div
                className={`text-xs font-medium flex items-center gap-1.5 ${
                  statusLevel === 'good'
                    ? 'text-emerald-400'
                    : statusLevel === 'warn'
                    ? 'text-amber-400'
                    : 'text-red-400'
                }`}
              >
                {statusLevel === 'good' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
                {!geo.valid
                  ? t.tblInvalidGeo
                  : statusLevel === 'good'
                  ? t.tblSquareCalibrated
                  : statusLevel === 'warn'
                  ? t.tblMinorSkew
                  : t.tblCheckMeasurements}
              </div>
            </div>

            {!geo.valid ? (
              <div className="h-[360px] flex items-center justify-center bg-[#0f1115] border border-red-500/30 rounded-lg p-6 text-center text-xs text-red-300">
                {geo.error}
              </div>
            ) : (
              <div className="bg-[#0d0f13] border border-[#262b36] rounded-lg overflow-hidden">
                <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto block">
                  {/* Outer measured quadrilateral */}
                  <polygon
                    points={`${pNW.x},${pNW.y} ${pNE.x},${pNE.y} ${pSE.x},${pSE.y} ${pSW.x},${pSW.y}`}
                    fill="rgba(30, 41, 59, 0.25)"
                    stroke="#64748b"
                    strokeWidth="1.5"
                  />

                  {/* Inscribed safe usable work envelope */}
                  {geo.usableWidthMm > 0 && geo.usableHeightMm > 0 && (
                    <rect
                      x={uBL.x}
                      y={uTR.y}
                      width={Math.max(0, uTR.x - uBL.x)}
                      height={Math.max(0, uBL.y - uTR.y)}
                      fill="rgba(245, 158, 11, 0.08)"
                      stroke="#f59e0b"
                      strokeWidth="1.5"
                      strokeDasharray="6 4"
                    />
                  )}

                  {/* Measured NW-SE diagonal (TABLEnD) */}
                  <line
                    x1={pNW.x}
                    y1={pNW.y}
                    x2={pSE.x}
                    y2={pSE.y}
                    stroke="#38bdf8"
                    strokeWidth="1.4"
                    strokeDasharray="5 4"
                    opacity="0.75"
                  />
                  {/* Computed NE-SW diagonal */}
                  <line
                    x1={pNE.x}
                    y1={pNE.y}
                    x2={pSW.x}
                    y2={pSW.y}
                    stroke="#64748b"
                    strokeWidth="1"
                    strokeDasharray="3 5"
                    opacity="0.5"
                  />

                  {/* 8-belt paired convergence vectors to centered Gordix unit */}
                  {[pNW, pNE, pSE, pSW].map((corner, idx) => (
                    <g key={idx}>
                      <line
                        x1={corner.x}
                        y1={corner.y}
                        x2={center.x - 4}
                        y2={center.y - 2}
                        stroke="rgba(245, 158, 11, 0.35)"
                        strokeWidth="1"
                      />
                      <line
                        x1={corner.x}
                        y1={corner.y}
                        x2={center.x + 4}
                        y2={center.y + 2}
                        stroke="rgba(245, 158, 11, 0.35)"
                        strokeWidth="1"
                      />
                    </g>
                  ))}

                  {/* Compact Gordix unit footprint at center */}
                  <rect
                    x={center.x - 16}
                    y={center.y - 16}
                    width={32}
                    height={32}
                    rx={4}
                    fill="#1c2029"
                    stroke="#f59e0b"
                    strokeWidth="1.5"
                  />
                  <circle cx={center.x} cy={center.y} r="3" fill="#f59e0b" />

                  {/* Corner anchor markers */}
                  {[
                    { pt: pNW, label: 'NW', dx: -24, dy: -12 },
                    { pt: pNE, label: 'NE', dx: 10, dy: -12 },
                    { pt: pSW, label: 'SW', dx: -24, dy: 20 },
                    { pt: pSE, label: 'SE', dx: 10, dy: 20 },
                  ].map((c) => (
                    <g key={c.label}>
                      <circle cx={c.pt.x} cy={c.pt.y} r="6" fill="#0f1115" stroke="#f59e0b" strokeWidth="2" />
                      <text
                        x={c.pt.x + c.dx}
                        y={c.pt.y + c.dy}
                        fill="#e2e8f0"
                        fontSize="11"
                        fontFamily="IBM Plex Mono, monospace"
                        fontWeight="600"
                      >
                        {c.label}
                      </text>
                    </g>
                  ))}

                  {/* Side dimension labels */}
                  <text
                    x={(pNW.x + pNE.x) / 2}
                    y={(pNW.y + pNE.y) / 2 - 10}
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="11"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    N: {active.northMm} mm
                  </text>
                  <text
                    x={(pSW.x + pSE.x) / 2}
                    y={(pSW.y + pSE.y) / 2 + 18}
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="11"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    S: {active.southMm} mm
                  </text>
                  <text
                    x={(pSW.x + pNW.x) / 2 - 12}
                    y={(pSW.y + pNW.y) / 2}
                    textAnchor="end"
                    fill="#94a3b8"
                    fontSize="11"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    W: {active.westMm}
                  </text>
                  <text
                    x={(pSE.x + pNE.x) / 2 + 12}
                    y={(pSE.y + pNE.y) / 2}
                    textAnchor="start"
                    fill="#94a3b8"
                    fontSize="11"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    E: {active.eastMm}
                  </text>

                  {/* Usable work area label */}
                  <text
                    x={center.x}
                    y={uBL.y - 10}
                    textAnchor="middle"
                    fill="#fbbf24"
                    fontSize="11"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    Safe Bed: {geo.usableWidthMm} × {geo.usableHeightMm} mm
                  </text>
                </svg>
              </div>
            )}
          </div>

          {/* Numeric diagnostics strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
              <div className="text-[11px] text-slate-400">{t.tblSafeWidthX}</div>
              <div className="text-xl font-mono tabular-nums font-semibold text-amber-400 mt-1">
                {geo.usableWidthMm} <span className="text-xs font-normal text-slate-400">mm</span>
              </div>
            </div>
            <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
              <div className="text-[11px] text-slate-400">{t.tblSafeLengthY}</div>
              <div className="text-xl font-mono tabular-nums font-semibold text-amber-400 mt-1">
                {geo.usableHeightMm} <span className="text-xs font-normal text-slate-400">mm</span>
              </div>
            </div>
            <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
              <div className="text-[11px] text-slate-400">{t.tblComputedNeSw}</div>
              <div className="text-xl font-mono tabular-nums font-semibold text-sky-400 mt-1">
                {geo.valid ? `${Math.round(geo.computedDiagNeSw)}` : '—'}{' '}
                <span className="text-xs font-normal text-slate-400">mm</span>
              </div>
            </div>
            <div className="bg-[#161920] border border-[#262b36] rounded-lg p-4">
              <div className="text-[11px] text-slate-400">{t.tblCornerSkew}</div>
              <div
                className={`text-xl font-mono tabular-nums font-semibold mt-1 ${
                  geo.skewDeg <= 0.5 ? 'text-emerald-400' : geo.skewDeg <= 1.5 ? 'text-amber-400' : 'text-red-400'
                }`}
              >
                {geo.valid ? `${geo.skewDeg.toFixed(2)}°` : '—'}
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Tip: Because Gordix anchor brackets sit outside the sheet, enter the full center-to-center
            anchor span along N/S/E/W and only the NW–SE diagonal (<span className="font-mono text-slate-300">D</span>).
            The NE–SW diagonal is derived automatically from the triangulated frame, and exported
            files match the native <span className="font-mono text-slate-300">table.cfg</span> layout.
          </p>
        </div>
      </div>
    </div>
  );
}
