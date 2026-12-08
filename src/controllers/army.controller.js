import mongoose from 'mongoose';
import { ArmyAccount, ARMY_MAX, ARMY_ROLES, BABY_AGE_MAX_MONTHS, profileUrlKey } from '../models/ArmyAccount.js';
import { ApiError } from '../utils/ApiError.js';
import { encryptSecret, decryptSecret } from '../utils/secretBox.js';

const PASSWORD_MAX = 200;
const NOTES_MAX = 1000;

const str = (v) => (typeof v === 'string' ? v : undefined);

/** http(s) link, or a bare facebook.com/… link that gets https:// prepended. Anything else is rejected. */
function normalizeProfileUrl(raw) {
  const url = String(raw ?? '').trim();
  if (!url) throw ApiError.badRequest('Enter the profile link', { profileUrl: 'Enter the profile link' });
  if (/^https?:\/\/\S+$/i.test(url)) return url;
  if (/^(www\.|m\.|web\.)?(facebook\.com|fb\.com)\/\S*$/i.test(url)) return `https://${url}`;
  const msg = 'Profile link should look like https://facebook.com/…';
  throw ApiError.badRequest(msg, { profileUrl: msg });
}

function checkSecretLengths({ password, notes }) {
  if (password !== undefined && password.length > PASSWORD_MAX) {
    throw ApiError.badRequest('Password is too long', { password: 'Password is too long' });
  }
  if (notes !== undefined && notes.length > NOTES_MAX) {
    throw ApiError.badRequest(`Notes must be ${NOTES_MAX} characters or fewer`, { notes: 'Notes are too long' });
  }
}

/** '' clears the role; anything else must be one of ARMY_ROLES. */
function parseRole(raw) {
  const role = String(raw ?? '').trim();
  if (role && !ARMY_ROLES.includes(role)) {
    throw ApiError.badRequest('Choose how this account behaves', { role: 'Invalid behaviour' });
  }
  return role;
}

/** null / '' clears the age; otherwise a whole number of months, 0–BABY_AGE_MAX_MONTHS. */
function parseBabyAge(raw) {
  if (raw === null || raw === '') return null;
  const months = Number(raw);
  if (!Number.isInteger(months) || months < 0 || months > BABY_AGE_MAX_MONTHS) {
    const msg = "Baby's age should be between 0 months and 18 years";
    throw ApiError.badRequest(msg, { babyAgeMonths: msg });
  }
  return months;
}

/** Applies { role, babyAgeMonths } from a request body; fields left out are unchanged. */
function applyPersona(account, body) {
  if (body.role !== undefined) account.role = parseRole(body.role);
  if (body.babyAgeMonths !== undefined) {
    const months = parseBabyAge(body.babyAgeMonths);
    account.babyAgeMonths = months;
    account.babyAgeAsOf = months === null ? null : new Date();
  }
}

async function assertNotDuplicate(ownerId, urlKey, ignoreId) {
  const filter = { owner: ownerId, urlKey };
  if (ignoreId) filter._id = { $ne: ignoreId };
  if (await ArmyAccount.exists(filter)) {
    throw ApiError.badRequest('This account is already in your army', { profileUrl: 'Already added' });
  }
}

async function findOwn(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw ApiError.badRequest('Invalid account');
  const account = await ArmyAccount.findOne({ _id: req.params.id, owner: req.user._id });
  if (!account) throw ApiError.notFound('Account not found');
  return account;
}

/** A unique-index race (same link saved twice at once) reads as the friendly duplicate error. */
async function saveFriendly(account) {
  try {
    await account.save();
  } catch (err) {
    if (err?.code === 11000) {
      throw ApiError.badRequest('This account is already in your army', { profileUrl: 'Already added' });
    }
    throw err;
  }
}

// GET /api/army
export async function listArmy(req, res) {
  const accounts = await ArmyAccount.find({ owner: req.user._id }).sort({ createdAt: 1 });
  res.json({ success: true, accounts, max: ARMY_MAX });
}

// POST /api/army { name, profileUrl, loginId?, password?, notes?, role?, babyAgeMonths? }
export async function createArmyAccount(req, res) {
  const body = req.body ?? {};
  const count = await ArmyAccount.countDocuments({ owner: req.user._id });
  if (count >= ARMY_MAX) throw ApiError.badRequest(`You can keep up to ${ARMY_MAX} accounts in your army.`);

  const profileUrl = normalizeProfileUrl(body.profileUrl);
  const urlKey = profileUrlKey(profileUrl);
  const password = str(body.password) ?? '';
  const notes = (str(body.notes) ?? '').trim();
  checkSecretLengths({ password, notes });
  await assertNotDuplicate(req.user._id, urlKey);

  const account = new ArmyAccount({
    owner: req.user._id,
    name: str(body.name) ?? '',
    profileUrl,
    urlKey,
    loginId: str(body.loginId) ?? '',
    passwordEnc: encryptSecret(password),
    notesEnc: encryptSecret(notes),
  });
  applyPersona(account, body);
  await saveFriendly(account);
  res.status(201).json({ success: true, account });
}

// PATCH /api/army/:id — any of { name, profileUrl, loginId, password, notes, role, babyAgeMonths };
// '' clears password/notes/role, null clears the baby's age.
export async function updateArmyAccount(req, res) {
  const body = req.body ?? {};
  const account = await findOwn(req);

  if (str(body.name) !== undefined) account.name = body.name;
  if (str(body.loginId) !== undefined) account.loginId = body.loginId;
  if (body.profileUrl !== undefined) {
    const profileUrl = normalizeProfileUrl(body.profileUrl);
    const urlKey = profileUrlKey(profileUrl);
    await assertNotDuplicate(req.user._id, urlKey, account._id);
    account.profileUrl = profileUrl;
    account.urlKey = urlKey;
  }

  const password = str(body.password);
  const notes = str(body.notes)?.trim();
  checkSecretLengths({ password, notes });
  if (password !== undefined) account.passwordEnc = encryptSecret(password);
  if (notes !== undefined) account.notesEnc = encryptSecret(notes);
  applyPersona(account, body);

  await saveFriendly(account);
  res.json({ success: true, account });
}

// DELETE /api/army/:id
export async function deleteArmyAccount(req, res) {
  const account = await findOwn(req);
  await account.deleteOne();
  res.json({ success: true });
}

// GET /api/army/:id/secret — the saved password and notes, for the owner only.
export async function revealArmySecret(req, res) {
  const account = await findOwn(req);
  const password = decryptSecret(account.passwordEnc);
  const notes = decryptSecret(account.notesEnc);
  if (password === null || notes === null) {
    throw new ApiError(500, 'Saved login could not be decrypted. Please re-enter it.');
  }
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, secret: { password, notes } });
}
