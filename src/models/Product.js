import mongoose from 'mongoose';

/** Same values as the client's `CommunicationChannel`. */
export const SCRIPT_CHANNELS = ['Inbox', 'Comment', 'Both'];

/** Cloudinary image reference. `publicId` is kept so a replaced image can be deleted. */
const imageSchema = new mongoose.Schema(
  {
    url: { type: String, trim: true, maxlength: 600, default: '' },
    publicId: { type: String, trim: true, maxlength: 200, default: '' },
  },
  { _id: false }
);

const faqSchema = new mongoose.Schema(
  {
    question: { type: String, required: true, trim: true, maxlength: 300 },
    answer: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { _id: false }
);

const scriptSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  channel: { type: String, enum: SCRIPT_CHANNELS, default: 'Inbox' },
  content: { type: String, required: true, trim: true, maxlength: 3000 },
});

const videoSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  duration: { type: String, trim: true, maxlength: 20, default: '' },
  instructor: { type: String, trim: true, maxlength: 80, default: '' },
  summary: { type: String, trim: true, maxlength: 1000, default: '' },
});

const materialSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  format: { type: String, trim: true, maxlength: 60, default: '' },
  size: { type: String, trim: true, maxlength: 30, default: '' },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
});

function subdocToJSON(_doc, ret) {
  if (ret._id) ret.id = ret._id.toString();
  delete ret._id;
  return ret;
}
for (const s of [scriptSchema, videoSchema, materialSchema]) s.set('toJSON', { transform: subdocToJSON });

/**
 * Product in the Product Hub. `slug` is the public id used in URLs (/products/:slug) and by the
 * client's other data (work/customer submissions, target groups), so it is exposed as `id`.
 */
const productSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: 80,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug may only contain a-z, 0-9 and dashes'],
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    tagline: { type: String, trim: true, maxlength: 200, default: '' },
    category: { type: String, trim: true, maxlength: 80, default: 'Wellness' },
    priceBdt: { type: Number, required: true, min: 0, max: 10_000_000 },
    image: { type: imageSchema, default: () => ({}) },
    thumbnail: { type: imageSchema, default: () => ({}) },
    accentColor: { type: String, trim: true, maxlength: 20, default: '#6366F1' },
    overview: { type: String, trim: true, maxlength: 4000, default: '' },
    targetAudience: { type: [{ type: String, trim: true, maxlength: 300 }], default: [] },
    benefits: { type: [{ type: String, trim: true, maxlength: 300 }], default: [] },
    faqs: { type: [faqSchema], default: [] },
    scripts: { type: [scriptSchema], default: [] },
    trainingVideos: { type: [videoSchema], default: [] },
    materials: { type: [materialSchema], default: [] },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret.slug;
        ret.imageUrl = ret.image?.url || '';
        ret.thumbnailUrl = ret.thumbnail?.url || undefined;
        delete ret.image;
        delete ret.thumbnail;
        delete ret._id;
        delete ret.__v;
        if (ret.createdBy) ret.createdBy = ret.createdBy.toString();
        return ret;
      },
    },
  }
);

export const Product = mongoose.model('Product', productSchema);
