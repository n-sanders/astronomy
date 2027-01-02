import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { ContentLoader } from '../services/contentLoader.js';
import {
  buildChapterProgressSummary,
  getLearnerById,
  recordChunkCompletion,
  recordChunkRevisit
} from '../services/progressService.js';

export function registerChapterRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  content: ContentLoader
): void {
  app.get<{ Querystring: { learnerId?: string } }>('/api/chapters', async (req, reply) => {
    const chapters = content.getAll();
    const learnerId = req.query.learnerId ? Number.parseInt(req.query.learnerId, 10) : null;

    if (learnerId !== null) {
      if (!Number.isFinite(learnerId) || !getLearnerById(db, learnerId)) {
        return reply.code(404).send({ error: 'Learner not found.' });
      }
      return {
        chapters: chapters.map((ch) => buildChapterProgressSummary(db, learnerId, ch))
      };
    }

    return {
      chapters: chapters.map((ch) => ({
        chapterId: ch.id,
        chapterNumber: ch.chapterNumber,
        title: ch.title,
        coverImage: ch.coverImage,
        totalChunks: ch.chunks.length
      }))
    };
  });

  app.get<{ Params: { chapterId: string }; Querystring: { learnerId?: string } }>(
    '/api/chapters/:chapterId',
    async (req, reply) => {
      const chapter = content.getById(req.params.chapterId);
      if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });

      const learnerId = req.query.learnerId ? Number.parseInt(req.query.learnerId, 10) : null;
      const progress =
        learnerId !== null && Number.isFinite(learnerId)
          ? buildChapterProgressSummary(db, learnerId, chapter)
          : null;

      return {
        chapter: {
          id: chapter.id,
          chapterNumber: chapter.chapterNumber,
          title: chapter.title,
          coverImage: chapter.coverImage,
          openerMedia: chapter.openerMedia ?? null,
          chunks: chapter.chunks.map((c) => ({
            id: c.id,
            index: c.index,
            title: c.title,
            wordCount: c.wordCount,
            estimatedMinutes: c.estimatedMinutes,
            keyIdeaCount: c.keyIdeas.length,
            keyConcepts: c.keyConcepts
          })),
          hasChapterReview: chapter.chapterReview.questions.length > 0
        },
        progress
      };
    }
  );

  app.get<{ Params: { chapterId: string; chunkId: string } }>(
    '/api/chapters/:chapterId/chunks/:chunkId',
    async (req, reply) => {
      const chapter = content.getById(req.params.chapterId);
      if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });

      const chunkIdx = chapter.chunks.findIndex((c) => c.id === req.params.chunkId);
      if (chunkIdx === -1) return reply.code(404).send({ error: 'Section not found.' });

      const chunk = chapter.chunks[chunkIdx];
      return {
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        totalChunks: chapter.chunks.length,
        chunk: {
          id: chunk.id,
          index: chunk.index,
          title: chunk.title,
          wordCount: chunk.wordCount,
          estimatedMinutes: chunk.estimatedMinutes,
          keyConcepts: chunk.keyConcepts,
          blocks: chunk.blocks
        },
        prevChunkId: chunkIdx > 0 ? chapter.chunks[chunkIdx - 1].id : null,
        nextChunkId:
          chunkIdx < chapter.chunks.length - 1 ? chapter.chunks[chunkIdx + 1].id : null
      };
    }
  );

  app.post<{
    Params: { chapterId: string; chunkId: string };
    Body: { learnerId?: number; readSeconds?: number; includeInSitting?: boolean };
  }>('/api/chapters/:chapterId/chunks/:chunkId/complete', async (req, reply) => {
    const chapter = content.getById(req.params.chapterId);
    if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });

    const chunk = chapter.chunks.find((c) => c.id === req.params.chunkId);
    if (!chunk) return reply.code(404).send({ error: 'Section not found.' });

    const learnerId = Number(req.body?.learnerId);
    if (!Number.isFinite(learnerId) || !getLearnerById(db, learnerId)) {
      return reply.code(400).send({ error: 'Valid learnerId is required.' });
    }

    const result = recordChunkCompletion(db, learnerId, chapter.id, chunk.id, {
      readSeconds: req.body?.readSeconds,
      includeInSitting: req.body?.includeInSitting
    });

    const summary = buildChapterProgressSummary(db, learnerId, chapter);
    return {
      wasRevisit: result.wasRevisit,
      sitting: result.sitting,
      progress: summary
    };
  });

  app.post<{
    Params: { chapterId: string; chunkId: string };
    Body: { learnerId?: number };
  }>('/api/chapters/:chapterId/chunks/:chunkId/revisit', async (req, reply) => {
    const chapter = content.getById(req.params.chapterId);
    if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });
    const learnerId = Number(req.body?.learnerId);
    if (!Number.isFinite(learnerId) || !getLearnerById(db, learnerId)) {
      return reply.code(400).send({ error: 'Valid learnerId is required.' });
    }
    recordChunkRevisit(db, learnerId, chapter.id, req.params.chunkId);
    return { ok: true };
  });
}
