import mongoose from 'mongoose';
import { ChatChannel, MAX_GROUP_MEMBERS } from '../models/ChatChannel.js';
import { ChatMessage, MAX_MESSAGE_LENGTH } from '../models/ChatMessage.js';
import { ChannelRead } from '../models/ChannelRead.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { emitToConversation, emitToUser } from '../realtime/socket.js';
import {
  MESSAGE_POPULATE,
  MEMBER_SELECT,
  serializeMessage,
  serializeReactions,
  serializeConversation,
  serializeUser,
  loadSerializedMessage,
  setLastMessage,
  canRead,
  permissionsFor,
  isMember,
  isAppAdmin,
} from '../services/chat.service.js';
import { notifyUsers } from '../services/notification.service.js';

const MAX_REACTION_KINDS = 20;
const MAX_CONTACTS = 50;

function assertObjectId(id, label) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.badRequest(`Invalid ${label}`);
}

/** A conversation the caller may read; 404 (not 403) otherwise, so private chats stay invisible. */
async function findConversation(id, user, { populate = false } = {}) {
  assertObjectId(id, 'conversation');
  let query = ChatChannel.findById(id);
  if (populate) query = query.populate({ path: 'members', select: MEMBER_SELECT });
  const conversation = await query;
  if (!conversation || !canRead(conversation, user)) throw ApiError.notFound('Conversation not found');
  return conversation;
}

async function findMessage(id) {
  assertObjectId(id, 'message');
  const message = await ChatMessage.findById(id);
  if (!message) throw ApiError.notFound('Message not found');
  return message;
}

/** A message plus its conversation, both readable by the caller. */
async function findReadableMessage(id, user) {
  const message = await findMessage(id);
  const conversation = await ChatChannel.findById(message.channel);
  if (!conversation || !canRead(conversation, user)) throw ApiError.notFound('Message not found');
  return { message, conversation };
}

async function markRead(userId, channelId, at = new Date()) {
  await ChannelRead.updateOne(
    { user: userId, channel: channelId },
    { $max: { lastReadAt: at } },
    { upsert: true }
  );
}

/** New members start with everything before they joined already read. */
async function markReadFor(userIds, channelId, at = new Date()) {
  if (!userIds.length) return;
  await ChannelRead.bulkWrite(
    userIds.map((user) => ({
      updateOne: {
        filter: { user, channel: channelId },
        update: { $max: { lastReadAt: at } },
        upsert: true,
      },
    }))
  );
}

/** Active users among the given ids (de-duplicated), as ObjectIds. */
async function activeUserIds(ids) {
  const valid = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) =>
    mongoose.isValidObjectId(id)
  );
  if (!valid.length) return [];
  return User.find({ _id: { $in: valid }, isActive: true }).distinct('_id');
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw ApiError.badRequest('Group name is required');
  if (name.length > 60) throw ApiError.badRequest('Group name must be 60 characters or fewer');
  return name;
}

function cleanDescription(value) {
  const description = typeof value === 'string' ? value.trim() : '';
  if (description.length > 200) throw ApiError.badRequest('Description must be 200 characters or fewer');
  return description;
}

/** Tell everyone who can (or just could) see a conversation to refresh their chat list. */
function announceConversationChanged(conversation, extraUserIds = []) {
  emitToConversation(conversation, 'chat:conversations-changed', { id: conversation._id.toString() }, extraUserIds);
}

// ── Conversations ────────────────────────────────────────────────────────────

// GET /api/chat/channels — every conversation the caller can see, with their unread count
export async function listChannels(req, res) {
  const me = req.user._id;
  const groups = isAppAdmin(req.user) ? { type: 'group' } : { type: 'group', members: me };
  const filter = {
    $or: [
      { type: 'channel' },
      groups,
      // A direct chat shows up for the other person once it has a message.
      { type: 'direct', members: me, $or: [{ lastMessageAt: { $exists: true } }, { createdBy: me }] },
    ],
  };

  const [conversations, reads] = await Promise.all([
    ChatChannel.find(filter)
      .sort({ sortOrder: 1, createdAt: 1 })
      .populate({ path: 'members', select: MEMBER_SELECT }),
    ChannelRead.find({ user: me }),
  ]);

  const readMap = new Map(reads.map((r) => [r.channel.toString(), r.lastReadAt]));
  // Without a read cursor, only messages since the account was created count as unread.
  const fallback = req.user.createdAt;

  const unreadCounts = await Promise.all(
    conversations.map((ch) =>
      ch.lastMessageAt && ch.lastMessageAt > (readMap.get(ch._id.toString()) ?? fallback)
        ? ChatMessage.countDocuments({
            channel: ch._id,
            sender: { $ne: me },
            createdAt: { $gt: readMap.get(ch._id.toString()) ?? fallback },
          })
        : 0
    )
  );

  res.json({
    success: true,
    channels: conversations.map((ch, i) => serializeConversation(ch, req.user, unreadCounts[i])),
  });
}

