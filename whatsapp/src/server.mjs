import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import pino from 'pino';
import makeWASocket, {
  Browsers, BufferJSON, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion, useMultiFileAuthState,
} from '@whiskeysockets/baileys';

import { openStore } from './store.mjs';
import { createAccounts } from './accounts.mjs';
import { chatNumber, isChatNumber, isGroup, jidUser, phoneAlias, prettyJid, previewOf, describe, toRow, unwrap } from './normalize.mjs';

const PORT = Number(process.env.MORGANCRM_WA_PORT ?? 8082);
const TOKEN = process.env.MORGANCRM_WA_TOKEN ?? '';
const DATA = process.env.MORGANCRM_WA_DATA ?? join(homedir(), 'Library', 'Application Support', 'MorganCRM', 'WhatsApp');
const accounts = createAccounts(DATA);
let AUTH_DIR = accounts.paths(accounts.ensureActive()).session;
if (!TOKEN || TOKEN.length < 24) {
  console.error('[WhatsApp] MORGANCRM_WA_TOKEN is missing or too short; refusing to start.');
  process.exit(2);
}
mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
let store = openStore(accounts.paths(accounts.active().id).store);
const logger = pino({ level: process.env.MORGANCRM_WA_LOG ?? 'warn' });

// ---- state -------------------------------------------------------------------------
const state = { phase: 'idle', qr: undefined, me: undefined, error: undefined };
let socket;
let reconnectTimer;
let reconnectDelay = 2000;
let starting = false;
const subscribers = new Set();

const emit = (event) => {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const response of subscribers) response.write(line);
};
const statusDTO = () => ({ phase: state.phase, qr: state.qr, me: state.me, error: state.error });
const setPhase = (phase, extra = {}) => { Object.assign(state, { phase, qr: undefined, error: undefined }, extra); emit({ type: 'status', status: statusDTO() }); };

const groupNames = new Map();
async function groupName(jid) {
  if (groupNames.has(jid)) return groupNames.get(jid);
  groupNames.set(jid, undefined);
  try {
    const meta = await socket?.groupMetadata(jid);
    if (meta?.subject) { groupNames.set(jid, meta.subject); store.nameChat(jid, meta.subject); return meta.subject; }
  } catch { /* a closed socket or a group we left */ }
  return undefined;
}

const jidByNumber = new Map();
const numberOf = (jid) => { const number = chatNumber(jid); jidByNumber.set(number, jid); return number; };
function resolveJid(value) {
  if (!isChatNumber(value)) return value;
  if (!jidByNumber.has(value)) for (const chat of store.chats(5000)) numberOf(chat.jid);
  const jid = jidByNumber.get(value);
  if (!jid) throw httpError(404, 'Чат не найден.');
  return jid;
}

const chatDTO = (row) => ({
  id: numberOf(row.jid), jid: row.jid, isGroup: Boolean(row.is_group), name: row.name || row.contact_name || store.contactName(row.jid) || prettyJid(row.jid),
  lastAt: row.last_ts * 1000, preview: row.last_text, unread: row.unread,
});
const messageDTO = (row) => ({
  id: String(row.seq), waID: row.id, chatID: numberOf(row.chat), fromMe: Boolean(row.from_me), sender: row.sender ?? undefined,
  senderName: row.from_me ? 'Вы' : (store.contactName(row.sender) || row.sender_name || (isGroup(row.chat) ? prettyJid(row.sender) : undefined)),
  kind: row.kind, text: row.text, ts: row.ts * 1000, status: row.status, media: row.media ? JSON.parse(row.media) : undefined,
});

