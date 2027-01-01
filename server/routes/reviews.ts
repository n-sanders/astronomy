import type { FastifyInstance, FastifyReply } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type {
  IdeaAssessment,
  LoadedChapter,
  ParsedChunk,
  ReviewMessage,
  ReviewSessionDetail,
  ReviewWarning
} from '../../shared/types.js';
import type { ContentLoader } from '../services/contentLoader.js';
import {
  callOpenRouter,
  getOpenRouterConfig,
  OpenRouterTokenLimitError
} from '../services/openRouter.js';
import { getActiveSitting, getLearnerById } from '../services/progressService.js';
import {
  buildOpenRouterMessages,
  parseSocraticResponse
} from '../services/socraticEngine.js';

interface SessionRow {
  id: number;
  sitting_id: number;
  learner_id: number;
  chapter_id: string;
  model: string;
  status: 'in_progress' | 'completed';
  summary_text: string | null;
  started_at: string;
  completed_at: string | null;
}

interface ReviewActionResult {
  session: ReviewSessionDetail;
  warning?: ReviewWarning;
}

function getSittingChunksForSession(
  db: DatabaseSync,
  sittingId: number,
  chapter: LoadedChapter
): ParsedChunk[] {
  const rows = db
    .prepare(
      'SELECT chunk_id FROM sitting_chunks WHERE sitting_id = ? ORDER BY completed_at ASC, rowid ASC'
    )
    .all(sittingId) as { chunk_id: string }[];
  const chunkMap = new Map(chapter.chunks.map((c) => [c.id, c]));
  return rows
    .map((r) => chunkMap.get(r.chunk_id))
    .filter((c): c is ParsedChunk => Boolean(c));
}

function getSessionMessages(db: DatabaseSync, sessionId: number): ReviewMessage[] {
  const rows = db
    .prepare(
      'SELECT id, role, content, created_at FROM review_messages WHERE session_id = ? ORDER BY id ASC'
    )
    .all(sessionId) as {
    id: number;
    role: 'assistant' | 'user';
    content: string;
    created_at: string;
  }[];
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    createdAt: r.created_at
  }));
}

function getSessionAssessments(db: DatabaseSync, sessionId: number): IdeaAssessment[] {
  const rows = db
    .prepare(
      `SELECT chunk_id, idea_index, idea_text, status, reason, updated_at
       FROM idea_assessments
       WHERE session_id = ?
       ORDER BY id ASC`
    )
    .all(sessionId) as {
    chunk_id: string;
    idea_index: number;
    idea_text: string;
    status: IdeaAssessment['status'];
    reason: string;
    updated_at: string;
  }[];
  return rows.map((r) => ({
    chunkId: r.chunk_id,
    ideaIndex: r.idea_index,
    ideaText: r.idea_text,
    status: r.status,
    reason: r.reason,
    updatedAt: r.updated_at
  }));
}

function upsertAssessments(
  db: DatabaseSync,
  sessionId: number,
  learnerId: number,
  chapterId: string,
  chunks: ParsedChunk[],
  assessments: {
    chunkId: string;
    ideaIndex: number;
    status: IdeaAssessment['status'];
    reason: string;
  }[]
): void {
  const chunkMap = new Map(chunks.map((c) => [c.id, c]));
  const stmt = db.prepare(
    `INSERT INTO idea_assessments
       (session_id, learner_id, chapter_id, chunk_id, idea_index, idea_text, status, reason, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(session_id, chunk_id, idea_index) DO UPDATE SET
       status = excluded.status,
       reason = excluded.reason,
       updated_at = datetime('now')`
  );

  for (const a of assessments) {
    const chunk = chunkMap.get(a.chunkId);
    const ideaText = chunk?.keyIdeas[a.ideaIndex];
    if (!ideaText) continue;
    stmt.run(
      sessionId,
      learnerId,
      chapterId,
      a.chunkId,
      a.ideaIndex,
      ideaText,
      a.status,
      a.reason
    );
  }
}

