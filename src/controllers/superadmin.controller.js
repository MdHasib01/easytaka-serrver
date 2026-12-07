import { User } from '../models/User.js';
import { ArmyAccount } from '../models/ArmyAccount.js';
import { ChannelRead } from '../models/ChannelRead.js';
import { ChatChannel } from '../models/ChatChannel.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { ClaimableTransaction, ClaimableWallet, WithdrawalRequest } from '../models/Claimable.js';
import { ConvinceSubmission } from '../models/ConvinceSubmission.js';
import { Notification } from '../models/Notification.js';
import { WowOffer } from '../models/WowOffer.js';
import { WowSubmission } from '../models/WowSubmission.js';
import { OPEN_STATUSES } from '../models/rewards.common.js';
import { ApiError } from '../utils/ApiError.js';
import { objectId } from '../utils/rewardInput.js';
import { destroyImage } from '../utils/cloudinaryUpload.js';
import { disconnectUser, emitToUser } from '../realtime/socket.js';
import { signalApprovalsChanged } from '../services/claimable.service.js';

const TZ = 'Asia/Dhaka';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Period → number of days (null = all time). */
const PERIODS = { '7d': 7, '30d': 30, '90d': 90, all: null };
/** Days shown in the daily trend chart for each period ('all' shows the last 90 days). */
const TREND_DAYS = { '7d': 7, '30d': 30, '90d': 90, all: 90 };
const REWARD_TYPES = ['Convince Bonus', 'WOW Offer Reward'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** YYYY-MM-DD of a date in Dhaka time. */
function dhakaDay(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    date
  );
}

/** Midnight (Dhaka, UTC+6, no DST) `days - 1` days ago — the start of a `days`-day window ending today. */
function startOfWindow(days) {
  const today = dhakaDay(new Date());
  return new Date(new Date(`${today}T00:00:00+06:00`).getTime() - (days - 1) * DAY_MS);
}

const countIf = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });
const isStatus = (s) => ({ $eq: ['$status', s] });

/** Per-user submission counts for one submission model, created within the window. */
function submissionStats(Model, since, rewardField) {
  return Model.aggregate([
    { $match: since ? { createdAt: { $gte: since } } : {} },
    {
      $group: {
        _id: '$user',
        submitted: { $sum: 1 },
        approved: countIf(isStatus('Approved')),
        rejected: countIf(isStatus('Rejected')),
        revision: countIf(isStatus('Revision Required')),
        open: countIf({ $in: ['$status', OPEN_STATUSES] }),
        approvedValueBdt: { $sum: { $cond: [isStatus('Approved'), `$${rewardField}`, 0] } },
      },
    },
  ]);
}

/** Reviews done per reviewer (managers/admins), decided within the window. */
function reviewStats(Model, since) {
  return Model.aggregate([
    { $match: { reviewer: { $exists: true, $ne: null }, ...(since ? { reviewedAt: { $gte: since } } : {}) } },
    { $group: { _id: '$reviewer', reviews: { $sum: 1 } } },
  ]);
}

/** Daily counts of `dateField` per Dhaka day, since `since`. */
function dailyCounts(Model, dateField, since, extraMatch = {}) {
  return Model.aggregate([
    { $match: { ...extraMatch, [dateField]: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: `$${dateField}`, timezone: TZ } }, n: { $sum: 1 } } },
  ]);
}

const byId = (rows) => new Map(rows.map((r) => [String(r._id), r]));

