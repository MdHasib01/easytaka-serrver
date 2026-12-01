import mongoose from 'mongoose';

/** Per-user read cursor for a chat channel; drives unread badges. */
const channelReadSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  channel: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatChannel', required: true },
  lastReadAt: { type: Date, required: true },
});

channelReadSchema.index({ user: 1, channel: 1 }, { unique: true });

export const ChannelRead = mongoose.model('ChannelRead', channelReadSchema);
