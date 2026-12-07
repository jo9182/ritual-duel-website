import React, { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { KEYWORD_LIST } from '../data/keywords';
import { useGameStore } from '../store/gameStore';
import { WuXingWheel } from '../components/ink/WuXingWheel';

export const RulebookPage: React.FC = () => {
  const { setRoute } = useGameStore();
  const [kwSearch, setKwSearch] = useState('');

  const filteredKw = KEYWORD_LIST.filter(
    (k) =>
      k.label.toLowerCase().includes(kwSearch.toLowerCase()) ||
      k.summary.toLowerCase().includes(kwSearch.toLowerCase())
  );

  return (
    <div style={{ minHeight: '100vh', padding: '1.25rem 1rem 3rem', display: 'flex', justifyContent: 'center' }}>
      <div className="parchment-sheet" style={{ maxWidth: 980, width: '100%', padding: 'clamp(1.25rem, 3vw, 2.25rem)' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '3px double var(--ink-black)',
            paddingBottom: '0.75rem',
            marginBottom: '1.25rem',
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button className="ink-btn ink-btn-ghost" onClick={() => setRoute('home')}>
              <ArrowLeft size={16} /> Back
            </button>
            <h1 style={{ fontSize: '2rem' }}>The Woods Wizard&apos;s Rulebook</h1>
          </div>
          <span className="marginalia">Canonical Ritual Duel Rules Reference</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.5rem' }}>
          {/* Left Column: Core Rules */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <section>
              <h2 style={{ fontSize: '1.35rem', borderBottom: '1px solid var(--ink-hairline)', paddingBottom: 4 }}>
                1. The Play Field &amp; Turn Layout
              </h2>
              <p>
                Five <strong>Ritual Zones</strong> surround a center <strong>Summon Zone</strong> in the style of a
                pentagram, with a <strong>Land Zone</strong> in the upper corner. Your <strong>Deck</strong> sits on
                the right with the <strong>Cemetery</strong> directly above it, and the <strong>Abyss</strong> waits
                on the left.
              </p>
              <div
                style={{
                  padding: '0.6rem 0.85rem',
                  background: 'rgba(255, 250, 238, 0.72)',
                  border: '1.5px solid var(--ink-iron)',
                  fontFamily: 'var(--font-display)',
                  textAlign: 'center',
                  letterSpacing: '0.04em',
                }}
              >
                Draw → Restoration → Lay → Combat → End
              </div>
              <ul>
                <li><strong>Draw Phase:</strong> Draw 1 card. (Drawing from an empty deck loses!)</li>
                <li><strong>Restoration Phase:</strong> Restore your Spirits&apos; Fortitude to full (except <em>Unhealable</em>; <em>Healing</em> restores on every player&apos;s Restoration phase).</li>
                <li><strong>Lay Phase:</strong> Once per turn each: <strong>Set Action</strong> (set face-down or play face-up to Ritual Zone), <strong>Shift</strong> (move/swap between Ritual &amp; Summon), <strong>Summon Action</strong> (Spirit from hand to Summon Zone), and <strong>Land Action</strong>. You may also activate/summon any number of already-set cards in your Ritual Zone.</li>
                <li><strong>Combat Phase:</strong> Attack once with your Summoned Spirit. (Locked until every player has had a Draw phase.)</li>
                <li><strong>End Phase:</strong> If your Summoned Spirit&apos;s level exceeds your <strong>Ritual Level</strong> (total cards in your 5 Ritual Zones), send it to the <strong>Abyss</strong>.</li>
              </ul>
            </section>

            <section>
              <h2 style={{ fontSize: '1.35rem', borderBottom: '1px solid var(--ink-hairline)', paddingBottom: 4 }}>
                2. Laying Down Cards &amp; Fatigue
              </h2>
              <ul>
                <li><strong>Ritual Level:</strong> Equal to the total count of cards (face-up or face-down) in your Ritual Zones. A card can only be activated/summoned if <code>Ritual Level ≥ Card Level</code>.</li>
                <li><strong>Set Cards:</strong> Placed face-down in a Ritual Zone. Cannot be activated on the same turn they are set.</li>
                <li><strong>Fatigue:</strong> A Spirit gains Fatigue on the turn it enters the field (except via <em>Transform</em>) and cannot declare an attack that turn.</li>
                <li><strong>Action Cards:</strong> Require a face-up card in your Ritual or Summon Zone matching the Action card&apos;s element or the generative element of your Summoned Spirit. Destroyed after resolving.</li>
              </ul>
            </section>

            <section>
              <h2 style={{ fontSize: '1.35rem', borderBottom: '1px solid var(--ink-hairline)', paddingBottom: 4 }}>
                3. Combat, Overflow &amp; Winning
              </h2>
              <ul>
                <li>Only your <strong>Summoned Spirit</strong> may attack (once per turn). Target any opposing field card except Lands (unless <em>Landbreaker</em>).</li>
                <li>You <strong>cannot</strong> attack an opponent&apos;s Fortitude directly when their Summon Zone is empty.</li>
                <li>Attacking a face-down set card immediately destroys it (triggering any <strong>Trap</strong>!).</li>
                <li>Blocking requires the <strong>Blocker</strong> keyword (or a card effect like <em>Varney</em>).</li>
                <li><strong>Overflow Damage:</strong> When a Spirit in the Summon Zone is destroyed (or is <em>Immortal</em> at 0 Fortitude), excess attack damage rolls over to its controller&apos;s Fortitude.</li>
                <li><strong>Winning:</strong> Start at <strong>20 Fortitude</strong>. Hit 0, deck out, or leave mid-game and you lose. If all players hit 0 simultaneously, you must unanimously agree on a winner—or everyone loses!</li>
              </ul>
            </section>
          </div>

          {/* Right Column: Interactive Wu Xing Wheel & Deckbuilding */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <section
              style={{
                padding: '1rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '2px solid var(--ink-iron)',
                borderRadius: 4,
              }}
            >
              <h2 style={{ fontSize: '1.35rem', textAlign: 'center', marginBottom: 4 }}>
                4. The Five Elements (Wu Xing)
              </h2>
              <p className="marginalia" style={{ textAlign: 'center', margin: '0 0 0.75rem' }}>
                Click any element to inspect its Regenerative (+Level) and Degenerative (−Level) links!
              </p>
              <WuXingWheel />
            </section>

            <section>
              <h2 style={{ fontSize: '1.35rem', borderBottom: '1px solid var(--ink-hairline)', paddingBottom: 4 }}>
                5. Deckbuilding &amp; Stat Scale
              </h2>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  marginTop: '0.6rem',
                  fontSize: '0.95rem',
                }}
              >
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--ink-black)', fontFamily: 'var(--font-display)' }}>
                    <th style={{ textAlign: 'left', padding: 5 }}>Level</th>
                    <th style={{ textAlign: 'center', padding: 5 }}>Max Copies</th>
                    <th style={{ textAlign: 'right', padding: 5 }}>Max ATK / FORT Guide</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Lv. 1', 5, '3 / 2'],
                    ['Lv. 2', 4, '6 / 4'],
                    ['Lv. 3', 3, '10 / 6'],
                    ['Lv. 4', 2, '15 / 8'],
                    ['Lv. 5', 1, '>15 / 15'],
                  ].map(([lv, copies, guide]) => (
                    <tr key={String(lv)} style={{ borderBottom: '1px dotted var(--ink-hairline)' }}>
                      <td style={{ padding: 5, fontWeight: 700 }}>{lv}</td>
                      <td style={{ padding: 5, textAlign: 'center' }}>{copies}</td>
                      <td style={{ padding: 5, textAlign: 'right' }}>{guide}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="marginalia" style={{ marginTop: 8 }}>
                Applies to Spirits, Magic, and leveled Traps alike. Recommended minimum deck size: 30 cards.
              </p>
            </section>
          </div>
        </div>

        {/* Full Keyword Glossary */}
        <section style={{ marginTop: '1.75rem' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              borderBottom: '2px solid var(--ink-black)',
              paddingBottom: 6,
              marginBottom: '0.9rem',
            }}
          >
            <h2 style={{ fontSize: '1.45rem' }}>Keyword Glossary ({KEYWORD_LIST.length})</h2>
            <input
              className="ink-input"
              placeholder="Filter keywords..."
              value={kwSearch}
              onChange={(e) => setKwSearch(e.target.value)}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
              gap: '0.75rem',
            }}
          >
            {filteredKw.map((kw) => (
              <div
                key={kw.id}
                style={{
                  padding: '0.65rem 0.8rem',
                  background: 'rgba(255, 250, 238, 0.72)',
                  border: '1px solid var(--ink-hairline)',
                  borderLeft: '3px solid var(--ink-black)',
                  borderRadius: 3,
                }}
              >
                <div style={{ fontFamily: 'var(--font-display)', fontSize: '1rem', marginBottom: 2 }}>
                  {kw.label}
                </div>
                <div style={{ fontSize: '0.92rem', color: 'var(--ink-iron)' }}>{kw.summary}</div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
