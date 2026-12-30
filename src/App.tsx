import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  FolderOpen,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeft,
  PanelRight,
  Save,
  Sun,
} from 'lucide-react';
import {
  BUILTIN_MATERIALS,
  BUILTIN_TOOLS,
  DEFAULT_TABLE_PROFILES,
  DEFAULT_TOOLPATH_SETTINGS,
  SAMPLE_PROJECTS,
  type SampleSvgProject,
} from './data/presets';
import {
  DEVICE_PROFILES,
  getDeviceProfileById,
  resolveMaterialsForDevice,
} from './data/devices';
import { getJobOffsetBounds, getMachineOrigin, isCornerOrigin } from './utils/bedOrigin';
import type {
  AppTab,
  BedOrigin,
  DiagnosticIssue,
  ImportedDrawing,
  MachineProfile,
  MaterialPreset,
  OperationMode,
  TableProfile,
  ToolBit,
  ToolpathSettings,
  ViewProjection,
} from './types/cnc';
import packageJson from '../package.json';
import { calculateFeedsAndSpeeds } from './utils/feedsCalculator';
import { generateGCodeAndToolpath } from './utils/gcodeGenerator';
import type { ToolpathWorkerRequest, ToolpathWorkerResponse } from './workers/toolpathWorker';
import { parseDxfDocument } from './utils/dxfParser';
import { mergeImportedDrawings, splitMergedPathId } from './utils/drawingMerge';
import {
  getDitherOptionsForOp,
  processImageToLayer,
  type ImageLayerState,
} from './utils/imageDither';
import {
  applyFixTypeToDocument,
  parseSvgDocument,
  runPathDiagnostics,
} from './utils/svgParser';
import { BrandLogoController } from './components/BrandLogo';
import { CanvasViewport } from './components/CanvasViewport';
import { ChangelogView } from './components/ChangelogView';
import { DiagnosticsView } from './components/DiagnosticsView';
import { ImageImportModal } from './components/ImageImportModal';
import { InspectorPanel, type PathOverridePatch } from './components/InspectorPanel';
import { MaterialsView } from './components/MaterialsView';
import { SidebarPanel } from './components/SidebarPanel';
import { SimulationBar } from './components/SimulationBar';
import { solveTableGeometry, TableConfiguratorView } from './components/TableConfiguratorView';
import { UpdatesView } from './components/UpdatesView';
import { LanguageProvider } from './i18n/LanguageContext';
import {
  isAppLanguage,
  LANGUAGE_OPTIONS,
  LANGUAGE_STORAGE_KEY,
  TRANSLATIONS,
  type AppLanguage,
} from './i18n/translations';

const STORAGE_CUSTOM_MATERIALS = 'toolpath_studio_custom_materials_v2';
const STORAGE_CUSTOM_TOOLS = 'toolpath_studio_custom_tools_v2';
const STORAGE_MACHINE = 'toolpath_studio_machine_v2';
const STORAGE_TABLES = 'toolpath_studio_tables_v4';
const STORAGE_THEME = 'toolpath_studio_theme_v2';

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function clampSettingsToMachine(
  base: ToolpathSettings,
  targetMachine: MachineProfile,
  prevOrigin?: BedOrigin
): ToolpathSettings {
  const nextOp = targetMachine.capabilities.includes(base.operation)
    ? base.operation
    : targetMachine.capabilities[0];
  const nextToolId =
    nextOp === base.operation
      ? base.toolId
      : nextOp === 'laser'
      ? 'laser-10w'
      : nextOp === 'draw'
      ? 'pen-05'
      : 'endmill-3175-1f';
  const nextStockW = Math.min(base.stockWidthMm, targetMachine.workAreaX);
  const nextStockH = Math.min(base.stockHeightMm, targetMachine.workAreaY);
  const nextOrigin = getMachineOrigin(targetMachine);
  const nextJobBounds = getJobOffsetBounds(
    nextOrigin,
    targetMachine.workAreaX,
    targetMachine.workAreaY,
    nextStockW,
    nextStockH
  );
  const originModeChanged =
    prevOrigin !== undefined && isCornerOrigin(prevOrigin) !== isCornerOrigin(nextOrigin);
  const nextOffsetX = originModeChanged
    ? 0
    : Math.max(nextJobBounds.minX, Math.min(nextJobBounds.maxX, base.originOffsetX));
  const nextOffsetY = originModeChanged
    ? 0
    : Math.max(nextJobBounds.minY, Math.min(nextJobBounds.maxY, base.originOffsetY));
  return applyLaserCapabilities(
    {
      ...base,
      operation: nextOp,
      toolId: nextToolId,
      stockWidthMm: nextStockW,
      stockHeightMm: nextStockH,
      originOffsetX: nextOffsetX,
      originOffsetY: nextOffsetY,
      feedRateMmMin: Math.min(base.feedRateMmMin, targetMachine.maxFeedXY),
      rapidRateMmMin: Math.min(base.rapidRateMmMin, targetMachine.rapidRateXY),
      safeZMm: Math.min(base.safeZMm, targetMachine.maxSafeZMm ?? targetMachine.maxZTravel),
      totalDepthMm: Math.min(base.totalDepthMm, targetMachine.maxZTravel),
      drawColorFilter: nextOp === 'draw' ? base.drawColorFilter : null,
    },
    targetMachine
  );
}

