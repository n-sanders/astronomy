import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type {
  GradedQuestionResult,
  MasteryStatus,
  ParentSettingsView
} from '../../shared/types.js';
import { deleteSetting, getSetting, setSetting } from '../db/index.js';
import {
  createParentSessionToken,
  ensureEnvPinSeeded,
  isPinConfigured,
  maskApiKey,
  PARENT_COOKIE_NAME,
  setParentPin,
  verifyParentPin,
  verifyParentSessionToken
} from '../services/auth.js';
import type { ContentLoader } from '../services/contentLoader.js';
import {
  clampOpenRouterMaxTokens,
  getOpenRouterConfig,
  testOpenRouterConnection
} from '../services/openRouter.js';
import {
  buildChapterProgressSummary,
  createLearner,
  getLearnerById,
  listLearners,
  updateLearnerProfile
} from '../services/progressService.js';

function setAuthCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(PARENT_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 7
  });
}

function requireParent(
  db: DatabaseSync,
  req: FastifyRequest,
  reply: FastifyReply
): boolean {
  const token = req.cookies?.[PARENT_COOKIE_NAME];
  if (!verifyParentSessionToken(db, token)) {
    reply.code(401).send({ error: 'Parent authentication required.' });
    return false;
  }
  return true;
}

function getLatestMasteryMap(
  db: DatabaseSync,
  learnerId: number,
  chapterId: string
): Map<string, { status: MasteryStatus; reason: string; updatedAt: string }> {
  const rows = db
    .prepare(
      `SELECT chunk_id, idea_index, status, reason, updated_at
       FROM idea_assessments
       WHERE learner_id = ? AND chapter_id = ?
       ORDER BY updated_at DESC, id DESC`
    )
    .all(learnerId, chapterId) as {
    chunk_id: string;
    idea_index: number;
    status: MasteryStatus;
    reason: string;
    updated_at: string;
  }[];

  const latest = new Map<
    string,
    { status: MasteryStatus; reason: string; updatedAt: string }
  >();
  for (const row of rows) {
    const key = `${row.chunk_id}#${row.idea_index}`;
    if (!latest.has(key)) {
      latest.set(key, {
        status: row.status,
        reason: row.reason,
        updatedAt: row.updated_at
      });
    }
  }
  return latest;
}

function buildSettingsView(db: DatabaseSync): ParentSettingsView {
  const { apiKey, model, maxTokens, maxReviewTurns } = getOpenRouterConfig(db);
  return {
    hasApiKey: Boolean(apiKey),
    apiKeyMasked: maskApiKey(apiKey || null),
    openrouterModel: model,
    openrouterMaxTokens: maxTokens,
    maxReviewTurns,
    siteTitle: getSetting(db, 'site_title') || 'Astronomy Learning Studio',
    pinConfigured: isPinConfigured(db)
  };
}

