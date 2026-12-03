/** ComfGUI's mark: a film frame with a ripple spreading from one point – one edited frame, the whole clip follows. */
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <rect x="2.5" y="4" width="19" height="16" rx="4" />
      <circle cx="9" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <path d="M12.2 8.6a5 5 0 0 1 0 6.8" />
      <path d="M15.4 6.4a8.4 8.4 0 0 1 0 11.2" opacity="0.55" />
    </svg>
  );
}
