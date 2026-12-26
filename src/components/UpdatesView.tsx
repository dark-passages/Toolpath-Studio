import type { ComponentType } from 'react';
import { CheckCircle2, Cpu, FileCode2, Flame, PenTool, Settings } from 'lucide-react';
import type { MachineProfile, OperationMode } from '../types/cnc';
import { EndmillBitIcon } from './EndmillBitIcon';
import { getMachineOrigin, getOriginLabel } from '../utils/bedOrigin';

interface UpdatesViewProps {
  machine: MachineProfile;
  devices: MachineProfile[];
  onSelectDevice: (deviceId: string) => void;
}

const CAPABILITY_META: Record<OperationMode, { label: string; icon: ComponentType<{ className?: string }> }> = {
  route: { label: 'CNC Route', icon: EndmillBitIcon },
  laser: { label: 'Laser', icon: Flame },
  draw: { label: 'Pen Plot', icon: PenTool },
};

const ALL_OPERATIONS: OperationMode[] = ['route', 'laser', 'draw'];

export function UpdatesView({ machine, devices, onSelectDevice }: UpdatesViewProps) {
  const activeCaps = machine.capabilities ?? [];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#0f1115]">
      <div className="max-w-[1100px] mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Device Configuration</h1>
          <p className="text-xs text-slate-400 mt-1">
            Select the active machine profile and review its capabilities, limits, and startup/end G-code.
          </p>
        </div>

        {/* Device selector & capabilities */}
        <section className="bg-[#161920] border border-[#262b36] rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Cpu className="w-5 h-5 text-amber-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-100">Active Device</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Profiles are loaded from the device configuration files. Additional machines (e.g., Trotec laser) can be registered there.
                </p>
              </div>
            </div>

            <div className="w-full sm:w-72 shrink-0">
              <label htmlFor="device-selector" className="sr-only">
                Select device
              </label>
              <select
                id="device-selector"
                value={machine.id}
                onChange={(e) => onSelectDevice(e.target.value)}
                className="w-full bg-[#0f1115] border border-[#323846] focus:border-amber-500 focus:outline-none rounded-md px-3 py-2 text-xs font-medium text-slate-100"
              >
                {devices.map((dev) => (
                  <option key={dev.id} value={dev.id}>
                    {dev.manufacturer ? `${dev.manufacturer} — ${dev.name}` : dev.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-4 border-t border-[#262b36] space-y-4">
            <div>
              <div className="text-sm font-medium text-slate-100">{machine.name}</div>
              {machine.description && (
                <p className="text-xs text-slate-400 mt-1">{machine.description}</p>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-medium text-slate-400">Capabilities</div>
              <div className="flex flex-wrap gap-2">
                {ALL_OPERATIONS.map((op) => {
                  const meta = CAPABILITY_META[op];
                  const Icon = meta.icon;
                  const supported = activeCaps.includes(op);
                  return (
                    <div
                      key={op}
                      className={`px-3 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1.5 ${
                        supported
                          ? 'bg-[#0f1115] border-amber-500/40 text-slate-100'
                          : 'bg-[#0f1115] border-[#262b36] text-slate-500 line-through'
                      }`}
                    >
                      <Icon
                        className={`w-3.5 h-3.5 shrink-0 ${
                          supported ? 'text-amber-400' : 'text-slate-600'
                        }`}
                      />
                      <span>{meta.label}</span>
                      {supported && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 ml-0.5" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Hardware Specs */}
        <section className="bg-[#161920] border border-[#262b36] rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <Settings className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-100">Hardware Specs</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Factory reference limits used to clamp calculated feed rates, rapid moves, and G-code exports.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 pt-2 border-t border-[#262b36] text-xs">
            <div>
              <span className="text-slate-500 block">Work Area (X × Y)</span>
              <span className="font-mono tabular-nums text-slate-200">
                {machine.workAreaX.toLocaleString()} × {machine.workAreaY.toLocaleString()} mm
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Bed Origin (0,0)</span>
              <span className="text-amber-400 font-medium">
                {getOriginLabel(getMachineOrigin(machine))}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Max XY Speed</span>
              <span className="font-mono tabular-nums text-amber-400">
                {machine.maxFeedXY.toLocaleString()} mm/min
              </span>
            </div>
            {activeCaps.includes('route') && (
              <>
                <div>
                  <span className="text-slate-500 block">Max Z Speed</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {machine.maxFeedZ.toLocaleString()} mm/min
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Z-Axis Travel</span>
                  <span className="font-mono tabular-nums text-slate-200">{machine.maxZTravel} mm</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Trim Router Mount</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {machine.routerBodyDiameterMm} mm collar
                  </span>
                </div>
              </>
            )}
            {activeCaps.includes('laser') && (
              <div>
                <span className="text-slate-500 block">Laser Power</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {machine.laserMaxPowerW} W
                </span>
              </div>
            )}
            {activeCaps.includes('draw') && machine.penHolder && (
              <div>
                <span className="text-slate-500 block">Pen Holder Base Y</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {machine.penHolder.baseYOffsetMm.toFixed(2)} mm
                </span>
              </div>
            )}
            <div>
              <span className="text-slate-500 block">Stated Accuracy</span>
              <span className="font-mono tabular-nums text-slate-200">
                ±{machine.statedAccuracyMm} mm
              </span>
            </div>
          </div>
        </section>

        {/* Motion & Homing (when provided by manufacturer datasheet) */}
        {machine.kinematics && (
          <section className="bg-[#161920] border border-[#262b36] rounded-xl p-6 space-y-5">
            <div className="flex items-center gap-3">
              <Settings className="w-5 h-5 text-amber-400 shrink-0" />
              <div>
                <h2 className="text-base font-semibold text-slate-100">Motion &amp; Homing Parameters</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Stepper drive, jog speeds, ramp timing, and reference switch settings from the machine datasheet.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 pt-2 border-t border-[#262b36] text-xs">
              <div>
                <span className="text-slate-500 block">Axis Resolution</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {machine.kinematics.axisResolutionStepsPerRev} steps/rev
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Stepping Mode</span>
                <span className="text-slate-200">{machine.kinematics.steppingMode}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Distance / Revolution</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {machine.kinematics.distancePerRevMm} mm/rev
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Shortest Ramp / Slope</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {machine.kinematics.shortestRampMs} ms
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Manual Jog (Fast)</span>
                <span className="font-mono tabular-nums text-slate-200">
                  XY {machine.kinematics.manualFastSpeedXYMmSec} / Z {machine.kinematics.manualFastSpeedZMmSec} mm/s
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Manual Jog (Slow)</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {machine.kinematics.manualSlowSpeedMmSec} mm/s
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Reference Search / Retract</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {machine.kinematics.refSearchSpeedMmSec} / {machine.kinematics.refRetractSpeedMmSec} mm/s
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Reference Drive Order</span>
                <span className="font-mono text-amber-400">{machine.kinematics.refDriveOrder}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Reference Switches</span>
                <span className="font-mono text-slate-200">
                  X {machine.kinematics.refSwitchEnd.x} · Y {machine.kinematics.refSwitchEnd.y} · Z {machine.kinematics.refSwitchEnd.z}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Reference Position</span>
                <span className="font-mono tabular-nums text-slate-200">
                  X {machine.kinematics.refPositionMm.x} · Y {machine.kinematics.refPositionMm.y} · Z {machine.kinematics.refPositionMm.z} mm
                </span>
              </div>
            </div>
          </section>
        )}

        {/* Startup & End G-Code */}
        <section className="bg-[#161920] border border-[#262b36] rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <FileCode2 className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-100">Startup &amp; End G-Code</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Sequences emitted at the start and end of generated files for each supported operation.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-[#262b36]">
            {activeCaps.map((op) => {
              const meta = CAPABILITY_META[op];
              const Icon = meta.icon;
              const startLines = machine.gcode?.startGcode?.[op] ?? [];
              const endLines = machine.gcode?.endGcode?.[op] ?? [];
              return (
                <div
                  key={op}
                  className="bg-[#0f1115] border border-[#262b36] rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                    <Icon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    {meta.label}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-slate-500">Startup G-code</div>
                    <pre className="bg-[#161920] border border-[#262b36] rounded px-2.5 py-2 text-[11px] font-mono text-slate-200 whitespace-pre-wrap min-h-[44px]">
                      {startLines.length > 0 ? startLines.join('\n') : '(none)'}
                    </pre>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-slate-500">End G-code</div>
                    <pre className="bg-[#161920] border border-[#262b36] rounded px-2.5 py-2 text-[11px] font-mono text-slate-200 whitespace-pre-wrap min-h-[44px]">
                      {endLines.length > 0 ? endLines.join('\n') : '(none)'}
                    </pre>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
