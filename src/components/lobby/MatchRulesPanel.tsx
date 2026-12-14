import React from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import {
  DamageBleedMode,
  DirectAttackMode,
  MatchRules,
  summarizeCustomRules,
} from '../../engine/state';

interface MatchRulesPanelProps {
  rules: MatchRules;
  editable: boolean;
  onChange?: (patch: Partial<MatchRules>) => void;
  onReset?: () => void;
  compact?: boolean;
}

export const MatchRulesPanel: React.FC<MatchRulesPanelProps> = ({
  rules,
  editable,
  onChange,
  onReset,
  compact = false,
}) => {
  const customTags = summarizeCustomRules(rules);

  return (
    <div
      style={{
        padding: compact ? '0.65rem 0.8rem' : '0.85rem 1rem',
        background: 'rgba(255, 250, 238, 0.72)',
        border: '1.5px solid var(--ink-iron)',
        borderRadius: 4,
        display: 'flex',
        flexDirection: 'column',
        gap: '0.6rem',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <SlidersHorizontal size={15} color="var(--wax-crimson)" />
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.86rem' }}>
            MATCH RULES {editable ? '(HOST TOGGLES)' : '(SET BY HOST)'}
          </strong>
          {customTags.length === 0 ? (
            <span className="marginalia" style={{ fontSize: '0.78rem' }}>
              Standard Rules
            </span>
          ) : (
            <span
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: '0.7rem',
                padding: '1px 6px',
                borderRadius: 3,
                background: 'var(--wax-crimson)',
                color: '#fff',
              }}
            >
              {customTags.length} Custom
            </span>
          )}
        </div>

        {editable && customTags.length > 0 && onReset && (
          <button
            type="button"
            className="ink-btn ink-btn-ghost"
            style={{ fontSize: '0.72rem', padding: '2px 7px' }}
            onClick={onReset}
            title="Restore standard Ritual Duel rules"
          >
            <RotateCcw size={12} /> Reset Standard
          </button>
        )}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: '0.55rem',
        }}
      >
        {/* Damage Bleed / Overflow */}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: '0.8rem' }}>
          <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-sepia)' }}>
            DAMAGE BLEED (OVERFLOW)
          </span>
          <select
            className="ink-input"
            style={{ fontSize: '0.82rem', padding: '0.28rem 0.45rem' }}
            value={rules.damageBleed}
            disabled={!editable}
            onChange={(e) => onChange?.({ damageBleed: e.target.value as DamageBleedMode })}
          >
            <option value="all-faceup">All Face-Up Spirits (Standard)</option>
            <option value="summon-only">Summon Zone Only</option>
            <option value="none">No Bleed Damage</option>
          </select>
        </label>

        {/* Direct Attacks */}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: '0.8rem' }}>
          <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-sepia)' }}>
            DIRECT ATTACKS
          </span>
          <select
            className="ink-input"
            style={{ fontSize: '0.82rem', padding: '0.28rem 0.45rem' }}
            value={rules.directAttack}
            disabled={!editable}
            onChange={(e) => onChange?.({ directAttack: e.target.value as DirectAttackMode })}
          >
            <option value="off">Off (Field Only, Standard)</option>
            <option value="empty-board">When Opponent Field is Empty</option>
            <option value="always">Always Allowed</option>
          </select>
        </label>

        {/* Starting Fortitude */}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: '0.8rem' }}>
          <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-sepia)' }}>
            STARTING FORTITUDE
          </span>
          <select
            className="ink-input"
            style={{ fontSize: '0.82rem', padding: '0.28rem 0.45rem' }}
            value={rules.startingFortitude}
            disabled={!editable}
            onChange={(e) =>
              onChange?.({ startingFortitude: Number(e.target.value) as 15 | 20 | 30 })
            }
          >
            <option value={15}>15 HP (Blitz)</option>
            <option value={20}>20 HP (Standard)</option>
            <option value={30}>30 HP (Long Duel)</option>
          </select>
        </label>
      </div>

      {/* Boolean toggles row */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.9rem', fontSize: '0.82rem' }}>
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            cursor: editable ? 'pointer' : 'default',
          }}
        >
          <input
            type="checkbox"
            checked={rules.summoningFatigue}
            disabled={!editable}
            onChange={(e) => onChange?.({ summoningFatigue: e.target.checked })}
          />
          <span>
            <strong>Summoning Fatigue</strong> (cannot attack turn summoned)
          </span>
        </label>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            cursor: editable ? 'pointer' : 'default',
          }}
        >
          <input
            type="checkbox"
            checked={rules.roundOneCombatLock}
            disabled={!editable}
            onChange={(e) => onChange?.({ roundOneCombatLock: e.target.checked })}
          />
          <span>
            <strong>Round 1 Combat Lock</strong> (no attacks on Turn 1)
          </span>
        </label>
      </div>
    </div>
  );
};
