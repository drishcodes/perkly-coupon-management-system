import { Router } from 'express';
import mongoose from 'mongoose';
import { CouponPass, MarketplaceSale, User } from '../models.js';
import { protect, admin } from '../middleware/auth.js';

const router = Router();
router.use(protect);

router.get('/review-queue', admin, async (req, res, next) => {
  try {
    const submissions = await CouponPass.find({ status: 'pending', owner: { $ne: req.user.id } })
      .populate('owner', 'name email').sort({ createdAt: 1 }).limit(200).lean();
    res.json(submissions.map(({ _id, owner, title, merchant, code, description, expiresAt, createdAt }) => ({
      id: String(_id), ownerName: owner?.name || 'Member', ownerEmail: owner?.email || '',
      title, merchant, code, description, expiresAt, submittedAt: createdAt,
    })));
  } catch (error) { next(error); }
});

router.patch('/review-queue/:id', admin, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid coupon ID' });
    const decision = req.body.decision;
    const reviewNote = String(req.body.reviewNote ?? '').trim().slice(0, 300);
    if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ message: 'Choose approve or reject' });
    if (decision === 'reject' && !reviewNote) return res.status(400).json({ message: 'Add a short reason when rejecting a coupon' });
    const coupon = await CouponPass.findOneAndUpdate(
      { _id: req.params.id, status: 'pending', owner: { $ne: req.user.id } },
      { status: decision === 'approve' ? 'owned' : 'rejected', reviewNote, reviewedBy: req.user.id, reviewedAt: new Date() },
      { new: true, runValidators: true },
    );
    if (!coupon) return res.status(409).json({ message: 'This submission was already reviewed or is unavailable' });
    res.json({ id: coupon.id, status: coupon.status, reviewNote: coupon.reviewNote });
  } catch (error) { next(error); }
});

router.get('/listings', async (req, res, next) => {
  try {
    const listings = await CouponPass.find({ status: 'listed', owner: { $ne: req.user.id }, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] })
      .populate('owner', 'name').sort({ createdAt: -1 }).limit(100).lean();
    res.json(listings.map(({ _id, owner, title, merchant, description, expiresAt, listingPrice, createdAt }) => ({
      id: String(_id), sellerName: owner?.name || 'Perkly member', title, merchant, description,
      expiresAt, listingPrice, createdAt,
    })));
  } catch (error) { next(error); }
});

router.get('/wallet', async (req, res, next) => {
  try {
    const [user, coupons, sales] = await Promise.all([
      User.findById(req.user.id).select('walletCredits'),
      CouponPass.find({ owner: req.user.id }).sort({ updatedAt: -1 }).lean(),
      MarketplaceSale.find({ $or: [{ buyer: req.user.id }, { seller: req.user.id }] })
        .populate('couponPass', 'title merchant').populate('buyer seller', 'name').sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    res.json({ credits: user?.walletCredits ?? 0, coupons: coupons.map((coupon) => ({
      id: String(coupon._id), title: coupon.title, merchant: coupon.merchant, code: coupon.code,
      description: coupon.description, expiresAt: coupon.expiresAt, status: coupon.status,
      listingPrice: coupon.listingPrice, reviewNote: coupon.reviewNote, createdAt: coupon.createdAt,
    })), sales: sales.map((sale) => ({
      id: String(sale._id), title: sale.couponPass?.title || 'Coupon', merchant: sale.couponPass?.merchant || '',
      amount: sale.amount, direction: String(sale.seller?._id) === String(req.user.id) ? 'sold' : 'bought',
      otherParty: String(sale.seller?._id) === String(req.user.id) ? sale.buyer?.name : sale.seller?.name,
      createdAt: sale.createdAt,
    })) });
  } catch (error) { next(error); }
});

router.post('/wallet', async (req, res, next) => {
  try {
    const title = String(req.body.title ?? '').trim();
    const merchant = String(req.body.merchant ?? '').trim();
    const code = String(req.body.code ?? '').trim();
    const description = String(req.body.description ?? '').trim();
    const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
    if (!title || title.length > 100 || !merchant || merchant.length > 80 || !code || code.length > 100 || description.length > 300) {
      return res.status(400).json({ message: 'Enter a title, merchant, coupon code, and a description under 300 characters' });
    }
    if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date())) return res.status(400).json({ message: 'Expiry must be a future date' });
    const coupon = await CouponPass.create({ owner: req.user.id, title, merchant, code, description, expiresAt, status: req.user.role === 'admin' ? 'owned' : 'pending' });
    res.status(201).json({ id: coupon.id, title: coupon.title, merchant: coupon.merchant, status: coupon.status });
  } catch (error) { next(error); }
});

router.patch('/wallet/:id/list', async (req, res, next) => {
  try {
    const price = Number(req.body.price);
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid coupon ID' });
    if (!Number.isInteger(price) || price < 1 || price > 10000) return res.status(400).json({ message: 'Set a whole-number price from 1 to 10,000 demo credits' });
    const coupon = await CouponPass.findOneAndUpdate(
      { _id: req.params.id, owner: req.user.id, status: 'owned', $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] },
      { status: 'listed', listingPrice: price }, { new: true, runValidators: true },
    );
    if (!coupon) return res.status(409).json({ message: 'This coupon is not yours, is already listed, or has expired' });
    res.json({ id: coupon.id, status: coupon.status, listingPrice: coupon.listingPrice });
  } catch (error) { next(error); }
});

router.patch('/wallet/:id/unlist', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid coupon ID' });
    const coupon = await CouponPass.findOneAndUpdate(
      { _id: req.params.id, owner: req.user.id, status: 'listed' },
      { status: 'owned', listingPrice: null }, { new: true },
    );
    if (!coupon) return res.status(404).json({ message: 'Listed coupon not found in your wallet' });
    res.json({ id: coupon.id, status: coupon.status });
  } catch (error) { next(error); }
});

router.post('/listings/:id/buy', async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid listing ID' });
    let result;
    await session.withTransaction(async () => {
      const listing = await CouponPass.findOne({ _id: req.params.id, status: 'listed' }).session(session);
      if (!listing) throw Object.assign(new Error('This listing is no longer available'), { status: 409 });
      if (String(listing.owner) === String(req.user.id)) throw Object.assign(new Error('You cannot buy your own listing'), { status: 400 });
      const price = listing.listingPrice;
      const debited = await User.findOneAndUpdate(
        { _id: req.user.id, walletCredits: { $gte: price } }, { $inc: { walletCredits: -price } }, { new: true, session },
      );
      if (!debited) throw Object.assign(new Error('Not enough demo credits in your wallet'), { status: 409 });
      const seller = await User.findByIdAndUpdate(listing.owner, { $inc: { walletCredits: price } }, { new: true, session });
      if (!seller) throw Object.assign(new Error('Seller account is unavailable'), { status: 409 });
      const transferred = await CouponPass.findOneAndUpdate(
        { _id: listing._id, status: 'listed', owner: listing.owner },
        { owner: req.user.id, status: 'owned', listingPrice: null }, { new: true, session },
      );
      if (!transferred) throw Object.assign(new Error('This listing was just purchased by another user'), { status: 409 });
      await MarketplaceSale.create([{ couponPass: listing._id, buyer: req.user.id, seller: listing.owner, amount: price }], { session });
      result = { message: 'Coupon purchased with demo credits', credits: debited.walletCredits, coupon: { id: transferred.id, title: transferred.title, merchant: transferred.merchant, code: transferred.code } };
    });
    res.json(result);
  } catch (error) { next(error); }
  finally { await session.endSession().catch(() => {}); }
});

export default router;
