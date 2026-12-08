import mongoose from 'mongoose';
import { SUBMISSION_STATUSES, rewardToJSON, screenshotSchema } from './rewards.common.js';

/** Same list as the client's `WorkType`. */
export const WORK_TYPES = [
  'Facebook Group Post',
  'Own ID Post',
  'Comment',
  'Another Person Comment',
  'Comment Reply',
  'Inbox Conversation',
];

/** XP shown to the promoter for an approved routine work log (no money is credited). */
export const WORK_XP_REWARD = 35;

/**
 * Daily routine work (posts, comments, inbox outreach) a promoter logs with screenshot proof.
 * Managers and admins review it from the Approvals page.
 */
const workSubmissionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    productId: { type: String, required: true, trim: true, maxlength: 80 },
    productName: { type: String, trim: true, maxlength: 120, default: '' },
    workType: { type: String, required: true, enum: WORK_TYPES },
    /** The promoter's Facebook account (My Army) the work was done from. */
    fbAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'ArmyAccount' },
    fbAccountName: { type: String, trim: true, maxlength: 80, default: '' },
    targetGroupId: { type: String, trim: true, maxlength: 80, default: '' },
    targetGroupName: { type: String, trim: true, maxlength: 160, default: '' },
    link: { type: String, trim: true, maxlength: 600, default: '' },
    screenshots: { type: [screenshotSchema], default: [] },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    /** YYYY-MM-DD in Asia/Dhaka, the day the work counts for. */
    submittedDate: { type: String, required: true, index: true },
    xpReward: { type: Number, default: WORK_XP_REWARD, min: 0 },
    status: { type: String, enum: SUBMISSION_STATUSES, default: 'Pending', index: true },
    reviewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewerNote: { type: String, trim: true, maxlength: 600, default: '' },
    reviewedAt: { type: Date },
  },
  { timestamps: true, toJSON: { transform: rewardToJSON } }
);

workSubmissionSchema.index({ user: 1, createdAt: -1 });
workSubmissionSchema.index({ createdAt: -1 });

export const WorkSubmission = mongoose.model('WorkSubmission', workSubmissionSchema);
