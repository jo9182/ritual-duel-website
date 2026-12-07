import React from 'react';
import { Element } from '../../types/card';

/**
 * Mounted once at app root to provide SVG ink/paper filters.
 */
export const InkFilters: React.FC = () => (
  <svg
    aria-hidden="true"
    style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}
  >
    <defs>
      <filter id="ink-wobble" x="-5%" y="-5%" width="110%" height="110%">
        <feTurbulence type="fractalNoise" baseFrequency="0.025" numOctaves="2" result="noise" />
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.6" />
      </filter>
      <filter id="paper-fiber" x="0%" y="0%" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch" result="grain" />
        <feColorMatrix
          type="matrix"
          values="0 0 0 0 0.25  0 0 0 0 0.19  0 0 0 0 0.12  0 0 0 0.055 0"
          in="grain"
          result="tinted"
        />
        <feComposite in="tinted" in2="SourceGraphic" operator="atop" />
      </filter>
    </defs>
  </svg>
);

export const ElementSigil: React.FC<{
  element: Element;
  size?: number;
  className?: string;
}> = ({ element, size = 18, className }) => {
  const stroke = 'currentColor';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-label={element}
    >
      {element === 'wood' && (
        <g stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 21V8" />
          <path d="M12 14C8.5 14 6 11.4 6 8c3.2 0 6 2 6 6Z" fill="currentColor" fillOpacity="0.16" />
          <path d="M12 11C15.5 11 18 8.5 18 5c-3.2 0-6 2-6 6Z" fill="currentColor" fillOpacity="0.16" />
          <path d="M8 21h8" />
        </g>
      )}
      {element === 'fire' && (
        <g stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M12 3c2.5 3.6 6 6.2 6 11a6 6 0 1 1-12 0c0-2.6 1.2-4.8 2.6-6.6.4 1.6 1.3 2.5 2.1 2.8C10.2 7.8 11.1 5.2 12 3Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="M12 18.2c-1.4 0-2.4-1.1-2.4-2.5 0-1.2.9-2.2 2.4-3.7 1.5 1.5 2.4 2.5 2.4 3.7 0 1.4-1 2.5-2.4 2.5Z" />
        </g>
      )}
      {element === 'earth' && (
        <g stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 19h18" />
          <path d="M4.5 19L10.5 6.5L15 15l2.2-3.5L20 19Z" fill="currentColor" fillOpacity="0.16" />
          <path d="M8.4 11.4l2.1 1.4 2.1-1.4" />
        </g>
      )}
      {element === 'metal' && (
        <g stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="7.5" fill="currentColor" fillOpacity="0.12" />
          <path d="M12 4.5v15M4.5 12h15" />
          <polygon points="12,8 16,12 12,16 8,12" fill="currentColor" fillOpacity="0.28" />
        </g>
      )}
      {element === 'water' && (
        <g stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M12 3.5C15.5 8.2 18 11.3 18 14.5a6 6 0 1 1-12 0c0-3.2 2.5-6.3 6-11Z"
            fill="currentColor"
            fillOpacity="0.17"
          />
          <path d="M9.5 15.2c.6 1.2 1.8 1.9 3.2 1.7" />
        </g>
      )}
      {element === 'none' && (
        <g stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <polygon points="12,3 21,12 12,21 3,12" fill="currentColor" fillOpacity="0.1" />
          <circle cx="12" cy="12" r="2.5" />
        </g>
      )}
    </svg>
  );
};

export const WizardMushroomDoodle: React.FC<{ className?: string; size?: number }> = ({
  className,
  size = 64,
}) => (
  <svg width={size} height={size} viewBox="0 0 80 80" fill="none" className={className} aria-hidden="true">
    <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.42">
      <path d="M16 40C16 22 64 22 64 40C52 44 28 44 16 40Z" />
      <path d="M33 42C32 54 28 62 30 68C36 70 46 70 50 67C51 60 47 52 47 42" />
      <ellipse cx="30" cy="31" rx="3.5" ry="2.2" />
      <ellipse cx="44" cy="27" rx="4.5" ry="2.5" />
      <ellipse cx="53" cy="34" rx="2.8" ry="1.8" />
      <path d="M22 41L27 48M38 43L38 50M57 41L52 48" strokeDasharray="2 3" />
      <circle cx="40" cy="12" r="3" />
      <path d="M40 5V8M40 16V19M33 12H36M44 12H47" />
    </g>
  </svg>
);

export const WizardEyeDoodle: React.FC<{ className?: string; size?: number }> = ({
  className,
  size = 68,
}) => (
  <svg width={size} height={size} viewBox="0 0 90 60" fill="none" className={className} aria-hidden="true">
    <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.38">
      <path d="M8 30C22 10 68 10 82 30C68 50 22 50 8 30Z" />
      <circle cx="45" cy="30" r="12" />
      <path d="M45 22C49 22 52 25 52 29C52 34 47 37 43 36C39 35 38 30 41 28C43 26 46 28 45 30" />
      <path d="M45 4V11M26 8L30 14M64 8L60 14M45 49V56M26 52L30 46M64 52L60 46" />
    </g>
  </svg>
);
