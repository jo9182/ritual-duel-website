import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeft, Bot, Check, Clock, Copy, Eye, Globe, Link2, Lock, Play, RefreshCw, Users } from 'lucide-react';
import { CpuDifficulty } from '../engine/cpuAi';
import { formatLabel, isFfaFormat } from '../engine/state';
import { buildInviteUrl, LobbySeatInfo } from '../net/protocol';
import { useGameStore } from '../store/gameStore';
import { MatchRulesPanel } from '../components/lobby/MatchRulesPanel';

export const OnlineLobby: React.FC = () => {
  const {
    mode,
    onlineFormat,
    onlineBackend,
    roomIsPublic,
    setRoomPublic,
    isSpectator,
    turnTimerSeconds,
    setTurnTimer,
    matchRules,
    setMatchRules,
    resetMatchRules,
    lobbySeats,
    localViewerId,
    roomCode,
    playerName,
    connectionStatus,
    connectionDetail,
    remoteGuestInfo,
    decks,
    selectedDeckId,
    setSelectedDeckId,
    cpuDifficulty,
    setCpuDifficulty,
    hostOnlineRoom,
    toggleLobbySeatCpu,
    requestLobbySeatSwap,
    startHostedMatch,
    leaveMatch,
    pushToast,
  } = useGameStore();

  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const inviteUrl = roomCode ? buildInviteUrl(roomCode) : '';
  const is2v2 = onlineFormat === '2v2';
  const isFfa = isFfaFormat(onlineFormat);
  const allMultiSeatsFilled =
    (is2v2 || isFfa) && lobbySeats.length >= 3 && lobbySeats.every((s) => s.kind !== 'empty');

  useEffect(() => {
    if (!inviteUrl) return;
    QRCode.toString(inviteUrl, {
      type: 'svg',
      margin: 1,
      width: 180,
      color: { dark: '#191511', light: '#fbf6ea' },
    })
      .then(setQrSvg)
      .catch(() => setQrSvg(''));
  }, [inviteUrl]);

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      pushToast('Invite link copied to clipboard!');
      setTimeout(() => setCopied(false), 2200);
    } catch {
      pushToast(`Share this room code: ${roomCode}`);
    }
  };

  const render2v2SeatCard = (seat: LobbySeatInfo) => {
    const isMe = seat.seatId === localViewerId;
    const isHostUser = mode === 'online-host';
    return (
      <div
        key={seat.seatId}
        style={{
          padding: '0.75rem',
          border: isMe ? '2px solid var(--wax-crimson)' : '1.5px solid var(--ink-iron)',
          background: seat.kind === 'empty' ? 'rgba(255, 250, 238, 0.42)' : 'rgba(255, 250, 238, 0.82)',
          borderRadius: 4,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
          <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.76rem', color: 'var(--ink-sepia)' }}>
            {seat.seatId.toUpperCase()} · {seat.kind.toUpperCase()}
            {isMe ? ' (YOU)' : ''}
          </span>
          {seat.deckCount !== undefined && (
            <span className="marginalia" style={{ fontSize: '0.74rem' }}>
              {seat.deckCount} cards
            </span>
          )}
        </div>

        <div
          style={{
            fontSize: '1.05rem',
            fontWeight: 700,
            color:
              seat.kind === 'guest'
                ? 'var(--herb-green)'
                : seat.kind === 'empty'
                  ? 'var(--ink-faded)'
                  : 'var(--ink-black)',
          }}
        >
          {seat.name}
        </div>

        {isMe && (
          <select
            className="ink-input"
            style={{ width: '100%', fontSize: '0.86rem' }}
            value={selectedDeckId}
            onChange={(e) => setSelectedDeckId(e.target.value)}
          >
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}

        {isHostUser && (seat.kind === 'empty' || seat.kind === 'cpu') && (
          <button
            className={`ink-btn ${seat.kind === 'cpu' ? 'ink-btn-ghost' : ''}`}
            style={{ fontSize: '0.78rem', padding: '3px 8px' }}
            onClick={() => toggleLobbySeatCpu(seat.seatId)}
          >
            <Bot size={13} /> {seat.kind === 'cpu' ? 'Remove CPU (Open Seat)' : 'Fill with CPU'}
          </button>
        )}

        {!isHostUser && !isSpectator && seat.kind === 'empty' && (
          <button
            className="ink-btn"
            style={{ fontSize: '0.78rem', padding: '3px 8px' }}
            onClick={() => requestLobbySeatSwap(seat.seatId)}
          >
            Switch to This Seat
          </button>
        )}
      </div>
    );
  };

  return (
    <div style={{ minHeight: '100vh', padding: '1.5rem 1rem', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
      <div className="parchment-sheet" style={{ maxWidth: 740, width: '100%', padding: '1.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <button className="ink-btn ink-btn-ghost" onClick={leaveMatch}>
            <ArrowLeft size={16} /> Back to Satchel
          </button>
          <span className="marginalia">
            {onlineBackend === 'cloudflare'
              ? is2v2
                ? '⚡ Cloudflare Edge · ⬡ 2v2 Shared Hexagram'
                : '⚡ Cloudflare Edge · Authoritative Server'
              : is2v2
                ? '⬡ 2v2 Shared Hexagram · WebRTC P2P'
                : 'WebRTC Peer-to-Peer Circle'}
          </span>
        </div>

        <h1 style={{ fontSize: '2rem', borderBottom: '2px solid var(--ink-black)', paddingBottom: 8 }}>
          {isSpectator
            ? 'Spectating Circle'
            : mode === 'online-host'
              ? is2v2
                ? '⬡ 2v2 Hexagram Circle (Host)'
                : isFfa
                  ? `${formatLabel(onlineFormat)} Circle (Host)`
                  : 'Summoning Circle (Host)'
              : is2v2
                ? '⬡ Joining 2v2 Hexagram Circle'
                : isFfa
                  ? `Joining ${formatLabel(onlineFormat)} Circle`
                  : 'Joining Circle (Guest)'}
        </h1>

        <div
          style={{
            marginTop: '1.2rem',
            padding: '1rem',
            background: 'rgba(255, 250, 238, 0.78)',
            border: '2px dashed var(--ink-sepia)',
            borderRadius: 4,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: '1.25rem',
            alignItems: 'center',
          }}
        >
          <div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem', color: 'var(--ink-sepia)' }}>
              ROOM SEAL CODE
            </div>
            <div
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: '2.1rem',
                letterSpacing: '0.12em',
                color: 'var(--wax-crimson)',
                margin: '4px 0 8px',
              }}
            >
              {roomCode}
            </div>
            <div style={{ fontSize: '0.95rem', marginBottom: '0.75rem' }}>
              <strong>Status:</strong> {connectionDetail || connectionStatus}
            </div>
            {mode === 'online-host' && (
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button className="ink-btn" onClick={copyInvite}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? 'Copied Link!' : 'Copy Invite Link'}
                </button>
                <button
                  className="ink-btn ink-btn-ghost"
                  onClick={() => hostOnlineRoom(onlineFormat, roomIsPublic)}
                  title="Generate fresh room code"
                >
                  <RefreshCw size={15} /> New Seal
                </button>
                {onlineBackend === 'cloudflare' && (
                  <>
                    <button
                      className={`ink-btn ${roomIsPublic ? 'ink-btn-primary' : 'ink-btn-ghost'}`}
                      onClick={() => setRoomPublic(!roomIsPublic)}
                      title="Toggle whether this room appears in the Public Room Browser & Quick Match"
                    >
                      {roomIsPublic ? <Globe size={15} /> : <Lock size={15} />}
                      {roomIsPublic ? 'Public Room' : 'Private Room'}
                    </button>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: '0.82rem',
                        padding: '0.2rem 0.5rem',
                        border: '1.5px solid var(--ink-iron)',
                        borderRadius: 4,
                        background: 'rgba(255,250,238,0.85)',
                      }}
                      title="Optional per-turn AFK timer (auto-passes if a player goes idle)"
                    >
                      <Clock size={14} color="var(--ink-sepia)" />
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.76rem' }}>
                        Turn Timer:
                      </span>
                      <select
                        className="ink-input"
                        style={{ fontSize: '0.8rem', padding: '1px 4px', border: 'none', background: 'transparent' }}
                        value={turnTimerSeconds}
                        onChange={(e) => setTurnTimer(Number(e.target.value) as 0 | 60 | 90)}
                      >
                        <option value={0}>Off</option>
                        <option value={60}>60s</option>
                        <option value={90}>90s</option>
                      </select>
                    </label>
                  </>
                )}
              </div>
            )}
          </div>

          {mode === 'online-host' && qrSvg && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              <div
                style={{
                  border: '2px solid var(--ink-black)',
                  padding: 6,
                  background: '#fbf6ea',
                  borderRadius: 4,
                }}
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
              <span className="marginalia" style={{ fontSize: '0.9rem' }}>
                <Link2 size={12} style={{ verticalAlign: 'middle' }} /> Scan on another device to join
              </span>
            </div>
          )}
        </div>

        {/* Match Rules Toggles (Host can edit; Guests and Spectators see live rules) */}
        <div style={{ marginTop: '1rem' }}>
          <MatchRulesPanel
            rules={matchRules}
            editable={mode === 'online-host' && !isSpectator}
            onChange={setMatchRules}
            onReset={resetMatchRules}
            compact
          />
        </div>

        {/* Duelist Roster: Spectator Banner, 2v2 Dual-Team Hexagram Roster, or 1v1 2-Seat Roster */}
        {isSpectator ? (
          <div
            style={{
              marginTop: '1.25rem',
              padding: '1rem',
              border: '1.5px dashed var(--ink-iron)',
              background: 'rgba(255, 250, 238, 0.72)',
              borderRadius: 4,
              display: 'flex',
              alignItems: 'center',
              gap: '0.75rem',
            }}
          >
            <Eye size={22} color="var(--wax-crimson)" />
            <div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: '0.95rem', fontWeight: 700 }}>
                SPECTATOR MODE (READ-ONLY)
              </div>
              <div className="marginalia" style={{ fontSize: '0.88rem' }}>
                You will enter the live board automatically once the duel begins. All hands and
                face-down Set cards stay hidden to prevent ghosting.
              </div>
            </div>
          </div>
        ) : isFfa ? (
          <div style={{ marginTop: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            {mode === 'online-host' && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span className="marginalia">
                  Invite friends with the room code, or fill any open seat with a CPU! Last wizard standing wins.
                </span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>
                  <span style={{ fontFamily: 'var(--font-display)' }}>CPU Style:</span>
                  <select
                    className="ink-input"
                    style={{ fontSize: '0.84rem', padding: '2px 6px' }}
                    value={cpuDifficulty}
                    onChange={(e) => setCpuDifficulty(e.target.value as CpuDifficulty)}
                  >
                    <option value="casual">Tipsy Hermit (Casual)</option>
                    <option value="tactical">Woods Archmage (Tactical)</option>
                  </select>
                </label>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
              {lobbySeats.map(render2v2SeatCard)}
            </div>
          </div>
        ) : is2v2 ? (
          <div style={{ marginTop: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            {mode === 'online-host' && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span className="marginalia">
                  Invite 1–3 friends with the code above, or fill any open seat with a CPU for Co-op!
                </span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>
                  <span style={{ fontFamily: 'var(--font-display)' }}>CPU Style:</span>
                  <select
                    className="ink-input"
                    style={{ fontSize: '0.84rem', padding: '2px 6px' }}
                    value={cpuDifficulty}
                    onChange={(e) => setCpuDifficulty(e.target.value as CpuDifficulty)}
                  >
                    <option value="casual">Tipsy Hermit (Casual)</option>
                    <option value="tactical">Woods Archmage (Tactical)</option>
                  </select>
                </label>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-display)', fontSize: '0.92rem' }}>
                  <Users size={15} color="#1a5e63" /> TEAM A: SHARED HEXAGRAM I
                </div>
                {lobbySeats.filter((s) => s.teamId === 'teamA').map(render2v2SeatCard)}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-display)', fontSize: '0.92rem' }}>
                  <Users size={15} color="var(--wax-crimson)" /> TEAM B: SHARED HEXAGRAM II
                </div>
                {lobbySeats.filter((s) => s.teamId === 'teamB').map(render2v2SeatCard)}
              </div>
            </div>
          </div>
        ) : (
          <div
            style={{
              marginTop: '1.25rem',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '0.9rem',
            }}
          >
            <div
              style={{
                padding: '0.85rem',
                border: '1.5px solid var(--ink-iron)',
                background: 'rgba(255, 250, 238, 0.7)',
                borderRadius: 4,
              }}
            >
              <div style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem', color: 'var(--ink-sepia)' }}>
                YOU ({mode === 'online-host' ? 'HOST' : 'GUEST'})
              </div>
              <div style={{ fontSize: '1.15rem', fontWeight: 700, margin: '4px 0' }}>{playerName}</div>
              <select
                className="ink-input"
                style={{ width: '100%', fontSize: '0.9rem' }}
                value={selectedDeckId}
                onChange={(e) => setSelectedDeckId(e.target.value)}
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              style={{
                padding: '0.85rem',
                border: '1.5px solid var(--ink-iron)',
                background: 'rgba(255, 250, 238, 0.5)',
                borderRadius: 4,
              }}
            >
              <div style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem', color: 'var(--ink-sepia)' }}>
                CHALLENGER
              </div>
              {mode === 'online-host' ? (
                remoteGuestInfo ? (
                  <>
                    <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--herb-green)', margin: '4px 0' }}>
                      {remoteGuestInfo.name}
                    </div>
                    <div className="marginalia">
                      Deck locked ({Object.values(remoteGuestInfo.deckCards).reduce((a, b) => a + b, 0)} cards), Ready!
                    </div>
                  </>
                ) : (
                  <div className="marginalia" style={{ marginTop: 8 }}>
                    Waiting for a challenger to enter the code or scan the QR seal...
                  </div>
                )
              ) : (
                <div className="marginalia" style={{ marginTop: 8 }}>
                  {connectionStatus === 'connected'
                    ? 'Linked to host! Waiting for host to deal the opening parchment...'
                    : 'Reaching through the woods...'}
                </div>
              )}
            </div>
          </div>
        )}

        {mode === 'online-host' && (
          <div style={{ marginTop: '1.4rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button
              className="ink-btn ink-btn-crimson"
              disabled={is2v2 || isFfa ? !allMultiSeatsFilled : !remoteGuestInfo}
              onClick={startHostedMatch}
              style={{ fontSize: '1.08rem', padding: '0.65rem 1.4rem' }}
            >
              <Play size={17} />{' '}
              {is2v2
                ? 'Begin 2v2 Hexagram Duel'
                : isFfa
                  ? `Begin ${formatLabel(onlineFormat)} Duel`
                  : 'Begin Ritual Duel'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
