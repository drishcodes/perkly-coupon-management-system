import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import auth from './routes/auth.js';
import coupons from './routes/coupons.js';
import marketplace from './routes/marketplace.js';
import { Coupon, User } from './models.js';
import { errorHandler } from './middleware/errors.js';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });
if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI must be configured');
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: (process.env.CLIENT_ORIGIN || 'http://localhost').split(',').map((item) => item.trim()) }));
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => { req.body ??= {}; next(); });
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
app.get('/api/health', (req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({
  status: mongoose.connection.readyState === 1 ? 'ok' : 'unavailable',
  database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
}));
app.use('/api/auth', auth);
app.use('/api/coupons', coupons);
app.use('/api/marketplace', marketplace);
app.use((req, res) => res.status(404).json({ message: 'Endpoint not found' }));
app.use(errorHandler);

const port = Number(process.env.PORT) || 4000;
mongoose.connect(process.env.MONGODB_URI)
  .then(async () => {
    await User.updateMany({ walletCredits: { $exists: false } }, { $set: { walletCredits: 100 } });
    if (process.env.SEED_DEMO_DATA === 'true') {
      const now = new Date();
      const expires = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
      const demoCoupons = [
        { code: 'PERKLY10', title: 'A little something extra', description: 'Take 10% off your next order.', category: 'Lifestyle', discountType: 'percentage', discountValue: 10, minPurchase: 25, maxDiscount: 20, startsAt: now, expiresAt: expires, perUserLimit: 1, active: true },
        { code: 'WELCOME15', title: 'Welcome to Perkly', description: 'Save 15% on a first purchase of $50 or more.', category: 'Shopping', discountType: 'percentage', discountValue: 15, minPurchase: 50, maxDiscount: 30, startsAt: now, expiresAt: expires, perUserLimit: 1, active: true },
        { code: 'COFFEE5', title: 'Coffee break', description: 'Take $5 off your next coffee order.', category: 'Food & Drink', discountType: 'fixed', discountValue: 5, minPurchase: 15, startsAt: now, expiresAt: expires, perUserLimit: 2, active: true },
        { code: 'TECH20', title: 'Upgrade your everyday', description: 'Save 20% on tech orders over $100.', category: 'Technology', discountType: 'percentage', discountValue: 20, minPurchase: 100, maxDiscount: 75, startsAt: now, expiresAt: expires, perUserLimit: 1, active: true },
        { code: 'WEEKEND12', title: 'Make the weekend count', description: 'Enjoy 12% off with no minimum purchase.', category: 'Entertainment', discountType: 'percentage', discountValue: 12, minPurchase: 0, maxDiscount: 40, startsAt: now, expiresAt: expires, perUserLimit: 1, active: true },
      ];
      const results = await Coupon.bulkWrite(demoCoupons.map((coupon) => ({
        updateOne: { filter: { code: coupon.code }, update: { $setOnInsert: coupon }, upsert: true },
      })));
      if (results.upsertedCount) console.log(`Added ${results.upsertedCount} missing Perkly demo coupons`);
    }
    app.listen(port, '0.0.0.0', () => console.log(`API listening on ${port}`));
  })
  .catch((error) => {
    console.error(`MongoDB connection failed (${error.name})`);
    process.exit(1);
  });