export function registerParentRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  content: ContentLoader
): void {
  ensureEnvPinSeeded(db);

  app.get('/api/parent/auth/status', async (req) => {
    const token = req.cookies?.[PARENT_COOKIE_NAME];
    return {
      pinConfigured: isPinConfigured(db),
      authenticated: verifyParentSessionToken(db, token)
    };
  });

  app.post<{ Body: { pin?: string } }>('/api/parent/auth/setup', async (req, reply) => {
    if (isPinConfigured(db)) {
      return reply.code(409).send({ error: 'Parent PIN is already configured.' });
    }
    const pin = (req.body?.pin ?? '').trim();
    if (!/^\d{4,8}$/.test(pin)) {
      return reply.code(400).send({ error: 'PIN must be 4 to 8 digits.' });
    }
    setParentPin(db, pin);
    setAuthCookie(reply, createParentSessionToken(db));
    return { authenticated: true };
  });

  app.post<{ Body: { pin?: string } }>('/api/parent/auth/login', async (req, reply) => {
    const pin = (req.body?.pin ?? '').trim();
    if (!verifyParentPin(db, pin)) {
      return reply.code(401).send({ error: 'Incorrect PIN.' });
    }
    setAuthCookie(reply, createParentSessionToken(db));
    return { authenticated: true };
  });

  app.post('/api/parent/auth/logout', async (_req, reply) => {
    reply.clearCookie(PARENT_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.get('/api/parent/overview', async (req, reply) => {
    if (!requireParent(db, req, reply)) return;
    const chapters = content.getAll();
    const learners = listLearners(db, true);

    const learnerSummaries = learners.map((learner) => {
      const chapterProgress = chapters.map((ch) =>
        buildChapterProgressSummary(db, learner.id, ch)
      );

      const sittingStats = db
        .prepare(
          `SELECT COUNT(*) as total, MAX(COALESCE(completed_at, started_at)) as last_activity
           FROM sittings WHERE learner_id = ?`
        )
        .get(learner.id) as { total: number; last_activity: string | null };

      const counts: Record<MasteryStatus, number> = {
        demonstrated: 0,
        partial: 0,
        misconception: 0,
        not_yet_evidenced: 0
      };

      for (const ch of chapters) {
        const latest = getLatestMasteryMap(db, learner.id, ch.id);
        for (const chunk of ch.chunks) {
          chunk.keyIdeas.forEach((_idea, idx) => {
            const entry = latest.get(`${chunk.id}#${idx}`);
            counts[entry ? entry.status : 'not_yet_evidenced'] += 1;
          });
        }
      }

      const recentReview = db
        .prepare(
          `SELECT id, chapter_id, status, started_at, completed_at
           FROM review_sessions
           WHERE learner_id = ?
           ORDER BY started_at DESC, id DESC LIMIT 1`
        )
        .get(learner.id) as
        | {
            id: number;
            chapter_id: string;
            status: string;
            started_at: string;
            completed_at: string | null;
          }
        | undefined;

      return {
        learner,
        totalSittings: sittingStats.total,
        lastActivityAt: sittingStats.last_activity,
        masteryCounts: counts,
        chapterProgress,
        recentReview: recentReview ?? null
      };
    });

    return {
      chapters: chapters.map((c) => ({
        id: c.id,
        fileName: c.fileName,
        chapterNumber: c.chapterNumber,
        title: c.title,
        chunkCount: c.chunks.length,
        keyIdeaCount: c.chunks.reduce((sum, ch) => sum + ch.keyIdeas.length, 0),
        questionCount: c.chapterReview.questions.length
      })),
      learners: learnerSummaries,
      settings: buildSettingsView(db)
    };
  });

  app.get<{ Params: { learnerId: string } }>(
    '/api/parent/learners/:learnerId/report',
    async (req, reply) => {
      if (!requireParent(db, req, reply)) return;
      const learnerId = Number.parseInt(req.params.learnerId, 10);
      if (!Number.isFinite(learnerId)) {
        return reply.code(400).send({ error: 'Invalid learner ID.' });
      }
      const learner = getLearnerById(db, learnerId);
      if (!learner) return reply.code(404).send({ error: 'Learner not found.' });

      const chapters = content.getAll();

      const chapterReports = chapters.map((ch) => {
        const progress = buildChapterProgressSummary(db, learnerId, ch);
        const latestMastery = getLatestMasteryMap(db, learnerId, ch.id);

        const chunkMatrix = ch.chunks.map((chunk) => ({
          chunkId: chunk.id,
          title: chunk.title,
          completed: progress.completedChunkIds.includes(chunk.id),
          ideas: chunk.keyIdeas.map((ideaText, ideaIndex) => {
            const m = latestMastery.get(`${chunk.id}#${ideaIndex}`);
            return {
              ideaIndex,
              ideaText,
              status: m?.status ?? ('not_yet_evidenced' as MasteryStatus),
              reason: m?.reason ?? 'Not discussed yet.',
              updatedAt: m?.updatedAt ?? null
            };
          })
        }));

        const sessionRows = db
          .prepare(
            `SELECT * FROM review_sessions
             WHERE learner_id = ? AND chapter_id = ?
             ORDER BY started_at DESC, id DESC`
          )
          .all(learnerId, ch.id) as {
          id: number;
          sitting_id: number;
          model: string;
          status: string;
          summary_text: string | null;
          started_at: string;
          completed_at: string | null;
        }[];

        const reviewSessions = sessionRows.map((s) => {
          const chunkRows = db
            .prepare(
              'SELECT chunk_id FROM sitting_chunks WHERE sitting_id = ? ORDER BY completed_at ASC'
            )
            .all(s.sitting_id) as { chunk_id: string }[];
          const messages = db
            .prepare(
              'SELECT id, role, content, created_at FROM review_messages WHERE session_id = ? ORDER BY id ASC'
            )
            .all(s.id) as {
            id: number;
            role: 'assistant' | 'user';
            content: string;
            created_at: string;
          }[];
          const assessments = db
            .prepare(
              `SELECT chunk_id, idea_index, idea_text, status, reason, updated_at
               FROM idea_assessments WHERE session_id = ? ORDER BY id ASC`
            )
            .all(s.id) as {
            chunk_id: string;
            idea_index: number;
            idea_text: string;
            status: MasteryStatus;
            reason: string;
            updated_at: string;
          }[];
          return {
            id: s.id,
            sittingId: s.sitting_id,
            model: s.model,
            status: s.status,
            summaryText: s.summary_text,
            startedAt: s.started_at,
            completedAt: s.completed_at,
            chunkIds: chunkRows.map((r) => r.chunk_id),
            messages: messages.map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
              createdAt: m.created_at
            })),
            assessments: assessments.map((a) => ({
              chunkId: a.chunk_id,
              ideaIndex: a.idea_index,
              ideaText: a.idea_text,
              status: a.status,
              reason: a.reason,
              updatedAt: a.updated_at
            }))
          };
        });

        const quizRows = db
          .prepare(
            `SELECT id, score, total, answers_json, coaching_json, completed_at
             FROM chapter_quiz_attempts
             WHERE learner_id = ? AND chapter_id = ?
             ORDER BY completed_at DESC, id DESC`
          )
          .all(learnerId, ch.id) as {
          id: number;
          score: number;
          total: number;
          answers_json: string;
          coaching_json: string | null;
          completed_at: string;
        }[];

        const quizAttempts = quizRows.map((q) => {
          const coaching = q.coaching_json
            ? (JSON.parse(q.coaching_json) as { overallCoaching?: string | null })
            : null;
          return {
            id: q.id,
            score: q.score,
            total: q.total,
            results: JSON.parse(q.answers_json) as GradedQuestionResult[],
            overallCoaching: coaching?.overallCoaching ?? null,
            completedAt: q.completed_at
          };
        });

        const exploreRows = db
          .prepare(
            `SELECT activity_index, completed, notes, updated_at
             FROM explore_more_progress
             WHERE learner_id = ? AND chapter_id = ?`
          )
          .all(learnerId, ch.id) as {
          activity_index: number;
          completed: number;
          notes: string;
          updated_at: string;
        }[];
        const exploreMap = new Map(exploreRows.map((r) => [r.activity_index, r]));
        const exploreMore = ch.chapterReview.exploreMore.map((item) => {
          const saved = exploreMap.get(item.index);
          return {
            activityIndex: item.index,
            text: item.text,
            completed: saved ? saved.completed === 1 : false,
            notes: saved?.notes ?? '',
            updatedAt: saved?.updated_at ?? null
          };
        });

        return {
          chapterId: ch.id,
          chapterNumber: ch.chapterNumber,
          title: ch.title,
          progress,
          chunkMatrix,
          reviewSessions,
          quizAttempts,
          exploreMore
        };
      });

      return {
        generatedAt: new Date().toISOString(),
        learner,
        chapters: chapterReports
      };
    }
  );

  app.get('/api/parent/settings', async (req, reply) => {
    if (!requireParent(db, req, reply)) return;
    return { settings: buildSettingsView(db) };
  });

  app.put<{
    Body: {
      openrouterApiKey?: string;
      clearApiKey?: boolean;
      openrouterModel?: string;
      openrouterMaxTokens?: number;
      maxReviewTurns?: number;
      siteTitle?: string;
      newPin?: string;
    };
  }>('/api/parent/settings', async (req, reply) => {
    if (!requireParent(db, req, reply)) return;
    const body = req.body ?? {};

    if (body.clearApiKey) {
      deleteSetting(db, 'openrouter_api_key');
    } else if (typeof body.openrouterApiKey === 'string' && body.openrouterApiKey.trim()) {
      setSetting(db, 'openrouter_api_key', body.openrouterApiKey.trim());
    }

    if (typeof body.openrouterModel === 'string' && body.openrouterModel.trim()) {
      setSetting(db, 'openrouter_model', body.openrouterModel.trim());
    }

    if (body.openrouterMaxTokens !== undefined) {
      const parsed = Number(body.openrouterMaxTokens);
      if (Number.isFinite(parsed)) {
        setSetting(db, 'openrouter_max_tokens', String(clampOpenRouterMaxTokens(parsed)));
      }
    }

    if (body.maxReviewTurns !== undefined) {
      const n = Math.min(20, Math.max(3, Math.round(Number(body.maxReviewTurns))));
      if (Number.isFinite(n)) setSetting(db, 'max_review_turns', String(n));
    }

    if (typeof body.siteTitle === 'string' && body.siteTitle.trim()) {
      setSetting(db, 'site_title', body.siteTitle.trim().slice(0, 60));
    }

    if (typeof body.newPin === 'string' && body.newPin.trim()) {
      const pin = body.newPin.trim();
      if (!/^\d{4,8}$/.test(pin)) {
        return reply.code(400).send({ error: 'New PIN must be 4 to 8 digits.' });
      }
      setParentPin(db, pin);
    }

    return { settings: buildSettingsView(db) };
  });

  app.post<{ Body: { apiKey?: string; model?: string } }>(
    '/api/parent/settings/test-openrouter',
    async (req, reply) => {
      if (!requireParent(db, req, reply)) return;
      const saved = getOpenRouterConfig(db);
      const apiKey = (req.body?.apiKey ?? '').trim() || saved.apiKey;
      const model = (req.body?.model ?? '').trim() || saved.model;
      if (!apiKey) {
        return reply.code(400).send({ error: 'Enter or save an OpenRouter API key first.' });
      }
      try {
        const result = await testOpenRouterConnection(apiKey, model);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'OpenRouter connection test failed.';
        return reply.code(502).send({ ok: false, error: msg });
      }
    }
  );

  app.post<{ Body: { name?: string; avatarColor?: string } }>(
    '/api/parent/learners',
    async (req, reply) => {
      if (!requireParent(db, req, reply)) return;
      const name = (req.body?.name ?? '').trim();
      if (!name || name.length > 32) {
        return reply.code(400).send({ error: 'Name must be 1 to 32 characters.' });
      }
      try {
        const learner = createLearner(db, name, req.body?.avatarColor);
        return reply.code(201).send({ learner });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not create learner.';
        return reply.code(400).send({ error: msg });
      }
    }
  );

  app.patch<{
    Params: { id: string };
    Body: { name?: string; avatarColor?: string; archived?: boolean };
  }>('/api/parent/learners/:id', async (req, reply) => {
    if (!requireParent(db, req, reply)) return;
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return reply.code(400).send({ error: 'Invalid learner ID.' });
    try {
      const learner = updateLearnerProfile(db, id, req.body ?? {});
      if (!learner) return reply.code(404).send({ error: 'Learner not found.' });
      return { learner };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not update learner.';
      return reply.code(400).send({ error: msg });
    }
  });

  app.post('/api/parent/content/reload', async (req, reply) => {
    if (!requireParent(db, req, reply)) return;
    const chapters = content.reload();
    return {
      count: chapters.length,
      chapters: chapters.map((c) => ({
        id: c.id,
        fileName: c.fileName,
        chapterNumber: c.chapterNumber,
        title: c.title,
        chunkCount: c.chunks.length
      }))
    };
  });
}
