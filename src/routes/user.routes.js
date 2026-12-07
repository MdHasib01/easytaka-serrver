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

router.get('/', authorize('manager', 'admin', 'superadmin'), listUsers);
router.post('/', authorize('admin', 'superadmin'), imageUpload.single('avatar'), createUser);
router.patch('/:id/role', authorize('admin', 'superadmin'), updateUserRole);
router.patch('/:id/status', authorize('admin', 'superadmin'), updateUserStatus);

export default router;