/** Deleted-for-everyone and edited messages arrive as protocol messages about an earlier one. */
function applyProtocol(message) {
  const protocol = unwrap(message.message)?.protocolMessage;
  const target = protocol?.key;
  if (!protocol || !target?.id) return false;
  const chat = target.remoteJid || message.key?.remoteJid;
  const existing = chat ? store.getMessage(chat, target.id) : undefined;
  if (protocol.type === 0) { // REVOKE
    if (existing) {
      store.deleteMessage(chat, target.id);
      emit({ type: 'deleted', chatID: numberOf(chat), id: String(existing.seq) });
    }
    return true;
  }
  if (protocol.type === 14 && existing) { // MESSAGE_EDIT
    const edited = describe(protocol.editedMessage);
    if (edited?.kind === 'text') {
      store.updateText(chat, target.id, edited.text);
      emit({ type: 'message', message: messageDTO(store.getMessage(chat, target.id)) });
    }
    return true;
  }
  return true;
}

function keep(message, { live, countUnread = live }) {
  const row = toRow(message, { selfJid: state.me?.id });
  if (!row) return;
  const described = describe(message.message);
  const isMedia = Boolean(row.media);
  store.saveMessage({ ...row, raw: isMedia ? JSON.stringify(message, BufferJSON.replacer) : undefined });
  store.saveChat({ jid: row.chat, name: isGroup(row.chat) ? null : (row.fromMe ? null : row.senderName), isGroup: isGroup(row.chat), lastTs: row.ts, lastText: previewOf(described) });
  if (row.senderName && !row.fromMe && !isGroup(row.chat)) store.nameChat(row.chat, row.senderName);
  const phone = phoneAlias(message.key);
  if (phone && !isGroup(row.chat) && row.chat.endsWith('@lid')) {
    // Anonymous chat: the phone is the best name there is until a real one turns up.
    store.nameChat(row.chat, phone);
    if (!row.fromMe && row.sender === row.chat) store.saveContactIfMissing(row.chat, phone);
  }
  if (countUnread && !row.fromMe) store.bumpUnread(row.chat);
  if (live) {
    emit({ type: 'message', message: messageDTO(store.getMessage(row.chat, row.id)) });
    emit({ type: 'chat', chat: chatDTO(store.getChat(row.chat)) });
    if (isGroup(row.chat)) void groupName(row.chat).then((name) => { if (name) emit({ type: 'chat', chat: chatDTO(store.getChat(row.chat)) }); });
  }
}

// ---- accounts ----------------------------------------------------------------------
/** Puts the running connection aside without logging out, so the account stays linked on the phone. */
async function retire() {
  clearTimeout(reconnectTimer);
  const old = socket;
  socket = undefined; starting = false; reconnectDelay = 2000;
  try { old?.end(undefined); } catch { /* already closed */ }
}
/** Makes another account the one the bridge works with: its own keys and its own message database. */
async function switchTo(id) {
  await retire();
  store.close();
  accounts.activate(id);
  AUTH_DIR = accounts.paths(id).session; mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
  store = openStore(accounts.paths(id).store);
  setPhase('idle', { me: undefined });
  emit({ type: 'account' });
  void start(); // a linked account reconnects; a new one goes straight to its QR code
}

