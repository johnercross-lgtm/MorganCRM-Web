/**
 * Baileys messages -> the small rows the CRM shows. Pure functions: no socket, no disk.
 */

const MEDIA = {
  imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', documentMessage: 'document', stickerMessage: 'sticker',
};

const long = (value) => (value && typeof value === 'object' && 'low' in value ? Number(value.low) : Number(value ?? 0));

/** Unwraps ephemeral / view-once / edited wrappers down to the real content. */
export function unwrap(message) {
  let current = message ?? {};
  for (let depth = 0; depth < 6; depth += 1) {
    const inner = current.ephemeralMessage?.message ?? current.viewOnceMessage?.message ?? current.viewOnceMessageV2?.message
      ?? current.documentWithCaptionMessage?.message ?? current.editedMessage?.message?.protocolMessage?.editedMessage;
    if (!inner) break;
    current = inner;
  }
  return current;
}

export function jidUser(jid) {
  return String(jid ?? '').split('@')[0].split(':')[0];
}

export function isGroup(jid) {
  return String(jid ?? '').endsWith('@g.us');
}

/** `+380…` for a phone jid, nothing readable for an anonymous (lid) one. */
export function prettyJid(jid) {
  const value = String(jid ?? '');
  if (value.endsWith('@s.whatsapp.net')) return `+${jidUser(value)}`;
  return isGroup(value) ? 'Группа' : 'Контакт';
}

/**
 * Returns `{ kind, text, media }` or `undefined` for things the timeline does not show
 * (reactions, protocol and key-distribution messages, empty stubs).
 */
export function describe(rawMessage) {
  const content = unwrap(rawMessage);
  if (!content || Object.keys(content).length === 0) return undefined;
  if (content.protocolMessage || content.senderKeyDistributionMessage || content.reactionMessage || content.pollUpdateMessage) return undefined;

  if (content.conversation) return { kind: 'text', text: content.conversation };
  if (content.extendedTextMessage) return { kind: 'text', text: content.extendedTextMessage.text ?? '' };

  for (const [key, kind] of Object.entries(MEDIA)) {
    const media = content[key];
    if (!media) continue;
    const isVoice = key === 'audioMessage' && media.ptt;
    return {
      kind: isVoice ? 'voice' : kind,
      text: media.caption ?? '',
      media: {
        kind: isVoice ? 'voice' : kind, mime: media.mimetype ?? '', name: media.fileName ?? '', size: long(media.fileLength),
        seconds: long(media.seconds), width: media.width ?? undefined, height: media.height ?? undefined,
      },
    };
  }
  if (content.contactMessage) return { kind: 'contact', text: content.contactMessage.displayName ?? 'Контакт' };
  if (content.contactsArrayMessage) return { kind: 'contact', text: content.contactsArrayMessage.displayName ?? 'Контакты' };
  if (content.locationMessage) {
    const place = content.locationMessage;
    return { kind: 'location', text: place.name || place.address || `${place.degreesLatitude}, ${place.degreesLongitude}` };
  }
  if (content.pollCreationMessage || content.pollCreationMessageV3) return { kind: 'poll', text: (content.pollCreationMessage ?? content.pollCreationMessageV3).name ?? 'Опрос' };
  const type = Object.keys(content).find((key) => key !== 'messageContextInfo') ?? 'пусто';
  return { kind: 'other', text: `Сообщение, которое нельзя показать в CRM (${type.replace(/Message$/, '')})` };
}

export function previewOf(described) {
  if (!described) return '';
  const label = { image: 'Фото', video: 'Видео', voice: 'Голосовое сообщение', audio: 'Аудио', document: 'Файл', sticker: 'Стикер', contact: 'Контакт', location: 'Место', poll: 'Опрос' }[described.kind];
  if (!label) return described.text;
  return described.text ? `${label}: ${described.text}` : label;
}

/** The phone behind an anonymous (`@lid`) chat, when the message key carries it. */
export function phoneAlias(key) {
  const alt = [key?.remoteJidAlt, key?.participantAlt].find((jid) => String(jid ?? '').endsWith('@s.whatsapp.net'));
  return alt ? `+${jidUser(alt)}` : undefined;
}

/** A Baileys `WAMessage` as a store row, or `undefined` when it is not for the timeline. */
export function toRow(message, { chatJid, selfJid } = {}) {
  const key = message?.key;
  if (!key?.id) return undefined;
  const chat = chatJid ?? key.remoteJid;
  if (!chat || chat === 'status@broadcast' || chat.endsWith('@newsletter')) return undefined;
  const described = describe(message.message);
  if (!described) return undefined;
  const fromMe = Boolean(key.fromMe);
  const sender = fromMe ? selfJid : (key.participant ?? key.remoteJid);
  return {
    chat, id: key.id, ts: long(message.messageTimestamp), fromMe, sender, senderName: fromMe ? 'Вы' : message.pushName || undefined,
    kind: described.kind, text: described.text, media: described.media,
    status: fromMe ? ({ 0: 'error', 1: 'pending', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' }[message.status] ?? 'sent') : 'received',
  };
}

const CID_BASE = 5_000_000_000_000_000;

/**
 * A stable number for a WhatsApp chat, in a range no Telegram chat ever uses, so the CRM
 * (which keys every client by a number) can hold WhatsApp chats beside Telegram ones.
 * 5e15 + a 48-bit FNV-1a hash of the jid; still below 2^53, so it survives JSON and JavaScript.
 */
export function chatNumber(jid) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of Buffer.from(String(jid), 'utf8')) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return String(CID_BASE + Number(hash & 0xffffffffffffn) % 1_000_000_000_000_000);
}

export function isChatNumber(value) {
  return /^\d{16}$/.test(String(value)) && Number(value) >= CID_BASE && Number(value) < CID_BASE * 2;
}
