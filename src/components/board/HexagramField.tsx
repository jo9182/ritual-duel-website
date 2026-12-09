import React from 'react';
import { CARD_BY_ID } from '../../data/cardLoader';
import { elementalModifierValue } from '../../engine/elements';
import {
  computeSpiritAttackBreakdown,
  getEffectiveCardLevel,
  getEffectiveElement,
  getRitualLevel,
  isFatigued,
} from '../../engine/queries';
import {
  CombatTargetRef,
  isHiddenCard,
  PlayerId,
  PlayerViewState,
  SanitizedPlayerState,
  TeamId,
} from '../../engine/state';
import { CardBack, RitualCard } from '../card/RitualCard';
import { useGameStore } from '../../store/gameStore';

/**
 * 6-point Hexagram coordinates (viewBox 0 0 140 100):
 * - Orichalcos Unicursal Seal (upright):
 *   Left player gets Top-Left, Bottom-Left, and Bottom;
 *   Right player gets Top, Top-Right, and Bottom-Right.
 * - Classic 3+3 Parchment Seal (side-by-side):
 *   Left player gets 3 points on the left; Right player gets 3 points on the right.
 */
const ORICHALCOS_LEFT_COORDS = [
  { x: 24, y: 26, label: 'R1' },
  { x: 24, y: 74, label: 'R2' },
  { x: 70, y: 86, label: 'R3' },
];

const ORICHALCOS_RIGHT_COORDS = [
  { x: 70, y: 14, label: 'R4' },
  { x: 116, y: 26, label: 'R5' },
  { x: 116, y: 74, label: 'R6' },
];

const CLASSIC_LEFT_COORDS = [
  { x: 28, y: 18, label: 'R1' },
  { x: 11, y: 50, label: 'R2' },
  { x: 28, y: 82, label: 'R3' },
];

const CLASSIC_RIGHT_COORDS = [
  { x: 112, y: 18, label: 'R4' },
  { x: 129, y: 50, label: 'R5' },
  { x: 112, y: 82, label: 'R6' },
];

const LEFT_SUMMON_COORD = { x: 46, y: 50 };
const RIGHT_SUMMON_COORD = { x: 94, y: 50 };

export interface HexagramFieldProps {
  viewState: PlayerViewState;
  teamId: TeamId;
  leftPlayer: SanitizedPlayerState;
  rightPlayer: SanitizedPlayerState;
  isOpponentSide: boolean;
  activePlayerId: PlayerId;
  /** Interactive props for own team */
  selectedRitualTarget?: { ownerId: PlayerId; slotIndex: number } | null;
  selectedSummonOwnerId?: PlayerId | null;
  canDropToLeftRitual?: boolean;
  canDropToLeftSummon?: boolean;
  canDropToLand?: boolean;
  canDrawFromDeck?: boolean;
  onClickOwnRitualSlot?: (ownerId: PlayerId, slotIndex: number) => void;
  onClickOwnSummonSlot?: (ownerId: PlayerId) => void;
  onClickLandSlot?: () => void;
  onDrawFromDeck?: () => void;
  onOpenPile?: (ownerId: PlayerId, pile: 'cemetery' | 'abyss' | 'deck') => void;
  /** Target props for opposing team */
  legalAttackTargets?: CombatTargetRef[];
  dissipationSelection?: CombatTargetRef[];
  onClickOpponentTarget?: (ref: CombatTargetRef) => void;
  onInspect: (cardId: string) => void;
}

