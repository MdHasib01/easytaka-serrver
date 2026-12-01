import mongoose from 'mongoose';
import { Notification, NOTIFICATION_TYPES } from '../models/Notification.js';
import { ApiError } from '../utils/ApiError.js';
import { emitToUser } from '../realtime/socket.js';
import { notifyUser } from '../services/notification.service.js';

// GET /api/notifications?limit=50
export async function listNotifications(req, res) {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const [notifications, unreadCount] = await Promise.all([
    Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(limit),
    Notification.countDocuments({ user: req.user._id, read: false }),
  ]);
  res.json({ success: true, notifications, unreadCount });
}

// POST /api/notifications { type, title, message } — creates a notification for the caller only.
// Used by client-side flows that don't have a backend yet (attendance, submissions, …).
export async function createOwnNotification(req, res) {
  const { type, title, message } = req.body ?? {};
  if (!NOTIFICATION_TYPES.includes(type)) {
    throw ApiError.badRequest(`Type must be one of: ${NOTIFICATION_TYPES.join(', ')}`);
  }
  if (typeof title !== 'string' || !title.trim()) throw ApiError.badRequest('Title is required');

  const notification = await notifyUser(req.user._id, {
    type,
    title: title.trim(),
    message: typeof message === 'string' ? message.trim() : '',
  });
  res.status(201).json({ success: true, notification });
}

// PATCH /api/notifications/read-all
export async function markAllRead(req, res) {
  await Notification.updateMany({ user: req.user._id, read: false }, { $set: { read: true } });
  emitToUser(req.user._id, 'notification:read', { all: true });
  res.json({ success: true });
}

// PATCH /api/notifications/:id/read
export async function markOneRead(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw ApiError.badRequest('Invalid notification');
  const result = await Notification.updateOne(
    { _id: req.params.id, user: req.user._id },
    { $set: { read: true } }
  );
  if (result.matchedCount === 0) throw ApiError.notFound('Notification not found');
  emitToUser(req.user._id, 'notification:read', { ids: [req.params.id] });
  res.json({ success: true });
}
