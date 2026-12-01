import mongoose from 'mongoose';
import { env } from './env.js';

const MAX_ATTEMPTS = 5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Connects with retries so a brief network/DNS hiccup at startup doesn't kill the server. */
export async function connectDB() {
  mongoose.set('strictQuery', true);

  for (let attempt = 1; ; attempt++) {
    try {
      const conn = await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 15_000 });
      console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
      return conn;
    } catch (err) {
      const reason = err.code ? `${err.code} ${err.hostname ?? ''}`.trim() : err.message;
      if (attempt >= MAX_ATTEMPTS) throw err;
      const wait = Math.min(2000 * 2 ** (attempt - 1), 15_000);
      console.warn(`MongoDB connection failed (${reason}); retry ${attempt}/${MAX_ATTEMPTS - 1} in ${wait / 1000}s`);
      if (env.mongoUri.startsWith('mongodb+srv://') && /ETIMEOUT|ECONNREFUSED|querySrv|queryTxt/.test(String(err.message))) {
        console.warn('  Hint: SRV DNS lookups are failing. Use the standard mongodb:// connection string from Atlas.');
      }
      await sleep(wait);
    }
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
