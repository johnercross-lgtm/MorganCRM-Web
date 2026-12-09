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
export function createSession({ secrets, labels = null, now = () => Date.now(), skewMs = 60_000 }) {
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
    if (labels && c.email && c.user_metadata?.name) labels.setAccountName(c.email, c.user_metadata.name);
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

  // ---- several saved accounts ---------------------------------------------------------------------------------------
  // The signed-in account keeps the two Keychain slots it always had. Every other saved account is parked under its own
  // slot (its newest rotated token) and listed in one more item. Switching swaps them; it never signs anything out on the
  // server, because that would kill the parked session's token.
  const SAFE_MAIL = /^[A-Za-z0-9._~+=@-]{3,200}$/;
  const parkedEmails = () => (secrets.get(KEYCHAIN.accountsList) ?? '').split('/').filter(Boolean);
  const writeParked = (emails) => { if (emails.length) secrets.set(KEYCHAIN.accountsList, emails.join('/')); else secrets.delete(KEYCHAIN.accountsList); };
  const activeEmail = () => secrets.get(KEYCHAIN.emailAccount) ?? '';
  const sameMail = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const parkActive = () => {
    const mail = activeEmail(); const token = secrets.get(KEYCHAIN.refreshAccount);
    if (mail && token && SAFE_MAIL.test(mail)) { secrets.set(KEYCHAIN.savedPrefix + mail, token); writeParked([...new Set([...parkedEmails(), mail])]); }
  };
  const dropParked = (mail) => { secrets.delete(KEYCHAIN.savedPrefix + mail); writeParked(parkedEmails().filter((x) => !sameMail(x, mail))); };
  const clearMemory = () => { access = null; expiresAt = 0; user = null; lastError = null; inflight = null; };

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
      if (!SAFE_MAIL.test(mail)) throw new HttpError(400, 'Этот email нельзя сохранить в связке ключей.');
      const body = await client.token('password', { email: mail, password: String(password) });
      if (!body.refresh_token) throw new Unreachable('AI Project не выдал сессию.');
      if (!sameMail(activeEmail(), mail)) parkActive(); // the account we leave stays saved
      dropParked(mail); // a fresh sign-in replaces an older saved one for the same address
      clearMemory();
      secrets.set(KEYCHAIN.refreshAccount, body.refresh_token);
      secrets.set(KEYCHAIN.emailAccount, mail);
      adopt(body);
      lastError = null;
      return this.status();
    },
    async logout(email) {
      if (email && !sameMail(email, activeEmail())) { dropParked(email); return; } // forget a saved, not active, account
      const token = access;
      forget();
      secrets.delete(KEYCHAIN.emailAccount);
      if (token) await client.signOut(token);
    },
    /** Makes a saved account the active one, and proves it still works; if it does not, the previous account is restored. */
    async switchTo(email) {
      const target = parkedEmails().find((x) => sameMail(x, email));
      if (!target) throw new HttpError(404, 'Такого сохранённого аккаунта нет.', 'no-account');
      const targetToken = secrets.get(KEYCHAIN.savedPrefix + target);
      if (!targetToken) { dropParked(target); throw new HttpError(404, 'Сохранённый вход этого аккаунта потерян: войдите в него заново.', 'no-account'); }
      const previousMail = activeEmail(); const previousToken = secrets.get(KEYCHAIN.refreshAccount);
      parkActive();
      dropParked(target);
      clearMemory();
      secrets.set(KEYCHAIN.refreshAccount, targetToken);
      secrets.set(KEYCHAIN.emailAccount, target);
      try { await single(refresh); } catch (error) {
        // Back to where we were: the failed account is dropped when its session is dead, kept when it was only a network problem.
        const dead = error instanceof NotSignedIn;
        if (!dead) { secrets.set(KEYCHAIN.savedPrefix + target, secrets.get(KEYCHAIN.refreshAccount) ?? targetToken); writeParked([...new Set([...parkedEmails(), target])]); }
        secrets.delete(KEYCHAIN.refreshAccount); secrets.delete(KEYCHAIN.emailAccount);
        clearMemory();
        if (previousMail && previousToken) { secrets.set(KEYCHAIN.refreshAccount, previousToken); secrets.set(KEYCHAIN.emailAccount, previousMail); dropParked(previousMail); }
        throw dead ? new HttpError(401, 'Вход в этот аккаунт истёк: войдите в него заново.', 'needs-login') : error;
      }
      return this.status();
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
        accounts: [
          ...(hasSaved ? [{ email: user?.email || activeEmail(), name: user?.name || labels?.accountName(activeEmail()) || '', active: true }] : []),
          ...parkedEmails().map((mail) => ({ email: mail, name: labels?.accountName(mail) ?? '', active: false })),
        ],
      };
    },
    async whoAmI() { await this.getAccessToken(); return user; },
  };
}
