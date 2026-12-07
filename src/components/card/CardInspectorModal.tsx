import React from 'react';
import { Hammer, X } from 'lucide-react';
import { CARD_BY_ID, maxCopiesForLevel } from '../../data/cardLoader';
import { KEYWORD_GLOSSARY } from '../../data/keywords';
import {
  ELEMENT_META,
  getDegeneratorOf,
  getRegeneratorOf,
  REGEN_NEXT,
  DEGEN_NEXT,
  isCoreElement,
} from '../../engine/elements';
import { useGameStore } from '../../store/gameStore';
import { RitualCard } from './RitualCard';
import { CardStyleToggle } from './CardStyleToggle';

export const CardInspectorModal: React.FC<{
  cardId: string | null;
  onClose: () => void;
}> = ({ cardId, onClose }) => {
  const openInForge = useGameStore((s) => s.openInForge);
  if (!cardId) return null;
  const card = CARD_BY_ID[cardId];
  if (!card) return null;

  const core = isCoreElement(card.element) ? card.element : null;
  const regenBy = core ? getRegeneratorOf(core) : null;
  const degenBy = core ? getDegeneratorOf(core) : null;
  const boosts = core ? REGEN_NEXT[core] : null;
  const weakens = core ? DEGEN_NEXT[core] : null;

  return (
    <div
      className="no-print"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(18, 13, 9, 0.78)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.25rem',
        zIndex: 1000,
      }}
    >
      <div
        className="parchment-sheet"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 820,
          width: '100%',
          maxHeight: '92vh',
          overflowY: 'auto',
          padding: '1.5rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
          gap: '1.5rem',
          alignItems: 'start',
        }}
      >
        <button
          className="ink-btn"
          onClick={onClose}
          aria-label="Close card inspector"
          style={{ position: 'absolute', top: 12, right: 12, padding: '0.35rem 0.55rem', zIndex: 5 }}
        >
          <X size={18} />
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.65rem' }}>
          <RitualCard card={card} scale="inspect" enableTilt />
          <CardStyleToggle compact />
          <div className="marginalia" style={{ fontSize: '0.95rem', textAlign: 'center' }}>
            Deck Limit: up to <strong>{maxCopiesForLevel(card.level)}</strong>{' '}
            {maxCopiesForLevel(card.level) === 1 ? 'copy' : 'copies'} (Lv.{card.level})
            {card.art?.filename && (
              <>
                <br />
                Art slot: <code>public/cards/art/{card.art.filename}</code>
              </>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem', paddingTop: '0.5rem' }}>
          <div>
            <h2 style={{ fontSize: '1.65rem', lineHeight: 1.15 }}>{card.name}</h2>
            <div style={{ color: 'var(--ink-sepia)', fontStyle: 'italic', marginTop: 2 }}>
              Level {card.level} {ELEMENT_META[card.element].label} {card.type.toUpperCase()}
              {card.type === 'spirit' ? ` · ${card.attack} ATK / ${card.fortitude} Fortitude` : ''}
            </div>
          </div>

          {card.effectText && (
            <div
              style={{
                padding: '0.75rem',
                background: 'rgba(255, 250, 238, 0.7)',
                border: '1px solid var(--ink-hairline)',
                borderRadius: 4,
              }}
            >
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
                CARD TEXT
              </strong>
              <p style={{ margin: '0.35rem 0 0', fontSize: '1.05rem' }}>{card.effectText}</p>
            </div>
          )}

          {card.quote && (
            <blockquote
              style={{
                margin: 0,
                paddingLeft: '0.8rem',
                borderLeft: '3px solid var(--wax-crimson)',
                fontFamily: 'var(--font-serif-art)',
                fontStyle: 'italic',
                color: 'var(--ink-sepia)',
              }}
            >
              &ldquo;{card.quote}&rdquo;
              {card.quoteAuthor && <span> — {card.quoteAuthor}</span>}
            </blockquote>
          )}

          {core && (
            <div
              style={{
                padding: '0.75rem',
                border: '1px dashed var(--ink-sepia)',
                borderRadius: 4,
                background: 'rgba(244, 234, 212, 0.65)',
                fontSize: '0.95rem',
              }}
            >
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
                FIVE ELEMENTS RESONANCE
              </strong>
              <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
                <li>
                  <strong>Empowered by:</strong> {regenBy ? ELEMENT_META[regenBy].label : '—'} (+level ATK)
                </li>
                <li>
                  <strong>Weakened by:</strong> {degenBy ? ELEMENT_META[degenBy].label : '—'} (−level ATK)
                </li>
                <li>
                  <strong>In Ritual Zone:</strong> Gives +{card.level} ATK to{' '}
                  {boosts ? ELEMENT_META[boosts].label : '—'} spirits, −{card.level} ATK to{' '}
                  {weakens ? ELEMENT_META[weakens].label : '—'} spirits.
                </li>
              </ul>
            </div>
          )}

          {card.keywords.length > 0 && (
            <div>
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
                KEYWORD NOTES
              </strong>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginTop: 6 }}>
                {card.keywords.map((kw, i) => {
                  const g = KEYWORD_GLOSSARY[kw.id];
                  return (
                    <div
                      key={`${kw.id}-${i}`}
                      style={{
                        fontSize: '0.92rem',
                        padding: '0.4rem 0.6rem',
                        background: 'rgba(255, 250, 238, 0.55)',
                        borderLeft: '3px solid var(--ink-iron)',
                      }}
                    >
                      <strong>
                        {kw.id}
                        {kw.value !== undefined ? ` ${kw.value}` : ''}:
                      </strong>{' '}
                      {g?.summary}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontSize: '0.9rem', color: 'var(--ink-sepia)' }}>
              <strong>Lore Groups:</strong> {card.lore.join(', ') || 'None'}
            </div>
            <button
              className="ink-btn"
              style={{ padding: '0.32rem 0.75rem', fontSize: '0.84rem' }}
              onClick={() => openInForge(card.id)}
            >
              <Hammer size={14} /> {card.isCustom ? 'Edit in Card Forge' : 'Remix in Card Forge'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
