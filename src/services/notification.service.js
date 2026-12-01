import { Notification } from '../models/Notification.js';
import { emitToUser } from '../realtime/socket.js';

/** Persist a notification for one user and push it to all their open sessions. */
export async function notifyUser(userId, { type, title, message }) {
  const doc = await Notification.create({ user: userId, type, title, message });
  const payload = doc.toJSON();
  emitToUser(userId, 'notification:new', payload);
  return payload;
}

/** Same as notifyUser, for many recipients in one insert. */
export async function notifyUsers(userIds, { type, title, message }) {
  if (!userIds.length) return [];
  const docs = await Notification.insertMany(
    userIds.map((user) => ({ user, type, title, message }))
  );
  return docs.map((doc) => {
    const payload = doc.toJSON();
    emitToUser(payload.user, 'notification:new', payload);
    return payload;
  });
}
