export function EndmillBitIcon({ className }: { className?: string }) {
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
      {/* Shank */}
      <path d="M9 2h6v6H9z" />
      {/* Fluted cutter body */}
      <path d="M9 8v10l3 4 3-4V8" />
      {/* Spiral flute cuts */}
      <path d="M9 11l6 2" />
      <path d="M9 15l6 2" />
    </svg>
  );
}
