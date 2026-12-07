import { Router } from 'express';
import { getPerformance, deleteUser } from '../controllers/superadmin.controller.js';
import { protect, authorize } from '../middleware/auth.js';

/** Super Admin console — mounted at /api/superadmin (super admins only). */
const router = Router();

router.use(protect, authorize('superadmin'));

router.get('/performance', getPerformance);
router.delete('/users/:id', deleteUser);

export default router;
