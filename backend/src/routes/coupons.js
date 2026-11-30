import { Router } from 'express';
import mongoose from 'mongoose';
import { Coupon, Redemption, User } from '../models.js';
import { protect, admin } from '../middleware/auth.js';
import { calculateDiscount, normalizeCouponInput } from '../services/coupon.js';

const router = Router();
const clean = (coupon) => ({
  id: coupon.id, code: coupon.code, title: coupon.title, description: coupon.description,
  category: coupon.category, discountType: coupon.discountType, discountValue: coupon.discountValue,
  minPurchase: coupon.minPurchase, maxDiscount: coupon.maxDiscount, startsAt: coupon.startsAt,
  expiresAt: coupon.expiresAt, usageLimit: coupon.usageLimit, perUserLimit: coupon.perUserLimit,
  usedCount: coupon.usedCount, active: coupon.active,
});
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 24));
    const filter = {};
    if (req.query.search) {
      const search = new RegExp(escapeRegex(req.query.search).slice(0, 100), 'i');
      filter.$or = [{ code: search }, { title: search }];
    }
    if (req.query.category) filter.category = String(req.query.category).slice(0, 50);
    if (['percentage', 'fixed'].includes(req.query.type)) filter.discountType = req.query.type;
    if (req.query.status === 'available') {
      const now = new Date();
      filter.active = true;
      filter.startsAt = { $lte: now };
      filter.expiresAt = { $gte: now };
    } else if (req.query.status === 'expired') {
      filter.expiresAt = { $lt: new Date() };
    }
    const [items, total] = await Promise.all([
      Coupon.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Coupon.countDocuments(filter),
    ]);
    res.json({ items: items.map(clean), total, page, pages: Math.ceil(total / limit) });
  } catch (error) { next(error); }
});

router.get('/categories', async (req, res, next) => {
  try {
    res.json(await Coupon.distinct('category', { category: { $nin: ['', null] } }));
  } catch (error) { next(error); }
});

router.get('/stats', protect, admin, async (req, res, next) => {
  try {
    const now = new Date();
    const [total, active, expired, redemptions, customers, topCoupons] = await Promise.all([
      Coupon.countDocuments(), Coupon.countDocuments({ active: true, startsAt: { $lte: now }, expiresAt: { $gte: now } }),
      Coupon.countDocuments({ expiresAt: { $lt: now } }), Redemption.countDocuments(), User.countDocuments({ role: 'customer' }),
      Redemption.aggregate([
        { $group: { _id: '$coupon', redemptions: { $sum: 1 }, saved: { $sum: '$discount' } } },
        { $sort: { redemptions: -1 } }, { $limit: 5 },
        { $lookup: { from: 'coupons', localField: '_id', foreignField: '_id', as: 'coupon' } },
        { $unwind: '$coupon' },
        { $project: { _id: 0, id: '$_id', code: '$coupon.code', title: '$coupon.title', redemptions: 1, saved: 1 } },
      ]),
    ]);
    res.json({ total, active, expired, redemptions, customers, topCoupons });
  } catch (error) { next(error); }
});

router.get('/customers', protect, admin, async (req, res, next) => {
  try {
    const customers = await User.find({ role: 'customer' }).select('name email createdAt').sort({ createdAt: -1 }).limit(200).lean();
    const counts = await Redemption.aggregate([
      { $match: { user: { $in: customers.map((user) => user._id) } } },
      { $group: { _id: '$user', redemptions: { $sum: 1 }, saved: { $sum: '$discount' } } },
    ]);
    const byUser = new Map(counts.map((entry) => [String(entry._id), entry]));
    res.json(customers.map((user) => ({
      id: user.id, name: user.name, email: user.email, createdAt: user.createdAt,
      redemptions: byUser.get(String(user._id))?.redemptions ?? 0,
      saved: byUser.get(String(user._id))?.saved ?? 0,
    })));
  } catch (error) { next(error); }
});