// ---- WhatsApp socket ---------------------------------------------------------------
async function start() {
  clearTimeout(reconnectTimer);
  // `starting`, not the phase: after a QR scan WhatsApp closes the stream on purpose (515)
  // and the phase is already «connecting» when the restart has to happen.
  if (socket || starting) return;
  starting = true;
  setPhase('connecting', { me: state.me });
  let auth, saveCreds, version;
  try {
    ({ state: auth, saveCreds } = await useMultiFileAuthState(AUTH_DIR));
    try { version = (await fetchLatestBaileysVersion()).version; } catch { /* the bundled default works */ }
  } catch (error) {
    starting = false;
    throw error;
  }
  const sock = makeWASocket({
    auth, version, logger, browser: Browsers.macOS('Desktop'),
    // Quiet by design: no presence, no read receipts, no link previews, only recent history.
    markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
  });
  socket = sock;
  starting = false;
  // A socket that was put aside (account switch) must never write into the account that is active now.
  const retired = () => socket !== sock;

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async (update) => {
    if (retired()) return;
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      const svg = await QRCode.toString(qr, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      setPhase('qr', { qr: svg });
    }
    if (connection === 'open') {
      reconnectDelay = 2000;
      setPhase('open', { me: { id: sock.user?.id, name: sock.user?.name } });
      accounts.describe(accounts.active()?.id, { name: sock.user?.name, phone: String(sock.user?.id ?? '').split(/[:@]/)[0] });
      scheduleCatchUp();
    }
    if (connection === 'close') {
      socket = undefined;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        // The phone unlinked this device: the keys are dead.
        for (const name of readdirSync(AUTH_DIR)) rmSync(join(AUTH_DIR, name), { recursive: true, force: true });
        setPhase('idle', { me: undefined, error: 'Устройство отключено в WhatsApp. Подключите заново.' });
        return;
      }
      setPhase('connecting', { me: state.me });
      reconnectTimer = setTimeout(() => { void start(); }, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 60_000);
    }
  });
  sock.ev.on('messaging-history.set', ({ chats = [], contacts = [], messages = [], syncType }) => {
    if (retired()) return;
    // 6 = asked for on purpose (backfill): those messages are news to the CRM, so they are announced.
    const requested = syncType === 6;
    for (const contact of contacts) store.saveContact(contact.id, contact.name || contact.notify);
    for (const chat of chats) {
      if (!chat.id || chat.id === 'status@broadcast' || chat.id.endsWith('@newsletter')) continue;
      store.saveChat({ jid: chat.id, name: chat.name ?? null, isGroup: isGroup(chat.id), lastTs: Number(chat.conversationTimestamp?.low ?? chat.conversationTimestamp ?? 0), unread: chat.unreadCount ?? 0, archived: Boolean(chat.archived) });
    }
    // Recovered messages are announced, but not counted as unread: the phone may well have shown them already.
    for (const message of messages) keep(message, { live: requested, countUnread: false });
    console.log(`[WhatsApp] history syncType=${syncType} chats=${chats.length} messages=${messages.length}`);
    emit({ type: 'history' });
  });
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (retired()) return;
    for (const message of messages) {
      if (applyProtocol(message)) continue;
      keep(message, { live: type === 'notify' });
    }
  });
  sock.ev.on('messages.update', (updates) => {
    if (retired()) return;
    for (const { key, update } of updates) {
      if (!key?.fromMe || update?.status == null) continue;
      const status = ({ 0: 'error', 1: 'pending', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' })[update.status];
      if (status) {
        store.setStatus(key.remoteJid, key.id, status);
        const saved = store.getMessage(key.remoteJid, key.id);
        if (saved) emit({ type: 'status.message', chatID: numberOf(key.remoteJid), id: String(saved.seq), status });
      }
    }
  });
  const names = (list) => { if (retired()) return; for (const contact of list) store.saveContact(contact.id, contact.name || contact.notify); };
  sock.ev.on('contacts.upsert', names);
  sock.ev.on('contacts.update', names);
}

// Messages that came while the bridge was off are not sent again by WhatsApp. The phone can be
// asked for the messages before a given one: anchored at the newest message we hold, with «now»
// as the time, it returns what is missing after it.
async function backfill(jid) {
  const last = store.newest(jid);
  if (!socket || state.phase !== 'open' || !last) return false;
  const key = { remoteJid: jid, id: last.id, fromMe: Boolean(last.from_me) };
  if (!last.from_me && isGroup(jid) && last.sender) key.participant = last.sender;
  await socket.fetchMessageHistory(50, key, Math.floor(Date.now() / 1000));
  return true;
}

let lastCatchUp = 0;
/** After a (re)connect: ask the phone for what the active chats missed while the bridge was off. */
function scheduleCatchUp() {
  if (Date.now() - lastCatchUp < 10 * 60_000) return;
  lastCatchUp = Date.now();
  setTimeout(async () => {
    const cutoff = Math.floor(Date.now() / 1000) - 7 * 86_400;
    for (const chat of store.chats(60).filter((item) => item.last_ts > cutoff).slice(0, 20)) {
      if (state.phase !== 'open') return;
      try { await backfill(chat.jid); } catch { /* the phone may be offline: the next connect tries again */ }
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
  }, 8000);
}

// Sends are paced like a person typing, never in bursts: that is what keeps a linked number out of trouble.
const sendLog = [];
let lastSend = 0;
async function send(jid, text) {
  const now = Date.now();
  while (sendLog.length && now - sendLog[0] > 10 * 60_000) sendLog.shift();
  if (sendLog.length >= 30) throw httpError(429, 'Слишком много сообщений за 10 минут. Подождите немного: так WhatsApp не заблокирует номер.');
  const wait = lastSend + 1200 - now;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  if (!socket || state.phase !== 'open') throw httpError(409, 'WhatsApp не подключён.');
  lastSend = Date.now();
  sendLog.push(lastSend);
  const sent = await socket.sendMessage(jid, { text });
  const row = toRow(sent, { chatJid: jid, selfJid: state.me?.id });
  if (!row) throw httpError(502, 'WhatsApp не подтвердил отправку.');
  store.saveMessage(row);
  store.saveChat({ jid, isGroup: isGroup(jid), lastTs: row.ts, lastText: text });
  const dto = messageDTO(store.getMessage(jid, row.id));
  emit({ type: 'message', message: dto });
  emit({ type: 'chat', chat: chatDTO(store.getChat(jid)) });
  return dto;
}

// ---- HTTP --------------------------------------------------------------------------
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

function authorized(request) {
  const header = request.headers['x-morgancrm-token'];
  const given = Buffer.from(String(header ?? ''));
  const expected = Buffer.from(TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function hostAllowed(request) {
  const host = String(request.headers.host ?? '').toLowerCase();
  return host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`;
}

const json = (response, status, body) => {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
};

async function readBody(request, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw httpError(413, 'Слишком большой запрос.'); chunks.push(chunk); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

const server = http.createServer(async (request, response) => {
  try {
    if (!hostAllowed(request) || !authorized(request)) return json(response, 403, { error: 'Нет доступа.' });
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`);
    const path = url.pathname;
    const method = request.method ?? 'GET';

    if (method === 'GET' && path === '/status') return json(response, 200, statusDTO());
    if (method === 'POST' && path === '/connect') { void start(); return json(response, 200, statusDTO()); }
    if (method === 'GET' && path === '/accounts') return json(response, 200, { accounts: accounts.list() });
    if (method === 'POST' && path === '/accounts/add') { await switchTo(accounts.add()); return json(response, 200, { accounts: accounts.list(), status: statusDTO() }); }
    if (method === 'POST' && path === '/accounts/switch') {
      const id = String((await readBody(request)).id ?? '');
      if (!accounts.list().some((a) => a.id === id)) throw httpError(404, 'Такого аккаунта WhatsApp нет.');
      if (accounts.active()?.id !== id) await switchTo(id);
      return json(response, 200, { accounts: accounts.list(), status: statusDTO() });
    }
    if (method === 'POST' && path === '/accounts/remove') {
      const id = String((await readBody(request)).id ?? '');
      if (!accounts.list().some((a) => a.id === id)) throw httpError(404, 'Такого аккаунта WhatsApp нет.');
      if (accounts.active()?.id === id) {
        try { await socket?.logout(); } catch { /* already gone */ }
        await retire();
        store.close();
        accounts.remove(id);
        const next = accounts.ensureActive();
        AUTH_DIR = accounts.paths(next).session; store = openStore(accounts.paths(next).store);
        setPhase('idle', { me: undefined });
        emit({ type: 'account' });
        if (existsSync(join(AUTH_DIR, 'creds.json'))) void start();
      } else accounts.remove(id);
      return json(response, 200, { accounts: accounts.list(), status: statusDTO() });
    }
    if (method === 'POST' && path === '/logout') {
      try { await socket?.logout(); } catch { /* already gone */ }
      socket = undefined;
      for (const name of readdirSync(AUTH_DIR)) rmSync(join(AUTH_DIR, name), { recursive: true, force: true });
      setPhase('idle', { me: undefined });
      return json(response, 200, statusDTO());
    }
    if (method === 'GET' && path === '/events') {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      response.write(`data: ${JSON.stringify({ type: 'status', status: statusDTO() })}\n\n`);
      subscribers.add(response);
      const ping = setInterval(() => response.write(': ping\n\n'), 25_000);
      request.on('close', () => { clearInterval(ping); subscribers.delete(response); });
      return undefined;
    }
    if (method === 'GET' && path === '/chats') return json(response, 200, store.chats().map(chatDTO));

    const chatMatch = path.match(/^\/chats\/([^/]+)\/(messages|read|media|backfill|shared)(?:\/([^/]+))?$/);
    if (chatMatch) {
      const jid = resolveJid(decodeURIComponent(chatMatch[1]));
      if (!/^[\w.:-]+@(s\.whatsapp\.net|g\.us|lid|c\.us)$/.test(jid)) throw httpError(400, 'Некорректный чат.');
      const [, , action, id] = chatMatch;
      if (method === 'GET' && action === 'messages') {
        const before = Number(url.searchParams.get('before') ?? 0);
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 60)));
        const rows = store.messages(jid, before > 0 ? before : Number.MAX_SAFE_INTEGER, limit);
        return json(response, 200, { messages: rows.reverse().map(messageDTO), hasMore: rows.length === limit });
      }
      if (method === 'GET' && action === 'shared') {
        if (id === 'counts') return json(response, 200, store.sharedCounts(jid));
        const kind = url.searchParams.get('kind') ?? '';
        const before = Number(url.searchParams.get('from') ?? 0);
        const limit = Math.min(60, Math.max(1, Number(url.searchParams.get('limit') ?? 30)));
        const rows = store.shared(jid, kind, before > 0 ? before : Number.MAX_SAFE_INTEGER, limit);
        return json(response, 200, { messages: rows.map(messageDTO), nextCursor: rows.length === limit ? String(rows[rows.length - 1].seq) : undefined, total: rows.length });
      }
      if (method === 'POST' && action === 'backfill') return json(response, 200, { requested: await backfill(jid) });
      if (method === 'POST' && action === 'read') { store.setUnread(jid, 0); emit({ type: 'chat', chat: chatDTO(store.getChat(jid) ?? { jid, name: null, is_group: 0, last_ts: 0, last_text: '', unread: 0 }) }); return json(response, 200, { status: 'ok' }); }
      if (method === 'POST' && action === 'messages') {
        const body = await readBody(request);
        const text = String(body.text ?? '').trim();
        if (!text || text.length > 4096) throw httpError(400, 'Введите текст сообщения (до 4096 знаков).');
        return json(response, 200, await send(jid, text));
      }
      if (method === 'GET' && action === 'media' && id) {
        const row = store.getMessageBySeq(jid, decodeURIComponent(id));
        if (!row?.raw) throw httpError(404, 'Файл не найден.');
        if (!socket || state.phase !== 'open') throw httpError(409, 'WhatsApp не подключён.');
        const meta = row.media ? JSON.parse(row.media) : {};
        const buffer = await downloadMediaMessage(JSON.parse(row.raw, BufferJSON.reviver), 'buffer', {}, { logger, reuploadRequest: socket.updateMediaMessage });
        response.writeHead(200, {
          'content-type': (meta.mime || 'application/octet-stream').split(';')[0], 'content-length': buffer.length,
          'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff',
        });
        return response.end(buffer);
      }
    }
    return json(response, 404, { error: 'Не найдено.' });
  } catch (error) {
    const status = error?.status ?? (error instanceof SyntaxError ? 400 : 500);
    if (status >= 500) console.error('[WhatsApp]', error);
    return json(response, status, { error: status >= 500 ? 'Ошибка WhatsApp-моста.' : error.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[WhatsApp] bridge on 127.0.0.1:${PORT}`);
  // A linked session starts by itself; a first pairing waits for the user's «Подключить».
  if (existsSync(join(AUTH_DIR, 'creds.json'))) void start();
});

const shutdown = () => { server.close(); try { socket?.end(undefined); } catch { /* closing */ } store.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
