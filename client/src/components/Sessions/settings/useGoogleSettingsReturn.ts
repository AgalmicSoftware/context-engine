import { useEffect, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { tr } from '../../../utilities/i18n/translate';
import { WAIT_MS } from '../../../utilities/session/googleOAuth';
import { GOOGLE_SETTINGS_DRAFT, GOOGLE_TAB_LEAVE } from '../../../utilities/session/googleTab';
import { sanitizeSessionWizardDraftForBrowserCache } from '../sessionWizardBrowserCacheSanitization';
import { buildSessionSettingsDraft, rebaseSessionSettingsDraft, mergeReturningSettings } from './sessionSettingsEdits';
import type { SetupDraft } from '../setup/setupSectionTypes';

type Editor = {
  account: string;
  scope: string;
  enabled: boolean;
  ready: boolean;
  editing: boolean;
  loginComplete: boolean;
  saving: boolean;
  saved: Record<string, unknown> | null;
  draft: SetupDraft;
  setDraft: Dispatch<SetStateAction<SetupDraft>>;
  setStatus: (status: string) => void;
};

// Keep only fields this form edits. Never carry a transaction confirmation, uploaded file or credential.
const fields = (value: SetupDraft, base: SetupDraft) =>
  sanitizeSessionWizardDraftForBrowserCache(
    Object.fromEntries(
      Object.entries(value).filter(
        ([key]) =>
          key === 'questions' || (key !== 'contractsChecked' && Object.prototype.hasOwnProperty.call(base, key)),
      ),
    ),
  );

export const useGoogleSettingsReturn = ({
  account,
  scope,
  enabled,
  ready,
  editing,
  loginComplete,
  saving,
  saved,
  draft,
  setDraft,
  setStatus,
}: Editor) => {
  const owner = String(account || '')
    .trim()
    .toLowerCase();
  const lastOwner = useRef(owner);
  useLayoutEffect(() => {
    if (!enabled || !saved || !loginComplete || !owner) return;
    if (lastOwner.current && owner !== lastOwner.current) {
      setDraft(buildSessionSettingsDraft(saved));
      setStatus('');
    }
    lastOwner.current = owner;
    if (!ready) return;
    try {
      const raw = sessionStorage.getItem(GOOGLE_SETTINGS_DRAFT);
      if (!raw) return;
      sessionStorage.removeItem(GOOGLE_SETTINGS_DRAFT);
      const entry = JSON.parse(raw);
      const age = Date.now() - entry?.started;
      if (
        !editing ||
        entry?.owner !== owner ||
        entry.scope !== scope ||
        !Number.isFinite(age) ||
        age < 0 ||
        age >= WAIT_MS
      )
        return;
      const base = buildSessionSettingsDraft(saved);
      const returned = rebaseSessionSettingsDraft(fields(entry.edits, base), null, saved, fields(entry.before, base));
      setDraft((current) => mergeReturningSettings(current, base, returned));
      setStatus(tr('Your unsaved settings are back. Review them before saving.'));
    } catch {
      // Without a readable, matching draft, use the saved settings.
    }
  }, [enabled, ready, editing, loginComplete, owner, scope, saved, setDraft, setStatus]);

  useEffect(() => {
    if (!enabled || !editing || !owner || !saved) return;
    const keepChanges = (event: Event) => {
      try {
        if (saving) return event.preventDefault();
        const base = buildSessionSettingsDraft(saved);
        const edits = fields(
          Object.fromEntries(
            Object.entries(draft).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(base[key])),
          ),
          base,
        );
        if (!Object.keys(edits).length) return sessionStorage.removeItem(GOOGLE_SETTINGS_DRAFT);
        const before = fields(Object.fromEntries(Object.keys(edits).map((key) => [key, base[key]])), base);
        const raw = JSON.stringify({ owner, scope, before, edits, started: Date.now() });
        sessionStorage.setItem(GOOGLE_SETTINGS_DRAFT, raw);
        if (sessionStorage.getItem(GOOGLE_SETTINGS_DRAFT) !== raw) event.preventDefault();
      } catch {
        event.preventDefault();
      }
    };
    window.addEventListener(GOOGLE_TAB_LEAVE, keepChanges);
    return () => window.removeEventListener(GOOGLE_TAB_LEAVE, keepChanges);
  }, [enabled, editing, owner, scope, saved, draft, saving]);
};
