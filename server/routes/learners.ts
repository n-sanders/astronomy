import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting } from '../db/index.js';
import {
  createLearner,
  getLearnerById,
  listLearners,
  updateLearnerPreferences
} from '../services/progressService.js';
import type { FontFamilyId, FontSizeId, ThemeId } from '../../shared/types.js';

const VALID_THEMES = new Set<ThemeId>([
  'daylight-paper',
  'classic-sepia',
  'soft-sage',
  'midnight-observatory',
  'charcoal-slate',
  'warm-dusk'
]);
const VALID_FONTS = new Set<FontFamilyId>(['serif', 'sans', 'legible']);
const VALID_SIZES = new Set<FontSizeId>(['sm', 'md', 'lg', 'xl']);

export function registerLearnerRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/learners', async () => {
    return {
      siteTitle: getSetting(db, 'site_title') || 'Astronomy Learning Studio',
      learners: listLearners(db, false)
    };
  });

  app.get<{ Params: { id: string } }>('/api/learners/:id', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return reply.code(400).send({ error: 'Invalid learner ID.' });
    const learner = getLearnerById(db, id);
    if (!learner) return reply.code(404).send({ error: 'Learner not found.' });
    return { learner };
  });

  app.post<{ Body: { name?: string; avatarColor?: string } }>(
    '/api/learners',
    async (req, reply) => {
      const name = (req.body?.name ?? '').trim();
      if (!name || name.length > 32) {
        return reply
          .code(400)
          .send({ error: 'Please enter a name between 1 and 32 characters.' });
      }
      try {
        const learner = createLearner(db, name, req.body?.avatarColor);
        return reply.code(201).send({ learner });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not create learner.';
        if (/UNIQUE/i.test(msg)) {
          return reply
            .code(409)
            .send({ error: 'A learner with that name already exists.' });
        }
        return reply.code(400).send({ error: msg });
      }
    }
  );

  app.patch<{
    Params: { id: string };
    Body: { theme?: ThemeId; fontFamily?: FontFamilyId; fontSize?: FontSizeId };
  }>('/api/learners/:id/preferences', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return reply.code(400).send({ error: 'Invalid learner ID.' });

    const { theme, fontFamily, fontSize } = req.body ?? {};
    if (theme !== undefined && !VALID_THEMES.has(theme)) {
      return reply.code(400).send({ error: 'Invalid theme.' });
    }
    if (fontFamily !== undefined && !VALID_FONTS.has(fontFamily)) {
      return reply.code(400).send({ error: 'Invalid font family.' });
    }
    if (fontSize !== undefined && !VALID_SIZES.has(fontSize)) {
      return reply.code(400).send({ error: 'Invalid font size.' });
    }

    const updated = updateLearnerPreferences(db, id, { theme, fontFamily, fontSize });
    if (!updated) return reply.code(404).send({ error: 'Learner not found.' });
    return { learner: updated };
  });
}
