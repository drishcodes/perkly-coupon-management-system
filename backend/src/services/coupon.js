const fail = (message) => Object.assign(new Error(message), { status: 400 });

function asDate(value, endOfDay = false) {
  if (!value) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function normalizeCouponInput(input, existing = {}) {
  const value = { ...existing, ...input };
  const code = String(value.code ?? '').trim().toUpperCase();
  const title = String(value.title ?? '').trim();
  const discountType = value.discountType;
  const discountValue = Number(value.discountValue);
  const minPurchase = Number(value.minPurchase ?? 0);
  const maxDiscount = value.maxDiscount === '' || value.maxDiscount == null ? null : Number(value.maxDiscount);
  const usageLimit = value.usageLimit === '' || value.usageLimit == null ? null : Number(value.usageLimit);
  const perUserLimit = Number(value.perUserLimit ?? 1);
  const startsAt = asDate(value.startsAt);
  const expiresAt = asDate(value.expiresAt, true);

  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw fail('Coupon code must be 3–32 letters, numbers, dashes or underscores');
  if (!title || title.length > 100) throw fail('Coupon title is required and must be at most 100 characters');
  if (!['percentage', 'fixed'].includes(discountType)) throw fail('Discount type must be percentage or fixed');
  if (!Number.isFinite(discountValue) || discountValue <= 0 || (discountType === 'percentage' && discountValue > 100)) throw fail('Enter a valid discount value (percentage must be at most 100)');
  if (!Number.isFinite(minPurchase) || minPurchase < 0) throw fail('Minimum purchase cannot be negative');
  if (maxDiscount !== null && (!Number.isFinite(maxDiscount) || maxDiscount <= 0)) throw fail('Maximum discount must be greater than zero');
  if (usageLimit !== null && (!Number.isInteger(usageLimit) || usageLimit < 1)) throw fail('Usage limit must be a positive whole number');
  if (!Number.isInteger(perUserLimit) || perUserLimit < 1) throw fail('Per-user limit must be a positive whole number');
  if (!startsAt || !expiresAt || expiresAt <= startsAt) throw fail('Provide valid dates and an expiry after the start date');
  if (String(value.description ?? '').length > 500) throw fail('Description must be at most 500 characters');
  if (String(value.category ?? 'General').length > 50) throw fail('Category must be at most 50 characters');

  return {
    code, title, description: String(value.description ?? '').trim(),
    category: String(value.category ?? 'General').trim() || 'General',
    discountType, discountValue, minPurchase, maxDiscount, usageLimit,
    perUserLimit, startsAt, expiresAt, active: value.active !== false,
  };
}

export function calculateDiscount(coupon, subtotal) {
  if (!Number.isFinite(subtotal) || subtotal < 0) throw fail('Order subtotal must be a non-negative number');
  if (subtotal < coupon.minPurchase) throw fail(`Minimum purchase is $${coupon.minPurchase.toFixed(2)}`);
  let discount = coupon.discountType === 'percentage'
    ? subtotal * coupon.discountValue / 100
    : coupon.discountValue;
  if (coupon.maxDiscount != null) discount = Math.min(discount, coupon.maxDiscount);
  discount = Math.min(subtotal, Math.round(discount * 100) / 100);
  return { discount, total: Math.max(0, Math.round((subtotal - discount) * 100) / 100) };
}
