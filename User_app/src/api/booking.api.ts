import apiClient from "./client";
import type { AxiosRequestConfig } from "axios";

const deduplicate = (bookings: any[]) => {
  if (!Array.isArray(bookings)) return [];
  const uniqueMap = new Map();
  for (const b of bookings) {
    if (b && b._id) {
      uniqueMap.set(String(b._id), b);
    }
  }
  return Array.from(uniqueMap.values());
};

export const BookingAPI = {
  async getBookingDetails(id: string, config?: AxiosRequestConfig) {
    const { data } = await apiClient.get("/booking/" + encodeURIComponent(id), config);
    if (!data?.success || data.booking?._id !== id) throw new Error("Booking details unavailable");
    return data.booking;
  },
  async getUserBookings() {
    const res = await apiClient.get("/booking/history/user");
    return deduplicate(res.data.bookings);
  },

  async getActiveBookings(config?: AxiosRequestConfig) {
    const res = await apiClient.get("/booking/active/user", config);
    return deduplicate(res.data.bookings);
  },

  async getScheduledBookings(config?: AxiosRequestConfig) {
    const res = await apiClient.get("/booking/scheduled/user", config);
    return deduplicate(res.data.bookings);
  },

  async cancelBooking(bookingId: string, reason: string) {
    const res = await apiClient.post(`/booking/${bookingId}/cancel`, { reason });
    return res.data;
  },
};



