import { Router } from 'express';
import {
  listArmy,
  createArmyAccount,
  updateArmyAccount,
  deleteArmyAccount,
  revealArmySecret,
} from '../controllers/army.controller.js';
import { protect, authorize } from '../middleware/auth.js';

/** "My Army": a promoter's own Facebook IDs and their saved logins. Owner-only, promoters only. */
const router = Router();

router.use(protect, authorize('promoter'));

router.get('/', listArmy);
router.post('/', createArmyAccount);
router.patch('/:id', updateArmyAccount);
router.delete('/:id', deleteArmyAccount);
router.get('/:id/secret', revealArmySecret);

export default router;
