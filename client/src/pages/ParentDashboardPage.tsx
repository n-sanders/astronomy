import { useCallback, useEffect, useState } from 'react';
import type {
  ChapterProgressSummary,
  GradedQuestionResult,
  IdeaAssessment,
  Learner,
  MasteryStatus,
  ParentSettingsView,
  ReviewMessage
} from '@shared/types';
import { apiFetch } from '../api';
import { AppHeader } from '../components/AppHeader';
import { useLearner } from '../context/LearnerContext';

const RECOMMENDED_MODELS = [
  'anthropic/claude-sonnet-4',
  'openai/gpt-4o-mini',
  'google/gemini-2.5-flash',
  'google/gemini-2.5-pro',
  'openai/gpt-4.1-mini'
];

const STATUS_LABEL: Record<MasteryStatus, string> = {
  demonstrated: 'Demonstrated',
  partial: 'Partial',
  misconception: 'Misconception',
  not_yet_evidenced: 'Not yet evidenced'
};

interface OverviewResponse {
  chapters: {
    id: string;
    fileName: string;
    chapterNumber: number;
    title: string;
    chunkCount: number;
    keyIdeaCount: number;
    questionCount: number;
  }[];
  learners: {
    learner: Learner;
    totalSittings: number;
    lastActivityAt: string | null;
    masteryCounts: Record<MasteryStatus, number>;
    chapterProgress: ChapterProgressSummary[];
  }[];
  settings: ParentSettingsView;
}

