import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import messaging from '@react-native-firebase/messaging';
import { BookingAPI } from '@/src/api/booking.api';
import type { BookingItem } from '@/src/context/BookingContext';
import { socket } from '@/src/socket/socket';
import { mapBookingToBookingItem } from '@/src/utils/mapBooking';
import { checkoutTransport } from './api';
import { bookingIdFromSignal, createBookingRecovery, needsRecovery, shouldPollBooking } from './recovery';

const bookingEvents = [
  'booking-updated', 'booking-status-update', 'booking-status-updated', 'booking-started',
  'booking-cancelled', 'user-cancel-booking', 'payment-success', 'service-proposed', 'service-approved',
];

export function useBookingRecovery(
  owner: string | undefined, token: string | null | undefined,
  applyDetails: (booking: BookingItem, authoritative: boolean) => void,
  applyLists: (items: BookingItem[], complete: boolean) => void,
) {
  const session = useRef<ReturnType<typeof createBookingRecovery> | null>(null);
  const listRefresh = useRef<() => Promise<void>>(async () => {});
  const watched = useRef(new Map<string, number>());
  const refreshBooking = useCallback((id: string, force = false) =>
    session.current?.refresh(id, force) ?? Promise.resolve(undefined), []);
  const signalBooking = useCallback((id: string) => session.current?.signal(id), []);
  const refreshBookings = useCallback(() => listRefresh.current(), []);
  const allowLegacyEvent = useCallback((id: string) => {
    const booking = session.current?.latest(id);
    return Boolean(booking && !booking.capacityCheckout);
  }, []);
  const watchBooking = useCallback((id: string) => {
    const counts = watched.current;
    counts.set(id, (counts.get(id) || 0) + 1);
    void refreshBooking(id);
    return () => {
      const count = counts.get(id) || 0;
      if (count <= 1) counts.delete(id);
      else counts.set(id, count - 1);
    };
  }, [refreshBooking]);

  useEffect(() => {
    if (!owner || !token) return;
    const controller = new AbortController();
    const config = {
      inlineServerErrors: true, signal: controller.signal, headers: { Authorization: `Bearer ${token}` },
    };
    const key = 'gg_booking_recovery_' + owner;
    const tracked = new Set<string>();
    const unclassified = new Set<string>();
    const storedIds = AsyncStorage.getItem(key).then(value => {
      const ids = JSON.parse(value || '[]');
      if (!controller.signal.aborted && Array.isArray(ids)) {
        ids.forEach(id => { if (bookingIdFromSignal(id)) tracked.add(id); });
      }
    }).catch(() => {});
    const recovery = createBookingRecovery(async (id, signal) =>
      mapBookingToBookingItem(await BookingAPI.getBookingDetails(id, { ...config, signal })),
    booking => {
      unclassified.delete(booking._id);
      applyDetails(booking, true);
      if (!booking.capacityCheckout) return;
      void storedIds.then(() => {
        if (controller.signal.aborted) return;
        const retain = needsRecovery(booking) || booking.status === 'cancelled' ||
          booking.capacityCheckout?.paymentState === 'ABANDONED';
        if (retain === tracked.has(booking._id)) return;
        if (retain) tracked.add(booking._id);
        else tracked.delete(booking._id);
        void AsyncStorage.setItem(key, JSON.stringify([...tracked])).catch(() => {});
      });
    });
    session.current = recovery;

    let pendingList: Promise<void> | undefined;
    let lastList = -Infinity;
    const refreshAll = () => {
      if (pendingList) return pendingList;
      if (controller.signal.aborted || Date.now() - lastList < 2_000) return Promise.resolve();
      lastList = Date.now();
      pendingList = (async () => {
        await storedIds;
        if (controller.signal.aborted) return;
        const ids = new Set([...tracked, ...watched.current.keys()]);
        ids.forEach(id => { void recovery.refresh(id); });
        const [active, scheduled, attempt] = await Promise.allSettled([
          BookingAPI.getActiveBookings(config),
          BookingAPI.getScheduledBookings(config),
          checkoutTransport(owner).read(),
        ]);
        if (controller.signal.aborted) return;
        if (attempt.status === 'fulfilled' && attempt.value?.bookingId) ids.add(attempt.value.bookingId);
        const listed = new Map<string, BookingItem>();
        for (const result of [active, scheduled]) {
          if (result.status !== 'fulfilled') continue;
          for (const raw of result.value) {
            if (!raw?._id) continue;
            const item = mapBookingToBookingItem(raw);
            listed.set(item._id, item);
            const known = recovery.latest(item._id);
            if (!known) unclassified.add(item._id);
            if (!known || known.capacityCheckout) ids.add(item._id);
          }
        }
        const readIds = [...ids];
        const details = await Promise.all(readIds.map(id => recovery.refresh(id)));
        if (controller.signal.aborted) return;
        const confirmed = new Map(readIds.map((id, index) => [id, details[index]]));
        watched.current.forEach((_, id) => {
          const detail = recovery.latest(id);
          if (detail && !listed.has(id)) listed.set(id, detail);
        });
        applyLists([...listed.values()].map(item => {
          const detail = confirmed.get(item._id) ?? recovery.latest(item._id);
          // List responses can contain a raw start OTP. Capacity OTPs come exclusively from details.
          return { ...item, otp: detail && !detail.capacityCheckout ? item.otp : undefined };
        }), active.status === 'fulfilled' && scheduled.status === 'fulfilled');
      })().catch(() => {}).finally(() => { pendingList = undefined; });
      return pendingList;
    };
    listRefresh.current = refreshAll;

    const hint = (payload: unknown) => {
      const id = bookingIdFromSignal(payload);
      if (id && !controller.signal.aborted) recovery.signal(id);
    };
    const push = (message: { data?: Record<string, unknown> } | null) => hint(message?.data);
    const reconnect = () => { void refreshAll(); };
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') reconnect();
    });
    socket.on('connect', reconnect);
    bookingEvents.forEach(event => socket.on(event, hint));
    const unsubscribe = Platform.OS === 'web' ? [] : [
      messaging().onMessage(push), messaging().onNotificationOpenedApp(push),
    ];
    if (Platform.OS !== 'web') void messaging().getInitialNotification().then(push).catch(() => {});

    const interval = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      const ids = new Set([...tracked, ...unclassified, ...watched.current.keys()]);
      ids.forEach(id => {
        const booking = recovery.latest(id);
        if (!booking || (watched.current.has(id) && needsRecovery(booking)) ||
          shouldPollBooking(booking) || ['searching', 'manual_assign'].includes(booking.status)) {
          void recovery.refresh(id);
        }
      });
    }, 12_000);
    reconnect();
    return () => {
      controller.abort();
      recovery.dispose();
      session.current = null;
      listRefresh.current = async () => {};
      clearInterval(interval);
      appState.remove();
      socket.off('connect', reconnect);
      bookingEvents.forEach(event => socket.off(event, hint));
      unsubscribe.forEach(remove => remove());
    };
  }, [owner, token, applyDetails, applyLists]);

  return { refreshBooking, refreshBookings, watchBooking, allowLegacyEvent, signalBooking };
}
