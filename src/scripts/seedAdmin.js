import { connectDB, disconnectDB } from '../config/db.js';
import { User, normalizeMobile } from '../models/User.js';

const name = process.env.SEED_ADMIN_NAME || 'EasyTaka Admin';
const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
const mobile = normalizeMobile(process.env.SEED_ADMIN_MOBILE);
const password = process.env.SEED_ADMIN_PASSWORD;

async function run() {
  if (!email || !mobile || !password) {
    throw new Error('Set SEED_ADMIN_EMAIL, SEED_ADMIN_MOBILE and SEED_ADMIN_PASSWORD in .env');
  }

  await connectDB();

  let user = await User.findOne({ $or: [{ email }, { mobile }] }).select('+password');
  if (user) {
    user.role = 'admin';
    user.isActive = true;
    console.log(`Existing user ${user.email} promoted to admin (password unchanged).`);
  } else {
    user = new User({ fullName: name, email, mobile, password, role: 'admin' });
    console.log(`Admin created: ${email} / ${mobile}`);
  }
  await user.save();
}

run()
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
