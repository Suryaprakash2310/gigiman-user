import type { AxiosRequestConfig } from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/src/api/client';
import { CartAPI, CartItem } from '@/src/api/cart.api';
import { Attempt, attemptStorageKey, CartSelectionChanged, CheckoutBooking, CheckoutTransport, Order } from './checkout';

function checkoutAuth(token: string) {
  return { inlineServerErrors: true, headers: { Authorization: `Bearer ${token}` } };
}

export function scopedCart(items: CartItem[], domain?: string) {
  return items.filter(item => !domain || (item.domainService?._id || item.domainService) === domain);
}

export async function getCheckoutBooking(id: string, config?: AxiosRequestConfig): Promise<CheckoutBooking> {
  const { data } = await api.get('/booking/' + id, { inlineServerErrors: true, ...config });
  const booking = data?.booking;
  if (!data?.success || booking?._id !== id || !booking?.capacityCheckout ||
    !Number.isFinite(booking.totalPrice)) throw new Error('Could not confirm checkout status');
  return booking;
}

export async function getResumeBookingScreen(id: string): Promise<'BookingDetails' | 'Searching'> {
  try {
    const { data } = await api.get('/booking/' + id, { inlineServerErrors: true });
    if (data?.success && data.booking?._id === id && !data.booking.capacityCheckout) return 'Searching';
  } catch {
    // Booking details can retry safely without subscribing to legacy assignment.
  }
  return 'BookingDetails';
}

export function checkoutTransport(owner: string, token?: string): CheckoutTransport {
  const config = token ? checkoutAuth(token) : undefined;
  const key = attemptStorageKey(owner);
  return {
    async read() {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) return;
      const attempt = JSON.parse(raw) as Attempt;
      if (!attempt?.key || !attempt.query?.serviceCategoryId || !attempt.request) {
        throw new Error('Could not read saved checkout');
      }
      return attempt;
    },
    write: attempt => AsyncStorage.setItem(key, JSON.stringify(attempt)),
    clear: () => AsyncStorage.removeItem(key),
    async reserve(attempt, retry) {
      if (!config) throw new Error('Checkout session is unavailable');
      if (!attempt.request.serviceCategoryName && (!retry || !attempt.request.serviceCategoryId)) {
        const { success, cart } = await CartAPI.getCart(config);
        const items = scopedCart(cart?.items || [], attempt.request.domainServiceId);
        if (!success || !Array.isArray(cart?.items)) throw new Error('Could not check the original cart');
        if (items.length !== 1 ||
          items[0].quantity !== 1 || items[0].serviceCategoryId !== attempt.query.serviceCategoryId) {
          throw new CartSelectionChanged('The Home Helper package in your cart has changed.');
        }
      }
      const path = attempt.query.mode === 'instant' ? '/booking/auto-assign' : '/booking/schedule';
      const { data } = await api.post(path, attempt.request, { ...config, headers: { ...config.headers, 'Idempotency-Key': attempt.key } });
      if (!data?.success || typeof data.bookingId !== 'string' || !/^[a-f0-9]{24}$/i.test(data.bookingId)) {
        throw new Error('Checkout status could not be confirmed');
      }
      return data.bookingId;
    },
    details: id => getCheckoutBooking(id, config),
    async verify(id, evidence) {
      await api.post('/booking/payment/success', { bookingId: id, paymentMethod: 'RAZORPAY', ...evidence }, config);
    },
  };
}

export async function createOrder(id: string, token: string): Promise<Order> {
  const { data } = await api.post('/booking/createorder/' + id, { paymentType: 'FULL' }, checkoutAuth(token));
  if (!data?.success || typeof data.keyId !== 'string' || !/^rzp_(test|live)_[a-z0-9]+$/i.test(data.keyId) ||
    typeof data.orderId !== 'string' || !/^order_[a-z0-9]+$/i.test(data.orderId) ||
    !Number.isSafeInteger(data.amount) || data.amount <= 0 || data.currency !== 'INR') {
    throw new Error('Could not confirm the payment order');
  }
  return data;
}

export async function cancelCheckout(id: string, token: string, reason?: string) {
  await api.post('/booking/cancel/' + id, reason ? { reason } : {}, checkoutAuth(token));
}

export async function cartPackageStillPresent(attempt: Attempt, token: string) {
  const { success, cart } = await CartAPI.getCart(checkoutAuth(token));
  if (!success || !Array.isArray(cart?.items)) throw new Error('Could not check the original cart');
  return scopedCart(cart.items, attempt.request.domainServiceId).some(item => item.serviceCategoryId === attempt.query.serviceCategoryId);
}
