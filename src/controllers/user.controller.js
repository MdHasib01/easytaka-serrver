import { User, ROLES } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { saveUserWithAvatar } from './auth.controller.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /api/users?role=&q=&page=&limit=
// manager → promoters only; admin → everyone
export async function listUsers(req, res) {
  const { role, q } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

  const filter = {};
  if (req.user.role === 'manager') {
    filter.role = 'promoter';
  } else if (typeof role === 'string' && ROLES.includes(role)) {
    filter.role = role;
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

// POST /api/users  (admin) — create a user with any role
export async function createUser(req, res) {
  const { fullName, email, mobile, password, role } = req.body ?? {};
  if (role !== undefined && !ROLES.includes(role)) {
    throw ApiError.badRequest(`Role must be one of: ${ROLES.join(', ')}`);
  }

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
  if (req.params.id === req.user.id && role !== 'admin') {
    throw ApiError.badRequest('You cannot remove your own admin role');
  }

  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');

  user.role = role;
  await user.save();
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

  user.isActive = isActive;
  await user.save();
  res.json({ success: true, user });
}
