import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { createDatabase } from './db/index.js';
import { ContentLoader } from './services/contentLoader.js';
import { registerLearnerRoutes } from './routes/learners.js';
import { registerChapterRoutes } from './routes/chapters.js';
import { registerReviewRoutes } from './routes/reviews.js';
import { registerChapterQuizRoutes } from './routes/chapterQuiz.js';
import { registerParentRoutes } from './routes/parent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveProjectRoot(): string {
  // Works both under `tsx server/index.ts` and `node dist/server/index.js`
  const fromDist = path.resolve(__dirname, '..', '..');
  if (fs.existsSync(path.join(fromDist, 'package.json'))) {
    return fromDist;
  }
  const fromSrc = path.resolve(__dirname, '..');
  if (fs.existsSync(path.join(fromSrc, 'package.json'))) {
    return fromSrc;
  }
  return process.cwd();
}

export interface ServerOptions {
  contentDir?: string;
  dbPath?: string;
  clientDistDir?: string;
  logger?: boolean;
}

export async function buildServer(options?: ServerOptions) {
  const rootDir = resolveProjectRoot();
  const contentDir = path.resolve(
    options?.contentDir ?? process.env.CONTENT_DIR ?? path.join(rootDir, 'content')
  );
  const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(rootDir, 'data'));
  const dbPath = options?.dbPath ?? path.join(dataDir, 'astronomy.sqlite');
  const clientDistDir = path.resolve(
    options?.clientDistDir ?? path.join(rootDir, 'dist', 'client')
  );

  const db = createDatabase(dbPath);
  const content = new ContentLoader(contentDir);

  const app = Fastify({ logger: options?.logger ?? false });
  await app.register(fastifyCookie);

  // Serve textbook images from content/images at /content/images/*
  const imagesDir = path.join(contentDir, 'images');
  fs.mkdirSync(imagesDir, { recursive: true });
  await app.register(fastifyStatic, {
    root: imagesDir,
    prefix: '/content/images/',
    decorateReply: false
  });

  app.get('/api/health', async () => ({
    ok: true,
    chaptersLoaded: content.getAll().length
  }));

  registerLearnerRoutes(app, db);
  registerChapterRoutes(app, db, content);
  registerReviewRoutes(app, db, content);
  registerChapterQuizRoutes(app, db, content);
  registerParentRoutes(app, db, content);

  // Serve built React frontend in production if dist/client exists
  if (fs.existsSync(clientDistDir)) {
    await app.register(fastifyStatic, {
      root: clientDistDir,
      prefix: '/'
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/content/')) {
        return reply.code(404).send({ error: 'Not found.' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    db.close();
  });

  return { app, db, content };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number.parseInt(process.env.PORT || '3000', 10);
  const host = process.env.HOST || '0.0.0.0';
  const { app, content } = await buildServer({ logger: false });
  await app.listen({ port, host });
  console.log(
    `Astronomy Learning Studio running at http://localhost:${port} (${content.getAll().length} chapter(s) loaded)`
  );
}
