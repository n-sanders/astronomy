import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../server/index.js';
import { setSetting } from '../server/db/index.js';
import { setParentPin, createParentSessionToken, PARENT_COOKIE_NAME } from '../server/services/auth.js';
import { createLearner, recordChunkCompletion } from '../server/services/progressService.js';

const contentDir = path.resolve(process.cwd(), 'content');

function mockOpenRouterResponse(payload: {
  content: string | null;
  finishReason?: string;
  model?: string;
}) {
  return new Response(
    JSON.stringify({
      model: payload.model ?? 'google/gemini-4-neon',
      choices: [
        {
          finish_reason: payload.finishReason ?? 'stop',
          message: { content: payload.content }
        }
      ]
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }
  );
}

describe('Socratic review routes and parent maxTokens setting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a session immediately on /start without calling OpenRouter, then coalesces concurrent /opening calls', async () => {
    const { app, db, content } = await buildServer({ contentDir, dbPath: ':memory:' });
    try {
      const chapter = content.getAll()[0];
      const learner = createLearner(db, 'Galileo');
      recordChunkCompletion(db, learner.id, chapter.id, chapter.chunks[0].id);
      setSetting(db, 'openrouter_api_key', 'sk-test-key');
      setSetting(db, 'openrouter_model', 'google/gemini-4-neon');

      let fetchCalls = 0;
      let capturedMaxTokens = 0;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        fetchCalls += 1;
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as { max_tokens?: number };
        capturedMaxTokens = parsedBody.max_tokens ?? 0;
        // Slight delay so two concurrent /opening calls overlap
        await new Promise((r) => setTimeout(r, 30));
        return mockOpenRouterResponse({
          content: JSON.stringify({
            reply: 'Welcome! What stood out to you about reading the night sky?',
            readyToWrapUp: false,
            assessments: []
          })
        });
      });

      // 1. /start must return immediately with messages: [] and seeded assessments, 0 OpenRouter calls
      const startRes = await app.inject({
        method: 'POST',
        url: '/api/reviews/start',
        payload: { learnerId: learner.id, chapterId: chapter.id }
      });
      expect(startRes.statusCode).toBe(201);
      const startBody = startRes.json() as {
        session: {
          id: number;
          messages: unknown[];
          assessments: { status: string }[];
        };
      };
      expect(startBody.session.messages).toEqual([]);
      expect(startBody.session.assessments.length).toBe(chapter.chunks[0].keyIdeas.length);
      expect(fetchCalls).toBe(0);

      // 2. Two concurrent /opening calls must coalesce into ONE OpenRouter call and ONE assistant message
      const [open1, open2] = await Promise.all([
        app.inject({ method: 'POST', url: `/api/reviews/${startBody.session.id}/opening` }),
        app.inject({ method: 'POST', url: `/api/reviews/${startBody.session.id}/opening` })
      ]);
      expect(open1.statusCode).toBe(200);
      expect(open2.statusCode).toBe(200);
      expect(fetchCalls).toBe(1);
      expect(capturedMaxTokens).toBe(4096);

      const openBody = open1.json() as {
        session: { messages: { role: string; content: string }[] };
        warning?: unknown;
      };
      expect(openBody.session.messages).toHaveLength(1);
      expect(openBody.session.messages[0].role).toBe('assistant');
      expect(openBody.session.messages[0].content).toContain('reading the night sky');
      expect(openBody.warning).toBeUndefined();

      // 3. Calling /opening again is idempotent (still 1 OpenRouter call)
      const open3 = await app.inject({
        method: 'POST',
        url: `/api/reviews/${startBody.session.id}/opening`
      });
      expect(open3.statusCode).toBe(200);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('returns a token_limit warning and clean recovered reply when output JSON is truncated at maxTokens', async () => {
    const { app, db, content } = await buildServer({ contentDir, dbPath: ':memory:' });
    try {
      const chapter = content.getAll()[0];
      const learner = createLearner(db, 'Kepler');
      recordChunkCompletion(db, learner.id, chapter.id, chapter.chunks[0].id);
      setSetting(db, 'openrouter_api_key', 'sk-test-key');
      setSetting(db, 'openrouter_max_tokens', '1024');

      const startRes = await app.inject({
        method: 'POST',
        url: '/api/reviews/start',
        payload: { learnerId: learner.id, chapterId: chapter.id }
      });
      const sessionId = (startRes.json() as { session: { id: number } }).session.id;

      // Opening succeeds cleanly
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          mockOpenRouterResponse({
            content: JSON.stringify({
              reply: 'How does the unaided eye compare to a telescope?',
              readyToWrapUp: false,
              assessments: []
            })
          })
        )
        // Reply hits token limit and cuts off mid-JSON
        .mockResolvedValueOnce(
          mockOpenRouterResponse({
            finishReason: 'length',
            content:
              '{\n  "reply": "Exactly right! Wide views let you follow whole constellations. What happens as they move across the sky?",\n  "readyToWrapUp": false,\n  "assessments": [\n    {\n      "chunkId": "moon-01",\n      "ideaIndex": 0,\n      "status": "demonstrated",\n      "reason": "Explained wide field vs zoom."\n    },\n    {\n      "chunkId":'
          })
        );

      await app.inject({ method: 'POST', url: `/api/reviews/${sessionId}/opening` });

      const msgRes = await app.inject({
        method: 'POST',
        url: `/api/reviews/${sessionId}/message`,
        payload: { content: 'Eyes see a wide area, while telescopes zoom in closely.' }
      });
      expect(msgRes.statusCode).toBe(200);
      const body = msgRes.json() as {
        session: {
          messages: { role: string; content: string }[];
          assessments: { status: string }[];
        };
        warning?: { code: string; maxTokens: number; message: string };
      };

      expect(body.warning?.code).toBe('token_limit');
      expect(body.warning?.maxTokens).toBe(1024);
      const latestAssistant = body.session.messages[body.session.messages.length - 1];
      expect(latestAssistant.role).toBe('assistant');
      expect(latestAssistant.content).toBe(
        'Exactly right! Wide views let you follow whole constellations. What happens as they move across the sky?'
      );
      expect(latestAssistant.content).not.toContain('{');
      expect(body.session.assessments[0].status).toBe('demonstrated');
    } finally {
      await app.close();
    }
  });

  it('returns structured token_limit error when reasoning exhausts budget and retries without duplicating user message', async () => {
    const { app, db, content } = await buildServer({ contentDir, dbPath: ':memory:' });
    try {
      const chapter = content.getAll()[0];
      const learner = createLearner(db, 'Hypatia');
      recordChunkCompletion(db, learner.id, chapter.id, chapter.chunks[0].id);
      setSetting(db, 'openrouter_api_key', 'sk-test-key');
      setSetting(db, 'openrouter_max_tokens', '2048');

      const startRes = await app.inject({
        method: 'POST',
        url: '/api/reviews/start',
        payload: { learnerId: learner.id, chapterId: chapter.id }
      });
      const sessionId = (startRes.json() as { session: { id: number } }).session.id;

      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          mockOpenRouterResponse({
            content: JSON.stringify({
              reply: 'Ready to begin?',
              readyToWrapUp: false,
              assessments: []
            })
          })
        )
        // Model consumes all tokens on reasoning -> empty content + finish_reason: length
        .mockResolvedValueOnce(
          mockOpenRouterResponse({
            content: '',
            finishReason: 'length'
          })
        )
        // Retry succeeds
        .mockResolvedValueOnce(
          mockOpenRouterResponse({
            content: JSON.stringify({
              reply: 'Nice explanation! Can you tell me one more detail?',
              readyToWrapUp: false,
              assessments: []
            })
          })
        );

      await app.inject({ method: 'POST', url: `/api/reviews/${sessionId}/opening` });

      const failedRes = await app.inject({
        method: 'POST',
        url: `/api/reviews/${sessionId}/message`,
        payload: { content: 'Constellations keep their shapes as they move.' }
      });
      expect(failedRes.statusCode).toBe(502);
      const errBody = failedRes.json() as { error: string; code?: string; maxTokens?: number };
      expect(errBody.code).toBe('token_limit');
      expect(errBody.maxTokens).toBe(2048);
      expect(errBody.error).toContain('2048');

      // Retry should generate the assistant reply WITHOUT duplicating the learner's message
      const retryRes = await app.inject({
        method: 'POST',
        url: `/api/reviews/${sessionId}/retry`
      });
      expect(retryRes.statusCode).toBe(200);
      const retryBody = retryRes.json() as {
        session: { messages: { role: string; content: string }[] };
      };
      const userMessages = retryBody.session.messages.filter((m) => m.role === 'user');
      expect(userMessages).toHaveLength(1);
      expect(retryBody.session.messages).toHaveLength(3);
      expect(retryBody.session.messages[2].content).toContain('Nice explanation!');
    } finally {
      await app.close();
    }
  });

  it('persists and clamps openrouterMaxTokens in parent settings', async () => {
    const { app, db } = await buildServer({ contentDir, dbPath: ':memory:' });
    try {
      setParentPin(db, '1234');
      const token = createParentSessionToken(db);
      const cookie = `${PARENT_COOKIE_NAME}=${token}`;

      const getDefault = await app.inject({
        method: 'GET',
        url: '/api/parent/settings',
        headers: { cookie }
      });
      expect(getDefault.statusCode).toBe(200);
      expect(getDefault.json().settings.openrouterMaxTokens).toBe(4096);

      const updateValid = await app.inject({
        method: 'PUT',
        url: '/api/parent/settings',
        headers: { cookie },
        payload: { openrouterMaxTokens: 8192 }
      });
      expect(updateValid.statusCode).toBe(200);
      expect(updateValid.json().settings.openrouterMaxTokens).toBe(8192);

      // Lower bound clamp (512)
      const updateLow = await app.inject({
        method: 'PUT',
        url: '/api/parent/settings',
        headers: { cookie },
        payload: { openrouterMaxTokens: 100 }
      });
      expect(updateLow.json().settings.openrouterMaxTokens).toBe(512);

      // Upper bound clamp (32768)
      const updateHigh = await app.inject({
        method: 'PUT',
        url: '/api/parent/settings',
        headers: { cookie },
        payload: { openrouterMaxTokens: 999999 }
      });
      expect(updateHigh.json().settings.openrouterMaxTokens).toBe(32768);
    } finally {
      await app.close();
    }
  });
});
