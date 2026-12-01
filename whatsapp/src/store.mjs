import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Local message store. Everything stays on this Mac, next to the session keys. */
export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS chats (
      jid TEXT PRIMARY KEY, name TEXT, is_group INTEGER NOT NULL DEFAULT 0,
      last_ts INTEGER NOT NULL DEFAULT 0, last_text TEXT NOT NULL DEFAULT '', unread INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS contacts (jid TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (
      chat TEXT NOT NULL, id TEXT NOT NULL, ts INTEGER NOT NULL, from_me INTEGER NOT NULL,
      sender TEXT, sender_name TEXT, kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
      media TEXT, status TEXT NOT NULL DEFAULT 'sent', raw TEXT,
      PRIMARY KEY (chat, id)
    );
    CREATE INDEX IF NOT EXISTS messages_by_time ON messages (chat, ts DESC);
  `);

  const q = {
    upsertChat: db.prepare(`INSERT INTO chats (jid, name, is_group, last_ts, last_text, unread, archived) VALUES (@jid, @name, @is_group, @last_ts, @last_text, @unread, @archived)
      ON CONFLICT(jid) DO UPDATE SET name = COALESCE(excluded.name, chats.name), is_group = excluded.is_group,
        last_ts = MAX(chats.last_ts, excluded.last_ts),
        last_text = CASE WHEN excluded.last_ts >= chats.last_ts AND excluded.last_text != '' THEN excluded.last_text ELSE chats.last_text END,
        archived = excluded.archived`),
    chat: db.prepare('SELECT * FROM chats WHERE jid = ?'),
    setUnread: db.prepare('UPDATE chats SET unread = ? WHERE jid = ?'),
    bumpUnread: db.prepare('UPDATE chats SET unread = unread + 1 WHERE jid = ?'),
    setName: db.prepare('UPDATE chats SET name = ? WHERE jid = ? AND (name IS NULL OR name = \'\')'),
    upsertContact: db.prepare('INSERT INTO contacts (jid, name) VALUES (?, ?) ON CONFLICT(jid) DO UPDATE SET name = excluded.name'),
    contact: db.prepare('SELECT name FROM contacts WHERE jid = ?'),
    insertMessage: db.prepare(`INSERT INTO messages (chat, id, ts, from_me, sender, sender_name, kind, text, media, status, raw)
      VALUES (@chat, @id, @ts, @from_me, @sender, @sender_name, @kind, @text, @media, @status, @raw)
      ON CONFLICT(chat, id) DO UPDATE SET text = excluded.text, kind = excluded.kind, media = COALESCE(excluded.media, messages.media), raw = COALESCE(excluded.raw, messages.raw)`),
    message: db.prepare(`SELECT *, (ts * 1000000 + (rowid % 1000000)) AS seq FROM messages WHERE chat = ? AND id = ?`),
    bySeq: db.prepare(`SELECT *, (ts * 1000000 + (rowid % 1000000)) AS seq FROM messages WHERE chat = ? AND (ts * 1000000 + (rowid % 1000000)) = ?`),
    setStatus: db.prepare('UPDATE messages SET status = ? WHERE chat = ? AND id = ?'),
    list: db.prepare(`SELECT c.*, (SELECT name FROM contacts WHERE jid = c.jid) AS contact_name FROM chats c WHERE c.archived = 0 ORDER BY c.last_ts DESC LIMIT ?`),
    // `seq` is a number that grows with time, so the browser can page by it like by a Telegram message id.
    page: db.prepare(`SELECT * FROM (SELECT *, (ts * 1000000 + (rowid % 1000000)) AS seq FROM messages WHERE chat = ?) WHERE seq < ? ORDER BY seq DESC LIMIT ?`),
  };

  const flag = (value) => (value ? 1 : 0);
  return {
    db,
    close: () => db.close(),
    saveContact(jid, name) { if (jid && name) q.upsertContact.run(jid, String(name)); },
    saveContactIfMissing(jid, name) { if (jid && name && !q.contact.get(jid)) q.upsertContact.run(jid, String(name)); },
    contactName(jid) { return q.contact.get(jid)?.name; },
    saveChat({ jid, name = null, isGroup = false, lastTs = 0, lastText = '', unread = 0, archived = false }) {
      q.upsertChat.run({ jid, name, is_group: flag(isGroup), last_ts: lastTs, last_text: lastText, unread, archived: flag(archived) });
    },
    getChat: (jid) => q.chat.get(jid),
    setUnread: (jid, value) => q.setUnread.run(value, jid),
    bumpUnread: (jid) => q.bumpUnread.run(jid),
    nameChat: (jid, name) => { if (name) q.setName.run(String(name), jid); },
    saveMessage(message) {
      q.insertMessage.run({
        chat: message.chat, id: message.id, ts: message.ts, from_me: flag(message.fromMe), sender: message.sender ?? null,
        sender_name: message.senderName ?? null, kind: message.kind, text: message.text ?? '',
        media: message.media ? JSON.stringify(message.media) : null, status: message.status ?? 'sent', raw: message.raw ?? null,
      });
    },
    getMessage: (chat, id) => q.message.get(chat, id),
    /** Shared material of one kind, newest first; `links` are the messages that carry an address. */
    shared(chat, kind, beforeSeq, limit) {
      const kinds = { media: ['image', 'video'], files: ['document'], music: ['audio'], voice: ['voice'], gifs: [] }[kind];
      const where = kind === 'links' ? "(text LIKE '%http%' OR text LIKE '%www.%')" : kinds?.length ? `kind IN (${kinds.map(() => '?').join(',')})` : '0';
      return db.prepare(`SELECT * FROM (SELECT *, (ts * 1000000 + (rowid % 1000000)) AS seq FROM messages WHERE chat = ? AND ${where}) WHERE seq < ? ORDER BY seq DESC LIMIT ?`)
        .all(chat, ...(kind === 'links' ? [] : kinds ?? []), beforeSeq, limit);
    },
    sharedCounts(chat) {
      const count = (where, ...params) => db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE chat = ? AND ${where}`).get(chat, ...params).n;
      return {
        media: count("kind IN ('image','video')"), files: count("kind = 'document'"), music: count("kind = 'audio'"),
        voice: count("kind = 'voice'"), links: count("(text LIKE '%http%' OR text LIKE '%www.%')"), gifs: 0,
      };
    },
    deleteMessage: (chat, id) => db.prepare('DELETE FROM messages WHERE chat = ? AND id = ?').run(chat, id),
    updateText: (chat, id, text) => db.prepare('UPDATE messages SET text = ? WHERE chat = ? AND id = ?').run(text, chat, id),
    newest: (chat) => db.prepare('SELECT * FROM messages WHERE chat = ? ORDER BY ts DESC, rowid DESC LIMIT 1').get(chat),
    getMessageBySeq: (chat, seq) => q.bySeq.get(chat, Number(seq)),
    setStatus: (chat, id, status) => q.setStatus.run(status, chat, id),
    chats: (limit = 300) => q.list.all(limit),
    messages: (chat, before = Number.MAX_SAFE_INTEGER, limit = 60) => q.page.all(chat, before, limit),
  };
}
