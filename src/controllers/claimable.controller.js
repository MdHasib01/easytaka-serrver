import { getRewardSettings, WITHDRAWAL_METHODS } from '../models/Claimable.js';
import { ApiError } from '../utils/ApiError.js';
import { money } from '../utils/rewardInput.js';
import { getClaimableSummary, requestWithdrawal } from '../services/claimable.service.js';

// GET /api/claimable/me
export async function myClaimable(req, res) {
  const [summary, settings] = await Promise.all([getClaimableSummary(req.user._id), getRewardSettings()]);
  res.json({ success: true, ...summary, minWithdrawalBdt: settings.minWithdrawalBdt });
}

// POST /api/claimable/withdrawals { amountBdt, method, accountNumber }
export async function createWithdrawal(req, res) {
  const body = req.body ?? {};
  const settings = await getRewardSettings();
  const amountBdt = money(body.amountBdt, 'Amount', { min: settings.minWithdrawalBdt, max: 100000 });
  if (!WITHDRAWAL_METHODS.includes(body.method)) {
    throw ApiError.badRequest(`Method must be one of: ${WITHDRAWAL_METHODS.join(', ')}`);
  }
  const accountNumber = String(body.accountNumber ?? '').replace(/\D/g, '');
  if (accountNumber.length !== 11 || !accountNumber.startsWith('01')) {
    throw ApiError.badRequest('Enter a valid 11-digit mobile wallet number (01XXXXXXXXX)');
  }
  const request = await requestWithdrawal(req.user._id, { amountBdt, method: body.method, accountNumber });
  res.status(201).json({ success: true, withdrawal: request });
}
