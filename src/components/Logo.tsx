export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <circle cx="32" cy="32" r="30" fill="#0d1112" stroke="#22c55e" strokeWidth="3" />
      <circle cx="32" cy="32" r="21" fill="none" stroke="#ef4444" strokeWidth="5" />
      <circle cx="32" cy="32" r="12" fill="none" stroke="#22c55e" strokeWidth="3" />
      <circle cx="32" cy="32" r="4.5" fill="#ef4444" />
      <path d="M44 20 L58 6" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <path d="M55 4 l6 0 l-3 3 z M60 9 l0 -6 l-3 3z" fill="#22c55e" />
    </svg>
  );
}
