import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ['admin', 'customer'], default: 'customer' },
  walletCredits: { type: Number, default: 100, min: 0 },
}, { timestamps: true });

const couponSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true, minlength: 3, maxlength: 32, match: /^[A-Z0-9_-]+$/ },
  title: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  category: { type: String, trim: true, maxlength: 50, default: 'General' },
  discountType: { type: String, enum: ['percentage', 'fixed'], required: true },
  discountValue: { type: Number, required: true, min: 0 },
  minPurchase: { type: Number, default: 0, min: 0 },
  maxDiscount: { type: Number, default: null, min: 0 },
  startsAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  usageLimit: { type: Number, default: null, min: 1 },
  perUserLimit: { type: Number, default: 1, min: 1 },
  usedCount: { type: Number, default: 0, min: 0 },
  active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

const redemptionSchema = new mongoose.Schema({
  coupon: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon' },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  code: { type: String, required: true },
  subtotal: { type: Number, required: true, min: 0 },
  discount: { type: Number, required: true, min: 0 },
  redeemedAt: { type: Date, default: Date.now },
}, { timestamps: true });
redemptionSchema.index({ coupon: 1, user: 1, redeemedAt: -1 });

export const User = mongoose.model('User', userSchema);
export const Coupon = mongoose.model('Coupon', couponSchema);
export const Redemption = mongoose.model('Redemption', redemptionSchema);

const couponPassSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 100 },
  merchant: { type: String, required: true, trim: true, maxlength: 80 },
  code: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  expiresAt: { type: Date, default: null },
  status: { type: String, enum: ['pending', 'owned', 'listed', 'rejected'], default: 'pending', index: true },
  listingPrice: { type: Number, min: 1, max: 10000, default: null },
  reviewNote: { type: String, trim: true, maxlength: 300, default: '' },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
}, { timestamps: true });
couponPassSchema.index({ status: 1, expiresAt: 1, createdAt: -1 });

const marketplaceSaleSchema = new mongoose.Schema({
  couponPass: { type: mongoose.Schema.Types.ObjectId, ref: 'CouponPass', required: true },
  buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, required: true, min: 1 },
}, { timestamps: true });

export const CouponPass = mongoose.model('CouponPass', couponPassSchema);
export const MarketplaceSale = mongoose.model('MarketplaceSale', marketplaceSaleSchema);
