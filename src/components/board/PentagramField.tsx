import React from 'react';
import { CARD_BY_ID } from '../../data/cardLoader';
import { elementalModifierValue, ELEMENT_META } from '../../engine/elements';
import {
  computeSpiritAttackBreakdown,
  getEffectiveCardLevel,
  getEffectiveElement,
  isFatigued,
} from '../../engine/queries';
import { isHiddenCard, PlayerId, PlayerViewState, SanitizedPlayerState } from '../../engine/state';
import { CardBack, RitualCard } from '../card/RitualCard';

/**
 * Coordinates (in %) for the 5 pentagram Ritual Zones around the center Summon Zone.
 * Flipped upside-down from the player's perspective (1 point down, 2 points up).
 */
const PENTAGRAM_COORDS: { x: number; y: number; label: string }[] = [
  { x: 50, y: 85, label: 'Ritual I' },
  { x: 15, y: 61, label: 'Ritual II' },
  { x: 27, y: 17, label: 'Ritual III' },
  { x: 73, y: 17, label: 'Ritual IV' },
  { x: 85, y: 61, label: 'Ritual V' },
];

const SUMMON_COORD = { x: 50, y: 50 };

export interface PentagramFieldProps {
  viewState: PlayerViewState;
  player: SanitizedPlayerState;
  playerId: PlayerId;
  selectedRitualSlot: number | null;
  selectedSummon: boolean;
  canDropToRitual: boolean;
  canDropToSummon: boolean;
  canDropToLand: boolean;
  canDrawFromDeck?: boolean;
  onClickRitualSlot: (slotIndex: number) => void;
  onClickSummonSlot: () => void;
  onClickLandSlot: () => void;
  onDrawFromDeck?: () => void;
  onOpenPile: (pile: 'cemetery' | 'abyss' | 'deck') => void;
  onInspect: (cardId: string) => void;
}

