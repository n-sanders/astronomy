import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Learner } from '@shared/types';
import { apiFetch } from '../api';
import { AppHeader } from '../components/AppHeader';
import { useLearner } from '../context/LearnerContext';

export function HomePage() {
  const { siteTitle, learner, selectLearner } = useLearner();
  const [learners, setLearners] = useState<Learner[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ learners: Learner[] }>('/api/learners');
        if (active) setLearners(res.learners);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not load profiles.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleAddLearner(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<{ learner: Learner }>('/api/learners', {
        method: 'POST',
        body: { name: trimmed }
      });
      setLearners((prev) => [...prev, res.learner].sort((a, b) => a.name.localeCompare(b.name)));
      setNewName('');
      selectLearner(res.learner);
      navigate('/course');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add profile.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <AppHeader />
      <main className="page-shell" style={{ maxWidth: 760 }}>
        <div style={{ marginBottom: 28 }}>
          <span className="eyebrow">Observational Astronomy</span>
          <h1 className="textbook-title" style={{ marginBottom: 10 }}>
            {siteTitle}
          </h1>
          <p className="muted" style={{ margin: 0, maxWidth: 560, fontSize: 16 }}>
            Read at your own pace, pause whenever you are ready, and talk through what you
            discovered in a short guided review.
          </p>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <section className="card">
          <div className="row-between" style={{ marginBottom: 18 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 20 }}>Who is reading today?</h2>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>
                Pick your name to open your bookmark and personal reading theme.
              </p>
            </div>
            {learner && (
              <Link to="/course" className="btn btn-primary btn-sm">
                Continue as {learner.name} →
              </Link>
            )}
          </div>

          {loading ? (
            <p className="muted">Loading reader profiles…</p>
          ) : learners.length > 0 ? (
            <div className="grid-3" style={{ marginBottom: 22 }}>
              {learners.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="card-subtle"
                  style={{
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    border:
                      learner?.id === item.id
                        ? '2px solid var(--accent)'
                        : '1px solid var(--border)'
                  }}
                  onClick={() => {
                    selectLearner(item);
                    navigate('/course');
                  }}
                >
                  <span
                    className="avatar-dot avatar-lg"
                    style={{ background: item.avatarColor }}
                  >
                    {item.name.charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 17 }}>{item.name}</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      Open course →
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted" style={{ marginBottom: 18 }}>
              No reader profiles yet. Add your first reader below (or manage profiles in the Parent
              Dashboard).
            </p>
          )}

          <form
            onSubmit={handleAddLearner}
            style={{
              borderTop: '1px solid var(--border)',
              paddingTop: 18,
              display: 'flex',
              gap: 10,
              flexWrap: 'wrap',
              alignItems: 'center'
            }}
          >
            <input
              type="text"
              className="input"
              style={{ maxWidth: 260 }}
              placeholder="Add a reader name…"
              maxLength={32}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              aria-label="New reader name"
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={creating || !newName.trim()}
            >
              {creating ? 'Adding…' : 'Add reader & start'}
            </button>
          </form>
        </section>

        <div style={{ marginTop: 22, textAlign: 'right' }}>
          <Link to="/parent" className="muted" style={{ fontSize: 13.5 }}>
            Parent Dashboard &amp; Settings →
          </Link>
        </div>
      </main>
    </>
  );
}
