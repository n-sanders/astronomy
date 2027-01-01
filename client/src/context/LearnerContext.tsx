import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  DEFAULT_PREFERENCES,
  type Learner,
  type LearnerPreferences
} from '@shared/types';
import { apiFetch } from '../api';

const LEARNER_STORAGE_KEY = 'astro_active_learner_id';
const PREFS_STORAGE_KEY = 'astro_prefs';

function applyPreferencesToDom(prefs: LearnerPreferences): void {
  document.documentElement.setAttribute('data-theme', prefs.theme);
  document.documentElement.setAttribute('data-font', prefs.fontFamily);
  document.documentElement.setAttribute('data-size', prefs.fontSize);
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function readStoredPrefs(): LearnerPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<LearnerPreferences>;
    return {
      theme: parsed.theme ?? DEFAULT_PREFERENCES.theme,
      fontFamily: parsed.fontFamily ?? DEFAULT_PREFERENCES.fontFamily,
      fontSize: parsed.fontSize ?? DEFAULT_PREFERENCES.fontSize
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

interface LearnerContextValue {
  siteTitle: string;
  learner: Learner | null;
  loadingLearner: boolean;
  preferences: LearnerPreferences;
  selectLearner: (learner: Learner | null) => void;
  updatePreferences: (partial: Partial<LearnerPreferences>) => Promise<void>;
  refreshSiteTitle: () => Promise<void>;
}

const LearnerContext = createContext<LearnerContextValue | null>(null);

export function LearnerProvider({ children }: { children: React.ReactNode }) {
  const [siteTitle, setSiteTitle] = useState('Astronomy Learning Studio');
  const [learner, setLearner] = useState<Learner | null>(null);
  const [loadingLearner, setLoadingLearner] = useState(true);
  const [preferences, setPreferences] = useState<LearnerPreferences>(readStoredPrefs);

  const refreshSiteTitle = useCallback(async () => {
    try {
      const res = await apiFetch<{ siteTitle: string; learners: Learner[] }>('/api/learners');
      setSiteTitle(res.siteTitle);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    applyPreferencesToDom(preferences);
  }, [preferences]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ siteTitle: string; learners: Learner[] }>('/api/learners');
        if (!active) return;
        setSiteTitle(res.siteTitle);

        const storedId = localStorage.getItem(LEARNER_STORAGE_KEY);
        if (storedId) {
          const found = res.learners.find((l) => String(l.id) === storedId);
          if (found) {
            setLearner(found);
            setPreferences(found.preferences);
            applyPreferencesToDom(found.preferences);
          } else {
            localStorage.removeItem(LEARNER_STORAGE_KEY);
          }
        }
      } catch {
        // ignore startup network error
      } finally {
        if (active) setLoadingLearner(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const selectLearner = useCallback((next: Learner | null) => {
    setLearner(next);
    if (next) {
      localStorage.setItem(LEARNER_STORAGE_KEY, String(next.id));
      setPreferences(next.preferences);
      applyPreferencesToDom(next.preferences);
    } else {
      localStorage.removeItem(LEARNER_STORAGE_KEY);
    }
  }, []);

  const updatePreferences = useCallback(
    async (partial: Partial<LearnerPreferences>) => {
      const merged: LearnerPreferences = {
        ...preferences,
        ...partial
      };
      setPreferences(merged);
      applyPreferencesToDom(merged);

      if (learner) {
        try {
          const res = await apiFetch<{ learner: Learner }>(
            `/api/learners/${learner.id}/preferences`,
            { method: 'PATCH', body: partial }
          );
          setLearner(res.learner);
        } catch {
          // keep local update even if network hiccups
        }
      }
    },
    [learner, preferences]
  );

  return (
    <LearnerContext.Provider
      value={{
        siteTitle,
        learner,
        loadingLearner,
        preferences,
        selectLearner,
        updatePreferences,
        refreshSiteTitle
      }}
    >
      {children}
    </LearnerContext.Provider>
  );
}

export function useLearner() {
  const ctx = useContext(LearnerContext);
  if (!ctx) throw new Error('useLearner must be used within LearnerProvider');
  return ctx;
}
