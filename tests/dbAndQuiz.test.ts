import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../server/index.js';
import { createDatabase } from '../server/db/index.js';
import {
  createParentSessionToken,
  setParentPin,
  verifyParentPin,
  verifyParentSessionToken
} from '../server/services/auth.js';
import { ContentLoader } from '../server/services/contentLoader.js';
import {
  buildChapterProgressSummary,
  createLearner,
  recordChunkCompletion
} from '../server/services/progressService.js';
import { gradeChapterQuiz } from '../server/services/quizGrader.js';

const loader = new ContentLoader(path.resolve(process.cwd(), 'content'));
const chapter1 = loader.getAll()[0];

describe('SQLite progress, sitting isolation, auth, and quiz grading', () => {
  it('isolates revisiting an already-completed chunk from the active sitting', () => {
    const db = createDatabase(':memory:');
    try {
      const kid = createLearner(db, 'Ada');

      const r1 = recordChunkCompletion(db, kid.id, chapter1.id, 'moon-01', { readSeconds: 90 });
      expect(r1.wasRevisit).toBe(false);
      expect(r1.sitting?.chunkIds).toEqual(['moon-01']);

      const r2 = recordChunkCompletion(db, kid.id, chapter1.id, 'moon-02', { readSeconds: 120 });
      expect(r2.wasRevisit).toBe(false);
      expect(r2.sitting?.chunkIds).toEqual(['moon-01', 'moon-02']);

      // Complete the sitting as if review finished
      db.prepare(`UPDATE sittings SET status = 'completed' WHERE id = ?`).run(r2.sitting!.id);

      // Revisit moon-01 without includeInSitting -> should NOT create a new sitting
      const revisit = recordChunkCompletion(db, kid.id, chapter1.id, 'moon-01', {
        readSeconds: 30
      });
      expect(revisit.wasRevisit).toBe(true);
      expect(revisit.sitting).toBeNull();

      // Explicit includeInSitting -> creates sitting with moon-01
      const explicit = recordChunkCompletion(db, kid.id, chapter1.id, 'moon-01', {
        includeInSitting: true
      });
      expect(explicit.sitting?.chunkIds).toEqual(['moon-01']);

      const summary = buildChapterProgressSummary(db, kid.id, chapter1);
      expect(summary.completedChunkIds).toEqual(['moon-01', 'moon-02']);
      expect(summary.nextChunkId).toBe('moon-03');
    } finally {
      db.close();
    }
  });

  it('hashes parent PINs and validates signed session tokens', () => {
    const db = createDatabase(':memory:');
    try {
      setParentPin(db, '2468');
      expect(verifyParentPin(db, '2468')).toBe(true);
      expect(verifyParentPin(db, '1234')).toBe(false);

      const token = createParentSessionToken(db);
      expect(verifyParentSessionToken(db, token)).toBe(true);
      expect(verifyParentSessionToken(db, token + 'x')).toBe(false);
    } finally {
      db.close();
    }
  });

  it('grades Chapter 1 objective questions accurately including fill-in-the-blank variants', () => {
    const graded = gradeChapterQuiz(chapter1, {
      'ch1-q1': 'False',
      'ch1-q2': 'B',
      'ch1-q3': 'True',
      'ch1-q4': 'B',
      'ch1-q5': 'B',
      'ch1-q6': 'False',
      'ch1-q7': 'True',
      'ch1-q8': 'Total Solar Eclipse', // acceptable variant, mixed case
      'ch1-q9': 'A',
      'ch1-q10': 'C',
      'ch1-q11': 'Harvest', // mixed case
      'ch1-q12': 'False' // intentional mistake
    });

    expect(graded.total).toBe(12);
    expect(graded.score).toBe(11);
    expect(graded.results.find((r) => r.questionId === 'ch1-q8')?.isCorrect).toBe(true);
    expect(graded.results.find((r) => r.questionId === 'ch1-q11')?.isCorrect).toBe(true);
    expect(graded.results.find((r) => r.questionId === 'ch1-q12')?.isCorrect).toBe(false);
  });

  it('returns estimatedMinutes and keyConcepts for each chunk on GET /api/chapters/:chapterId', async () => {
    const { app } = await buildServer({
      contentDir: path.resolve(process.cwd(), 'content'),
      dbPath: ':memory:'
    });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/chapters/${encodeURIComponent(chapter1.id)}`
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        chapter: {
          chunks: { id: string; estimatedMinutes: number; keyConcepts: string[] }[];
        };
      };
      expect(body.chapter.chunks.length).toBe(chapter1.chunks.length);
      const moon02 = body.chapter.chunks.find((c) => c.id === 'moon-02');
      expect(moon02?.estimatedMinutes).toBeGreaterThanOrEqual(1);
      expect(moon02?.keyConcepts).toEqual([
        'Lunar seas (maria)',
        'Mare Crisium as a landmark',
        'Sea of Tranquility and Apollo 11'
      ]);
    } finally {
      await app.close();
    }
  });
});
