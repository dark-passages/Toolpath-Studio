import { useEffect, useId, useLayoutEffect, useState, type RefObject } from 'react';

interface LogoMarkProps {
  className?: string;
  active?: boolean;
}

const OUTER_TOOLPATH_D =
  'M15 16H49A4 4 0 0 1 53 20V21A4 4 0 0 1 49 25H41A3 3 0 0 0 38 28V43A6 6 0 0 1 26 43V28A3 3 0 0 0 23 25H15A4 4 0 0 1 11 21V20A4 4 0 0 1 15 16Z';

const OUTER_TOOLPATH_MASK_URL = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><path d="${OUTER_TOOLPATH_D}" stroke="white" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
)}")`;

export function ToolpathLogoMark({ className = 'w-6 h-6', active = false }: LogoMarkProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `tps-bg-${uid}`;
  const amberId = `tps-amber-${uid}`;

  return (
    <span className={`relative inline-block ${className}`} aria-hidden="true">
      {/* Base rounded card + continuous CNC T-toolpath contour */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 64 64"
        fill="none"
        className="w-full h-full block"
      >
        <defs>
          <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#222836" />
            <stop offset="100%" stopColor="#11151d" />
          </linearGradient>
          <linearGradient id={amberId} x1="12" y1="14" x2="52" y2="50" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fde68a" />
            <stop offset="45%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#d97706" />
          </linearGradient>
        </defs>

        <rect
          x="2.5"
          y="2.5"
          width="59"
          height="59"
          rx="14.5"
          fill={`url(#${bgId})`}
          stroke={active ? '#f59e0b' : '#3b4559'}
          strokeOpacity={active ? 0.6 : 1}
          strokeWidth="2"
        />

        <path
          d={OUTER_TOOLPATH_D}
          stroke={`url(#${amberId})`}
          strokeOpacity={active ? 0.4 : 1}
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {/* GPU-composited circling highlight masked to the exact T-toolpath contour */}
      {active && (
        <div
          className="absolute inset-0 overflow-hidden pointer-events-none"
          style={{
            WebkitMaskImage: OUTER_TOOLPATH_MASK_URL,
            maskImage: OUTER_TOOLPATH_MASK_URL,
            WebkitMaskSize: '100% 100%',
            maskSize: '100% 100%',
            WebkitMaskRepeat: 'no-repeat',
            maskRepeat: 'no-repeat',
          }}
        >
          {/* Centered at (32, 23) inside 64×64 so the ray clears every T-contour edge monotonically */}
          <div
            className="absolute tps-toolpath-trace-rotor"
            style={{
              left: '-40%',
              top: '-54.0625%',
              width: '180%',
              height: '180%',
            }}
          />
        </div>
      )}

      {/* Top overlay: dashed inner centerline guide + pulsing endmill/spindle tip */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 64 64"
        fill="none"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        <path
          d="M19 20.5H45M32 20.5V42.5"
          stroke="#fef3c7"
          strokeOpacity="0.72"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeDasharray="3.5 3.5"
        />

        <circle
          cx="32"
          cy="43"
          r="4.5"
          fill="#f59e0b"
          fillOpacity={active ? 0.5 : 0.3}
          className={active ? 'tps-spindle-pulse' : undefined}
        />
        <circle cx="32" cy="43" r="2.7" fill="#fffbeb" stroke="#f59e0b" strokeWidth="1.3" />
      </svg>
    </span>
  );
}

interface BrandLogoControllerProps {
  slotRef: RefObject<HTMLElement | null>;
  isCentered: boolean;
  label: string;
  theme: 'dark' | 'light';
}

const LOGO_LARGE_PX = 112;

export function BrandLogoController({
  slotRef,
  isCentered,
  label,
  theme,
}: BrandLogoControllerProps) {
  const [dockTransform, setDockTransform] = useState<{
    x: number;
    y: number;
    scale: number;
  } | null>(null);
  const isLight = theme === 'light';

  useLayoutEffect(() => {
    const measure = () => {
      const slot = slotRef.current;
      if (!slot) return;
      const rect = slot.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const targetCenterX = rect.left + rect.width / 2;
      const targetCenterY = rect.top + rect.height / 2;
      setDockTransform({
        x: targetCenterX - window.innerWidth / 2,
        y: targetCenterY - window.innerHeight / 2,
        scale: rect.width / LOGO_LARGE_PX,
      });
    };

    measure();
    window.addEventListener('resize', measure);
    const headerEl = slotRef.current?.closest('header');
    const ro = new ResizeObserver(measure);
    if (headerEl) ro.observe(headerEl);
    headerEl?.addEventListener('scroll', measure, { passive: true });
    return () => {
      window.removeEventListener('resize', measure);
      ro.disconnect();
      headerEl?.removeEventListener('scroll', measure);
    };
  }, [slotRef]);

  // Also re-measure when transitioning between centered and docked in case layout shifted
  useEffect(() => {
    if (isCentered) return;
    const slot = slotRef.current;
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    setDockTransform({
      x: rect.left + rect.width / 2 - window.innerWidth / 2,
      y: rect.top + rect.height / 2 - window.innerHeight / 2,
      scale: rect.width / LOGO_LARGE_PX,
    });
  }, [isCentered, slotRef]);

  const tx = !isCentered && dockTransform ? dockTransform.x : 0;
  const ty = !isCentered && dockTransform ? dockTransform.y : -14;
  const sc = !isCentered && dockTransform ? dockTransform.scale : 1;

  return (
    <div
      className="fixed inset-0 z-[70] pointer-events-none select-none"
      aria-live="polite"
    >
      {/* Translucent backdrop when centered for initial load or toolpath calculation */}
      <div
        className={`absolute inset-0 transition-opacity duration-350 ease-out ${
          isCentered ? 'opacity-100 backdrop-blur-[3px]' : 'opacity-0'
        }`}
        style={{
          backgroundColor: isLight
            ? 'rgba(241, 245, 249, 0.86)'
            : 'rgba(15, 17, 21, 0.86)',
        }}
      />

      {/* Centered caption below the enlarged logo */}
      <div
        className={`fixed left-1/2 top-1/2 -translate-x-1/2 flex flex-col items-center gap-1 transition-all duration-300 ease-out ${
          isCentered
            ? 'opacity-100 translate-y-[62px] scale-100'
            : 'opacity-0 translate-y-[44px] scale-95'
        }`}
      >
        <div
          className={`text-base font-bold tracking-tight ${
            isLight ? 'text-slate-900' : 'text-slate-100'
          }`}
        >
          Toolpath Studio
        </div>
        <div
          className={`text-xs font-mono ${
            isLight ? 'text-slate-600' : 'text-slate-400'
          }`}
        >
          {label}
        </div>
      </div>

      {/* Single morphing logo icon traveling smoothly between center and header slot */}
      <div
        className="fixed left-1/2 top-1/2 will-change-transform"
        style={{
          width: `${LOGO_LARGE_PX}px`,
          height: `${LOGO_LARGE_PX}px`,
          marginLeft: `${-LOGO_LARGE_PX / 2}px`,
          marginTop: `${-LOGO_LARGE_PX / 2}px`,
          transform: `translate3d(${tx}px, ${ty}px, 0) scale(${sc})`,
          transition: 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
          filter: isCentered
            ? isLight
              ? 'drop-shadow(0 12px 28px rgba(15, 23, 42, 0.18))'
              : 'drop-shadow(0 16px 36px rgba(0, 0, 0, 0.55))'
            : 'none',
        }}
      >
        <ToolpathLogoMark className="w-full h-full" active={isCentered} />
      </div>
    </div>
  );
}
