import mongoose from 'mongoose';
import { ChatChannel } from '../models/ChatChannel.js';
import { ChatMessage, MAX_MESSAGE_LENGTH } from '../models/ChatMessage.js';
import { ChannelRead } from '../models/ChannelRead.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { emitToMembers, emitToUser } from '../realtime/socket.js';
import {
  MESSAGE_POPULATE,
  serializeMessage,
  serializeReactions,
  loadSerializedMessage,
} from '../services/chat.service.js';
import { notifyUsers } from '../services/notification.service.js';

const TRAINER_ROLES = ['manager', 'admin'];
const MAX_REACTION_KINDS = 20;

function assertObjectId(id, label) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.badRequest(`Invalid ${label}`);
}

async function findChannel(id) {
  assertObjectId(id, 'channel');
  const channel = await ChatChannel.findById(id);
  if (!channel) throw ApiError.notFound('Channel not found');
  return channel;
}

async function findMessage(id) {
  assertObjectId(id, 'message');
  const message = await ChatMessage.findById(id);
  if (!message) throw ApiError.notFound('Message not found');
  return message;
}

async function markRead(userId, channelId, at = new Date()) {
  await ChannelRead.updateOne(
    { user: userId, channel: channelId },
    { $max: { lastReadAt: at } },
    { upsert: true }
  );
}

// GET /api/chat/channels — channels with the caller's unread count
export async function listChannels(req, res) {
  const [channels, reads] = await Promise.all([
    ChatChannel.find().sort({ sortOrder: 1, createdAt: 1 }),
    ChannelRead.find({ user: req.user._id }),
  ]);

  const readMap = new Map(reads.map((r) => [r.channel.toString(), r.lastReadAt]));
  // Without a read cursor, only messages since the account was created count as unread.
  const fallback = req.user.createdAt;

  const unreadCounts = await Promise.all(
    channels.map((ch) =>
      ChatMessage.countDocuments({
        channel: ch._id,
        sender: { $ne: req.user._id },
        createdAt: { $gt: readMap.get(ch._id.toString()) ?? fallback },
      })
    )
  );

  res.json({
    success: true,
    channels: channels.map((ch, i) => ({ ...ch.toJSON(), unreadCount: unreadCounts[i] })),
  });
}

// GET /api/chat/channels/:id/messages?before=<messageId>&limit=50 — oldest→newest page
export async function listMessages(req, res) {
  const channel = await findChannel(req.params.id);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

  const filter = { channel: channel._id };
  if (req.query.before) {
    assertObjectId(req.query.before, 'cursor');
    filter._id = { $lt: req.query.before };
  }

  const docs = await ChatMessage.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .populate(MESSAGE_POPULATE);

  const hasMore = docs.length > limit;
  const page = docs.slice(0, limit).reverse();

  // The pinned message may be older than the loaded page; always send it.
  let pinned = null;
  if (!page.some((m) => m.isPinned)) {
    const pinnedDoc = await ChatMessage.findOne({ channel: channel._id, isPinned: true }).populate(
      MESSAGE_POPULATE
    );
    pinned = pinnedDoc ? serializeMessage(pinnedDoc) : null;
  }

  res.json({ success: true, messages: page.map(serializeMessage), hasMore, pinned });
}

// POST /api/chat/channels/:id/messages { text?, imageUrl?, replyToId?, clientId? }
export async function sendMessage(req, res) {
  const channel = await findChannel(req.params.id);
  if (channel.isAnnouncement && !TRAINER_ROLES.includes(req.user.role)) {
    throw ApiError.forbidden('Only trainers can post in announcement channels');
  }

  const { text, imageUrl, replyToId } = req.body ?? {};
  const cleanText = typeof text === 'string' ? text.trim() : '';
  const cleanImage = typeof imageUrl === 'string' ? imageUrl.trim() : '';

  if (!cleanText && !cleanImage) throw ApiError.badRequest('Message cannot be empty');
  if (cleanText.length > MAX_MESSAGE_LENGTH) {
    throw ApiError.badRequest(`Message must be ${MAX_MESSAGE_LENGTH} characters or fewer`);
  }
  if (cleanImage && !/^https:\/\/\S+$/i.test(cleanImage)) {
    throw ApiError.badRequest('Image must be an uploaded https URL');
  }

  let replyTo;
  if (replyToId) {
    const parent = await findMessage(replyToId);
    if (!parent.channel.equals(channel._id)) {
      throw ApiError.badRequest('Reply must be in the same channel');
    }
    replyTo = parent._id;
  }

  const created = await ChatMessage.create({
    channel: channel._id,
    sender: req.user._id,
    text: cleanText,
    imageUrl: cleanImage,
    replyTo,
  });

  const message = await loadSerializedMessage(created._id);
  // clientId lets the sender's tabs swap their optimistic bubble for the saved message.
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.slice(0, 64) : undefined;
  emitToMembers('chat:message', clientId ? { ...message, clientId } : message);
  await markRead(req.user._id, channel._id, created.createdAt);

  res.status(201).json({ success: true, message });

  if (channel.isAnnouncement) {
    // Detached: the message is already delivered; a notification failure must not surface as a request error.
    announceToMembers(req.user._id, message).catch((err) =>
      console.error('Announcement notification failed:', err)
    );
  }
}

