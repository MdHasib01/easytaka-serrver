import { ArmyAccount } from '../models/ArmyAccount.js';
import { isAdminRole } from '../models/User.js';
import { WORK_TYPES, WorkSubmission } from '../models/WorkSubmission.js';
import { ApiError } from '../utils/ApiError.js';
import { objectId, optionalUrl, requireStr, screenshots, str } from '../utils/rewardInput.js';
import { signalApprovalsChanged } from '../services/claimable.service.js';
import { emitToUser } from '../realtime/socket.js';

/** Submitter details reviewers see on each item. */
const USER_FIELDS = 'fullName avatar mobile email role createdAt';

const isStaff = (role) => role === 'manager' || isAdminRole(role);

/** YYYY-MM-DD in Asia/Dhaka (UTC+6, no DST). */
function dhakaDateIso(now = new Date()) {
  return new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Tell the submitter's open sessions that their work list changed. */
export function signalWorkChanged(userId) {
  emitToUser(userId, 'work:changed', { at: Date.now() });
}

async function readBody(body, ownerId) {
  const productId = requireStr(body.productId, 'Product', 80);
  const workType = requireStr(body.workType, 'Work type', 60);
  if (!WORK_TYPES.includes(workType)) throw ApiError.badRequest(`Work type must be one of: ${WORK_TYPES.join(', ')}`);

  objectId(body.fbAccountId, 'Facebook account');
  const account = await ArmyAccount.findOne({ _id: body.fbAccountId, owner: ownerId }).select('name');
  if (!account) throw ApiError.badRequest('Select one of your own Facebook accounts from My Army');

  const shots = screenshots(body.screenshots);
  if (shots.length === 0) throw ApiError.badRequest('Attach at least one screenshot as proof of work');

  return {
    productId,
    productName: str(body.productName, 120),
    workType,
    fbAccount: account._id,
    fbAccountName: account.name,
    targetGroupId: str(body.targetGroupId, 80),
    targetGroupName: str(body.targetGroupName, 160),
    link: optionalUrl(body.link, 'Post or comment link'),
    screenshots: shots,
    description: str(body.description, 2000),
  };
}

// GET /api/work — promoters: their own; managers & admins: everyone's (newest first)
export async function listWork(req, res) {
  const staff = isStaff(req.user.role);
  const submissions = await WorkSubmission.find(staff ? {} : { user: req.user._id })
    .sort({ createdAt: -1 })
    .limit(staff ? 500 : 200)
    .populate('user', USER_FIELDS)
    .populate('reviewer', 'fullName avatar');
  res.json({ success: true, submissions });
}

// POST /api/work (promoter)
export async function createWork(req, res) {
  const data = await readBody(req.body ?? {}, req.user._id);
  const submission = await WorkSubmission.create({
    ...data,
    user: req.user._id,
    submittedDate: dhakaDateIso(),
  });
  await submission.populate('user', USER_FIELDS);
  signalApprovalsChanged();
  signalWorkChanged(req.user._id);
  res.status(201).json({ success: true, submission });
}

// PATCH /api/work/:id (promoter) — resubmit after 'Revision Required': { screenshots?, note? }
export async function resubmitWork(req, res) {
  objectId(req.params.id, 'submission');
  const existing = await WorkSubmission.findOne({ _id: req.params.id, user: req.user._id });
  if (!existing) throw ApiError.notFound('Submission not found');
  if (existing.status !== 'Revision Required') {
    throw ApiError.badRequest(`Only submissions marked "Revision Required" can be resubmitted (now ${existing.status})`);
  }
  const shots = screenshots(req.body?.screenshots);
  const note = str(req.body?.note, 600);
  if (shots.length > 0) existing.screenshots = shots;
  if (note) existing.description = `${existing.description}\n[Revision]: ${note}`.trim().slice(0, 2000);
  existing.status = 'Under Review';
  existing.reviewerNote = 'Revised evidence resubmitted.';
  await existing.save();
  await existing.populate('user', USER_FIELDS);
  signalApprovalsChanged();
  signalWorkChanged(req.user._id);
  res.json({ success: true, submission: existing });
}
