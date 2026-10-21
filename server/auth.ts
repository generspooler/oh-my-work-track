import type { FastifyReply, FastifyRequest } from 'fastify';
import * as client from 'openid-client';
import { EA_AUTH_URL, EA_CLIENT_ID, EA_CLIENT_SECRET, PUBLIC_URL, SESSION_SECRET } from './config.ts';
import { get, now, run } from './db.ts';
import { HttpError } from './repo.ts';
import { seedUser } from './seed.ts';

const AUTH_ENABLED = Boolean(EA_CLIENT_ID);

let configPromise: Promise<client.Configuration> | null = null;

async function getConfig(): Promise<client.Configuration> {
  if (configPromise) return configPromise;
  configPromise = client.discovery(new URL(EA_AUTH_URL), EA_CLIENT_ID, EA_CLIENT_SECRET || undefined)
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

async function upsertUser(claims: client.TokenEndpointResponse['claims']): Promise<User> {
  const sub = String(claims.sub);
  const username = String(claims.preferred_username || sub);
  const name = String(claims.name || username);
  const email = String(claims.email || '');
  const t = now();
  await run(
    `INSERT INTO users (sub, username, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE username = VALUES(username), name = VALUES(name), email = VALUES(email), updated_at = VALUES(updated_at)`,
    sub, username, name, email, t, t,
  );
  const isNew = (await get<{ n: number }>('SELECT COUNT(*) AS n FROM sections WHERE user_id = ?', sub))?.n === 0;
  if (isNew) await seedUser(sub);
  return { sub, username, name, email };
}

export async function loadUser(sub: string): Promise<User | null> {
  const row = await get<{ sub: string; username: string; name: string; email: string }>(
    'SELECT sub, username, name, email FROM users WHERE sub = ?',
    sub,
  );
  return row ? { sub: row.sub, username: row.username, name: row.name, email: row.email } : null;
}

const COOKIE_NAME = 'track_session';
const STATE_COOKIE = 'track_state';

function signCookie(val: string): string {
  const crypto = globalThis.crypto;
  const key = new TextEncoder().encode(SESSION_SECRET);
  return crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    .then((k) => crypto.subtle.sign('HMAC', k, new TextEncoder().encode(val)))
    .then((sig) => `${val}.${Buffer.from(sig).toString('base64url')}`);
}

async function verifyCookie(signed: string): Promise<string | null> {
  const [val, sig] = signed.split('.');
  if (!val || !sig) return null;
  const expected = await signCookie(val);
  if (signed !== expected) return null;
  return val;
}

function parseCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;)\\s*${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export async function authMiddleware(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!AUTH_ENABLED) {
    req.user = LOCAL_USER;
    return;
  }

  const signed = parseCookie(req.headers.cookie, COOKIE_NAME);
  if (!signed) {
    reply.code(401).send({ error: 'Unauthorized', needAuth: true });
    return;
  }

  const payload = await verifyCookie(signed);
  if (!payload) {
    reply.code(401).send({ error: 'Invalid session', needAuth: true });
    return;
  }

  const [sub, exp] = payload.split('.');
  if (Number(exp) < Date.now()) {
    reply.code(401).send({ error: 'Session expired', needAuth: true });
    return;
  }

  const user = await loadUser(sub);
  if (!user) {
    reply.code(401).send({ error: 'User not found', needAuth: true });
    return;
  }

  req.user = user;
}

async function setSession(reply: FastifyReply, sub: string): Promise<void> {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const val = `${sub}.${exp}`;
  const signed = await signCookie(val);
  const secure = PUBLIC_URL.startsWith('https');
  reply.header('set-cookie', `${COOKIE_NAME}=${encodeURIComponent(signed)}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=${7 * 24 * 60 * 60}`);
}

export function setupAuth(app: any): void {
  app.get('/auth/login', async (req: FastifyRequest<{ Querystring: { returnTo?: string } }>, reply: FastifyReply) => {
    if (!AUTH_ENABLED) {
      reply.redirect('/');
      return;
    }
    const returnTo = req.query.returnTo || '/';
    const url = new URL(req.url, PUBLIC_URL);
    if (url.host !== new URL(PUBLIC_URL).host) {
      reply.redirect(`${PUBLIC_URL}/auth/start?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }
    reply.redirect(`/auth/start?returnTo=${encodeURIComponent(returnTo)}`);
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
    const parameters: Record<string, string> = {
      redirect_uri,
      scope: 'openid profile email',
      code_challenge,
      code_challenge_method: 'S256',
    };

    const authUrl = client.buildAuthorizationUrl(config, parameters);
    const state = `${parameters.state}.${req.query.returnTo || '/'}`;
    const stateVal = `${state}.${code_verifier}`;
    const stateSigned = await signCookie(stateVal);
    const secure = PUBLIC_URL.startsWith('https');
    reply.header('set-cookie', `${STATE_COOKIE}=${encodeURIComponent(stateSigned)}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=600`);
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

    const signed = parseCookie(req.headers.cookie, STATE_COOKIE);
    if (!signed) throw new HttpError(400, 'Missing state cookie');

    const stateVal = await verifyCookie(signed);
    if (!stateVal) throw new HttpError(400, 'Invalid state cookie');

    const [expectedState, returnTo, code_verifier] = stateVal.split('.');
    if (req.query.state !== expectedState) throw new HttpError(400, 'State mismatch');

    const config = await getConfig();
    const tokens = await client.authorizationCodeGrant(config, new URL(req.url, PUBLIC_URL), {
      pkceCodeVerifier: code_verifier,
      expectedState,
    });

    const claims = tokens.claims();
    const user = await upsertUser(claims);
    await setSession(reply, user.sub);
    reply.redirect(returnTo || '/');
  });

  app.get('/auth/logout', async (_req: FastifyRequest, reply: FastifyReply) => {
    if (!AUTH_ENABLED) {
      reply.redirect('/');
      return;
    }
    const secure = PUBLIC_URL.startsWith('https');
    reply.header('set-cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=0`);
    const config = await getConfig();
    const endSessionUrl = new URL(config.serverMetadata().end_session_endpoint!);
    const next = new URL('/', PUBLIC_URL);
    if (next.hostname.endsWith('.ea.modelbest.co')) {
      endSessionUrl.searchParams.set('next', next.href);
    }
    reply.redirect(endSessionUrl.href);
  });
}
