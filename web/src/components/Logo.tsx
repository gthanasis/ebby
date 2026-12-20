import { useId } from "react";

/** ebby's mark, the tide: two layers of water in a coin. The faint back one is the month as it was, the
 * solid front one is what's left. On the login it's drawn live: the water rises in and the two waves
 * drift opposite ways. The app icons are the same drawing (scripts/make-icons.py). Colours come from
 * the theme, so it follows light and dark. */
export function Logo({ className, live = false }: { className?: string; live?: boolean }) {
  const clip = useId();
  return (
    <svg className={`logo ${live ? "live" : ""} ${className ?? ""}`} viewBox="0 0 64 64" aria-hidden="true">
      <defs><clipPath id={clip}><circle cx="32" cy="32" r="30" /></clipPath></defs>
      <circle cx="32" cy="32" r="30" fill="var(--accent)" />
      <g clipPath={`url(#${clip})`}>
        <g className="logo-water">
          {/* Two wavelengths wide, so drifting one wavelength loops without a seam. */}
          <path className="logo-wave-back" d="M-64 31.25 C-53.4 35.6 -42.7 35.6 -32 31.25 S-10.6 26.9 0 31.25 C10.6 35.6 21.3 35.6 32 31.25 S53.4 26.9 64 31.25 V64 H-64Z"
            fill="var(--accent-contrast)" fillOpacity=".34" />
          <path className="logo-wave" d="M-64 38.25 C-53.4 33.9 -42.7 33.9 -32 38.25 S-10.6 42.6 0 38.25 C10.6 33.9 21.3 33.9 32 38.25 S53.4 42.6 64 38.25 V64 H-64Z"
            fill="var(--accent-contrast)" />
        </g>
      </g>
    </svg>
  );
}
