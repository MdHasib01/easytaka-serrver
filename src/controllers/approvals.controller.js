import { ConvinceSubmission } from '../models/ConvinceSubmission.js';
import { WorkSubmission } from '../models/WorkSubmission.js';
import { signalWorkChanged } from './work.controller.js';
import { isAdminRole } from '../models/User.js';
import { WowOffer } from '../models/WowOffer.js';
import { WowSubmission } from '../models/WowSubmission.js';
import { ClaimableTransaction, WithdrawalRequest } from '../models/Claimable.js';
import { OPEN_STATUSES, REVIEW_DECISIONS } from '../models/rewards.common.js';
import { ApiError } from '../utils/ApiError.js';
import { objectId, startOfDhakaDay, str } from '../utils/rewardInput.js';
import {
  creditClaimable,
  maskNumber,
  processWithdrawal,
  signalApprovalsChanged,
  signalRewardsChanged,
} from '../services/claimable.service.js';
import { notifyUser } from '../services/notification.service.js';

/** Submitter details approvers see on each queue item. */
const USER_FIELDS = 'fullName avatar mobile email role createdAt';
const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

async function buildStats(includePayouts) {
  const since = startOfDhakaDay();
  const [pendingConvince, pendingWow, pendingWork, pendingPayouts, approvedToday, creditedToday] = await Promise.all([
    ConvinceSubmission.countDocuments({ status: { $in: OPEN_STATUSES } }),
    WowSubmission.countDocuments({ status: { $in: OPEN_STATUSES } }),
    WorkSubmission.countDocuments({ status: { $in: OPEN_STATUSES } }),
    includePayouts ? WithdrawalRequest.countDocuments({ status: 'Requested' }) : Promise.resolve(0),
    Promise.all([
      ConvinceSubmission.countDocuments({ status: 'Approved', reviewedAt: { $gte: since } }),
      WowSubmission.countDocuments({ status: 'Approved', reviewedAt: { $gte: since } }),
      WorkSubmission.countDocuments({ status: 'Approved', reviewedAt: { $gte: since } }),
    ]).then(([a, b, c]) => a + b + c),
    ClaimableTransaction.aggregate([
      { $match: { type: { $in: ['Convince Bonus', 'WOW Offer Reward'] }, createdAt: { $gte: since } } },
      { $group: { _id: null, total: { $sum: '$amountBdt' } } },
    ]).then((r) => Math.round((r[0]?.total ?? 0) * 100) / 100),
  ]);
  return { pendingConvince, pendingWow, pendingWork, pendingPayouts, approvedToday, creditedTodayBdt: creditedToday };
}

// GET /api/approvals/queue — open items for approvers (+ payout requests for admins)
export async function getQueue(req, res) {
  const admin = isAdminRole(req.user.role);
  const [convince, wow, withdrawals, recentConvince, recentWow, stats] = await Promise.all([
    ConvinceSubmission.find({ status: { $in: OPEN_STATUSES } })
      .sort({ createdAt: 1 })
      .limit(200)
      .populate('user', USER_FIELDS),
    WowSubmission.find({ status: { $in: OPEN_STATUSES } })
      .sort({ createdAt: 1 })
      .limit(200)
      .populate('user', USER_FIELDS),
    admin
      ? WithdrawalRequest.find({ status: 'Requested' }).sort({ createdAt: 1 }).limit(200).populate('user', USER_FIELDS)
      : Promise.resolve([]),
    ConvinceSubmission.find({ status: { $nin: OPEN_STATUSES } })
      .sort({ reviewedAt: -1 })
      .limit(10)
      .populate('user', USER_FIELDS)
      .populate('reviewer', 'fullName avatar'),
    WowSubmission.find({ status: { $nin: OPEN_STATUSES } })
      .sort({ reviewedAt: -1 })
      .limit(10)
      .populate('user', USER_FIELDS)
      .populate('reviewer', 'fullName avatar'),
    buildStats(admin),
  ]);

  const recent = [
    ...recentConvince.map((s) => ({ kind: 'convince', ...s.toJSON() })),
    ...recentWow.map((s) => ({ kind: 'wow', ...s.toJSON() })),
  ]
    .sort((a, b) => new Date(b.reviewedAt ?? 0) - new Date(a.reviewedAt ?? 0))
    .slice(0, 12);

  res.json({ success: true, convince, wow, withdrawals, recent, stats });
}

