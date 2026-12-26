// Programmatically builds smooth, closed, variable-stroke-width calligraphic SVG outlines
// for the "Have a great day" V-Carve showcase (no <text> elements, pure CNC vector paths).

type Pt = [number, number];

interface StrokeDef {
  id: string;
  pts: Pt[];
  maxHalfWidth: number;
  minHalfWidth: number;
  taperEnds?: boolean;
  /** Optional explicit width multiplier override (0..1) */
  uniform?: boolean;
}

function catmullRomSpline(pts: Pt[], samplesPerSeg = 5): Pt[] {
  if (pts.length < 2) return pts.slice();
  if (pts.length === 2) {
    const out: Pt[] = [];
    for (let i = 0; i <= samplesPerSeg; i++) {
      const t = i / samplesPerSeg;
      out.push([pts[0][0] + (pts[1][0] - pts[0][0]) * t, pts[0][1] + (pts[1][1] - pts[0][1]) * t]);
    }
    return out;
  }

  const out: Pt[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const steps = i === pts.length - 2 ? samplesPerSeg : samplesPerSeg - 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / samplesPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  return out;
}

function strokeToClosedPathD(def: StrokeDef): string {
  const spine = catmullRomSpline(def.pts, 4);
  if (spine.length < 2) return '';

  const n = spine.length;
  const left: Pt[] = [];
  const right: Pt[] = [];

  for (let i = 0; i < n; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(n - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    const tx = dx / len;
    const ty = dy / len;
    const nx = -ty;
    const ny = tx;

    const u = i / (n - 1);
    const endTaper =
      def.taperEnds === false ? 1 : Math.pow(Math.max(0.01, Math.sin(u * Math.PI)), 0.55);

    // Classic pointed-pen contrast: downward strokes (ty > 0) swell thick, upstrokes stay thin.
    let weight = 0.5;
    if (def.uniform) {
      weight = endTaper;
    } else {
      const downFactor = Math.max(0, ty);
      const sideFactor = Math.abs(tx) * 0.25;
      weight = (0.2 + 0.8 * Math.min(1, downFactor * 1.15 + sideFactor)) * (0.35 + 0.65 * endTaper);
    }

    const hw = def.minHalfWidth + (def.maxHalfWidth - def.minHalfWidth) * weight;
    left.push([spine[i][0] + nx * hw, spine[i][1] + ny * hw]);
    right.push([spine[i][0] - nx * hw, spine[i][1] - ny * hw]);
  }

  const fmt = (v: number) => v.toFixed(1);
  const parts: string[] = [`M ${fmt(left[0][0])} ${fmt(left[0][1])}`];
  for (let i = 1; i < left.length; i++) {
    parts.push(`L ${fmt(left[i][0])} ${fmt(left[i][1])}`);
  }
  for (let i = right.length - 1; i >= 0; i--) {
    parts.push(`L ${fmt(right[i][0])} ${fmt(right[i][1])}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function buildHaveAGreatDaySvg(): string {
  // Subtle rounded decorative plaque border around the calligraphy (440 × 172 mm centered)
  const strokes: StrokeDef[] = [
    // ===================== LINE 1: "Have a" (baseline y=76, x-height y=52..76, cap y=28) =====================
    // H - curly entry & left downstroke
    {
      id: 'H-left',
      pts: [
        [104, 42],
        [114, 28],
        [127, 29],
        [129, 41],
        [123, 59],
        [116, 75],
        [106, 79],
        [101, 72],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.8,
    },
    // H - right stem with flourish tail
    {
      id: 'H-right',
      pts: [
        [151, 30],
        [156, 26],
        [155, 38],
        [149, 57],
        [144, 75],
        [154, 79],
        [163, 71],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.7,
    },
    // H - curly crossbar loop
    {
      id: 'H-bar',
      pts: [
        [114, 58],
        [126, 48],
        [142, 49],
        [157, 46],
      ],
      minHalfWidth: 0.4,
      maxHalfWidth: 1.5,
    },
    // a (Have) - bowl
    {
      id: 'a1-bowl',
      pts: [
        [188, 56],
        [180, 50],
        [170, 57],
        [168, 70],
        [176, 77],
        [186, 68],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // a (Have) - stem
    {
      id: 'a1-stem',
      pts: [
        [190, 52],
        [187, 65],
        [187, 76],
        [197, 72],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.4,
    },
    // v - sweeping curve
    {
      id: 'v-main',
      pts: [
        [198, 56],
        [204, 52],
        [207, 65],
        [211, 76],
        [220, 68],
        [224, 54],
        [232, 56],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.4,
    },
    // e (Have) - loop
    {
      id: 'e1-main',
      pts: [
        [232, 66],
        [248, 60],
        [247, 51],
        [237, 52],
        [231, 64],
        [237, 76],
        [251, 72],
        [258, 66],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // a (standalone) - bowl
    {
      id: 'a2-bowl',
      pts: [
        [301, 56],
        [292, 50],
        [282, 57],
        [280, 70],
        [288, 77],
        [298, 68],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // a (standalone) - stem with exit curl
    {
      id: 'a2-stem',
      pts: [
        [302, 52],
        [299, 66],
        [300, 76],
        [312, 74],
        [320, 65],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.4,
    },

    // ===================== LINE 2: "great day" (baseline y=144, x-height y=120..144, desc y=170) =====================
    // g - bowl
    {
      id: 'g-bowl',
      pts: [
        [80, 124],
        [72, 118],
        [62, 125],
        [60, 138],
        [68, 145],
        [78, 136],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // g - stem & curly descender loop
    {
      id: 'g-tail',
      pts: [
        [82, 120],
        [79, 138],
        [75, 159],
        [65, 171],
        [56, 166],
        [61, 153],
        [76, 146],
        [89, 139],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.5,
    },
    // r - script arch & stem
    {
      id: 'r-main',
      pts: [
        [91, 141],
        [98, 124],
        [105, 119],
        [113, 122],
        [111, 134],
        [111, 144],
        [121, 140],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.3,
    },
    // e (great) - loop
    {
      id: 'e2-main',
      pts: [
        [122, 134],
        [137, 128],
        [136, 119],
        [126, 120],
        [121, 132],
        [127, 144],
        [141, 139],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // a (great) - bowl
    {
      id: 'a3-bowl',
      pts: [
        [163, 124],
        [154, 118],
        [145, 125],
        [143, 138],
        [151, 145],
        [161, 136],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // a (great) - stem
    {
      id: 'a3-stem',
      pts: [
        [165, 120],
        [162, 134],
        [163, 144],
        [173, 139],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.3,
    },
    // t - tall stem
    {
      id: 't-stem',
      pts: [
        [186, 98],
        [183, 116],
        [180, 135],
        [182, 145],
        [194, 141],
        [202, 132],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.5,
    },
    // t - flowing crossbar
    {
      id: 't-bar',
      pts: [
        [171, 117],
        [183, 114],
        [197, 112],
      ],
      minHalfWidth: 0.4,
      maxHalfWidth: 1.4,
    },

    // d - bowl
    {
      id: 'd-bowl',
      pts: [
        [252, 124],
        [243, 118],
        [233, 125],
        [231, 138],
        [240, 145],
        [250, 136],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // d - tall curly ascender loop
    {
      id: 'd-stem',
      pts: [
        [264, 108],
        [261, 96],
        [254, 100],
        [251, 120],
        [249, 139],
        [252, 145],
        [263, 140],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.6,
    },
    // a (day) - bowl
    {
      id: 'a4-bowl',
      pts: [
        [286, 124],
        [277, 118],
        [268, 125],
        [266, 138],
        [274, 145],
        [284, 136],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.2,
    },
    // a (day) - stem
    {
      id: 'a4-stem',
      pts: [
        [288, 120],
        [285, 134],
        [286, 144],
        [296, 139],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.3,
    },
    // y - rounded cup
    {
      id: 'y-cup',
      pts: [
        [297, 124],
        [304, 119],
        [304, 135],
        [308, 145],
        [319, 139],
        [325, 122],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.3,
    },
    // y - sweeping flourish descender
    {
      id: 'y-tail',
      pts: [
        [326, 119],
        [322, 140],
        [315, 162],
        [304, 173],
        [295, 167],
        [302, 155],
        [321, 149],
        [342, 144],
        [358, 135],
      ],
      minHalfWidth: 0.45,
      maxHalfWidth: 2.6,
    },

    // ===================== DECORATIVE CURLY FLOURISH =====================
    {
      id: 'flourish-left',
      pts: [
        [106, 168],
        [98, 174],
        [108, 181],
        [136, 179],
        [174, 175],
        [208, 177],
      ],
      minHalfWidth: 0.35,
      maxHalfWidth: 1.9,
      uniform: true,
    },
    {
      id: 'flourish-right',
      pts: [
        [208, 177],
        [244, 175],
        [278, 179],
        [300, 181],
        [306, 174],
        [298, 168],
      ],
      minHalfWidth: 0.35,
      maxHalfWidth: 1.9,
      uniform: true,
    },
    // Upper small accent curl right of "Have a"
    {
      id: 'flourish-top',
      pts: [
        [326, 62],
        [338, 52],
        [351, 56],
        [346, 66],
        [336, 63],
      ],
      minHalfWidth: 0.35,
      maxHalfWidth: 1.5,
      uniform: true,
    },
  ];

  const pathEls = strokes
    .map(
      (s) =>
        `  <path id="${s.id}" d="${strokeToClosedPathD(s)}" fill="rgba(245, 158, 11, 0.14)" stroke="#f59e0b" stroke-width="1.2" />`
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="196mm" viewBox="0 0 420 196">
  <rect id="plaque-frame" x="12" y="10" width="396" height="176" rx="18" ry="18" fill="none" stroke="#94a3b8" stroke-width="1.5" />
${pathEls}
</svg>`;
}

export const VCARVE_HAVE_A_GREAT_DAY_SVG = buildHaveAGreatDaySvg();
