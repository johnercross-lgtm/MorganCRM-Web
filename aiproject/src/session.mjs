import { KEYCHAIN } from './config.mjs';
import { HttpError, NotSignedIn, Unreachable } from './client.mjs';

function claims(token) {
  try {
    const body = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(body, 'base64').toString('utf8'));
  } catch { return {}; }
}

/**
 * The CRM's own AI Project session. It is created by the user's one-time sign-in in the CRM window and is independent of the
 * browser's session and of the MCP: Supabase rotates refresh tokens, so sharing one would sign the others out.
 *
 *  - the password is used for one request and dropped; it is never stored or logged;
 *  - only the refresh token and the e-mail are kept, in the macOS Keychain; the access token lives in memory;
 *  - a rotated refresh token is written to the Keychain *before* anything else uses the new session;
 *  - concurrent refreshes share one request, so a rotation cannot race itself.
 */
export function createSession({ secrets, now = () => Date.now(), skewMs = 60_000 }) {
  let client = null;
  let access = null;
  let expiresAt = 0;
  let user = null;
  let inflight = null;
  let lastError = null;

  const adopt = (body) => {
    access = body.access_token;
    const c = claims(access);
    expiresAt = (c.exp ? c.exp * 1000 : now() + (body.expires_in ?? 3600) * 1000);
    user = { email: c.email ?? secrets.get(KEYCHAIN.emailAccount) ?? '', legacyId: c.user_metadata?.legacy_id ?? null, id: c.sub ?? null, name: c.user_metadata?.name ?? '', role: c.user_metadata?.role ?? '' };
  };

  async function refresh() {
    const refreshToken = secrets.get(KEYCHAIN.refreshAccount);
    if (!refreshToken) throw new NotSignedIn('Войдите в AI Project.');
    try {
      const body = await client.token('refresh_token', { refresh_token: refreshToken });
      if (body.refresh_token) secrets.set(KEYCHAIN.refreshAccount, body.refresh_token); // persisted first: the old one is now dead
      adopt(body);
      lastError = null;
      return access;
    } catch (error) {
      if (error instanceof NotSignedIn) { forget(); lastError = 'Сессия AI Project истекла: войдите заново.'; }
      else lastError = error.message;
      throw error;
    }
  }

  function forget() {
    access = null; expiresAt = 0; user = null;
    secrets.delete(KEYCHAIN.refreshAccount);
  }

  const single = (fn) => { if (!inflight) inflight = fn().finally(() => { inflight = null; }); return inflight; };

  return {
    bind(c) { client = c; },
    async getAccessToken() {
      if (access && now() < expiresAt - skewMs) return access;
      return single(refresh);
    },
    async forceRefresh() { return single(refresh); },
    async login(email, password) {
      const mail = String(email ?? '').trim();
      if (!mail || !password) throw new HttpError(400, 'Введите email и пароль.');
      const body = await client.token('password', { email: mail, password: String(password) });
      if (!body.refresh_token) throw new Unreachable('AI Project не выдал сессию.');
      secrets.set(KEYCHAIN.refreshAccount, body.refresh_token);
      secrets.set(KEYCHAIN.emailAccount, mail);
      adopt(body);
      lastError = null;
      return this.status();
    },
    async logout() {
      const token = access;
      forget();
      secrets.delete(KEYCHAIN.emailAccount);
      if (token) await client.signOut(token);
    },
    /** Never throws and never includes a token. `signedIn` means a saved session exists, not that it is still accepted. */
    status() {
      const hasSaved = Boolean(secrets.get(KEYCHAIN.refreshAccount));
      return {
        signedIn: hasSaved,
        email: user?.email || (hasSaved ? secrets.get(KEYCHAIN.emailAccount) ?? '' : ''),
        user: user ? { legacyId: user.legacyId, id: user.id, name: user.name, role: user.role } : null,
        accessValidUntil: access ? Math.floor(expiresAt / 1000) : null,
        lastError,
      };
    },
    async whoAmI() { await this.getAccessToken(); return user; },
  };
}
