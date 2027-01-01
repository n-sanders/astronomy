import { useEffect, useRef } from 'react';
import type { FontFamilyId, FontSizeId, ThemeId } from '@shared/types';
import { useLearner } from '../context/LearnerContext';

const LIGHT_THEMES: { id: ThemeId; name: string; bg: string; accent: string }[] = [
  { id: 'daylight-paper', name: 'Daylight Paper', bg: '#f8f7f3', accent: '#22507d' },
  { id: 'classic-sepia', name: 'Classic Sepia', bg: '#f5eedf', accent: '#8c4720' },
  { id: 'soft-sage', name: 'Soft Sage', bg: '#f1f6f3', accent: '#226658' }
];

const DARK_THEMES: { id: ThemeId; name: string; bg: string; accent: string }[] = [
  { id: 'midnight-observatory', name: 'Observatory', bg: '#091527', accent: '#f3c86f' },
  { id: 'charcoal-slate', name: 'Charcoal Slate', bg: '#13161c', accent: '#7ab7f5' },
  { id: 'warm-dusk', name: 'Warm Dusk', bg: '#18141e', accent: '#eaa95e' }
];

const FONT_FAMILIES: { id: FontFamilyId; label: string }[] = [
  { id: 'serif', label: 'Serif' },
  { id: 'sans', label: 'Clean Sans' },
  { id: 'legible', label: 'Legible' }
];

const FONT_SIZES: { id: FontSizeId; label: string }[] = [
  { id: 'sm', label: 'A-' },
  { id: 'md', label: 'A' },
  { id: 'lg', label: 'A+' },
  { id: 'xl', label: 'A++' }
];

export function AppearancePopover({
  open,
  onClose
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { preferences, updatePreferences } = useLearner();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="appearance-popover" ref={ref} role="dialog" aria-label="Reading appearance">
      <div className="popover-section">
        <span className="popover-label">Light Themes</span>
        <div className="theme-grid">
          {LIGHT_THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`theme-chip ${preferences.theme === t.id ? 'active' : ''}`}
              onClick={() => updatePreferences({ theme: t.id })}
            >
              <span className="theme-swatch" style={{ background: t.bg }}>
                <span className="theme-swatch-accent" style={{ background: t.accent }} />
              </span>
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="popover-section">
        <span className="popover-label">Dark Themes</span>
        <div className="theme-grid">
          {DARK_THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`theme-chip ${preferences.theme === t.id ? 'active' : ''}`}
              onClick={() => updatePreferences({ theme: t.id })}
            >
              <span className="theme-swatch" style={{ background: t.bg }}>
                <span className="theme-swatch-accent" style={{ background: t.accent }} />
              </span>
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="popover-section">
        <span className="popover-label">Font Family</span>
        <div className="segmented">
          {FONT_FAMILIES.map((f) => (
            <button
              key={f.id}
              type="button"
              className={preferences.fontFamily === f.id ? 'active' : ''}
              onClick={() => updatePreferences({ fontFamily: f.id })}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="popover-section">
        <span className="popover-label">Text Size</span>
        <div className="segmented">
          {FONT_SIZES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={preferences.fontSize === s.id ? 'active' : ''}
              onClick={() => updatePreferences({ fontSize: s.id })}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
