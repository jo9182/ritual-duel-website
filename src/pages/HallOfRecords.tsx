import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Eye,
  Play,
  Radio,
  RefreshCw,
  ScrollText,
  Trophy,
  Users,
} from 'lucide-react';
import { summarizeCustomRules } from '../engine/state';
import { fetchMatchHistory, LeaderboardRow, MatchHistoryEntry } from '../net/cloudApi';
import { fetchPublicRooms, PublicRoomSummary } from '../net/wsTransport';
import { useGameStore } from '../store/gameStore';

function formatTimeAgo(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export const HallOfRecords: React.FC = () => {
  const setRoute = useGameStore((s) => s.setRoute);
  const joinOnlineRoom = useGameStore((s) => s.joinOnlineRoom);
  const spectateOnlineRoom = useGameStore((s) => s.spectateOnlineRoom);
  const openMatchReplay = useGameStore((s) => s.openMatchReplay);

  const [matches, setMatches] = useState<MatchHistoryEntry[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [liveRooms, setLiveRooms] = useState<PublicRoomSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingReplayId, setLoadingReplayId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [historyData, roomsData] = await Promise.all([
        fetchMatchHistory(),
        fetchPublicRooms(),
      ]);
      setMatches(historyData.matches);
      setLeaderboard(historyData.leaderboard);
      setLiveRooms(roomsData);
      setLastUpdatedAt(Date.now());
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

  // Live-updating poll every 8 seconds while Auto-Refresh is enabled
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      load(true);
    }, 8000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  const handleOpenReplay = async (m: MatchHistoryEntry) => {
    setLoadingReplayId(m.id);
    try {
      await openMatchReplay(m.id, `${m.roomCode} (${m.format.toUpperCase()})`);
    } finally {
      setLoadingReplayId(null);
    }
  };

  return (
    <div style={{ minHeight: '100vh', padding: '1.5rem 1.25rem 3rem' }}>
      <div style={{ maxWidth: 980, margin: '0 auto' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
            marginBottom: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button type="button" className="ink-btn" onClick={() => setRoute('home')}>
              <ArrowLeft size={16} /> Back
            </button>
            <h1 style={{ margin: 0, fontSize: '1.85rem', letterSpacing: '0.06em' }}>
              HALL OF RECORDS
            </h1>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`ink-btn ${autoRefresh ? 'ink-btn-primary' : 'ink-btn-ghost'}`}
              onClick={() => setAutoRefresh((v) => !v)}
              style={{ fontSize: '0.78rem' }}
              title="Toggle 8-second live polling for active and finished matches"
            >
              <Radio size={14} /> {autoRefresh ? 'Live Feed: ON' : 'Live Feed: Paused'}
            </button>
            <button
              type="button"
              className="ink-btn"
              onClick={() => load(false)}
              disabled={loading}
              style={{ fontSize: '0.78rem' }}
            >
              <RefreshCw size={14} /> {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </div>

        <p
          style={{
            marginTop: 0,
            marginBottom: '1.1rem',
            color: 'var(--ink-faded)',
            fontSize: '0.92rem',
          }}
        >
          Watch live public Ritual Duels as they happen, or step through completed online matches in
          the Replay Viewer.
          {lastUpdatedAt && (
            <span style={{ marginLeft: 8, fontSize: '0.8rem' }}>
              (Updated {formatTimeAgo(lastUpdatedAt)})
            </span>
          )}
        </p>

        {/* Live-Updating Active Public Rooms & Ongoing Matches */}
        <section
          className="parchment-panel"
          style={{ padding: '0.9rem 1.1rem', marginBottom: '1.1rem' }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.5rem',
              marginBottom: '0.65rem',
              borderBottom: '1.5px solid var(--ink-black)',
              paddingBottom: '0.4rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Radio size={17} color="var(--wax-crimson)" />
              <h2 style={{ margin: 0, fontSize: '1.08rem' }}>
                Live &amp; Open Public Matches ({liveRooms.length})
              </h2>
            </div>
            <span className="marginalia" style={{ fontSize: '0.78rem' }}>
              {autoRefresh ? 'Auto-updating every 8s' : 'Auto-update paused'}
            </span>
          </div>

          {liveRooms.length === 0 ? (
            <div style={{ fontSize: '0.88rem', color: 'var(--ink-faded)' }}>
              No public matches active right now. Start a Public Room or Quick Match from the home
              page and it will appear here live!
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
                gap: '0.6rem',
              }}
            >
              {liveRooms.map((r) => {
                const ruleTags = summarizeCustomRules(r.rules);
                return (
                  <div
                    key={r.roomCode}
                    style={{
                      padding: '0.6rem 0.75rem',
                      border: `1.5px solid ${r.inMatch ? 'var(--wax-crimson)' : 'rgba(25,21,17,0.3)'}`,
                      borderRadius: 4,
                      background: r.inMatch ? 'rgba(139, 30, 30, 0.06)' : 'rgba(255,255,255,0.55)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontFamily: 'var(--font-display)',
                            fontSize: '0.68rem',
                            padding: '1px 5px',
                            borderRadius: 3,
                            background: r.inMatch ? 'var(--wax-crimson)' : 'var(--herb-green)',
                            color: '#fff',
                          }}
                        >
                          {r.inMatch ? 'LIVE' : 'OPEN'}
                        </span>
                        <strong style={{ fontSize: '0.92rem' }}>{r.hostName}</strong>
                      </div>
                      <span className="marginalia" style={{ fontSize: '0.76rem' }}>
                        {r.roomCode}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className="marginalia" style={{ fontSize: '0.78rem' }}>
                        <Users size={12} style={{ verticalAlign: 'middle' }} />{' '}
                        {r.format === '2v2' ? '⬡ 2v2' : '1v1'} · {r.filledSeats}/{r.maxSeats} seats
                        {r.spectatorCount ? ` · 👁 ${r.spectatorCount}` : ''}
                      </span>

                      {r.inMatch ? (
                        <button
                          type="button"
                          className="ink-btn ink-btn-crimson"
                          style={{ fontSize: '0.74rem', padding: '2px 8px' }}
                          onClick={() => spectateOnlineRoom(r.roomCode)}
                        >
                          <Eye size={12} /> Watch Live
                        </button>
                      ) : (
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="ink-btn ink-btn-primary"
                            style={{ fontSize: '0.74rem', padding: '2px 8px' }}
                            onClick={() => joinOnlineRoom(r.roomCode)}
                          >
                            Join
                          </button>
                          <button
                            type="button"
                            className="ink-btn ink-btn-ghost"
                            style={{ fontSize: '0.74rem', padding: '2px 7px' }}
                            onClick={() => spectateOnlineRoom(r.roomCode)}
                          >
                            <Eye size={12} />
                          </button>
                        </div>
                      )}
                    </div>

                    {ruleTags.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {ruleTags.map((tag) => (
                          <span
                            key={tag}
                            style={{
                              fontFamily: 'var(--font-display)',
                              fontSize: '0.64rem',
                              padding: '1px 5px',
                              borderRadius: 3,
                              border: '1px solid var(--ink-iron)',
                              color: 'var(--wax-crimson)',
                              background: 'rgba(255,250,238,0.8)',
                            }}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
            gap: '1.1rem',
            alignItems: 'start',
          }}
        >
          {/* Top Duelists Leaderboard */}
          <section className="parchment-panel" style={{ padding: '1rem 1.1rem' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                marginBottom: '0.75rem',
                borderBottom: '1.5px solid var(--ink-black)',
                paddingBottom: '0.45rem',
              }}
            >
              <Trophy size={18} color="var(--wax-crimson)" />
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Top Duelists</h2>
            </div>

            {loading && leaderboard.length === 0 ? (
              <div style={{ fontSize: '0.88rem', color: 'var(--ink-faded)' }}>
                Reading the archives...
              </div>
            ) : leaderboard.length === 0 ? (
              <div style={{ fontSize: '0.88rem', color: 'var(--ink-faded)' }}>
                No online matches recorded yet. Finish an online duel to claim the first rank!
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {leaderboard.map((row, idx) => {
                  const pct = row.games > 0 ? Math.round((row.wins / row.games) * 100) : 0;
                  return (
                    <div
                      key={row.name.toLowerCase()}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                        padding: '0.45rem 0.55rem',
                        background: idx === 0 ? 'rgba(139, 30, 30, 0.08)' : 'rgba(255,255,255,0.45)',
                        border: `1px solid ${idx === 0 ? 'var(--wax-crimson)' : 'rgba(25,21,17,0.22)'}`,
                        borderRadius: 4,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                        <span
                          style={{
                            fontFamily: 'var(--font-heading)',
                            fontWeight: 800,
                            fontSize: '0.85rem',
                            color: idx === 0 ? 'var(--wax-crimson)' : 'var(--ink-faded)',
                            width: 22,
                          }}
                        >
                          #{idx + 1}
                        </span>
                        <span
                          style={{
                            fontWeight: 700,
                            fontSize: '0.9rem',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {row.name}
                        </span>
                      </div>
                      <div
                        style={{
                          fontFamily: 'var(--font-heading)',
                          fontSize: '0.76rem',
                          whiteSpace: 'nowrap',
                          color: 'var(--ink-black)',
                        }}
                      >
                        <strong>{row.wins}W</strong> / {row.games}G ({pct}%)
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Recent Online Matches */}
          <section className="parchment-panel" style={{ padding: '1rem 1.1rem' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                marginBottom: '0.75rem',
                borderBottom: '1.5px solid var(--ink-black)',
                paddingBottom: '0.45rem',
              }}
            >
              <ScrollText size={18} color="var(--el-wood)" />
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Recent Online Matches</h2>
            </div>

            {loading && matches.length === 0 ? (
              <div style={{ fontSize: '0.88rem', color: 'var(--ink-faded)' }}>
                Fetching match chronicles...
              </div>
            ) : matches.length === 0 ? (
              <div style={{ fontSize: '0.88rem', color: 'var(--ink-faded)' }}>
                No completed online matches yet. Host a room or use Quick Match to start recording
                history.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                {matches.map((m) => {
                  const isOpen = expandedId === m.id;
                  return (
                    <div
                      key={m.id}
                      style={{
                        border: '1.5px solid rgba(25,21,17,0.3)',
                        borderRadius: 4,
                        background: 'rgba(255,255,255,0.5)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          padding: '0.65rem 0.75rem',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.6rem',
                          flexWrap: 'wrap',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : m.id)}
                          style={{
                            flex: '1 1 200px',
                            textAlign: 'left',
                            background: 'transparent',
                            border: 'none',
                            padding: 0,
                            cursor: 'pointer',
                            color: 'var(--ink-black)',
                            minWidth: 0,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.45rem',
                              flexWrap: 'wrap',
                              marginBottom: '0.2rem',
                            }}
                          >
                            <span
                              style={{
                                fontFamily: 'var(--font-heading)',
                                fontSize: '0.66rem',
                                fontWeight: 800,
                                padding: '0.1rem 0.35rem',
                                borderRadius: 3,
                                background:
                                  m.format === '2v2' ? 'var(--el-wood)' : 'var(--ink-black)',
                                color: '#fff',
                              }}
                            >
                              {m.format.toUpperCase()}
                            </span>
                            <strong style={{ fontSize: '0.94rem' }}>
                              Winner: {m.winnerLabel}
                            </strong>
                            <span style={{ fontSize: '0.78rem', color: 'var(--ink-faded)' }}>
                              · {m.turnCount} turns · {formatTimeAgo(m.finishedAt)}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.82rem', color: 'var(--ink-faded)' }}>
                            {m.players
                              .map(
                                (p) =>
                                  `${p.name}${p.isCpu ? ' (CPU)' : ''} [${p.finalFortitude} HP]`
                              )
                              .join(' vs ')}
                          </div>
                          {m.winReason && (
                            <div
                              style={{
                                fontSize: '0.78rem',
                                fontStyle: 'italic',
                                color: 'var(--ink-faded)',
                                marginTop: '0.15rem',
                              }}
                            >
                              {m.winReason}
                            </div>
                          )}
                        </button>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {m.hasReplay && (
                            <button
                              type="button"
                              className="ink-btn ink-btn-primary"
                              style={{ fontSize: '0.74rem', padding: '0.25rem 0.55rem' }}
                              disabled={loadingReplayId === m.id}
                              onClick={() => handleOpenReplay(m)}
                            >
                              <Play size={12} /> {loadingReplayId === m.id ? 'Loading...' : 'Replay'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="ink-btn ink-btn-ghost"
                            style={{ padding: '0.25rem 0.4rem' }}
                            onClick={() => setExpandedId(isOpen ? null : m.id)}
                            title="Toggle Chronicle log"
                          >
                            {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <div
                          style={{
                            borderTop: '1px dashed rgba(25,21,17,0.25)',
                            padding: '0.6rem 0.75rem',
                            background: 'rgba(244, 236, 216, 0.5)',
                            maxHeight: 240,
                            overflowY: 'auto',
                            fontSize: '0.82rem',
                          }}
                        >
                          <div
                            style={{
                              fontFamily: 'var(--font-heading)',
                              fontSize: '0.68rem',
                              color: 'var(--ink-faded)',
                              marginBottom: '0.35rem',
                            }}
                          >
                            ROOM {m.roomCode} · CHRONICLE LOG ({m.log.length} entries)
                          </div>
                          {m.log.length === 0 ? (
                            <div style={{ color: 'var(--ink-faded)' }}>No log entries stored.</div>
                          ) : (
                            m.log.map((entry) => (
                              <div key={entry.id} style={{ marginBottom: '0.2rem' }}>
                                <strong style={{ fontSize: '0.74rem', color: 'var(--ink-faded)' }}>
                                  T{entry.turn}
                                </strong>{' '}
                                {entry.text}
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
