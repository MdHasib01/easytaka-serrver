import { Router } from 'express';
import {
  listChannels,
  listContacts,
  openDirectChat,
  createGroup,
  updateGroup,
  addGroupMembers,
  removeGroupMember,
  listMessages,
  sendMessage,
  toggleReaction,
  setPinned,
  markChannelRead,
} from '../controllers/chat.controller.js';
import { protect } from '../middleware/auth.js';

const router = Router();

router.use(protect);

// Conversations: public channels, groups and one-to-one chats. Access is checked per conversation.
router.get('/channels', listChannels);
router.get('/contacts', listContacts);
router.post('/direct', openDirectChat);
router.post('/groups', createGroup);
router.patch('/groups/:id', updateGroup);
router.post('/groups/:id/members', addGroupMembers);
router.delete('/groups/:id/members/:userId', removeGroupMember);

router.get('/channels/:id/messages', listMessages);
router.post('/channels/:id/messages', sendMessage);
router.post('/channels/:id/read', markChannelRead);
router.post('/messages/:id/reactions', toggleReaction);
router.patch('/messages/:id/pin', setPinned);

export default router;
