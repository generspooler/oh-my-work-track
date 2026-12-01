import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as client from 'openid-client';
import { EA_AUTH_URL, EA_CLIENT_ID, EA_CLIENT_SECRET, EA_CLIENT_SLUG, PUBLIC_URL, SESSION_SECRET } from './config.ts';
import { get, isSqlite, now, run } from './db.ts';
import { HttpError } from './repo.ts';

const AUTH_ENABLED = Boolean(EA_CLIENT_ID);

let configPromise: Promise<client.Configuration> | null = null;

async function getConfig(): Promise<client.Configuration> {
  if (configPromise) return configPromise;
  const issuer = new URL(EA_AUTH_URL);
  issuer.pathname = `/application/o/${EA_CLIENT_SLUG}/`;
  configPromise = client.discovery(issuer, EA_CLIENT_ID, EA_CLIENT_SECRET || undefined)
    .catch((err) => {
      configPromise = null;
      throw err;
    });
  return configPromise;
}

export interface User {
  sub: string;
  username: string;
  name: string;
  email: string;
}

const LOCAL_USER: User = { sub: 'local', username: 'local', name: '本地开发', email: '' };

// 只接受站内相对路径，避免被当成跳转跳板
function safeReturnTo(value: string | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  return value;
}

async function upsertUser(claims: client.IDToken): Promise<User> {
  const sub = String(claims.sub);
  const username = String(claims.preferred_username || sub);
  const name = String(claims.name || username);
  const email = String(claims.email || '');
  const t = now();
  const onConflict = isSqlite
    ? `ON CONFLICT(sub) DO UPDATE SET username = excluded.username, name = excluded.name, email = excluded.email, updated_at = excluded.updated_at`
    : `ON DUPLICATE KEY UPDATE username = VALUES(username), name = VALUES(name), email = VALUES(email), updated_at = VALUES(updated_at)`;
  await run(
    `INSERT INTO users (sub, username, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ${onConflict}`,
    sub, username, name, email, t, t,
  );
  return { sub, username, name, email };
}

export async function loadUser(sub: string): Promise<User | null> {
  const row = await get<{ sub: string; username: string; name: string; email: string }>(
    'SELECT sub, username, name, email FROM users WHERE sub = ?',
    sub,
  );
  return row ? { sub: row.sub, username: row.username, name: row.name, email: row.email } : null;
}

export async function authMiddleware(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!AUTH_ENABLED) {
    req.user = LOCAL_USER;
    return;
  }

  const session = req.unsignCookie(req.cookies.track_session || '');
  if (!session.valid || !session.value) {
    reply.code(401).send({ error: 'Unauthorized', needAuth: true });
    return;
  }

  const payload = JSON.parse(session.value) as { sub: string; exp: number };
  if (payload.exp < Date.now()) {
    reply.code(401).send({ error: 'Session expired', needAuth: true });
    return;
  }

  const user = await loadUser(payload.sub);
  if (!user) {
    reply.code(401).send({ error: 'User not found', needAuth: true });
    return;
  }

  req.user = user;
}

async function setSession(reply: FastifyReply, sub: string): Promise<void> {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const secure = PUBLIC_URL.startsWith('https');
  reply.setCookie('track_session', JSON.stringify({ sub, exp }), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure,
    maxAge: 7 * 24 * 60 * 60,
    signed: true,
  });
}

export function setupAuth(app: FastifyInstance): void {
  app.get('/auth/login', async (req: FastifyRequest<{ Querystring: { returnTo?: string } }>, reply: FastifyReply) => {
    if (!AUTH_ENABLED) {
      reply.redirect('/');
      return;
    }
    reply.redirect(`/auth/start?returnTo=${encodeURIComponent(safeReturnTo(req.query.returnTo))}`);
  });

  app.get('/auth/start', async (req: FastifyRequest<{ Querystring: { returnTo?: string } }>, reply: FastifyReply) => {
    if (!AUTH_ENABLED) {
      reply.redirect('/');
      return;
    }

    const config = await getConfig();
    const redirect_uri = `${PUBLIC_URL}/auth/callback`;
    const code_verifier = client.randomPKCECodeVerifier();
    const code_challenge = await client.calculatePKCECodeChallenge(code_verifier);
    const state = client.randomState();

    const parameters: Record<string, string> = {
      redirect_uri,
      scope: 'openid profile email',
      code_challenge,
      code_challenge_method: 'S256',
      state,
    };

    const authUrl = client.buildAuthorizationUrl(config, parameters);
    const stateData = JSON.stringify({ state, verifier: code_verifier, returnTo: safeReturnTo(req.query.returnTo) });
    const secure = PUBLIC_URL.startsWith('https');
    reply.setCookie('track_state', stateData, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: 600,
      signed: true,
    });
    reply.redirect(authUrl.href);
  });

  app.get('/auth/callback', async (req: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string; error_description?: string } }>, reply: FastifyReply) => {
    if (!AUTH_ENABLED) {
      reply.redirect('/');
      return;
    }

    if (req.query.error) {
      if (req.query.error === 'access_denied') {
        reply.type('text/html').send(`<!doctype html><html><head><meta charset="utf-8"><title>取消登录</title></head><body><h2>取消登录</h2><p>你取消了登录授权。</p><p><a href="/auth/login">重新登录</a></p></body></html>`);
        return;
      }
      reply.code(400).type('text/html').send(`<!doctype html><html><head><meta charset="utf-8"><title>登录失败</title></head><body><h2>登录失败</h2><p>${req.query.error_description || req.query.error}</p><p><a href="/auth/login">重试</a></p></body></html>`);
      return;
    }

    const stateCookie = req.unsignCookie(req.cookies.track_state || '');
    if (!stateCookie.valid || !stateCookie.value) throw new HttpError(400, 'Missing or invalid state cookie');

    const stateData = JSON.parse(stateCookie.value) as { state: string; verifier: string; returnTo: string };
    if (req.query.state !== stateData.state) throw new HttpError(400, 'State mismatch');

    const config = await getConfig();
    const tokens = await client.authorizationCodeGrant(config, new URL(req.url, PUBLIC_URL), {
      pkceCodeVerifier: stateData.verifier,
      expectedState: stateData.state,
    });

    const claims = tokens.claims();
    if (!claims) throw new HttpError(400, 'No claims in ID token');
    const user = await upsertUser(claims);
    await setSession(reply, user.sub);
    reply.clearCookie('track_state', { path: '/' });
    reply.redirect(stateData.returnTo);
  });

  app.get('/auth/logout', async (_req: FastifyRequest, reply: FastifyReply) => {
    if (!AUTH_ENABLED) {
      reply.redirect('/');
      return;
    }
    const secure = PUBLIC_URL.startsWith('https');
    reply.clearCookie('track_session', { path: '/', httpOnly: true, sameSite: 'lax', secure, signed: true });
    const config = await getConfig();
    const endSessionUrl = new URL(config.serverMetadata().end_session_endpoint!);
    const next = new URL('/', PUBLIC_URL);
    if (next.hostname.endsWith('.ea.modelbest.co')) {
      endSessionUrl.searchParams.set('next', next.href);
    }
    reply.redirect(endSessionUrl.href);
  });
}
