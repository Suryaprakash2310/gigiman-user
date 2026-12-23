import type { BookingItem } from "@/src/context/BookingContext";

export function getApprovedExtraServices(booking?: BookingItem | null) {
  if (!booking || !Array.isArray(booking.extraServices)) return [];
  return booking.extraServices.filter(
    (extra) => extra && String(extra.status || "").toUpperCase() === "APPROVED"
  );
}

export function hasApprovedExtraServices(booking?: BookingItem | null): boolean {
  return getApprovedExtraServices(booking).length > 0;
}

export function getRemainingPaymentAmount(booking?: BookingItem | null): number {
  if (!booking) return 0;
  if (booking.status === "cancelled") return 0;

  const paymentStatus = String(booking.paymentStatus || "").toLowerCase();
  if (paymentStatus === "refunded") return 0;

  const remaining = Number(booking.remainingAmount || 0);
  if (!Number.isFinite(remaining) || remaining <= 0) return 0;

  if (booking.capacityCheckout) {
    const capacity = booking.capacityCheckout;
    if (capacity.cancellationState || capacity.refundState) return 0;
    if (capacity.paymentState !== "CONFIRMED") return 0;

    if (paymentStatus === "partially_paid") {
      return remaining;
    }
    if (
      hasApprovedExtraServices(booking) &&
      !["paid", "completed"].includes(paymentStatus)
    ) {
      return remaining;
    }
    return 0;
  }

  if (paymentStatus === "partially_paid") {
    return remaining;
  }

  return 0;
}

export function shouldShowRemainingPaymentButton(
  booking?: BookingItem | null
): boolean {
  return getRemainingPaymentAmount(booking) > 0;
}
