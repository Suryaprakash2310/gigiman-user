export const availabilityPath = '/booking/v2/home-helper/availability';
export const timezone = 'Asia/Kolkata';
const dayMs = 86_400_000;
const offsetMs = 330 * 60_000;

export function istDate(offset = 0, now = Date.now()) {
  return new Date(now + offsetMs + offset * dayMs).toISOString().slice(0, 10);
}

export function calendarDate(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function calendarKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

export function istTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString('en-IN', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

export function regionSlug(value?: string) {
  const region = value?.trim().toLowerCase() || '';
  if (/trichy|tiruchy|tiruchirappalli|tiruchirapalli/.test(region)) return 'trichy';
  if (/thanjavur|tanjore/.test(region)) return 'thanjavur';
  if (/coimbatore|kovai/.test(region)) return 'coimbatore';
  if (/chennai|madras/.test(region)) return 'chennai';
  if (/madurai/.test(region)) return 'madurai';
  return region === 'all' ? '' : region;
}

export function bookingFlow(value: unknown) {
  return value === 'home_helper_v2' || value === 'legacy' ? value : undefined;
}

export type AvailabilityQuery = {
  region: string;
  serviceCategoryId: string;
  date: string;
  mode: 'instant' | 'scheduled';
};

export type Slot = { serviceStartsAt: string; availableCount: number };

export function selectedAvailableSlot(slots: Slot[], start?: string) {
  return slots.find(slot => slot.serviceStartsAt === start && slot.availableCount > 0);
}

export function availabilityError(error: unknown) {
  if ((error as { isRegionBlocked?: boolean })?.isRegionBlocked && error instanceof Error && error.message) {
    return error.message;
  }
  return (error as { code?: string })?.code === 'ERR_NETWORK'
    ? 'Check your internet connection and try again.'
    : 'Availability is temporarily unavailable. Please try again.';
}

type ApiError = { response?: { status: number; data?: { message?: string; code?: string } } };

export function homeHelperCheckoutUnavailable(error: unknown) {
  return (error as ApiError)?.response?.data?.code === 'HOME_HELPER_UNAVAILABLE' || v2CheckoutDisabled(error);
}

export function v2CheckoutDisabled(error: unknown) {
  const response = (error as ApiError)?.response;
  return response?.status === 409 && response.data?.code === 'V2_CHECKOUT_DISABLED';
}

export function staleSlotResponse(error: unknown) {
  const response = (error as ApiError)?.response;
  const message = response?.data?.message;
  return (response?.status === 409 && (
    message === 'No available Home Helper capacity' || message === 'Provider eligibility changed' ||
    message === 'Home Helper operating hours changed or the selected time is outside opening hours'
  )) || (response?.status === 400 && ['Invalid start time or minimum notice', 'Service date is outside the booking window for this mode'].includes(message || ''));
}

export function checkoutInputError(error: unknown) {
  const response = (error as ApiError)?.response;
  if (response?.status !== 400 || typeof response.data?.message !== 'string') return;
  const message = response.data.message;
  if (/^(Invalid or inactive coupon code|Coupon is expired|Coupon usage limit|You have already redeemed this coupon|Minimum order value|Service is not available in (?:your )?region)/.test(message)) {
    return message;
  }
}

export type CapacityStatus = {
  paymentState: string;
  holdExpiresAt?: string | null;
  fulfillmentState: string;
  cancellationState?: string | null;
  refundState?: string | null;
  serviceStartsAt?: string | null;
  serviceEndsAt?: string | null;
  expectedAmountPaise?: number;
  currency?: string;
};

const serviceTime = (timestamp?: string | null) => {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return;
  return new Date(timestamp).toLocaleString('en-IN', {
    timeZone: timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
  }) + ' IST';
};

export function checkoutTerms(status?: CapacityStatus) {
  const amountPaise = status?.expectedAmountPaise;
  return {
    start: serviceTime(status?.serviceStartsAt),
    end: serviceTime(status?.serviceEndsAt),
    amount: status?.currency === 'INR' && typeof amountPaise === 'number' &&
      Number.isSafeInteger(amountPaise) && amountPaise > 0
      ? '₹' + (amountPaise / 100).toFixed(2) : undefined,
  };
}

export function checkoutStatus(status?: CapacityStatus, hasEvidence = false, assignmentStatus?: string) {
  if (status?.refundState === 'PROCESSED') return 'Refund processed';
  if (status?.refundState === 'FAILED_REVIEW') return 'Refund requires support review';
  if (status?.paymentState === 'CAPTURED_UNALLOCATED' && status.refundState) {
    return 'Payment received. No provider was assigned. Refund pending.';
  }
  if (status?.refundState) return 'Refund pending';
  if (status?.cancellationState === 'REQUESTED') return 'Cancellation requested. Payment is being checked.';
  if (status?.cancellationState === 'CANCELLED') return 'Booking cancelled';
  switch (status?.paymentState) {
    case 'READY': return 'Checkout reserved. Payment pending.';
    case 'ORDERED': return hasEvidence ? 'Payment verification pending' : 'Payment pending. Check status before paying again.';
    case 'CONFIRMED':
      if (assignmentStatus === 'FAILED') return 'Payment confirmed. Support is reviewing your provider assignment.';
      if (assignmentStatus === 'ASSIGNED') return 'Payment confirmed. Provider assigned.';
      if (status.fulfillmentState === 'PENDING' || ['SCHEDULED', 'SEARCHING', 'OFFERED'].includes(assignmentStatus || '')) {
        const startsAt = Date.parse(status.serviceStartsAt || '');
        return Number.isFinite(startsAt) && startsAt < Date.now()
          ? 'Payment confirmed. Provider assignment is taking longer than expected.'
          : 'Payment confirmed. Provider assignment pending.';
      }
      return 'Payment confirmed';
    case 'ABANDONED': return 'Unpaid reservation released';
    case 'ORDER_CREATING':
    case 'ORDER_UNCERTAIN': return 'Payment verification pending';
    case 'CAPTURED_UNALLOCATED': return 'Payment received. Booking requires support review.';
    default: return 'Payment or checkout status is being checked';
  }
}

export function canPay(status?: CapacityStatus) {
  return !status?.cancellationState && !status?.refundState &&
    (!status?.holdExpiresAt || Date.parse(status.holdExpiresAt) > Date.now()) &&
    (status?.paymentState === 'READY' || status?.paymentState === 'ORDERED');
}

export function isResolved(status?: CapacityStatus) {
  if (status?.refundState) return status.refundState === 'PROCESSED';
  if (status?.cancellationState === 'REQUESTED') return false;
  return status?.paymentState === 'CONFIRMED' || status?.paymentState === 'ABANDONED';
}

export type PaymentEvidence = {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
};

export function readPaymentMessage(raw: string, orderId: string): PaymentEvidence | 'dismissed' | undefined {
  if (typeof raw !== 'string' || raw.length > 8192) return;
  try {
    const data = JSON.parse(raw);
    if (data?.success === false && typeof data.reason === 'string') return 'dismissed';
    if (data?.success === true && data.razorpay_order_id === orderId &&
      typeof data.razorpay_payment_id === 'string' && /^pay_[A-Za-z0-9]+$/.test(data.razorpay_payment_id) &&
      typeof data.razorpay_signature === 'string' && /^[a-f0-9]{64}$/i.test(data.razorpay_signature)) {
      return {
        razorpayOrderId: orderId, razorpayPaymentId: data.razorpay_payment_id,
        razorpaySignature: data.razorpay_signature,
      };
    }
  } catch {
    // Ignore malformed WebView messages.
  }
}
