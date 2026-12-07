import { Server } from 'socket.io';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { ChatChannel } from '../models/ChatChannel.js';
import { canRead } from '../services/chat.service.js';
import { AUTH_COOKIE, verifyToken } from '../utils/token.js';

/**
 * Realtime layer (Socket.IO over WebSocket, long-polling fallback).
 *
 * Rooms:
 *   user:<id>  every socket of one user (all their tabs/devices) — notifications, read-state sync
 *   members    every authenticated socket — public channel messages, reactions, pins, typing
 *   staff      managers & admins — approval queue changes
 *   admins     admins — they can read every group chat
 *
 * Group and direct chats are private: their events go to each member's user room
 * (and, for groups, the admins room) — see emitToConversation.
 *
 * Writes go through the REST API; controllers call the emit helpers below after saving.
 * Sockets only send ephemeral signals (typing), never persisted data.
 */

let io = null;

const MEMBERS_ROOM = 'members';
const STAFF_ROOM = 'staff';
const ADMINS_ROOM = 'admins';
const STAFF_ROLES = ['manager', 'admin', 'superadmin'];
const userRoom = (userId) => `user:${userId}`;

function readCookie(header, name) {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Same auth as the REST `protect` middleware: Bearer token (handshake auth) or the httpOnly cookie. */
async function authenticate(socket, next) {
  try {
    const token =
      (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
      readCookie(socket.handshake.headers.cookie, AUTH_COOKIE);
    if (!token) return next(new Error('unauthorized'));

    const payload = verifyToken(token);
    const user = await User.findById(payload.id).select('fullName role isActive');
    if (!user || !user.isActive) return next(new Error('unauthorized'));

    socket.data.user = {
      id: user._id.toString(),
      fullName: user.fullName?.trim() || 'A member',
      role: user.role,
    };
    next();
  } catch {
    next(new Error('unauthorized'));
  }
}

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: env.clientUrls, credentials: true },
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  io.use(authenticate);

  io.on('connection', (socket) => {
    const me = socket.data.user;
    socket.join(userRoom(me.id));
    socket.join(MEMBERS_ROOM);
    if (STAFF_ROLES.includes(me.role)) socket.join(STAFF_ROOM);
    if (me.role === 'admin' || me.role === 'superadmin') socket.join(ADMINS_ROOM);

    // Ephemeral typing signal, relayed to the conversation's other readers. Throttled client-side.
    socket.on('chat:typing', async (payload) => {
      const channelId = payload?.channelId;
      if (typeof channelId !== 'string' || !mongoose.isValidObjectId(channelId)) return;
      try {
        const conversation = await ChatChannel.findById(channelId).select('type members');
        if (!conversation || !canRead(conversation, me)) return;
        socket.to(conversationRooms(conversation)).emit('chat:typing', {
          channelId,
          isTyping: payload.isTyping !== false,
          user: { id: me.id, fullName: me.fullName },
        });
      } catch {
        // A dropped typing signal is harmless.
      }
    });
  });

  return io;
}

export function emitToUser(userId, event, payload) {
  io?.to(userRoom(String(userId))).emit(event, payload);
}

export function emitToMembers(event, payload) {
  io?.to(MEMBERS_ROOM).emit(event, payload);
}

/** Rooms that may read a conversation (`type` and `members` are enough). */
function conversationRooms(conversation, extraUserIds = []) {
  if (!conversation.type || conversation.type === 'channel') return [MEMBERS_ROOM];
  const ids = new Set([...(conversation.members ?? []), ...extraUserIds].map((m) => String(m?._id ?? m)));
  const rooms = [...ids].map(userRoom);
  if (conversation.type === 'group') rooms.push(ADMINS_ROOM);
  return rooms;
}

/**
 * Emit a chat event to everyone allowed to read the conversation.
 * `extraUserIds` also reach people who just lost access (e.g. removed from a group).
 */
export function emitToConversation(conversation, event, payload, extraUserIds = []) {
  io?.to(conversationRooms(conversation, extraUserIds)).emit(event, payload);
}

/** Managers & admins (approvers). */
export function emitToStaff(event, payload) {
  io?.to(STAFF_ROOM).emit(event, payload);
}

/** Force-close every socket of a user (e.g. after deactivation). */
export function disconnectUser(userId) {
  io?.in(userRoom(String(userId))).disconnectSockets(true);
}
