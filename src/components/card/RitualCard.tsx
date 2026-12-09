import React, { useEffect, useState } from 'react';
import { KEYWORD_GLOSSARY } from '../../data/keywords';
import { CardDefinition, Element } from '../../types/card';
import { AttackBreakdown, ELEMENT_META } from '../../engine/elements';
import { CardInstance } from '../../engine/state';
import { CardVisualStyle, useGameStore } from '../../store/gameStore';
import { ElementSigil } from '../ink/InkFilters';
import './RitualCard.css';

export type CardScale = 'board' | 'hand' | 'gallery' | 'inspect' | 'print';

const SCALE_WIDTH: Record<CardScale, string> = {
  board: '108px',
  hand: '154px',
  gallery: '215px',
  inspect: '320px',
  print: '2.5in',
};

export interface RitualCardProps {
  card: CardDefinition;
  scale?: CardScale;
  styleVariant?: CardVisualStyle;
  instance?: CardInstance;
  attackBreakdown?: AttackBreakdown;
  effectiveLevel?: number;
  effectiveElement?: Element;
  fatigued?: boolean;
  scried?: boolean;
  selected?: boolean;
  playable?: boolean;
  targetable?: boolean;
  enableTilt?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onInspect?: (cardId: string) => void;
  className?: string;
}

