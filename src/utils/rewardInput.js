import mongoose from 'mongoose';
import { ApiError } from './ApiError.js';

/** Trimmed string, or '' — capped at `max` characters. */
export function str(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function requireStr(value, label, max = 500) {
  const s = str(value, max);
  if (!s) throw ApiError.badRequest(`${label} is required`);
  return s;
}

export function optionalUrl(value, label) {
  const s = str(value, 600);
  if (!s) return '';
  if (!/^https?:\/\/\S+$/i.test(s)) throw ApiError.badRequest(`${label} must be a valid http(s) link`);
  return s;
}

/** Validates `[{url, publicId}]` image references (already uploaded via /api/uploads/image). */
export function screenshots(value, { max = 8 } = {}) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw ApiError.badRequest('Screenshots must be a list');
  if (value.length > max) throw ApiError.badRequest(`At most ${max} screenshots`);
  return value.map((s) => {
    const url = str(s?.url, 600);
    if (!/^https:\/\/\S+$/i.test(url)) throw ApiError.badRequest('Each screenshot needs an https url');
    return { url, publicId: str(s?.publicId, 200) };
  });
}

export function objectId(value, label = 'id') {
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest(`Invalid ${label}`);
  return value;
}

export function money(value, label, { min = 1, max = 100000 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw ApiError.badRequest(`${label} must be between ${min} and ${max}`);
  }
  return Math.round(n * 100) / 100;
}

/** Start of "today" in Asia/Dhaka (UTC+6, no DST), as a UTC Date. */
export function startOfDhakaDay(now = new Date()) {
  const offsetMs = 6 * 60 * 60 * 1000;
  const local = new Date(now.getTime() + offsetMs);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - offsetMs);
}
