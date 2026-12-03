import { ConvinceSubmission, normalizeContact } from '../models/ConvinceSubmission.js';
import { getRewardSettings } from '../models/Claimable.js';
import { ApiError } from '../utils/ApiError.js';
import { objectId, requireStr, screenshots, str } from '../utils/rewardInput.js';
import { signalApprovalsChanged } from '../services/claimable.service.js';

function readBody(body) {
  const productId = requireStr(body.productId, 'Product', 80);
  const customerName = requireStr(body.customerName, 'Customer name', 120);
  const customerContact = requireStr(body.customerContact, 'Customer phone or Facebook link', 300);
  const contactKey = normalizeContact(customerContact);
  if (contactKey.length < 5) throw ApiError.badRequest('Enter a valid customer phone or Facebook link');
  const shots = screenshots(body.screenshots);
  if (shots.length === 0) throw ApiError.badRequest('Attach at least one inbox conversation screenshot');
  return {
    productId,
    productName: str(body.productName, 120),
    customerName,
    customerContact,
    contactKey,
    orderRef: str(body.orderRef, 120),
    screenshots: shots,
    note: str(body.note, 1000),
  };
}

async function assertNotDuplicate(contactKey, productId, ignoreId) {
  const dup = await ConvinceSubmission.findOne({
    contactKey,
    productId,
    status: { $ne: 'Rejected' },
    ...(ignoreId ? { _id: { $ne: ignoreId } } : {}),
  }).select('_id');
  if (dup) throw ApiError.badRequest('This customer was already submitted for this product');
}

// POST /api/convince
export async function createConvince(req, res) {
  const data = readBody(req.body ?? {});
  await assertNotDuplicate(data.contactKey, data.productId);
  const settings = await getRewardSettings();
  const submission = await ConvinceSubmission.create({
    ...data,
    user: req.user._id,
    bonusBdt: settings.convinceBonusBdt,
  });
  signalApprovalsChanged();
  res.status(201).json({ success: true, submission });
}

// PATCH /api/convince/:id — resubmit after 'Revision Required'
export async function resubmitConvince(req, res) {
  objectId(req.params.id, 'submission');
  const existing = await ConvinceSubmission.findOne({ _id: req.params.id, user: req.user._id });
  if (!existing) throw ApiError.notFound('Submission not found');
  if (existing.status !== 'Revision Required') {
    throw ApiError.badRequest(`Only submissions marked "Revision Required" can be edited (now ${existing.status})`);
  }
  const data = readBody(req.body ?? {});
  await assertNotDuplicate(data.contactKey, data.productId, existing._id);
  existing.set({ ...data, status: 'Under Review', reviewerNote: 'Revised proof resubmitted.' });
  await existing.save();
  signalApprovalsChanged();
  res.json({ success: true, submission: existing });
}

// GET /api/convince/mine
export async function myConvince(req, res) {
  const submissions = await ConvinceSubmission.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .limit(100)
    .populate('reviewer', 'fullName avatar');
  res.json({ success: true, submissions });
}