export const RitualCard: React.FC<RitualCardProps> = ({
  card,
  scale = 'gallery',
  styleVariant,
  instance,
  attackBreakdown,
  effectiveLevel,
  effectiveElement,
  fatigued,
  scried,
  selected,
  playable,
  targetable,
  enableTilt = true,
  onClick,
  onInspect,
  className = '',
}) => {
  const storeCardStyle = useGameStore((s) => s.cardStyle);
  const enableCardTiltSetting = useGameStore((s) => s.settings.enableCardTilt);
  const enablePrismGlaze = useGameStore((s) => s.settings.enablePrismGlaze);
  const activeStyle: CardVisualStyle = styleVariant ?? storeCardStyle;
  const allowTilt = enableTilt && enableCardTiltSetting;

  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });

  const displayElement = effectiveElement ?? attackBreakdown?.effectiveElement ?? card.element;
  const displayLevel = effectiveLevel ?? card.level;
  const baseAtk = card.attack ?? 0;
  const liveAtk = attackBreakdown ? attackBreakdown.finalAttack : baseAtk;
  const maxFort = (card.fortitude ?? 0) + (instance?.counters.fortMod ?? 0);
  const liveFort = instance ? instance.currentFortitude : maxFort;

  const atkClass = liveAtk > baseAtk ? 'buffed' : liveAtk < baseAtk ? 'debuffed' : '';
  const fortClass = instance && liveFort < maxFort ? 'damaged' : '';

  const artSrc = card.art?.dataUrl
    ? card.art.dataUrl
    : card.art?.filename
      ? `./cards/art/${card.art.filename}`
      : null;

  useEffect(() => {
    setImgLoaded(false);
    setImgFailed(false);
  }, [artSrc]);

  const shouldProbeImage = Boolean(artSrc && !imgFailed);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!allowTilt || scale === 'print' || scale === 'board') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({ rx: -y * 9, ry: x * 9 });
  };

  const handleMouseLeave = () => {
    if (tilt.rx !== 0 || tilt.ry !== 0) setTilt({ rx: 0, ry: 0 });
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (onInspect) {
      e.preventDefault();
      onInspect(card.id);
    }
  };

  const revengeCount = instance?.counters.revenge ?? 0;
  const dCount = instance?.counters.D ?? 0;

  const statusStrip =
    fatigued || revengeCount > 0 || dCount > 0 || scried ? (
      <div className="rcard-status-strip">
        {fatigued && <span className="rcard-stamp rcard-stamp-fatigue">FATIGUE</span>}
        {revengeCount > 0 && <span className="rcard-stamp rcard-stamp-revenge">REV ×{revengeCount}</span>}
        {dCount > 0 && <span className="rcard-stamp rcard-stamp-d">D ×{dCount}</span>}
        {scried && <span className="rcard-stamp rcard-stamp-scry">SCRIED</span>}
      </div>
    ) : null;

  const artContent = (
    <>
      {statusStrip}
      {!imgLoaded && <span className="rcard-art-placeholder">placeholder</span>}
      {shouldProbeImage && (
        <img
          src={artSrc!}
          alt={card.name}
          className="rcard-art-img"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth > 0) setImgLoaded(true);
            else setImgFailed(true);
          }}
          onError={() => setImgFailed(true)}
          style={{
            position: imgLoaded ? 'static' : 'absolute',
            opacity: imgLoaded ? 1 : 0,
            pointerEvents: 'none',
            objectPosition: `${card.art?.focalX ?? 50}% ${card.art?.focalY ?? 50}%`,
            transform: card.art?.zoom ? `scale(${card.art.zoom / 100})` : undefined,
          }}
        />
      )}
    </>
  );

  // =========================================================================
  // OFFICIAL ("CLASSIC") TRIANGLE LAYOUT: faithful to the physical prototype
  // =========================================================================
  if (activeStyle === 'classic') {
    const elColor = ELEMENT_META[displayElement].color;
    return (
      <div
        className={`rcard-wrap ${onClick ? 'interactive' : ''} ${selected ? 'selected' : ''} ${
          playable ? 'playable' : ''
        } ${targetable ? 'targetable' : ''} ${className}`}
        style={{ '--card-w': SCALE_WIDTH[scale] } as React.CSSProperties}
        onClick={onClick}
        onContextMenu={handleContextMenu}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        data-card-id={card.id}
        data-instance-id={instance?.instanceId}
        title={scale === 'board' || scale === 'hand' ? undefined : onInspect ? `${card.name} (Right-click to inspect)` : card.name}
      >
        <div
          className={`rcard rcard-classic scale-${scale} ${enablePrismGlaze ? '' : 'no-prism'}`}
          data-element={displayElement}
          data-type={card.type}
          data-level={card.level}
          style={
            allowTilt && (tilt.rx !== 0 || tilt.ry !== 0)
              ? { transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(-4px)` }
              : undefined
          }
        >
          {/* Top Header Bar: Name | dotted line | LV.X */}
          <div className="rc-header">
            <div className="rc-name">{card.name}</div>
            <div className="rc-level" title={`Level ${displayLevel}`}>
              LV.{displayLevel}
            </div>
          </div>

          {/* Edge-to-Edge Art Window */}
          <div className="rc-art-frame">{artContent}</div>

          {/* Signature Middle Bar: Attack | Center Element Triangle ▲ | Fortitude */}
          <div className="rc-midbar">
            <div className={`rc-mid-stat rc-mid-atk ${atkClass}`} title={card.type === 'spirit' ? 'Attack' : card.type}>
              {card.type === 'spirit' ? (
                <>
                  <span className="rc-stat-num">{liveAtk}</span>
                  {scale !== 'board' && <span className="rc-stat-sub">ATK</span>}
                </>
              ) : (
                <span className="rc-mid-type">{card.type.toUpperCase()}</span>
              )}
            </div>

            {/* Upward-Pointing Center Element Triangle */}
            <div className="rc-triangle-slot" title={`Element: ${ELEMENT_META[displayElement].label}`}>
              <svg className="rc-triangle-svg" viewBox="0 0 64 44" preserveAspectRatio="none" aria-hidden="true">
                <polygon
                  points="32,2 62,43 2,43"
                  fill={ELEMENT_META[displayElement].fillColor}
                  stroke="#191511"
                  strokeWidth="2.4"
                  strokeLinejoin="miter"
                />
                <polygon
                  points="32,7 56,40 8,40"
                  fill="none"
                  stroke={displayElement === 'metal' || displayElement === 'earth' ? 'rgba(25, 21, 17, 0.25)' : 'rgba(251, 246, 234, 0.42)'}
                  strokeWidth="1"
                />
              </svg>
              <div className="rc-triangle-sigil" style={{ color: ELEMENT_META[displayElement].textColor }}>
                <ElementSigil
                  element={displayElement}
                  size={scale === 'board' ? 11 : scale === 'inspect' ? 22 : scale === 'hand' ? 13 : 16}
                />
              </div>
            </div>

            <div className={`rc-mid-stat rc-mid-fort ${fortClass}`} title={card.type === 'spirit' ? 'Fortitude' : 'Element'}>
              {card.type === 'spirit' ? (
                <>
                  <span className="rc-stat-num">{liveFort}</span>
                  {scale !== 'board' && <span className="rc-stat-sub">FORT</span>}
                </>
              ) : (
                <span className="rc-mid-type" style={{ color: elColor }}>
                  {ELEMENT_META[displayElement].label.toUpperCase()}
                </span>
              )}
            </div>
          </div>

          {/* Rules & Quote Box */}
          <div className="rc-body">
            {card.keywords.length > 0 && (
              <div className="rcard-keywords">
                {card.keywords.slice(0, scale === 'board' ? 2 : 5).map((kw, i) => (
                  <span
                    key={`${kw.id}-${i}`}
                    className="rcard-kw-chip"
                    title={`${kw.id}${kw.value !== undefined ? ` ${kw.value}` : ''}: ${KEYWORD_GLOSSARY[kw.id]?.summary ?? ''}`}
                  >
                    {kw.id}
                    {kw.value !== undefined ? ` ${kw.value}` : ''}
                  </span>
                ))}
              </div>
            )}
            {card.effectText && <div className="rcard-effect">{card.effectText}</div>}
            {card.quote && (
              <div className="rcard-quote">
                &ldquo;{card.quote}&rdquo;
                {card.quoteAuthor ? ` - ${card.quoteAuthor}` : ''}
              </div>
            )}
          </div>

          {/* Bottom Dashed-Line Lore Bar */}
          <div className="rc-footer" title={card.lore.join(', ')}>
            <span className="rc-lore-text">{card.lore.join(', ') || card.type}</span>
            {(card.isPlaytestSupplement || card.isCustom) && scale !== 'board' && scale !== 'print' && (
              <span className="rc-tag-note">{card.isCustom ? 'custom' : 'playtest'}</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // GRIMOIRE ("ENGRAVED") LAYOUT: original double-ruled design
  // =========================================================================
  return (
    <div
      className={`rcard-wrap ${onClick ? 'interactive' : ''} ${selected ? 'selected' : ''} ${
        playable ? 'playable' : ''
      } ${targetable ? 'targetable' : ''} ${className}`}
      style={{ '--card-w': SCALE_WIDTH[scale] } as React.CSSProperties}
      onClick={onClick}
      onContextMenu={handleContextMenu}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      data-card-id={card.id}
      data-instance-id={instance?.instanceId}
      title={scale === 'board' || scale === 'hand' ? undefined : onInspect ? `${card.name} (Right-click to inspect)` : card.name}
    >
      <div
        className={`rcard scale-${scale} ${enablePrismGlaze ? '' : 'no-prism'}`}
        data-element={displayElement}
        data-type={card.type}
        data-level={card.level}
        style={
          allowTilt && (tilt.rx !== 0 || tilt.ry !== 0)
            ? { transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(-4px)` }
            : undefined
        }
      >
        <div className="rcard-inner">
          <span className="rcard-corner tl" />
          <span className="rcard-corner tr" />
          <span className="rcard-corner bl" />
          <span className="rcard-corner br" />

          {/* Header */}
          <div className="rcard-header">
            <div className="rcard-title-col">
              <div className="rcard-name">{card.name}</div>
              <div className="rcard-level-row">
                <span className="rcard-lv-tag">
                  LV.{displayLevel}
                  {displayLevel !== card.level ? ` (${card.level})` : ''}
                </span>
                <span className="rcard-lv-pips" aria-hidden="true">
                  {'✦'.repeat(Math.max(0, Math.min(5, displayLevel)))}
                </span>
                <span className="rcard-type-pill">{card.type}</span>
              </div>
            </div>
            <div className="rcard-el-seal" title={`Element: ${displayElement}`}>
              <ElementSigil element={displayElement} size={scale === 'board' ? 14 : scale === 'inspect' ? 26 : 18} />
            </div>
          </div>

          {/* Art Frame: custom art or clean "placeholder" */}
          <div className="rcard-art-frame">{artContent}</div>

          {/* Keywords, Rules & Quote */}
          <div className="rcard-body">
            {card.keywords.length > 0 && (
              <div className="rcard-keywords">
                {card.keywords.slice(0, scale === 'board' ? 2 : 5).map((kw, i) => (
                  <span
                    key={`${kw.id}-${i}`}
                    className="rcard-kw-chip"
                    title={`${kw.id}${kw.value !== undefined ? ` ${kw.value}` : ''}: ${KEYWORD_GLOSSARY[kw.id]?.summary ?? ''}`}
                  >
                    {kw.id}
                    {kw.value !== undefined ? ` ${kw.value}` : ''}
                  </span>
                ))}
              </div>
            )}

            {card.effectText && <div className="rcard-effect">{card.effectText}</div>}

            {card.quote && (
              <div className="rcard-quote">
                &ldquo;{card.quote}&rdquo;
                {card.quoteAuthor ? ` - ${card.quoteAuthor}` : ''}
              </div>
            )}
          </div>

          {/* Footer: Stats & Lore */}
          <div className="rcard-footer">
            {card.type === 'spirit' && (
              <span className={`rcard-stat rcard-stat-atk ${atkClass}`} title="Attack">
                <span className="rcard-stat-label">⚔</span>
                {liveAtk}
              </span>
            )}

            <div className="rcard-lore" title={card.lore.join(', ')}>
              {card.lore.join(' · ') || card.type}
            </div>

            {card.type === 'spirit' && (
              <span className={`rcard-stat rcard-stat-fort ${fortClass}`} title="Fortitude">
                <span className="rcard-stat-label">🛡</span>
                {liveFort}
              </span>
            )}
          </div>

          {(card.isPlaytestSupplement || card.isCustom) && scale !== 'board' && scale !== 'print' && (
            <span className="rcard-playtest-ribbon">
              {card.isCustom ? 'custom' : 'playtest'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export const CardBack: React.FC<{
  scale?: CardScale;
  styleVariant?: CardVisualStyle;
  label?: string;
  counters?: Record<string, number>;
  selected?: boolean;
  targetable?: boolean;
  onClick?: (e: React.MouseEvent) => void;
}> = ({ scale = 'board', styleVariant, label, counters, selected, targetable, onClick }) => {
  const storeCardStyle = useGameStore((s) => s.cardStyle);
  const activeStyle: CardVisualStyle = styleVariant ?? storeCardStyle;
  const revenge = counters?.revenge ?? 0;

  // Official ("classic") hand-inked watercolor "RD" card back matching the physical prototype!
  if (activeStyle === 'classic') {
    return (
      <div
        className={`rcard-wrap ${onClick ? 'interactive' : ''} ${selected ? 'selected' : ''} ${
          targetable ? 'targetable' : ''
        }`}
        style={{ '--card-w': SCALE_WIDTH[scale] } as React.CSSProperties}
        onClick={onClick}
      >
        <div className={`rcard rcard-back-classic scale-${scale}`}>
          <div className="rcard-back-classic-inner">
            {revenge > 0 && (
              <div className="rcard-status-strip">
                <span className="rcard-stamp rcard-stamp-revenge">REV ×{revenge}</span>
              </div>
            )}
            <svg
              viewBox="0 0 100 140"
              className="rcard-back-rd-svg"
              aria-label="Ritual Duel Card Back"
            >
              <defs>
                <radialGradient id="rd-wash" cx="50%" cy="48%" r="62%">
                  <stop offset="0%" stopColor="#d9a8b2" stopOpacity="0.9" />
                  <stop offset="60%" stopColor="#c78c9a" stopOpacity="0.88" />
                  <stop offset="100%" stopColor="#e8c8ce" stopOpacity="0.95" />
                </radialGradient>
                <linearGradient id="rd-purple" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#b082c9" />
                  <stop offset="50%" stopColor="#9d6cb8" />
                  <stop offset="100%" stopColor="#8959a6" />
                </linearGradient>
                <linearGradient id="rd-blue" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#a9b5dc" />
                  <stop offset="100%" stopColor="#8695c7" />
                </linearGradient>
              </defs>

              {/* Soft rose-mauve watercolor wash paper background */}
              <rect x="4" y="4" width="92" height="132" rx="2" fill="url(#rd-wash)" stroke="#4c3540" strokeWidth="1.2" opacity="0.95" />
              {/* Subtle watercolor pigment mottling */}
              <ellipse cx="32" cy="96" rx="22" ry="26" fill="#9c6677" opacity="0.16" />
              <ellipse cx="72" cy="40" rx="20" ry="24" fill="#b87e8f" opacity="0.14" />

              {/* Outer hand-inked Purple "R" */}
              <path
                d="M 16 14 L 58 15 C 79 16 86 30 85 48 C 84 63 75 73 61 76 L 88 127 L 69 127 L 45 79 L 33 79 L 32 127 L 15 127 Z"
                fill="url(#rd-purple)"
                stroke="#35203b"
                strokeWidth="2.4"
                strokeLinejoin="round"
                strokeLinecap="round"
              />

              {/* Nested Periwinkle-Blue "D" inside the upper counter of the R */}
              <path
                d="M 31 24 L 53 25 C 67 26 73 35 72 47 C 71 58 65 65 52 66 L 31 66 Z"
                fill="url(#rd-blue)"
                stroke="#2c2438"
                strokeWidth="2.3"
                strokeLinejoin="round"
              />
              {/* Inner cutout of the "D" revealing rose wash */}
              <path
                d="M 41 34 L 51 34 C 58 35 61 40 60 46 C 59 53 56 56 50 57 L 41 57 Z"
                fill="url(#rd-wash)"
                stroke="#2c2438"
                strokeWidth="2.1"
                strokeLinejoin="round"
              />
            </svg>
            {label && label !== 'RITUAL DUEL' && (
              <div className="rcard-back-classic-label">{label}</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rcard-wrap ${onClick ? 'interactive' : ''} ${selected ? 'selected' : ''} ${
        targetable ? 'targetable' : ''
      }`}
      style={{ '--card-w': SCALE_WIDTH[scale] } as React.CSSProperties}
      onClick={onClick}
    >
      <div className={`rcard rcard-back scale-${scale}`}>
        <div className="rcard-back-inner">
          {revenge > 0 && (
            <div className="rcard-status-strip">
              <span className="rcard-stamp rcard-stamp-revenge">REV ×{revenge}</span>
            </div>
          )}
          <svg
            width={scale === 'board' ? 54 : 84}
            height={scale === 'board' ? 54 : 84}
            viewBox="0 0 100 100"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="50" cy="50" r="42" stroke="#e9d9b8" strokeWidth="1.8" opacity="0.85" />
            <circle cx="50" cy="50" r="36" stroke="#e9d9b8" strokeWidth="0.9" strokeDasharray="3 3" opacity="0.55" />
            <polygon
              points="50,10 61.8,44 97,44 68.5,64 79.4,96 50,76 20.6,96 31.5,64 3,44 38.2,44"
              stroke="#d9b97a"
              strokeWidth="1.6"
              fill="rgba(217, 185, 122, 0.08)"
            />
            <circle cx="50" cy="54" r="11" stroke="#e9d9b8" strokeWidth="1.4" fill="#211a14" />
            <circle cx="50" cy="54" r="3" fill="#d9b97a" />
          </svg>
          <div className="rcard-back-title">{label ?? 'RITUAL DUEL'}</div>
        </div>
      </div>
    </div>
  );
};
