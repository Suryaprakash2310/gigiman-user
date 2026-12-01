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
  serviceCategoryId?: string;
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
  assignmentStatus?: string;
  paymentStatus?: string;
};

export function confirmedCheckout(attempt?: Attempt, booking?: CheckoutBooking) {
  if (!booking || attempt?.bookingId !== booking._id) return;
  const status = booking.capacityCheckout;
  if (status.paymentState === 'CONFIRMED' && !status.cancellationState && !status.refundState) return booking;
}

export function takeConfirmedCheckout(handled: { current?: string }, attempt?: Attempt, booking?: CheckoutBooking) {
  const confirmed = confirmedCheckout(attempt, booking);
  if (!confirmed || handled.current === confirmed._id) return;
  handled.current = confirmed._id;
  return confirmed;
}

export function checkoutBookingTab(status: string) {
  if (status === 'scheduled') return 'upcoming';
  if (status === 'manual_assign') return 'manualAssignment';
  if (status === 'completed' || status === 'cancelled') return 'history';
  return 'ongoing';
}

export type Order = { keyId: string; orderId: string; amount: number; currency: 'INR' };

export const attemptStorageKey = (owner: string) => 'gg_home_helper_checkout_v1_' + owner;

export function checkoutRequest(
  input: Pick<CheckoutRequest, 'address' | 'coordinates' | 'addressTitle' | 'addressDetails' | 'couponCode'>,
  mode: AvailabilityQuery['mode'], start: string, serviceCategoryName?: string, domainServiceId?: string, serviceCategoryId?: string,
): CheckoutRequest {
  return {
    ...input,
    ...(serviceCategoryName ? { serviceCategoryName } : { domainServiceId }),
    ...(serviceCategoryId && { serviceCategoryId }),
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

export async function reconcileCheckout(
  transport: CheckoutTransport, attempt: Attempt, submittedEvidence?: PaymentEvidence,
  sessionActive = () => true,
) {
  if (!attempt.bookingId) throw new Error('Reservation is still being checked');
  const id = attempt.bookingId;
  if (!submittedEvidence) return transport.details(id);

  const booking = await transport.details(id).catch(() => undefined);
  if (!sessionActive()) throw new Error('Checkout session is unavailable');
  if (booking && !['ORDERED', 'ORDER_UNCERTAIN', 'ORDER_CREATING'].includes(booking.capacityCheckout.paymentState)) {
    return booking;
  }
  try {
    await transport.verify(id, submittedEvidence);
  } catch {
    // Reconciliation can finish even if the verification response was lost.
  }
  return transport.details(id);
}
