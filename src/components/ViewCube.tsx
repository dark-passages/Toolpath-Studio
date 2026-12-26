import { useMemo, useState } from 'react';

export interface ViewCubeOrbit {
  yaw: number;
  pitch: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface FaceDef {
  id: string;
  label: string;
  normal: Vec3;
  u: Vec3; // local right
  v: Vec3; // local up
}

interface HitRegion {
  id: string;
  kind: 'face' | 'edge' | 'corner';
  label: string;
  normal: Vec3;
  pts: Array<{ x: number; y: number }>;
}

const FACES: FaceDef[] = [
  { id: 'TOP', label: 'TOP', normal: { x: 0, y: 0, z: 1 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 } },
  { id: 'BOTTOM', label: 'BOTTOM', normal: { x: 0, y: 0, z: -1 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: -1, z: 0 } },
  { id: 'FRONT', label: 'FRONT', normal: { x: 0, y: -1, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 0, z: 1 } },
  { id: 'BACK', label: 'BACK', normal: { x: 0, y: 1, z: 0 }, u: { x: -1, y: 0, z: 0 }, v: { x: 0, y: 0, z: 1 } },
  { id: 'RIGHT', label: 'RIGHT', normal: { x: 1, y: 0, z: 0 }, u: { x: 0, y: 1, z: 0 }, v: { x: 0, y: 0, z: 1 } },
  { id: 'LEFT', label: 'LEFT', normal: { x: -1, y: 0, z: 0 }, u: { x: 0, y: -1, z: 0 }, v: { x: 0, y: 0, z: 1 } },
];

const INNER = 0.58; // half-size of the inner face square (remaining 0.42 is edge/corner bevel band)

function addVec(a: Vec3, b: Vec3, scale = 1): Vec3 {
  return { x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale };
}

function quantizeCoord(n: number): -1 | 0 | 1 {
  if (n > 0.3) return 1;
  if (n < -0.3) return -1;
  return 0;
}

function regionKey(v: Vec3): string {
  return `${quantizeCoord(v.x)},${quantizeCoord(v.y)},${quantizeCoord(v.z)}`;
}

function regionLabel(v: Vec3): string {
  const parts: string[] = [];
  const qz = quantizeCoord(v.z);
  const qy = quantizeCoord(v.y);
  const qx = quantizeCoord(v.x);
  if (qz === 1) parts.push('Top');
  if (qz === -1) parts.push('Bottom');
  if (qy === -1) parts.push('Front');
  if (qy === 1) parts.push('Back');
  if (qx === -1) parts.push('Left');
  if (qx === 1) parts.push('Right');
  return parts.join(' · ') || 'View';
}

function projectPoint(v: Vec3, orbit: ViewCubeOrbit) {
  const cosY = Math.cos(orbit.yaw);
  const sinY = Math.sin(orbit.yaw);
  const rx = v.x * cosY - v.y * sinY;
  const ry = v.x * sinY + v.y * cosY;
  const cosP = Math.cos(orbit.pitch);
  const sinP = Math.sin(orbit.pitch);
  return {
    screenX: rx,
    screenY: ry * sinP + v.z * cosP,
    depth: ry * cosP - v.z * sinP,
  };
}

function normalToOrbit(normal: Vec3): ViewCubeOrbit {
  const len = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const ux = normal.x / len;
  const uy = normal.y / len;
  const uz = normal.z / len;
  const pitch = Math.asin(Math.max(-1, Math.min(1, uz)));
  const horiz = Math.hypot(ux, uy);
  const yaw = horiz < 1e-4 ? 0 : Math.atan2(-ux, -uy);
  return { yaw, pitch };
}

interface ViewCubeProps {
  orbit: ViewCubeOrbit;
  theme: 'dark' | 'light';
  onSelectOrbit: (target: ViewCubeOrbit) => void;
}

export function ViewCube({ orbit, theme, onSelectOrbit }: ViewCubeProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const isLight = theme === 'light';

  const size = 116;
  const cx = size / 2;
  const cy = size / 2;
  const scale = 28;
  const camDist = 6.2;

  const toScreen = (v: Vec3) => {
    const p = projectPoint(v, orbit);
    const pScale = camDist / Math.max(1.5, camDist + p.depth);
    return {
      x: cx + p.screenX * scale * pScale,
      y: cy - p.screenY * scale * pScale,
      depth: p.depth,
    };
  };

  const renderedFaces = useMemo(() => {
    const faces = FACES.map((face) => {
      const nProj = projectPoint(face.normal, orbit);
      const center = toScreen(face.normal);
      const centerU = toScreen(addVec(face.normal, face.u, 1));
      const centerNegV = toScreen(addVec(face.normal, face.v, -1));

      // Affine transform for crisp face text aligned with the 3D face plane
      const a = (centerU.x - center.x) / scale;
      const b = (centerU.y - center.y) / scale;
      const c = (centerNegV.x - center.x) / scale;
      const d = (centerNegV.y - center.y) / scale;
      const textTransform = `matrix(${a.toFixed(4)} ${b.toFixed(4)} ${c.toFixed(4)} ${d.toFixed(4)} ${center.x.toFixed(2)} ${center.y.toFixed(2)})`;

      const quad = (u0: number, u1: number, v0: number, v1: number) => {
        const p0 = toScreen(addVec(addVec(face.normal, face.u, u0), face.v, v0));
        const p1 = toScreen(addVec(addVec(face.normal, face.u, u1), face.v, v0));
        const p2 = toScreen(addVec(addVec(face.normal, face.u, u1), face.v, v1));
        const p3 = toScreen(addVec(addVec(face.normal, face.u, u0), face.v, v1));
        return [p0, p1, p2, p3];
      };

      // Subdivide the face into 1 center face, 4 edge strips, and 4 corner squares
      const makeRegion = (
        kind: HitRegion['kind'],
        u0: number,
        u1: number,
        v0: number,
        v1: number,
        su: -1 | 0 | 1,
        sv: -1 | 0 | 1
      ): HitRegion => {
        const targetVec = addVec(addVec(face.normal, face.u, su), face.v, sv);
        return {
          id: regionKey(targetVec),
          kind,
          label: regionLabel(targetVec),
          normal: {
            x: quantizeCoord(targetVec.x),
            y: quantizeCoord(targetVec.y),
            z: quantizeCoord(targetVec.z),
          },
          pts: quad(u0, u1, v0, v1),
        };
      };

      const regions: HitRegion[] = [
        makeRegion('face', -INNER, INNER, -INNER, INNER, 0, 0),
        makeRegion('edge', -INNER, INNER, INNER, 1, 0, 1),
        makeRegion('edge', -INNER, INNER, -1, -INNER, 0, -1),
        makeRegion('edge', -1, -INNER, -INNER, INNER, -1, 0),
        makeRegion('edge', INNER, 1, -INNER, INNER, 1, 0),
        makeRegion('corner', -1, -INNER, INNER, 1, -1, 1),
        makeRegion('corner', INNER, 1, INNER, 1, 1, 1),
        makeRegion('corner', -1, -INNER, -1, -INNER, -1, -1),
        makeRegion('corner', INNER, 1, -1, -INNER, 1, -1),
      ];

      // Subtle directional shading based on how directly the face points at the viewer
      const facing = Math.max(0, Math.min(1, -nProj.depth));
      const baseFill = isLight
        ? `rgb(${Math.round(218 + facing * 34)}, ${Math.round(224 + facing * 30)}, ${Math.round(234 + facing * 21)})`
        : `rgb(${Math.round(28 + facing * 24)}, ${Math.round(33 + facing * 26)}, ${Math.round(44 + facing * 30)})`;

      return {
        face,
        depth: nProj.depth,
        visible: nProj.depth < 0.04,
        regions,
        outline: quad(-1, 1, -1, 1),
        textTransform,
        baseFill,
      };
    });

    return faces.filter((f) => f.visible).sort((a, b) => b.depth - a.depth);
  }, [isLight, orbit]);

  const axisOrigin = { x: -1, y: -1, z: -1 };
  const axisTips = useMemo(
    () => [
      { label: 'X', color: '#ef4444', from: toScreen(axisOrigin), to: toScreen({ x: -0.15, y: -1, z: -1 }), tip: toScreen({ x: 0.08, y: -1, z: -1 }) },
      { label: 'Y', color: '#10b981', from: toScreen(axisOrigin), to: toScreen({ x: -1, y: -0.15, z: -1 }), tip: toScreen({ x: -1, y: 0.08, z: -1 }) },
      { label: 'Z', color: '#3b82f6', from: toScreen(axisOrigin), to: toScreen({ x: -1, y: -1, z: -0.15 }), tip: toScreen({ x: -1, y: -1, z: 0.08 }) },
    ],
    [orbit]
  );

  const hoveredLabel = useMemo(() => {
    if (!hoveredId) return null;
    for (const f of renderedFaces) {
      const r = f.regions.find((reg) => reg.id === hoveredId);
      if (r) return r.label;
    }
    return null;
  }, [hoveredId, renderedFaces]);

  const pointsAttr = (pts: Array<{ x: number; y: number }>) =>
    pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');

  return (
    <div
      className="absolute top-20 right-4 z-10 flex flex-col items-center select-none pointer-events-auto"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onMouseLeave={() => setHoveredId(null)}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="overflow-visible drop-shadow-md"
        role="group"
        aria-label="3D View Cube"
      >
        {/* Subtle circular halo behind cube */}
        <circle
          cx={cx}
          cy={cy}
          r={48}
          fill={isLight ? 'rgba(255,255,255,0.68)' : 'rgba(22,25,32,0.72)'}
          stroke={isLight ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.18)'}
          strokeWidth={1}
        />

        {renderedFaces.map((f) => (
          <g key={f.face.id}>
            {/* Hit regions (face center, edges, corners) */}
            {f.regions.map((reg) => {
              const isHovered = hoveredId === reg.id;
              const fill = isHovered
                ? isLight
                  ? 'rgba(245, 158, 11, 0.72)'
                  : 'rgba(245, 158, 11, 0.78)'
                : f.baseFill;
              return (
                <polygon
                  key={`${f.face.id}-${reg.id}`}
                  points={pointsAttr(reg.pts)}
                  fill={fill}
                  stroke={
                    isHovered
                      ? '#f59e0b'
                      : isLight
                      ? 'rgba(15, 23, 42, 0.14)'
                      : 'rgba(148, 163, 184, 0.16)'
                  }
                  strokeWidth={isHovered ? 1 : 0.6}
                  className="cursor-pointer transition-colors duration-75"
                  onPointerEnter={() => setHoveredId(reg.id)}
                  onClick={() => onSelectOrbit(normalToOrbit(reg.normal))}
                >
                  <title>{reg.label}</title>
                </polygon>
              );
            })}

            {/* Crisp outer cube edge stroke */}
            <polygon
              points={pointsAttr(f.outline)}
              fill="none"
              stroke={isLight ? '#334155' : '#94a3b8'}
              strokeWidth={1.1}
              strokeLinejoin="round"
              pointerEvents="none"
            />

            {/* Face label projected onto the 3D plane */}
            <text
              transform={f.textTransform}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={f.face.label.length >= 6 ? 8.5 : 10}
              fontWeight={700}
              fontFamily='"IBM Plex Mono", monospace'
              letterSpacing="0.06em"
              fill={
                hoveredId === regionKey(f.face.normal)
                  ? '#0f172a'
                  : isLight
                  ? '#1e293b'
                  : '#e2e8f0'
              }
              pointerEvents="none"
            >
              {f.face.label}
            </text>
          </g>
        ))}

        {/* Small RGB axis indicators anchored to cube corner */}
        <g pointerEvents="none">
          {axisTips.map((ax) => (
            <g key={ax.label}>
              <line
                x1={ax.from.x}
                y1={ax.from.y}
                x2={ax.to.x}
                y2={ax.to.y}
                stroke={ax.color}
                strokeWidth={2}
                strokeLinecap="round"
              />
              <text
                x={ax.tip.x}
                y={ax.tip.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={8}
                fontWeight={700}
                fontFamily='"IBM Plex Mono", monospace'
                fill={ax.color}
              >
                {ax.label}
              </text>
            </g>
          ))}
        </g>
      </svg>

      {hoveredLabel && (
        <div
          className={`mt-1 px-2 py-0.5 rounded text-[10px] font-mono font-medium border pointer-events-none ${
            isLight
              ? 'bg-white/95 border-slate-300 text-slate-800 shadow-sm'
              : 'bg-[#161920]/95 border-[#323846] text-slate-200 shadow-sm'
          }`}
        >
          {hoveredLabel}
        </div>
      )}
    </div>
  );
}
