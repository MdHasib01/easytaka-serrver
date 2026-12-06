/**
 * One-off: product scripts used `channel` (Inbox | Comment | Both); they now use `type`
 * (Post | Comment | Comment Reply | Inbox Reply | custom). Safe to re-run: scripts that already
 * have a `type` are left alone.
 *
 *   npm run migrate:script-types
 */
import { connectDB, disconnectDB } from '../config/db.js';
import { Product } from '../models/Product.js';

/** Existing scripts that answer someone (rather than start a conversation) are Comment Replies. */
const REPLY_TITLES = /reply|follow-up/i;

function typeFor(script) {
  if (script.channel === 'Inbox') return 'Inbox Reply';
  if (script.channel === 'Comment') return REPLY_TITLES.test(script.title || '') ? 'Comment Reply' : 'Comment';
  return 'Post';
}

async function run() {
  await connectDB();
  const docs = await Product.collection.find({ 'scripts.0': { $exists: true } }).toArray();
  let changed = 0;

  for (const doc of docs) {
    let dirty = false;
    const scripts = doc.scripts.map((sc) => {
      if (sc.type) return sc;
      dirty = true;
      const { channel, ...rest } = sc;
      const next = { ...rest, type: typeFor(sc) };
      console.log(`  ${doc.slug}: "${sc.title}" ${channel ?? '-'} → ${next.type}`);
      return next;
    });
    if (dirty) {
      await Product.collection.updateOne({ _id: doc._id }, { $set: { scripts } });
      changed++;
    }
  }
  console.log(`Done: ${changed} of ${docs.length} products updated.`);
}

run()
  .catch((err) => {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
