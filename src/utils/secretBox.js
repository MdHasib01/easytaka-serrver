import crypto from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Symmetric encryption for secrets we must be able to show back to their owner
 * (e.g. a promoter's saved Facebook passwords). AES-256-GCM, so tampering is detected.
 *
 * Key: ARMY_SECRET if set, otherwise derived from JWT_SECRET. Changing whichever is in use
 * makes previously saved secrets unreadable.
 */
const KEY = crypto
  .createHash('sha256')
  .update(`easytaka:secretbox:v1:${env.armySecret || env.jwtSecret}`)
  .digest();

const VERSION = 'v1';

export function encryptSecret(plain) {
  if (plain === undefined || plain === null || plain === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

/** Returns the plain text, '' for an empty value, or null when the value can't be decrypted. */
export function decryptSecret(box) {
  if (!box) return '';
  const [version, iv, tag, ct] = String(box).split(':');
  if (version !== VERSION || !iv || !tag || ct === undefined) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