router.get('/redemptions', protect, async (req, res, next) => {
  try {
    const filter = req.user.role === 'admin' ? {} : { user: req.user.id };
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const [items, total] = await Promise.all([
      Redemption.find(filter).populate('coupon', 'code title discountType').populate('user', 'name email')
        .sort({ redeemedAt: -1 }).skip((page - 1) * limit).limit(limit),
      Redemption.countDocuments(filter),
    ]);
    res.json({ items, total, page, pages: Math.ceil(total / limit) });
  } catch (error) { next(error); }
});

router.post('/apply', protect, async (req, res, next) => {
  let session;
  try {
    session = await mongoose.startSession();
    const code = String(req.body.code ?? '').trim().toUpperCase();
    const subtotal = Number(req.body.subtotal);
    if (!code || !Number.isFinite(subtotal) || subtotal < 0) return res.status(400).json({ message: 'Enter a coupon code and a valid order subtotal' });
    let receipt;
    await session.withTransaction(async () => {
      const now = new Date();
      const coupon = await Coupon.findOne({ code, active: true, startsAt: { $lte: now }, expiresAt: { $gte: now } }).session(session);
      if (!coupon) throw Object.assign(new Error('Coupon is unavailable or outside its validity period'), { status: 400 });
      const { discount, total } = calculateDiscount(coupon, subtotal);
      const priorUses = await Redemption.countDocuments({ coupon: coupon._id, user: req.user.id }).session(session);
      if (priorUses >= coupon.perUserLimit) throw Object.assign(new Error('You have reached this coupon’s per-user limit'), { status: 409 });

      const usageFilter = { _id: coupon._id, active: true };
      if (coupon.usageLimit != null) usageFilter.usedCount = { $lt: coupon.usageLimit };
      const updated = await Coupon.findOneAndUpdate(usageFilter, { $inc: { usedCount: 1 } }, { new: true, session });
      if (!updated) throw Object.assign(new Error('Coupon usage limit has been reached'), { status: 409 });
      await Redemption.create([{ coupon: coupon._id, user: req.user.id, code, subtotal, discount }], { session });
      receipt = { code, subtotal, discount, total };
    });
    res.json(receipt);
  } catch (error) { next(error); }
  finally { if (session) await session.endSession().catch(() => {}); }
});

router.post('/', protect, admin, async (req, res, next) => {
  try {
    const data = normalizeCouponInput(req.body);
    const coupon = await Coupon.create({ ...data, createdBy: req.user.id });
    res.status(201).json(clean(coupon));
  } catch (error) { next(error); }
});

router.put('/:id', protect, admin, async (req, res, next) => {
  try {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) return res.status(404).json({ message: 'Coupon not found' });
    const data = normalizeCouponInput(req.body, coupon.toObject());
    Object.assign(coupon, data);
    await coupon.save();
    res.json(clean(coupon));
  } catch (error) { next(error); }
});

router.patch('/:id/status', protect, admin, async (req, res, next) => {
  try {
    if (typeof req.body.active !== 'boolean') return res.status(400).json({ message: 'Active status must be true or false' });
    const coupon = await Coupon.findByIdAndUpdate(req.params.id, { active: req.body.active }, { new: true, runValidators: true });
    coupon ? res.json(clean(coupon)) : res.status(404).json({ message: 'Coupon not found' });
  } catch (error) { next(error); }
});

router.delete('/:id', protect, admin, async (req, res, next) => {
  try {
    const coupon = await Coupon.findByIdAndDelete(req.params.id);
    coupon ? res.json({ message: 'Coupon deleted' }) : res.status(404).json({ message: 'Coupon not found' });
  } catch (error) { next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid coupon ID' });
    const coupon = await Coupon.findById(req.params.id);
    coupon ? res.json(clean(coupon)) : res.status(404).json({ message: 'Coupon not found' });
  } catch (error) { next(error); }
});

export default router;
