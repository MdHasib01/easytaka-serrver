import mongoose from 'mongoose';
import { SUBMISSION_STATUSES, rewardToJSON, screenshotSchema } from './rewards.common.js';

/** A promoter's proof for one WOW offer. One per promoter per offer; revisions update it in place. */
const wowSubmissionSchema = new mongoose.Schema(
  {
    offer: { type: mongoose.Schema.Types.ObjectId, ref: 'WowOffer', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    offerTitle: { type: String, trim: true, maxlength: 120, default: '' },
    rewardBdt: { type: Number, required: true, min: 0 },
    proofLink: { type: String, trim: true, maxlength: 600, default: '' },
    screenshots: { type: [screenshotSchema], default: [] },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    status: { type: String, enum: SUBMISSION_STATUSES, default: 'Pending', index: true },
    reviewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewerNote: { type: String, trim: true, maxlength: 600, default: '' },
    reviewedAt: { type: Date },
  },
  { timestamps: true, toJSON: { transform: rewardToJSON } }
);

wowSubmissionSchema.index({ offer: 1, user: 1 }, { unique: true });
wowSubmissionSchema.index({ user: 1, createdAt: -1 });

export const WowSubmission = mongoose.model('WowSubmission', wowSubmissionSchema);
