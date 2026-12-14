import React, { useEffect, useState } from 'react';
import { BookOpen, Bot, Eye, Globe, GraduationCap, Hammer, Layers, RefreshCw, Settings, SlidersHorizontal, Swords, Trophy, Users, Zap } from 'lucide-react';
import { MARGIN_NOTES } from '../data/marginNotes';
import { CpuDifficulty } from '../engine/cpuAi';
import { formatLabel, GameFormat, summarizeCustomRules } from '../engine/state';
import { useGameStore } from '../store/gameStore';
import { WizardEyeDoodle, WizardMushroomDoodle } from '../components/ink/InkFilters';
import { MatchRulesPanel } from '../components/lobby/MatchRulesPanel';

export const LandingGrimoire: React.FC = () => {
  const {
    playerName,
    setPlayerName,
    decks,
    selectedDeckId,
    setSelectedDeckId,
    hostOnlineRoom,
    joinOnlineRoom,
    spectateOnlineRoom,
    quickMatchOnline,
    publicRooms,
    loadingPublicRooms,
    refreshPublicRooms,
    startLocalMatch,
    startCpuMatch,
    startTutorialMatch,
    start2v2LocalMatch,
    start2v2CpuMatch,
    startFfaLocalMatch,
    startFfaCpuMatch,
    cpuDifficulty,
    setCpuDifficulty,
    matchRules,
    setMatchRules,
    resetMatchRules,
    setRoute,
    settings,
    setSettingsOpen,
  } = useGameStore();

  const [joinCode, setJoinCode] = useState('');
  const [p2DeckId, setP2DeckId] = useState(decks[1]?.id ?? decks[0]?.id ?? '');
  const [allyDeckId, setAllyDeckId] = useState(decks[0]?.id ?? '');
  const [localFormat, setLocalFormat] = useState<GameFormat>('1v1');
  const [onlineHostFormat, setOnlineHostFormat] = useState<GameFormat>('1v1');
  const [showPublicBrowser, setShowPublicBrowser] = useState(false);
  const [showMatchRules, setShowMatchRules] = useState(false);
  const [noteIdx, setNoteIdx] = useState(() => Math.floor(Math.random() * MARGIN_NOTES.length));
  const activeCustomRuleTags = summarizeCustomRules(matchRules);

  useEffect(() => {
    if (!showPublicBrowser) return;
    refreshPublicRooms();
    const id = setInterval(() => {
      refreshPublicRooms();
    }, 8000);
    return () => clearInterval(id);
  }, [showPublicBrowser, refreshPublicRooms]);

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
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={18} color="var(--wax-crimson)" />
                <h2 style={{ fontSize: '1.22rem' }}>Online Duel</h2>
              </div>
              <div style={{ display: 'inline-flex', border: '1.5px solid var(--ink-black)', borderRadius: 4, overflow: 'hidden', flexWrap: 'wrap' }}>
                {(['1v1', '2v2', 'ffa3', 'ffa4'] as GameFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setOnlineHostFormat(fmt)}
                    style={{
                      padding: '2px 7px',
                      fontSize: '0.72rem',
                      fontFamily: 'var(--font-display)',
                      border: 'none',
                      cursor: 'pointer',
                      background:
                        onlineHostFormat === fmt
                          ? fmt === '1v1'
                            ? 'var(--ink-black)'
                            : 'var(--wax-crimson)'
                          : 'transparent',
                      color: onlineHostFormat === fmt ? 'var(--paper-cream)' : 'var(--ink-black)',
                    }}
                  >
                    {fmt === '1v1' ? '1v1' : fmt === '2v2' ? '⬡ 2v2' : fmt === 'ffa3' ? '1v1v1' : '1v1v1v1'}
                  </button>
                ))}
              </div>
            </div>
            <p style={{ margin: 0, fontSize: '0.92rem', color: 'var(--ink-sepia)' }}>
              {onlineHostFormat === '2v2'
                ? 'Host a 2-4 player Shared Hexagram room (fill open seats with CPUs for Co-op, with private Team Chat).'
                : onlineHostFormat === 'ffa3' || onlineHostFormat === 'ffa4'
                  ? `Host a ${onlineHostFormat === 'ffa4' ? '4' : '3'}-player Free-For-All room (last wizard standing; open seats can be filled with CPUs).`
                  : 'Connect two devices directly with a room code or QR link.'}
            </p>
            <div style={{ display: 'flex', gap: '0.45rem' }}>
              <button
                className="ink-btn ink-btn-crimson"
                style={{ flex: 1 }}
                onClick={() => hostOnlineRoom(onlineHostFormat, false)}
              >
                {onlineHostFormat === '1v1' ? 'Host Room' : `Host ${formatLabel(onlineHostFormat)}`}
              </button>
              <button
                className="ink-btn ink-btn-primary"
                style={{ flex: 1 }}
                onClick={() => quickMatchOnline(onlineHostFormat)}
                title="Join an open public room or open one for others to join"
              >
                <Zap size={15} /> Quick Match
              </button>
            </div>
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
              <button
                className="ink-btn ink-btn-ghost"
                disabled={!joinCode.trim()}
                onClick={() => spectateOnlineRoom(joinCode)}
                title="Watch this room live as a spectator"
                style={{ padding: '0.45rem 0.65rem' }}
              >
                <Eye size={15} /> Watch
              </button>
            </div>
            <button
              type="button"
              className="ink-btn ink-btn-ghost"
              style={{ fontSize: '0.82rem', padding: '0.32rem 0.65rem' }}
              onClick={() => setShowPublicBrowser((v) => !v)}
            >
              <Globe size={14} /> {showPublicBrowser ? 'Hide Public Rooms' : 'Browse Open Public Rooms'}
            </button>
            {showPublicBrowser && (
              <div
                style={{
                  borderTop: '1px dashed var(--ink-hairline)',
                  paddingTop: '0.5rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.76rem', color: 'var(--ink-sepia)' }}>
                    OPEN PUBLIC CIRCLES ({publicRooms.length})
                  </span>
                  <button
                    type="button"
                    className="ink-btn ink-btn-ghost"
                    style={{ fontSize: '0.72rem', padding: '2px 6px' }}
                    onClick={() => refreshPublicRooms()}
                  >
                    <RefreshCw size={12} /> {loadingPublicRooms ? 'Scanning...' : 'Refresh'}
                  </button>
                </div>
                {publicRooms.length === 0 ? (
                  <div className="marginalia" style={{ fontSize: '0.82rem' }}>
                    No public rooms open right now. Hit <strong>Quick Match</strong> to open one!
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 150, overflowY: 'auto' }}>
                    {publicRooms.map((r) => (
                      <div
                        key={r.roomCode}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '0.35rem 0.5rem',
                          border: '1px solid var(--ink-hairline)',
                          borderRadius: 4,
                          background: 'rgba(255,250,238,0.85)',
                          fontSize: '0.82rem',
                        }}
                      >
                        <div>
                          <strong>{r.hostName}</strong>{' '}
                          {r.inMatch && (
                            <span
                              style={{
                                fontFamily: 'var(--font-display)',
                                fontSize: '0.68rem',
                                padding: '1px 5px',
                                borderRadius: 3,
                                background: 'var(--wax-crimson)',
                                color: '#fff',
                                marginRight: 4,
                              }}
                            >
                              LIVE{r.spectatorCount ? ` · 👁 ${r.spectatorCount}` : ''}
                            </span>
                          )}
                          <span className="marginalia">
                            ({formatLabel(r.format)} · {r.filledSeats}/{r.maxSeats} · {r.roomCode})
                          </span>
                          {summarizeCustomRules(r.rules).length > 0 && (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3 }}>
                              {summarizeCustomRules(r.rules).map((tag) => (
                                <span
                                  key={tag}
                                  style={{
                                    fontFamily: 'var(--font-display)',
                                    fontSize: '0.66rem',
                                    padding: '1px 5px',
                                    borderRadius: 3,
                                    border: '1px solid var(--ink-iron)',
                                    background: 'rgba(139, 30, 30, 0.08)',
                                    color: 'var(--wax-crimson)',
                                  }}
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        {r.inMatch ? (
                          <button
                            className="ink-btn"
                            style={{ fontSize: '0.74rem', padding: '2px 8px' }}
                            onClick={() => spectateOnlineRoom(r.roomCode)}
                          >
                            <Eye size={12} /> Watch
                          </button>
                        ) : (
                          <button
                            className="ink-btn ink-btn-primary"
                            style={{ fontSize: '0.74rem', padding: '2px 8px' }}
                            onClick={() => joinOnlineRoom(r.roomCode)}
                          >
                            Join
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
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
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Swords size={18} color="var(--el-wood)" />
                <h2 style={{ fontSize: '1.22rem' }}>Solo &amp; Local</h2>
              </div>
              <div style={{ display: 'inline-flex', border: '1.5px solid var(--ink-black)', borderRadius: 4, overflow: 'hidden', flexWrap: 'wrap' }}>
                {(['1v1', '2v2', 'ffa3', 'ffa4'] as GameFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setLocalFormat(fmt)}
                    style={{
                      padding: '2px 7px',
                      fontSize: '0.72rem',
                      fontFamily: 'var(--font-display)',
                      border: 'none',
                      cursor: 'pointer',
                      background:
                        localFormat === fmt
                          ? fmt === '1v1'
                            ? 'var(--ink-black)'
                            : 'var(--wax-crimson)'
                          : 'transparent',
                      color: localFormat === fmt ? 'var(--paper-cream)' : 'var(--ink-black)',
                    }}
                  >
                    {fmt === '1v1' ? '1v1' : fmt === '2v2' ? '⬡ 2v2' : fmt === 'ffa3' ? '1v1v1' : '1v1v1v1'}
                  </button>
                ))}
              </div>
            </div>

            {localFormat === '2v2' && (
              <div className="marginalia" style={{ fontSize: '0.82rem', color: 'var(--ink-sepia)' }}>
                Shared 6-point Hexagram (3 Ritual + 1 Summon per ally, 1 shared Land, alternating turns, Combat unlocks Round 2).
              </div>
            )}
            {(localFormat === 'ffa3' || localFormat === 'ffa4') && (
              <div className="marginalia" style={{ fontSize: '0.82rem', color: 'var(--ink-sepia)' }}>
                {localFormat === 'ffa4' ? '4-Player' : '3-Player'} Free-For-All: own 5-point Pentagram each, last wizard standing!
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.5rem' }}>
              {localFormat === '2v2' && (
                <label style={{ fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, gridColumn: '1 / -1' }}>
                  <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-sepia)' }}>
                    ALLY DECK (TEAM A)
                  </span>
                  <select
                    className="ink-input"
                    style={{ fontSize: '0.88rem', width: '100%', minWidth: 0, textOverflow: 'ellipsis' }}
                    value={allyDeckId}
                    onChange={(e) => setAllyDeckId(e.target.value)}
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label style={{ fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-sepia)' }}>
                  {localFormat === '2v2' ? 'OPPONENTS DECK' : 'OPPONENT DECK'}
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

            {localFormat === '1v1' ? (
              <>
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
              </>
            ) : localFormat === '2v2' ? (
              <>
                <button
                  className="ink-btn ink-btn-crimson"
                  onClick={() =>
                    start2v2CpuMatch([selectedDeckId, p2DeckId, allyDeckId, p2DeckId], cpuDifficulty)
                  }
                >
                  <Bot size={16} /> Play 2v2 Hexagram vs. CPUs
                </button>

                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    className="ink-btn"
                    style={{ flex: 1, fontSize: '0.88rem' }}
                    onClick={() =>
                      start2v2LocalMatch('hotseat', [selectedDeckId, p2DeckId, allyDeckId, p2DeckId])
                    }
                  >
                    4P Hotseat
                  </button>
                  <button
                    className="ink-btn ink-btn-ghost"
                    style={{ flex: 1, fontSize: '0.88rem' }}
                    onClick={() =>
                      start2v2LocalMatch('solo', [selectedDeckId, p2DeckId, allyDeckId, p2DeckId])
                    }
                  >
                    4P Sandbox
                  </button>
                </div>
              </>
            ) : (
              <>
                <button
                  className="ink-btn ink-btn-crimson"
                  onClick={() =>
                    startFfaCpuMatch(
                      localFormat === 'ffa4' ? 4 : 3,
                      [selectedDeckId, p2DeckId, allyDeckId, p2DeckId],
                      cpuDifficulty
                    )
                  }
                >
                  <Bot size={16} /> Play {localFormat === 'ffa4' ? '1v1v1v1' : '1v1v1'} FFA vs. CPUs
                </button>

                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    className="ink-btn"
                    style={{ flex: 1, fontSize: '0.88rem' }}
                    onClick={() =>
                      startFfaLocalMatch(
                        'hotseat',
                        localFormat === 'ffa4' ? 4 : 3,
                        [selectedDeckId, p2DeckId, allyDeckId, p2DeckId]
                      )
                    }
                  >
                    {localFormat === 'ffa4' ? '4P' : '3P'} Hotseat
                  </button>
                  <button
                    className="ink-btn ink-btn-ghost"
                    style={{ flex: 1, fontSize: '0.88rem' }}
                    onClick={() =>
                      startFfaLocalMatch(
                        'solo',
                        localFormat === 'ffa4' ? 4 : 3,
                        [selectedDeckId, p2DeckId, allyDeckId, p2DeckId]
                      )
                    }
                  >
                    {localFormat === 'ffa4' ? '4P' : '3P'} Sandbox
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Collapsible Match Rules Toggles (applies to Online Host, Quick Match, CPU, and Local) */}
        <div style={{ marginTop: '0.85rem' }}>
          <button
            type="button"
            className="ink-btn ink-btn-ghost"
            style={{ width: '100%', justifyContent: 'space-between', fontSize: '0.84rem', padding: '0.42rem 0.75rem' }}
            onClick={() => setShowMatchRules((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <SlidersHorizontal size={14} color="var(--wax-crimson)" />
              Match Rules: {activeCustomRuleTags.length === 0 ? 'Standard Ritual Duel' : activeCustomRuleTags.join(' · ')}
            </span>
            <span className="marginalia" style={{ fontSize: '0.78rem' }}>
              {showMatchRules ? 'Hide' : 'Customize'}
            </span>
          </button>
          {showMatchRules && (
            <div style={{ marginTop: '0.5rem' }}>
              <MatchRulesPanel
                rules={matchRules}
                editable
                onChange={setMatchRules}
                onReset={resetMatchRules}
                compact
              />
            </div>
          )}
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
          <button
            className="ink-btn"
            onClick={startTutorialMatch}
            title="Play a guided 7-step first duel against an Apprentice CPU"
          >
            <GraduationCap size={16} /> Guided Tutorial
          </button>
          <button className="ink-btn" onClick={() => setRoute('records')}>
            <Trophy size={16} /> Hall of Records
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
