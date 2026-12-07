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
  // Channels created before groups/direct chats existed have no type.
  await ChatChannel.updateMany({ type: { $exists: false } }, { $set: { type: 'channel' } });

  await ChatChannel.bulkWrite(
    DEFAULT_CHANNELS.map((ch, i) => ({
      updateOne: {
        filter: { slug: ch.slug },
        update: { $setOnInsert: { ...ch, type: 'channel', sortOrder: i } },
        upsert: true,
      },
    }))
  );

  await backfillLastMessages();
}

/** Conversations with messages but no stored preview (created before previews existed). */
async function backfillLastMessages() {
  const missing = await ChatChannel.find({ lastMessageAt: { $exists: false } }).select('_id');
  for (const ch of missing) {
    const latest = await ChatMessage.findOne({ channel: ch._id })
      .sort({ _id: -1 })
      .populate({ path: 'sender', select: 'fullName' });
    if (latest) await setLastMessage(ch._id, latest, latest.sender);
  }
}

// ── Access rules ─────────────────────────────────────────────────────────────

export const TRAINER_ROLES = ['manager', 'admin', 'superadmin'];

const idOf = (v) => (v?._id ?? v).toString();

export const isAppAdmin = (user) => user?.role === 'admin' || user?.role === 'superadmin';
const isTrainer = (user) => TRAINER_ROLES.includes(user?.role);

export function isMember(conversation, userId) {
  const id = String(userId);
  return (conversation.members ?? []).some((m) => idOf(m) === id);
}

function isGroupAdmin(conversation, userId) {
  const id = String(userId);
  return (conversation.admins ?? []).some((m) => idOf(m) === id);
}

/** `user` needs `_id` (or `id`) and `role`. */
export function canRead(conversation, user) {
  const userId = user._id ?? user.id;
  if (conversation.type === 'group') return isAppAdmin(user) || isMember(conversation, userId);
  if (conversation.type === 'direct') return isMember(conversation, userId);
  return true;
}

export function permissionsFor(conversation, user) {
  const userId = user._id ?? user.id;
  const read = canRead(conversation, user);
  if (conversation.type === 'group') {
    const manage = isAppAdmin(user) || isGroupAdmin(conversation, userId);
    return {
      canPost: read,
      canManage: manage,
      canPin: manage || isTrainer(user),
      // App admins are members of every group, so they don't leave.
      canLeave: isMember(conversation, userId) && !isAppAdmin(user),
    };
  }
  if (conversation.type === 'direct') {
    return { canPost: read, canManage: false, canPin: read, canLeave: false };
  }
  return {
    canPost: !conversation.isAnnouncement || isTrainer(user),
    canManage: false,
    canPin: isTrainer(user),
    canLeave: false,
  };
}

// ── Serialization ────────────────────────────────────────────────────────────

export const MEMBER_SELECT = 'fullName role avatar isActive';

export function serializeUser(user) {
  if (!user || !user._id) return { id: '', fullName: 'Deleted user', role: 'promoter', avatarUrl: '' };
  return {
    id: user._id.toString(),
    fullName: user.fullName?.trim() || 'EasyTaka Member',
    role: user.role,
    avatarUrl: user.avatar?.url || '',
  };
}

/** One conversation as `viewer` sees it. Expects `members` populated with MEMBER_SELECT. */
export function serializeConversation(conversation, viewer, unreadCount = 0) {
  const viewerId = String(viewer._id ?? viewer.id);
  const members = conversation.type === 'channel' ? [] : (conversation.members ?? []).map(serializeUser);
  const peer =
    conversation.type === 'direct'
      ? members.find((m) => m.id !== viewerId) ?? { id: '', fullName: 'Deleted user', role: 'promoter', avatarUrl: '' }
      : null;
  const last = conversation.lastMessage?.at ? conversation.lastMessage : null;

  return {
    id: conversation._id.toString(),
    type: conversation.type || 'channel',
    slug: conversation.slug,
    name: peer ? peer.fullName : conversation.name,
    description: conversation.description || '',
    productId: conversation.productId || '',
    isAnnouncement: !!conversation.isAnnouncement,
    members,
    adminIds: (conversation.admins ?? []).map(idOf),
    createdBy: conversation.createdBy ? idOf(conversation.createdBy) : null,
    peer,
    lastMessage: last
      ? {
          text: last.text,
          senderId: last.senderId ? last.senderId.toString() : '',
          senderName: last.senderName,
          at: last.at.toISOString(),
        }
      : null,
    createdAt: conversation.createdAt?.toISOString() ?? null,
    unreadCount,
    permissions: permissionsFor(conversation, viewer),
  };
}

/** Store the list preview for a conversation. */
export async function setLastMessage(conversationId, message, sender) {
  await ChatChannel.updateOne(
    { _id: conversationId },
    {
      $set: {
        lastMessage: {
          text: message.text || '📷 Photo',
          senderId: sender?._id,
          senderName: sender?.fullName?.trim() || 'EasyTaka Member',
          at: message.createdAt,
        },
        lastMessageAt: message.createdAt,
      },
    }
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
