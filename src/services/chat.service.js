import { ChatChannel } from '../models/ChatChannel.js';
import { ChatMessage } from '../models/ChatMessage.js';

export const DEFAULT_CHANNELS = [
  {
    slug: 'trainer-announcements',
    name: 'trainer-announcements',
    description: 'Official campaign briefs, policy reminders & weekly coaching notes',
    isAnnouncement: true,
  },
  {
    slug: 'milkimom',
    name: 'milkimom',
    productId: 'milkimom',
    description: 'Milkimom scripts, community feedback & joint conversion coordination',
  },
  {
    slug: 'milkready',
    name: 'milkready',
    productId: 'milkready',
    description: 'MilkReady sachet pack updates & expecting mom group discussions',
  },
  {
    slug: 'smoothflow',
    name: 'smoothflow',
    productId: 'smoothflow',
    description: 'SmoothFlow botanical hydration routine tips & Q&A',
  },
  {
    slug: 'stableflow',
    name: 'stableflow',
    productId: 'stableflow',
    description: 'StableFlow outreach ideas for working mothers',
  },
  {
    slug: 'milkoff',
    name: 'milkoff',
    productId: 'milkoff',
    description: 'MilkOff transition conversations & empathetic reply examples',
  },
];

/** Idempotent: creates any missing default channel, never overwrites edits. */
export async function ensureDefaultChannels() {
  await ChatChannel.bulkWrite(
    DEFAULT_CHANNELS.map((ch, i) => ({
      updateOne: {
        filter: { slug: ch.slug },
        update: { $setOnInsert: { ...ch, sortOrder: i } },
        upsert: true,
      },
    }))
  );
}

export const MESSAGE_POPULATE = [
  { path: 'sender', select: 'fullName role avatar' },
  { path: 'replyTo', select: 'text sender', populate: { path: 'sender', select: 'fullName' } },
];

export function serializeReactions(reactions = []) {
  return reactions
    .filter((r) => r.users?.length)
    .map((r) => ({
      emoji: r.emoji,
      count: r.users.length,
      userIds: r.users.map((u) => u.toString()),
    }));
}

/** Shape sent to clients over REST and the socket. Expects MESSAGE_POPULATE to have been applied. */
export function serializeMessage(msg) {
  const sender = msg.sender;
  return {
    id: msg._id.toString(),
    channelId: msg.channel.toString(),
    sender: sender
      ? {
          id: sender._id.toString(),
          fullName: sender.fullName?.trim() || 'EasyTaka Member',
          role: sender.role,
          avatarUrl: sender.avatar?.url || '',
        }
      : { id: '', fullName: 'Deleted user', role: 'promoter', avatarUrl: '' },
    text: msg.text,
    imageUrl: msg.imageUrl || '',
    replyTo: msg.replyTo
      ? {
          id: msg.replyTo._id.toString(),
          senderName: msg.replyTo.sender?.fullName?.trim() || 'EasyTaka Member',
          excerpt: (msg.replyTo.text || '📷 Photo').slice(0, 72),
        }
      : null,
    reactions: serializeReactions(msg.reactions),
    isPinned: !!msg.isPinned,
    createdAt: msg.createdAt.toISOString(),
  };
}

export async function loadSerializedMessage(id) {
  const msg = await ChatMessage.findById(id).populate(MESSAGE_POPULATE);
  return msg ? serializeMessage(msg) : null;
}
