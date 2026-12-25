export interface NewUserPricingTier {
  bookingNumber: number;
  price?: number;
  discountPercent?: number;
  discountAmount?: number;
}

export interface NewUserOfferConfig {
  enabled?: boolean;
  maxBookings?: number;
  bookingLimit?: number;
  eligibleBookingCount?: number;
  newUserBookingLimit?: number;
  specialPrice?: number;
  newUserPrice?: number;
  offerPrice?: number;
  price?: number;
  discountPercent?: number;
  newUserDiscountPercent?: number;
  discountAmount?: number;
  newUserDiscountAmount?: number;
  tierPrices?: NewUserPricingTier[];
}

export interface ResolvedNewUserPricing {
  isEligible: boolean;
  bookingNumber: number;
  maxBookings: number;
  remainingEligibleBookings: number;
  unitPrice: number;
  totalPrice: number;
  baseTotalPrice: number;
  savings: number;
}

/**
 * Extracts a NewUserOfferConfig from a service/category payload, preferring
 * item-level config on `source` and falling back to `fallback` (e.g. top-level API response).
 */
export function extractNewUserOfferConfig(
  source?: any,
  fallback?: NewUserOfferConfig | null
): NewUserOfferConfig | null {
  if (source) {
    if (
      source.newUserOffer ||
      source.newUserPricing ||
      source.newUserBookingLimit != null ||
      source.newUserPrice != null ||
      source.newUserDiscountPercent != null ||
      source.newUserDiscountAmount != null
    ) {
      return (
        source.newUserOffer ||
        source.newUserPricing || {
          newUserBookingLimit: source.newUserBookingLimit,
          newUserPrice: source.newUserPrice,
          newUserDiscountPercent: source.newUserDiscountPercent,
          newUserDiscountAmount: source.newUserDiscountAmount,
        }
      );
    }
  }
  return fallback || null;
}

/**
 * Counts non-cancelled/non-failed user bookings to determine eligibility for
 * dynamic new-user booking offers.
 */
export function countUserBookings(
  bookings: Array<{ status?: string }> | undefined | null,
  backendBookingCount?: number | null
): number {
  const localCount = Array.isArray(bookings)
    ? bookings.filter(
        (b) =>
          b?.status !== 'cancelled' &&
          b?.status !== 'failed' &&
          b?.status !== 'refunded'
      ).length
    : 0;

  if (typeof backendBookingCount === 'number' && !Number.isNaN(backendBookingCount)) {
    return Math.max(localCount, Math.max(0, Math.floor(backendBookingCount)));
  }
  return localCount;
}

function applyPriceRule(
  baseUnitPrice: number,
  quantity: number,
  rule?: {
    price?: number;
    specialPrice?: number;
    newUserPrice?: number;
    offerPrice?: number;
    discountPercent?: number;
    newUserDiscountPercent?: number;
    discountAmount?: number;
    newUserDiscountAmount?: number;
  } | null
): number | null {
  if (!rule) return null;

  const explicitPrice =
    rule.specialPrice ?? rule.newUserPrice ?? rule.price ?? rule.offerPrice;
  if (typeof explicitPrice === 'number' && !Number.isNaN(explicitPrice) && explicitPrice >= 0) {
    return Math.round(explicitPrice * quantity);
  }

  const pct = rule.discountPercent ?? rule.newUserDiscountPercent;
  if (typeof pct === 'number' && !Number.isNaN(pct) && pct > 0) {
    const clampedPct = Math.min(100, Math.max(0, pct));
    return Math.max(0, Math.round(baseUnitPrice * quantity * (1 - clampedPct / 100)));
  }

  const flatOff = rule.discountAmount ?? rule.newUserDiscountAmount;
  if (typeof flatOff === 'number' && !Number.isNaN(flatOff) && flatOff > 0) {
    return Math.max(0, Math.round(baseUnitPrice * quantity - flatOff));
  }

  return null;
}

/**
 * Resolves dynamic new-user pricing based on backend/service config and the
 * user's current booking count.
 */
export function resolveNewUserPricing(
  baseUnitPrice: number,
  quantity: number,
  userBookingCount: number,
  config?: NewUserOfferConfig | null
): ResolvedNewUserPricing {
  const safeBase = Math.max(0, Number(baseUnitPrice) || 0);
  const safeQty = Math.max(1, Number(quantity) || 1);
  const safeCount = Math.max(0, Math.floor(Number(userBookingCount) || 0));
  const baseTotalPrice = Math.round(safeBase * safeQty);

  if (!config || config.enabled === false) {
    return {
      isEligible: false,
      bookingNumber: safeCount + 1,
      maxBookings: 0,
      remainingEligibleBookings: 0,
      unitPrice: safeBase,
      totalPrice: baseTotalPrice,
      baseTotalPrice,
      savings: 0,
    };
  }

  const rawLimit =
    config.maxBookings ??
    config.bookingLimit ??
    config.eligibleBookingCount ??
    config.newUserBookingLimit ??
    (Array.isArray(config.tierPrices) && config.tierPrices.length > 0
      ? Math.max(...config.tierPrices.map((t) => Number(t.bookingNumber) || 0))
      : undefined);

  const hasAnyPriceRule =
    config.specialPrice != null ||
    config.newUserPrice != null ||
    config.price != null ||
    config.offerPrice != null ||
    config.discountPercent != null ||
    config.newUserDiscountPercent != null ||
    config.discountAmount != null ||
    config.newUserDiscountAmount != null ||
    (Array.isArray(config.tierPrices) && config.tierPrices.length > 0);

  const maxBookings =
    typeof rawLimit === 'number' && !Number.isNaN(rawLimit)
      ? Math.max(0, Math.floor(rawLimit))
      : hasAnyPriceRule
        ? 1
        : 0;

  const bookingNumber = safeCount + 1;

  if (maxBookings <= 0 || safeCount >= maxBookings) {
    return {
      isEligible: false,
      bookingNumber,
      maxBookings,
      remainingEligibleBookings: 0,
      unitPrice: safeBase,
      totalPrice: baseTotalPrice,
      baseTotalPrice,
      savings: 0,
    };
  }

  const matchingTier = Array.isArray(config.tierPrices)
    ? config.tierPrices.find((t) => Number(t.bookingNumber) === bookingNumber)
    : undefined;

  const computedTotal =
    applyPriceRule(safeBase, safeQty, matchingTier) ??
    applyPriceRule(safeBase, safeQty, config);

  if (computedTotal == null) {
    return {
      isEligible: false,
      bookingNumber,
      maxBookings,
      remainingEligibleBookings: 0,
      unitPrice: safeBase,
      totalPrice: baseTotalPrice,
      baseTotalPrice,
      savings: 0,
    };
  }

  const savings = Math.max(0, baseTotalPrice - computedTotal);
  const unitPrice = Math.round(computedTotal / safeQty);

  return {
    isEligible: computedTotal !== baseTotalPrice,
    bookingNumber,
    maxBookings,
    remainingEligibleBookings: maxBookings - safeCount,
    unitPrice,
    totalPrice: computedTotal,
    baseTotalPrice,
    savings,
  };
}
