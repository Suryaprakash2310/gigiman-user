import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Attempt, CartSelectionChanged, CheckoutBooking, CheckoutSelection, Order, reconcileCheckout, reserveCheckout } from './checkout';
import { cancelCheckout, cartPackageStillPresent, checkoutTransport, createOrder } from './api';
import { canPay, checkoutInputError, isResolved, PaymentEvidence, staleSlotResponse, homeHelperCheckoutUnavailable } from './contract';

const locks = new Map<string, Promise<void>>();
const allowCheckout = () => true;

type Snapshot = {
  owner: string;
  attempt?: Attempt;
  booking?: CheckoutBooking;
  error?: string;
  storageBlocked?: boolean;
};

export function useHomeHelperCheckout(
  owner: string | undefined, token: string | null | undefined, active: boolean, refreshSlots: () => void,
  canStartCheckout = allowCheckout,
) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busyOwner, setBusyOwner] = useState<string>();
  const session = useRef(owner);
  session.current = owner;
  const transport = useMemo(() => owner ? checkoutTransport(owner, token || undefined) : undefined, [owner, token]);

  const run = useCallback(async (
    action: 'recover' | 'start' | 'pay' | 'verify' | 'cancel' | 'acknowledge',
    selection?: CheckoutSelection,
    evidence?: PaymentEvidence,
  ): Promise<{ order: Order; booking: CheckoutBooking } | undefined> => {
    if (!owner || !token || !transport || session.current !== owner) return;
    let existing = locks.get(owner);
    while (existing) {
      if (action !== 'recover' && action !== 'verify') return;
      await existing;
      if (session.current !== owner) return;
      existing = locks.get(owner);
    }
    let unlock!: () => void;
    const lock = new Promise<void>(resolve => { unlock = resolve; });
    locks.set(owner, lock);
    setBusyOwner(owner);
    let attempt: Attempt | undefined;
    let booking: CheckoutBooking | undefined;
    try {
      attempt = await transport.read();
      if (session.current !== owner) return;
      const hadAttempt = Boolean(attempt);
      if (action === 'start' && !hadAttempt && !canStartCheckout()) return;
      if (action === 'verify') {
        if (!attempt || !evidence || attempt.orderId !== evidence.razorpayOrderId || attempt.evidence) return;
        attempt = { ...attempt, evidence };
        await transport.write(attempt);
      }
      attempt = await reserveCheckout(
        transport,
        () => globalThis.crypto?.randomUUID?.() ??
          [Date.now().toString(36), ...Array.from({ length: 4 }, () => Math.random().toString(36).slice(2))].join('-'),
        action === 'start' ? selection : undefined,
      );
      if (session.current !== owner) return;
      if (!attempt?.bookingId) {
        setSnapshot({ owner });
        return;
      }
      booking = await reconcileCheckout(transport, attempt, action === 'verify' ? evidence : undefined,
        () => session.current === owner);
      if (session.current !== owner) return;
      if (action === 'acknowledge' && isResolved(booking.capacityCheckout)) {
        if (attempt.cartLineId && booking.capacityCheckout.paymentState === 'CONFIRMED' &&
          booking.capacityCheckout.refundState !== 'PROCESSED') {
          // Keep the paid cart selection protected until its original line is removed.
          if (await cartPackageStillPresent(attempt, token)) {
            setSnapshot({ owner, attempt, booking, error: 'Remove the booked package from your cart before starting another checkout.' });
            return;
          }
        }
        await transport.clear();
        setSnapshot({ owner });
        return;
      }
      if (action === 'cancel' && !booking.capacityCheckout.cancellationState && !booking.capacityCheckout.refundState) {
        await cancelCheckout(attempt.bookingId, token);
        booking = await transport.details(attempt.bookingId);
      }
      if ((action === 'pay' || (action === 'start' && !hadAttempt)) &&
        canPay(booking.capacityCheckout) && !['paid', 'completed'].includes(booking.paymentStatus || '') && !attempt.evidence) {
        const order = await createOrder(attempt.bookingId, token);
        if (attempt.orderId && attempt.orderId !== order.orderId) throw new Error('Payment order has changed');
        attempt = { ...attempt, orderId: order.orderId, orderAmountPaise: order.amount };
        await transport.write(attempt);
        if (session.current !== owner) return;
        setSnapshot({ owner, attempt, booking });
        return { order, booking };
      }
      setSnapshot({ owner, attempt, booking });
    } catch (error) {
      if (session.current !== owner) return;
      const statusCode = (error as { response?: { status?: number } })?.response?.status;
      if (statusCode === 404 && attempt?.bookingId && !attempt?.evidence) {
        await transport.clear().catch(() => {});
        if (session.current !== owner) return;
        setSnapshot({ owner });
        return;
      }
      if (attempt?.bookingId && ['start', 'pay', 'cancel'].includes(action)) {
        const id = attempt.bookingId;
        booking = await transport.details(id).catch(() => booking);
        if (session.current !== owner) return;
      }
      const stale = staleSlotResponse(error);
      if (stale) refreshSlots();
      let storageReadable = true;
      const saved = await transport.read().catch(() => { storageReadable = false; return attempt; });
      const unavailableMessage = storageReadable && saved
        ? 'Home Helper checkout is temporarily unavailable. Your attempt is saved. Check status again before starting another booking.'
        : 'Home Helper checkout is temporarily unavailable. Check status again before starting another booking.';
      setSnapshot(previous => ({
        owner, attempt: saved, storageBlocked: !storageReadable,
        booking: booking ?? (previous?.owner === owner && previous.booking?._id === saved?.bookingId ? previous.booking : undefined),
        error: homeHelperCheckoutUnavailable(error) ? unavailableMessage :
          stale ? 'This time is no longer available. Select another time.' :
          !saved && checkoutInputError(error) ? checkoutInputError(error) :
          error instanceof CartSelectionChanged ? (saved ? 'Restore the original Home Helper package in your cart to recover this checkout.' : error.message) :
          (error as { code?: string })?.code === 'ERR_NETWORK' ? 'Check your internet connection, then check checkout status before trying again.' :
          storageReadable ? 'We could not confirm checkout status. Check again before starting another booking.' :
          'We could not read your saved checkout. Check again before starting another booking.',
      }));
    } finally {
      locks.delete(owner);
      unlock();
      setBusyOwner(undefined);
    }
  }, [owner, token, transport, refreshSlots, canStartCheckout]);

  const needsRecovery = snapshot?.owner === owner && Boolean(snapshot?.attempt || snapshot?.storageBlocked);
  useEffect(() => {
    if (active && owner) void run('recover');
  }, [active, owner, run]);

  useEffect(() => {
    if (!active || !owner || !needsRecovery) return;
    const interval = setInterval(() => {
      if (!locks.has(owner)) void run('recover');
    }, 30_000);
    return () => clearInterval(interval);
  }, [active, owner, run, needsRecovery]);

  const current = snapshot?.owner === owner ? snapshot : undefined;
  return { ...current, busy: busyOwner === owner && Boolean(owner), ready: (Boolean(current) && !current?.storageBlocked) || !owner, run };
}
