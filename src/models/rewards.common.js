import mongoose from 'mongoose';

/** Same status vocabulary as the client (`SubmissionStatus`). */
export const SUBMISSION_STATUSES = ['Pending', 'Under Review', 'Approved', 'Rejected', 'Revision Required'];
export const OPEN_STATUSES = ['Pending', 'Under Review'];
export const REVIEW_DECISIONS = ['Under Review', 'Approved', 'Rejected', 'Revision Required'];

export const screenshotSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true, maxlength: 600 },
    publicId: { type: String, trim: true, maxlength: 200, default: '' },
  },
  { _id: false }
);

function submitterExtras(v) {
  return {
    ...(v.mobile ? { mobile: v.mobile } : {}),
    ...(v.email ? { email: v.email } : {}),
    ...(v.role ? { role: v.role } : {}),
    ...(v.createdAt ? { joinedAt: new Date(v.createdAt).toISOString() } : {}),
  };
}

/** toJSON transform shared by the reward models: string ids, populated refs flattened. */
export function rewardToJSON(_doc, ret) {
  ret.id = ret._id.toString();
  delete ret._id;
  delete ret.__v;
  for (const key of ['user', 'reviewer', 'processedBy', 'createdBy', 'offer']) {
    const v = ret[key];
    if (v instanceof mongoose.Types.ObjectId) {
      ret[key] = v.toString();
    } else if (v && typeof v === 'object' && (v._id || v.id)) {
      // A populated ref; it may already have gone through its own toJSON (User's swaps _id for id).
      ret[key] = {
        id: String(v._id ?? v.id),
        fullName: v.fullName ?? '',
        avatarUrl: v.avatar?.url ?? '',
        ...(v.title !== undefined ? { title: v.title } : {}),
        // Submitter details, present only where the query populated them (approver queue).
        ...(key === 'user' ? submitterExtras(v) : {}),
      };
    } else if (v) {
      ret[key] = v.toString();
    }
  }
  return ret;
}
