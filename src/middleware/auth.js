import { User, isAdminRole } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { AUTH_COOKIE, verifyToken } from '../utils/token.js';

function extractToken(req) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return req.cookies?.[AUTH_COOKIE];
}

/** Requires a valid JWT; attaches the fresh user document to req.user. */
export async function protect(req, _res, next) {
  const token = extractToken(req);
  if (!token) throw ApiError.unauthorized();

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw ApiError.unauthorized('Session expired. Please log in again.');
  }

  const user = await User.findById(payload.id);
  if (!user) throw ApiError.unauthorized('Account no longer exists');
  if (!user.isActive) throw ApiError.forbidden('Your account has been deactivated');

  req.user = user;
  next();
}

/** Restricts a route to the given roles. Use after `protect`. A super admin passes every 'admin' check. */
export function authorize(...roles) {
  const allowsAdmin = roles.includes('admin');
  return (req, _res, next) => {
    const role = req.user?.role;
    if (!role || !(roles.includes(role) || (allowsAdmin && isAdminRole(role)))) {
      throw ApiError.forbidden();
    }
    next();
  };
}
