import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyCookie from '@fastify/cookie';
import fastifySession from '@fastify/session';
import { DIST_DIR, HOST, PORT, ROOT_DIR } from './config.ts';
import { DB_PATH, maybeBackup } from './db.ts';
import * as report from './report.ts';
import * as repo from './repo.ts';
import { seedIfEmpty } from './seed.ts';
import * as auth from './auth.ts';
import type { UserInfo } from './auth.ts';

const app = Fastify({ logger: { level: 'warn' } });

// 是否启用认证（生产环境强制启用）
const AUTH_ENABLED = process.env.NODE_ENV === 'production' || process.env.ENABLE_AUTH === 'true';

// Session 类型扩展
declare module 'fastify' {
  interface Session {
    user?: UserInfo;
    codeVerifier?: string;
    state?: string;
    returnTo?: string;
  }
}

// 注册 Cookie 和 Session
await app.register(fastifyCookie);
await app.register(fastifySession, {
  secret: process.env.SESSION_SECRET || 'personal-track-secret-change-in-production',
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 天
  },
});

// 初始化 OIDC（如果启用认证）
if (AUTH_ENABLED) {
  await auth.initOIDC();
}

type IdParams = { Params: { id: string } };
const idOf = (req: { params: { id: string } }) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new repo.HttpError(400, 'ID 不正确');
  return id;
};

// 认证检查中间件
const requireAuth = async (req: any, reply: any) => {
  if (!AUTH_ENABLED) return; // 开发模式跳过认证
  
  if (!req.session.user) {
    reply.status(401).send({ error: '未登录', needAuth: true });
  }
};

app.addHook('onRequest', async (req) => {
  if (req.method !== 'GET' && req.url.startsWith('/api/')) maybeBackup();
});

app.setErrorHandler((err: any, _req, reply) => {
  const status = err instanceof repo.HttpError ? err.statusCode : (err.statusCode ?? 500);
  if (status >= 500) app.log.error(err);
  reply.status(status).send({ error: status >= 500 ? '服务内部错误，请查看终端日志' : err.message });
});

// 认证相关路由
app.get('/auth/login', async (req, reply) => {
  if (!AUTH_ENABLED) {
    reply.redirect('/');
    return;
  }
  
  const { url, codeVerifier, state } = await auth.getAuthorizationUrl();
  req.session.codeVerifier = codeVerifier;
  req.session.state = state;
  req.session.returnTo = (req.query as any).returnTo || '/';
  reply.redirect(url);
});

app.get('/auth/callback', async (req, reply) => {
  if (!AUTH_ENABLED) {
    reply.redirect('/');
    return;
  }
  
  const { code, state } = req.query as any;
  
  if (!code || !req.session.codeVerifier) {
    reply.status(400).send({ error: '认证失败' });
    return;
  }
  
  if (state !== req.session.state) {
    reply.status(400).send({ error: 'State 不匹配' });
    return;
  }
  
  try {
    const tokenSet = await auth.exchangeCode(code, req.session.codeVerifier);
    const userInfo = await auth.getUserInfo(tokenSet.access_token!);
    
    req.session.user = userInfo;
    
    const returnTo = req.session.returnTo || '/';
    delete req.session.codeVerifier;
    delete req.session.state;
    delete req.session.returnTo;
    
    reply.redirect(returnTo);
  } catch (error) {
    app.log.error(error, '认证回调失败');
    reply.status(500).send({ error: '认证失败' });
  }
});

app.get('/auth/logout', async (req, reply) => {
  if (!AUTH_ENABLED) {
    reply.redirect('/');
    return;
  }
  
  const logoutUrl = auth.getLogoutUrl();
  req.session.destroy((err) => {
    if (err) app.log.error('销毁 session 失败:', err);
  });
  reply.redirect(logoutUrl);
});

app.get('/api/user', { preHandler: requireAuth }, async (req) => {
  return { user: req.session.user };
});

// 看板
app.get('/api/board', { preHandler: requireAuth }, async () => repo.getBoard());

// 板块
app.post('/api/sections', { preHandler: requireAuth }, async (req) => repo.createSection(req.body ?? {}));
app.post('/api/sections/reorder', { preHandler: requireAuth }, async (req) => (repo.reorderSections(req.body ?? {}), { ok: true }));
app.patch<IdParams>('/api/sections/:id', { preHandler: requireAuth }, async (req) => repo.updateSection(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/sections/:id', { preHandler: requireAuth }, async (req) => (repo.deleteSection(idOf(req)), { ok: true }));

// 事项
app.post('/api/tracks', { preHandler: requireAuth }, async (req) => repo.createTrack(req.body ?? {}));
app.post('/api/tracks/reorder', { preHandler: requireAuth }, async (req) => (repo.reorderTracks(req.body ?? {}), { ok: true }));
app.patch<IdParams>('/api/tracks/:id', { preHandler: requireAuth }, async (req) => repo.updateTrack(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/tracks/:id', { preHandler: requireAuth }, async (req) => (repo.deleteTrack(idOf(req)), { ok: true }));

// 待办
app.post('/api/todos', { preHandler: requireAuth }, async (req) => repo.createTodo(req.body ?? {}));
app.post('/api/todos/reorder', { preHandler: requireAuth }, async (req) => (repo.reorderTodos(req.body ?? {}), { ok: true }));
app.post('/api/todos/archive-done', { preHandler: requireAuth }, async () => (repo.archiveDoneTodos(), { ok: true }));
app.patch<IdParams>('/api/todos/:id', { preHandler: requireAuth }, async (req) => repo.updateTodo(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/todos/:id', { preHandler: requireAuth }, async (req) => (repo.deleteTodo(idOf(req)), { ok: true }));

// 常用链接
app.put('/api/links-note', { preHandler: requireAuth }, async (req) => repo.saveLinksNote(req.body ?? {}));

// 时间流
app.get('/api/logs', { preHandler: requireAuth }, async (req) => repo.listLogs(req.query ?? {}));
app.post('/api/logs', { preHandler: requireAuth }, async (req) => repo.createLog(req.body ?? {}));
app.patch<IdParams>('/api/logs/:id', { preHandler: requireAuth }, async (req) => repo.updateLog(idOf(req), req.body ?? {}));
app.delete<IdParams>('/api/logs/:id', { preHandler: requireAuth }, async (req) => (repo.deleteLog(idOf(req)), { ok: true }));

// 月报
type MonthParams = { Params: { month: string } };
app.get<MonthParams>('/api/reports/:month', { preHandler: requireAuth }, async (req) => report.getReport(req.params.month));
app.put<MonthParams>('/api/reports/:month', { preHandler: requireAuth }, async (req) => report.saveReport(req.params.month, req.body ?? {}));

app.all('/api/*', async (_req, reply) => reply.status(404).send({ error: '接口不存在' }));

const hasDist = fs.existsSync(DIST_DIR);
if (hasDist) {
  await app.register(fastifyStatic, { root: DIST_DIR });
}

const seeded = seedIfEmpty();
maybeBackup();

await app.listen({ port: PORT, host: HOST });

console.log(`\n  Personal Track 已启动`);
console.log(`  认证：  ${AUTH_ENABLED ? '已启用（EA 账户中心）' : '已关闭（开发模式）'}`);
console.log(`  页面：  http://localhost:${PORT}${hasDist ? '' : '（未构建前端，开发时请访问 http://localhost:5173）'}`);
console.log(`  数据：  ${DB_PATH}`);
if (seeded) console.log(`  已按 ${path.relative(ROOT_DIR, seeded)} 写入初始数据`);
console.log('');
