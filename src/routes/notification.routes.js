import { Router } from 'express';
import {
  listNotifications,
  createOwnNotification,
  markAllRead,
  markOneRead,
} from '../controllers/notification.controller.js';
import { protect } from '../middleware/auth.js';

const router = Router();

router.use(protect);

router.get('/', listNotifications);
router.post('/', createOwnNotification);
router.patch('/read-all', markAllRead);
router.patch('/:id/read', markOneRead);

export default router;
