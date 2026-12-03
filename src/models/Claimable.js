import mongoose from 'mongoose';
import { rewardToJSON } from './rewards.common.js';

/**
 * Claimable Balance: instant rewards (Special Convince, WOW Offers) that a promoter can withdraw
 * any day — separate from salary. All changes go through services/claimable.service.js.
 */

const claimableWalletSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    balanceBdt: { type: Number, default: 0, min: 0 },
    totalEarnedBdt: { type: Number, default: 0 },
    totalWithdrawnBdt: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON: { transform: rewardToJSON } }
);

export const CLAIMABLE_TX_TYPES = ['Convince Bonus', 'WOW Offer Reward', 'Withdrawal', 'Withdrawal Refund'];

const claimableTransactionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: CLAIMABLE_TX_TYPES, required: true },
    /** Positive = credit, negative = debit. */
    amountBdt: { type: Number, required: true },
    /** Unique business reference — guarantees each reward / refund is applied once. */
    refId: { type: String, required: true, unique: true },
    title: { type: String, trim: true, maxlength: 160, default: '' },
  },
  { timestamps: true, toJSON: { transform: rewardToJSON } }
);
claimableTransactionSchema.index({ user: 1, createdAt: -1 });

export const WITHDRAWAL_METHODS = ['bKash', 'Nagad', 'Rocket'];
export const WITHDRAWAL_STATUSES = ['Requested', 'Paid', 'Rejected'];

const withdrawalRequestSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amountBdt: { type: Number, required: true, min: 1 },
    method: { type: String, enum: WITHDRAWAL_METHODS, required: true },
    accountNumber: { type: String, required: true, trim: true, maxlength: 20 },
    status: { type: String, enum: WITHDRAWAL_STATUSES, default: 'Requested', index: true },
    processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    processedAt: { type: Date },
    payoutRef: { type: String, trim: true, maxlength: 80, default: '' },
    note: { type: String, trim: true, maxlength: 400, default: '' },
  },
  { timestamps: true, toJSON: { transform: rewardToJSON } }
);
withdrawalRequestSchema.index({ user: 1, createdAt: -1 });

/** Admin-editable reward settings (single document, key 'rewards'). */
const rewardSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'rewards', unique: true },
    convinceBonusBdt: { type: Number, default: 100, min: 0, max: 100000 },
    minWithdrawalBdt: { type: Number, default: 50, min: 1, max: 100000 },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret._id;
        delete ret.__v;
        delete ret.key;
        return ret;
      },
    },
  }
);

export const ClaimableWallet = mongoose.model('ClaimableWallet', claimableWalletSchema);
export const ClaimableTransaction = mongoose.model('ClaimableTransaction', claimableTransactionSchema);
export const WithdrawalRequest = mongoose.model('WithdrawalRequest', withdrawalRequestSchema);
export const RewardSettings = mongoose.model('RewardSettings', rewardSettingsSchema);

export async function getRewardSettings() {
  return RewardSettings.findOneAndUpdate(
    { key: 'rewards' },
    { $setOnInsert: { key: 'rewards' } },
    { upsert: true, returnDocument: 'after' }
  );
}