function loadSessionDetail(
  db: DatabaseSync,
  content: ContentLoader,
  sessionId: number
): ReviewSessionDetail | null {
  const row = db
    .prepare('SELECT * FROM review_sessions WHERE id = ?')
    .get(sessionId) as unknown as SessionRow | undefined;
  if (!row) return null;

  const chapter = content.getById(row.chapter_id);
  if (!chapter) return null;

  const chunks = getSittingChunksForSession(db, row.sitting_id, chapter);
  const messages = getSessionMessages(db, row.id);
  const assessments = getSessionAssessments(db, row.id);
  const { maxReviewTurns } = getOpenRouterConfig(db);
  const turnCount = messages.filter((m) => m.role === 'user').length;

  return {
    id: row.id,
    sittingId: row.sitting_id,
    learnerId: row.learner_id,
    chapterId: row.chapter_id,
    chapterTitle: chapter.title,
    model: row.model,
    status: row.status,
    summaryText: row.summary_text,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    chunkIds: chunks.map((c) => c.id),
    chunks: chunks.map((c) => ({
      id: c.id,
      title: c.title,
      reviewableText: c.reviewableText,
      keyIdeas: c.keyIdeas
    })),
    messages,
    assessments,
    turnCount,
    maxTurns: maxReviewTurns
  };
}

function buildTokenLimitWarning(maxTokens: number, wasTruncatedJson: boolean): ReviewWarning {
  return {
    code: 'token_limit',
    maxTokens,
    message: wasTruncatedJson
      ? `The tutor's response hit the max output token limit (${maxTokens} tokens), so part of the reply or assessment was cut off. A parent can increase Max Output Tokens in Parent Dashboard → Settings.`
      : `The tutor's response reached the max output token limit (${maxTokens} tokens). A parent can increase Max Output Tokens in Parent Dashboard → Settings if replies seem cut off.`
  };
}

function sendOpenRouterError(reply: FastifyReply, err: unknown) {
  if (err instanceof OpenRouterTokenLimitError) {
    return reply.code(502).send({
      error: err.message,
      code: err.code,
      maxTokens: err.maxTokens
    });
  }
  const msg = err instanceof Error ? err.message : 'OpenRouter request failed.';
  return reply.code(502).send({ error: msg });
}

