import React from 'react';
import { Printer, X } from 'lucide-react';
import { CARD_BY_ID } from '../../data/cardLoader';
import { RitualCard } from './RitualCard';

export const PrintSheetModal: React.FC<{
  deckName: string;
  cardIds: string[];
  onClose: () => void;
}> = ({ deckName, cardIds, onClose }) => {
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
          <h3 style={{ fontSize: '1.2rem' }}>Print-and-Play Sheet — {deckName}</h3>
          <span className="marginalia">
            {cardIds.length} cards calibrated to exact 2.5&quot; × 3.5&quot; poker size (3×3 per Letter page). Enable &ldquo;Background graphics&rdquo; in your print dialog.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button className="ink-btn ink-btn-primary" onClick={() => window.print()}>
            <Printer size={16} /> Print / Save PDF
          </button>
          <button className="ink-btn" onClick={onClose}>
            <X size={16} /> Close
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 2.5in)',
          gap: '0.12in',
          justifyContent: 'center',
        }}
      >
        {cardIds.map((id, idx) => {
          const card = CARD_BY_ID[id];
          if (!card) return null;
          return (
            <div
              key={`${id}-${idx}`}
              style={{
                breakInside: 'avoid',
                pageBreakInside: 'avoid',
                padding: '2px',
                border: '0.5px dashed #aaa',
              }}
            >
              <RitualCard card={card} scale="print" enableTilt={false} />
            </div>
          );
        })}
      </div>
    </div>
  );
};
