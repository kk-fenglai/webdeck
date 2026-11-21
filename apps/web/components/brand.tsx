// Landing-only brand mark (paper and ember palette). Workspace pages use plain text.
/* theme-lint:off */
/** WebDeck mark: two stacked slides in flame with a paper "reading line". */
export function LogoMark({ className = "size-[26px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect x="10" y="4" width="18" height="14" rx="3" fill="#d8561e" opacity=".45" />
      <rect x="4" y="11" width="20" height="16" rx="3.5" fill="#d8561e" />
      <path d="M9 17.5h10M9 21.5h6" stroke="#f2eee6" strokeWidth="1.8" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function Wordmark({ className = "text-[22px]" }: { className?: string }) {
  return <span className={`font-display font-normal leading-none tracking-[-0.01em] ${className}`}>WebDeck</span>;
}
/* theme-lint:on */
