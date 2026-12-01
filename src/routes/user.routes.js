import { Router } from 'express';
import {
  listUsers,
  createUser,
  updateUserRole,
  updateUserStatus,
} from '../controllers/user.controller.js';
import { protect, authorize } from '../middleware/auth.js';
import { imageUpload } from '../middleware/upload.js';

const router = Router();

router.use(protect);

router.get('/', authorize('manager', 'admin'), listUsers);
router.post('/', authorize('admin'), imageUpload.single('avatar'), createUser);
router.patch('/:id/role', authorize('admin'), updateUserRole);
router.patch('/:id/status', authorize('admin'), updateUserStatus);

export default router;
