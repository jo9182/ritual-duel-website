import React, { useState } from 'react';
import { CARD_BY_ID } from '../../data/cardLoader';
import { computeSpiritAttackBreakdown } from '../../engine/queries';
import { CardInstance, GameAction, isHiddenCard, PlayerId, PlayerViewState } from '../../engine/state';
import { useGameStore } from '../../store/gameStore';
import { WuXingWheel } from '../ink/WuXingWheel';

export const TableOverrideDrawer: React.FC<{
  viewState: PlayerViewState;
  selfId: PlayerId;
  oppId: PlayerId;
  dispatch: (action: GameAction) => void;
  sendPing: (doodle: string) => void;
}> = ({ viewState, selfId, oppId, dispatch, sendPing }) => {
  const showDoodlePings = useGameStore((s) => s.settings.showDoodlePings);
  const isSpectator = useGameStore((s) => s.isSpectator);
  const chatMessages = useGameStore((s) => s.chatMessages);
  const sendChatMessage = useGameStore((s) => s.sendChatMessage);
  const [tab, setTab] = useState<'log' | 'elements' | 'override'>('log');
  const [noteText, setNoteText] = useState('');
  const [chatText, setChatText] = useState('');
  const [chatChannel, setChatChannel] = useState<'all' | 'team'>('all');
  const [selectedMoveKey, setSelectedMoveKey] = useState<string>('');
  const is2v2 = viewState.format === '2v2';

  const self = viewState.players[selfId];
  const opp = viewState.players[oppId];

  const summonCard = self.summonZone && !isHiddenCard(self.summonZone) ? self.summonZone : null;
  const summonBd = summonCard
    ? computeSpiritAttackBreakdown(viewState, selfId, summonCard, 'summon')
    : null;

  const allFieldCards = viewState.turnOrder.flatMap((pid) => {
    const p = viewState.players[pid];
    if (!p) return [];
    const prefix = pid === selfId ? 'You' : p.name;
    return [
      ...(p.summonZone && !isHiddenCard(p.summonZone)
        ? [{ ownerId: pid, label: `${prefix} · Summon: ${CARD_BY_ID[p.summonZone.cardId]?.name}`, card: p.summonZone }]
        : []),
      ...p.ritualZones
        .map((s, i) =>
          s
            ? {
                ownerId: pid,
                label: `${prefix} · R${i + 1}: ${!isHiddenCard(s) ? CARD_BY_ID[s.cardId]?.name : 'Face-down Card'}`,
                card: s,
              }
            : null
        )
        .filter((x): x is NonNullable<typeof x> => x !== null),
    ];
  });

  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('');
  const selectedField = allFieldCards.find((f) => `${f.ownerId}:${f.card.instanceId}` === selectedTargetKey) ?? allFieldCards[0];

  const allOffFieldCards = [
    ...self.hand
      .filter((c): c is CardInstance => !isHiddenCard(c))
      .map((c) => ({
        ownerId: selfId,
        label: `Hand: ${CARD_BY_ID[c.cardId]?.name ?? c.cardId}`,
        card: c,
      })),
    ...self.cemetery.map((c) => ({
      ownerId: selfId,
      label: `Cemetery: ${CARD_BY_ID[c.cardId]?.name ?? c.cardId}`,
      card: c,
    })),
    ...self.abyss.map((c) => ({
      ownerId: selfId,
      label: `Abyss: ${CARD_BY_ID[c.cardId]?.name ?? c.cardId}`,
      card: c,
    })),
    ...self.deck.map((c) => ({
      ownerId: selfId,
      label: `Deck: ${CARD_BY_ID[c.cardId]?.name ?? c.cardId}`,
      card: c,
    })),
  ];
  const selectedOffField =
    allOffFieldCards.find((f) => `${f.ownerId}:${f.card.instanceId}` === selectedMoveKey) ?? allOffFieldCards[0];

  const handleSendChat = () => {
    const trimmed = chatText.trim();
    if (!trimmed) return;
    sendChatMessage(trimmed, !isSpectator && is2v2 ? chatChannel : 'all');
    setChatText('');
  };

  return (
    <aside className="parchment-sheet side-folio">
      <div className="folio-tabs">
        <button className={`folio-tab ${tab === 'log' ? 'active' : ''}`} onClick={() => setTab('log')}>
          Chronicle
        </button>
        <button className={`folio-tab ${tab === 'elements' ? 'active' : ''}`} onClick={() => setTab('elements')}>
          Elements
        </button>
        {!isSpectator && (
          <button className={`folio-tab ${tab === 'override' ? 'active' : ''}`} onClick={() => setTab('override')}>
            Table Override
          </button>
        )}
      </div>

      {tab === 'log' && (
        <>
          {showDoodlePings && (
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {['🍄 Bold move', "👁️ I'm Watching...", '🔥 FIREBALL!', '💀 Abyss hungers'].map((d) => (
                <button
                  key={d}
                  className="ink-btn ink-btn-ghost"
                  style={{ fontSize: '0.78rem', padding: '2px 6px' }}
                  onClick={() => sendPing(d)}
                >
                  {d}
                </button>
              ))}
            </div>
          )}

          <div className="log-list">
            {[...chatMessages].reverse().map((m) => (
              <div
                key={m.id}
                className="log-item"
                style={{
                  background: m.channel === 'team' ? 'rgba(26, 94, 99, 0.11)' : 'rgba(255, 250, 238, 0.85)',
                  borderLeft: m.channel === 'team' ? '3px solid #1a5e63' : '3px solid var(--ink-sepia)',
                  paddingLeft: 6,
                }}
              >
                <span
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    color: m.channel === 'team' ? '#1a5e63' : 'var(--ink-sepia)',
                    marginRight: 5,
                  }}
                >
                  {m.channel === 'team' ? '⬡ TEAM' : '💬 ALL'}
                </span>
                <strong>{m.senderName}:</strong> {m.text}
              </div>
            ))}
            {[...viewState.log].reverse().map((entry) => (
              <div key={entry.id} className={`log-item ${entry.kind}`}>
                <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.72rem', color: 'var(--ink-faded)', marginRight: 5 }}>
                  T{entry.turn}
                </span>
                {entry.text}
              </div>
            ))}
          </div>

          {/* Built-in Duelist Chat (All Chat + Private 2v2 Team Chat) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--ink-hairline)', paddingTop: 6 }}>
            {is2v2 && !isSpectator && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className={`ink-btn ${chatChannel === 'all' ? 'ink-btn-primary' : 'ink-btn-ghost'}`}
                  style={{ padding: '1px 7px', fontSize: '0.72rem' }}
                  onClick={() => setChatChannel('all')}
                >
                  🌐 All Chat
                </button>
                <button
                  type="button"
                  className={`ink-btn ${chatChannel === 'team' ? 'ink-btn-primary' : 'ink-btn-ghost'}`}
                  style={{
                    padding: '1px 7px',
                    fontSize: '0.72rem',
                    ...(chatChannel === 'team' ? { background: '#1a5e63', borderColor: '#13464a', color: '#f4fbfb' } : {}),
                  }}
                  onClick={() => setChatChannel('team')}
                >
                  ⬡ Team Only
                </button>
              </div>
            )}
            <div style={{ display: 'flex', gap: 4 }}>
              <input
                className="ink-input"
                style={{ flex: 1, minWidth: 0, fontSize: '0.84rem', padding: '0.32rem 0.5rem' }}
                placeholder={is2v2 && chatChannel === 'team' ? 'Whisper to your ally...' : 'Chat with table...'}
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendChat();
                }}
              />
              <button
                className="ink-btn ink-btn-primary"
                style={{ padding: '0.3rem 0.65rem', fontSize: '0.8rem' }}
                disabled={!chatText.trim()}
                onClick={handleSendChat}
              >
                Send
              </button>
            </div>
          </div>
        </>
      )}

      {tab === 'elements' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {summonCard && summonBd ? (
            <div
              style={{
                padding: '0.6rem',
                background: 'rgba(255, 250, 238, 0.78)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                fontSize: '0.88rem',
              }}
            >
              <strong style={{ fontFamily: 'var(--font-display)' }}>
                {CARD_BY_ID[summonCard.cardId]?.name}: Live ATK Math
              </strong>
              <div style={{ marginTop: 4 }}>Base Attack: {summonBd.baseAttack}</div>
              {summonBd.modifiers.length === 0 ? (
                <div className="marginalia">No active elemental or passive modifiers.</div>
              ) : (
                <ul style={{ margin: '4px 0', paddingLeft: '1.1rem' }}>
                  {summonBd.modifiers.map((m, i) => (
                    <li key={i} style={{ color: m.delta >= 0 ? '#235834' : '#a6281c' }}>
                      {m.delta >= 0 ? `+${m.delta}` : m.delta}: {m.label}
                    </li>
                  ))}
                </ul>
              )}
              <div style={{ borderTop: '1px solid var(--ink-hairline)', paddingTop: 4, fontWeight: 700 }}>
                Total Effective Attack: {summonBd.finalAttack}
              </div>
            </div>
          ) : (
            <div className="marginalia">Summon a Spirit to inspect its live Five Elements breakdown.</div>
          )}

          <WuXingWheel compact />
        </div>
      )}

      {tab === 'override' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', fontSize: '0.88rem' }}>
          <div className="marginalia">
            Wizard&apos;s Table Override: resolve any custom or house-ruled card effect manually. Every adjustment is inked into the shared Chronicle Log.
          </div>

          {/* Fortitude Tweaks */}
          <div style={{ padding: '0.55rem', border: '1px solid var(--ink-hairline)', borderRadius: 4, background: 'rgba(255,250,238,0.6)' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem' }}>FORTITUDE</strong>
            {viewState.turnOrder.map((pid) => viewState.players[pid]).filter(Boolean).map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 5 }}>
                <span>
                  {p.name}: <strong>{p.fortitude}</strong>
                </span>
                <div style={{ display: 'flex', gap: 3 }}>
                  {[-5, -1, 1, 5].map((d) => (
                    <button
                      key={d}
                      className="ink-btn ink-btn-ghost"
                      style={{ padding: '1px 5px', fontSize: '0.76rem' }}
                      onClick={() => dispatch({ type: 'OVERRIDE_ADJUST_FORTITUDE', targetPlayerId: p.id, delta: d })}
                    >
                      {d > 0 ? `+${d}` : d}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Deck Controls */}
          <div style={{ padding: '0.55rem', border: '1px solid var(--ink-hairline)', borderRadius: 4, background: 'rgba(255,250,238,0.6)' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem' }}>YOUR DECK</strong>
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 5 }}>
              <button
                className="ink-btn"
                style={{ padding: '3px 8px', fontSize: '0.78rem' }}
                onClick={() => dispatch({ type: 'OVERRIDE_DRAW', targetPlayerId: selfId, count: 1 })}
              >
                +1 Draw
              </button>
              <button
                className="ink-btn"
                style={{ padding: '3px 8px', fontSize: '0.78rem' }}
                onClick={() => dispatch({ type: 'OVERRIDE_MILL', targetPlayerId: selfId, count: 1 })}
              >
                Mill 1
              </button>
              <button
                className="ink-btn"
                style={{ padding: '3px 8px', fontSize: '0.78rem' }}
                onClick={() => dispatch({ type: 'OVERRIDE_SHUFFLE_DECK', targetPlayerId: selfId })}
              >
                Shuffle
              </button>
            </div>
          </div>

          {/* Card Counters / Flip / Move */}
          <div style={{ padding: '0.55rem', border: '1px solid var(--ink-hairline)', borderRadius: 4, background: 'rgba(255,250,238,0.6)' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem' }}>FIELD CARD CONTROLS</strong>
            {allFieldCards.length === 0 ? (
              <div className="marginalia" style={{ marginTop: 4 }}>No cards on field yet.</div>
            ) : (
              <>
                <select
                  className="ink-input"
                  style={{ width: '100%', fontSize: '0.82rem', marginTop: 5 }}
                  value={selectedField ? `${selectedField.ownerId}:${selectedField.card.instanceId}` : ''}
                  onChange={(e) => setSelectedTargetKey(e.target.value)}
                >
                  {allFieldCards.map((f) => (
                    <option key={`${f.ownerId}:${f.card.instanceId}`} value={`${f.ownerId}:${f.card.instanceId}`}>
                      {f.label}
                    </option>
                  ))}
                </select>
                {selectedField && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_SET_COUNTER',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                          counter: 'revenge',
                          delta: 1,
                        })
                      }
                    >
                      +1 Revenge
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_SET_COUNTER',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                          counter: 'D',
                          delta: 1,
                        })
                      }
                    >
                      +1 D Counter
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_SET_COUNTER',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                          counter: 'atkMod',
                          delta: 1,
                        })
                      }
                    >
                      +1 ATK
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_SET_COUNTER',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                          counter: 'atkMod',
                          delta: -1,
                        })
                      }
                    >
                      −1 ATK
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_FLIP_CARD',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                        })
                      }
                    >
                      Flip
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_MOVE_CARD',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                          toZone: 'cemetery',
                        })
                      }
                    >
                      → Cemetery
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_MOVE_CARD',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                          toZone: 'abyss',
                        })
                      }
                    >
                      → Abyss
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_MOVE_CARD',
                          ownerId: selectedField.ownerId,
                          instanceId: selectedField.card.instanceId,
                          toZone: 'hand',
                        })
                      }
                    >
                      → Hand
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Move Card from Hand / Deck / Cemetery / Abyss -> Straight to Field */}
          <div style={{ padding: '0.55rem', border: '1px solid var(--ink-hairline)', borderRadius: 4, background: 'rgba(255,250,238,0.6)' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem' }}>HAND / PILES → FIELD</strong>
            {allOffFieldCards.length === 0 ? (
              <div className="marginalia" style={{ marginTop: 4 }}>No off-field cards available.</div>
            ) : (
              <>
                <select
                  className="ink-input"
                  style={{ width: '100%', fontSize: '0.82rem', marginTop: 5 }}
                  value={selectedOffField ? `${selectedOffField.ownerId}:${selectedOffField.card.instanceId}` : ''}
                  onChange={(e) => setSelectedMoveKey(e.target.value)}
                >
                  {allOffFieldCards.map((f) => (
                    <option key={`${f.ownerId}:${f.card.instanceId}`} value={`${f.ownerId}:${f.card.instanceId}`}>
                      {f.label}
                    </option>
                  ))}
                </select>
                {selectedOffField && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                    <button
                      className="ink-btn ink-btn-crimson"
                      style={{ padding: '2px 7px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_MOVE_CARD',
                          ownerId: selectedOffField.ownerId,
                          instanceId: selectedOffField.card.instanceId,
                          toZone: 'summon',
                          faceUp: true,
                        })
                      }
                    >
                      → Summon Zone
                    </button>
                    <button
                      className="ink-btn ink-btn-primary"
                      style={{ padding: '2px 7px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_MOVE_CARD',
                          ownerId: selectedOffField.ownerId,
                          instanceId: selectedOffField.card.instanceId,
                          toZone: 'ritual',
                          faceUp: true,
                        })
                      }
                    >
                      → Ritual (Face-Up)
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 7px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_MOVE_CARD',
                          ownerId: selectedOffField.ownerId,
                          instanceId: selectedOffField.card.instanceId,
                          toZone: 'ritual',
                          faceUp: false,
                        })
                      }
                    >
                      → Ritual (Set)
                    </button>
                    <button
                      className="ink-btn"
                      style={{ padding: '2px 7px', fontSize: '0.75rem' }}
                      onClick={() =>
                        dispatch({
                          type: 'OVERRIDE_MOVE_CARD',
                          ownerId: selectedOffField.ownerId,
                          instanceId: selectedOffField.card.instanceId,
                          toZone: 'land',
                          faceUp: true,
                        })
                      }
                    >
                      → Land Zone
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Scry Opponent Set Card */}
          {opp && opp.ritualZones.some((s) => s !== null && !s.faceUp) && (
            <div style={{ padding: '0.55rem', border: '1px solid var(--ink-hairline)', borderRadius: 4, background: 'rgba(255,250,238,0.6)' }}>
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.8rem' }}>SCRY OPPONENT SET CARD</strong>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 5 }}>
                {opp.ritualZones.map((s, idx) =>
                  s && !s.faceUp ? (
                    <button
                      key={idx}
                      className="ink-btn"
                      style={{ padding: '2px 7px', fontSize: '0.76rem' }}
                      onClick={() => dispatch({ type: 'OVERRIDE_SCRY_PEEK', targetPlayerId: oppId, slotIndex: idx })}
                    >
                      Peek R{idx + 1}
                    </button>
                  ) : null
                )}
              </div>
            </div>
          )}

          {/* Freeform Marginalia Note */}
          <div style={{ display: 'flex', gap: 4 }}>
            <input
              className="ink-input"
              style={{ flex: 1, minWidth: 0, fontSize: '0.82rem' }}
              placeholder="Write ruling note to Chronicle..."
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
            <button
              className="ink-btn"
              style={{ padding: '3px 8px', fontSize: '0.78rem' }}
              disabled={!noteText.trim()}
              onClick={() => {
                dispatch({ type: 'OVERRIDE_NOTE', text: noteText.trim() });
                setNoteText('');
              }}
            >
              Ink
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
