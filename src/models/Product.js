import mongoose from 'mongoose';

/** Standard script types. Admins and managers can also use their own (any short label). */
export const DEFAULT_SCRIPT_TYPES = ['Post', 'Comment', 'Comment Reply', 'Inbox Reply'];
export const MAX_SCRIPTS_PER_PRODUCT = 60;
export const MAX_COMPETITORS_PER_PRODUCT = 30;
/** Direct: same kind of product. Indirect: a different product that meets the same need. */
export const COMPETITOR_KINDS = ['direct', 'indirect'];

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
  /** Where the script is used: Post, Comment, Comment Reply, Inbox Reply, or a custom type. */
  type: { type: String, required: true, trim: true, maxlength: 40, default: 'Post' },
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

/** A competing brand promoters should know about (added by admins and managers). */
const competitorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    /** Competitors saved before this field existed are direct. */
    kind: { type: String, enum: COMPETITOR_KINDS, default: 'direct' },
    image: { type: imageSchema, default: () => ({}) },
    facebookUrl: { type: String, trim: true, maxlength: 600, default: '' },
    websiteUrl: { type: String, trim: true, maxlength: 600, default: '' },
    details: { type: String, trim: true, maxlength: 3000, default: '' },
  },
  { timestamps: true }
);
competitorSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id.toString();
    ret.imageUrl = ret.image?.url || '';
    ret.kind = ret.kind === 'indirect' ? 'indirect' : 'direct';
    delete ret._id;
    delete ret.image;
    return ret;
  },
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
    competitors: { type: [competitorSchema], default: [] },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
    /**
     * Whether non-admin roles may open the product's details page. When false they still see the
     * card (name, photo, price, tagline) but not the details. Admins always see everything.
     */
    detailsPublished: { type: Boolean, default: false },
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
