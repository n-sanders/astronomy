import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useLearner } from '../context/LearnerContext';
import { AppearancePopover } from './AppearancePopover';

export function AppHeader({ leftSlot }: { leftSlot?: React.ReactNode }) {
  const { siteTitle, learner, selectLearner } = useLearner();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const isParentRoute = location.pathname.startsWith('/parent');

  return (
    <header className="app-header no-print">
      <div className="app-header-inner">
        <div className="row">
          {leftSlot}
          <Link to={learner ? '/course' : '/'} className="brand-link">
            <span className="brand-glyph" aria-hidden="true">
              ◐
            </span>
            <span>{siteTitle}</span>
          </Link>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setAppearanceOpen((v) => !v)}
            aria-expanded={appearanceOpen}
          >
            Aa · Theme
          </button>

          {learner && !isParentRoute && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                selectLearner(null);
                navigate('/');
              }}
              title="Switch reader"
            >
              <span
                className="avatar-dot"
                style={{
                  background: learner.avatarColor,
                  width: 20,
                  height: 20,
                  fontSize: 11
                }}
              >
                {learner.name.charAt(0).toUpperCase()}
              </span>
              <span>{learner.name}</span>
              <span className="muted">· Switch</span>
            </button>
          )}

          {!isParentRoute ? (
            <Link to="/parent" className="btn btn-sm btn-ghost">
              Parent
            </Link>
          ) : (
            <Link to={learner ? '/course' : '/'} className="btn btn-sm">
              Back to Course
            </Link>
          )}

          <AppearancePopover
            open={appearanceOpen}
            onClose={() => setAppearanceOpen(false)}
          />
        </div>
      </div>
    </header>
  );
}
