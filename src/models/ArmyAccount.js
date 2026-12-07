import mongoose from 'mongoose';

/** How many Facebook IDs ("army") one promoter can keep. */
export const ARMY_MAX = 5;

/** Comparable form of a profile link: no scheme, no www./m., no trailing slash, lower-case. */
export function profileUrlKey(url) {
  return String(url ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^(www|m|web)\./, '')
    .replace(/\/+$/, '');
}

/**
 * One of a promoter's Facebook IDs, with the login details they keep here in case they forget.
 * Password and notes are stored encrypted (see utils/secretBox.js) and are never in toJSON:
 * the owner fetches them one account at a time from GET /api/army/:id/secret.
 */
const armyAccountSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: {
      type: String,
      required: [true, 'Enter the account name'],
      trim: true,
      maxlength: [80, 'Account name must be 80 characters or fewer'],
    },
    profileUrl: {
      type: String,
      required: [true, 'Enter the profile link'],
      trim: true,
      maxlength: [300, 'Profile link is too long'],
    },
    urlKey: { type: String, required: true },
    /** Email, phone number or username used to log in. */
    loginId: { type: String, trim: true, maxlength: [120, 'Login ID is too long'], default: '' },
    passwordEnc: { type: String, default: '' },
    /** Free text: recovery email, 2FA backup codes, date of birth used on the account… */
    notesEnc: { type: String, default: '' },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        ret.hasPassword = !!ret.passwordEnc;
        ret.hasNotes = !!ret.notesEnc;
        delete ret._id;
        delete ret.__v;
        delete ret.owner;
        delete ret.urlKey;
        delete ret.passwordEnc;
        delete ret.notesEnc;
        return ret;
      },
    },
  }
);

armyAccountSchema.index({ owner: 1, urlKey: 1 }, { unique: true });

export const ArmyAccount = mongoose.model('ArmyAccount', armyAccountSchema);
