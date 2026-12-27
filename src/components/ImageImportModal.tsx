import { useEffect, useMemo, useRef } from 'react';
import { Image as ImageIcon, X } from 'lucide-react';
import type { MachineProfile, OperationMode } from '../types/cnc';
import {
  getDitherOptionsForOp,
  processImageToLayer,
  type DitherMode,
  type ImageLayerState,
} from '../utils/imageDither';
import { NumericInput } from './NumericInput';
import { useI18n } from '../i18n/LanguageContext';

interface ImageImportModalProps {
  imageElement: HTMLImageElement;
  layer: ImageLayerState;
  operation: OperationMode;
  stockThicknessMm: number;
  machine: MachineProfile;
  onChange: (patch: Partial<ImageLayerState>) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ImageImportModal({
  imageElement,
  layer,
  operation,
  stockThicknessMm,
  machine,
  onChange,
  onCancel,
  onConfirm,
}: ImageImportModalProps) {
  const { t } = useI18n();
  const previewRef = useRef<HTMLCanvasElement>(null);
  const options = useMemo(() => getDitherOptionsForOp(operation), [operation]);
  const activeOption = options.find((o) => o.id === layer.ditherMode) || options[0];

  const processed = useMemo(
    () => processImageToLayer(imageElement, layer),
    [imageElement, layer]
  );

  useEffect(() => {
    const target = previewRef.current;
    if (!target) return;
    target.width = processed.previewCanvas.width;
    target.height = processed.previewCanvas.height;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(processed.previewCanvas, 0, 0);
  }, [processed]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const lockedLaserPowerPct =
    operation === 'laser' ? machine.fixedLaserPowerPct : undefined;
  const isLaserPowerLocked = lockedLaserPowerPct !== undefined;
  const minPower = isLaserPowerLocked ? lockedLaserPowerPct : (layer.minPowerPct ?? 0);
  const maxPower = isLaserPowerLocked ? lockedLaserPowerPct : layer.engravePowerPct;
  const minPressure = layer.minPressureS ?? 0;
  const maxPressure = layer.maxPressureS ?? 255;
  const maxAllowedDepth = Math.max(0.5, stockThicknessMm);
  const minDepth = Math.min(layer.minDepthMm ?? 0, maxAllowedDepth);
  const maxDepth = Math.max(minDepth, Math.min(layer.maxDepthMm ?? Math.min(3, maxAllowedDepth), maxAllowedDepth));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import image options"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-2xl rounded-xl bg-[#14171d] border border-[#343b49] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#1c2029] border-b border-[#262b36] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100 truncate">
              {t.imgImportTitle} — {layer.fileName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t.imgCloseDialog}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-[#2a3140] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-[1.15fr_1fr] gap-4 overflow-y-auto min-h-0">
          {/* Live Preview */}
          <div className="flex flex-col gap-2">
            <div className="flex-1 min-h-[220px] rounded-lg border border-[#323846] bg-[#0f1115] p-3 flex items-center justify-center overflow-hidden">
              <canvas
                ref={previewRef}
                className="max-w-full max-h-[320px] object-contain rounded shadow-inner border border-slate-700/50"
                style={{ imageRendering: layer.ditherMode === 'grayscale' ? 'auto' : 'pixelated' }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>
                {processed.widthMm.toFixed(0)} × {processed.heightMm.toFixed(0)} mm
              </span>
              <span>
                {processed.previewCanvas.width} × {processed.previewCanvas.height} px
              </span>
            </div>
          </div>

          {/* Options */}
          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">
                {t.conversionMode}
              </label>
              <select
                value={activeOption.id}
                onChange={(e) => onChange({ ditherMode: e.target.value as DitherMode })}
                className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-2.5 py-1.5 text-xs text-slate-100"
              >
                {options.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-400 mt-1 leading-snug">
                {activeOption.description}
              </p>
            </div>

            {/* Mode-specific intensity range */}
            <div className="rounded-lg bg-[#0f1115] border border-[#262b36] p-2.5 space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {operation === 'route'
                  ? t.imgDepthRange
                  : operation === 'draw'
                  ? t.imgPressureRange
                  : t.imgPowerRange}
              </div>

              {operation === 'route' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">
                      {t.minDepthMm}
                    </label>
                    <NumericInput
                      min={0}
                      max={maxDepth}
                      decimals={2}
                      value={minDepth}
                      onCommit={(val) => onChange({ minDepthMm: val })}
                      className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">
                      {t.maxDepthMm}
                    </label>
                    <NumericInput
                      min={Math.max(0.1, minDepth)}
                      max={maxAllowedDepth}
                      decimals={2}
                      value={maxDepth}
                      onCommit={(val) => onChange({ maxDepthMm: val })}
                      className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                    />
                  </div>
                </div>
              )}

              {operation === 'draw' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">
                      {t.minPressure}
                    </label>
                    <NumericInput
                      min={0}
                      max={maxPressure}
                      integer
                      value={minPressure}
                      onCommit={(val) => onChange({ minPressureS: val })}
                      className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">
                      {t.maxPressure}
                    </label>
                    <NumericInput
                      min={minPressure}
                      max={255}
                      integer
                      value={maxPressure}
                      onCommit={(val) => onChange({ maxPressureS: val })}
                      className="w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                    />
                  </div>
                </div>
              )}

              {operation === 'laser' && (
                <div
                  className={`grid grid-cols-2 gap-2 ${isLaserPowerLocked ? 'opacity-60' : ''}`}
                  title={
                    isLaserPowerLocked
                      ? `${machine.name} laser power is fixed at ${lockedLaserPowerPct}%`
                      : undefined
                  }
                >
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">
                      {t.minPowerPct}
                    </label>
                    <NumericInput
                      min={0}
                      max={maxPower}
                      integer
                      disabled={isLaserPowerLocked}
                      value={minPower}
                      onCommit={(val) => onChange({ minPowerPct: val })}
                      className={`w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100 ${
                        isLaserPowerLocked ? 'cursor-not-allowed' : ''
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-0.5">
                      {t.maxPowerPct}
                    </label>
                    <NumericInput
                      min={Math.max(5, minPower)}
                      max={100}
                      integer
                      disabled={isLaserPowerLocked}
                      value={maxPower}
                      onCommit={(val) => onChange({ engravePowerPct: val })}
                      className={`w-full bg-[#161920] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100 ${
                        isLaserPowerLocked ? 'cursor-not-allowed' : ''
                      }`}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-400 mb-0.5">{t.stepMm}</label>
                <NumericInput
                  min={0.25}
                  max={4}
                  decimals={2}
                  value={layer.lineSpacingMm}
                  onCommit={(val) => onChange({ lineSpacingMm: val })}
                  className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-0.5">{t.feedMmMin}</label>
                <NumericInput
                  min={60}
                  max={machine.maxFeedXY}
                  integer
                  value={layer.engraveFeedMmMin}
                  onCommit={(val) => onChange({ engraveFeedMmMin: val })}
                  className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div>
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>{t.brightness}</span>
                  <span className="font-mono tabular-nums">{layer.brightness}</span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={layer.brightness}
                  onChange={(e) => onChange({ brightness: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
              <div>
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>{t.contrast}</span>
                  <span className="font-mono tabular-nums">{layer.contrast}</span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={layer.contrast}
                  onChange={(e) => onChange({ contrast: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
              <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer pt-0.5">
                <span>{t.invertImage}</span>
                <input
                  type="checkbox"
                  checked={layer.invert}
                  onChange={(e) => onChange({ invert: e.target.checked })}
                  className="accent-amber-500 w-3.5 h-3.5 rounded"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 bg-[#1c2029] border-t border-[#262b36] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-md border border-[#323846] bg-[#161920] hover:bg-[#222733] text-xs font-medium text-slate-200 transition-colors"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-3.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 transition-colors"
          >
            {t.imgImportConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}
