import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDiscount, normalizeCouponInput } from '../src/services/coupon.js';

const valid = {
  code: 'summer_15', title: 'Summer saving', description: '', category: 'Seasonal',
  discountType: 'percentage', discountValue: 15, minPurchase: 0, maxDiscount: null,
  usageLimit: null, perUserLimit: 1, startsAt: '2026-01-01', expiresAt: '2026-12-31', active: true,
};

test('normalizes codes and makes date-only expiry valid through the selected day', () => {
  const coupon = normalizeCouponInput(valid);
  assert.equal(coupon.code, 'SUMMER_15');
  assert.equal(coupon.expiresAt.toISOString(), '2026-12-31T23:59:59.999Z');
});

test('calculates percentage discounts and caps them at maxDiscount', () => {
  const coupon = normalizeCouponInput({ ...valid, maxDiscount: 20 });
  assert.deepEqual(calculateDiscount(coupon, 200), { discount: 20, total: 180 });
});

test('calculates fixed discounts and never discounts more than the subtotal', () => {
  const coupon = normalizeCouponInput({ ...valid, discountType: 'fixed', discountValue: 30 });
  assert.deepEqual(calculateDiscount(coupon, 10), { discount: 10, total: 0 });
});

test('rejects a subtotal below the minimum purchase amount', () => {
  const coupon = normalizeCouponInput({ ...valid, minPurchase: 50 });
  assert.throws(() => calculateDiscount(coupon, 49.99), /Minimum purchase/);
});

test('rejects percentages above 100 and invalid usage limits', () => {
  assert.throws(() => normalizeCouponInput({ ...valid, discountValue: 101 }), /at most 100/);
  assert.throws(() => normalizeCouponInput({ ...valid, usageLimit: 1.5 }), /positive whole number/);
});

test('rejects expiration dates before the start date', () => {
  assert.throws(() => normalizeCouponInput({ ...valid, startsAt: '2026-12-01', expiresAt: '2026-11-30' }), /expiry after/);
});

test('rejects unsafe coupon codes and malformed dates', () => {
  assert.throws(() => normalizeCouponInput({ ...valid, code: 'SUMMER %' }), /Coupon code/);
  assert.throws(() => normalizeCouponInput({ ...valid, expiresAt: 'not-a-date' }), /valid dates/);
});