// GET /api/chat/contacts?q= — people the caller can start a chat with or add to a group
export async function listContacts(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  // Super admins run the console only; they are not chat contacts.
  const filter = { isActive: true, _id: { $ne: req.user._id }, role: { $ne: 'superadmin' } };
  if (q) filter.fullName = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };

  const users = await User.find(filter).select(MEMBER_SELECT).sort({ fullName: 1 }).limit(MAX_CONTACTS);
  res.json({ success: true, contacts: users.map(serializeUser) });
}

// POST /api/chat/direct { userId } — the one-to-one chat with that user, created if needed
export async function openDirectChat(req, res) {
  const otherId = String(req.body?.userId ?? '');
  assertObjectId(otherId, 'user');
  if (otherId === req.user._id.toString()) throw ApiError.badRequest('You cannot message yourself');

  const other = await User.findOne({ _id: otherId, isActive: true }).select('_id');
  if (!other) throw ApiError.notFound('That person is not available');

  const pair = [req.user._id.toString(), otherId].sort();
  // The slug's unique index makes this safe if both people open the chat at the same moment.
  const conversation = await ChatChannel.findOneAndUpdate(
    { slug: `dm-${pair[0]}-${pair[1]}` },
    { $setOnInsert: { type: 'direct', members: pair, createdBy: req.user._id } },
    { upsert: true, returnDocument: 'after' }
  ).populate({ path: 'members', select: MEMBER_SELECT });

  res.json({ success: true, channel: serializeConversation(conversation, req.user) });
}

// POST /api/chat/groups { name, description?, memberIds[] }
export async function createGroup(req, res) {
  const name = cleanName(req.body?.name);
  const description = cleanDescription(req.body?.description);

  // The creator, the chosen people, and every app admin (admins are in every group).
  const [chosen, appAdmins] = await Promise.all([
    activeUserIds(req.body?.memberIds),
    User.find({ role: 'admin', isActive: true }).distinct('_id'),
  ]);
  const memberIds = [
    ...new Map([req.user._id, ...chosen, ...appAdmins].map((id) => [id.toString(), id])).values(),
  ];
  if (memberIds.length < 2) throw ApiError.badRequest('Add at least one other person to the group');
  if (memberIds.length > MAX_GROUP_MEMBERS) {
    throw ApiError.badRequest(`A group can have at most ${MAX_GROUP_MEMBERS} members`);
  }

  const _id = new mongoose.Types.ObjectId();
  const conversation = await ChatChannel.create({
    _id,
    type: 'group',
    slug: `group-${_id}`,
    name,
    description,
    members: memberIds,
    admins: [req.user._id],
    createdBy: req.user._id,
  });
  await markReadFor(memberIds, conversation._id);
  await conversation.populate({ path: 'members', select: MEMBER_SELECT });

  announceConversationChanged(conversation);
  res.status(201).json({ success: true, channel: serializeConversation(conversation, req.user) });

  const others = memberIds.filter((id) => !id.equals(req.user._id));
  notifyUsers(others, {
    type: 'announcement',
    title: `${req.user.fullName?.trim() || 'Someone'} added you to "${name}"`,
    message: 'Open Community to start chatting with the group.',
  }).catch((err) => console.error('Group notification failed:', err));
}

async function findManagedGroup(id, user) {
  const conversation = await findConversation(id, user);
  if (conversation.type !== 'group') throw ApiError.badRequest('Only groups can be changed');
  return conversation;
}

// PATCH /api/chat/groups/:id { name?, description? } — group admins and app admins
export async function updateGroup(req, res) {
  const conversation = await findManagedGroup(req.params.id, req.user);
  if (!permissionsFor(conversation, req.user).canManage) {
    throw ApiError.forbidden('Only group admins can edit the group');
  }
  if (req.body?.name !== undefined) conversation.name = cleanName(req.body.name);
  if (req.body?.description !== undefined) conversation.description = cleanDescription(req.body.description);
  await conversation.save();
  await conversation.populate({ path: 'members', select: MEMBER_SELECT });

  announceConversationChanged(conversation);
  res.json({ success: true, channel: serializeConversation(conversation, req.user) });
}

