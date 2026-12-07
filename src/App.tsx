import React, { useEffect } from 'react';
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
import { DuelTable } from './components/board/DuelTable';

export const App: React.FC = () => {
  const {
    route,
    inspectedCardId,
    setInspectedCardId,
    toasts,
    dismissToast,
    joinOnlineRoom,
  } = useGameStore();

  // Auto-join if user opened a shared #join=ROOM-CODE link or scanned a QR seal
  useEffect(() => {
    const handleHash = () => {
      const code = parseJoinCodeFromHash();
      if (code) {
        joinOnlineRoom(code);
        window.history.replaceState(null, '', window.location.pathname);
      }
    };
    handleHash();
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, [joinOnlineRoom]);

  return (
    <>
      <InkFilters />

      {route === 'home' && <LandingGrimoire />}
      {route === 'lobby' && <OnlineLobby />}
      {route === 'duel' && <DuelTable />}
      {route === 'decks' && <DeckBuilder />}
      {route === 'rulebook' && <RulebookPage />}
      {route === 'forge' && <CardForge />}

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
