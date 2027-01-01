import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_PREFERENCES,
  type ChapterProgressSummary,
  type Learner,
  type LearnerPreferences,
  type LoadedChapter,
  type SittingState
} from '../../shared/types.js';

const AVATAR_PALETTE = [
  '#3b6ea5',
  '#2d7d6f',
  '#8c5a3c',
  '#6a4c93',
  '#b55d4c',
  '#4f6d7a'
];

interface LearnerRow {
  id: number;
  name: string;
  avatar_color: string;
  preferences_json: string;
  archived: number;
  created_at: string;
}

function parsePreferences(raw: string): LearnerPreferences {
  try {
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

function mapLearner(row: LearnerRow): Learner {
  return {
    id: row.id,
    name: row.name,
    avatarColor: row.avatar_color,
    preferences: parsePreferences(row.preferences_json),
    archived: row.archived === 1,
    createdAt: row.created_at
  };
}

export function listLearners(db: DatabaseSync, includeArchived = false): Learner[] {
  const rows = db
    .prepare(
      includeArchived
        ? 'SELECT * FROM learners ORDER BY archived ASC, name ASC'
        : 'SELECT * FROM learners WHERE archived = 0 ORDER BY name ASC'
    )
    .all() as unknown as LearnerRow[];
  return rows.map(mapLearner);
}

export function getLearnerById(db: DatabaseSync, id: number): Learner | null {
  const row = db
    .prepare('SELECT * FROM learners WHERE id = ?')
    .get(id) as unknown as LearnerRow | undefined;
  return row ? mapLearner(row) : null;
}

export function createLearner(db: DatabaseSync, name: string, avatarColor?: string): Learner {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Learner name cannot be empty.');
  const countRow = db.prepare('SELECT COUNT(*) as c FROM learners').get() as { c: number };
  const color = avatarColor || AVATAR_PALETTE[countRow.c % AVATAR_PALETTE.length];
  const info = db
    .prepare(
      'INSERT INTO learners (name, avatar_color, preferences_json) VALUES (?, ?, ?)'
    )
    .run(cleanName, color, JSON.stringify(DEFAULT_PREFERENCES));
  return getLearnerById(db, Number(info.lastInsertRowid))!;
}

export function updateLearnerPreferences(
  db: DatabaseSync,
  learnerId: number,
  partial: Partial<LearnerPreferences>
): Learner | null {
  const current = getLearnerById(db, learnerId);
  if (!current) return null;
  const merged: LearnerPreferences = {
    theme: partial.theme ?? current.preferences.theme,
    fontFamily: partial.fontFamily ?? current.preferences.fontFamily,
    fontSize: partial.fontSize ?? current.preferences.fontSize
  };
  db.prepare('UPDATE learners SET preferences_json = ? WHERE id = ?').run(
    JSON.stringify(merged),
    learnerId
  );
  return getLearnerById(db, learnerId);
}

export function updateLearnerProfile(
  db: DatabaseSync,
  learnerId: number,
  updates: { name?: string; avatarColor?: string; archived?: boolean }
): Learner | null {
  const current = getLearnerById(db, learnerId);
  if (!current) return null;
  const nextName = updates.name !== undefined ? updates.name.trim() : current.name;
  if (!nextName) throw new Error('Learner name cannot be empty.');
  const nextColor = updates.avatarColor ?? current.avatarColor;
  const nextArchived = updates.archived !== undefined ? (updates.archived ? 1 : 0) : current.archived ? 1 : 0;

  db.prepare(
    'UPDATE learners SET name = ?, avatar_color = ?, archived = ? WHERE id = ?'
  ).run(nextName, nextColor, nextArchived, learnerId);
  return getLearnerById(db, learnerId);
}

export function getActiveSitting(
  db: DatabaseSync,
  learnerId: number,
  chapterId: string
): SittingState | null {
  const row = db
    .prepare(
      `SELECT * FROM sittings
       WHERE learner_id = ? AND chapter_id = ? AND status IN ('reading', 'reviewing')
       ORDER BY id DESC LIMIT 1`
    )
    .get(learnerId, chapterId) as
    | {
        id: number;
        learner_id: number;
        chapter_id: string;
        status: 'reading' | 'reviewing' | 'completed';
        started_at: string;
        completed_at: string | null;
      }
    | undefined;

  if (!row) return null;

  const chunkRows = db
    .prepare(
      'SELECT chunk_id FROM sitting_chunks WHERE sitting_id = ? ORDER BY completed_at ASC, rowid ASC'
    )
    .all(row.id) as { chunk_id: string }[];

  const reviewRow = db
    .prepare(
      `SELECT id FROM review_sessions
       WHERE sitting_id = ? AND status = 'in_progress'
       ORDER BY id DESC LIMIT 1`
    )
    .get(row.id) as { id: number } | undefined;

  return {
    id: row.id,
    learnerId: row.learner_id,
    chapterId: row.chapter_id,
    status: row.status,
    chunkIds: chunkRows.map((r) => r.chunk_id),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    activeReviewSessionId: reviewRow?.id ?? null
  };
}

export function getCompletedChunkIds(
  db: DatabaseSync,
  learnerId: number,
  chapterId: string
): string[] {
  const rows = db
    .prepare(
      'SELECT chunk_id FROM chunk_progress WHERE learner_id = ? AND chapter_id = ? ORDER BY completed_at ASC'
    )
    .all(learnerId, chapterId) as { chunk_id: string }[];
  return rows.map((r) => r.chunk_id);
}

/**
 * Records a chunk completion.
 * - If this is a brand-new chunk completion, marks it complete and adds it to the active sitting (creating one if needed).
 * - If the chunk was already completed earlier (revisit), increments revisit_count and does NOT alter the current sitting
 *   unless includeInSitting is explicitly true.
 */
export function recordChunkCompletion(
  db: DatabaseSync,
  learnerId: number,
  chapterId: string,
  chunkId: string,
  options?: { readSeconds?: number; includeInSitting?: boolean }
): { wasRevisit: boolean; sitting: SittingState | null; completedChunkIds: string[] } {
  const readSeconds = Math.max(0, Math.round(options?.readSeconds ?? 0));
  const existing = db
    .prepare(
      'SELECT 1 FROM chunk_progress WHERE learner_id = ? AND chapter_id = ? AND chunk_id = ?'
    )
    .get(learnerId, chapterId, chunkId);

  const wasRevisit = Boolean(existing);

  if (wasRevisit) {
    db.prepare(
      `UPDATE chunk_progress
       SET revisit_count = revisit_count + 1, read_seconds = read_seconds + ?
       WHERE learner_id = ? AND chapter_id = ? AND chunk_id = ?`
    ).run(readSeconds, learnerId, chapterId, chunkId);
  } else {
    db.prepare(
      `INSERT INTO chunk_progress (learner_id, chapter_id, chunk_id, read_seconds, revisit_count)
       VALUES (?, ?, ?, ?, 0)`
    ).run(learnerId, chapterId, chunkId, readSeconds);
  }

  let sitting = getActiveSitting(db, learnerId, chapterId);
  const shouldAddToSitting = !wasRevisit || Boolean(options?.includeInSitting);

  if (shouldAddToSitting) {
    if (!sitting) {
      const created = db
        .prepare(
          `INSERT INTO sittings (learner_id, chapter_id, status) VALUES (?, ?, 'reading')`
        )
        .run(learnerId, chapterId);
      const sittingId = Number(created.lastInsertRowid);
      db.prepare(
        'INSERT OR IGNORE INTO sitting_chunks (sitting_id, chunk_id) VALUES (?, ?)'
      ).run(sittingId, chunkId);
      sitting = getActiveSitting(db, learnerId, chapterId);
    } else if (sitting.status === 'reading') {
      db.prepare(
        'INSERT OR IGNORE INTO sitting_chunks (sitting_id, chunk_id) VALUES (?, ?)'
      ).run(sitting.id, chunkId);
      sitting = getActiveSitting(db, learnerId, chapterId);
    }
  }

  return {
    wasRevisit,
    sitting,
    completedChunkIds: getCompletedChunkIds(db, learnerId, chapterId)
  };
}

export function recordChunkRevisit(
  db: DatabaseSync,
  learnerId: number,
  chapterId: string,
  chunkId: string
): void {
  db.prepare(
    `UPDATE chunk_progress
     SET revisit_count = revisit_count + 1
     WHERE learner_id = ? AND chapter_id = ? AND chunk_id = ?`
  ).run(learnerId, chapterId, chunkId);
}

export function buildChapterProgressSummary(
  db: DatabaseSync,
  learnerId: number,
  chapter: LoadedChapter
): ChapterProgressSummary {
  const completedChunkIds = getCompletedChunkIds(db, learnerId, chapter.id);
  const completedSet = new Set(completedChunkIds);
  const nextChunk = chapter.chunks.find((c) => !completedSet.has(c.id)) ?? null;
  const activeSitting = getActiveSitting(db, learnerId, chapter.id);

  const quizRow = db
    .prepare(
      `SELECT id, score, total, completed_at
       FROM chapter_quiz_attempts
       WHERE learner_id = ? AND chapter_id = ?
       ORDER BY completed_at DESC, id DESC LIMIT 1`
    )
    .get(learnerId, chapter.id) as
    | { id: number; score: number; total: number; completed_at: string }
    | undefined;

  return {
    chapterId: chapter.id,
    chapterNumber: chapter.chapterNumber,
    title: chapter.title,
    coverImage: chapter.coverImage,
    totalChunks: chapter.chunks.length,
    completedChunkIds,
    nextChunkId: nextChunk?.id ?? null,
    isComplete: chapter.chunks.length > 0 && completedSet.size >= chapter.chunks.length,
    activeSitting,
    latestQuizAttempt: quizRow
      ? {
          id: quizRow.id,
          score: quizRow.score,
          total: quizRow.total,
          completedAt: quizRow.completed_at
        }
      : null
  };
}
