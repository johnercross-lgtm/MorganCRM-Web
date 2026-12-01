import test from 'node:test';
import assert from 'node:assert/strict';
import { describe, previewOf, toRow, prettyJid, isGroup, chatNumber, isChatNumber } from '../src/normalize.mjs';
import { openStore } from '../src/store.mjs';

test('plain, extended and wrapped text', () => {
  assert.deepEqual(describe({ conversation: 'привет' }), { kind: 'text', text: 'привет' });
  assert.equal(describe({ extendedTextMessage: { text: 'ссылка' } }).text, 'ссылка');
  assert.equal(describe({ ephemeralMessage: { message: { conversation: 'тихо' } } }).text, 'тихо');
});

test('voice notes are told apart from audio files and media keeps its caption', () => {
  assert.equal(describe({ audioMessage: { ptt: true, seconds: 7, mimetype: 'audio/ogg; codecs=opus' } }).kind, 'voice');
  assert.equal(describe({ audioMessage: { ptt: false } }).kind, 'audio');
  const photo = describe({ imageMessage: { caption: 'вид', mimetype: 'image/jpeg', fileLength: { low: 2048, high: 0 } } });
  assert.equal(photo.kind, 'image');
  assert.equal(photo.media.size, 2048);
  assert.equal(previewOf(photo), 'Фото: вид');
});

test('reactions and protocol messages are not shown', () => {
  assert.equal(describe({ reactionMessage: { text: '👍' } }), undefined);
  assert.equal(describe({ protocolMessage: { type: 0 } }), undefined);
  assert.equal(describe({}), undefined);
});

test('row building: direction, sender and ignored chats', () => {
  const incoming = toRow({ key: { id: 'A1', remoteJid: '380501112233@s.whatsapp.net', fromMe: false }, messageTimestamp: 1700000000, pushName: 'Оля', message: { conversation: 'hi' } });
  assert.equal(incoming.fromMe, false);
  assert.equal(incoming.senderName, 'Оля');
  assert.equal(incoming.status, 'received');
  const outgoing = toRow({ key: { id: 'A2', remoteJid: '380501112233@s.whatsapp.net', fromMe: true }, messageTimestamp: 1700000001, status: 4, message: { conversation: 'ok' } }, { selfJid: 'me@s.whatsapp.net' });
  assert.equal(outgoing.status, 'read');
  assert.equal(outgoing.sender, 'me@s.whatsapp.net');
  assert.equal(toRow({ key: { id: 'S', remoteJid: 'status@broadcast' }, message: { conversation: 'x' } }), undefined);
  assert.equal(prettyJid('380501112233@s.whatsapp.net'), '+380501112233');
  assert.ok(isGroup('1203630@g.us'));
});

test('store: newest first, a chat keeps its newest preview, unread counts', () => {
  const store = openStore(':memory:');
  store.saveChat({ jid: 'a@s.whatsapp.net', name: 'А', lastTs: 10, lastText: 'старое' });
  store.saveChat({ jid: 'a@s.whatsapp.net', lastTs: 5, lastText: 'ещё старее' });
  assert.equal(store.getChat('a@s.whatsapp.net').last_text, 'старое');
  store.saveChat({ jid: 'b@s.whatsapp.net', name: 'Б', lastTs: 20, lastText: 'новое' });
  assert.deepEqual(store.chats().map((chat) => chat.jid), ['b@s.whatsapp.net', 'a@s.whatsapp.net']);
  for (const [id, ts] of [['1', 1], ['2', 2], ['3', 3]]) store.saveMessage({ chat: 'a@s.whatsapp.net', id, ts, fromMe: false, kind: 'text', text: id });
  const newest = store.messages('a@s.whatsapp.net', Number.MAX_SAFE_INTEGER, 2);
  assert.deepEqual(newest.map((message) => message.id), ['3', '2']);
  // The oldest of that page is the cursor for the next one; seq grows with time.
  assert.ok(newest[0].seq > newest[1].seq);
  assert.deepEqual(store.messages('a@s.whatsapp.net', newest[1].seq, 5).map((message) => message.id), ['1']);
  assert.equal(store.getMessageBySeq('a@s.whatsapp.net', newest[0].seq).id, '3');
  store.saveMessage({ chat: 'a@s.whatsapp.net', id: 'p1', ts: 4, fromMe: false, kind: 'image', text: '' });
  store.saveMessage({ chat: 'a@s.whatsapp.net', id: 'v1', ts: 5, fromMe: false, kind: 'voice', text: '' });
  store.saveMessage({ chat: 'a@s.whatsapp.net', id: 'l1', ts: 6, fromMe: false, kind: 'text', text: 'смотри https://example.com/x' });
  assert.deepEqual(store.sharedCounts('a@s.whatsapp.net'), { media: 1, files: 0, music: 0, voice: 1, links: 1, gifs: 0 });
  assert.deepEqual(store.shared('a@s.whatsapp.net', 'media', Number.MAX_SAFE_INTEGER, 10).map((message) => message.id), ['p1']);
  assert.deepEqual(store.shared('a@s.whatsapp.net', 'links', Number.MAX_SAFE_INTEGER, 10).map((message) => message.id), ['l1']);
  store.bumpUnread('a@s.whatsapp.net'); store.bumpUnread('a@s.whatsapp.net');
  assert.equal(store.getChat('a@s.whatsapp.net').unread, 2);
  store.setUnread('a@s.whatsapp.net', 0);
  assert.equal(store.getChat('a@s.whatsapp.net').unread, 0);
  store.close();
});

test('chat numbers are stable, in a private range and safe as JavaScript numbers', () => {
  const jids = ['380501112233@s.whatsapp.net', '120363025@g.us', '222805757030609@lid'];
  const numbers = jids.map(chatNumber);
  assert.deepEqual(numbers, jids.map(chatNumber));
  assert.equal(new Set(numbers).size, jids.length);
  for (const number of numbers) {
    assert.ok(isChatNumber(number));
    assert.ok(Number(number) >= 5e15 && Number(number) < Number.MAX_SAFE_INTEGER);
  }
  assert.ok(!isChatNumber('-1003997768702'));
  assert.ok(!isChatNumber('380501112233@s.whatsapp.net'));
});
