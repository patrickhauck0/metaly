/** Logo check-folha: SVG próprio, traço sólido, sem gradiente. */
export function Logo({ tamanho = 28 }: { tamanho?: number }) {
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 32 32" role="img"
      aria-label="Metaly" className="shrink-0">
      <path d="M26 5C15 6 7 12 6 23c0 1 .2 2 .5 3C8 17 14 11 22 9c-6 3-11 9-13 16 1 .3 2 .5 3 .5C21 25 26 16 26 5Z"
        fill="currentColor" />
      <path d="m10 17 4 4 8-9" fill="none" stroke="var(--sidebar)"
        strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