async function announceToMembers(senderId, message) {
  const recipients = await User.find({ isActive: true, _id: { $ne: senderId } }).distinct('_id');
  const preview = message.text || '📷 Shared a photo';
  await notifyUsers(recipients, {
    type: 'announcement',
    title: `New announcement from ${message.sender.fullName}`,
    message: preview.length > 200 ? `${preview.slice(0, 197)}…` : preview,
  });
}

// POST /api/chat/messages/:id/reactions { emoji } — toggles the caller's reaction
export async function toggleReaction(req, res) {
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
  if (!emoji || emoji.length > 16 || /\s/.test(emoji)) {
    throw ApiError.badRequest('Invalid reaction');
  }

  const message = await findMessage(req.params.id);
  const me = req.user._id;
  const existing = message.reactions.find((r) => r.emoji === emoji);

  // Atomic updates so concurrent reactions from different users don't overwrite each other.
  if (existing?.users.some((u) => u.equals(me))) {
    await ChatMessage.updateOne(
      { _id: message._id, 'reactions.emoji': emoji },
      { $pull: { 'reactions.$.users': me } }
    );
    await ChatMessage.updateOne({ _id: message._id }, { $pull: { reactions: { users: { $size: 0 } } } });
  } else {
    const added = await ChatMessage.updateOne(
      { _id: message._id, 'reactions.emoji': emoji },
      { $addToSet: { 'reactions.$.users': me } }
    );
    if (added.matchedCount === 0) {
      if (message.reactions.length >= MAX_REACTION_KINDS) {
        throw ApiError.badRequest('Too many different reactions on this message');
      }
      const pushed = await ChatMessage.updateOne(
        { _id: message._id, 'reactions.emoji': { $ne: emoji } },
        { $push: { reactions: { emoji, users: [me] } } }
      );
      if (pushed.matchedCount === 0) {
        // Someone else created this reaction in the meantime — join it.
        await ChatMessage.updateOne(
          { _id: message._id, 'reactions.emoji': emoji },
          { $addToSet: { 'reactions.$.users': me } }
        );
      }
    }
  }

  const fresh = await ChatMessage.findById(message._id).select('channel reactions');
  const payload = {
    messageId: message._id.toString(),
    channelId: fresh.channel.toString(),
    reactions: serializeReactions(fresh.reactions),
  };
  emitToMembers('chat:reaction', payload);
  res.json({ success: true, ...payload });
}

// PATCH /api/chat/messages/:id/pin { isPinned } (manager/admin) — one pinned message per channel
export async function setPinned(req, res) {
  const { isPinned } = req.body ?? {};
  if (typeof isPinned !== 'boolean') throw ApiError.badRequest('isPinned must be true or false');

  const message = await findMessage(req.params.id);
  if (isPinned) {
    await ChatMessage.updateMany(
      { channel: message.channel, isPinned: true, _id: { $ne: message._id } },
      { $set: { isPinned: false } }
    );
  }
  message.isPinned = isPinned;
  await message.save();

  const pinned = isPinned ? await loadSerializedMessage(message._id) : null;
  const payload = { channelId: message.channel.toString(), pinned };
  emitToMembers('chat:pin', payload);
  res.json({ success: true, ...payload });
}

// POST /api/chat/channels/:id/read — clears the caller's unread badge on every device
export async function markChannelRead(req, res) {
  const channel = await findChannel(req.params.id);
  await markRead(req.user._id, channel._id);
  emitToUser(req.user._id, 'chat:read', { channelId: channel._id.toString() });
  res.json({ success: true });
}
