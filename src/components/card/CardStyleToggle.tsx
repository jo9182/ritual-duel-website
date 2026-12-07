import React from 'react';
import { CardVisualStyle, useGameStore } from '../../store/gameStore';

export const CardStyleToggle: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const cardStyle = useGameStore((s) => s.cardStyle);
  const setCardStyle = useGameStore((s) => s.setCardStyle);

  const btn = (style: CardVisualStyle, label: string) => {
    const active = cardStyle === style;
    return (
      <button
        type="button"
        onClick={() => setCardStyle(style)}
        style={{
          padding: compact ? '2px 7px' : '4px 10px',
          fontFamily: 'var(--font-display)',
          fontSize: compact ? '0.74rem' : '0.82rem',
          letterSpacing: '0.03em',
          border: '1.5px solid var(--ink-black)',
          background: active ? 'var(--ink-black)' : 'var(--paper-cream)',
          color: active ? 'var(--paper-cream)' : 'var(--ink-black)',
          cursor: 'pointer',
          borderRadius: 3,
          transition: 'background-color 0.12s ease, color 0.12s ease',
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
      }}
      title="Switch between Official Triangle layout and Engraved Grimoire layout"
    >
      {!compact && (
        <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem', color: 'var(--ink-sepia)', marginRight: 2 }}>
          CARDS:
        </span>
      )}
      {btn('classic', compact ? 'Official' : 'Official (Triangle)')}
      {btn('grimoire', compact ? 'Grimoire' : 'Grimoire (Engraved)')}
    </div>
  );
};
