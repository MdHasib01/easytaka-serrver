import { Router } from 'express';
import {
  listChannels,
  listMessages,
  sendMessage,
  toggleReaction,
  setPinned,
  markChannelRead,
} from '../controllers/chat.controller.js';
import { protect, authorize } from '../middleware/auth.js';

const router = Router();

router.use(protect);

router.get('/channels', listChannels);
router.get('/channels/:id/messages', listMessages);
router.post('/channels/:id/messages', sendMessage);
router.post('/channels/:id/read', markChannelRead);
router.post('/messages/:id/reactions', toggleReaction);
router.patch('/messages/:id/pin', authorize('manager', 'admin'), setPinned);

export default router;
