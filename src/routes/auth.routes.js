import { Router } from 'express';
import { register, login, logout, me, updateMe } from '../controllers/auth.controller.js';
import { protect } from '../middleware/auth.js';
import { imageUpload } from '../middleware/upload.js';

const router = Router();

router.post('/register', imageUpload.single('avatar'), register);
router.post('/login', login);
router.post('/logout', logout);
router.get('/me', protect, me);
router.patch('/me', protect, imageUpload.single('avatar'), updateMe);

export default router;