// GET /api/approvals/stats
export async function getStats(req, res) {
  res.json({ success: true, stats: await buildStats(isAdminRole(req.user.role)) });
}

function readDecision(body) {
  const decision = body?.decision;
  if (!REVIEW_DECISIONS.includes(decision)) {
    throw ApiError.badRequest(`Decision must be one of: ${REVIEW_DECISIONS.join(', ')}`);
  }
  return { decision, note: str(body?.note, 600) };
}

const DEFAULT_NOTES = {
  'Under Review': 'Your submission is being checked.',
  Rejected: 'Proof could not be verified.',
  'Revision Required': 'Please attach clearer proof and resubmit.',
};

/**
 * Moves an open submission to `decision` atomically. Returns the updated doc,
 * or throws if it was already decided by someone else.
 */
async function transition(Model, id, reviewerId, decision, note) {
  const updated = await Model.findOneAndUpdate(
    { _id: id, status: { $in: OPEN_STATUSES } },
    {
      $set: {
        status: decision,
        reviewer: reviewerId,
        reviewerNote: note || (decision === 'Approved' ? 'Approved.' : DEFAULT_NOTES[decision]),
        reviewedAt: new Date(),
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw ApiError.badRequest('This submission was already reviewed');
  return updated;
}

async function revert(Model, doc) {
  await Model.updateOne(
    { _id: doc._id, status: 'Approved' },
    { $set: { status: 'Under Review', reviewerNote: 'Approval failed — please try again.' }, $unset: { reviewedAt: 1 } }
  );
}

async function notifyDecision(doc, decision, label, rewardText) {
  const titles = {
    Approved: `${label} approved${rewardText ? ` · +৳${rewardText}` : ''}`,
    Rejected: `${label} rejected`,
    'Revision Required': `${label}: revision required`,
    'Under Review': `${label} is under review`,
  };
  await notifyUser(doc.user, {
    type: decision === 'Approved' && rewardText ? 'reward' : 'submission',
    title: titles[decision],
    message:
      decision === 'Approved' && rewardText
        ? `৳${rewardText} added to your Claimable Balance — withdraw any time.`
        : doc.reviewerNote || '',
  }).catch(() => {});
}

// PATCH /api/approvals/convince/:id { decision, note }
export async function decideConvince(req, res) {
  objectId(req.params.id, 'submission');
  const { decision, note } = readDecision(req.body);
  const current = await ConvinceSubmission.findById(req.params.id);
  if (!current) throw ApiError.notFound('Submission not found');
  if (current.user.equals(req.user._id)) throw ApiError.forbidden('You cannot review your own submission');

  const doc = await transition(ConvinceSubmission, current._id, req.user._id, decision, note);
  if (decision === 'Approved') {
    try {
      await creditClaimable(
        doc.user,
        doc.bonusBdt,
        'Convince Bonus',
        `CONV-${doc._id}`,
        `Special Convince · ${doc.customerName}${doc.productName ? ` (${doc.productName})` : ''}`
      );
    } catch (err) {
      await revert(ConvinceSubmission, doc);
      throw err;
    }
  }
  await notifyDecision(doc, decision, 'Special Convince', decision === 'Approved' ? fmt(doc.bonusBdt) : '');
  signalRewardsChanged(doc.user);
  signalApprovalsChanged();
  res.json({ success: true, submission: doc });
}

// PATCH /api/approvals/work/:id { decision, note } — routine work earns XP only, no money
export async function decideWork(req, res) {
  objectId(req.params.id, 'submission');
  const { decision, note } = readDecision(req.body);
  const current = await WorkSubmission.findById(req.params.id);
  if (!current) throw ApiError.notFound('Submission not found');
  if (current.user.equals(req.user._id)) throw ApiError.forbidden('You cannot review your own submission');

  const doc = await transition(WorkSubmission, current._id, req.user._id, decision, note);
  const label = `Work "${doc.workType}"${doc.productName ? ` (${doc.productName})` : ''}`;
  await notifyDecision(doc, decision, label, '');
  signalWorkChanged(doc.user);
  signalApprovalsChanged();
  await doc.populate([
    { path: 'user', select: USER_FIELDS },
    { path: 'reviewer', select: 'fullName avatar' },
  ]);
  res.json({ success: true, submission: doc });
}

// PATCH /api/approvals/wow/:id { decision, note }
export async function decideWow(req, res) {
  objectId(req.params.id, 'submission');
  const { decision, note } = readDecision(req.body);
  const current = await WowSubmission.findById(req.params.id);
  if (!current) throw ApiError.notFound('Submission not found');
  if (current.user.equals(req.user._id)) throw ApiError.forbidden('You cannot review your own submission');
  if (!OPEN_STATUSES.includes(current.status)) throw ApiError.badRequest('This submission was already reviewed');

  if (decision !== 'Approved') {
    const doc = await transition(WowSubmission, current._id, req.user._id, decision, note);
    await notifyDecision(doc, decision, `WOW Offer "${doc.offerTitle}"`, '');
    signalRewardsChanged(doc.user);
    signalApprovalsChanged();
    return res.json({ success: true, submission: doc });
  }

  // Reserve a slot on the offer first (respects maxApprovals under concurrency).
  const slot = await WowOffer.findOneAndUpdate(
    {
      _id: current.offer,
      $or: [{ maxApprovals: 0 }, { maxApprovals: null }, { $expr: { $lt: ['$approvedCount', '$maxApprovals'] } }],
    },
    { $inc: { approvedCount: 1 } },
    { returnDocument: 'after' }
  );
  if (!slot) throw ApiError.badRequest('All slots for this offer are already filled');

  let doc;
  try {
    doc = await transition(WowSubmission, current._id, req.user._id, 'Approved', note);
  } catch (err) {
    await WowOffer.updateOne({ _id: current.offer }, { $inc: { approvedCount: -1 } });
    throw err;
  }

  try {
    await creditClaimable(doc.user, doc.rewardBdt, 'WOW Offer Reward', `WOW-${doc._id}`, `WOW Offer · ${doc.offerTitle}`);
  } catch (err) {
    await revert(WowSubmission, doc);
    await WowOffer.updateOne({ _id: current.offer }, { $inc: { approvedCount: -1 } });
    throw err;
  }

  await notifyDecision(doc, 'Approved', `WOW Offer "${doc.offerTitle}"`, fmt(doc.rewardBdt));
  signalApprovalsChanged();
  res.json({ success: true, submission: doc });
}

// PATCH /api/approvals/withdrawals/:id { action: 'paid' | 'rejected', payoutRef?, note? }  (admin)
export async function decideWithdrawal(req, res) {
  objectId(req.params.id, 'withdrawal');
  const action = req.body?.action;
  if (action !== 'paid' && action !== 'rejected') throw ApiError.badRequest('Action must be "paid" or "rejected"');
  const updated = await processWithdrawal(req.params.id, req.user._id, {
    action,
    payoutRef: req.body?.payoutRef ?? '',
    note: req.body?.note ?? '',
  });
  await notifyUser(updated.user, {
    type: 'reward',
    title: action === 'paid' ? `Withdrawal paid · ৳${fmt(updated.amountBdt)}` : 'Withdrawal rejected',
    message:
      action === 'paid'
        ? `Sent to ${updated.method} ${maskNumber(updated.accountNumber)}${updated.payoutRef ? ` (Ref ${updated.payoutRef})` : ''}.`
        : `৳${fmt(updated.amountBdt)} returned to your Claimable Balance.${updated.note ? ` ${updated.note}` : ''}`,
  }).catch(() => {});
  res.json({ success: true, withdrawal: updated });
}
