import { connectDB, disconnectDB } from '../config/db.js';
import { User, normalizeMobile } from '../models/User.js';

// Development seed accounts. Every account gets the same default password.
// Re-running is safe: existing accounts (matched by email or mobile) are updated, not duplicated.
const DEFAULT_PASSWORD = 'password@1234';

const SEED_USERS = [
  { fullName: 'EasyTaka Super Admin', email: 'superadmin@easytaka.com', mobile: '01600000000', role: 'superadmin' },
  { fullName: 'EasyTaka Admin', email: 'admin@easytaka.com', mobile: '01700000000', role: 'admin' },
  { fullName: 'Second Admin', email: 'admin2@easytaka.com', mobile: '01700000001', role: 'admin' },
  { fullName: 'Rahim Manager', email: 'manager1@easytaka.com', mobile: '01711000001', role: 'manager' },
  { fullName: 'Karim Manager', email: 'manager2@easytaka.com', mobile: '01711000002', role: 'manager' },
  { fullName: 'Sakib Promoter', email: 'promoter1@easytaka.com', mobile: '01811000001', role: 'promoter' },
  { fullName: 'Nusrat Promoter', email: 'promoter2@easytaka.com', mobile: '01811000002', role: 'promoter' },
  { fullName: 'Tanvir Promoter', email: 'promoter3@easytaka.com', mobile: '01811000003', role: 'promoter' },
  { fullName: 'Farhana Promoter', email: 'promoter4@easytaka.com', mobile: '01811000004', role: 'promoter' },
];

async function run() {
  await connectDB();

  const rows = [];
  for (const seed of SEED_USERS) {
    const email = seed.email.toLowerCase();
    const mobile = normalizeMobile(seed.mobile);

    let user = await User.findOne({ $or: [{ email }, { mobile }] }).select('+password');
    const action = user ? 'updated' : 'created';
    if (!user) user = new User({ email, mobile });

    user.fullName = seed.fullName;
    user.email = email;
    user.mobile = mobile;
    user.role = seed.role;
    user.isActive = true;
    user.password = DEFAULT_PASSWORD; // hashed by the pre-save hook
    await user.save();

    rows.push({ action, role: user.role, name: user.fullName, email: user.email, mobile: user.mobile });
  }

  console.table(rows);
  console.log(`Password for all seed users: ${DEFAULT_PASSWORD}`);
}

run()
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
