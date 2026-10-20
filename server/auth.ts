import * as client from 'openid-client';

// EA 认证配置
const EA_AUTH_URL = process.env.EA_AUTH_URL || 'https://auth.ea.modelbest.co';
const CLIENT_ID = process.env.EA_CLIENT_ID || 'personal-track-dev';
const CLIENT_SECRET = process.env.EA_CLIENT_SECRET || '';
const REDIRECT_URI = process.env.EA_REDIRECT_URI || 'http://localhost:4321/auth/callback';

let config: client.Configuration | null = null;

export interface UserInfo {
  sub: string;
  preferred_username: string;
  name: string;
  email: string;
  roles?: string[];
  env?: string;
  account_type?: string;
  feishu_user_id?: string;
  avatar?: string;
}

/**
 * 初始化 OIDC 客户端
 */
export async function initOIDC() {
  try {
    const issuerUrl = new URL(`${EA_AUTH_URL}/application/o/${CLIENT_ID}/`);
    config = await client.discovery(
      issuerUrl,
      CLIENT_ID,
      CLIENT_SECRET
    );

    console.log('OIDC 客户端初始化成功');
    return config;
  } catch (error) {
    console.error('OIDC 客户端初始化失败:', error);
    throw error;
  }
}

/**
 * 生成授权 URL
 */
export async function getAuthorizationUrl(): Promise<{ url: string; codeVerifier: string; state: string }> {
  if (!config) throw new Error('OIDC 客户端未初始化');

  const codeVerifier = client.randomPKCECodeVerifier();
  const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
  const state = client.randomState();

  const authorizationUrl = client.buildAuthorizationUrl(config, {
    redirect_uri: REDIRECT_URI,
    scope: 'openid profile email roles env account_type offline_access',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });

  return { url: authorizationUrl.href, codeVerifier, state };
}

/**
 * 用授权码换取 token
 */
export async function exchangeCode(
  code: string,
  codeVerifier: string
): Promise<client.TokenEndpointResponse> {
  if (!config) throw new Error('OIDC 客户端未初始化');

  const currentUrl = new URL(REDIRECT_URI);
  currentUrl.searchParams.set('code', code);

  const tokens = await client.authorizationCodeGrant(
    config,
    currentUrl,
    {
      pkceCodeVerifier: codeVerifier,
      expectedState: undefined, // state 已在调用方验证
    }
  );

  return tokens;
}

/**
 * 获取用户信息
 */
export async function getUserInfo(accessToken: string, expectedSub?: string): Promise<UserInfo> {
  if (!config) throw new Error('OIDC 客户端未初始化');

  const userinfo = await client.fetchUserInfo(
    config,
    accessToken,
    expectedSub || '' // 传空字符串而不是 undefined
  );
  
  return userinfo as UserInfo;
}

/**
 * 刷新 token
 */
export async function refreshToken(refreshToken: string): Promise<client.TokenEndpointResponse> {
  if (!config) throw new Error('OIDC 客户端未初始化');

  const tokens = await client.refreshTokenGrant(config, refreshToken, {});
  return tokens;
}

/**
 * 登出 URL
 */
export function getLogoutUrl(idToken?: string): string {
  const logoutUrl = `${EA_AUTH_URL}/application/o/${CLIENT_ID}/end-session/`;
  const nextUrl = encodeURIComponent(REDIRECT_URI.replace('/auth/callback', '/'));
  
  if (idToken) {
    return `${logoutUrl}?id_token_hint=${idToken}&post_logout_redirect_uri=${nextUrl}`;
  }
  
  return `${logoutUrl}?next=${nextUrl}`;
}
