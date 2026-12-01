import mongoose from 'mongoose';

const chatChannelSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 200, default: '' },
    productId: { type: String, trim: true, default: '' },
    /** Only managers/admins (trainers) can post in announcement channels. */
    isAnnouncement: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

export const ChatChannel = mongoose.model('ChatChannel', chatChannelSchema);
