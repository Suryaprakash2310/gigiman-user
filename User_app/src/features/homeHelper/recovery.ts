import type { BookingItem } from '../../context/BookingContext';

export const bookingIdFromSignal = (payload: any) => {
  const id = typeof payload === 'string' ? payload :
    payload?.bookingId || payload?.booking?._id || payload?.data?.bookingId || payload?._id || payload?.id;
  return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id) ? id : undefined;
};

export function mergeCapacityDetails(previous: BookingItem, details: BookingItem): BookingItem {
  return {
    ...details,
    isScheduled: previous.isScheduled || details.isScheduled,
    createdAt: details.createdAt ?? previous.createdAt,
    dateLabel: details.dateLabel || previous.dateLabel,
    timeLabel: details.timeLabel || previous.timeLabel,
  };
}

export function needsRecovery(booking: BookingItem) {
  const status = booking.capacityCheckout;
  if (!status) return false;
  if (status.refundState) return status.refundState !== 'PROCESSED';
  if (status.cancellationState === 'REQUESTED') return true;
  if (status.paymentState === 'CAPTURED_UNALLOCATED') return true;
  return !['completed', 'cancelled'].includes(booking.status) &&
    status.cancellationState !== 'CANCELLED' && status.paymentState !== 'ABANDONED';
}

export function shouldPollBooking(booking: BookingItem, now = Date.now()) {
  if (!needsRecovery(booking)) return false;
  const status = booking.capacityCheckout!;
  const startsAt = Date.parse(status.serviceStartsAt || '');
  return status.paymentState !== 'CONFIRMED' || Boolean(status.cancellationState || status.refundState) ||
    !Number.isFinite(startsAt) || startsAt - now <= 30 * 60_000;
}

export function createBookingRecovery(
  read: (id: string, signal: AbortSignal) => Promise<BookingItem>,
  apply: (booking: BookingItem) => void,
) {
  const controller = new AbortController();
  const pending = new Map<string, Promise<BookingItem | undefined>>();
  const latest = new Map<string, { booking: BookingItem; at: number }>();
  const signals = new Map<string, ReturnType<typeof setTimeout>>();
  const queue: (() => void)[] = [];
  let running = 0;

  function drain() {
    while (running < 3 && queue.length) queue.shift()?.();
  }

  const recovery = {
    latest: (id: string) => latest.get(id)?.booking,
    refresh(id: string, force = false) {
      if (controller.signal.aborted) return Promise.resolve(undefined);
      const existing = pending.get(id);
      if (existing) return existing;
      const cached = latest.get(id);
      if (!force && cached && Date.now() - cached.at < 2_000) return Promise.resolve(cached.booking);
      const request = new Promise<BookingItem | undefined>(resolve => {
        queue.push(async () => {
          if (controller.signal.aborted) {
            resolve(undefined);
            return;
          }
          running++;
          try {
            const booking = await read(id, controller.signal);
            if (controller.signal.aborted || booking._id !== id) return resolve(undefined);
            latest.set(id, { booking, at: Date.now() });
            apply(booking);
            resolve(booking);
          } catch {
            resolve(undefined);
          } finally {
            running--;
            pending.delete(id);
            drain();
          }
        });
      });
      pending.set(id, request);
      drain();
      return request;
    },
    signal(id: string) {
      if (controller.signal.aborted || signals.has(id)) return;
      signals.set(id, setTimeout(async () => {
        await pending.get(id);
        signals.delete(id);
        void recovery.refresh(id, true);
      }, 500));
    },
    dispose() {
      controller.abort();
      signals.forEach(clearTimeout);
      signals.clear();
      queue.splice(0).forEach(start => start());
      pending.clear();
      latest.clear();
    },
  };
  return recovery;
}
