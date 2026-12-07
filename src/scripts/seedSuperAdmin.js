import { connectDB, disconnectDB } from '../config/db.js';
import { User, normalizeMobile } from '../models/User.js';

// The Super Admin account. Override with SEED_SUPERADMIN_* in .env if needed.
// Re-running is safe: an existing account (matched by email or mobile) is promoted, reactivated
// and its password reset to the seed password.
const name = process.env.SEED_SUPERADMIN_NAME || 'EasyTaka Super Admin';
const email = (process.env.SEED_SUPERADMIN_EMAIL || 'superadmin@easytaka.com').trim().toLowerCase();
const mobile = normalizeMobile(process.env.SEED_SUPERADMIN_MOBILE || '01600000000');
const password = process.env.SEED_SUPERADMIN_PASSWORD || 'password@1234';

async function run() {
  await connectDB();

  let user = await User.findOne({ $or: [{ email }, { mobile }] }).select('+password');
  const action = user ? 'updated' : 'created';
  if (!user) user = new User({ fullName: name, email, mobile });

  user.role = 'superadmin';
  user.isActive = true;
  user.password = password; // hashed by the pre-save hook
  await user.save();

  console.log(`Super admin ${action}: ${user.email} / ${user.mobile}`);
}

run()
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
