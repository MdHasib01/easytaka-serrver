import mongoose from 'mongoose';

export const MAX_MESSAGE_LENGTH = 2000;

const reactionSchema = new mongoose.Schema(
  {
    emoji: { type: String, required: true },
    users: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { _id: false }
);

const chatMessageSchema = new mongoose.Schema(
  {
    channel: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatChannel', required: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, trim: true, maxlength: MAX_MESSAGE_LENGTH, default: '' },
    imageUrl: { type: String, trim: true, default: '' },
    replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatMessage' },
    reactions: { type: [reactionSchema], default: [] },
    isPinned: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// History pages are read newest-first per channel; unread counts filter by channel + time.
chatMessageSchema.index({ channel: 1, _id: -1 });
chatMessageSchema.index({ channel: 1, createdAt: -1 });

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
