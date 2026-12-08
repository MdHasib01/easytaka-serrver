import mongoose from 'mongoose';

/** How many Facebook IDs ("army") one promoter can keep. */
export const ARMY_MAX = 5;

/**
 * How an account behaves in the mom groups. Problem/question profiles raise issues;
 * answer/promotion profiles reply and recommend. '' = not set yet.
 */
export const ARMY_ROLES = ['problem', 'question', 'answer', 'promotion'];

/** Oldest baby age accepted, in months (18 years). */
export const BABY_AGE_MAX_MONTHS = 216;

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
    /** Persona behaviour: one of ARMY_ROLES, or '' when not set. */
    role: {
      type: String,
      enum: { values: ['', ...ARMY_ROLES], message: 'Choose how this account behaves' },
      default: '',
    },
    /**
     * The persona's baby's age in whole months on `babyAgeAsOf`. The client adds the months
     * elapsed since then, so the baby keeps growing and the persona stays consistent over time.
     */
    babyAgeMonths: {
      type: Number,
      min: [0, "Baby's age can't be negative"],
      max: [BABY_AGE_MAX_MONTHS, "Baby's age is too high"],
      default: null,
    },
    babyAgeAsOf: { type: Date, default: null },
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