export const HexagramField: React.FC<HexagramFieldProps> = ({
  viewState,
  teamId,
  leftPlayer,
  rightPlayer,
  isOpponentSide,
  activePlayerId,
  selectedRitualTarget,
  selectedSummonOwnerId,
  canDropToLeftRitual,
  canDropToLeftSummon,
  canDropToLand,
  canDrawFromDeck,
  onClickOwnRitualSlot,
  onClickOwnSummonSlot,
  onClickLandSlot,
  onDrawFromDeck,
  onOpenPile,
  legalAttackTargets = [],
  dissipationSelection = [],
  onClickOpponentTarget,
  onInspect,
}) => {
  const hexagramStyle = useGameStore((s) => s.settings.hexagramStyle);
  const isOrichalcos = hexagramStyle === 'orichalcos';
  const leftCoords = isOrichalcos ? ORICHALCOS_LEFT_COORDS : CLASSIC_LEFT_COORDS;
  const rightCoords = isOrichalcos ? ORICHALCOS_RIGHT_COORDS : CLASSIC_RIGHT_COORDS;
  const team = viewState.teams?.[teamId];
  const sharedLand = team?.landZone ?? null;
  const teamRitualLv = getRitualLevel(leftPlayer, viewState);

  const renderSummonNode = (
    p: SanitizedPlayerState,
    coord: { x: number; y: number },
    canDrop: boolean
  ) => {
    const sc = p.summonZone && !isHiddenCard(p.summonZone) ? p.summonZone : null;
    const ref: CombatTargetRef | null = sc
      ? { playerId: p.id, zone: 'summon', instanceId: sc.instanceId }
      : null;
    const isTarget = isOpponentSide && ref ? legalAttackTargets.some((t) => t.instanceId === ref.instanceId) : false;
    const isSel = !isOpponentSide && selectedSummonOwnerId === p.id;

    return (
      <div
        className="pentagram-node"
        style={{ left: `${(coord.x / 140) * 100}%`, top: `${coord.y}%`, zIndex: 5 }}
      >
        <div
          className={`zone-slot-box summon-slot ${!isOpponentSide && canDrop ? 'drop-ready' : ''}`}
          onClick={() => {
            if (isOpponentSide) {
              if (ref && onClickOpponentTarget) onClickOpponentTarget(ref);
            } else if (onClickOwnSummonSlot) {
              onClickOwnSummonSlot(p.id);
            }
          }}
        >
          {sc ? (
            <RitualCard
              card={CARD_BY_ID[sc.cardId]}
              scale="board"
              instance={sc}
              attackBreakdown={computeSpiritAttackBreakdown(viewState, p.id, sc, 'summon')}
              effectiveLevel={getEffectiveCardLevel(viewState, p.id, CARD_BY_ID[sc.cardId])}
              effectiveElement={getEffectiveElement(p, sc, 'summon', viewState)}
              fatigued={isFatigued(viewState, sc)}
              selected={isSel}
              targetable={isTarget}
              onClick={(e) => {
                e.stopPropagation();
                if (isOpponentSide) {
                  if (ref && onClickOpponentTarget) onClickOpponentTarget(ref);
                } else if (onClickOwnSummonSlot) {
                  onClickOwnSummonSlot(p.id);
                }
              }}
              onInspect={onInspect}
            />
          ) : (
            <span className="zone-slot-label" style={{ color: 'var(--wax-crimson)' }}>
              {p.name.split(' ')[0]} SUMMON
              {!isOpponentSide && canDrop && (
                <>
                  <br />
                  (Summon)
                </>
              )}
            </span>
          )}
        </div>
      </div>
    );
  };

  const renderRitualSlots = (
    p: SanitizedPlayerState,
    coords: { x: number; y: number; label: string }[],
    allowDrop: boolean
  ) =>
    coords.map((pt, idx) => {
      const slot = p.ritualZones[idx] ?? null;
      const visibleCard = slot && !isHiddenCard(slot) ? slot : null;
      const def = visibleCard ? CARD_BY_ID[visibleCard.cardId] : null;
      const ref: CombatTargetRef | null = slot
        ? { playerId: p.id, zone: 'ritual', slotIndex: idx, instanceId: slot.instanceId }
        : null;
      const isTarget = isOpponentSide && ref ? legalAttackTargets.some((t) => t.instanceId === ref.instanceId) : false;
      const isDiss = isOpponentSide && slot ? dissipationSelection.some((d) => d.instanceId === slot.instanceId) : false;
      const isSel =
        !isOpponentSide &&
        selectedRitualTarget?.ownerId === p.id &&
        selectedRitualTarget?.slotIndex === idx;

      const handleClick = () => {
        if (isOpponentSide) {
          if (ref && onClickOpponentTarget) onClickOpponentTarget(ref);
        } else if (onClickOwnRitualSlot) {
          onClickOwnRitualSlot(p.id, idx);
        }
      };

      return (
        <div
          key={`${p.id}-${idx}`}
          className="pentagram-node"
          style={{ left: `${(pt.x / 140) * 100}%`, top: `${pt.y}%` }}
        >
          <div
            className={`zone-slot-box ${slot === null && allowDrop ? 'drop-ready' : ''}`}
            onClick={handleClick}
          >
            {slot === null ? (
              <span className="zone-slot-label">
                {pt.label}
                {allowDrop && (
                  <>
                    <br />
                    (Place)
                  </>
                )}
              </span>
            ) : visibleCard && visibleCard.faceUp && def ? (
              <RitualCard
                card={def}
                scale="board"
                instance={visibleCard}
                attackBreakdown={
                  def.type === 'spirit'
                    ? computeSpiritAttackBreakdown(viewState, p.id, visibleCard, 'ritual')
                    : undefined
                }
                effectiveLevel={getEffectiveCardLevel(viewState, p.id, def)}
                effectiveElement={getEffectiveElement(p, visibleCard, 'ritual', viewState)}
                fatigued={isFatigued(viewState, visibleCard)}
                selected={isSel || isDiss}
                targetable={isTarget}
                onClick={(e) => {
                  e.stopPropagation();
                  handleClick();
                }}
                onInspect={onInspect}
              />
            ) : visibleCard && !visibleCard.faceUp && def ? (
              <div style={{ position: 'relative' }}>
                <RitualCard
                  card={def}
                  scale="board"
                  instance={visibleCard}
                  selected={isSel || isDiss}
                  targetable={isTarget}
                  scried={isOpponentSide}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleClick();
                  }}
                  onInspect={onInspect}
                />
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'rgba(25, 21, 17, 0.45)',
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
                      fontSize: '0.62rem',
                      background: '#191511',
                      color: '#f8f2e3',
                      padding: '2px 6px',
                      borderRadius: 3,
                      border: '1px solid #d9b97a',
                    }}
                  >
                    SET
                  </span>
                </div>
              </div>
            ) : (
              <CardBack
                scale="board"
                label="SET"
                counters={slot.counters}
                selected={isSel || isDiss}
                targetable={isTarget}
                onClick={(e) => {
                  e.stopPropagation();
                  handleClick();
                }}
              />
            )}
          </div>
        </div>
      );
    });

  // Compute live Wu Xing resonance lines from all 6 face-up Ritual cards to both Summoned Spirits
  const leftSummon = leftPlayer.summonZone && !isHiddenCard(leftPlayer.summonZone) ? leftPlayer.summonZone : null;
  const rightSummon = rightPlayer.summonZone && !isHiddenCard(rightPlayer.summonZone) ? rightPlayer.summonZone : null;

  const allHexSlots = [
    ...leftCoords.map((pt, idx) => ({ pt, p: leftPlayer, slot: leftPlayer.ritualZones[idx] })),
    ...rightCoords.map((pt, idx) => ({ pt, p: rightPlayer, slot: rightPlayer.ritualZones[idx] })),
  ];

  const landTargetRef: CombatTargetRef | null = sharedLand
    ? { playerId: sharedLand.ownerId, zone: 'land', instanceId: sharedLand.instanceId }
    : null;
  const landIsTarget =
    isOpponentSide && landTargetRef
      ? legalAttackTargets.some((t) => t.instanceId === landTargetRef.instanceId)
      : false;

  return (
    <div className={`hexagram-team-block ${isOpponentSide ? 'hex-opp' : 'hex-self'} ${isOrichalcos ? 'hex-orichalcos' : ''}`}>
      {/* Team HUD Header: Left Player + Shared Team Ritual Level + Shared Land + Right Player */}
      <div className="hex-hud-bar">
        <div className="hex-player-pill">
          <strong style={{ fontFamily: 'var(--font-display)' }}>
            {leftPlayer.name} {activePlayerId === leftPlayer.id ? '★' : ''}
          </strong>
          <span className="fortitude-badge">♥ {leftPlayer.fortitude}</span>
          {onOpenPile && (
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                className="ink-btn ink-btn-ghost"
                style={{ fontSize: '0.72rem', padding: '1px 6px' }}
                onClick={() => (canDrawFromDeck && onDrawFromDeck ? onDrawFromDeck() : onOpenPile(leftPlayer.id, 'deck'))}
              >
                Deck ({leftPlayer.deckCount}){canDrawFromDeck ? ' · Draw!' : ''}
              </button>
              <button
                className="ink-btn ink-btn-ghost"
                style={{ fontSize: '0.72rem', padding: '1px 6px' }}
                onClick={() => onOpenPile(leftPlayer.id, 'cemetery')}
              >
                Grave ({leftPlayer.cemetery.length})
              </button>
              <button
                className="ink-btn ink-btn-ghost"
                style={{ fontSize: '0.72rem', padding: '1px 6px' }}
                onClick={() => onOpenPile(leftPlayer.id, 'abyss')}
              >
                Abyss ({leftPlayer.abyss.length})
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          <span className="ritual-lv-badge">
            ⬡ Hexagram Ritual Lv. {teamRitualLv} / 6
          </span>
          <button
            className={`ink-btn ${!isOpponentSide && canDropToLand ? 'ink-btn-crimson' : 'ink-btn-ghost'}`}
            style={{
              fontSize: '0.78rem',
              padding: '2px 8px',
              ...(landIsTarget ? { boxShadow: '0 0 0 2px var(--wax-crimson)' } : {}),
            }}
            onClick={() => {
              if (isOpponentSide) {
                if (landTargetRef && onClickOpponentTarget) onClickOpponentTarget(landTargetRef);
                else if (sharedLand) onInspect(sharedLand.cardId);
              } else if (onClickLandSlot) {
                onClickLandSlot();
              }
            }}
          >
            Shared Land: {sharedLand ? CARD_BY_ID[sharedLand.cardId]?.name : 'None'}
            {!isOpponentSide && canDropToLand ? ' (Click to Play)' : ''}
          </button>
        </div>

        <div className="hex-player-pill">
          <strong style={{ fontFamily: 'var(--font-display)' }}>
            {rightPlayer.name} {activePlayerId === rightPlayer.id ? '★' : ''}
          </strong>
          <span className="fortitude-badge">♥ {rightPlayer.fortitude}</span>
          {onOpenPile && (
            <div style={{ display: 'flex', gap: 4 }}>
              <span className="marginalia" style={{ fontSize: '0.74rem' }}>
                Hand {rightPlayer.hand.length} · Deck {rightPlayer.deckCount}
              </span>
              <button
                className="ink-btn ink-btn-ghost"
                style={{ fontSize: '0.72rem', padding: '1px 6px' }}
                onClick={() => onOpenPile(rightPlayer.id, 'cemetery')}
              >
                Grave ({rightPlayer.cemetery.length})
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Seal-of-Orichalcos Inspired 6-Point Shared Hexagram Stage */}
      <div className={`hexagram-stage ${isOpponentSide ? 'hex-stage-opp' : ''}`}>
        {isOrichalcos ? (
          <svg className="pentagram-svg-bg" viewBox="0 0 140 100" preserveAspectRatio="none" aria-hidden="true">
            {/* Concentric Seal rings matching the grimoire ink style */}
            <ellipse
              cx="70"
              cy="50"
              rx="63"
              ry="46.5"
              fill="rgba(160, 113, 36, 0.03)"
              stroke="rgba(43, 35, 27, 0.45)"
              strokeWidth="0.7"
            />
            <ellipse
              cx="70"
              cy="50"
              rx="56"
              ry="40"
              fill="none"
              stroke="rgba(43, 35, 27, 0.34)"
              strokeWidth="0.5"
              strokeDasharray="2 1.4"
            />

            {/* Exact Unicursal Hexagram Star hitting all 6 card vertices:
                Top(70,14) -> BR(116,74) -> TL(24,26) -> Bottom(70,86) -> TR(116,26) -> BL(24,74) -> Top */}
            <path
              d="M 70,14 L 116,74 L 24,26 L 70,86 L 116,26 L 24,74 Z"
              fill="rgba(143, 35, 27, 0.035)"
              stroke="rgba(43, 35, 27, 0.58)"
              strokeWidth="0.9"
              strokeLinejoin="round"
            />
            {/* Outer Hexagon rim connecting the 6 Ritual vertices */}
            <polygon
              points="70,14 116,26 116,74 70,86 24,74 24,26"
              fill="none"
              stroke="rgba(43, 35, 27, 0.24)"
              strokeWidth="0.45"
            />

            {/* Live cross-Hexagram Wu Xing resonance threads */}
            {!isOpponentSide &&
              [
                { summon: leftSummon, p: leftPlayer, coord: LEFT_SUMMON_COORD },
                { summon: rightSummon, p: rightPlayer, coord: RIGHT_SUMMON_COORD },
              ].map(({ summon, p, coord }) => {
                if (!summon) return null;
                const sEl = getEffectiveElement(p, summon, 'summon', viewState);
                return allHexSlots.map(({ pt, p: slotOwner, slot }, sIdx) => {
                  if (!slot || isHiddenCard(slot) || !slot.faceUp) return null;
                  const def = CARD_BY_ID[slot.cardId];
                  if (!def) return null;
                  const slotEl = getEffectiveElement(slotOwner, slot, 'ritual', viewState);
                  const delta = elementalModifierValue(slotEl, def.level, sEl);
                  if (delta === 0) return null;
                  const isPos = delta > 0;
                  return (
                    <line
                      key={`hres-${p.id}-${sIdx}`}
                      x1={pt.x}
                      y1={pt.y}
                      x2={coord.x}
                      y2={coord.y}
                      stroke={isPos ? '#235834' : '#a6281c'}
                      strokeWidth="0.95"
                      strokeDasharray={isPos ? undefined : '2 1.2'}
                      opacity="0.7"
                    />
                  );
                });
              })}
          </svg>
        ) : (
        <svg className="pentagram-svg-bg" viewBox="0 0 140 100" preserveAspectRatio="none" aria-hidden="true">
          {/* Concentric Seal rings */}
          <ellipse cx="70" cy="50" rx="64" ry="46" fill="rgba(26, 94, 99, 0.04)" stroke="rgba(43, 35, 27, 0.45)" strokeWidth="0.7" />
          <ellipse cx="70" cy="50" rx="60" ry="43" fill="none" stroke="rgba(26, 94, 99, 0.42)" strokeWidth="0.45" strokeDasharray="2 1.4" />
          {/* Two interlocking horizontal triangles hitting all 6 side points:
              Left-pointing: (11,50)-(112,18)-(112,82); Right-pointing: (129,50)-(28,18)-(28,82) */}
          <polygon
            points="11,50 112,18 112,82"
            fill="rgba(26, 94, 99, 0.035)"
            stroke="rgba(43, 35, 27, 0.58)"
            strokeWidth="0.85"
            strokeLinejoin="round"
          />
          <polygon
            points="129,50 28,18 28,82"
            fill="rgba(143, 35, 27, 0.03)"
            stroke="rgba(43, 35, 27, 0.58)"
            strokeWidth="0.85"
            strokeLinejoin="round"
          />
          {/* Outer Hexagon rim connecting the 6 Ritual vertices */}
          <polygon
            points="28,18 112,18 129,50 112,82 28,82 11,50"
            fill="none"
            stroke="rgba(43, 35, 27, 0.34)"
            strokeWidth="0.55"
          />
          {/* Subtle divider between Left Ally & Right Ally's 3-slot halves */}
          <line x1="70" y1="8" x2="70" y2="92" stroke="rgba(43, 35, 27, 0.22)" strokeWidth="0.45" strokeDasharray="1.8 1.8" />

          {/* Live cross-Hexagram Wu Xing resonance threads */}
          {!isOpponentSide &&
            [
              { summon: leftSummon, p: leftPlayer, coord: LEFT_SUMMON_COORD },
              { summon: rightSummon, p: rightPlayer, coord: RIGHT_SUMMON_COORD },
            ].map(({ summon, p, coord }) => {
              if (!summon) return null;
              const sEl = getEffectiveElement(p, summon, 'summon', viewState);
              return allHexSlots.map(({ pt, p: slotOwner, slot }, sIdx) => {
                if (!slot || isHiddenCard(slot) || !slot.faceUp) return null;
                const def = CARD_BY_ID[slot.cardId];
                if (!def) return null;
                const slotEl = getEffectiveElement(slotOwner, slot, 'ritual', viewState);
                const delta = elementalModifierValue(slotEl, def.level, sEl);
                if (delta === 0) return null;
                const isPos = delta > 0;
                return (
                  <line
                    key={`hres-${p.id}-${sIdx}`}
                    x1={pt.x}
                    y1={pt.y}
                    x2={coord.x}
                    y2={coord.y}
                    stroke={isPos ? '#235834' : '#a6281c'}
                    strokeWidth="0.95"
                    strokeDasharray={isPos ? undefined : '2 1.2'}
                    opacity="0.7"
                  />
                );
              });
            })}
        </svg>
        )}

        {renderSummonNode(leftPlayer, LEFT_SUMMON_COORD, Boolean(canDropToLeftSummon))}
        {renderSummonNode(rightPlayer, RIGHT_SUMMON_COORD, false)}
        {renderRitualSlots(leftPlayer, leftCoords, Boolean(canDropToLeftRitual))}
        {renderRitualSlots(rightPlayer, rightCoords, false)}
      </div>
    </div>
  );
};
