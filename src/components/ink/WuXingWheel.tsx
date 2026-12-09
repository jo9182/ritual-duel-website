import React, { useState } from 'react';
import {
  DEGEN_NEXT,
  ELEMENT_META,
  getDegeneratorOf,
  getRegeneratorOf,
  REGEN_NEXT,
} from '../../engine/elements';
import { CoreElement } from '../../types/card';

/**
 * Interactive hand-inked Wu Xing Five Elements pentagram wheel.
 * Outer pentagon = Regenerative (+level ATK). Inner star = Degenerative (-level ATK).
 */
export const WuXingWheel: React.FC<{
  compact?: boolean;
  initialElement?: CoreElement;
}> = ({ compact = false, initialElement = 'fire' }) => {
  const [selected, setSelected] = useState<CoreElement>(initialElement);

  const nodes: { el: CoreElement; x: number; y: number }[] = [
    { el: 'wood', x: 150, y: 34 },
    { el: 'fire', x: 258, y: 112 },
    { el: 'earth', x: 217, y: 238 },
    { el: 'metal', x: 83, y: 238 },
    { el: 'water', x: 42, y: 112 },
  ];

  const pos = Object.fromEntries(nodes.map((n) => [n.el, { x: n.x, y: n.y }])) as Record<
    CoreElement,
    { x: number; y: number }
  >;

  const regenFrom = getRegeneratorOf(selected)!;
  const degenFrom = getDegeneratorOf(selected)!;
  const regenTo = REGEN_NEXT[selected];
  const degenTo = DEGEN_NEXT[selected];

  const renderEdge = (from: CoreElement, to: CoreElement, kind: 'regen' | 'degen') => {
    const a = pos[from];
    const b = pos[to];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const pad = 26;
    const x1 = a.x + (dx / len) * pad;
    const y1 = a.y + (dy / len) * pad;
    const x2 = b.x - (dx / len) * pad;
    const y2 = b.y - (dy / len) * pad;

    const highlighted =
      (kind === 'regen' && (from === regenFrom && to === selected)) ||
      (kind === 'degen' && (from === degenFrom && to === selected));

    const color = kind === 'regen' ? '#245934' : '#a6281c';
    return (
      <line
        key={`${kind}-${from}-${to}`}
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={color}
        strokeWidth={highlighted ? 3.5 : 1.5}
        strokeDasharray={kind === 'degen' ? '5 3' : undefined}
        opacity={highlighted ? 1 : 0.34}
        markerEnd={`url(#arrow-${kind}${highlighted ? '-hi' : ''})`}
      />
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.65rem' }}>
      <svg
        viewBox="0 0 300 280"
        style={{ width: compact ? 225 : 295, maxWidth: '100%', height: 'auto', overflow: 'visible' }}
      >
        <defs>
          <marker id="arrow-regen" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#245934" />
          </marker>
          <marker id="arrow-regen-hi" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#245934" />
          </marker>
          <marker id="arrow-degen" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#a6281c" />
          </marker>
          <marker id="arrow-degen-hi" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#a6281c" />
          </marker>
        </defs>

        {/* Faint outer ink circle */}
        <circle cx="150" cy="144" r="112" fill="none" stroke="rgba(43,35,27,0.18)" strokeDasharray="3 5" />

        {/* Degenerative inner star */}
        {nodes.map((n) => renderEdge(n.el, DEGEN_NEXT[n.el], 'degen'))}
        {/* Regenerative outer pentagon */}
        {nodes.map((n) => renderEdge(n.el, REGEN_NEXT[n.el], 'regen'))}

        {/* Element medallions */}
        {nodes.map((n) => {
          const isSel = n.el === selected;
          const isRegenSrc = n.el === regenFrom;
          const isDegenSrc = n.el === degenFrom;
          const meta = ELEMENT_META[n.el];
          return (
            <g
              key={n.el}
              transform={`translate(${n.x}, ${n.y})`}
              style={{ cursor: 'pointer' }}
              onClick={() => setSelected(n.el)}
            >
              <circle
                r={isSel ? 26 : 22}
                fill={meta.fillColor}
                stroke={isSel ? '#191511' : isRegenSrc ? '#007a35' : isDegenSrc ? '#c81e1e' : '#191511'}
                strokeWidth={isSel ? 3.5 : isRegenSrc || isDegenSrc ? 2.5 : 1.5}
              />
              <text
                y="4"
                textAnchor="middle"
                fill={meta.textColor}
                style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: isSel ? 12 : 10.5,
                  fontWeight: 700,
                }}
              >
                {meta.label}
              </text>
              {isRegenSrc && (
                <text y="36" textAnchor="middle" fill="#245934" style={{ fontSize: 10, fontWeight: 700 }}>
                  +LV ATK
                </text>
              )}
              {isDegenSrc && (
                <text y="36" textAnchor="middle" fill="#a6281c" style={{ fontSize: 10, fontWeight: 700 }}>
                  −LV ATK
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div
        style={{
          fontSize: compact ? '0.85rem' : '0.96rem',
          textAlign: 'center',
          background: 'rgba(255, 250, 238, 0.72)',
          border: '1px dashed var(--ink-sepia)',
          padding: '0.5rem 0.75rem',
          borderRadius: 4,
          width: '100%',
        }}
      >
        <div style={{ fontFamily: 'var(--font-display)', marginBottom: 3 }}>
          Selected Summoned Spirit: <strong style={{ color: ELEMENT_META[selected].color }}>{ELEMENT_META[selected].label}</strong>
        </div>
        <div style={{ color: '#235834' }}>
          <strong>Regenerated by {ELEMENT_META[regenFrom].label}:</strong> +{`level`} ATK ({ELEMENT_META[regenFrom].verbRegen})
        </div>
        <div style={{ color: '#a6281c' }}>
          <strong>Degenerated by {ELEMENT_META[degenFrom].label}:</strong> −{`level`} ATK ({ELEMENT_META[degenFrom].verbDegen})
        </div>
        {!compact && (
          <div className="marginalia" style={{ marginTop: 4, fontSize: '0.95rem' }}>
            In your Ritual Zone, {ELEMENT_META[selected].label} empowers <strong>{ELEMENT_META[regenTo].label}</strong> and weakens{' '}
            <strong>{ELEMENT_META[degenTo].label}</strong>.
          </div>
        )}
      </div>
    </div>
  );
};
