export type ChangeCategory = 'new' | 'improved' | 'fixed';

export interface ReleaseChange {
  category: ChangeCategory;
  text: string;
}

export interface ReleaseEntry {
  version: string;
  date: string;
  title: string;
  summary: string;
  changes: ReleaseChange[];
}

export const CHANGELOG_ENTRIES: ReleaseEntry[] = [
  {
    version: '0.9.6',
    date: '2026-12-30',
    title: 'Heightmap Optimization & Dimension Controls',
    summary:
      'Gouge-protected Full, Rough, and Finish heightmap passes, smarter rest finishing, operation-aware image import scaling, and independent width/height locking.',
    changes: [
      {
        category: 'new',
        text: 'Added Full, Rough, and Finish heightmap carve modes with exact per-pixel cutter-profile gouge protection for flat endmills, ball-nose bits, and V-bits.',
      },
      {
        category: 'new',
        text: 'Added Perimeter first loops, stepover-spaced scanlines, and smooth retract-free linking across Rough, Finish, and Full passes, each with live spacing, line count, and loop summaries in Path Setup.',
      },
      {
        category: 'new',
        text: 'Added an aspect-ratio lock toggle between Width and Height fields for all drawings and images so you can scale X and Y independently when unlocked.',
      },
      {
        category: 'new',
        text: 'Added automatic smaller-bit suggestions matched to your tool library, with one-click Rough/Finish switching and automatic memory of the roughing bit diameter on export.',
      },
      {
        category: 'improved',
        text: 'Rest finishing now compares against the actual swept body of the roughing bit rather than its center path, skipping straight cleared edges and focusing on corners, raised edges, and fine detail.',
      },
      {
        category: 'improved',
        text: 'Imported images now size by operation (10 px/mm for laser engraving, 4 px/mm for CNC routing and pen plotting) and always import independently of any loaded vector design.',
      },
      {
        category: 'improved',
        text: 'Renamed “Bumpmap” to “Heightmap” across the interface, import dialog, and generated G-code comments.',
      },
      {
        category: 'fixed',
        text: 'Fixed tool suggestions referencing hidden built-in sample bits after custom CNC tools were added to your library.',
      },
      {
        category: 'fixed',
        text: 'Fixed roughing stepover lines losing alternating serpentine direction when row spacing was an even multiple of image rows.',
      },
    ],
  },
  {
    version: '0.9.5',
    date: '2026-12-28',
    title: 'Gordix Table Limits & Interface Polish',
    summary:
      'Updated Gordix table sizing to match hardware limits, moved the logo animation to the GPU, and tightened visual grouping in Path Setup.',
    changes: [
      {
        category: 'improved',
        text: 'Updated Gordix table configurator limits to 600 × 600 mm minimum and 2600 × 2600 mm maximum.',
      },
      {
        category: 'improved',
        text: 'Moved the circling logo toolpath animation to a GPU-composited transform so it stays smooth during toolpath calculations.',
      },
      {
        category: 'improved',
        text: 'Added subtle border framing around expanding toggle groups in Path Setup so related settings stay visually connected.',
      },
    ],
  },
  {
    version: '0.9.4',
    date: '2026-12-15',
    title: 'Multi-Operation CAM Workspace',
    summary:
      'Unified workspace for CNC routing, laser engraving, and pen plotting with live 3D simulation, diagnostics, and custom material/tool libraries.',
    changes: [
      {
        category: 'new',
        text: 'Full SVG, DXF, PNG, and JPG import pipeline with automatic path diagnostics and one-click safe fixes.',
      },
      {
        category: 'new',
        text: 'Interactive 3D viewport simulation with play/pause controls, pass visualization, and multi-device G-code export.',
      },
      {
        category: 'new',
        text: 'Editable materials and tool libraries with persistent browser storage and dark/light theme support.',
      },
    ],
  },
];
