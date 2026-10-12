import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { DIST_DIR, HOST, PORT, ROOT_DIR } from './config.ts';
import { DB_PATH, maybeBackup } from './db.ts';
import * as report from './report.ts';
import * as repo from './repo.ts';
import { seedIfEmpty } from './seed.ts';

const app = Fastify({ logger: { level: 'warn' } });

type IdParams = { Params: { id: string } };
const idOf = (req: { params: { id: string } }) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new repo.HttpError(400, 'ID 不正确');
  return id;
};

app.addHook('onRequest', async (req) => {
  if (req.method !== 'GET' && req.url.startsWith('/api/')) maybeBackup();
});

app.setErrorHandler((err: any, _req, reply) => {
  const status = err instanceof repo.HttpError ? err.statusCode : (err.statusCode ?? 500);
  if (status >= 500) app.log.error(err);
  reply.status(status).send({ error: status >= 500 ? '服务内部错误，请查看终端日志' : err.message });
});

// 看板
app.get('/api/board', async () => repo.getBoard());

// 板块
app.post('/api/sections', async (req) => repo.createSection(req.body ?? {}));
app.post('/api/sections/reorder', async (req) => (repo.reorderSections(req.body ?? {}), { ok: true }));
app.patch<IdParams>('/api/sections/:id', async (req) => repo.updateSection(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/sections/:id', async (req) => (repo.deleteSection(idOf(req)), { ok: true }));

// 事项
app.post('/api/tracks', async (req) => repo.createTrack(req.body ?? {}));
app.post('/api/tracks/reorder', async (req) => (repo.reorderTracks(req.body ?? {}), { ok: true }));
app.patch<IdParams>('/api/tracks/:id', async (req) => repo.updateTrack(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/tracks/:id', async (req) => (repo.deleteTrack(idOf(req)), { ok: true }));

// 待办
app.post('/api/todos', async (req) => repo.createTodo(req.body ?? {}));
app.post('/api/todos/reorder', async (req) => (repo.reorderTodos(req.body ?? {}), { ok: true }));
app.post('/api/todos/archive-done', async () => (repo.archiveDoneTodos(), { ok: true }));
app.patch<IdParams>('/api/todos/:id', async (req) => repo.updateTodo(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/todos/:id', async (req) => (repo.deleteTodo(idOf(req)), { ok: true }));

// 常用链接
app.put('/api/links-note', async (req) => repo.saveLinksNote(req.body ?? {}));

// 时间流
app.get('/api/logs', async (req) => repo.listLogs(req.query ?? {}));
app.post('/api/logs', async (req) => repo.createLog(req.body ?? {}));
app.patch<IdParams>('/api/logs/:id', async (req) => repo.updateLog(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/logs/:id', async (req) => (repo.deleteLog(idOf(req)), { ok: true }));

// 月报
type MonthParams = { Params: { month: string } };
app.get<MonthParams>('/api/reports/:month', async (req) => report.getReport(req.params.month));
app.put<MonthParams>('/api/reports/:month', async (req) => report.saveReport(req.params.month, req.body ?? {}));

app.all('/api/*', async (_req, reply) => reply.status(404).send({ error: '接口不存在' }));

const hasDist = fs.existsSync(DIST_DIR);
if (hasDist) {
  await app.register(fastifyStatic, { root: DIST_DIR });
}

const seeded = seedIfEmpty();
maybeBackup();

await app.listen({ port: PORT, host: HOST });

console.log(`\n  Personal Track 已启动`);
console.log(`  页面：  http://localhost:${PORT}${hasDist ? '' : '（未构建前端，开发时请访问 http://localhost:5173）'}`);
console.log(`  数据：  ${DB_PATH}`);
if (seeded) console.log(`  已按 ${path.relative(ROOT_DIR, seeded)} 写入初始数据`);
console.log('');
