import jwt from 'jsonwebtoken';
import { User } from '../models.js';

export async function protect(req, res, next) {
  try {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ message: 'Sign in required' });
    const claims = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await User.findById(claims.sub);
    if (!req.user) return res.status(401).json({ message: 'Account not found' });
    next();
  } catch {
    res.status(401).json({ message: 'Invalid or expired session' });
  }
}

export function admin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
  next();
}
