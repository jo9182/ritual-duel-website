import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, RefreshCw, ScrollText, Trophy } from 'lucide-react';
import { fetchMatchHistory, LeaderboardRow, MatchHistoryEntry } from '../net/cloudApi';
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
  const [matches, setMatches] = useState<MatchHistoryEntry[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchMatchHistory();
      setMatches(data.matches);
      setLeaderboard(data.leaderboard);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div style={{ minHeight: '100vh', padding: '1.5rem 1.25rem 3rem' }}>
      <div style={{ maxWidth: 960, margin: '0 auto' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
            marginBottom: '1rem',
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
          <button
            type="button"
            className="ink-btn"
            onClick={load}
            disabled={loading}
            style={{ fontSize: '0.8rem' }}
          >
            <RefreshCw size={14} /> {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        <p
          style={{
            marginTop: 0,
            marginBottom: '1.25rem',
            color: 'var(--ink-faded)',
            fontSize: '0.95rem',
          }}
        >
          Completed online Ritual Duels are archived automatically on Cloudflare D1. Click any match
          to read its Chronicle log.
        </p>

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
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : m.id)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          background: 'transparent',
                          border: 'none',
                          padding: '0.65rem 0.75rem',
                          cursor: 'pointer',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.75rem',
                          color: 'var(--ink-black)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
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
                        </div>
                        <div style={{ flexShrink: 0, color: 'var(--ink-faded)' }}>
                          {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </div>
                      </button>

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
