import {
  ClaimableTransaction,
  ClaimableWallet,
  WithdrawalRequest,
} from '../models/Claimable.js';
import { ApiError } from '../utils/ApiError.js';
import { emitToStaff, emitToUser } from '../realtime/socket.js';

/**
 * All Claimable Balance money movement lives here.
 *
 * Safety rules:
 *  - every ledger entry has a unique `refId`, so a reward/refund can never be applied twice
 *    (the ledger row is inserted first; a duplicate key means "already done");
 *  - withdrawals debit with a conditional update (`balanceBdt >= amount`), so the balance
 *    can never go negative even with concurrent requests.
 */

const round2 = (n) => Math.round(n * 100) / 100;
const isDuplicateKey = (err) => err?.code === 11000;

/** Tell the promoter's open sessions to refresh their claimable data. */
export function signalRewardsChanged(userId) {
  emitToUser(userId, 'rewards:changed', { at: Date.now() });
}

/** Tell approvers their queue changed. */
export function signalApprovalsChanged() {
  emitToStaff('approvals:changed', { at: Date.now() });
}

/**
 * Credit a user's claimable balance once per `refId`.
 * @returns {Promise<boolean>} true if credited now, false if this refId was already credited.
 */
export async function creditClaimable(userId, amountBdt, type, refId, title) {
  const amount = round2(amountBdt);
  if (!(amount > 0)) return false;
  try {
    await ClaimableTransaction.create({ user: userId, type, amountBdt: amount, refId, title });
  } catch (err) {
    if (isDuplicateKey(err)) return false;
    throw err;
  }
  const isRefund = type === 'Withdrawal Refund';
  await ClaimableWallet.updateOne(
    { user: userId },
    {
      $inc: {
        balanceBdt: amount,
        ...(isRefund ? { totalWithdrawnBdt: -amount } : { totalEarnedBdt: amount }),
      },
    },
    { upsert: true }
  );
  signalRewardsChanged(userId);
  return true;
}

/** Create a withdrawal request, atomically reserving the amount from the balance. */
export async function requestWithdrawal(userId, { amountBdt, method, accountNumber }) {
  const amount = round2(amountBdt);
  const debited = await ClaimableWallet.findOneAndUpdate(
    { user: userId, balanceBdt: { $gte: amount } },
    { $inc: { balanceBdt: -amount, totalWithdrawnBdt: amount } },
    { returnDocument: 'after' }
  );
  if (!debited) throw ApiError.badRequest('Insufficient claimable balance');

  let request;
  try {
    request = await WithdrawalRequest.create({ user: userId, amountBdt: amount, method, accountNumber });
    await ClaimableTransaction.create({
      user: userId,
      type: 'Withdrawal',
      amountBdt: -amount,
      refId: `WDR-${request._id}`,
      title: `Withdrawal request · ${method} ${maskNumber(accountNumber)}`,
    });
  } catch (err) {
    // Put the money back if we could not record the request.
    await ClaimableWallet.updateOne(
      { user: userId },
      { $inc: { balanceBdt: amount, totalWithdrawnBdt: -amount } }
    );
    if (request) await WithdrawalRequest.deleteOne({ _id: request._id });
    throw err;
  }

  signalRewardsChanged(userId);
  signalApprovalsChanged();
  return request;
}

/**
 * Admin decision on a withdrawal. Only a 'Requested' withdrawal can change state (atomic).
 * Rejecting refunds the reserved amount.
 */
export async function processWithdrawal(requestId, adminId, { action, payoutRef = '', note = '' }) {
  const nextStatus = action === 'paid' ? 'Paid' : 'Rejected';
  const updated = await WithdrawalRequest.findOneAndUpdate(
    { _id: requestId, status: 'Requested' },
    {
      $set: {
        status: nextStatus,
        processedBy: adminId,
        processedAt: new Date(),
        payoutRef: String(payoutRef).trim().slice(0, 80),
        note: String(note).trim().slice(0, 400),
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw ApiError.badRequest('This withdrawal was already processed');

  if (nextStatus === 'Rejected') {
    await creditClaimable(
      updated.user,
      updated.amountBdt,
      'Withdrawal Refund',
      `WDR-REFUND-${updated._id}`,
      'Withdrawal rejected — amount returned'
    );
  }
  signalRewardsChanged(updated.user);
  signalApprovalsChanged();
  return updated;
}

export async function getClaimableSummary(userId) {
  const [wallet, transactions, withdrawals] = await Promise.all([
    ClaimableWallet.findOne({ user: userId }),
    ClaimableTransaction.find({ user: userId }).sort({ createdAt: -1 }).limit(100),
    WithdrawalRequest.find({ user: userId }).sort({ createdAt: -1 }).limit(50),
  ]);
  return {
    balanceBdt: round2(wallet?.balanceBdt ?? 0),
    totalEarnedBdt: round2(wallet?.totalEarnedBdt ?? 0),
    totalWithdrawnBdt: round2(wallet?.totalWithdrawnBdt ?? 0),
    transactions,
    withdrawals,
  };
}

export function maskNumber(n) {
  const s = String(n ?? '');
  return s.length <= 4 ? s : `•••${s.slice(-4)}`;
}
