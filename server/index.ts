import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { authMiddleware, setupAuth, type User } from './auth.ts';
import { DIST_DIR, EA_CLIENT_ID, HOST, PORT, SESSION_SECRET } from './config.ts';
import { closeDb, initSchema } from './db.ts';
import * as repo from './repo.ts';
import * as report from './report.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user?: User;
  }
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' } });

// Cookie signing
await app.register(fastifyCookie, { secret: SESSION_SECRET });

// /healthz（无需 auth）
app.get('/healthz', async (_req, reply) => {
  reply.send({ ok: true });
});

// 静态文件
await app.register(fastifyStatic, { root: DIST_DIR, prefix: '/' });

// 认证路由
setupAuth(app);

// API 前置认证
app.addHook('onRequest', async (req, reply) => {
  if (req.url.startsWith('/api/')) {
    await authMiddleware(req, reply);
    if (reply.sent) return reply;
  }
});

// API 路由
app.get('/api/me', async (req, reply) => {
  if (!req.user) {
    reply.code(401).send({ error: 'Unauthorized', needAuth: true });
    return;
  }
  reply.send({
    sub: req.user.sub,
    username: req.user.username,
    name: req.user.name,
    email: req.user.email,
    canLogout: Boolean(EA_CLIENT_ID),
  });
});

app.get('/api/board', async (req, reply) => {
  reply.send(await repo.getBoard(req.user!.sub));
});

app.post('/api/sections', async (req, reply) => {
  reply.send(await repo.createSection(req.user!.sub, req.body));
});

app.patch('/api/sections/:id', async (req, reply) => {
  reply.send(await repo.updateSection(req.user!.sub, Number((req.params as { id: string }).id), req.body));
});

app.delete('/api/sections/:id', async (req, reply) => {
  await repo.deleteSection(req.user!.sub, Number((req.params as { id: string }).id));
  reply.code(204).send();
});

app.post('/api/sections/reorder', async (req, reply) => {
  await repo.reorderSections(req.user!.sub, req.body);
  reply.code(204).send();
});

app.post('/api/tracks', async (req, reply) => {
  reply.send(await repo.createTrack(req.user!.sub, req.body));
});

app.patch('/api/tracks/:id', async (req, reply) => {
  reply.send(await repo.updateTrack(req.user!.sub, Number((req.params as { id: string }).id), req.body));
});

app.delete('/api/tracks/:id', async (req, reply) => {
  await repo.deleteTrack(req.user!.sub, Number((req.params as { id: string }).id));
  reply.code(204).send();
});

app.post('/api/tracks/reorder', async (req, reply) => {
  await repo.reorderTracks(req.user!.sub, req.body);
  reply.code(204).send();
});

app.post('/api/todos', async (req, reply) => {
  reply.send(await repo.createTodo(req.user!.sub, req.body));
});

app.patch('/api/todos/:id', async (req, reply) => {
  reply.send(await repo.updateTodo(req.user!.sub, Number((req.params as { id: string }).id), req.body));
});

app.delete('/api/todos/:id', async (req, reply) => {
  await repo.deleteTodo(req.user!.sub, Number((req.params as { id: string }).id));
  reply.code(204).send();
});

app.post('/api/todos/reorder', async (req, reply) => {
  await repo.reorderTodos(req.user!.sub, req.body);
  reply.code(204).send();
});

app.post('/api/todos/archive-done', async (req, reply) => {
  await repo.archiveDoneTodos(req.user!.sub);
  reply.code(204).send();
});

app.put('/api/links-note', async (req, reply) => {
  reply.send(await repo.saveLinksNote(req.user!.sub, req.body));
});

app.get('/api/logs', async (req, reply) => {
  reply.send(await repo.listLogs(req.user!.sub, req.query as Record<string, unknown>));
});

app.post('/api/logs', async (req, reply) => {
  reply.send(await repo.createLog(req.user!.sub, req.body));
});

app.patch('/api/logs/:id', async (req, reply) => {
  reply.send(await repo.updateLog(req.user!.sub, Number((req.params as { id: string }).id), req.body));
});

app.delete('/api/logs/:id', async (req, reply) => {
  await repo.deleteLog(req.user!.sub, Number((req.params as { id: string }).id));
  reply.code(204).send();
});

app.get('/api/reports/:month', async (req, reply) => {
  reply.send(await report.getReport(req.user!.sub, (req.params as { month: string }).month));
});

app.put('/api/reports/:month', async (req, reply) => {
  reply.send(await report.saveReport(req.user!.sub, (req.params as { month: string }).month, req.body));
});

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof repo.HttpError) {
    reply.code(err.statusCode).send({ error: err.message });
    return;
  }
  app.log.error(err);
  reply.code(500).send({ error: 'Internal Server Error' });
});

// SPA fallback
app.setNotFoundHandler((_req, reply) => {
  reply.sendFile('index.html');
});

// 启动
if (process.env.NODE_ENV === 'production' && !SESSION_SECRET) {
  throw new Error('SESSION_SECRET is required in production');
}

await initSchema();
await app.listen({ port: PORT, host: HOST });
app.log.info(`Server running at http://${HOST}:${PORT}`);

process.on('SIGTERM', async () => {
  await app.close();
  await closeDb();
  process.exit(0);
});
