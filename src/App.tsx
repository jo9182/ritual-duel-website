import React, { useEffect } from 'react';
import { fetchSharedDeck, parseDeckCodeFromHash } from './net/cloudApi';
import { parseJoinCodeFromHash } from './net/protocol';
import { useGameStore } from './store/gameStore';
import { InkFilters } from './components/ink/InkFilters';
import { CardInspectorModal } from './components/card/CardInspectorModal';
import { SettingsModal } from './components/settings/SettingsModal';
import { LandingGrimoire } from './pages/LandingGrimoire';
import { OnlineLobby } from './pages/OnlineLobby';
import { DeckBuilder } from './pages/DeckBuilder';
import { RulebookPage } from './pages/RulebookPage';
import { CardForge } from './pages/CardForge';
import { HallOfRecords } from './pages/HallOfRecords';
import { DuelTable } from './components/board/DuelTable';

export const App: React.FC = () => {
  const {
    route,
    inspectedCardId,
    setInspectedCardId,
    toasts,
    dismissToast,
    joinOnlineRoom,
    spectateOnlineRoom,
    saveDeck,
    saveCustomCard,
    loadLiveOfficialCards,
    setRoute,
    pushToast,
  } = useGameStore();

  // Pull latest official cards synced from Jonah's Google Sheet via Cloudflare D1
  useEffect(() => {
    loadLiveOfficialCards();
  }, [loadLiveOfficialCards]);

  // Auto-join #join=ROOM-CODE or auto-import #deck=DECK-CODE from shared links / QR seals
  useEffect(() => {
    const handleHash = () => {
      const joinCode = parseJoinCodeFromHash();
      if (joinCode) {
        joinOnlineRoom(joinCode);
        window.history.replaceState(null, '', window.location.pathname);
        return;
      }
      const watchMatch = window.location.hash.match(/watch=([A-Za-z0-9-]+)/i);
      if (watchMatch) {
        spectateOnlineRoom(decodeURIComponent(watchMatch[1]).toUpperCase());
        window.history.replaceState(null, '', window.location.pathname);
        return;
      }
      const deckCode = parseDeckCodeFromHash();
      if (deckCode) {
        window.history.replaceState(null, '', window.location.pathname);
        fetchSharedDeck(deckCode)
          .then((shared) => {
            for (const c of shared.customCards ?? []) {
              saveCustomCard(c);
            }
            saveDeck({
              id: `deck-${Date.now()}`,
              name: `${shared.name} (${shared.code})`,
              cards: shared.cards,
              updatedAt: Date.now(),
            });
            setRoute('decks');
            pushToast(`Imported shared deck "${shared.name}" by ${shared.author}!`);
          })
          .catch((err) => {
            pushToast(err instanceof Error ? err.message : `Could not load deck ${deckCode}.`, 'error');
          });
      }
    };
    handleHash();
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, [joinOnlineRoom, spectateOnlineRoom, saveDeck, saveCustomCard, setRoute, pushToast]);

  return (
    <>
      <InkFilters />

      {route === 'home' && <LandingGrimoire />}
      {route === 'lobby' && <OnlineLobby />}
      {route === 'duel' && <DuelTable />}
      {route === 'decks' && <DeckBuilder />}
      {route === 'rulebook' && <RulebookPage />}
      {route === 'forge' && <CardForge />}
      {route === 'records' && <HallOfRecords />}

      <CardInspectorModal
        cardId={inspectedCardId}
        onClose={() => setInspectedCardId(null)}
      />

      <SettingsModal />

      {/* Ink Marginalia Toasts */}
      {toasts.length > 0 && (
        <div
          className="no-print"
          style={{
            position: 'fixed',
            bottom: 16,
            right: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            zIndex: 1100,
            maxWidth: 360,
          }}
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              onClick={() => dismissToast(t.id)}
              style={{
                padding: '0.6rem 0.9rem',
                background: t.kind === 'error' ? '#fbe7e4' : '#fbf6ea',
                border: `2px solid ${t.kind === 'error' ? 'var(--wax-crimson)' : 'var(--ink-black)'}`,
                borderRadius: 4,
                boxShadow: '3px 3px 0 rgba(25, 21, 17, 0.5)',
                cursor: 'pointer',
                fontFamily: t.kind === 'doodle' ? 'var(--font-hand)' : 'var(--font-body)',
                fontSize: t.kind === 'doodle' ? '1.15rem' : '0.94rem',
              }}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </>
  );
};

export default App;
