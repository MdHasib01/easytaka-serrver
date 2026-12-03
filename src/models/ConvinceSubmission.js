import mongoose from 'mongoose';
import { SUBMISSION_STATUSES, rewardToJSON, screenshotSchema } from './rewards.common.js';

/**
 * "Special Convince": promoter convinced someone in inbox and that person ordered.
 * Approval credits a flat bonus (RewardSettings.convinceBonusBdt) to the Claimable Balance.
 */
const convinceSubmissionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    productId: { type: String, required: true, trim: true, maxlength: 80 },
    productName: { type: String, trim: true, maxlength: 120, default: '' },
    customerName: { type: String, required: true, trim: true, maxlength: 120 },
    /** Phone number or Facebook profile link of the customer. */
    customerContact: { type: String, required: true, trim: true, maxlength: 300 },
    /** Normalized contact used for duplicate detection. */
    contactKey: { type: String, required: true, index: true },
    orderRef: { type: String, trim: true, maxlength: 120, default: '' },
    screenshots: { type: [screenshotSchema], default: [] },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    bonusBdt: { type: Number, required: true, min: 0 },
    status: { type: String, enum: SUBMISSION_STATUSES, default: 'Pending', index: true },
    reviewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewerNote: { type: String, trim: true, maxlength: 600, default: '' },
    reviewedAt: { type: Date },
  },
  { timestamps: true, toJSON: { transform: rewardToJSON } }
);

convinceSubmissionSchema.index({ user: 1, createdAt: -1 });

/** Digits for phone numbers; lowercase host+path for links. */
export function normalizeContact(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  const digits = raw.replace(/\D/g, '');
  if (/^[+\d\s()-]+$/.test(raw) && digits.length >= 10) return `tel:${digits.slice(-11)}`;
  return raw
    .replace(/^https?:\/\//, '')
    .replace(/^(www|m|web)\./, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
}

export const ConvinceSubmission = mongoose.model('ConvinceSubmission', convinceSubmissionSchema);