// GET /api/superadmin/performance?period=7d|30d|90d|all
export async function getPerformance(req, res) {
  const period = Object.hasOwn(PERIODS, req.query.period) ? req.query.period : '30d';
  const days = PERIODS[period];
  const since = days ? startOfWindow(days) : null;
  const trendDays = TREND_DAYS[period];
  const trendSince = startOfWindow(trendDays);
  const inWindow = (field) => (since ? { [field]: { $gte: since } } : {});

  const [
    users,
    convince,
    wow,
    convinceReviews,
    wowReviews,
    earnings,
    payouts,
    wallets,
    messages,
    pendingPayouts,
    trendConvince,
    trendWow,
    trendApprovedConvince,
    trendApprovedWow,
  ] = await Promise.all([
    User.find({ role: { $ne: 'superadmin' } }).select('fullName email mobile role avatar isActive lastLoginAt createdAt'),
    submissionStats(ConvinceSubmission, since, 'bonusBdt'),
    submissionStats(WowSubmission, since, 'rewardBdt'),
    reviewStats(ConvinceSubmission, since),
    reviewStats(WowSubmission, since),
    ClaimableTransaction.aggregate([
      { $match: { type: { $in: REWARD_TYPES }, ...inWindow('createdAt') } },
      { $group: { _id: '$user', earnedBdt: { $sum: '$amountBdt' } } },
    ]),
    WithdrawalRequest.aggregate([
      { $match: { status: 'Paid', ...inWindow('processedAt') } },
      { $group: { _id: '$user', paidOutBdt: { $sum: '$amountBdt' } } },
    ]),
    ClaimableWallet.find({}).select('user balanceBdt').lean(),
    ChatMessage.aggregate([
      { $match: inWindow('createdAt') },
      { $group: { _id: '$sender', messages: { $sum: 1 } } },
    ]),
    WithdrawalRequest.aggregate([
      { $match: { status: 'Requested' } },
      { $group: { _id: null, count: { $sum: 1 }, amountBdt: { $sum: '$amountBdt' } } },
    ]),
    dailyCounts(ConvinceSubmission, 'createdAt', trendSince),
    dailyCounts(WowSubmission, 'createdAt', trendSince),
    dailyCounts(ConvinceSubmission, 'reviewedAt', trendSince, { status: 'Approved' }),
    dailyCounts(WowSubmission, 'reviewedAt', trendSince, { status: 'Approved' }),
  ]);

  const convinceBy = byId(convince);
  const wowBy = byId(wow);
  const convinceReviewsBy = byId(convinceReviews);
  const wowReviewsBy = byId(wowReviews);
  const earningsBy = byId(earnings);
  const payoutsBy = byId(payouts);
  const messagesBy = byId(messages);
  const walletBy = new Map(wallets.map((w) => [String(w.user), w.balanceBdt]));

  const rows = users.map((u) => {
    const id = u._id.toString();
    const c = convinceBy.get(id) ?? {};
    const w = wowBy.get(id) ?? {};
    const approved = (c.approved ?? 0) + (w.approved ?? 0);
    const rejected = (c.rejected ?? 0) + (w.rejected ?? 0);
    const revision = (c.revision ?? 0) + (w.revision ?? 0);
    const decided = approved + rejected + revision;
    return {
      id,
      fullName: u.fullName,
      email: u.email,
      mobile: u.mobile,
      role: u.role,
      avatarUrl: u.avatar?.url ?? '',
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt ?? null,
      joinedAt: u.createdAt,
      convince: { submitted: c.submitted ?? 0, approved: c.approved ?? 0 },
      wow: { submitted: w.submitted ?? 0, approved: w.approved ?? 0 },
      submitted: (c.submitted ?? 0) + (w.submitted ?? 0),
      approved,
      rejected,
      revision,
      open: (c.open ?? 0) + (w.open ?? 0),
      /** Approved ÷ decided (approved + rejected + revision), 0–100; null when nothing was decided. */
      approvalRate: decided ? Math.round((approved / decided) * 100) : null,
      earnedBdt: round2(earningsBy.get(id)?.earnedBdt),
      paidOutBdt: round2(payoutsBy.get(id)?.paidOutBdt),
      balanceBdt: round2(walletBy.get(id)),
      reviews: (convinceReviewsBy.get(id)?.reviews ?? 0) + (wowReviewsBy.get(id)?.reviews ?? 0),
      messages: messagesBy.get(id)?.messages ?? 0,
    };
  });

  rows.sort((a, b) => b.earnedBdt - a.earnedBdt || b.approved - a.approved || b.submitted - a.submitted);

  const sum = (key) => rows.reduce((t, r) => t + r[key], 0);
  const byRole = { promoter: 0, manager: 0, admin: 0 };
  for (const r of rows) byRole[r.role] = (byRole[r.role] ?? 0) + 1;
  const approved = sum('approved');
  const decided = approved + sum('rejected') + sum('revision');

  // Daily trend: one entry per Dhaka day, oldest first, zero-filled.
  const merge = (...lists) => {
    const m = new Map();
    for (const list of lists) for (const r of list) m.set(r._id, (m.get(r._id) ?? 0) + r.n);
    return m;
  };
  const submittedByDay = merge(trendConvince, trendWow);
  const approvedByDay = merge(trendApprovedConvince, trendApprovedWow);
  const trend = [];
  for (let i = 0; i < trendDays; i += 1) {
    const day = dhakaDay(new Date(trendSince.getTime() + i * DAY_MS + DAY_MS / 2));
    trend.push({ date: day, submitted: submittedByDay.get(day) ?? 0, approved: approvedByDay.get(day) ?? 0 });
  }

  res.json({
    success: true,
    period,
    since,
    summary: {
      users: {
        total: rows.length,
        byRole,
        active: rows.filter((r) => r.isActive).length,
        inactive: rows.filter((r) => !r.isActive).length,
        newInPeriod: since ? rows.filter((r) => r.joinedAt >= since).length : rows.length,
        loggedInPeriod: rows.filter((r) => r.lastLoginAt && (!since || r.lastLoginAt >= since)).length,
        contributors: rows.filter((r) => r.submitted > 0).length,
      },
      submissions: {
        total: sum('submitted'),
        approved,
        rejected: sum('rejected'),
        revision: sum('revision'),
        open: sum('open'),
        approvalRate: decided ? Math.round((approved / decided) * 100) : null,
      },
      money: {
        earnedBdt: round2(sum('earnedBdt')),
        paidOutBdt: round2(sum('paidOutBdt')),
        outstandingBdt: round2(sum('balanceBdt')),
        pendingPayouts: pendingPayouts[0]?.count ?? 0,
        pendingPayoutsBdt: round2(pendingPayouts[0]?.amountBdt),
      },
      reviews: sum('reviews'),
      messages: sum('messages'),
    },
    trend,
    users: rows,
  });
}

