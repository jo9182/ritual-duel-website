import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeft, Check, Copy, Link2, Play, RefreshCw } from 'lucide-react';
import { buildInviteUrl } from '../net/protocol';
import { useGameStore } from '../store/gameStore';

export const OnlineLobby: React.FC = () => {
  const {
    mode,
    roomCode,
    playerName,
    connectionStatus,
    connectionDetail,
    remoteGuestInfo,
    decks,
    selectedDeckId,
    setSelectedDeckId,
    hostOnlineRoom,
    startHostedMatch,
    leaveMatch,
    pushToast,
  } = useGameStore();

  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const inviteUrl = roomCode ? buildInviteUrl(roomCode) : '';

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

  return (
    <div style={{ minHeight: '100vh', padding: '1.5rem 1rem', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
      <div className="parchment-sheet" style={{ maxWidth: 680, width: '100%', padding: '1.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <button className="ink-btn ink-btn-ghost" onClick={leaveMatch}>
            <ArrowLeft size={16} /> Back to Satchel
          </button>
          <span className="marginalia">WebRTC Peer-to-Peer Circle</span>
        </div>

        <h1 style={{ fontSize: '2rem', borderBottom: '2px solid var(--ink-black)', paddingBottom: 8 }}>
          {mode === 'online-host' ? 'Summoning Circle (Host)' : 'Joining Circle (Guest)'}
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
                <button className="ink-btn ink-btn-ghost" onClick={hostOnlineRoom} title="Generate fresh room code">
                  <RefreshCw size={15} /> New Seal
                </button>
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
                <Link2 size={12} style={{ verticalAlign: 'middle' }} /> Scan on another phone to join
              </span>
            </div>
          )}
        </div>

        {/* Duelist Roster */}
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
                  <div className="marginalia">Deck locked ({Object.values(remoteGuestInfo.deckCards).reduce((a, b) => a + b, 0)} cards) — Ready!</div>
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

        {mode === 'online-host' && (
          <div style={{ marginTop: '1.4rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button
              className="ink-btn ink-btn-crimson"
              disabled={!remoteGuestInfo}
              onClick={startHostedMatch}
              style={{ fontSize: '1.08rem', padding: '0.65rem 1.4rem' }}
            >
              <Play size={17} /> Begin Ritual Duel
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
