import http from 'node:http';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import app from './app.js';
import { initSocket } from './realtime/socket.js';
import { ensureDefaultChannels } from './services/chat.service.js';

async function start() {
  try {
    await connectDB();
    await ensureDefaultChannels();

    // One HTTP server for both the REST API and the Socket.IO (WebSocket) endpoint at /socket.io.
    const server = http.createServer(app);
    initSocket(server);

    server.listen(env.port, env.host, () => {
      console.log(`EasyTaka API + realtime running on http://${env.host}:${env.port} (${env.nodeEnv})`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
}

start();
