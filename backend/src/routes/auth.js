import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { User } from '../models.js';
import { protect } from '../middleware/auth.js';

const router = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });
const view = (user) => ({ id: user.id, name: user.name, email: user.email, role: user.role });
const issueToken = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: '12h' });

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const name = String(req.body.name ?? '').trim();
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');
    if (!name || name.length > 80 || !/^\S+@\S+\.\S+$/.test(email) || password.length < 8 || password.length > 128) {
      return res.status(400).json({ message: 'Enter a valid name and email, and a password of 8–128 characters' });
    }
    const user = await User.create({ name, email, password: await bcrypt.hash(password, 12) });
    res.status(201).json({ token: issueToken(user), user: view(user) });
  } catch (error) { next(error); }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const user = await User.findOne({ email }).select('+password');
    if (!user || !await bcrypt.compare(String(req.body.password ?? ''), user.password)) {
      return res.status(401).json({ message: 'Email or password is incorrect' });
    }
    res.json({ token: issueToken(user), user: view(user) });
  } catch (error) { next(error); }
});

router.get('/profile', protect, (req, res) => res.json({ user: view(req.user) }));

export default router;