// POST /api/chat/groups/:id/members { userIds[] } — group admins and app admins
export async function addGroupMembers(req, res) {
  const conversation = await findManagedGroup(req.params.id, req.user);
  if (!permissionsFor(conversation, req.user).canManage) {
    throw ApiError.forbidden('Only group admins can add members');
  }

  const toAdd = (await activeUserIds(req.body?.userIds)).filter((id) => !isMember(conversation, id));
  if (!toAdd.length) throw ApiError.badRequest('Choose at least one new member');
  if (conversation.members.length + toAdd.length > MAX_GROUP_MEMBERS) {
    throw ApiError.badRequest(`A group can have at most ${MAX_GROUP_MEMBERS} members`);
  }

  await ChatChannel.updateOne({ _id: conversation._id }, { $addToSet: { members: { $each: toAdd } } });
  await markReadFor(toAdd, conversation._id);
  const fresh = await findConversation(conversation._id, req.user, { populate: true });

  announceConversationChanged(fresh);
  res.json({ success: true, channel: serializeConversation(fresh, req.user) });

  notifyUsers(toAdd, {
    type: 'announcement',
    title: `${req.user.fullName?.trim() || 'Someone'} added you to "${fresh.name}"`,
    message: 'Open Community to start chatting with the group.',
  }).catch((err) => console.error('Group notification failed:', err));
}

// DELETE /api/chat/groups/:id/members/:userId — remove someone (group admins), or leave (yourself)
export async function removeGroupMember(req, res) {
  const conversation = await findManagedGroup(req.params.id, req.user);
  const targetId = String(req.params.userId);
  assertObjectId(targetId, 'user');

  const leaving = targetId === req.user._id.toString();
  const perms = permissionsFor(conversation, req.user);
  if (leaving ? !perms.canLeave : !perms.canManage) {
    throw ApiError.forbidden(leaving ? 'You cannot leave this group' : 'Only group admins can remove members');
  }
  if (!isMember(conversation, targetId)) throw ApiError.badRequest('That person is not in this group');

  const target = await User.findById(targetId).select('role');
  if (target?.role === 'admin') throw ApiError.badRequest('Admins are members of every group');

  conversation.members = conversation.members.filter((m) => m.toString() !== targetId);
  conversation.admins = conversation.admins.filter((m) => m.toString() !== targetId);
  // Keep at least one group admin among regular members, so the group stays manageable.
  if (!conversation.admins.length && conversation.members.length) {
    const nonAdmins = await User.find({ _id: { $in: conversation.members }, role: { $nin: ['admin', 'superadmin'] } }).distinct(
      '_id'
    );
    const heir = conversation.members.find((m) => nonAdmins.some((id) => id.equals(m)));
    if (heir) conversation.admins = [heir];
  }
  await conversation.save();
  await ChannelRead.deleteOne({ user: targetId, channel: conversation._id });

  announceConversationChanged(conversation, [targetId]);
  res.json({ success: true });
}

// ── Messages ─────────────────────────────────────────────────────────────────

// GET /api/chat/channels/:id/messages?before=<messageId>&limit=50 — oldest→newest page
export async function listMessages(req, res) {
  const channel = await findConversation(req.params.id, req.user);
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
  const channel = await findConversation(req.params.id, req.user);
  if (!permissionsFor(channel, req.user).canPost) {
    throw ApiError.forbidden(
      channel.isAnnouncement ? 'Only trainers can post in announcement channels' : 'You cannot post here'
    );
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
      throw ApiError.badRequest('Reply must be in the same conversation');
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
  await setLastMessage(channel._id, created, req.user);

  const message = await loadSerializedMessage(created._id);
  // clientId lets the sender's tabs swap their optimistic bubble for the saved message.
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.slice(0, 64) : undefined;
  emitToConversation(channel, 'chat:message', clientId ? { ...message, clientId } : message);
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

  const { message, conversation } = await findReadableMessage(req.params.id, req.user);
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
  emitToConversation(conversation, 'chat:reaction', payload);
  res.json({ success: true, ...payload });
}

// PATCH /api/chat/messages/:id/pin { isPinned } — one pinned message per conversation
export async function setPinned(req, res) {
  const { isPinned } = req.body ?? {};
  if (typeof isPinned !== 'boolean') throw ApiError.badRequest('isPinned must be true or false');

  const { message, conversation } = await findReadableMessage(req.params.id, req.user);
  if (!permissionsFor(conversation, req.user).canPin) {
    throw ApiError.forbidden('You cannot pin messages here');
  }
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
  emitToConversation(conversation, 'chat:pin', payload);
  res.json({ success: true, ...payload });
}

// POST /api/chat/channels/:id/read — clears the caller's unread badge on every device
export async function markChannelRead(req, res) {
  const channel = await findConversation(req.params.id, req.user);
  await markRead(req.user._id, channel._id);
  emitToUser(req.user._id, 'chat:read', { channelId: channel._id.toString() });
  res.json({ success: true });
}
