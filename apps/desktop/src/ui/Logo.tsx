/**
 * Logo Metaly: M azul facetado com linha de cometa orbitando.
 * SVG próprio simplificado (sem partículas), legível em tamanho
 * pequeno, cores azuis próprias independente do preset de tema.
 */
export function Logo({ tamanho = 28 }: { tamanho?: number }) {
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 48 48" role="img"
      aria-label="Metaly" className="shrink-0">
      {/* Órbita do cometa */}
      <ellipse cx="24" cy="24" rx="21" ry="9.5" fill="none"
        stroke="#2E9BF0" strokeWidth="2.2" strokeLinecap="round"
        strokeDasharray="86 46" transform="rotate(-18 24 24)" />
      {/* M facetado */}
      <path d="M10 38 L14.5 11 L24 25 L33.5 11 L38 38 L30.5 38 L28.8 21.5 L24 28.5 L19.2 21.5 L17.5 38 Z"
        fill="#1283E6" />
      <path d="M14.5 11 L24 25 L19.2 21.5 L17.5 38 L10 38 Z" fill="#0B62BE" />
      <path d="M33.5 11 L38 38 L30.5 38 L28.8 21.5 Z" fill="#35A5F5" />
      {/* Cabeça do cometa */}
      <circle cx="41.5" cy="13.5" r="3.4" fill="#7ED3FC" />
      <circle cx="41.5" cy="13.5" r="1.7" fill="#E0F4FF" />
    </svg>
  );
}
