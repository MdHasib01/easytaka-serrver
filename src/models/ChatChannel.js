import mongoose from 'mongoose';

/**
 * A conversation.
 *   channel  public product/announcement channel: every member of the app can read it
 *   group    user-created group: only its members (and every app admin) can read it
 *   direct   one-to-one chat between exactly two users
 */
export const CONVERSATION_TYPES = ['channel', 'group', 'direct'];
export const MAX_GROUP_MEMBERS = 256;

const lastMessageSchema = new mongoose.Schema(
  {
    text: { type: String, default: '' },
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    senderName: { type: String, default: '' },
    at: { type: Date },
  },
  { _id: false }
);

const chatChannelSchema = new mongoose.Schema(
  {
    type: { type: String, enum: CONVERSATION_TYPES, default: 'channel', index: true },
    /** Unique key. Channels use a readable slug; groups and direct chats get a generated one. */
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, trim: true, maxlength: 60, default: '' },
    description: { type: String, trim: true, maxlength: 200, default: '' },
    productId: { type: String, trim: true, default: '' },
    /** Only managers/admins (trainers) can post in announcement channels. */
    isAnnouncement: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },

    /** Groups and direct chats only. */
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    /** Group admins (the creator, plus anyone promoted); they can rename and manage members. */
    admins: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    lastMessage: { type: lastMessageSchema, default: undefined },
    lastMessageAt: { type: Date },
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

chatChannelSchema.index({ members: 1, type: 1 });

export const ChatChannel = mongoose.model('ChatChannel', chatChannelSchema);