/**
 * DELETE /api/superadmin/users/:id — permanently removes a user and everything they own:
 * submissions, wallet, transactions, withdrawals, army accounts, notifications, read cursors,
 * their chat messages and reactions, direct chats, group memberships and uploaded images.
 * Records they only touched as a reviewer/creator on other people's data are kept (shown as "Deleted user").
 * Nothing is recoverable afterwards.
 */
export async function deleteUser(req, res) {
  objectId(req.params.id, 'user');
  if (req.params.id === req.user.id) throw ApiError.badRequest('You cannot delete your own account');

  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');
  const id = user._id;

  // Collect what has to be cleaned up outside the user's own documents first.
  const [convinceSubs, wowSubs, directChats] = await Promise.all([
    ConvinceSubmission.find({ user: id }).select('screenshots').lean(),
    WowSubmission.find({ user: id }).select('screenshots status offer').lean(),
    ChatChannel.find({ type: 'direct', members: id }).select('_id').lean(),
  ]);
  const directIds = directChats.map((c) => c._id);

  // Approved WOW submissions hold a slot on their offer: give the slots back.
  const slotsByOffer = new Map();
  for (const s of wowSubs) {
    if (s.status === 'Approved') slotsByOffer.set(String(s.offer), (slotsByOffer.get(String(s.offer)) ?? 0) + 1);
  }

  // Remove the account first so the user is locked out immediately, then everything they own.
  await User.deleteOne({ _id: id });
  emitToUser(id, 'auth:changed', { reason: 'deleted' });
  disconnectUser(id);

  const results = await Promise.all([
    ConvinceSubmission.deleteMany({ user: id }),
    WowSubmission.deleteMany({ user: id }),
    ClaimableWallet.deleteMany({ user: id }),
    ClaimableTransaction.deleteMany({ user: id }),
    WithdrawalRequest.deleteMany({ user: id }),
    ArmyAccount.deleteMany({ owner: id }),
    Notification.deleteMany({ user: id }),
    ChannelRead.deleteMany({ $or: [{ user: id }, { channel: { $in: directIds } }] }),
    ChatMessage.deleteMany({ $or: [{ sender: id }, { channel: { $in: directIds } }] }),
    ChatChannel.deleteMany({ _id: { $in: directIds } }),
    ChatChannel.updateMany({ type: 'group', members: id }, { $pull: { members: id, admins: id } }),
    ...[...slotsByOffer].map(([offer, n]) =>
      WowOffer.updateOne({ _id: offer, approvedCount: { $gte: n } }, { $inc: { approvedCount: -n } })
    ),
  ]);

  // Their reactions on other people's messages; drop reactions nobody is left on.
  await ChatMessage.updateMany({ 'reactions.users': id }, { $pull: { 'reactions.$[].users': id } });
  await ChatMessage.updateMany(
    { reactions: { $elemMatch: { users: { $size: 0 } } } },
    { $pull: { reactions: { users: { $size: 0 } } } }
  );

  // Uploaded images (best effort; failures are logged, not fatal).
  const publicIds = [
    user.avatar?.publicId,
    ...[...convinceSubs, ...wowSubs].flatMap((s) => (s.screenshots ?? []).map((x) => x.publicId)),
  ].filter(Boolean);
  await Promise.all(publicIds.map((p) => destroyImage(p)));

  signalApprovalsChanged();

  const [convinceRes, wowRes, , txRes, wdRes, armyRes, notifRes, , msgRes] = results;
  res.json({
    success: true,
    deleted: {
      user: { id: id.toString(), fullName: user.fullName, email: user.email, role: user.role },
      convinceSubmissions: convinceRes.deletedCount,
      wowSubmissions: wowRes.deletedCount,
      transactions: txRes.deletedCount,
      withdrawals: wdRes.deletedCount,
      armyAccounts: armyRes.deletedCount,
      notifications: notifRes.deletedCount,
      chatMessages: msgRes.deletedCount,
      directChats: directIds.length,
      images: publicIds.length,
    },
  });
}
