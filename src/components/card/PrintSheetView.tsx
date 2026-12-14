import React, { useMemo, useState } from 'react';
import { Printer, Scissors, X } from 'lucide-react';
import { CARD_BY_ID } from '../../data/cardLoader';
import { CardBack, RitualCard } from './RitualCard';

function chunk<T>(items: T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    pages.push(items.slice(i, i + size));
  }
  return pages;
}

export const PrintSheetModal: React.FC<{
  deckName: string;
  cardIds: string[];
  onClose: () => void;
}> = ({ deckName, cardIds, onClose }) => {
  const [uniqueOnly, setUniqueOnly] = useState(false);
  const [includeBacks, setIncludeBacks] = useState(false);
  const [showCutLines, setShowCutLines] = useState(true);

  const effectiveIds = useMemo(() => {
    if (!uniqueOnly) return cardIds;
    return Array.from(new Set(cardIds));
  }, [cardIds, uniqueOnly]);

  const frontPages = useMemo(() => chunk(effectiveIds, 9), [effectiveIds]);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: '#fff',
        zIndex: 1200,
        overflowY: 'auto',
        padding: '1rem',
      }}
    >
      <div
        className="no-print"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.75rem 1rem',
          background: 'var(--paper-aged)',
          border: '2px solid var(--ink-black)',
          marginBottom: '1rem',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h3 style={{ fontSize: '1.2rem', margin: 0 }}>Print-and-Play Proxy Sheet: {deckName}</h3>
          <span className="marginalia">
            {effectiveIds.length} cards · {frontPages.length} front page{frontPages.length === 1 ? '' : 's'}
            {includeBacks ? ' + 1 card-back sheet' : ''} · exact 2.5&quot; × 3.5&quot; poker size (3×3 per Letter page). Enable &ldquo;Background graphics&rdquo; in print settings.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.84rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={uniqueOnly}
              onChange={(e) => setUniqueOnly(e.target.checked)}
            />
            1 copy each
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.84rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showCutLines}
              onChange={(e) => setShowCutLines(e.target.checked)}
            />
            <Scissors size={13} /> Cut lines
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.84rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeBacks}
              onChange={(e) => setIncludeBacks(e.target.checked)}
            />
            Include card backs page
          </label>
          <button className="ink-btn ink-btn-primary" onClick={() => window.print()}>
            <Printer size={16} /> Print / Save PDF
          </button>
          <button className="ink-btn" onClick={onClose}>
            <X size={16} /> Close
          </button>
        </div>
      </div>

      {/* Front Pages (exact 3x3 = 9 cards per page) */}
      {frontPages.map((pageCards, pageIdx) => (
        <div
          key={`front-${pageIdx}`}
          style={{
            marginBottom: '0.35in',
            breakAfter: pageIdx < frontPages.length - 1 || includeBacks ? 'page' : 'auto',
            pageBreakAfter: pageIdx < frontPages.length - 1 || includeBacks ? 'always' : 'auto',
          }}
        >
          <div
            className="no-print marginalia"
            style={{ textAlign: 'center', marginBottom: 6, fontSize: '0.8rem' }}
          >
            Page {pageIdx + 1} of {frontPages.length} ({pageCards.length} cards)
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 2.5in)',
              gap: '0.1in',
              justifyContent: 'center',
            }}
          >
            {pageCards.map((id, idx) => {
              const card = CARD_BY_ID[id];
              if (!card) return null;
              return (
                <div
                  key={`${id}-${pageIdx}-${idx}`}
                  style={{
                    breakInside: 'avoid',
                    pageBreakInside: 'avoid',
                    padding: showCutLines ? '2px' : 0,
                    border: showCutLines ? '0.75px dashed #888' : 'none',
                  }}
                >
                  <RitualCard card={card} scale="print" enableTilt={false} />
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {/* Optional 3x3 Card Backs Sheet for double-sided printing */}
      {includeBacks && (
        <div style={{ marginTop: '0.25in' }}>
          <div
            className="no-print marginalia"
            style={{ textAlign: 'center', marginBottom: 6, fontSize: '0.8rem' }}
          >
            Card Backs Sheet (9 backs, 2.5&quot; × 3.5&quot;)
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 2.5in)',
              gap: '0.1in',
              justifyContent: 'center',
            }}
          >
            {Array.from({ length: 9 }).map((_, idx) => (
              <div
                key={`back-${idx}`}
                style={{
                  breakInside: 'avoid',
                  pageBreakInside: 'avoid',
                  padding: showCutLines ? '2px' : 0,
                  border: showCutLines ? '0.75px dashed #888' : 'none',
                  display: 'flex',
                  justifyContent: 'center',
                }}
              >
                <div style={{ width: '2.5in', height: '3.5in', overflow: 'hidden' }}>
                  <CardBack scale="gallery" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
