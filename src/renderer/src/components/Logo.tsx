/** App icon artwork (variant C: stacked invoices). Keeps its own colors in both themes, like a macOS app icon. */
export default function Logo({ size = 28 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="23" fill="#ffffff" />
      <rect x="0.75" y="0.75" width="98.5" height="98.5" rx="22.25" fill="none" stroke="#d9d9de" strokeWidth="1.5" />
      <rect x="36" y="16" width="42" height="54" rx="6" fill="#0071e3" opacity="0.22" />
      <rect x="29" y="23" width="42" height="54" rx="6" fill="#0071e3" opacity="0.5" />
      <rect x="22" y="30" width="42" height="54" rx="6" fill="#0071e3" />
      <rect x="30" y="41" width="20" height="4.5" rx="2.25" fill="#ffffff" opacity="0.95" />
      <rect x="30" y="50" width="26" height="4.5" rx="2.25" fill="#ffffff" opacity="0.7" />
      <rect x="30" y="59" width="18" height="4.5" rx="2.25" fill="#ffffff" opacity="0.7" />
      <rect x="44" y="72" width="12" height="4.5" rx="2.25" fill="#ffffff" opacity="0.95" />
    </svg>
  )
}
