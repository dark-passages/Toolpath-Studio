import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import type { GeneratedGCodeResult, MachineProfile } from '../types/cnc';
import { useI18n } from '../i18n/LanguageContext';

interface SimulationBarProps {
  toolpath: GeneratedGCodeResult;
  machine: MachineProfile;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  onStep: (deltaSec: number) => void;
  currentTimeSec: number;
  onSeek: (timeSec: number) => void;
  speedMultiplier: number;
  onSpeedChange: (mult: number) => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function SimulationBar({
  toolpath,
  machine,
  isPlaying,
  onTogglePlay,
  onStop,
  onStep,
  currentTimeSec,
  onSeek,
  speedMultiplier,
  onSpeedChange,
}: SimulationBarProps) {
  const { t } = useI18n();
  const total = toolpath.totalDurationSec || 1;
  const activeSeg =
    toolpath.segments.find((s) => currentTimeSec <= s.cumulativeTimeSec) ||
    toolpath.segments[toolpath.segments.length - 1];

  const pos = (() => {
    if (!activeSeg) return { x: 0, y: 0, z: 0, f: 0, pass: 0, line: 0 };
    const startT = activeSeg.cumulativeTimeSec - activeSeg.durationSec;
    const frac =
      activeSeg.durationSec > 0
        ? Math.min(1, Math.max(0, (currentTimeSec - startT) / activeSeg.durationSec))
        : 1;
    return {
      x: activeSeg.from.x + (activeSeg.to.x - activeSeg.from.x) * frac,
      y: activeSeg.from.y + (activeSeg.to.y - activeSeg.from.y) * frac,
      z: activeSeg.from.z + (activeSeg.to.z - activeSeg.from.z) * frac,
      f: activeSeg.feedMmMin,
      pass: activeSeg.passIndex + 1,
      line: activeSeg.lineNumber,
    };
  })();

  const speeds = [1, 5, 10, 25];

  return (
    <div className="shrink-0 bg-[#161920] border-t border-[#262b36] px-4 py-2 flex flex-wrap items-center justify-between gap-4">
      {/* Transport controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onStop}
          title={t.simResetTitle}
          className="p-2 rounded-md text-slate-300 hover:bg-[#212632] hover:text-white transition-colors"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
        <button
          onClick={() => onStep(-Math.max(1, total * 0.05))}
          title={t.simStepBackTitle}
          className="p-2 rounded-md text-slate-300 hover:bg-[#212632] hover:text-white transition-colors"
        >
          <SkipBack className="w-4 h-4" />
        </button>
        <button
          onClick={onTogglePlay}
          title={isPlaying ? t.simPauseTitle : t.simPlayTitle}
          className="px-3.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
          {isPlaying ? t.simPause : t.simPlay}
        </button>
        <button
          onClick={() => onStep(Math.max(1, total * 0.05))}
          title={t.simStepForwardTitle}
          className="p-2 rounded-md text-slate-300 hover:bg-[#212632] hover:text-white transition-colors"
        >
          <SkipForward className="w-4 h-4" />
        </button>
      </div>

      {/* Scrubbable timeline */}
      <div className="flex-1 min-w-[200px] flex items-center gap-3">
        <span className="font-mono text-xs tabular-nums text-slate-300 w-10 text-right">
          {formatDuration(currentTimeSec)}
        </span>
        <input
          type="range"
          min={0}
          max={toolpath.totalDurationSec || 1}
          step={0.1}
          value={Math.min(currentTimeSec, toolpath.totalDurationSec || 1)}
          onChange={(e) => onSeek(parseFloat(e.target.value))}
          aria-label={t.simTimelineLabel}
          className="flex-1"
        />
        <span className="font-mono text-xs tabular-nums text-slate-500 w-10">
          {formatDuration(toolpath.totalDurationSec)}
        </span>
        <div className="hidden sm:flex items-center gap-0.5 bg-[#0f1115] border border-[#262b36] rounded-md p-0.5">
          {speeds.map((sp) => (
            <button
              key={sp}
              onClick={() => onSpeedChange(sp)}
              className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                speedMultiplier === sp
                  ? 'bg-[#262b36] text-amber-400 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {sp}×
            </button>
          ))}
        </div>
      </div>

      {/* Simulated Toolhead DRO (X / Y / Z / F) */}
      <div className="hidden lg:flex items-center gap-4 font-mono text-xs tabular-nums shrink-0">
        <div>
          <span className="text-slate-500 mr-1">X</span>
          <span className="text-slate-100">{pos.x.toFixed(1)}</span>
        </div>
        <div>
          <span className="text-slate-500 mr-1">Y</span>
          <span className="text-slate-100">{pos.y.toFixed(1)}</span>
        </div>
        <div>
          <span className="text-slate-500 mr-1">Z</span>
          <span className={pos.z < 0 ? 'text-amber-400' : 'text-slate-100'}>{pos.z.toFixed(1)}</span>
        </div>
        <span className="h-3.5 w-px bg-[#262b36]" />
        <div>
          <span className="text-slate-500 mr-1">F</span>
          <span className={pos.f >= machine.maxFeedXY ? 'text-amber-400' : 'text-slate-100'}>
            {pos.f}
          </span>
          <span className="text-slate-500 ml-1">mm/m</span>
        </div>
        <span className="h-3.5 w-px bg-[#262b36]" />
        <div className="text-slate-400">
          {t.simPassLabel} {pos.pass}/{toolpath.passCount}
        </div>
      </div>
    </div>
  );
}