export function registerReviewRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  content: ContentLoader
): void {
  const inflightOpenings = new Map<number, Promise<ReviewActionResult>>();

  async function generateOpening(sessionId: number): Promise<ReviewActionResult> {
    const existingPromise = inflightOpenings.get(sessionId);
    if (existingPromise) return existingPromise;

    const promise = (async (): Promise<ReviewActionResult> => {
      const detail = loadSessionDetail(db, content, sessionId);
      if (!detail) {
        throw Object.assign(new Error('Review session not found.'), { httpStatus: 404 });
      }
      if (detail.status === 'completed' || detail.messages.length > 0) {
        return { session: detail };
      }

      const config = getOpenRouterConfig(db);
      if (!config.apiKey) {
        throw Object.assign(
          new Error(
            'OpenRouter API key is not configured yet. Ask a parent to add it in Parent Dashboard -> Settings.'
          ),
          { httpStatus: 503 }
        );
      }

      const chapter = content.getById(detail.chapterId)!;
      const sittingChunks = getSittingChunksForSession(db, detail.sittingId, chapter);
      const promptMessages = buildOpenRouterMessages(chapter, sittingChunks, [], {
        turnCount: 0,
        maxTurns: config.maxReviewTurns
      });

      const llmResult = await callOpenRouter({
        apiKey: config.apiKey,
        model: config.model,
        messages: promptMessages,
        temperature: 0.5,
        maxTokens: config.maxTokens,
        jsonMode: true
      });

      const parsed = parseSocraticResponse(llmResult.content, sittingChunks, detail.assessments);
      const hitLimit = llmResult.finishReason === 'length' || parsed.wasTruncated;
      const warning = hitLimit
        ? buildTokenLimitWarning(config.maxTokens, parsed.wasTruncated)
        : undefined;

      db.exec('BEGIN;');
      try {
        // Guard against duplicate insertion if another request somehow completed first
        const currentMessages = getSessionMessages(db, sessionId);
        if (currentMessages.length === 0) {
          db.prepare(`UPDATE review_sessions SET model = ? WHERE id = ?`).run(
            llmResult.model,
            sessionId
          );
          db.prepare(
            `INSERT INTO review_messages (session_id, role, content) VALUES (?, 'assistant', ?)`
          ).run(sessionId, parsed.reply);
          upsertAssessments(
            db,
            sessionId,
            detail.learnerId,
            detail.chapterId,
            sittingChunks,
            parsed.assessments
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      const updated = loadSessionDetail(db, content, sessionId)!;
      return warning ? { session: updated, warning } : { session: updated };
    })();

    inflightOpenings.set(sessionId, promise);
    try {
      return await promise;
    } finally {
      inflightOpenings.delete(sessionId);
    }
  }

  async function generateReplyForHistory(
    detail: ReviewSessionDetail
  ): Promise<ReviewActionResult> {
    const chapter = content.getById(detail.chapterId)!;
    const sittingChunks = getSittingChunksForSession(db, detail.sittingId, chapter);
    const config = getOpenRouterConfig(db);
    if (!config.apiKey) {
      throw Object.assign(new Error('OpenRouter API key is not configured.'), {
        httpStatus: 503
      });
    }

    const updatedHistory = getSessionMessages(db, detail.id);
    const turnCount = updatedHistory.filter((m) => m.role === 'user').length;
    const hitTurnCap = turnCount >= config.maxReviewTurns;

    const promptMessages = buildOpenRouterMessages(chapter, sittingChunks, updatedHistory, {
      turnCount,
      maxTurns: config.maxReviewTurns,
      wrappingUp: hitTurnCap
    });

    const llmResult = await callOpenRouter({
      apiKey: config.apiKey,
      model: config.model,
      messages: promptMessages,
      temperature: 0.5,
      maxTokens: config.maxTokens,
      jsonMode: true
    });

    const parsed = parseSocraticResponse(llmResult.content, sittingChunks, detail.assessments);
    const hitLimit = llmResult.finishReason === 'length' || parsed.wasTruncated;
    const warning = hitLimit
      ? buildTokenLimitWarning(config.maxTokens, parsed.wasTruncated)
      : undefined;
    const shouldFinish = parsed.readyToWrapUp || hitTurnCap;

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO review_messages (session_id, role, content) VALUES (?, 'assistant', ?)`
      ).run(detail.id, parsed.reply);

      upsertAssessments(
        db,
        detail.id,
        detail.learnerId,
        detail.chapterId,
        sittingChunks,
        parsed.assessments
      );

      if (shouldFinish) {
        const summary =
          parsed.summaryText ||
          'Great work reflecting on your reading today! Your responses have been saved.';
        db.prepare(
          `UPDATE review_sessions
           SET status = 'completed', summary_text = ?, completed_at = datetime('now')
           WHERE id = ?`
        ).run(summary, detail.id);
        db.prepare(
          `UPDATE sittings
           SET status = 'completed', completed_at = datetime('now')
           WHERE id = ?`
        ).run(detail.sittingId);
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const updated = loadSessionDetail(db, content, detail.id)!;
    return warning ? { session: updated, warning } : { session: updated };
  }

  app.post<{ Body: { learnerId?: number; chapterId?: string } }>(
    '/api/reviews/start',
    async (req, reply) => {
      const learnerId = Number(req.body?.learnerId);
      const chapterId = String(req.body?.chapterId ?? '');
      if (!Number.isFinite(learnerId) || !getLearnerById(db, learnerId)) {
        return reply.code(400).send({ error: 'Valid learnerId is required.' });
      }
      const chapter = content.getById(chapterId);
      if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });

      const sitting = getActiveSitting(db, learnerId, chapter.id);
      if (!sitting || sitting.chunkIds.length === 0) {
        return reply.code(400).send({
          error: 'Finish at least one reading part in this sitting before starting a review.'
        });
      }

      // Resume existing in-progress review session if present
      if (sitting.activeReviewSessionId) {
        const existing = loadSessionDetail(db, content, sitting.activeReviewSessionId);
        if (existing) return { session: existing };
      }

      const config = getOpenRouterConfig(db);
      if (!config.apiKey) {
        return reply.code(503).send({
          error:
            'OpenRouter API key is not configured yet. Ask a parent to add it in Parent Dashboard -> Settings.'
        });
      }

      const sittingChunks = getSittingChunksForSession(db, sitting.id, chapter);
      const baselineAssessments = sittingChunks.flatMap((chunk) =>
        chunk.keyIdeas.map((_idea, ideaIndex) => ({
          chunkId: chunk.id,
          ideaIndex,
          status: 'not_yet_evidenced' as const,
          reason: 'Not discussed yet.'
        }))
      );

      db.exec('BEGIN;');
      let sessionId = 0;
      try {
        db.prepare(`UPDATE sittings SET status = 'reviewing' WHERE id = ?`).run(sitting.id);
        const info = db
          .prepare(
            `INSERT INTO review_sessions (sitting_id, learner_id, chapter_id, model, status)
             VALUES (?, ?, ?, ?, 'in_progress')`
          )
          .run(sitting.id, learnerId, chapter.id, config.model);
        sessionId = Number(info.lastInsertRowid);

        upsertAssessments(
          db,
          sessionId,
          learnerId,
          chapter.id,
          sittingChunks,
          baselineAssessments
        );
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      const detail = loadSessionDetail(db, content, sessionId);
      return reply.code(201).send({ session: detail });
    }
  );

  app.post<{ Params: { sessionId: string } }>(
    '/api/reviews/:sessionId/opening',
    async (req, reply) => {
      const sessionId = Number.parseInt(req.params.sessionId, 10);
      if (!Number.isFinite(sessionId)) {
        return reply.code(400).send({ error: 'Invalid session ID.' });
      }
      try {
        return await generateOpening(sessionId);
      } catch (err) {
        const status = (err as { httpStatus?: number })?.httpStatus;
        if (status === 404 || status === 503) {
          return reply.code(status).send({ error: (err as Error).message });
        }
        return sendOpenRouterError(reply, err);
      }
    }
  );

  app.get<{ Params: { sessionId: string } }>('/api/reviews/:sessionId', async (req, reply) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return reply.code(400).send({ error: 'Invalid session ID.' });
    }
    const detail = loadSessionDetail(db, content, sessionId);
    if (!detail) return reply.code(404).send({ error: 'Review session not found.' });
    return { session: detail };
  });

  app.post<{ Params: { sessionId: string }; Body: { content?: string } }>(
    '/api/reviews/:sessionId/message',
    async (req, reply) => {
      const sessionId = Number.parseInt(req.params.sessionId, 10);
      if (!Number.isFinite(sessionId)) {
        return reply.code(400).send({ error: 'Invalid session ID.' });
      }
      const text = (req.body?.content ?? '').trim();
      if (!text) {
        return reply.code(400).send({ error: 'Please type a response before sending.' });
      }

      const detail = loadSessionDetail(db, content, sessionId);
      if (!detail) return reply.code(404).send({ error: 'Review session not found.' });
      if (detail.status === 'completed') {
        return reply.code(400).send({ error: 'This review session is already completed.' });
      }

      const config = getOpenRouterConfig(db);
      if (!config.apiKey) {
        return reply.code(503).send({ error: 'OpenRouter API key is not configured.' });
      }

      // Append learner's message immediately so it is never lost even if LLM fails
      db.prepare(
        `INSERT INTO review_messages (session_id, role, content) VALUES (?, 'user', ?)`
      ).run(sessionId, text);

      try {
        return await generateReplyForHistory(detail);
      } catch (err) {
        const status = (err as { httpStatus?: number })?.httpStatus;
        if (status === 503) {
          return reply.code(503).send({ error: (err as Error).message });
        }
        return sendOpenRouterError(reply, err);
      }
    }
  );

  app.post<{ Params: { sessionId: string } }>(
    '/api/reviews/:sessionId/retry',
    async (req, reply) => {
      const sessionId = Number.parseInt(req.params.sessionId, 10);
      if (!Number.isFinite(sessionId)) {
        return reply.code(400).send({ error: 'Invalid session ID.' });
      }
      const detail = loadSessionDetail(db, content, sessionId);
      if (!detail) return reply.code(404).send({ error: 'Review session not found.' });
      if (detail.status === 'completed') return { session: detail };

      try {
        if (detail.messages.length === 0) {
          return await generateOpening(sessionId);
        }
        const lastMsg = detail.messages[detail.messages.length - 1];
        if (lastMsg.role === 'user') {
          return await generateReplyForHistory(detail);
        }
        return { session: detail };
      } catch (err) {
        const status = (err as { httpStatus?: number })?.httpStatus;
        if (status === 404 || status === 503) {
          return reply.code(status).send({ error: (err as Error).message });
        }
        return sendOpenRouterError(reply, err);
      }
    }
  );

  app.post<{ Params: { sessionId: string } }>(
    '/api/reviews/:sessionId/finish',
    async (req, reply) => {
      const sessionId = Number.parseInt(req.params.sessionId, 10);
      if (!Number.isFinite(sessionId)) {
        return reply.code(400).send({ error: 'Invalid session ID.' });
      }
      const detail = loadSessionDetail(db, content, sessionId);
      if (!detail) return reply.code(404).send({ error: 'Review session not found.' });
      if (detail.status === 'completed') return { session: detail };

      const chapter = content.getById(detail.chapterId)!;
      const sittingChunks = getSittingChunksForSession(db, detail.sittingId, chapter);
      const config = getOpenRouterConfig(db);

      let closingSummary =
        'Review wrapped up. Any ideas not yet discussed remain marked as not yet evidenced.';
      let warning: ReviewWarning | undefined;

      // If the learner wrote at least one answer and OpenRouter is configured, run a quick wrap-up pass
      if (detail.turnCount > 0 && config.apiKey) {
        try {
          const promptMessages = buildOpenRouterMessages(
            chapter,
            sittingChunks,
            detail.messages,
            {
              turnCount: detail.turnCount,
              maxTurns: config.maxReviewTurns,
              wrappingUp: true
            }
          );
          const llmResult = await callOpenRouter({
            apiKey: config.apiKey,
            model: config.model,
            messages: promptMessages,
            temperature: 0.4,
            maxTokens: config.maxTokens,
            jsonMode: true
          });
          const parsed = parseSocraticResponse(
            llmResult.content,
            sittingChunks,
            detail.assessments
          );
          const hitLimit = llmResult.finishReason === 'length' || parsed.wasTruncated;
          if (hitLimit) {
            warning = buildTokenLimitWarning(config.maxTokens, parsed.wasTruncated);
          }
          db.prepare(
            `INSERT INTO review_messages (session_id, role, content) VALUES (?, 'assistant', ?)`
          ).run(sessionId, parsed.reply);
          upsertAssessments(
            db,
            sessionId,
            detail.learnerId,
            detail.chapterId,
            sittingChunks,
            parsed.assessments
          );
          if (parsed.summaryText) closingSummary = parsed.summaryText;
        } catch (err) {
          if (err instanceof OpenRouterTokenLimitError) {
            warning = buildTokenLimitWarning(err.maxTokens, true);
          }
          // Graceful wrap-up without failing the student's exit
        }
      }

      db.exec('BEGIN;');
      try {
        db.prepare(
          `UPDATE review_sessions
           SET status = 'completed', summary_text = ?, completed_at = datetime('now')
           WHERE id = ?`
        ).run(closingSummary, sessionId);
        db.prepare(
          `UPDATE sittings
           SET status = 'completed', completed_at = datetime('now')
           WHERE id = ?`
        ).run(detail.sittingId);
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      const updated = loadSessionDetail(db, content, sessionId)!;
      return warning ? { session: updated, warning } : { session: updated };
    }
  );
}
