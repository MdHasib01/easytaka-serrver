import { User, ROLES } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { saveUserWithAvatar } from './auth.controller.js';
import { notifyUser } from '../services/notification.service.js';
import { disconnectUser, emitToUser } from '../realtime/socket.js';

const ROLE_LABELS = { promoter: 'Promoter', manager: 'Manager', admin: 'Admin', superadmin: 'Super Admin' };

const isSuperAdmin = (user) => user?.role === 'superadmin';

/** Only a super admin can create, promote to, change or (de)activate a super admin. */
function assertCanManage(actor, { targetRole, newRole } = {}) {
  if (isSuperAdmin(actor)) return;
  if (targetRole === 'superadmin' || newRole === 'superadmin') {
    throw ApiError.forbidden('Only a super admin can manage super admin accounts');
  }
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /api/users?role=&q=&page=&limit=
// manager → promoters only; admin → everyone except super admins; super admin → everyone
// super admin only: status=active|inactive
export async function listUsers(req, res) {
  const { role, q, status } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

  const filter = {};
  if (req.user.role === 'manager') {
    filter.role = 'promoter';
  } else if (typeof role === 'string' && ROLES.includes(role) && (role !== 'superadmin' || isSuperAdmin(req.user))) {
    filter.role = role;
  } else if (!isSuperAdmin(req.user)) {
    filter.role = { $ne: 'superadmin' };
  }
  if (isSuperAdmin(req.user) && (status === 'active' || status === 'inactive')) {
    filter.isActive = status === 'active';
  }

  if (typeof q === 'string' && q.trim()) {
    const rx = new RegExp(escapeRegex(q.trim()), 'i');
    filter.$or = [{ fullName: rx }, { email: rx }, { mobile: rx }];
  }

  const [users, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  res.json({ success: true, users, total, page, limit });
}

// POST /api/users  (admin, super admin) — create a user with any role (super admin: only by a super admin)
export async function createUser(req, res) {
  const { fullName, email, mobile, password, role } = req.body ?? {};
  if (role !== undefined && !ROLES.includes(role)) {
    throw ApiError.badRequest(`Role must be one of: ${ROLES.join(', ')}`);
  }
  assertCanManage(req.user, { newRole: role });

  const user = new User({
    fullName: typeof fullName === 'string' ? fullName.trim() : '',
    email: typeof email === 'string' ? email.trim() : '',
    mobile: typeof mobile === 'string' ? mobile.trim() : '',
    password: typeof password === 'string' ? password : '',
    role: role || 'promoter',
  });

  await saveUserWithAvatar(user, req.file);
  res.status(201).json({ success: true, user });
}

// PATCH /api/users/:id/role  (admin) { role }
export async function updateUserRole(req, res) {
  const { role } = req.body ?? {};
  if (!ROLES.includes(role)) {
    throw ApiError.badRequest(`Role must be one of: ${ROLES.join(', ')}`);
  }
  if (req.params.id === req.user.id && role !== req.user.role) {
    throw ApiError.badRequest('You cannot change your own role');
  }

  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');
  assertCanManage(req.user, { targetRole: user.role, newRole: role });

  const previousRole = user.role;
  user.role = role;
  await user.save();

  if (previousRole !== role) {
    // Tell the user's open sessions to refetch their profile so role-gated UI updates live.
    emitToUser(user._id, 'auth:changed', { reason: 'role' });
    await notifyUser(user._id, {
      type: 'account',
      title: `Your role is now ${ROLE_LABELS[role]}`,
      message: `An admin changed your role from ${ROLE_LABELS[previousRole]} to ${ROLE_LABELS[role]}.`,
    });
  }

  res.json({ success: true, user });
}

// PATCH /api/users/:id/status  (admin) { isActive }
export async function updateUserStatus(req, res) {
  const { isActive } = req.body ?? {};
  if (typeof isActive !== 'boolean') {
    throw ApiError.badRequest('isActive must be true or false');
  }
  if (req.params.id === req.user.id && !isActive) {
    throw ApiError.badRequest('You cannot deactivate your own account');
  }

  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');

  assertCanManage(req.user, { targetRole: user.role });

  user.isActive = isActive;
  await user.save();

  if (!isActive) {
    // Let open sessions sign out, then cut their realtime connection.
    emitToUser(user._id, 'auth:changed', { reason: 'deactivated' });
    disconnectUser(user._id);
  }

  res.json({ success: true, user });
}