function applyLaserCapabilities(
  next: ToolpathSettings,
  targetMachine: MachineProfile
): ToolpathSettings {
  if (next.operation !== 'laser') return next;
  const updates: Partial<ToolpathSettings> = {};
  if (targetMachine.supportsDynamicLaser === false && next.laserDynamicPower) {
    updates.laserDynamicPower = false;
  }
  if (targetMachine.fixedLaserPowerPct !== undefined) {
    if (next.laserPowerPct !== targetMachine.fixedLaserPowerPct) {
      updates.laserPowerPct = targetMachine.fixedLaserPowerPct;
    }
    if (next.laserColorPowerMap) {
      updates.laserColorPowerMap = false;
    }
    if (
      next.hatchLaserPowerPct !== undefined &&
      next.hatchLaserPowerPct !== targetMachine.fixedLaserPowerPct
    ) {
      updates.hatchLaserPowerPct = targetMachine.fixedLaserPowerPct;
    }
  }
  return Object.keys(updates).length > 0 ? { ...next, ...updates } : next;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const configFileInputRef = useRef<HTMLInputElement>(null);
  const logoSlotRef = useRef<HTMLSpanElement>(null);
  const imageLoadTokenRef = useRef(0);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isCalculatingToolpath, setIsCalculatingToolpath] = useState(false);
  const [configNotice, setConfigNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('workspace');
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    readStorage<'dark' | 'light'>(STORAGE_THEME, 'dark')
  );
  const [lang, setLang] = useState<AppLanguage>(() => {
    try {
      const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (isAppLanguage(saved)) return saved;
    } catch {
      // ignore storage errors
    }
    return 'en';
  });
  const t = TRANSLATIONS[lang];

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    try {
      localStorage.setItem(STORAGE_THEME, JSON.stringify(theme));
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);
  const [machine, setMachine] = useState<MachineProfile>(() => {
    const saved = readStorage<Partial<MachineProfile>>(STORAGE_MACHINE, {});
    const baseProfile = getDeviceProfileById(saved.id);
    return {
      ...baseProfile,
      workAreaX:
        baseProfile.supportsTableConfigurator &&
        typeof saved.workAreaX === 'number' &&
        saved.workAreaX >= 200
          ? saved.workAreaX
          : baseProfile.workAreaX,
      workAreaY:
        baseProfile.supportsTableConfigurator &&
        typeof saved.workAreaY === 'number' &&
        saved.workAreaY >= 200
          ? saved.workAreaY
          : baseProfile.workAreaY,
    };
  });
  const [customMaterials, setCustomMaterials] = useState<MaterialPreset[]>(() =>
    readStorage<MaterialPreset[]>(STORAGE_CUSTOM_MATERIALS, [])
  );
  const [customTools, setCustomTools] = useState<ToolBit[]>(() =>
    readStorage<ToolBit[]>(STORAGE_CUSTOM_TOOLS, [])
  );
  const [tableProfiles, setTableProfiles] = useState<TableProfile[]>(() => {
    const saved = readStorage<TableProfile[]>(STORAGE_TABLES, DEFAULT_TABLE_PROFILES);
    if (!Array.isArray(saved) || saved.length === 0) return DEFAULT_TABLE_PROFILES;
    return saved.map((p) => ({
      ...p,
      anchorClearanceMm: Math.max(
        140,
        typeof p.anchorClearanceMm === 'number' && Number.isFinite(p.anchorClearanceMm)
          ? p.anchorClearanceMm
          : 140
      ),
      scaleX: typeof p.scaleX === 'number' && Number.isFinite(p.scaleX) ? p.scaleX : 1.0,
      scaleY: typeof p.scaleY === 'number' && Number.isFinite(p.scaleY) ? p.scaleY : 1.0,
    }));
  });
  const [activeTableId, setActiveTableId] = useState<string>(() => DEFAULT_TABLE_PROFILES[0].id);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TABLES, JSON.stringify(tableProfiles));
    } catch {
      // ignore storage errors
    }
  }, [tableProfiles]);

  // Panel & viewport state
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [projection, setProjection] = useState<ViewProjection>('2d');
  const [fitTrigger, setFitTrigger] = useState(0);
  const [bedFitTrigger, setBedFitTrigger] = useState(0);
  const [sidebarTab, setSidebarTab] = useState<'setup' | 'paths'>('setup');
  const [inspectorTab, setInspectorTab] = useState<'setup' | 'gcode'>('setup');
  const [locateTrigger, setLocateTrigger] = useState(0);
  const [showOriginalSvg, setShowOriginalSvg] = useState(true);
  const [showToolpath, setShowToolpath] = useState(true);
  const [showRapids, setShowRapids] = useState(true);
  const [hatchClickMode, setHatchClickMode] = useState(false);

  // Imported vector drawings (SVG / DXF) — supports one or more aligned files
  const drawingSeqRef = useRef(2);
  const [drawings, setDrawings] = useState<ImportedDrawing[]>(() => [
    {
      id: 'dwg-1',
      doc: parseSvgDocument(SAMPLE_PROJECTS[0].svg, SAMPLE_PROJECTS[0].name),
      scalePct: 100,
      offsetXMm: 0,
      offsetYMm: 0,
      visible: true,
    },
  ]);
  const svgDoc = useMemo(() => mergeImportedDrawings(drawings), [drawings]);
  const [selectedPathIds, setSelectedPathIds] = useState<Set<string>>(() => new Set());
  const [highlightedPathId, setHighlightedPathId] = useState<string | null>(null);
  const [dismissedDiagIds, setDismissedDiagIds] = useState<Set<string>>(() => new Set());

  // Optional Raster Image Layer (combined DXF/SVG + JPG/PNG engraving & cutting)
  const [imageLayer, setImageLayer] = useState<ImageLayerState | null>(null);
  const [imageElement, setImageElement] = useState<HTMLImageElement | null>(null);
  const [isImageSelected, setIsImageSelected] = useState(false);
  const [pendingImageImport, setPendingImageImport] = useState<{
    element: HTMLImageElement;
    layer: ImageLayerState;
  } | null>(null);

  // Toolpath Settings (clamped to the restored machine so stock/bed bounds stay consistent)
  const [settings, setSettings] = useState<ToolpathSettings>(() =>
    clampSettingsToMachine(DEFAULT_TOOLPATH_SETTINGS, machine)
  );

  // Simulation playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [simTimeSec, setSimTimeSec] = useState(0);
  const [speedMultiplier, setSpeedMultiplier] = useState(10);

  const allMaterials = useMemo(
    () => resolveMaterialsForDevice(BUILTIN_MATERIALS, machine, customMaterials),
    [machine, customMaterials]
  );
  const allTools = useMemo(() => [...BUILTIN_TOOLS, ...customTools], [customTools]);
  const activeMaterial = useMemo(
    () => allMaterials.find((m) => m.id === settings.materialId) || allMaterials[0],
    [allMaterials, settings.materialId]
  );
  const activeTool = useMemo(
    () => allTools.find((t) => t.id === settings.toolId) || allTools[0],
    [allTools, settings.toolId]
  );

  // Persist user preferences in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CUSTOM_MATERIALS, JSON.stringify(customMaterials));
    } catch {
      // ignore
    }
  }, [customMaterials]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CUSTOM_TOOLS, JSON.stringify(customTools));
    } catch {
      // ignore
    }
  }, [customTools]);

  // If the user has added custom tools for the active operation, keep settings.toolId within that set
  useEffect(() => {
    const customForOp = customTools.filter((t) => {
      if (settings.operation === 'laser') return t.kind === 'laser';
      if (settings.operation === 'draw') return t.kind === 'pen';
      return t.kind === 'endmill' || t.kind === 'ballnose' || t.kind === 'vbit';
    });
    if (customForOp.length > 0 && !customForOp.some((t) => t.id === settings.toolId)) {
      const nextTool = customForOp[0];
      setSettings((prev) => {
        const mat = allMaterials.find((m) => m.id === prev.materialId) || allMaterials[0];
        const calc = calculateFeedsAndSpeeds({
          operation: prev.operation,
          material: mat,
          tool: nextTool,
          rpm: prev.spindleRpm,
          machine,
        });
        return {
          ...prev,
          toolId: nextTool.id,
          feedRateMmMin: calc.effectiveFeedMmMin,
          plungeRateMmMin: calc.recommendedPlungeMmMin,
          depthPerPassMm:
            prev.operation === 'route'
              ? calc.recommendedStepdownMm || prev.depthPerPassMm
              : prev.depthPerPassMm,
        };
      });
    }
  }, [customTools, settings.operation, settings.toolId, allMaterials, machine]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MACHINE, JSON.stringify(machine));
    } catch {
      // ignore
    }
  }, [machine]);

  // Automatic feeds & speeds calculation
  const feedsCalc = useMemo(
    () =>
      calculateFeedsAndSpeeds({
        operation: settings.operation,
        material: activeMaterial,
        tool: activeTool,
        rpm: settings.spindleRpm,
        machine,
        stockThicknessMm: settings.stockThicknessMm,
        laserPowerPct: settings.laserPowerPct,
        laserTask: settings.laserTask,
        laserEngraveStyle: settings.laserEngraveStyle,
      }),
    [
      settings.operation,
      activeMaterial,
      activeTool,
      settings.spindleRpm,
      settings.stockThicknessMm,
      settings.laserPowerPct,
      settings.laserTask,
      settings.laserEngraveStyle,
      machine,
    ]
  );

  // Real-time SVG path diagnostics
  const diagnostics = useMemo(
    () =>
      runPathDiagnostics({
        doc: svgDoc,
        operation: settings.operation,
        cutSide: settings.cutSide,
        stockWidthMm: settings.stockWidthMm,
        stockHeightMm: settings.stockHeightMm,
        originOffsetX: settings.originOffsetX,
        originOffsetY: settings.originOffsetY,
        totalDepthMm: settings.totalDepthMm,
        machine,
        dismissedIds: dismissedDiagIds,
      }),
    [
      svgDoc,
      settings.operation,
      settings.cutSide,
      settings.stockWidthMm,
      settings.stockHeightMm,
      settings.originOffsetX,
      settings.originOffsetY,
      settings.totalDepthMm,
      machine,
      dismissedDiagIds,
    ]
  );

  // Processed dithered image layer + live toolpath & G-code generation
  const prevImageInputsRef = useRef<{
    imageLayer: ImageLayerState | null;
    imageElement: HTMLImageElement | null;
  }>({ imageLayer, imageElement });
  const [calcState, setCalcState] = useState(() => {
    const initialImg =
      imageLayer && imageElement ? processImageToLayer(imageElement, imageLayer) : null;
    return {
      processedImage: initialImg,
      toolpath: generateGCodeAndToolpath({
        paths: svgDoc.paths,
        settings,
        tool: activeTool,
        machine,
        imageLayer: initialImg,
      }),
    };
  });
  const hasMountedCalcRef = useRef(false);
  const [regenNonce, setRegenNonce] = useState(0);
  const cachedProcessedImageRef = useRef(calcState.processedImage);
  const toolpathWorkerRef = useRef<Worker | null>(null);
  const calcRequestIdRef = useRef(0);
  const pendingCalcRef = useRef<{
    id: number;
    startedAt: number;
    processedImage: ReturnType<typeof processImageToLayer> | null;
    hideTimer: number | null;
  } | null>(null);
  const { processedImage, toolpath } = calcState;

  // Initial splash: shrink centered logo smoothly into the header icon slot after first paint
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setIsInitialLoading(false);
    }, 650);
    return () => window.clearTimeout(timer);
  }, []);

  // Persistent Web Worker for non-blocking toolpath generation (keeps logo animation at 60fps)
  useEffect(() => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./workers/toolpathWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<ToolpathWorkerResponse>) => {
        const { id, result, error } = event.data;
        const pending = pendingCalcRef.current;
        if (!pending || id !== calcRequestIdRef.current) return;
        if (result && !error) {
          setCalcState({ processedImage: pending.processedImage, toolpath: result });
        }
        const minVisibleMs = 420;
        const remaining = Math.max(0, minVisibleMs - (performance.now() - pending.startedAt));
        if (pending.hideTimer !== null) {
          window.clearTimeout(pending.hideTimer);
        }
        pending.hideTimer = window.setTimeout(() => {
          if (pendingCalcRef.current?.id === id) {
            pendingCalcRef.current = null;
            setIsCalculatingToolpath(false);
          }
        }, remaining);
      };
      worker.onerror = () => {
        if (pendingCalcRef.current && pendingCalcRef.current.id === calcRequestIdRef.current) {
          pendingCalcRef.current = null;
          setIsCalculatingToolpath(false);
        }
      };
      toolpathWorkerRef.current = worker;
    } catch {
      toolpathWorkerRef.current = null;
    }

    return () => {
      if (pendingCalcRef.current?.hideTimer != null) {
        window.clearTimeout(pendingCalcRef.current.hideTimer);
      }
      pendingCalcRef.current = null;
      worker?.terminate();
      toolpathWorkerRef.current = null;
    };
  }, []);

  // Recalculate raster preview & dispatch toolpath generation to the Web Worker
  useEffect(() => {
    if (!hasMountedCalcRef.current) {
      hasMountedCalcRef.current = true;
      return;
    }

    const reqId = ++calcRequestIdRef.current;
    const startedAt = performance.now();
    if (pendingCalcRef.current?.hideTimer != null) {
      window.clearTimeout(pendingCalcRef.current.hideTimer);
    }
    setIsCalculatingToolpath(true);

    let cancelled = false;
    let fallbackTimer = 0;

    // Brief debounce batches rapid slider tweaks cleanly into one worker job
    const debounceTimer = window.setTimeout(() => {
      if (cancelled || reqId !== calcRequestIdRef.current) return;
      const prevImg = prevImageInputsRef.current;
      let nextProcessed = cachedProcessedImageRef.current;
      if (prevImg.imageLayer !== imageLayer || prevImg.imageElement !== imageElement) {
        nextProcessed =
          imageLayer && imageElement ? processImageToLayer(imageElement, imageLayer) : null;
        prevImageInputsRef.current = { imageLayer, imageElement };
        cachedProcessedImageRef.current = nextProcessed;
      }

      const serializableImage = nextProcessed
        ? {
            layer: nextProcessed.layer,
            widthMm: nextProcessed.widthMm,
            heightMm: nextProcessed.heightMm,
            runs: nextProcessed.runs,
            heightField: nextProcessed.heightField,
          }
        : null;

      pendingCalcRef.current = {
        id: reqId,
        startedAt,
        processedImage: nextProcessed,
        hideTimer: null,
      };

      const worker = toolpathWorkerRef.current;
      if (worker) {
        const message: ToolpathWorkerRequest = {
          id: reqId,
          paths: svgDoc.paths,
          settings,
          tool: activeTool,
          machine,
          imageLayer: serializableImage,
        };
        try {
          worker.postMessage(message);
          return;
        } catch {
          // fall through to main-thread fallback
        }
      }

      fallbackTimer = window.setTimeout(() => {
        if (cancelled || reqId !== calcRequestIdRef.current) return;
        const nextToolpath = generateGCodeAndToolpath({
          paths: svgDoc.paths,
          settings,
          tool: activeTool,
          machine,
          imageLayer: serializableImage,
        });
        if (cancelled || reqId !== calcRequestIdRef.current) return;
        setCalcState({ processedImage: nextProcessed, toolpath: nextToolpath });
        const remaining = Math.max(0, 420 - (performance.now() - startedAt));
        const pending = pendingCalcRef.current;
        if (pending && pending.id === reqId) {
          pending.hideTimer = window.setTimeout(() => {
            if (pendingCalcRef.current?.id === reqId) {
              pendingCalcRef.current = null;
              setIsCalculatingToolpath(false);
            }
          }, remaining);
        }
      }, 0);
    }, 50);

    return () => {
      cancelled = true;
      window.clearTimeout(debounceTimer);
      window.clearTimeout(fallbackTimer);
    };
  }, [svgDoc.paths, settings, activeTool, machine, imageLayer, imageElement, regenNonce]);

  const handleRegenerateToolpaths = useCallback(() => {
    prevImageInputsRef.current = { imageLayer: null, imageElement: null };
    setSettings((prev) => clampSettingsToMachine(prev, machine));
    setRegenNonce((n) => n + 1);
  }, [machine]);

  // Clamp simulation time when toolpath regenerates
  useEffect(() => {
    setSimTimeSec((prev) => Math.min(prev, toolpath.totalDurationSec || 0));
  }, [toolpath.totalDurationSec]);

  // Smooth requestAnimationFrame simulation playback loop
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setSimTimeSec((prev) => {
        const next = prev + dt * speedMultiplier;
        if (next >= toolpath.totalDurationSec) {
          setIsPlaying(false);
          return toolpath.totalDurationSec;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speedMultiplier, toolpath.totalDurationSec]);

  // Track Fullscreen API state cleanly
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback: collapse sidebars so canvas fills maximum viewport inside sandboxed iframes
      setIsFullscreen((prev) => {
        const next = !prev;
        setLeftOpen(!next);
        setRightOpen(!next);
        return next;
      });
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space' && activeTab === 'workspace') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key.toLowerCase() === 'f' && activeTab === 'workspace') {
        setFitTrigger((n) => n + 1);
      } else if (e.key === 'Escape') {
        setSelectedPathIds(new Set());
        setHighlightedPathId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab]);

  const handleImportFile = useCallback(
    (file: File) => {
      const ext = file.name.toLowerCase().split('.').pop() || '';
      if (ext === 'svg' || ext === 'dxf') {
        const reader = new FileReader();
        reader.onload = () => {
          const content = String(reader.result || '');
          const parsed =
            ext === 'dxf'
              ? parseDxfDocument(content, file.name)
              : parseSvgDocument(content, file.name);
          const nextId = `dwg-${drawingSeqRef.current++}`;
          setDrawings((prev) => [
            ...prev,
            {
              id: nextId,
              doc: parsed,
              scalePct: 100,
              offsetXMm: 0,
              offsetYMm: 0,
              visible: true,
            },
          ]);
          setDismissedDiagIds(new Set());
          setSelectedPathIds(new Set());
          setSimTimeSec(0);
          setIsPlaying(false);
          setFitTrigger((n) => n + 1);
          setActiveTab('workspace');
        };
        reader.readAsText(file);
        return;
      }

      if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const img = new Image();
          img.onload = () => {
            const natW = img.naturalWidth || 100;
            const natH = img.naturalHeight || 100;
            const pxPerMm =
              settings.operation === 'laser' ? 10 : settings.operation === 'draw' ? 4 : 4;
            const baseWidthMm = Math.max(5, Number((natW / pxPerMm).toFixed(1)));
            const offsetXMm = 0;
            const offsetYMm = 0;

            const defaultDither = getDitherOptionsForOp(settings.operation)[0].id;
            const defaultMaxDepth = Math.min(3, Math.max(0.5, settings.stockThicknessMm));
            setPendingImageImport({
              element: img,
              layer: {
                fileName: file.name,
                dataUrl,
                naturalWidth: natW,
                naturalHeight: natH,
                baseWidthMm,
                scalePct: 100,
                scaleYPct: 100,
                lockAspectRatio: true,
                offsetXMm,
                offsetYMm,
                ditherMode: defaultDither,
                brightness: 0,
                contrast: 10,
                invert: false,
                lineSpacingMm: 0.8,
                minPowerPct:
                  settings.operation === 'laser' && machine.fixedLaserPowerPct !== undefined
                    ? machine.fixedLaserPowerPct
                    : 0,
                engravePowerPct:
                  settings.operation === 'laser' && machine.fixedLaserPowerPct !== undefined
                    ? machine.fixedLaserPowerPct
                    : settings.laserPowerPct || 65,
                minPressureS: settings.drawGrayscale ? settings.drawGrayscaleMinS : 0,
                maxPressureS: settings.drawGrayscale ? settings.drawGrayscaleMaxS : 255,
                minDepthMm: 0,
                maxDepthMm: defaultMaxDepth,
                engraveFeedMmMin: Math.min(
                  machine.maxFeedXY,
                  settings.operation === 'draw' ? 1200 : settings.operation === 'route' ? 800 : 1400
                ),
                enabled: true,
              },
            });
          };
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
      }
    },
    [
      machine.fixedLaserPowerPct,
      machine.maxFeedXY,
      settings.laserPowerPct,
      settings.operation,
      settings.stockThicknessMm,
    ]
  );

  const handleImportFiles = useCallback(
    (files: FileList | File[]) => {
      Array.from(files).forEach((f) => handleImportFile(f));
    },
    [handleImportFile]
  );

  const handleSelectTableProfile = useCallback(
    (id: string) => {
      setActiveTableId(id);
      const profile = tableProfiles.find((p) => p.id === id);
      if (!profile) return;
      const geo = solveTableGeometry(profile);
      if (geo.valid && geo.usableWidthMm >= 150 && geo.usableHeightMm >= 150) {
        setMachine((prev) => ({
          ...prev,
          workAreaX: geo.usableWidthMm,
          workAreaY: geo.usableHeightMm,
        }));
        setBedFitTrigger((n) => n + 1);
      }
    },
    [tableProfiles]
  );

  const handleCenterImageOnVector = useCallback(() => {
    if (!imageLayer) return;
    const vecBounds = svgDoc.bounds;
    const hasVec =
      Boolean(vecBounds) &&
      svgDoc.paths.length > 0 &&
      vecBounds!.width > 1 &&
      vecBounds!.height > 1;
    const rawOffX = hasVec && vecBounds ? vecBounds.minX + vecBounds.width / 2 : 0;
    const rawOffY = hasVec && vecBounds ? vecBounds.minY + vecBounds.height / 2 : 0;
    setImageLayer((prev) =>
      prev
        ? {
            ...prev,
            offsetXMm: Math.abs(rawOffX) < 0.05 ? 0 : Number(rawOffX.toFixed(1)),
            offsetYMm: Math.abs(rawOffY) < 0.05 ? 0 : Number(rawOffY.toFixed(1)),
          }
        : prev
    );
  }, [imageLayer, svgDoc.bounds, svgDoc.paths.length]);

  const handleLoadSample = useCallback((sample: SampleSvgProject) => {
    const parsed = parseSvgDocument(sample.svg, sample.name);
    const nextId = `dwg-${drawingSeqRef.current++}`;
    setDrawings([
      {
        id: nextId,
        doc: parsed,
        scalePct: 100,
        offsetXMm: 0,
        offsetYMm: 0,
        visible: true,
      },
    ]);
    setDismissedDiagIds(new Set());
    setSelectedPathIds(new Set());
    setSimTimeSec(0);
    setIsPlaying(false);
    setSettings((prev) => {
      const nextOp = machine.capabilities.includes(sample.recommendedOp)
        ? sample.recommendedOp
        : machine.capabilities[0];
      const nextToolId =
        sample.recommendedToolId ??
        (nextOp === 'laser'
          ? 'laser-10w'
          : nextOp === 'draw'
          ? 'pen-05'
          : 'endmill-3175-1f');
      const nextMat = allMaterials.find((m) => m.id === prev.materialId) || allMaterials[0];
      const nextTool = allTools.find((t) => t.id === nextToolId) || allTools[0];
      const calc = calculateFeedsAndSpeeds({
        operation: nextOp,
        material: nextMat,
        tool: nextTool,
        rpm: prev.spindleRpm,
        machine,
        stockThicknessMm: prev.stockThicknessMm,
        laserTask: prev.laserTask,
        laserEngraveStyle: prev.laserEngraveStyle,
      });
      return applyLaserCapabilities(
        {
          ...prev,
          operation: nextOp,
          toolId: nextToolId,
          cutSide: sample.recommendedCutSide ?? prev.cutSide,
          totalDepthMm: sample.recommendedDepthMm ?? prev.totalDepthMm,
          feedRateMmMin: calc.effectiveFeedMmMin,
          plungeRateMmMin: calc.recommendedPlungeMmMin,
          depthPerPassMm:
            nextOp === 'route' ? calc.recommendedStepdownMm || prev.depthPerPassMm : prev.depthPerPassMm,
          laserPowerPct:
            nextOp === 'laser' ? calc.recommendedLaserPowerPct ?? prev.laserPowerPct : prev.laserPowerPct,
          laserPasses:
            nextOp === 'laser' ? calc.recommendedLaserPasses ?? prev.laserPasses : prev.laserPasses,
          laserAirAssist:
            nextOp === 'laser'
              ? calc.recommendedLaserAirAssist === 'on'
              : prev.laserAirAssist,
          originOffsetX: 0,
          originOffsetY: 0,
        },
        machine
      );
    });
    setFitTrigger((n) => n + 1);
  }, [allMaterials, allTools, machine]);

  const handleTogglePathHatch = (pathId: string) => {
    setDrawings((prev) =>
      prev.map((d) => ({
        ...d,
        doc: {
          ...d.doc,
          paths: d.doc.paths.map((p) => {
            if (`${d.id}::${p.id}` !== pathId) return p;
            const current = p.overrideHatchFill ?? settings.hatchFill;
            const next = !current;
            return {
              ...p,
              overrideHatchFill: next === settings.hatchFill ? undefined : next,
            };
          }),
        },
      }))
    );
    setSelectedPathIds(new Set([pathId]));
    setHighlightedPathId(pathId);
  };

  const handleOperationSwitch = (op: OperationMode) => {
    if (op === 'route') setHatchClickMode(false);
    const isRouteTool =
      activeTool.kind === 'endmill' || activeTool.kind === 'ballnose' || activeTool.kind === 'vbit';
    const nextTool =
      op === 'laser'
        ? 'laser-10w'
        : op === 'draw'
        ? 'pen-05'
        : isRouteTool
        ? activeTool.id
        : 'endmill-3175-1f';
    const nextToolObj = allTools.find((t) => t.id === nextTool) || allTools[0];
    const calc = calculateFeedsAndSpeeds({
      operation: op,
      material: activeMaterial,
      tool: nextToolObj,
      rpm: settings.spindleRpm,
      machine,
      stockThicknessMm: settings.stockThicknessMm,
      laserTask: settings.laserTask,
      laserEngraveStyle: settings.laserEngraveStyle,
    });
    setSettings((prev) =>
      applyLaserCapabilities(
        {
          ...prev,
          operation: op,
          toolId: nextTool,
          feedRateMmMin: calc.effectiveFeedMmMin,
          plungeRateMmMin: calc.recommendedPlungeMmMin,
          depthPerPassMm:
            op === 'route' ? calc.recommendedStepdownMm || prev.depthPerPassMm : prev.depthPerPassMm,
          laserPowerPct:
            op === 'laser' ? calc.recommendedLaserPowerPct ?? prev.laserPowerPct : prev.laserPowerPct,
          laserPasses:
            op === 'laser' ? calc.recommendedLaserPasses ?? prev.laserPasses : prev.laserPasses,
          laserAirAssist:
            op === 'laser'
              ? calc.recommendedLaserAirAssist === 'on'
              : prev.laserAirAssist,
        },
        machine
      )
    );
    setImageLayer((prev) => {
      if (!prev) return prev;
      const validOptions = getDitherOptionsForOp(op);
      if (validOptions.some((o) => o.id === prev.ditherMode)) return prev;
      return { ...prev, ditherMode: validOptions[0].id };
    });
    setSimTimeSec(0);
    setIsPlaying(false);
  };

  const handleSelectDevice = useCallback(
    (deviceId: string) => {
      const nextDevice = getDeviceProfileById(deviceId);
      setMachine(nextDevice);
      if (!nextDevice.supportsTableConfigurator) {
        setActiveTab((prev) => (prev === 'table' ? 'workspace' : prev));
      }
      if (!nextDevice.capabilities.includes('draw') && !nextDevice.capabilities.includes('laser')) {
        setHatchClickMode(false);
      }
      setSettings((prev) =>
        clampSettingsToMachine(prev, nextDevice, getMachineOrigin(machine))
      );
      setBedFitTrigger((n) => n + 1);
      setSimTimeSec(0);
      setIsPlaying(false);
    },
    [machine]
  );

  const handleQuickFix = (issue: DiagnosticIssue) => {
    if (!issue.fixType) return;
    if (issue.fixType === 'REMOVE_ELEMENT') {
      setDismissedDiagIds((prev) => new Set([...prev, issue.id]));
      return;
    }
    if (issue.fixType === 'CLAMP_DEPTH') {
      setSettings((prev) => ({ ...prev, totalDepthMm: machine.maxZTravel }));
      return;
    }
    const artOffX = isCornerOrigin(getMachineOrigin(machine)) ? 0 : settings.originOffsetX;
    const artOffY = isCornerOrigin(getMachineOrigin(machine)) ? 0 : settings.originOffsetY;
    if (issue.fixType === 'SCALE_TO_STOCK') {
      setDrawings((prev) =>
        prev.map((d) => ({
          ...d,
          scalePct: 100,
          offsetXMm: 0,
          offsetYMm: 0,
          doc: applyFixTypeToDocument(
            d.doc,
            'SCALE_TO_STOCK',
            undefined,
            settings.stockWidthMm,
            settings.stockHeightMm,
            artOffX,
            artOffY
          ),
        }))
      );
      return;
    }
    if (!issue.pathId) return;
    const ref = splitMergedPathId(issue.pathId);
    if (!ref) return;
    setDrawings((prev) =>
      prev.map((d) =>
        d.id === ref.drawingId
          ? {
              ...d,
              doc: applyFixTypeToDocument(
                d.doc,
                issue.fixType!,
                ref.localPathId,
                settings.stockWidthMm,
                settings.stockHeightMm,
                artOffX,
                artOffY
              ),
            }
          : d
      )
    );
  };

  const handleFixAllSafe = () => {
    const nextDismissed = new Set(dismissedDiagIds);
    let clampDepth = false;
    let nextDrawings = drawings;
    const artOffX = isCornerOrigin(getMachineOrigin(machine)) ? 0 : settings.originOffsetX;
    const artOffY = isCornerOrigin(getMachineOrigin(machine)) ? 0 : settings.originOffsetY;
    for (const issue of diagnostics) {
      if (!issue.fixType) continue;
      if (issue.fixType === 'REMOVE_ELEMENT') {
        nextDismissed.add(issue.id);
      } else if (issue.fixType === 'CLAMP_DEPTH') {
        clampDepth = true;
      } else if (issue.fixType === 'SCALE_TO_STOCK') {
        nextDrawings = nextDrawings.map((d) => ({
          ...d,
          scalePct: 100,
          offsetXMm: 0,
          offsetYMm: 0,
          doc: applyFixTypeToDocument(
            d.doc,
            'SCALE_TO_STOCK',
            undefined,
            settings.stockWidthMm,
            settings.stockHeightMm,
            artOffX,
            artOffY
          ),
        }));
      } else if (issue.pathId) {
        const ref = splitMergedPathId(issue.pathId);
        if (ref) {
          nextDrawings = nextDrawings.map((d) =>
            d.id === ref.drawingId
              ? {
                  ...d,
                  doc: applyFixTypeToDocument(
                    d.doc,
                    issue.fixType!,
                    ref.localPathId,
                    settings.stockWidthMm,
                    settings.stockHeightMm,
                    artOffX,
                    artOffY
                  ),
                }
              : d
          );
        }
      }
    }
    setDrawings(nextDrawings);
    setDismissedDiagIds(nextDismissed);
    if (clampDepth) {
      setSettings((prev) => ({ ...prev, totalDepthMm: machine.maxZTravel }));
    }
  };

  const handleExportGCode = () => {
    const baseName = svgDoc.fileName.replace(/\.(svg|dxf)$/i, '').replace(/\s+/g, '_');
    const blob = new Blob([toolpath.gcode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const colorTag =
      settings.operation === 'draw' && settings.drawColorFilter
        ? `_${settings.drawColorFilter.replace(/[^a-zA-Z0-9]+/g, '')}`
        : '';
    const reliefPassTag =
      settings.operation === 'route' &&
      imageLayer?.enabled &&
      (imageLayer.carveMode === 'rough' || imageLayer.carveMode === 'finish')
        ? `_${imageLayer.carveMode}`
        : '';
    a.download = `${baseName}_${settings.operation}${reliefPassTag}${colorTag}_${machine.id}.gcode`;
    a.click();
    URL.revokeObjectURL(url);
    if (
      settings.operation === 'route' &&
      imageLayer?.enabled &&
      imageLayer.carveMode === 'rough' &&
      activeTool
    ) {
      setImageLayer((prev) =>
        prev
          ? {
              ...prev,
              roughedWithBitMm: activeTool.diameterMm,
              roughedWithBitKind: activeTool.kind,
            }
          : prev
      );
    }
  };

  const errCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warnCount = diagnostics.filter((d) => d.severity === 'warning').length;

  const showConfigNotice = (kind: 'success' | 'error', message: string) => {
    setConfigNotice({ kind, message });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setConfigNotice(null);
      noticeTimerRef.current = null;
    }, 3000);
  };

  const handleSaveConfig = () => {
    const payload = {
      format: 'toolpath-studio-project',
      version: 1,
      appVersion: packageJson.version,
      savedAt: new Date().toISOString(),
      theme,
      lang,
      machine,
      tableProfiles,
      activeTableId,
      customMaterials,
      customTools,
      settings,
      drawings,
      drawingSeq: drawingSeqRef.current,
      imageLayer,
      dismissedDiagIds: Array.from(dismissedDiagIds),
      projection,
    };
    try {
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `toolpath-project-${dateStamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showConfigNotice('success', t.projectSaved);
    } catch {
      showConfigNotice('error', t.projectSaveFailed);
    }
  };

  const handleLoadConfigFile = async (file: File) => {
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        parsed.format !== 'toolpath-studio-project' ||
        parsed.version !== 1
      ) {
        showConfigNotice('error', t.projectInvalid);
        return;
      }

      if (parsed.theme === 'dark' || parsed.theme === 'light') {
        setTheme(parsed.theme);
      }

      if (isAppLanguage(parsed.lang)) {
        setLang(parsed.lang);
      }

      if (parsed.projection === '2d' || parsed.projection === 'iso') {
        setProjection(parsed.projection);
      }

      const m = parsed.machine as Partial<MachineProfile>;
      const baseMachine = getDeviceProfileById(typeof m?.id === 'string' ? m.id : undefined);
      if (!baseMachine.supportsTableConfigurator) {
        setActiveTab((tab) => (tab === 'table' ? 'workspace' : tab));
      }
      const nextMachine: MachineProfile = {
        ...baseMachine,
        workAreaX:
          baseMachine.supportsTableConfigurator &&
          typeof m?.workAreaX === 'number' &&
          Number.isFinite(m.workAreaX) &&
          m.workAreaX >= 200
            ? m.workAreaX
            : baseMachine.workAreaX,
        workAreaY:
          baseMachine.supportsTableConfigurator &&
          typeof m?.workAreaY === 'number' &&
          Number.isFinite(m.workAreaY) &&
          m.workAreaY >= 200
            ? m.workAreaY
            : baseMachine.workAreaY,
      };
      setMachine(nextMachine);

      const loadedTables = Array.isArray(parsed.tableProfiles) && parsed.tableProfiles.length > 0
        ? (parsed.tableProfiles as TableProfile[])
        : DEFAULT_TABLE_PROFILES;
      setTableProfiles(loadedTables);
      const matchedTable = loadedTables.find((tp) => tp.id === parsed.activeTableId);
      setActiveTableId(matchedTable ? matchedTable.id : loadedTables[0].id);

      setCustomMaterials(Array.isArray(parsed.customMaterials) ? (parsed.customMaterials as MaterialPreset[]) : []);
      setCustomTools(Array.isArray(parsed.customTools) ? (parsed.customTools as ToolBit[]) : []);

      const loadedDrawings = Array.isArray(parsed.drawings) ? (parsed.drawings as ImportedDrawing[]) : [];
      setDrawings(loadedDrawings);
      setSelectedPathIds(new Set());
      setHighlightedPathId(null);

      let maxSeq =
        typeof parsed.drawingSeq === 'number' && Number.isFinite(parsed.drawingSeq)
          ? Math.floor(parsed.drawingSeq)
          : 1;
      for (const d of loadedDrawings) {
        const match = /^dwg-(\d+)$/.exec(d.id);
        if (match) {
          maxSeq = Math.max(maxSeq, Number(match[1]) + 1);
        }
      }
      drawingSeqRef.current = Math.max(1, maxSeq);

      const token = ++imageLoadTokenRef.current;
      const layer = parsed.imageLayer as ImageLayerState | null;
      if (layer && typeof layer === 'object' && typeof layer.dataUrl === 'string' && layer.dataUrl.length > 0) {
        setImageLayer(layer);
        setIsImageSelected(false);
        const img = new Image();
        img.onload = () => {
          if (imageLoadTokenRef.current === token) {
            setImageElement(img);
          }
        };
        img.onerror = () => {
          if (imageLoadTokenRef.current === token) {
            setImageElement(null);
            showConfigNotice('error', t.projectImageDecodeError);
          }
        };
        img.src = layer.dataUrl;
      } else {
        setImageLayer(null);
        setImageElement(null);
        setIsImageSelected(false);
      }

      setDismissedDiagIds(
        new Set(
          Array.isArray(parsed.dismissedDiagIds)
            ? parsed.dismissedDiagIds.filter((id): id is string => typeof id === 'string')
            : []
        )
      );

      setSettings(
        clampSettingsToMachine(
          {
            ...DEFAULT_TOOLPATH_SETTINGS,
            ...(parsed.settings as Partial<ToolpathSettings>),
          },
          nextMachine
        )
      );

      setIsPlaying(false);
      setSimTimeSec(0);
      setFitTrigger((n) => n + 1);
      showConfigNotice('success', `${t.projectLoadedPrefix} ${file.name}`);
    } catch {
      showConfigNotice('error', t.projectReadError);
    }
  };

  return (
    <LanguageProvider lang={lang} setLang={setLang}>
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0f1115] text-slate-100">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".svg,.dxf,.jpg,.jpeg,.png,image/svg+xml,image/jpeg,image/png"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleImportFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={configFileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleLoadConfigFile(file);
          }
          e.target.value = '';
        }}
      />

      {configNotice && (
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-50 px-3 py-2 rounded-md border text-xs font-medium shadow-lg ${
            configNotice.kind === 'error'
              ? 'bg-[#1c1416] border-red-500/50 text-red-300'
              : 'bg-[#1c2029] border-amber-500/40 text-amber-200'
          }`}
        >
          {configNotice.message}
        </div>
      )}

      {pendingImageImport && (
        <ImageImportModal
          imageElement={pendingImageImport.element}
          layer={pendingImageImport.layer}
          operation={settings.operation}
          stockThicknessMm={settings.stockThicknessMm}
          machine={machine}
          onChange={(patch) =>
            setPendingImageImport((prev) =>
              prev ? { ...prev, layer: { ...prev.layer, ...patch } } : prev
            )
          }
          onCancel={() => setPendingImageImport(null)}
          onConfirm={() => {
            imageLoadTokenRef.current++;
            setImageElement(pendingImageImport.element);
            setImageLayer(pendingImageImport.layer);
            setPendingImageImport(null);
            setSelectedPathIds(new Set());
            setHighlightedPathId(null);
            setIsImageSelected(true);
            setRightOpen(true);
            setInspectorTab('setup');
            setSimTimeSec(0);
            setIsPlaying(false);
            setFitTrigger((n) => n + 1);
            setActiveTab('workspace');
          }}
        />
      )}

      <BrandLogoController
        slotRef={logoSlotRef}
        isCentered={isInitialLoading || isCalculatingToolpath}
        label={isInitialLoading ? t.loadingWorkspace : t.calculatingToolpaths}
        theme={theme}
      />

      {/* Unified single-row app & workspace menu bar */}
      <header className="h-12 shrink-0 px-3.5 border-b border-[#262b36] bg-[#14171d] grid grid-cols-[1fr_auto_1fr] items-center gap-3 overflow-x-auto">
        <div className="flex items-center gap-2 shrink-0 justify-self-start">
          <a
            href="#workspace"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('workspace');
            }}
            className="flex items-center gap-2 text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            <span
              ref={logoSlotRef}
              className="inline-block w-[22px] h-[22px] shrink-0"
              aria-hidden="true"
            />
            <span>Toolpath Studio</span>
            <span className="text-[11px] font-mono font-normal text-slate-400">
              v{packageJson.version}
            </span>
          </a>

          {activeTab === 'workspace' && (
            <button
              type="button"
              onClick={() => setLeftOpen((v) => !v)}
              title={leftOpen ? t.hideDesignSidebar : t.showDesignSidebar}
              className={`p-1.5 rounded-md border transition-colors shrink-0 ${
                leftOpen
                  ? 'bg-[#262b36] border-[#323846] text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-[#1f2430]'
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5" />
            </button>
          )}

          <span className="h-5 w-px bg-[#262b36] shrink-0" />

          <button
            type="button"
            onClick={handleSaveConfig}
            title={t.saveProjectTitle}
            aria-label={t.saveProjectTitle}
            className="px-2 py-1 rounded-md border border-[#323846] bg-[#1b2029] hover:bg-[#262c38] text-slate-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            {t.save}
          </button>
          <button
            type="button"
            onClick={() => configFileInputRef.current?.click()}
            title={t.loadProjectTitle}
            aria-label={t.loadProjectTitle}
            className="px-2 py-1 rounded-md border border-[#323846] bg-[#1b2029] hover:bg-[#262c38] text-slate-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            {t.load}
          </button>
        </div>

        <nav className="flex items-center justify-center gap-4 text-xs font-medium justify-self-center">
          {(
            [
              { id: 'workspace', label: t.navWorkspace },
              ...(machine.supportsTableConfigurator
                ? [{ id: 'table' as AppTab, label: t.navTable }]
                : []),
              { id: 'materials', label: t.navMaterials },
              ...(errCount + warnCount > 0 || activeTab === 'diagnostics'
                ? [
                    {
                      id: 'diagnostics' as AppTab,
                      label:
                        errCount + warnCount > 0
                          ? `${t.navDiagnostics} (${errCount + warnCount})`
                          : t.navDiagnostics,
                    },
                  ]
                : []),
              { id: 'updates', label: t.navDevice },
              { id: 'changelog', label: t.navUpdates },
            ] as { id: AppTab; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`py-3 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'border-amber-500 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0 justify-self-end">
          {activeTab === 'workspace' && (
            <>
              {(errCount > 0 || warnCount > 0) && (
                <button
                  onClick={() => setActiveTab('diagnostics')}
                  className={`px-2 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    errCount > 0
                      ? 'border-red-500/40 bg-red-500/10 text-red-400 hover:text-red-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-400 hover:text-amber-300'
                  }`}
                >
                  {errCount > 0 ? (
                    <AlertCircle className="w-3.5 h-3.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  {errCount > 0
                    ? `${errCount} ${t.errShort}`
                    : `${warnCount} ${t.warnShort}`}
                </button>
              )}

              <button
                onClick={handleToggleFullscreen}
                title={isFullscreen ? t.exitFullscreen : t.maximizeFullscreen}
                className="p-1.5 rounded-md border border-transparent text-slate-300 hover:text-white hover:bg-[#1f2430] transition-colors"
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
              <button
                onClick={() => setRightOpen((v) => !v)}
                title={rightOpen ? t.hideInspectorPanel : t.showInspectorPanel}
                className={`p-1.5 rounded-md border transition-colors ${
                  rightOpen
                    ? 'bg-[#262b36] border-[#323846] text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-[#1f2430]'
                }`}
              >
                <PanelRight className="w-3.5 h-3.5" />
              </button>

              <span className="h-5 w-px bg-[#262b36] shrink-0" />
            </>
          )}

          {/* Light / Dark mode toggle button */}
          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? t.switchToLightMode : t.switchToDarkMode}
            aria-label={theme === 'dark' ? t.switchToLightMode : t.switchToDarkMode}
            className="p-1.5 rounded-md border border-[#323846] bg-[#1f2430] hover:bg-[#2a3140] text-slate-200 transition-colors shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-slate-300" />
            )}
          </button>

          {/* Language selector (English / 中文 / 日本語) */}
          <div
            role="group"
            aria-label={t.languageSelectorLabel}
            className="flex items-center gap-0.5 bg-[#0f1115] border border-[#323846] rounded-md p-0.5 shrink-0"
          >
            {LANGUAGE_OPTIONS.map((option) => {
              const active = lang === option.code;
              return (
                <button
                  key={option.code}
                  type="button"
                  onClick={() => setLang(option.code)}
                  title={option.nativeName}
                  aria-label={option.nativeName}
                  aria-pressed={active}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-[#1f2430]'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content Area (Edge-to-Edge Fullscreen Fluid Layout) */}
      {activeTab === 'workspace' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {leftOpen && (
              <SidebarPanel
                document={svgDoc}
                activeSubTab={sidebarTab}
                onSubTabChange={setSidebarTab}
                locateTrigger={locateTrigger}
                highlightedPathId={highlightedPathId}
                drawings={drawings}
                onUpdateDrawing={(id, patch) =>
                  setDrawings((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)))
                }
                onRemoveDrawing={(id) => {
                  setDrawings((prev) => prev.filter((d) => d.id !== id));
                  setSelectedPathIds((prev) => {
                    const next = new Set<string>();
                    for (const pid of prev) {
                      if (!pid.startsWith(`${id}::`)) next.add(pid);
                    }
                    return next;
                  });
                }}
                onCenterDrawing={(id) =>
                  setDrawings((prev) =>
                    prev.map((d) => (d.id === id ? { ...d, offsetXMm: 0, offsetYMm: 0 } : d))
                  )
                }
                samples={SAMPLE_PROJECTS}
                onLoadSample={handleLoadSample}
                onImportClick={() => fileInputRef.current?.click()}
                imageLayer={imageLayer}
                imageSizeMm={
                  processedImage
                    ? { widthMm: processedImage.widthMm, heightMm: processedImage.heightMm }
                    : null
                }
                onUpdateImageLayer={(patch) =>
                  setImageLayer((prev) => (prev ? { ...prev, ...patch } : prev))
                }
                onRemoveImageLayer={() => {
                  imageLoadTokenRef.current++;
                  setImageLayer(null);
                  setImageElement(null);
                  setIsImageSelected(false);
                }}
                onCenterImageOnVector={handleCenterImageOnVector}
                tableProfiles={tableProfiles}
                activeTableId={activeTableId}
                onSelectTableProfile={handleSelectTableProfile}
                materials={allMaterials}
                tools={allTools}
                machine={machine}
                settings={settings}
                onOperationChange={handleOperationSwitch}
                onUpdateSettings={(patch) =>
                  setSettings((prev) => {
                    const next = { ...prev, ...patch };
                    const matChanged = patch.materialId !== undefined && patch.materialId !== prev.materialId;
                    const toolChanged = patch.toolId !== undefined && patch.toolId !== prev.toolId;
                    const rpmChanged = patch.spindleRpm !== undefined && patch.spindleRpm !== prev.spindleRpm;
                    const laserTaskChanged =
                      next.operation === 'laser' &&
                      patch.laserTask !== undefined &&
                      patch.laserTask !== prev.laserTask;
                    const laserStyleChanged =
                      next.operation === 'laser' &&
                      patch.laserEngraveStyle !== undefined &&
                      patch.laserEngraveStyle !== prev.laserEngraveStyle;
                    const laserParamChanged =
                      next.operation === 'laser' &&
                      ((patch.stockThicknessMm !== undefined && patch.stockThicknessMm !== prev.stockThicknessMm) ||
                        (patch.laserPowerPct !== undefined && patch.laserPowerPct !== prev.laserPowerPct) ||
                        laserTaskChanged ||
                        laserStyleChanged);
                    if (matChanged || toolChanged || rpmChanged || laserParamChanged) {
                      const nextMat = allMaterials.find((m) => m.id === next.materialId) || allMaterials[0];
                      const nextTool = allTools.find((t) => t.id === next.toolId) || allTools[0];
                      const nextRpm =
                        matChanged && patch.spindleRpm === undefined
                          ? nextMat.recommendedRpm
                          : next.spindleRpm;
                      // Fall back to engrave if selected material cannot be cut with 10W diode
                      if (
                        next.operation === 'laser' &&
                        next.laserTask === 'cut' &&
                        nextMat.laserCutPowerPct === 0 &&
                        nextMat.laserEngravePowerPct > 0
                      ) {
                        next.laserTask = 'engrave';
                      }
                      const shouldResetLaserPower =
                        next.operation === 'laser' &&
                        patch.laserPowerPct === undefined &&
                        (matChanged || laserTaskChanged || laserStyleChanged);
                      const calc = calculateFeedsAndSpeeds({
                        operation: next.operation,
                        material: nextMat,
                        tool: nextTool,
                        rpm: nextRpm,
                        machine,
                        stockThicknessMm: next.stockThicknessMm,
                        laserPowerPct: shouldResetLaserPower ? undefined : next.laserPowerPct,
                        laserTask: next.laserTask,
                        laserEngraveStyle: next.laserEngraveStyle,
                      });
                      if (shouldResetLaserPower && calc.recommendedLaserPowerPct !== undefined) {
                        next.laserPowerPct = calc.recommendedLaserPowerPct;
                      }
                      if (patch.feedRateMmMin === undefined) {
                        next.feedRateMmMin = calc.effectiveFeedMmMin;
                      }
                      if (patch.plungeRateMmMin === undefined) {
                        next.plungeRateMmMin = calc.recommendedPlungeMmMin;
                      }
                      if (
                        next.operation === 'route' &&
                        (matChanged || toolChanged) &&
                        patch.depthPerPassMm === undefined
                      ) {
                        next.depthPerPassMm = calc.recommendedStepdownMm || nextMat.maxDepthPerPassMm;
                      }
                      if (
                        next.operation === 'laser' &&
                        patch.laserPasses === undefined &&
                        calc.recommendedLaserPasses !== undefined
                      ) {
                        next.laserPasses = calc.recommendedLaserPasses;
                      }
                      if (
                        next.operation === 'laser' &&
                        patch.laserAirAssist === undefined &&
                        calc.recommendedLaserAirAssist !== undefined
                      ) {
                        next.laserAirAssist = calc.recommendedLaserAirAssist === 'on';
                      }
                      if (matChanged && patch.spindleRpm === undefined) {
                        next.spindleRpm = nextRpm;
                      }
                    }
                    return applyLaserCapabilities(next, machine);
                  })
                }
                feedsCalc={feedsCalc}
                onApplyRecommendedFeeds={() =>
                  setSettings((prev) => {
                    if (prev.operation === 'laser') {
                      const calc = calculateFeedsAndSpeeds({
                        operation: 'laser',
                        material: activeMaterial,
                        tool: activeTool,
                        rpm: prev.spindleRpm,
                        machine,
                        stockThicknessMm: prev.stockThicknessMm,
                        laserTask: prev.laserTask,
                        laserEngraveStyle: prev.laserEngraveStyle,
                      });
                      return applyLaserCapabilities(
                        {
                          ...prev,
                          feedRateMmMin: calc.effectiveFeedMmMin,
                          plungeRateMmMin: calc.recommendedPlungeMmMin,
                          laserPowerPct: calc.recommendedLaserPowerPct ?? prev.laserPowerPct,
                          laserPasses: calc.recommendedLaserPasses ?? prev.laserPasses,
                          laserAirAssist:
                            calc.recommendedLaserAirAssist !== undefined
                              ? calc.recommendedLaserAirAssist === 'on'
                              : prev.laserAirAssist,
                        },
                        machine
                      );
                    }
                    return {
                      ...prev,
                      feedRateMmMin: feedsCalc.effectiveFeedMmMin,
                      plungeRateMmMin: feedsCalc.recommendedPlungeMmMin,
                      depthPerPassMm: feedsCalc.recommendedStepdownMm || prev.depthPerPassMm,
                      spindleRpm: feedsCalc.suggestedLowerRpm ?? prev.spindleRpm,
                    };
                  })
                }
                onOpenCalculator={() => setActiveTab('materials')}
                selectedPathIds={selectedPathIds}
                isImageSelected={isImageSelected}
                onSelectImage={(additive) => {
                  if (!imageLayer) return;
                  if (additive) {
                    setIsImageSelected((prev) => {
                      const next = !prev;
                      if (next) {
                        setRightOpen(true);
                        setInspectorTab('setup');
                      }
                      return next;
                    });
                  } else {
                    setSelectedPathIds(new Set());
                    setHighlightedPathId(null);
                    setIsImageSelected(true);
                    setRightOpen(true);
                    setInspectorTab('setup');
                  }
                }}
                onSetImageSelected={(selected) => {
                  setIsImageSelected(Boolean(selected && imageLayer));
                  if (selected && imageLayer) {
                    setRightOpen(true);
                    setInspectorTab('setup');
                  }
                }}
                onSelectPath={(id, additive) => {
                  if (!id) {
                    if (!additive) {
                      setSelectedPathIds(new Set());
                      setHighlightedPathId(null);
                      setIsImageSelected(false);
                    }
                    return;
                  }
                  const isRemoving = Boolean(additive && selectedPathIds.has(id));
                  if (!additive) {
                    setIsImageSelected(false);
                  }
                  setSelectedPathIds((prev) => {
                    if (additive) {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    }
                    return new Set([id]);
                  });
                  if (isRemoving) {
                    setHighlightedPathId((prev) => (prev === id ? null : prev));
                  } else {
                    setHighlightedPathId(id);
                    setRightOpen(true);
                    setInspectorTab('setup');
                  }
                }}
                onSelectPathsBulk={(ids) => {
                  setSelectedPathIds(new Set(ids));
                  setHighlightedPathId(ids.length === 1 ? ids[0] : null);
                  if (ids.length > 0) {
                    setRightOpen(true);
                    setInspectorTab('setup');
                  }
                }}
                onTogglePathIncluded={(id) => {
                  const ref = splitMergedPathId(id);
                  if (!ref) return;
                  setDrawings((prev) =>
                    prev.map((d) =>
                      d.id === ref.drawingId
                        ? {
                            ...d,
                            doc: {
                              ...d.doc,
                              paths: d.doc.paths.map((p) =>
                                p.id === ref.localPathId ? { ...p, included: !p.included } : p
                              ),
                            },
                          }
                        : d
                    )
                  );
                }}
                onRenamePath={(id, label) => {
                  const ref = splitMergedPathId(id);
                  if (!ref) return;
                  setDrawings((prev) =>
                    prev.map((d) =>
                      d.id === ref.drawingId
                        ? {
                            ...d,
                            doc: {
                              ...d.doc,
                              paths: d.doc.paths.map((p) =>
                                p.id === ref.localPathId ? { ...p, label } : p
                              ),
                            },
                          }
                        : d
                    )
                  );
                }}
                onDeletePath={(id) => {
                  const ref = splitMergedPathId(id);
                  if (!ref) return;
                  setDrawings((prev) =>
                    prev.map((d) =>
                      d.id === ref.drawingId
                        ? {
                            ...d,
                            doc: {
                              ...d.doc,
                              paths: d.doc.paths.filter((p) => p.id !== ref.localPathId),
                              diagnostics: d.doc.diagnostics.filter((diag) => diag.pathId !== ref.localPathId),
                            },
                          }
                        : d
                    )
                  );
                  setSelectedPathIds((prev) => {
                    if (!prev.has(id)) return prev;
                    const next = new Set(prev);
                    next.delete(id);
                    return next;
                  });
                  setHighlightedPathId((prev) => (prev === id ? null : prev));
                }}
                onSetSelectedIncluded={(included) => {
                  if (selectedPathIds.size > 0) {
                    setDrawings((prev) =>
                      prev.map((d) => ({
                        ...d,
                        doc: {
                          ...d.doc,
                          paths: d.doc.paths.map((p) =>
                            selectedPathIds.has(`${d.id}::${p.id}`) ? { ...p, included } : p
                          ),
                        },
                      }))
                    );
                  }
                  if (isImageSelected && imageLayer) {
                    setImageLayer((prev) => (prev ? { ...prev, enabled: included } : prev));
                  }
                }}
                onDeleteSelectedPaths={() => {
                  if (selectedPathIds.size > 0) {
                    setDrawings((prev) =>
                      prev.map((d) => {
                        const removedLocalIds = new Set<string>();
                        const nextPaths = d.doc.paths.filter((p) => {
                          const remove = selectedPathIds.has(`${d.id}::${p.id}`);
                          if (remove) removedLocalIds.add(p.id);
                          return !remove;
                        });
                        if (removedLocalIds.size === 0) return d;
                        return {
                          ...d,
                          doc: {
                            ...d.doc,
                            paths: nextPaths,
                            diagnostics: d.doc.diagnostics.filter(
                              (diag) => !diag.pathId || !removedLocalIds.has(diag.pathId)
                            ),
                          },
                        };
                      })
                    );
                    setSelectedPathIds(new Set());
                    setHighlightedPathId((prev) => (prev && selectedPathIds.has(prev) ? null : prev));
                  }
                  if (isImageSelected) {
                    imageLoadTokenRef.current++;
                    setImageLayer(null);
                    setImageElement(null);
                    setIsImageSelected(false);
                  }
                }}
                onGroupSelectedPaths={() => {
                  if (selectedPathIds.size === 0) return null;
                  const usedNumbers = new Set<number>();
                  for (const d of drawings) {
                    for (const p of d.doc.paths) {
                      if (!p.groupName) continue;
                      const m = /^Group\s+(\d+)$/i.exec(p.groupName.trim());
                      if (m) usedNumbers.add(Number(m[1]));
                    }
                  }
                  let nextNum = 1;
                  while (usedNumbers.has(nextNum)) nextNum++;
                  const newGroupId = `group-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                  const newGroupName = `Group ${nextNum}`;
                  setDrawings((prev) =>
                    prev.map((d) => ({
                      ...d,
                      doc: {
                        ...d.doc,
                        paths: d.doc.paths.map((p) =>
                          selectedPathIds.has(`${d.id}::${p.id}`)
                            ? { ...p, groupId: newGroupId, groupName: newGroupName }
                            : p
                        ),
                      },
                    }))
                  );
                  return { id: newGroupId, name: newGroupName };
                }}
                onUngroupPaths={(groupId) => {
                  setDrawings((prev) =>
                    prev.map((d) => ({
                      ...d,
                      doc: {
                        ...d.doc,
                        paths: d.doc.paths.map((p) =>
                          p.groupId === groupId
                            ? { ...p, groupId: undefined, groupName: undefined }
                            : p
                        ),
                      },
                    }))
                  );
                }}
                onUngroupSelectedPaths={() => {
                  if (selectedPathIds.size === 0) return;
                  setDrawings((prev) =>
                    prev.map((d) => ({
                      ...d,
                      doc: {
                        ...d.doc,
                        paths: d.doc.paths.map((p) =>
                          selectedPathIds.has(`${d.id}::${p.id}`)
                            ? { ...p, groupId: undefined, groupName: undefined }
                            : p
                        ),
                      },
                    }))
                  );
                }}
                onRenameGroup={(groupId, name) => {
                  const trimmed = name.trim();
                  if (!trimmed) return;
                  setDrawings((prev) =>
                    prev.map((d) => ({
                      ...d,
                      doc: {
                        ...d.doc,
                        paths: d.doc.paths.map((p) =>
                          p.groupId === groupId ? { ...p, groupName: trimmed } : p
                        ),
                      },
                    }))
                  );
                }}
                onSetGroupIncluded={(groupId, included) => {
                  setDrawings((prev) =>
                    prev.map((d) => ({
                      ...d,
                      doc: {
                        ...d.doc,
                        paths: d.doc.paths.map((p) =>
                          p.groupId === groupId ? { ...p, included } : p
                        ),
                      },
                    }))
                  );
                }}
                diagnostics={diagnostics}
                onOpenDiagnostics={() => setActiveTab('diagnostics')}
                onQuickFix={handleQuickFix}
              />
            )}

            <CanvasViewport
              machine={machine}
              stockWidthMm={settings.stockWidthMm}
              stockHeightMm={settings.stockHeightMm}
              stockThicknessMm={settings.stockThicknessMm}
              originOffsetX={settings.originOffsetX}
              originOffsetY={settings.originOffsetY}
              operation={settings.operation}
              paths={svgDoc.paths}
              diagnostics={diagnostics}
              toolpath={toolpath}
              selectedPathIds={selectedPathIds}
              highlightedPathId={highlightedPathId}
              onSelectPath={(id, additive) => {
                if (!id) {
                  if (!additive) {
                    setSelectedPathIds(new Set());
                    setHighlightedPathId(null);
                    setIsImageSelected(false);
                  }
                  return;
                }
                const isRemoving = Boolean(additive && selectedPathIds.has(id));
                if (!additive) {
                  setIsImageSelected(false);
                }
                setSelectedPathIds((prev) => {
                  if (additive) {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  }
                  return new Set([id]);
                });
                if (isRemoving) {
                  setHighlightedPathId((prev) => (prev === id ? null : prev));
                } else {
                  setHighlightedPathId(id);
                  setRightOpen(true);
                  setInspectorTab('setup');
                }
              }}
              simulationTimeSec={simTimeSec}
              isPlaying={isPlaying}
              showRapids={showRapids}
              onToggleRapids={() => setShowRapids((v) => !v)}
              showToolpath={showToolpath}
              onToggleToolpath={() => setShowToolpath((v) => !v)}
              showOriginalSvg={showOriginalSvg}
              onToggleOriginalSvg={() => setShowOriginalSvg((v) => !v)}
              hatchClickMode={hatchClickMode}
              onToggleHatchClickMode={() => setHatchClickMode((v) => !v)}
              onTogglePathHatch={handleTogglePathHatch}
              defaultHatchFill={settings.hatchFill}
              projection={projection}
              onProjectionChange={setProjection}
              onDropSvgFile={handleImportFile}
              fitTrigger={fitTrigger}
              bedFitTrigger={bedFitTrigger}
              theme={theme}
              isLaserGrayscale={Boolean(
                imageLayer && imageLayer.enabled && imageLayer.ditherMode === 'grayscale'
              )}
              imagePreview={
                processedImage && processedImage.layer.enabled
                  ? {
                      canvas: processedImage.previewCanvas,
                      xMm:
                        (isCornerOrigin(getMachineOrigin(machine)) ? 0 : settings.originOffsetX) +
                        processedImage.layer.offsetXMm -
                        processedImage.widthMm / 2,
                      yMm:
                        (isCornerOrigin(getMachineOrigin(machine)) ? 0 : settings.originOffsetY) +
                        processedImage.layer.offsetYMm -
                        processedImage.heightMm / 2,
                      widthMm: processedImage.widthMm,
                      heightMm: processedImage.heightMm,
                    }
                  : null
              }
            />

            {rightOpen && (
              <InspectorPanel
                activeSubTab={inspectorTab}
                onSubTabChange={setInspectorTab}
                settings={settings}
                activeMaterial={activeMaterial}
                activeTool={activeTool}
                allTools={allTools}
                feedsCalc={feedsCalc}
                selectedPaths={svgDoc.paths.filter((p) => selectedPathIds.has(p.id))}
                onUpdateSelectedPaths={(patch: PathOverridePatch) =>
                  setDrawings((prev) =>
                    prev.map((d) => ({
                      ...d,
                      doc: {
                        ...d.doc,
                        paths: d.doc.paths.map((p) =>
                          selectedPathIds.has(`${d.id}::${p.id}`) ? { ...p, ...patch } : p
                        ),
                      },
                    }))
                  )
                }
                onClearSelection={() => {
                  setSelectedPathIds(new Set());
                  setHighlightedPathId(null);
                  setIsImageSelected(false);
                }}
                machine={machine}
                toolpath={toolpath}
                imageLayer={imageLayer}
                isImageSelected={isImageSelected}
                imageSizeMm={
                  processedImage
                    ? { widthMm: processedImage.widthMm, heightMm: processedImage.heightMm }
                    : null
                }
                onUpdateImageLayer={(patch) =>
                  setImageLayer((prev) => (prev ? { ...prev, ...patch } : prev))
                }
                onRemoveImageLayer={() => {
                  imageLoadTokenRef.current++;
                  setImageLayer(null);
                  setImageElement(null);
                  setIsImageSelected(false);
                }}
                onCenterImageOnVector={handleCenterImageOnVector}
                onUpdateSettings={(patch) =>
                  setSettings((prev) => ({ ...prev, ...patch }))
                }
                onExportGCode={handleExportGCode}
                onRegenerateToolpaths={handleRegenerateToolpaths}
                isCalculating={isCalculatingToolpath}
              />
            )}
          </div>

          <SimulationBar
            toolpath={toolpath}
            machine={machine}
            isPlaying={isPlaying}
            onTogglePlay={() => {
              if (simTimeSec >= toolpath.totalDurationSec - 0.05) {
                setSimTimeSec(0);
              }
              setIsPlaying((p) => !p);
            }}
            onStop={() => {
              setIsPlaying(false);
              setSimTimeSec(0);
            }}
            onStep={(delta) =>
              setSimTimeSec((prev) => Math.max(0, Math.min(toolpath.totalDurationSec, prev + delta)))
            }
            currentTimeSec={simTimeSec}
            onSeek={(t) => {
              setIsPlaying(false);
              setSimTimeSec(t);
            }}
            speedMultiplier={speedMultiplier}
            onSpeedChange={setSpeedMultiplier}
          />
        </div>
      )}

      {activeTab === 'table' && machine.supportsTableConfigurator && (
        <TableConfiguratorView
          profiles={tableProfiles}
          activeProfileId={activeTableId}
          onSelectActiveProfile={setActiveTableId}
          onAddProfile={(p) => setTableProfiles((prev) => [...prev, p])}
          onUpdateProfile={(id, patch) =>
            setTableProfiles((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
          }
          onDeleteProfile={(id) => {
            setTableProfiles((prev) => {
              const next = prev.filter((p) => p.id !== id);
              if (activeTableId === id && next.length > 0) setActiveTableId(next[0].id);
              return next;
            });
          }}
          onReplaceProfiles={(nextProfiles) => {
            if (nextProfiles.length === 0) return;
            setTableProfiles(nextProfiles);
            setActiveTableId(nextProfiles[0].id);
          }}
          onApplyToWorkspace={(usableX, usableY) => {
            setMachine((prev) => ({ ...prev, workAreaX: usableX, workAreaY: usableY }));
            setBedFitTrigger((n) => n + 1);
          }}
        />
      )}

      {activeTab === 'materials' && (
        <MaterialsView
          materials={allMaterials}
          tools={allTools}
          machine={machine}
          activeMaterialId={settings.materialId}
          activeToolId={settings.toolId}
          activeOperation={settings.operation}
          activeRpm={settings.spindleRpm}
          onApplyPreset={(p) => {
            if (p.customTool) {
              const ct = p.customTool;
              setCustomTools((prev) => (prev.some((t) => t.id === ct.id) ? prev : [...prev, ct]));
            }
            setSettings((prev) =>
              applyLaserCapabilities(
                {
                  ...prev,
                  operation: p.operation,
                  materialId: p.materialId,
                  toolId: p.toolId,
                  spindleRpm: p.rpm,
                  feedRateMmMin: p.feedRateMmMin,
                  plungeRateMmMin: p.plungeRateMmMin,
                  depthPerPassMm: p.depthPerPassMm,
                  stockThicknessMm: p.stockThicknessMm,
                  laserTask: p.laserTask ?? prev.laserTask,
                  laserEngraveStyle: p.laserEngraveStyle ?? prev.laserEngraveStyle,
                  laserPowerPct: p.laserPowerPct ?? prev.laserPowerPct,
                  laserPasses: p.laserPasses ?? prev.laserPasses,
                  penDiameterMm: p.penDiameterMm ?? prev.penDiameterMm,
                  penLiftZMm: p.penLiftZMm ?? prev.penLiftZMm,
                  hatchSpacingMm: p.hatchSpacingMm ?? prev.hatchSpacingMm,
                },
                machine
              )
            );
            setActiveTab('workspace');
          }}
          onAddCustomMaterial={(mat) => setCustomMaterials((prev) => [...prev, mat])}
          onDeleteCustomMaterial={(id) =>
            setCustomMaterials((prev) => prev.filter((m) => m.id !== id))
          }
          onAddCustomTool={(tool) =>
            setCustomTools((prev) => (prev.some((t) => t.id === tool.id) ? prev : [...prev, tool]))
          }
          onDeleteCustomTool={(id) => {
            setCustomTools((prev) => prev.filter((t) => t.id !== id));
            setSettings((prev) => (prev.toolId === id ? { ...prev, toolId: 'endmill-3175-1f' } : prev));
          }}
        />
      )}

      {activeTab === 'diagnostics' && (
        <DiagnosticsView
          document={svgDoc}
          diagnostics={diagnostics}
          onQuickFix={handleQuickFix}
          onFixAllSafe={handleFixAllSafe}
          onDismiss={(id) => setDismissedDiagIds((prev) => new Set([...prev, id]))}
          onShowOnCanvas={(pathId) => {
            setSelectedPathIds(new Set([pathId]));
            setHighlightedPathId(pathId);
            setIsImageSelected(false);
            setShowOriginalSvg(true);
            setSettings((prev) =>
              prev.drawColorFilter ? { ...prev, drawColorFilter: null } : prev
            );
            setLeftOpen(true);
            setRightOpen(true);
            setSidebarTab('paths');
            setInspectorTab('setup');
            setLocateTrigger((n) => n + 1);
            setActiveTab('workspace');
            setFitTrigger((n) => n + 1);
          }}
          onUploadSvg={() => fileInputRef.current?.click()}
        />
      )}

      {activeTab === 'updates' && (
        <UpdatesView
          machine={machine}
          devices={DEVICE_PROFILES}
          onSelectDevice={handleSelectDevice}
        />
      )}

      {activeTab === 'changelog' && <ChangelogView />}
    </div>
    </LanguageProvider>
  );
}
