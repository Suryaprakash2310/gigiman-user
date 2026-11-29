import type { AvailabilityQuery, CapacityStatus, PaymentEvidence } from './contract';
import { checkoutInputError, staleSlotResponse, v2CheckoutDisabled } from './contract';

export type CheckoutRequest = {
  paymentType: 'FULL';
  address: string;
  coordinates?: [number, number];
  addressTitle?: string;
  addressDetails?: Record<string, string>;
  couponCode?: string;
  serviceCategoryName?: string;
  domainServiceId?: string;
  scheduleDateTime?: string;
  serviceStartsAt?: string;
};

export type CheckoutSelection = {
  query: AvailabilityQuery;
  request: CheckoutRequest;
  cartLineId?: string;
};

export type Attempt = CheckoutSelection & {
  key: string;
  bookingId?: string;
  orderId?: string;
  orderAmountPaise?: number;
  evidence?: PaymentEvidence;
};

export type CheckoutBooking = {
  _id: string;
  bookingCode?: string;
  totalPrice: number;
  advanceAmount?: number;
  serviceCategoryName: string;
  capacityCheckout: CapacityStatus;
};

export type Order = { keyId: string; orderId: string; amount: number; currency: 'INR' };

export const attemptStorageKey = (owner: string) => 'gg_home_helper_checkout_v1_' + owner;

export function checkoutRequest(
  input: Pick<CheckoutRequest, 'address' | 'coordinates' | 'addressTitle' | 'addressDetails' | 'couponCode'>,
  mode: AvailabilityQuery['mode'], start: string, serviceCategoryName?: string, domainServiceId?: string,
): CheckoutRequest {
  return {
    ...input,
    ...(serviceCategoryName ? { serviceCategoryName } : { domainServiceId }),
    paymentType: 'FULL',
    ...(mode === 'instant' ? { serviceStartsAt: start } : { scheduleDateTime: start }),
  };
}

export class CartSelectionChanged extends Error {}

export type CheckoutTransport = {
  read: () => Promise<Attempt | undefined>;
  write: (attempt: Attempt) => Promise<void>;
  clear: () => Promise<void>;
  reserve: (attempt: Attempt, retry: boolean) => Promise<string>;
  details: (id: string) => Promise<CheckoutBooking>;
  verify: (id: string, evidence: PaymentEvidence) => Promise<void>;
};

export async function reserveCheckout(
  transport: CheckoutTransport, createKey: () => string, selection?: CheckoutSelection,
) {
  let attempt = await transport.read();
  const retry = Boolean(attempt);
  if (attempt?.bookingId || (!attempt && !selection)) return attempt;
  if (!attempt && selection) {
    attempt = { ...selection, key: createKey() };
    await transport.write(attempt);
  }
  if (!attempt) return;
  try {
    attempt = { ...attempt, bookingId: await transport.reserve(attempt, retry) };
  } catch (error) {
    if (!v2CheckoutDisabled(error) &&
      (staleSlotResponse(error) || (!retry && (error instanceof CartSelectionChanged || checkoutInputError(error))))) {
      await transport.clear();
    }
    throw error;
  }
  await transport.write(attempt);
  return attempt;
}

export async function reconcileCheckout(transport: CheckoutTransport, attempt: Attempt) {
  if (!attempt.bookingId) throw new Error('Reservation is still being checked');
  let booking = await transport.details(attempt.bookingId);
  if (attempt.evidence && ['ORDERED', 'ORDER_UNCERTAIN', 'ORDER_CREATING'].includes(booking.capacityCheckout.paymentState)) {
    try {
      await transport.verify(attempt.bookingId, attempt.evidence);
    } catch {
      // The response can be lost after verification. Only details establish the outcome.
    }
    booking = await transport.details(attempt.bookingId);
  }
  return booking;
}
