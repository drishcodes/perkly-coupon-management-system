import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { User } from './models.js';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

const email = String(process.argv[2] ?? '').trim().toLowerCase();
if (!email) {
  console.error('Usage: node src/promote-admin.js user@example.com');
  process.exit(1);
}

try {
  await mongoose.connect(process.env.MONGODB_URI);
  const user = await User.findOneAndUpdate({ email }, { role: 'admin' }, { new: true });
  if (!user) {
    console.error('No account found for that email. Register it first, then run this command.');
    process.exitCode = 1;
  } else {
    console.log(`Admin access enabled for ${user.email}. Sign out and sign back in to refresh the session.`);
  }
} catch (error) {
  console.error(`Admin promotion failed (${error.name})`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
