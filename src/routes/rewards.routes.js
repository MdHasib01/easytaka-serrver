import { Router } from 'express';
import { protect, authorize } from '../middleware/auth.js';
import { listOffers, createOffer, updateOffer, deleteOffer, submitOffer, mySubmissions } from '../controllers/wow.controller.js';
import { createConvince, resubmitConvince, myConvince } from '../controllers/convince.controller.js';
import { myClaimable, createWithdrawal } from '../controllers/claimable.controller.js';
import {
  getQueue,
  getStats,
  decideConvince,
  decideWow,
  decideWork,
  decideWithdrawal,
} from '../controllers/approvals.controller.js';
import { listWork, createWork, resubmitWork } from '../controllers/work.controller.js';
import { getRewards, updateRewards } from '../controllers/rewardSettings.controller.js';

/** WOW Offers — mounted at /api/wow-offers */
export const wowRouter = Router();
wowRouter.use(protect);
wowRouter.get('/', listOffers);
wowRouter.get('/submissions/mine', mySubmissions);
wowRouter.post('/', authorize('admin'), createOffer);
wowRouter.patch('/:id', authorize('admin'), updateOffer);
wowRouter.delete('/:id', authorize('admin'), deleteOffer);
wowRouter.post('/:id/submit', authorize('promoter'), submitOffer);

/** Special Convince — mounted at /api/convince */
export const convinceRouter = Router();
convinceRouter.use(protect);
convinceRouter.get('/mine', myConvince);
convinceRouter.post('/', authorize('promoter'), createConvince);
convinceRouter.patch('/:id', authorize('promoter'), resubmitConvince);

/** Work submissions — mounted at /api/work (list: own for promoters, everyone's for managers & admins) */
export const workRouter = Router();
workRouter.use(protect);
workRouter.get('/', listWork);
workRouter.post('/', authorize('promoter'), createWork);
workRouter.patch('/:id', authorize('promoter'), resubmitWork);

/** Claimable Balance — mounted at /api/claimable */
export const claimableRouter = Router();
claimableRouter.use(protect);
claimableRouter.get('/me', myClaimable);
claimableRouter.post('/withdrawals', authorize('promoter'), createWithdrawal);

/** Approver Dashboard — mounted at /api/approvals (managers & admins; payouts admin only) */
export const approvalsRouter = Router();
approvalsRouter.use(protect, authorize('manager', 'admin'));
approvalsRouter.get('/queue', getQueue);
approvalsRouter.get('/stats', getStats);
approvalsRouter.patch('/convince/:id', decideConvince);
approvalsRouter.patch('/wow/:id', decideWow);
approvalsRouter.patch('/work/:id', decideWork);
approvalsRouter.patch('/withdrawals/:id', authorize('admin'), decideWithdrawal);

/** Reward settings — mounted at /api/settings/rewards */
export const rewardSettingsRouter = Router();
rewardSettingsRouter.use(protect);
rewardSettingsRouter.get('/', getRewards);
rewardSettingsRouter.patch('/', authorize('admin'), updateRewards);
