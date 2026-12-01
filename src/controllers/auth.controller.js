import { User, normalizeMobile } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { signToken, setAuthCookie, clearAuthCookie } from '../utils/token.js';
import { uploadBuffer, destroyImage } from '../utils/cloudinaryUpload.js';

const str = (v) => (typeof v === 'string' ? v.trim() : '');

function sendAuth(res, user, status = 200) {
  const token = signToken(user);
  setAuthCookie(res, token);
  res.status(status).json({ success: true, user, token });
}

/** Saves a new user, uploading the optional avatar only after validation passes. */
export async function saveUserWithAvatar(user, file) {
  await user.validate();

  const dup = await User.findOne({
    $or: [{ email: user.email }, { mobile: user.mobile }],
  }).lean();
  if (dup) {
    const field = dup.email === user.email ? 'email' : 'mobile';
    throw new ApiError(409, `An account with this ${field} already exists`, {
      [field]: `This ${field} is already registered`,
    });
  }

  let uploaded;
  if (file) {
    uploaded = await uploadBuffer(file.buffer, 'avatars');
    user.avatar = { url: uploaded.url, publicId: uploaded.publicId };
  }

  try {
    await user.save();
  } catch (err) {
    if (uploaded) await destroyImage(uploaded.publicId);
    throw err;
  }
  return user;
}

// POST /api/auth/register  (multipart/form-data or JSON)
export async function register(req, res) {
  const { fullName, email, mobile, password } = req.body ?? {};

  const user = new User({
    fullName: str(fullName),
    email: str(email),
    mobile: str(mobile),
    password: typeof password === 'string' ? password : '',
    role: 'promoter', // self-signup is always a promoter
  });

  await saveUserWithAvatar(user, req.file);
  sendAuth(res, user, 201);
}

// POST /api/auth/login  { identifier, password }
export async function login(req, res) {
  const identifier = str(req.body?.identifier);
  const password = req.body?.password;
  if (!identifier || typeof password !== 'string' || !password) {
    throw ApiError.badRequest('Email/mobile and password are required');
  }

  const query = identifier.includes('@')
    ? { email: identifier.toLowerCase() }
    : { mobile: normalizeMobile(identifier) };

  const user = await User.findOne(query).select('+password');
  if (!user || !(await user.comparePassword(password))) {
    throw ApiError.unauthorized('Invalid credentials');
  }
  if (!user.isActive) throw ApiError.forbidden('Your account has been deactivated');

  user.lastLoginAt = new Date();
  await user.save();
  sendAuth(res, user);
}

// POST /api/auth/logout
export function logout(_req, res) {
  clearAuthCookie(res);
  res.json({ success: true });
}

// GET /api/auth/me
export function me(req, res) {
  res.json({ success: true, user: req.user });
}

// PATCH /api/auth/me  (multipart/form-data: fullName?, avatar?)
export async function updateMe(req, res) {
  const user = req.user;
  if (typeof req.body?.fullName === 'string') {
    user.fullName = req.body.fullName.trim();
  }

  let oldPublicId;
  if (req.file) {
    const uploaded = await uploadBuffer(req.file.buffer, 'avatars');
    oldPublicId = user.avatar?.publicId;
    user.avatar = { url: uploaded.url, publicId: uploaded.publicId };
  }

  await user.save();
  if (oldPublicId) await destroyImage(oldPublicId);
  res.json({ success: true, user });
}
