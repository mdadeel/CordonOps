export function CordonLogo({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="8" fill="#09090B" />
      <circle
        cx="16"
        cy="16"
        r="8.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeDasharray="38 16"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="3.2" fill="#3B82F6" />
    </svg>
  )
}
