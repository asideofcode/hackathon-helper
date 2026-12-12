import React from 'react';

const Svg = ({ size = 16, children, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" {...rest}>
    {children}
  </svg>
);

export const Mic = (p) => (
  <Svg {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Svg>
);

export const MicOff = (p) => (
  <Svg {...p}>
    <path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.9-.7" />
    <path d="M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 11.3 5.5M12 18v3M3 3l18 18" />
  </Svg>
);

export const Target = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="7" />
    <circle cx="12" cy="12" r="2" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
  </Svg>
);

export const Sliders = (p) => (
  <Svg {...p}>
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="10" cy="17" r="2" />
  </Svg>
);

export const Expand = (p) => (
  <Svg {...p}>
    <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
  </Svg>
);

export const Ear = (p) => (
  <Svg {...p}>
    <path d="M6 9a6 6 0 1 1 12 0c0 3-2 4-3 5.5S14 18 12 19.5c-1.6 1.2-4 .5-4-1.5" />
    <path d="M9.5 9.5a2.5 2.5 0 0 1 5 0c0 1.5-1.5 2-1.5 3.5" />
  </Svg>
);

export const EarOff = (p) => (
  <Svg {...p}>
    <path d="M7.2 5A6 6 0 0 1 18 9c0 1.6-.6 2.7-1.3 3.6M14 16c-.4.9-1 2.4-2 3.5-1.6 1.2-4 .5-4-1.5M6 9c0-.3 0-.6.1-.9" />
    <path d="M3 3l18 18" />
  </Svg>
);

export const Mark = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="#141413" />
    <rect x="8" y="13" width="3" height="6" rx="1.5" fill="#f5f4f0" />
    <rect x="14.5" y="8" width="3" height="16" rx="1.5" fill="#f5f4f0" />
    <rect x="21" y="11" width="3" height="10" rx="1.5" fill="#ff5b1f" />
  </svg>
);
