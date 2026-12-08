import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import uploadRoutes from './routes/upload.routes.js';
import chatRoutes from './routes/chat.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import productRoutes from './routes/product.routes.js';
import armyRoutes from './routes/army.routes.js';
import superadminRoutes from './routes/superadmin.routes.js';
import {
  wowRouter,
  convinceRouter,
  claimableRouter,
  approvalsRouter,
  rewardSettingsRouter,
  workRouter,
} from './routes/rewards.routes.js';
import { notFound, errorHandler } from './middleware/error.js';

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(
  cors({
    origin(origin, cb) {
      // Allow same-origin / server-to-server requests (no Origin header) and configured clients.
      if (!origin || env.clientUrls.includes(origin)) return cb(null, true);
      cb(null, false);
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

const DB_STATES = ['disconnected', 'connected', 'connecting', 'disconnecting'];
app.get('/api/health', (_req, res) => {
  res.json({
    success: true,
    status: 'ok',
    db: DB_STATES[mongoose.connection.readyState] ?? 'unknown',
    time: new Date().toISOString(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/products', productRoutes);
app.use('/api/army', armyRoutes);
app.use('/api/superadmin', superadminRoutes);
app.use('/api/wow-offers', wowRouter);
app.use('/api/convince', convinceRouter);
app.use('/api/claimable', claimableRouter);
app.use('/api/approvals', approvalsRouter);
app.use('/api/work', workRouter);
app.use('/api/settings/rewards', rewardSettingsRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
