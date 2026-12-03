import mongoose from 'mongoose';
import { rewardToJSON } from './rewards.common.js';

export const WOW_TAGS = ['Emergency', 'Limited', 'New'];

/** One-off paid task posted by an admin ("WOW Offer"). Reward goes to the Claimable Balance. */
const wowOfferSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 1500, default: '' },
    rewardBdt: { type: Number, required: true, min: 1, max: 100000 },
    tag: { type: String, enum: WOW_TAGS, default: 'New' },
    deadline: { type: Date },
    /** Max number of approved submissions; null/0 = unlimited. */
    maxApprovals: { type: Number, min: 0, default: 0 },
    approvedCount: { type: Number, min: 0, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, toJSON: { transform: rewardToJSON } }
);

export const WowOffer = mongoose.model('WowOffer', wowOfferSchema);
