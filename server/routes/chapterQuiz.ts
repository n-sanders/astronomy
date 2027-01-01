import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ChapterQuizAttemptDetail,
  ExploreMoreItemState,
  GradedQuestionResult
} from '../../shared/types.js';
import type { ContentLoader } from '../services/contentLoader.js';
import { getOpenRouterConfig } from '../services/openRouter.js';
import { getLearnerById } from '../services/progressService.js';
import {
  generateMissedQuestionCoaching,
  gradeChapterQuiz
} from '../services/quizGrader.js';

export function registerChapterQuizRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  content: ContentLoader
): void {
  app.get<{ Params: { chapterId: string }; Querystring: { learnerId?: string } }>(
    '/api/chapters/:chapterId/review',
    async (req, reply) => {
      const chapter = content.getById(req.params.chapterId);
      if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });

      const learnerId = req.query.learnerId ? Number.parseInt(req.query.learnerId, 10) : null;
      if (learnerId === null || !Number.isFinite(learnerId) || !getLearnerById(db, learnerId)) {
        return reply.code(400).send({ error: 'Valid learnerId is required.' });
      }

      const attemptRows = db
        .prepare(
          `SELECT id, learner_id, chapter_id, score, total, answers_json, coaching_json, completed_at
           FROM chapter_quiz_attempts
           WHERE learner_id = ? AND chapter_id = ?
           ORDER BY completed_at DESC, id DESC LIMIT 10`
        )
        .all(learnerId, chapter.id) as {
        id: number;
        learner_id: number;
        chapter_id: string;
        score: number;
        total: number;
        answers_json: string;
        coaching_json: string | null;
        completed_at: string;
      }[];

      const attempts: ChapterQuizAttemptDetail[] = attemptRows.map((row) => {
        const results = JSON.parse(row.answers_json) as GradedQuestionResult[];
        const coaching = row.coaching_json
          ? (JSON.parse(row.coaching_json) as { overallCoaching?: string | null })
          : null;
        return {
          id: row.id,
          learnerId: row.learner_id,
          chapterId: row.chapter_id,
          score: row.score,
          total: row.total,
          results,
          overallCoaching: coaching?.overallCoaching ?? null,
          completedAt: row.completed_at
        };
      });

      const exploreRows = db
        .prepare(
          `SELECT activity_index, completed, notes, updated_at
           FROM explore_more_progress
           WHERE learner_id = ? AND chapter_id = ?`
        )
        .all(learnerId, chapter.id) as {
        activity_index: number;
        completed: number;
        notes: string;
        updated_at: string;
      }[];

      const exploreMap = new Map(exploreRows.map((r) => [r.activity_index, r]));
      const exploreMore: ExploreMoreItemState[] = chapter.chapterReview.exploreMore.map(
        (item) => {
          const saved = exploreMap.get(item.index);
          return {
            activityIndex: item.index,
            text: item.text,
            completed: saved ? saved.completed === 1 : false,
            notes: saved?.notes ?? '',
            updatedAt: saved?.updated_at ?? null
          };
        }
      );

      // Extract opening Explore questions from chunk 1 (if present) so Discover pairs nicely with them
      const exploreQuestions: string[] = [];
      for (const chunk of chapter.chunks) {
        for (const block of chunk.blocks) {
          if (block.kind === 'explore') {
            exploreQuestions.push(...block.questions);
          }
        }
      }

      return {
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        exploreQuestions,
        discoverAnswers: chapter.chapterReview.discoverAnswers,
        questions: chapter.chapterReview.questions.map((q) => ({
          id: q.id,
          number: q.number,
          type: q.type,
          prompt: q.prompt,
          options: q.options,
          relatedChunkId: q.relatedChunkId,
          hasAnswerKey: Boolean(q.answer)
        })),
        attempts,
        exploreMore
      };
    }
  );

  app.post<{
    Params: { chapterId: string };
    Body: { learnerId?: number; answers?: Record<string, string>; requestCoaching?: boolean };
  }>('/api/chapters/:chapterId/review/submit', async (req, reply) => {
    const chapter = content.getById(req.params.chapterId);
    if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });

    const learnerId = Number(req.body?.learnerId);
    if (!Number.isFinite(learnerId) || !getLearnerById(db, learnerId)) {
      return reply.code(400).send({ error: 'Valid learnerId is required.' });
    }

    const answers = req.body?.answers ?? {};
    const graded = gradeChapterQuiz(chapter, answers);

    let overallCoaching: string | null = null;
    if (req.body?.requestCoaching !== false && graded.score < graded.total) {
      const config = getOpenRouterConfig(db);
      if (config.apiKey) {
        const coaching = await generateMissedQuestionCoaching({
          chapter,
          results: graded.results,
          apiKey: config.apiKey,
          model: config.model,
          maxTokens: config.maxTokens
        });
        overallCoaching = coaching.overallCoaching;
        for (const r of graded.results) {
          if (!r.isCorrect && coaching.perQuestionCoaching[r.questionId]) {
            r.coaching = coaching.perQuestionCoaching[r.questionId];
          }
        }
      }
    }

    const info = db
      .prepare(
        `INSERT INTO chapter_quiz_attempts
           (learner_id, chapter_id, score, total, answers_json, coaching_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        learnerId,
        chapter.id,
        graded.score,
        graded.total,
        JSON.stringify(graded.results),
        JSON.stringify({ overallCoaching })
      );

    const row = db
      .prepare('SELECT completed_at FROM chapter_quiz_attempts WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as { completed_at: string };

    const attempt: ChapterQuizAttemptDetail = {
      id: Number(info.lastInsertRowid),
      learnerId,
      chapterId: chapter.id,
      score: graded.score,
      total: graded.total,
      results: graded.results,
      overallCoaching,
      completedAt: row.completed_at
    };

    return reply.code(201).send({ attempt });
  });

  app.put<{
    Params: { chapterId: string; activityIndex: string };
    Body: { learnerId?: number; completed?: boolean; notes?: string };
  }>('/api/chapters/:chapterId/explore-more/:activityIndex', async (req, reply) => {
    const chapter = content.getById(req.params.chapterId);
    if (!chapter) return reply.code(404).send({ error: 'Chapter not found.' });

    const activityIndex = Number.parseInt(req.params.activityIndex, 10);
    if (
      !Number.isFinite(activityIndex) ||
      activityIndex < 0 ||
      activityIndex >= chapter.chapterReview.exploreMore.length
    ) {
      return reply.code(400).send({ error: 'Invalid activity index.' });
    }

    const learnerId = Number(req.body?.learnerId);
    if (!Number.isFinite(learnerId) || !getLearnerById(db, learnerId)) {
      return reply.code(400).send({ error: 'Valid learnerId is required.' });
    }

    const completed = req.body?.completed ? 1 : 0;
    const notes = (req.body?.notes ?? '').slice(0, 4000);

    db.prepare(
      `INSERT INTO explore_more_progress (learner_id, chapter_id, activity_index, completed, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(learner_id, chapter_id, activity_index) DO UPDATE SET
         completed = excluded.completed,
         notes = excluded.notes,
         updated_at = datetime('now')`
    ).run(learnerId, chapter.id, activityIndex, completed, notes);

    return { ok: true, activityIndex, completed: completed === 1, notes };
  });
}