interface LearnerReportResponse {
  generatedAt: string;
  learner: Learner;
  chapters: {
    chapterId: string;
    chapterNumber: number;
    title: string;
    progress: ChapterProgressSummary;
    chunkMatrix: {
      chunkId: string;
      title: string;
      completed: boolean;
      ideas: {
        ideaIndex: number;
        ideaText: string;
        status: MasteryStatus;
        reason: string;
        updatedAt: string | null;
      }[];
    }[];
    reviewSessions: {
      id: number;
      sittingId: number;
      model: string;
      status: string;
      summaryText: string | null;
      startedAt: string;
      completedAt: string | null;
      chunkIds: string[];
      messages: ReviewMessage[];
      assessments: IdeaAssessment[];
    }[];
    quizAttempts: {
      id: number;
      score: number;
      total: number;
      results: GradedQuestionResult[];
      overallCoaching: string | null;
      completedAt: string;
    }[];
    exploreMore: {
      activityIndex: number;
      text: string;
      completed: boolean;
      notes: string;
      updatedAt: string | null;
    }[];
  }[];
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function reportToCsv(report: LearnerReportResponse): string {
  const rows: string[][] = [
    ['Learner', 'Chapter', 'Section', 'Completed', 'Key Idea', 'Mastery Status', 'Evidence Reason', 'Updated At']
  ];
  for (const ch of report.chapters) {
    for (const chunk of ch.chunkMatrix) {
      for (const idea of chunk.ideas) {
        rows.push([
          report.learner.name,
          ch.title,
          chunk.title,
          chunk.completed ? 'Yes' : 'No',
          idea.ideaText,
          idea.status,
          idea.reason,
          idea.updatedAt ?? ''
        ]);
      }
    }
  }
  return rows
    .map((r) => r.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(','))
    .join('\n');
}

export function ParentDashboardPage() {
  const { refreshSiteTitle } = useLearner();
  const [authStatus, setAuthStatus] = useState<{
    loading: boolean;
    pinConfigured: boolean;
    authenticated: boolean;
  }>({ loading: true, pinConfigured: true, authenticated: false });

  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<'overview' | 'report' | 'settings'>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [selectedLearnerId, setSelectedLearnerId] = useState<number | null>(null);
  const [report, setReport] = useState<LearnerReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  // Settings form state
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [modelDraft, setModelDraft] = useState('');
  const [maxTokensDraft, setMaxTokensDraft] = useState(4096);
  const [turnsDraft, setTurnsDraft] = useState(8);
  const [siteTitleDraft, setSiteTitleDraft] = useState('');
  const [newPinDraft, setNewPinDraft] = useState('');
  const [newLearnerName, setNewLearnerName] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testingKey, setTestingKey] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch<OverviewResponse>('/api/parent/overview');
      setOverview(res);
      setModelDraft(res.settings.openrouterModel);
      setMaxTokensDraft(res.settings.openrouterMaxTokens);
      setTurnsDraft(res.settings.maxReviewTurns);
      setSiteTitleDraft(res.settings.siteTitle);
      if (selectedLearnerId === null && res.learners.length > 0) {
        setSelectedLearnerId(res.learners[0].learner.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load dashboard.');
    }
  }, [selectedLearnerId]);

  const loadReport = useCallback(async (learnerId: number) => {
    setLoadingReport(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<LearnerReportResponse>(
        `/api/parent/learners/${learnerId}/report`
      );
      setReport(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load learner report.');
    } finally {
      setLoadingReport(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch<{ pinConfigured: boolean; authenticated: boolean }>(
          '/api/parent/auth/status'
        );
        setAuthStatus({ loading: false, ...res });
        if (res.authenticated) {
          loadOverview();
        }
      } catch {
        setAuthStatus({ loading: false, pinConfigured: true, authenticated: false });
      }
    })();
  }, [loadOverview]);

  useEffect(() => {
    if (authStatus.authenticated && tab === 'report' && selectedLearnerId !== null) {
      loadReport(selectedLearnerId);
    }
  }, [authStatus.authenticated, tab, selectedLearnerId, loadReport]);

  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (!authStatus.pinConfigured && pinInput !== pinConfirm) {
      setAuthError('PIN entries do not match.');
      return;
    }
    try {
      const endpoint = authStatus.pinConfigured
        ? '/api/parent/auth/login'
        : '/api/parent/auth/setup';
      await apiFetch(endpoint, { method: 'POST', body: { pin: pinInput.trim() } });
      setPinInput('');
      setPinConfirm('');
      setAuthStatus({ loading: false, pinConfigured: true, authenticated: true });
      await loadOverview();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    }
  }

  async function handleLogout() {
    await apiFetch('/api/parent/auth/logout', { method: 'POST' });
    setAuthStatus((prev) => ({ ...prev, authenticated: false }));
    setOverview(null);
    setReport(null);
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/parent/settings', {
        method: 'PUT',
        body: {
          openrouterApiKey: apiKeyDraft.trim() || undefined,
          openrouterModel: modelDraft.trim(),
          openrouterMaxTokens: maxTokensDraft,
          maxReviewTurns: turnsDraft,
          siteTitle: siteTitleDraft.trim(),
          newPin: newPinDraft.trim() || undefined
        }
      });
      setApiKeyDraft('');
      setNewPinDraft('');
      setStatusMsg('Settings saved.');
      await loadOverview();
      await refreshSiteTitle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save settings.');
    }
  }

  async function handleTestOpenRouter() {
    setTestingKey(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; model: string; reply: string }>(
        '/api/parent/settings/test-openrouter',
        {
          method: 'POST',
          body: {
            apiKey: apiKeyDraft.trim() || undefined,
            model: modelDraft.trim() || undefined
          }
        }
      );
      setStatusMsg(`OpenRouter connected (${res.model}): "${res.reply}"`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingKey(false);
    }
  }

  async function handleAddLearner(e: React.FormEvent) {
    e.preventDefault();
    if (!newLearnerName.trim()) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/parent/learners', {
        method: 'POST',
        body: { name: newLearnerName.trim() }
      });
      setNewLearnerName('');
      setStatusMsg('Reader profile added.');
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add reader.');
    }
  }

  async function handleToggleArchive(learner: Learner) {
    setErrorMsg(null);
    try {
      await apiFetch(`/api/parent/learners/${learner.id}`, {
        method: 'PATCH',
        body: { archived: !learner.archived }
      });
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update reader.');
    }
  }

  async function handleReloadChapters() {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ count: number }>('/api/parent/content/reload', {
        method: 'POST'
      });
      setStatusMsg(`Reloaded content directory: ${res.count} chapter(s) found.`);
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reload chapters.');
    }
  }

  return (
    <>
      <AppHeader />
      <main className="page-shell">
        {authStatus.loading ? (
          <p className="muted">Checking parent access…</p>
        ) : !authStatus.authenticated ? (
          <section className="card" style={{ maxWidth: 440, margin: '36px auto' }}>
            <span className="eyebrow">Parent Dashboard</span>
            <h1 style={{ margin: '6px 0 8px', fontSize: 26 }}>
              {authStatus.pinConfigured ? 'Enter Parent PIN' : 'Set a Parent PIN'}
            </h1>
            <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>
              {authStatus.pinConfigured
                ? 'Unlock progress reports, Socratic transcripts, and OpenRouter settings.'
                : 'Choose a 4 to 8 digit PIN to protect the parent dashboard and your OpenRouter API key.'}
            </p>

            {authError && <div className="alert alert-error">{authError}</div>}

            <form onSubmit={handlePinSubmit} className="stack">
              <div>
                <label htmlFor="parent-pin" className="popover-label">
                  {authStatus.pinConfigured ? 'PIN' : 'New PIN (4–8 digits)'}
                </label>
                <input
                  id="parent-pin"
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4,8}"
                  maxLength={8}
                  className="input"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  required
                  autoFocus
                />
              </div>

              {!authStatus.pinConfigured && (
                <div>
                  <label htmlFor="parent-pin-confirm" className="popover-label">
                    Confirm PIN
                  </label>
                  <input
                    id="parent-pin-confirm"
                    type="password"
                    inputMode="numeric"
                    pattern="\d{4,8}"
                    maxLength={8}
                    className="input"
                    value={pinConfirm}
                    onChange={(e) => setPinConfirm(e.target.value)}
                    required
                  />
                </div>
              )}

              <button type="submit" className="btn btn-primary btn-lg">
                {authStatus.pinConfigured ? 'Unlock Dashboard' : 'Save PIN & Open Dashboard'}
              </button>
            </form>
          </section>
        ) : (
          <>
            <div className="row-between no-print" style={{ marginBottom: 18 }}>
              <div>
                <span className="eyebrow">Homeschool Admin</span>
                <h1 style={{ margin: '4px 0 0', fontSize: 30 }}>Parent Dashboard</h1>
              </div>
              <button type="button" className="btn btn-sm" onClick={handleLogout}>
                Lock Dashboard
              </button>
            </div>

            {statusMsg && <div className="alert alert-success no-print">{statusMsg}</div>}
            {errorMsg && <div className="alert alert-error no-print">{errorMsg}</div>}

            {overview && !overview.settings.hasApiKey && (
              <div className="alert no-print">
                <strong>OpenRouter API key not set yet.</strong> Add your key under the{' '}
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ marginLeft: 6 }}
                  onClick={() => setTab('settings')}
                >
                  Settings &amp; Content
                </button>{' '}
                tab to enable Socratic reviews and quiz coaching.
              </div>
            )}

            <div className="tabs no-print">
              <button
                type="button"
                className={`tab-btn ${tab === 'overview' ? 'active' : ''}`}
                onClick={() => setTab('overview')}
              >
                Learners Overview
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'report' ? 'active' : ''}`}
                onClick={() => setTab('report')}
              >
                Mastery &amp; Transcripts
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'settings' ? 'active' : ''}`}
                onClick={() => setTab('settings')}
              >
                Settings &amp; Content
              </button>
            </div>

            {/* OVERVIEW TAB */}
            {tab === 'overview' && overview && (
              <div className="grid-2">
                {overview.learners.length === 0 ? (
                  <div className="card">
                    <h2 style={{ marginTop: 0 }}>No learners yet</h2>
                    <p className="muted">
                      Add your kids in <strong>Settings &amp; Content</strong> or from the home
                      screen.
                    </p>
                  </div>
                ) : (
                  overview.learners.map((entry) => (
                    <section key={entry.learner.id} className="card stack">
                      <div className="row-between">
                        <div className="row">
                          <span
                            className="avatar-dot"
                            style={{ background: entry.learner.avatarColor }}
                          >
                            {entry.learner.name.charAt(0).toUpperCase()}
                          </span>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 18 }}>
                              {entry.learner.name}
                              {entry.learner.archived && (
                                <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>
                                  (archived)
                                </span>
                              )}
                            </div>
                            <div className="muted" style={{ fontSize: 12.5 }}>
                              {entry.totalSittings} sitting(s)
                              {entry.lastActivityAt
                                ? ` · Last active ${new Date(entry.lastActivityAt + 'Z').toLocaleDateString()}`
                                : ' · No activity yet'}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            setSelectedLearnerId(entry.learner.id);
                            setTab('report');
                          }}
                        >
                          Full Report →
                        </button>
                      </div>

                      <div className="row" style={{ gap: 6 }}>
                        <span className="badge badge-demonstrated">
                          {entry.masteryCounts.demonstrated} demonstrated
                        </span>
                        <span className="badge badge-partial">
                          {entry.masteryCounts.partial} partial
                        </span>
                        {entry.masteryCounts.misconception > 0 && (
                          <span className="badge badge-misconception">
                            {entry.masteryCounts.misconception} misconception
                          </span>
                        )}
                      </div>

                      <div className="stack" style={{ gap: 10 }}>
                        {entry.chapterProgress.map((cp) => {
                          const pct =
                            cp.totalChunks > 0
                              ? Math.round((cp.completedChunkIds.length / cp.totalChunks) * 100)
                              : 0;
                          return (
                            <div key={cp.chapterId} className="card-subtle" style={{ padding: 12 }}>
                              <div className="row-between" style={{ marginBottom: 6, fontSize: 13.5 }}>
                                <strong>{cp.title}</strong>
                                <span className="muted">
                                  {cp.completedChunkIds.length}/{cp.totalChunks} parts ({pct}%)
                                </span>
                              </div>
                              <div className="progress-track">
                                <div className="progress-fill" style={{ width: `${pct}%` }} />
                              </div>
                              {cp.latestQuizAttempt && (
                                <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
                                  End-of-Chapter Quiz:{' '}
                                  <strong>
                                    {cp.latestQuizAttempt.score}/{cp.latestQuizAttempt.total}
                                  </strong>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            )}

            {/* REPORT & TRANSCRIPTS TAB */}
            {tab === 'report' && overview && (
              <div className="stack" style={{ gap: 20 }}>
                <div className="row-between no-print">
                  <div className="row">
                    <label htmlFor="report-learner-select" style={{ fontWeight: 600 }}>
                      Learner:
                    </label>
                    <select
                      id="report-learner-select"
                      className="select"
                      style={{ width: 220 }}
                      value={selectedLearnerId ?? ''}
                      onChange={(e) => setSelectedLearnerId(Number(e.target.value))}
                    >
                      {overview.learners.map((entry) => (
                        <option key={entry.learner.id} value={entry.learner.id}>
                          {entry.learner.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {report && (
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => window.print()}
                      >
                        Print Report
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          downloadFile(
                            `${report.learner.name.toLowerCase()}-astronomy-report.csv`,
                            reportToCsv(report),
                            'text/csv;charset=utf-8'
                          )
                        }
                      >
                        Export CSV
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          downloadFile(
                            `${report.learner.name.toLowerCase()}-astronomy-report.json`,
                            JSON.stringify(report, null, 2),
                            'application/json'
                          )
                        }
                      >
                        Export JSON
                      </button>
                    </div>
                  )}
                </div>

                {loadingReport ? (
                  <p className="muted">Loading progress report…</p>
                ) : report ? (
                  report.chapters.map((ch) => (
                    <section key={ch.chapterId} className="card stack" style={{ gap: 20 }}>
                      <div className="row-between">
                        <div>
                          <span className="eyebrow">
                            {report.learner.name} · Chapter {ch.chapterNumber}
                          </span>
                          <h2 style={{ margin: '4px 0 0' }}>{ch.title}</h2>
                        </div>
                        <span className="badge badge-accent">
                          {ch.progress.completedChunkIds.length} / {ch.progress.totalChunks} parts
                          read
                        </span>
                      </div>

                      {/* Key-Idea Mastery Matrix */}
                      <div>
                        <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>
                          Key-Idea Mastery Matrix
                        </h3>
                        <div className="textbook-table-wrap" style={{ margin: 0 }}>
                          <div className="textbook-table-scroll">
                            <table className="textbook-table">
                              <thead>
                                <tr>
                                  <th>Section</th>
                                  <th>Key Idea</th>
                                  <th>Status</th>
                                  <th>Evidence / Reason</th>
                                </tr>
                              </thead>
                              <tbody>
                                {ch.chunkMatrix.flatMap((chunk) =>
                                  chunk.ideas.map((idea) => (
                                    <tr key={`${chunk.chunkId}-${idea.ideaIndex}`}>
                                      <td style={{ whiteSpace: 'nowrap' }}>
                                        {chunk.completed ? '✓ ' : ''}
                                        {chunk.title}
                                      </td>
                                      <td>{idea.ideaText}</td>
                                      <td>
                                        <span className={`badge badge-${idea.status}`}>
                                          {STATUS_LABEL[idea.status]}
                                        </span>
                                      </td>
                                      <td className="muted" style={{ fontSize: 13.5 }}>
                                        {idea.reason}
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>

                      {/* Socratic Sitting Transcripts */}
                      <div>
                        <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>
                          Socratic Sitting Reviews ({ch.reviewSessions.length})
                        </h3>
                        {ch.reviewSessions.length === 0 ? (
                          <p className="muted" style={{ fontSize: 14, margin: 0 }}>
                            No Socratic reviews recorded for this chapter yet.
                          </p>
                        ) : (
                          <div className="stack">
                            {ch.reviewSessions.map((s) => (
                              <details key={s.id} className="card-subtle">
                                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                                  Sitting #{s.sittingId} ·{' '}
                                  {new Date(s.startedAt + 'Z').toLocaleString()} ·{' '}
                                  {s.chunkIds.join(', ')} ({s.status})
                                </summary>
                                <div style={{ marginTop: 12 }} className="stack">
                                  {s.summaryText && (
                                    <div className="alert" style={{ margin: 0 }}>
                                      <strong>Summary:</strong> {s.summaryText}
                                    </div>
                                  )}
                                  {s.messages.map((m) => (
                                    <div
                                      key={m.id}
                                      style={{
                                        padding: '8px 12px',
                                        borderRadius: 8,
                                        background:
                                          m.role === 'user'
                                            ? 'var(--accent-soft)'
                                            : 'var(--surface)',
                                        border: '1px solid var(--border)',
                                        fontSize: 14,
                                        whiteSpace: 'pre-wrap'
                                      }}
                                    >
                                      <strong>
                                        {m.role === 'assistant' ? 'Tutor' : report.learner.name}:
                                      </strong>{' '}
                                      {m.content}
                                    </div>
                                  ))}
                                </div>
                              </details>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* End-of-Chapter Quiz History */}
                      <div>
                        <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>
                          End-of-Chapter Quiz Attempts ({ch.quizAttempts.length})
                        </h3>
                        {ch.quizAttempts.length === 0 ? (
                          <p className="muted" style={{ fontSize: 14, margin: 0 }}>
                            No quiz attempts yet.
                          </p>
                        ) : (
                          <div className="stack">
                            {ch.quizAttempts.map((q) => (
                              <details key={q.id} className="card-subtle">
                                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                                  Score: {q.score}/{q.total} ·{' '}
                                  {new Date(q.completedAt + 'Z').toLocaleString()}
                                </summary>
                                <div style={{ marginTop: 10 }} className="stack">
                                  {q.results.map((r) => (
                                    <div key={r.questionId} style={{ fontSize: 13.5 }}>
                                      <strong>Q{r.number}:</strong>{' '}
                                      {r.isCorrect ? '✓' : '✗'} Answered:{' '}
                                      <code>{r.userAnswer || '(blank)'}</code>
                                      {!r.isCorrect && (
                                        <>
                                          {' '}
                                          · Correct: <code>{r.correctAnswer}</code>
                                        </>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </details>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Explore More Progress */}
                      {ch.exploreMore.some((e) => e.completed || e.notes) && (
                        <div>
                          <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>
                            Explore More Projects
                          </h3>
                          <div className="stack">
                            {ch.exploreMore
                              .filter((e) => e.completed || e.notes)
                              .map((e) => (
                                <div key={e.activityIndex} className="card-subtle">
                                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                                    {e.completed ? '✓ ' : '○ '}
                                    {e.text}
                                  </div>
                                  {e.notes && (
                                    <p
                                      style={{
                                        margin: '6px 0 0',
                                        fontSize: 13.5,
                                        whiteSpace: 'pre-wrap'
                                      }}
                                    >
                                      {e.notes}
                                    </p>
                                  )}
                                </div>
                              ))}
                          </div>
                        </div>
                      )}
                    </section>
                  ))
                ) : null}
              </div>
            )}

            {/* SETTINGS & CONTENT TAB */}
            {tab === 'settings' && overview && (
              <div className="grid-2">
                <section className="card">
                  <h2 style={{ marginTop: 0 }}>OpenRouter &amp; Platform Settings</h2>
                  <form onSubmit={handleSaveSettings} className="stack">
                    <div>
                      <label htmlFor="or-key" className="popover-label">
                        OpenRouter API Key{' '}
                        {overview.settings.hasApiKey && (
                          <span style={{ textTransform: 'none', fontWeight: 500 }}>
                            (Saved: {overview.settings.apiKeyMasked})
                          </span>
                        )}
                      </label>
                      <input
                        id="or-key"
                        type="password"
                        className="input"
                        placeholder={
                          overview.settings.hasApiKey
                            ? 'Leave blank to keep existing key'
                            : 'sk-or-v1-…'
                        }
                        value={apiKeyDraft}
                        onChange={(e) => setApiKeyDraft(e.target.value)}
                      />
                    </div>

                    <div>
                      <label htmlFor="or-model" className="popover-label">
                        OpenRouter Model ID
                      </label>
                      <input
                        id="or-model"
                        type="text"
                        list="recommended-models"
                        className="input"
                        value={modelDraft}
                        onChange={(e) => setModelDraft(e.target.value)}
                        required
                      />
                      <datalist id="recommended-models">
                        {RECOMMENDED_MODELS.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>

                    <div>
                      <label htmlFor="or-max-tokens" className="popover-label">
                        Max Output Tokens (512–32768)
                      </label>
                      <input
                        id="or-max-tokens"
                        type="number"
                        min={512}
                        max={32768}
                        step={256}
                        className="input"
                        style={{ maxWidth: 180 }}
                        value={maxTokensDraft}
                        onChange={(e) => setMaxTokensDraft(Number(e.target.value))}
                        required
                      />
                      <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                        Shared with internal reasoning tokens on thinking models (4096 recommended).
                      </div>
                    </div>

                    <div>
                      <label htmlFor="max-turns" className="popover-label">
                        Max Socratic Exchanges per Sitting (3–20)
                      </label>
                      <input
                        id="max-turns"
                        type="number"
                        min={3}
                        max={20}
                        className="input"
                        style={{ maxWidth: 140 }}
                        value={turnsDraft}
                        onChange={(e) => setTurnsDraft(Number(e.target.value))}
                      />
                    </div>

                    <div>
                      <label htmlFor="site-title" className="popover-label">
                        Site Title
                      </label>
                      <input
                        id="site-title"
                        type="text"
                        className="input"
                        maxLength={60}
                        value={siteTitleDraft}
                        onChange={(e) => setSiteTitleDraft(e.target.value)}
                      />
                    </div>

                    <div>
                      <label htmlFor="change-pin" className="popover-label">
                        Change Parent PIN (optional, 4–8 digits)
                      </label>
                      <input
                        id="change-pin"
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        className="input"
                        placeholder="Leave blank to keep current PIN"
                        value={newPinDraft}
                        onChange={(e) => setNewPinDraft(e.target.value)}
                      />
                    </div>

                    <div className="row">
                      <button type="submit" className="btn btn-primary">
                        Save Settings
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={testingKey}
                        onClick={handleTestOpenRouter}
                      >
                        {testingKey ? 'Testing…' : 'Test OpenRouter Connection'}
                      </button>
                    </div>
                  </form>
                </section>

                <div className="stack">
                  <section className="card">
                    <h2 style={{ marginTop: 0 }}>Learner Profiles</h2>
                    <form onSubmit={handleAddLearner} className="row" style={{ marginBottom: 14 }}>
                      <input
                        type="text"
                        className="input"
                        style={{ flex: 1, minWidth: 160 }}
                        placeholder="New reader name…"
                        maxLength={32}
                        value={newLearnerName}
                        onChange={(e) => setNewLearnerName(e.target.value)}
                      />
                      <button type="submit" className="btn btn-primary">
                        Add
                      </button>
                    </form>

                    <div className="stack" style={{ gap: 8 }}>
                      {overview.learners.map((entry) => (
                        <div
                          key={entry.learner.id}
                          className="card-subtle row-between"
                          style={{ padding: '10px 12px' }}
                        >
                          <div className="row">
                            <span
                              className="avatar-dot"
                              style={{
                                background: entry.learner.avatarColor,
                                width: 28,
                                height: 28,
                                fontSize: 12
                              }}
                            >
                              {entry.learner.name.charAt(0).toUpperCase()}
                            </span>
                            <strong>{entry.learner.name}</strong>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleToggleArchive(entry.learner)}
                          >
                            {entry.learner.archived ? 'Restore' : 'Archive'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="card">
                    <div className="row-between" style={{ marginBottom: 10 }}>
                      <h2 style={{ margin: 0 }}>Loaded Chapters</h2>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={handleReloadChapters}
                      >
                        Reload Content Folder
                      </button>
                    </div>
                    <p className="muted" style={{ fontSize: 13.5, marginTop: 0 }}>
                      Drop new <code>Chapter_X_Plan.json</code> files into{' '}
                      <code>content/chapters/</code> and images into <code>content/images/</code>,
                      then click Reload.
                    </p>
                    <div className="stack" style={{ gap: 8 }}>
                      {overview.chapters.map((c) => (
                        <div key={c.id} className="card-subtle" style={{ padding: '10px 12px' }}>
                          <div style={{ fontWeight: 600 }}>{c.title}</div>
                          <div className="muted" style={{ fontSize: 12.5 }}>
                            {c.fileName} · {c.chunkCount} parts · {c.keyIdeaCount} key ideas ·{' '}
                            {c.questionCount} review questions
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
