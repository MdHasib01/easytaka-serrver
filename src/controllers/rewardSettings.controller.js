import { getRewardSettings } from '../models/Claimable.js';
import { money } from '../utils/rewardInput.js';
import { emitToMembers } from '../realtime/socket.js';

// GET /api/settings/rewards
export async function getRewards(_req, res) {
  res.json({ success: true, settings: await getRewardSettings() });
}

// PATCH /api/settings/rewards { convinceBonusBdt?, minWithdrawalBdt? }  (admin)
export async function updateRewards(req, res) {
  const body = req.body ?? {};
  const settings = await getRewardSettings();
  if (body.convinceBonusBdt !== undefined) {
    settings.convinceBonusBdt = money(body.convinceBonusBdt, 'Convince bonus', { min: 0, max: 100000 });
  }
  if (body.minWithdrawalBdt !== undefined) {
    settings.minWithdrawalBdt = money(body.minWithdrawalBdt, 'Minimum withdrawal', { min: 1, max: 100000 });
  }
  await settings.save();
  emitToMembers('rewards:settings', { at: Date.now() });
  res.json({ success: true, settings });
}