export const PentagramField: React.FC<PentagramFieldProps> = ({
  viewState,
  player,
  playerId,
  selectedRitualSlot,
  selectedSummon,
  canDropToRitual,
  canDropToSummon,
  canDropToLand,
  canDrawFromDeck,
  onClickRitualSlot,
  onClickSummonSlot,
  onClickLandSlot,
  onDrawFromDeck,
  onOpenPile,
  onInspect,
}) => {
  const summonCard = player.summonZone && !isHiddenCard(player.summonZone) ? player.summonZone : null;
  const summonEl = summonCard ? getEffectiveElement(player, summonCard, 'summon') : 'none';
  const summonBreakdown = summonCard
    ? computeSpiritAttackBreakdown(viewState, playerId, summonCard, 'summon')
    : undefined;

  return (
    <div className="pentagram-board-grid">
      {/* Left Side: Land Zone (Upper Corner) + The Abyss */}
      <div className="side-pile-column side-pile-left">
        <div
          className={`zone-slot-box ${canDropToLand ? 'drop-ready' : ''}`}
          onClick={onClickLandSlot}
          title="Land Zone (upper corner of your board)"
        >
          {player.landZone && !isHiddenCard(player.landZone) ? (
            <RitualCard
              card={CARD_BY_ID[player.landZone.cardId]}
              scale="board"
              instance={player.landZone}
              onClick={onClickLandSlot}
              onInspect={onInspect}
            />
          ) : (
            <span className="zone-slot-label">
              LAND ZONE
              {canDropToLand && (
                <>
                  <br />
                  (Click to play)
                </>
              )}
            </span>
          )}
        </div>

        <button className="pile-card-btn pile-abyss" onClick={() => onOpenPile('abyss')}>
          <span style={{ fontSize: '0.78rem', letterSpacing: '0.08em' }}>THE ABYSS</span>
          <strong style={{ fontSize: '1.35rem' }}>{player.abyss.length}</strong>
          <span style={{ fontSize: '0.7rem', opacity: 0.78 }}>Left Field · View</span>
        </button>
      </div>

      {/* Center: Geometric Pentagram (5 Ritual Zones surrounding 1 Summon Zone) */}
      <div className="pentagram-center-wrap">
      <div className="pentagram-stage">
        <svg className="pentagram-svg-bg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {/* Double hand-inked summoning circle */}
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="rgba(160, 113, 36, 0.035)"
            stroke="rgba(43, 35, 27, 0.45)"
            strokeWidth="0.65"
          />
          <circle
            cx="50"
            cy="50"
            r="41.2"
            fill="none"
            stroke="rgba(43, 35, 27, 0.28)"
            strokeWidth="0.4"
            strokeDasharray="1.8 1.3"
          />
          {/* Bold Pentagram star strokes connecting the 5 Ritual Zone corners (upside-down for player) */}
          <polygon
            points="50,85 27,17 85,61 15,61 73,17"
            fill="rgba(143, 35, 27, 0.04)"
            stroke="rgba(43, 35, 27, 0.62)"
            strokeWidth="0.85"
            strokeLinejoin="round"
          />
          {/* Pentagon outer ring */}
          <polygon
            points="50,85 15,61 27,17 73,17 85,61"
            fill="none"
            stroke="rgba(43, 35, 27, 0.28)"
            strokeWidth="0.45"
          />
          {/* Inner summon circle */}
          <circle
            cx="50"
            cy="50"
            r="16"
            fill="rgba(143, 35, 27, 0.04)"
            stroke="rgba(143, 35, 27, 0.42)"
            strokeWidth="0.55"
            strokeDasharray="1.2 1.2"
          />

          {/* Live Elemental Resonance Threads from face-up Ritual cards -> Summon Zone */}
          {summonCard &&
            player.ritualZones.map((slot, idx) => {
              if (!slot || isHiddenCard(slot) || !slot.faceUp) return null;
              const def = CARD_BY_ID[slot.cardId];
              if (!def) return null;
              const slotEl = getEffectiveElement(player, slot, 'ritual');
              const delta = elementalModifierValue(slotEl, def.level, summonEl);
              if (delta === 0) return null;
              const pt = PENTAGRAM_COORDS[idx];
              const isPos = delta > 0;
              const midX = (pt.x + SUMMON_COORD.x) / 2;
              const midY = (pt.y + SUMMON_COORD.y) / 2;
              return (
                <g key={`res-${idx}`}>
                  <line
                    x1={pt.x}
                    y1={pt.y}
                    x2={SUMMON_COORD.x}
                    y2={SUMMON_COORD.y}
                    stroke={isPos ? '#235834' : '#a6281c'}
                    strokeWidth="1.2"
                    strokeDasharray={isPos ? undefined : '2 1.2'}
                    opacity="0.88"
                  />
                  <circle cx={midX} cy={midY} r="3.4" fill="#fbf6ea" stroke={isPos ? '#235834' : '#a6281c'} strokeWidth="0.5" />
                  <text
                    x={midX}
                    y={midY + 1.1}
                    textAnchor="middle"
                    fill={isPos ? '#235834' : '#a6281c'}
                    fontSize="3.2"
                    fontWeight="bold"
                  >
                    {isPos ? `+${delta}` : delta}
                  </text>
                </g>
              );
            })}
        </svg>

        {/* Center Summon Zone */}
        <div
          className="pentagram-node"
          style={{ left: `${SUMMON_COORD.x}%`, top: `${SUMMON_COORD.y}%`, zIndex: 5 }}
        >
          <div
            className={`zone-slot-box summon-slot ${canDropToSummon ? 'drop-ready' : ''}`}
            onClick={onClickSummonSlot}
          >
            {summonCard ? (
              <RitualCard
                card={CARD_BY_ID[summonCard.cardId]}
                scale="board"
                instance={summonCard}
                attackBreakdown={summonBreakdown}
                effectiveLevel={getEffectiveCardLevel(viewState, playerId, CARD_BY_ID[summonCard.cardId])}
                effectiveElement={summonEl}
                fatigued={isFatigued(viewState, summonCard)}
                selected={selectedSummon}
                onClick={(e) => {
                  e.stopPropagation();
                  onClickSummonSlot();
                }}
                onInspect={onInspect}
              />
            ) : (
              <span className="zone-slot-label" style={{ color: 'var(--wax-crimson)' }}>
                SUMMON ZONE
                {canDropToSummon && (
                  <>
                    <br />
                    (Click to summon)
                  </>
                )}
              </span>
            )}
          </div>
        </div>

        {/* 5 Ritual Zones at Pentagram Vertices */}
        {PENTAGRAM_COORDS.map((pt, idx) => {
          const slot = player.ritualZones[idx];
          const isEmpty = slot === null;
          const isSelected = selectedRitualSlot === idx;
          const visibleCard = slot && !isHiddenCard(slot) ? slot : null;
          const def = visibleCard ? CARD_BY_ID[visibleCard.cardId] : null;
          const slotEl = visibleCard ? getEffectiveElement(player, visibleCard, 'ritual') : 'none';
          const breakdown =
            visibleCard && visibleCard.faceUp && def?.type === 'spirit'
              ? computeSpiritAttackBreakdown(viewState, playerId, visibleCard, 'ritual')
              : undefined;

          return (
            <div
              key={pt.label}
              className="pentagram-node"
              style={{ left: `${pt.x}%`, top: `${pt.y}%` }}
            >
              <div
                className={`zone-slot-box ${isEmpty && canDropToRitual ? 'drop-ready' : ''}`}
                onClick={() => onClickRitualSlot(idx)}
              >
                {slot === null ? (
                  <span className="zone-slot-label">
                    {pt.label}
                    {canDropToRitual && (
                      <>
                        <br />
                        (Place here)
                      </>
                    )}
                  </span>
                ) : visibleCard && visibleCard.faceUp && def ? (
                  <RitualCard
                    card={def}
                    scale="board"
                    instance={visibleCard}
                    attackBreakdown={breakdown}
                    effectiveLevel={getEffectiveCardLevel(viewState, playerId, def)}
                    effectiveElement={slotEl}
                    fatigued={isFatigued(viewState, visibleCard)}
                    selected={isSelected}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClickRitualSlot(idx);
                    }}
                    onInspect={onInspect}
                  />
                ) : visibleCard && !visibleCard.faceUp && def ? (
                  /* Owner sees their own face-down card with a clear SET indicator */
                  <div style={{ position: 'relative' }}>
                    <RitualCard
                      card={def}
                      scale="board"
                      instance={visibleCard}
                      selected={isSelected}
                      onClick={(e) => {
                        e.stopPropagation();
                        onClickRitualSlot(idx);
                      }}
                      onInspect={onInspect}
                    />
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'rgba(25, 21, 17, 0.48)',
                        borderRadius: 9,
                        pointerEvents: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <span
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontSize: '0.68rem',
                          background: '#191511',
                          color: '#f8f2e3',
                          padding: '2px 7px',
                          borderRadius: 3,
                          border: '1px solid #d9b97a',
                          letterSpacing: '0.07em',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        FACE-DOWN
                      </span>
                    </div>
                  </div>
                ) : (
                  <CardBack
                    scale="board"
                    label="SET"
                    counters={slot.counters}
                    selected={isSelected}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClickRitualSlot(idx);
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      </div>

      {/* Right Side: Cemetery above Deck (exact layout from Jonah's doc!) */}
      <div className="side-pile-column side-pile-right">
        <button className="pile-card-btn" onClick={() => onOpenPile('cemetery')}>
          <span style={{ fontSize: '0.78rem', letterSpacing: '0.06em' }}>CEMETERY</span>
          <strong style={{ fontSize: '1.35rem', color: 'var(--ink-sepia)' }}>{player.cemetery.length}</strong>
          <span style={{ fontSize: '0.7rem', color: 'var(--ink-faded)' }}>Above Deck · View</span>
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <button
            className="pile-card-btn"
            onClick={() => {
              if (canDrawFromDeck && onDrawFromDeck) onDrawFromDeck();
              else onOpenPile('deck');
            }}
            style={
              canDrawFromDeck
                ? {
                    borderColor: 'var(--herb-green)',
                    boxShadow: '0 0 0 2px var(--herb-green), 0 0 14px rgba(35, 88, 52, 0.4)',
                    background: '#eff7ef',
                  }
                : undefined
            }
            title={canDrawFromDeck ? 'Click Deck to draw your card!' : 'Inspect your Deck'}
          >
            <span style={{ fontSize: '0.78rem', letterSpacing: '0.06em' }}>DECK</span>
            <strong style={{ fontSize: '1.35rem', color: 'var(--el-wood)' }}>{player.deckCount}</strong>
            <span
              style={{
                fontSize: '0.7rem',
                color: canDrawFromDeck ? 'var(--herb-green)' : 'var(--ink-faded)',
                fontWeight: canDrawFromDeck ? 700 : 400,
              }}
            >
              {canDrawFromDeck ? 'Click to Draw!' : 'Right Field · View'}
            </span>
          </button>
          {canDrawFromDeck && (
            <button
              type="button"
              className="ink-btn ink-btn-ghost"
              style={{ fontSize: '0.7rem', padding: '1px 6px' }}
              onClick={() => onOpenPile('deck')}
            >
              Peek Deck
            </button>
          )}
        </div>

        {summonCard && summonBreakdown && (
          <div
            style={{
              width: 118,
              fontSize: '0.78rem',
              padding: '0.4rem',
              border: '1px dashed var(--ink-sepia)',
              background: 'rgba(255, 250, 238, 0.78)',
              borderRadius: 4,
              textAlign: 'center',
            }}
          >
            <div style={{ fontFamily: 'var(--font-display)', color: ELEMENT_META[summonEl].color }}>
              {ELEMENT_META[summonEl].label} Summon
            </div>
            <div>
              ATK: <strong>{summonBreakdown.finalAttack}</strong> (base {summonBreakdown.baseAttack})
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
