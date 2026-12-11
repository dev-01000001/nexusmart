import React from "react";

export interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Minimal woven-thread monogram mark for NexusMart.
 */
export function NexusMark({
  size = 20,
  className,
  accentColor = "var(--ui-brand)",
}: IconProps & { accentColor?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5 19V5L14.5 19V5"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <path d="M19 5V19" stroke={accentColor} strokeWidth="2.1" strokeLinecap="square" />
    </svg>
  );
}
