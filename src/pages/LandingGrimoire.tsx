import React, { useState } from 'react';
import { BookOpen, Bot, Hammer, Layers, Settings, Swords, Users } from 'lucide-react';
import { MARGIN_NOTES } from '../data/marginNotes';
import { CpuDifficulty } from '../engine/cpuAi';
import { useGameStore } from '../store/gameStore';
import { WizardEyeDoodle, WizardMushroomDoodle } from '../components/ink/InkFilters';

export const LandingGrimoire: React.FC = () => {
  const {
    playerName,
    setPlayerName,
    decks,
    selectedDeckId,
    setSelectedDeckId,
    hostOnlineRoom,
    joinOnlineRoom,
    startLocalMatch,
    startCpuMatch,
    cpuDifficulty,
    setCpuDifficulty,
    setRoute,
    settings,
    setSettingsOpen,
  } = useGameStore();

  const [joinCode, setJoinCode] = useState('');
  const [p2DeckId, setP2DeckId] = useState(decks[1]?.id ?? decks[0]?.id ?? '');
  const [noteIdx, setNoteIdx] = useState(() => Math.floor(Math.random() * MARGIN_NOTES.length));

  const nextNote = () => setNoteIdx((i) => (i + 1) % MARGIN_NOTES.length);
  const currentNote = MARGIN_NOTES[noteIdx];

  return (
    <div
      style={{
        minHeight: '100vh',
        padding: 'clamp(1rem, 3vw, 2.5rem) 1rem',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <div
        className="parchment-sheet"
        style={{
          maxWidth: 880,
          width: '100%',
          padding: 'clamp(1.25rem, 3.5vw, 2.5rem)',
          overflow: 'hidden',
        }}
      >
        {/* Subtle optional tea stain only when Wizard Flavor is enabled */}
        {settings.showWizardFlavor && (
          <div className="tea-stain" style={{ width: 120, height: 120, top: -36, right: -28 }} />
        )}

        {/* Top Bar: Minimalist Title + Settings button */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '1rem',
            borderBottom: '2.5px double var(--ink-black)',
            paddingBottom: '0.9rem',
          }}
        >
          <div>
            <h1
              style={{
                fontSize: 'clamp(2.1rem, 4.8vw, 3.2rem)',
                lineHeight: 1.02,
                letterSpacing: '0.07em',
              }}
            >
              RITUAL DUEL
            </h1>
            <p style={{ margin: '0.35rem 0 0', fontSize: '1.05rem', color: 'var(--ink-sepia)' }}>
              A Five Elements pentagram card game.
            </p>
          </div>

          <button
            className="ink-btn"
            onClick={() => setSettingsOpen(true)}
            style={{ padding: '0.45rem 0.85rem', fontSize: '0.88rem', flexShrink: 0 }}
          >
            <Settings size={15} /> Settings
          </button>
        </div>

        {/* Clean Player Name & Deck Bar */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.85rem',
            marginTop: '1.25rem',
            padding: '0.85rem 1rem',
            background: 'rgba(255, 250, 238, 0.65)',
            border: '1.5px solid var(--ink-hairline)',
            borderRadius: 4,
          }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.88rem' }}>
            <strong style={{ fontFamily: 'var(--font-display)' }}>DUELIST NAME</strong>
            <input
              className="ink-input"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="Wandering Hermit"
              maxLength={28}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.88rem' }}>
            <strong style={{ fontFamily: 'var(--font-display)' }}>ACTIVE DECK</strong>
            <select
              className="ink-input"
              value={selectedDeckId}
              onChange={(e) => setSelectedDeckId(e.target.value)}
            >
              {decks.map((d) => {
                const count = Object.values(d.cards).reduce((a, b) => a + b, 0);
                return (
                  <option key={d.id} value={d.id}>
                    {d.name} ({count})
                  </option>
                );
              })}
            </select>
          </label>
        </div>

        {/* Primary Play Modes (2 clean cards) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))',
            gap: '1rem',
            marginTop: '1.15rem',
          }}
        >
          {/* Online Multiplayer */}
          <div
            style={{
              padding: '1.15rem',
              background: 'rgba(255, 250, 238, 0.78)',
              border: '1.75px solid var(--ink-black)',
              borderRadius: 4,
              display: 'flex',
              flexDirection: 'column',
              gap: '0.7rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} color="var(--wax-crimson)" />
              <h2 style={{ fontSize: '1.22rem' }}>Online Duel</h2>
            </div>
            <p style={{ margin: 0, fontSize: '0.94rem', color: 'var(--ink-sepia)' }}>
              Connect two devices directly with a room code or QR link.
            </p>
            <button className="ink-btn ink-btn-crimson" onClick={hostOnlineRoom}>
              Host Room
            </button>
            <div style={{ display: 'flex', gap: '0.45rem' }}>
              <input
                className="ink-input"
                style={{ flex: 1, minWidth: 0, textTransform: 'uppercase' }}
                placeholder="Code (MOSS-4821)"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && joinCode.trim()) joinOnlineRoom(joinCode);
                }}
              />
              <button
                className="ink-btn ink-btn-primary"
                disabled={!joinCode.trim()}
                onClick={() => joinOnlineRoom(joinCode)}
              >
                Join
              </button>
            </div>
          </div>

          {/* Local, Solo vs CPU & Practice */}
          <div
            style={{
              padding: '1.15rem',
              background: 'rgba(255, 250, 238, 0.78)',
              border: '1.75px solid var(--ink-black)',
              borderRadius: 4,
              display: 'flex',
              flexDirection: 'column',
              gap: '0.65rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Swords size={18} color="var(--el-wood)" />
              <h2 style={{ fontSize: '1.22rem' }}>Solo &amp; Local</h2>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.5rem' }}>
              <label style={{ fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-sepia)' }}>
                  OPPONENT DECK
                </span>
                <select
                  className="ink-input"
                  style={{ fontSize: '0.88rem', width: '100%', minWidth: 0, textOverflow: 'ellipsis' }}
                  value={p2DeckId}
                  onChange={(e) => setP2DeckId(e.target.value)}
                >
                  {decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-sepia)' }}>
                  CPU STYLE
                </span>
                <select
                  className="ink-input"
                  style={{ fontSize: '0.88rem', width: '100%', minWidth: 0, textOverflow: 'ellipsis' }}
                  value={cpuDifficulty}
                  onChange={(e) => setCpuDifficulty(e.target.value as CpuDifficulty)}
                >
                  <option value="casual">Tipsy Hermit (Casual)</option>
                  <option value="tactical">Woods Archmage (Tactical)</option>
                </select>
              </label>
            </div>

            <button
              className="ink-btn ink-btn-primary"
              onClick={() => startCpuMatch(selectedDeckId, p2DeckId, cpuDifficulty)}
            >
              <Bot size={16} /> Play Solo vs. CPU
            </button>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                className="ink-btn"
                style={{ flex: 1, fontSize: '0.88rem' }}
                onClick={() => startLocalMatch('hotseat', selectedDeckId, p2DeckId)}
              >
                Hotseat (2P)
              </button>
              <button
                className="ink-btn ink-btn-ghost"
                style={{ flex: 1, fontSize: '0.88rem' }}
                onClick={() => startLocalMatch('solo', selectedDeckId, p2DeckId)}
              >
                Sandbox
              </button>
            </div>
          </div>
        </div>

        {/* Clean Tool Links Row */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '0.75rem',
            marginTop: '1rem',
          }}
        >
          <button className="ink-btn" onClick={() => setRoute('decks')}>
            <Layers size={16} /> Deck Builder
          </button>
          <button className="ink-btn" onClick={() => setRoute('forge')}>
            <Hammer size={16} /> Card Forge
          </button>
          <button className="ink-btn" onClick={() => setRoute('rulebook')}>
            <BookOpen size={16} /> Rulebook
          </button>
        </div>

        {/* Optional subtle flavor footer (toggleable in Settings; click to cycle notes) */}
        {settings.showWizardFlavor && (
          <div
            style={{
              marginTop: '1.35rem',
              paddingTop: '0.75rem',
              borderTop: '1px dashed var(--ink-hairline)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              onClick={nextNote}
              title="Click for another margin note"
              className="marginalia"
              style={{
                flex: '1 1 260px',
                textAlign: 'left',
                border: 'none',
                background: 'transparent',
                padding: 0,
                cursor: 'pointer',
                fontSize: '1.02rem',
              }}
            >
              Margin note ({noteIdx + 1}/{MARGIN_NOTES.length}): &ldquo;{currentNote.text}&rdquo;{' '}
              <span style={{ opacity: 0.55, fontSize: '0.85rem' }}>↻</span>
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <WizardMushroomDoodle size={34} />
              <WizardEyeDoodle size={36} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
