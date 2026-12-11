import React from 'react';
import { Lock, RefreshCw, Settings, Unlock, Volume2, X } from 'lucide-react';
import { lockCreatorMode, useCreatorPasscode, verifyCreatorPasscode } from '../../net/creatorApi';
import { playTableSfx, SfxKind } from '../../audio/tableSfx';
import { useGameStore } from '../../store/gameStore';
import { CardStyleToggle } from '../card/CardStyleToggle';
import { WizardEyeDoodle, WizardMushroomDoodle } from '../ink/InkFilters';

export const SettingsModal: React.FC = () => {
  const {
    settingsOpen,
    setSettingsOpen,
    settings,
    updateSettings,
    playerName,
    setPlayerName,
    officialSyncAt,
    syncingOfficialCards,
    syncOfficialSheetNow,
  } = useGameStore();

  const creatorCode = useCreatorPasscode();
  const [passInput, setPassInput] = React.useState('');
  const [passState, setPassState] = React.useState<'idle' | 'checking' | 'invalid' | 'error'>('idle');
  const unlocked = Boolean(creatorCode);

  const handleUnlock = async () => {
    if (!passInput.trim()) return;
    setPassState('checking');
    try {
      const ok = await verifyCreatorPasscode(passInput.trim());
      setPassState(ok ? 'idle' : 'invalid');
      if (ok) setPassInput('');
    } catch {
      setPassState('error');
    }
  };

  if (!settingsOpen) return null;

  return (
    <div
      className="no-print"
      onClick={() => setSettingsOpen(false)}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(18, 13, 9, 0.74)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
        zIndex: 1150,
      }}
    >
      <div
        className="parchment-sheet"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 520,
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            overflowY: 'auto',
            padding: '1.4rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1.1rem',
          }}
        >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '2px solid var(--ink-black)',
            paddingBottom: '0.6rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Settings size={19} />
            <h2 style={{ fontSize: '1.45rem' }}>Settings &amp; Flavor</h2>
          </div>
          <button
            className="ink-btn ink-btn-ghost"
            style={{ padding: '0.25rem 0.5rem' }}
            onClick={() => setSettingsOpen(false)}
            aria-label="Close settings"
          >
            <X size={17} />
          </button>
        </div>

        {/* Duelist Profile */}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
            DUELIST NAME
          </strong>
          <input
            className="ink-input"
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="Wandering Hermit"
            maxLength={28}
          />
        </label>

        {/* Card Visual Style */}
        <div
          style={{
            padding: '0.8rem',
            background: 'rgba(255, 250, 238, 0.72)',
            border: '1.5px solid var(--ink-iron)',
            borderRadius: 4,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
            CARD DESIGN LAYOUT
          </strong>
          <CardStyleToggle />
          <span style={{ fontSize: '0.86rem', color: 'var(--ink-sepia)' }}>
            Choose between the <strong>Official (Triangle)</strong> prototype layout or the{' '}
            <strong>Grimoire (Engraved)</strong> layout.
          </span>
        </div>

        {/* 2v2 Hexagram Playmat Style */}
        <div
          style={{
            padding: '0.8rem',
            background: 'rgba(255, 250, 238, 0.72)',
            border: '1.5px solid var(--ink-iron)',
            borderRadius: 4,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
            2v2 HEXAGRAM PLAYMAT STYLE
          </strong>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`ink-btn ${settings.hexagramStyle === 'orichalcos' ? 'ink-btn-primary' : ''}`}
              style={{ flex: 1, fontSize: '0.84rem' }}
              onClick={() => updateSettings({ hexagramStyle: 'orichalcos' })}
            >
              ⬡ Unicursal Seal (Top/Bottom)
            </button>
            <button
              type="button"
              className={`ink-btn ${settings.hexagramStyle === 'parchment' ? 'ink-btn-primary' : ''}`}
              style={{ flex: 1, fontSize: '0.84rem' }}
              onClick={() => updateSettings({ hexagramStyle: 'parchment' })}
            >
              Side-by-Side Hexagram (3+3)
            </button>
          </div>
          <span style={{ fontSize: '0.86rem', color: 'var(--ink-sepia)' }}>
            Choose between the parchment-ink <strong>Unicursal Seal</strong> (left gets left + bottom; right gets right + top) and the{' '}
            <strong>Side-by-Side 3+3 Hexagram</strong> (3 points on each side).
          </span>
        </div>

        {/* Live Official Card List Sync (Jonah's Google Sheet -> Cloudflare D1) */}
        <div
          style={{
            padding: '0.8rem',
            background: 'rgba(255, 250, 238, 0.72)',
            border: '1.5px solid var(--ink-iron)',
            borderRadius: 4,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
            OFFICIAL CARD LIST (GOOGLE SHEET SYNC)
          </strong>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span className="marginalia" style={{ fontSize: '0.84rem' }}>
              {officialSyncAt
                ? `Last synced: ${new Date(officialSyncAt).toLocaleString()}`
                : 'Auto-syncs every 30 minutes from Card list RD'}
            </span>
            <button
              type="button"
              className="ink-btn ink-btn-primary"
              style={{ fontSize: '0.82rem', padding: '0.32rem 0.75rem' }}
              disabled={syncingOfficialCards}
              onClick={syncOfficialSheetNow}
            >
              <RefreshCw size={14} /> {syncingOfficialCards ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
          <span style={{ fontSize: '0.84rem', color: 'var(--ink-sepia)' }}>
            Pulls the latest card stats, wording, and new cards straight from Jonah&apos;s Google Sheet into Cloudflare D1 for all players.
          </span>
        </div>

        {/* Creator Mode (passcode locked) */}
        <div
          style={{
            padding: '0.8rem',
            background: 'rgba(255, 250, 238, 0.72)',
            border: '1.5px solid var(--ink-iron)',
            borderRadius: 4,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>CREATOR MODE</strong>
            {unlocked && (
              <span
                style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: '0.74rem',
                  color: 'var(--wax-crimson)',
                  border: '1.5px solid var(--wax-crimson)',
                  borderRadius: 3,
                  padding: '1px 7px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Unlock size={12} /> Unlocked
              </span>
            )}
          </div>
          {unlocked ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span className="marginalia" style={{ fontSize: '0.84rem' }}>
                Card Forge can publish official cards and art for all players.
              </span>
              <button
                type="button"
                className="ink-btn"
                style={{ fontSize: '0.82rem', padding: '0.32rem 0.75rem' }}
                onClick={() => {
                  lockCreatorMode();
                  setPassState('idle');
                }}
              >
                <Lock size={14} /> Lock / Sign Out
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="ink-input"
                  type="password"
                  value={passInput}
                  onChange={(e) => {
                    setPassInput(e.target.value);
                    setPassState('idle');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleUnlock();
                  }}
                  placeholder="Creator passcode"
                  autoComplete="off"
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="ink-btn ink-btn-primary"
                  style={{ fontSize: '0.82rem', padding: '0.32rem 0.75rem' }}
                  disabled={passState === 'checking' || !passInput.trim()}
                  onClick={() => void handleUnlock()}
                >
                  <Unlock size={14} /> {passState === 'checking' ? 'Checking...' : 'Unlock'}
                </button>
              </div>
              {passState === 'invalid' && (
                <span style={{ fontSize: '0.84rem', color: 'var(--wax-crimson)' }}>Invalid passcode.</span>
              )}
              {passState === 'error' && (
                <span style={{ fontSize: '0.84rem', color: 'var(--wax-crimson)' }}>
                  Could not reach the server. Try again.
                </span>
              )}
              <span style={{ fontSize: '0.84rem', color: 'var(--ink-sepia)' }}>
                For Jonah only. Unlocks official card publishing and art uploads in the Card Forge.
              </span>
            </>
          )}
        </div>

        {/* Woods Wizard Flavor & Visual Touches */}
        <div
          style={{
            padding: '0.85rem',
            background: 'rgba(255, 250, 238, 0.72)',
            border: '1.5px dashed var(--ink-sepia)',
            borderRadius: 4,
            display: 'flex',
            flexDirection: 'column',
            gap: '0.7rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
              WOODS WIZARD FLAVOR &amp; EFFECTS
            </strong>
            {settings.showWizardFlavor && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <WizardMushroomDoodle size={28} />
                <WizardEyeDoodle size={30} />
              </div>
            )}
          </div>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: '0.94rem' }}>
            <input
              type="checkbox"
              checked={settings.showWizardFlavor}
              onChange={(e) => updateSettings({ showWizardFlavor: e.target.checked })}
              style={{ marginTop: 4 }}
            />
            <span>
              <strong>Hermit Marginalia &amp; Ink Doodles</strong>
              <div style={{ fontSize: '0.84rem', color: 'var(--ink-sepia)' }}>
                Hand-scrawled wizard notes, mushroom/eye sketches, and tea-ring stains in the margins.
              </div>
            </span>
          </label>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: '0.94rem' }}>
            <input
              type="checkbox"
              checked={settings.showDoodlePings}
              onChange={(e) => updateSettings({ showDoodlePings: e.target.checked })}
              style={{ marginTop: 4 }}
            />
            <span>
              <strong>Duel Doodle Pings</strong>
              <div style={{ fontSize: '0.84rem', color: 'var(--ink-sepia)' }}>
                Quick-scribble reaction buttons in the Chronicle panel (🍄 Bold move, 👁️ I&apos;m Watching..., 🔥 FIREBALL!, etc.).
              </div>
            </span>
          </label>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: '0.94rem' }}>
            <input
              type="checkbox"
              checked={settings.enablePrismGlaze}
              onChange={(e) => updateSettings({ enablePrismGlaze: e.target.checked })}
              style={{ marginTop: 4 }}
            />
            <span>
              <strong>Iridescent Ink Glaze (Lv.4–5 Cards)</strong>
              <div style={{ fontSize: '0.84rem', color: 'var(--ink-sepia)' }}>
                Subtle prism-ink sheen on high-level cards.
              </div>
            </span>
          </label>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: '0.94rem' }}>
            <input
              type="checkbox"
              checked={settings.enableCardTilt}
              onChange={(e) => updateSettings({ enableCardTilt: e.target.checked })}
              style={{ marginTop: 4 }}
            />
            <span>
              <strong>3D Card Hover Tilt</strong>
              <div style={{ fontSize: '0.84rem', color: 'var(--ink-sepia)' }}>
                Gentle physical cardstock tilt when hovering over cards.
              </div>
            </span>
          </label>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: '0.94rem' }}>
            <input
              type="checkbox"
              checked={settings.enableSfx}
              onChange={(e) => updateSettings({ enableSfx: e.target.checked })}
              style={{ marginTop: 4 }}
            />
            <span>
              <strong>Tabletop Sound Effects (Paper &amp; Wood SFX)</strong>
              <div style={{ fontSize: '0.84rem', color: 'var(--ink-sepia)' }}>
                Soft card slide, parchment flip, wooden d6 bounces, trap snap, and ink-pad phase stamp.
              </div>
            </span>
          </label>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', paddingLeft: 24 }}>
            <Volume2 size={14} color="var(--ink-sepia)" />
            <span style={{ fontSize: '0.78rem', color: 'var(--ink-sepia)' }}>Audition:</span>
            {(
              [
                ['cardSlide', 'Card'],
                ['cardFlip', 'Flip'],
                ['diceRoll', 'Dice'],
                ['combatHit', 'Hit'],
                ['trapSnap', 'Trap'],
                ['phaseStamp', 'Stamp'],
              ] as [SfxKind, string][]
            ).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                className="ink-btn ink-btn-ghost"
                style={{ fontSize: '0.74rem', padding: '1px 7px' }}
                onClick={() => playTableSfx(kind, true)}
              >
                {label}
              </button>
            ))}
          </div>

          {settings.showWizardFlavor && (
            <div
              className="marginalia"
              style={{
                borderTop: '1px dotted var(--ink-hairline)',
                paddingTop: 6,
                fontSize: '0.98rem',
              }}
            >
              &ldquo;Sit down on that stump. We&apos;re playing before the moss eats the pentagram.&rdquo;
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button className="ink-btn ink-btn-primary" onClick={() => setSettingsOpen(false)}>
            Done
          </button>
        </div>
        </div>
      </div>
    </div>
  );
};
