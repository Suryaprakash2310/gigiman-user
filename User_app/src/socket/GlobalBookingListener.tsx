import { useEffect, useRef } from "react";
import { useNavigation } from "@react-navigation/native";
import { socket } from "@/src/socket/socket";
import { useBooking } from "@/src/context/BookingContext";
import { useNotifications } from "@/src/context/NotificationContext";
import { bookingIdFromSignal } from "@/src/features/homeHelper/recovery";
import { mapBookingToBookingItem } from "@/src/utils/mapBooking";

const phases = ["scheduled", "searching", "manual_assign", "accepted", "provider_started_trip",
  "provider_on_the_way", "provider_arrived", "otp_verified", "in_progress", "completed"];

function phase(status?: string) {
  if (status === "cancelled") return phases.length;
  if (status === "assigned" || status === "otp") return phases.indexOf("accepted");
  return phases.indexOf(status || "");
}

export default function GlobalBookingListener() {
  const navigation = useNavigation<any>();
  const { bookings, upsertBooking, updateBookingItem, refreshBooking, allowLegacyEvent, signalBooking } = useBooking();
  const { addLocalNotification, fetchNotifications } = useNotifications();

  const bookingsRef = useRef(bookings);
  useEffect(() => {
    bookingsRef.current = bookings;
  }, [bookings]);

  const actions = useRef({ navigation, upsertBooking, updateBookingItem, addLocalNotification, fetchNotifications });
  useEffect(() => { actions.current = { navigation, upsertBooking, updateBookingItem, addLocalNotification, fetchNotifications }; });
  useEffect(() => {
    let live = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const notifiedFailures = new Set<string>();
    const completed = new Set<string>();
    const accepted = new Set<string>();
    const onServicerAccepted = ({ booking, otp }: any) => {
      if (!booking?._id) return;
      const previous = bookingsRef.current.find(item => item._id === String(booking._id));
      if (accepted.has(booking._id) || (previous && ["in_progress", "completed", "cancelled"].includes(previous.status))) return;
      accepted.add(booking._id);
      const mapped = mapBookingToBookingItem(booking, otp);

      actions.current.upsertBooking(mapped);

      // Avoid duplicate navigation if the user is already on the Searching screen.
      // The Searching screen itself (BookingSearchScreen) handles replacing itself
      // with BookingDetails when the booking status updates.
      const currentRoute = actions.current.navigation.getCurrentRoute?.()?.name;
      if (currentRoute === "Searching" || currentRoute === "BookingDetails") {
        return;
      }

      if (mapped.assignmentStatus === "FAILED") {
        actions.current.navigation.navigate("BookingTab", {
          screen: "BookingsMain",
          params: { activeTab: "manualAssignment" },
        });
      } else {
        actions.current.navigation.navigate("BookingTab", {
          screen: "BookingDetails",
          params: { bookingId: booking._id },
        });
      }
    };

    /* otp generated */
    const onOtpGenerated = ({ bookingId, otp }: any) => {
      if (otp == null) return;
      const current = bookingsRef.current.find(item => item._id === bookingId);
      if (phase(current?.status) >= phase("otp_verified")) return;
      actions.current.updateBookingItem(bookingId, {
        status: phase(current?.status) > phase("accepted") ? current?.status : "otp",
        otp: String(otp),
      });
    };

    /* provider started trip */
    const onTripStarted = (data: any) => {
      const id = String(data?.bookingId || data?.id || data?._id || (typeof data === "string" ? data : ""));
      if (!id) return;
      actions.current.updateBookingItem(id, {
        status: "provider_started_trip",
        providerCoordinates:
          data?.latitude && data?.longitude
            ? { latitude: Number(data.latitude), longitude: Number(data.longitude) }
            : undefined,
        eta: data?.eta,
        ...(data?.otp ? { otp: String(data.otp) } : {}),
      });
    };

    /* provider on the way */
    const onProviderOnTheWay = (data: any) => {
      const id = String(data?.bookingId || data?.id || data?._id || (typeof data === "string" ? data : ""));
      if (!id) return;
      actions.current.updateBookingItem(id, {
        status: "provider_on_the_way",
        providerCoordinates:
          data?.latitude && data?.longitude
            ? { latitude: Number(data.latitude), longitude: Number(data.longitude) }
            : undefined,
        eta: data?.eta,
        ...(data?.otp ? { otp: String(data.otp) } : {}),
      });
    };

    /* provider location update */
    const onServicerLocation = (data: any) => {
      const id = String(data?.bookingId || data?.id || data?._id || "");
      if (!id) return;
      if (data?.latitude != null && data?.longitude != null) {
        actions.current.updateBookingItem(id, {
          providerCoordinates: { latitude: Number(data.latitude), longitude: Number(data.longitude) },
          eta: data?.eta,
        });
      }
    };

    /* provider arrived */
    const onProviderArrived = (data: any) => {
      const id = String(data?.bookingId || data?.id || data?._id || (typeof data === "string" ? data : ""));
      if (!id) return;
      actions.current.updateBookingItem(id, {
        status: "provider_arrived",
        ...(data?.otp ? { otp: String(data.otp) } : {}),
      });
    };

    /* otp verified */
    const onOtpVerified = (data: any) => {
      const id = String(data?.bookingId || data?.id || data?._id || (typeof data === "string" ? data : ""));
      if (!id) return;
      const nowIso = new Date().toISOString();
      actions.current.updateBookingItem(id, {
        status: "otp_verified",
        serviceStartTime: data?.startTime || data?.startedAt || data?.serviceStartedAt || nowIso,
      });
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (bookingsRef.current.find(item => item._id === id)?.status === "otp_verified") {
          actions.current.updateBookingItem(id, { status: "in_progress" });
        }
      }, 1500);
      timers.add(timer);
    };

    /* service started */
    const onServiceStarted = (data: any) => {
      const id = String(data?.bookingId || data?.id || data?._id || (typeof data === "string" ? data : ""));
      if (!id) return;
      const nowIso = new Date().toISOString();
      actions.current.updateBookingItem(id, {
        status: "in_progress",
        serviceStartTime: data?.startTime || data?.startedAt || data?.serviceStartedAt || nowIso,
        ...(data?.serviceTimer || data?.timerStatus ? { serviceTimer: data.serviceTimer || data.timerStatus } : {}),
      });
    };

    /* timer status / tick */
    const onGlobalTimerStatus = (data: any) => {
      const id = String(data?.bookingId || data?.id || data?._id || "");
      if (!id) return;
      actions.current.updateBookingItem(id, {
        serviceTimer: data,
        ...(data?.startTime || data?.startedAt ? { serviceStartTime: data.startTime || data.startedAt } : {}),
      });
    };

    const handleAssignmentFailure = (bookingId: string) => {
      if (notifiedFailures.has(bookingId)) return;
      notifiedFailures.add(bookingId);
      actions.current.updateBookingItem(bookingId, { status: "manual_assign", assignmentStatus: "FAILED" });
      
      const booking = bookingsRef.current.find(b => String(b._id) === String(bookingId));
      
      const localNotification = {
        _id: `failed_${bookingId}_${Date.now()}`,
        userId: null,
        title: "Service Provider Assignment in Progress",
        message: "We need more time to assign a service provider. You can check your booking or contact support.",
        description: "Provider assignment is being reviewed.",
        isRead: false,
        type: "FAILED_BOOKING" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        bookingId: bookingId,
        serviceName: booking?.serviceCategoryName || "Home Service",
        serviceDetails: booking?.serviceCategoryName ? `${booking.serviceCategoryName} (x1)` : undefined,
        metadata: {
          bookingReference: bookingId,
        }
      };

      actions.current.addLocalNotification(localNotification);
      actions.current.fetchNotifications?.(true);

      // Avoid duplicate navigation if the user is already on the Searching screen.
      const currentRoute = actions.current.navigation.getCurrentRoute?.()?.name;
      if (currentRoute === "Searching") {
        return;
      }

      actions.current.navigation.navigate("BookingTab", {
        screen: "BookingsMain",
        params: { activeTab: "manualAssignment" },
      });
    };

    /* no provider available */
    const onNoProvider = (payload: any) => {
      const bookingId = payload?.bookingId || payload;
      if (bookingId && typeof bookingId === "string") {
        handleAssignmentFailure(bookingId);
      }
    };

    /* no team available */
    const onNoTeam = (payload: any) => {

      const bookingId = payload?.bookingId || payload;
      if (bookingId && typeof bookingId === "string") {
        handleAssignmentFailure(bookingId);
      }
    };

    const onBookingCompleted = async (payload: any) => {
      const id = String(
        payload?.bookingId ||
        payload?.id ||
        payload?._id ||
        payload?.booking?._id ||
        payload?.booking?.id ||
        payload?.data?.bookingId ||
        (typeof payload === "string" ? payload : "")
      );
      if (!id) return;

      if (completed.has(id)) return;
      const current = await refreshBooking(id, true);
      if (!live || completed.has(id) || current?.status !== "completed" || current.capacityCheckout) return;
      completed.add(id);
      actions.current.fetchNotifications(true);
      actions.current.navigation.navigate("BookingTab", { screen: "Review", params: { bookingId: id } });
    };
    const bindings: [string, (payload: any) => void][] = [
      ["servicer-accepted", onServicerAccepted],
      ["provider-accepted", onServicerAccepted],
      ["technician-accepted", onServicerAccepted],
      ["booking-accepted", onServicerAccepted],
      ["provider-started-trip", onTripStarted],
      ["trip-started", onTripStarted],
      ["servicer-started-trip", onTripStarted],
      ["technician-started-trip", onTripStarted],
      ["start-trip", onTripStarted],
      ["provider-on-the-way", onProviderOnTheWay],
      ["servicer-on-the-way", onProviderOnTheWay],
      ["technician-on-the-way", onProviderOnTheWay],
      ["on-the-way", onProviderOnTheWay],
      ["servicer-location-update", onServicerLocation],
      ["provider-location-update", onServicerLocation],
      ["technician-location-update", onServicerLocation],
      ["location-update", onServicerLocation],
      ["provider-arrived", onProviderArrived],
      ["servicer-arrived", onProviderArrived],
      ["technician-arrived", onProviderArrived],
      ["arrived", onProviderArrived],
      ["otp-generated", onOtpGenerated],
      ["start-service-otp", onOtpGenerated],
      ["booking-otp", onOtpGenerated],
      ["otp-verified", onOtpVerified],
      ["otp_verified", onOtpVerified],
      ["service-started", onServiceStarted],
      ["service_started", onServiceStarted],
      ["in-progress", onServiceStarted],
      ["service-in-progress", onServiceStarted],
      ["service-timer-started", onGlobalTimerStatus],
      ["booking-timer-status", onGlobalTimerStatus],
      ["timer-status", onGlobalTimerStatus],
      ["timer-update", onGlobalTimerStatus],
      ["timer-tick", onGlobalTimerStatus],
      ["service-timer", onGlobalTimerStatus],
      ["service-timer-update", onGlobalTimerStatus],
      ["service-timer-sync", onGlobalTimerStatus],
      ["job-timer-update", onGlobalTimerStatus],
      ["job-timer-status", onGlobalTimerStatus],
      ["no-servicer-available", onNoProvider],
      ["no-team-available", onNoTeam],
      ["booking-completed", onBookingCompleted],
      ["service-completed", onBookingCompleted],
      ["booking-complete", onBookingCompleted],
      ["service-complete", onBookingCompleted],
      ["service-finished", onBookingCompleted],
    ];
    const targets = new Map([
      [onServicerAccepted, "accepted"], [onTripStarted, "provider_started_trip"],
      [onProviderOnTheWay, "provider_on_the_way"], [onProviderArrived, "provider_arrived"],
      [onOtpVerified, "otp_verified"], [onServiceStarted, "in_progress"],
      [onNoProvider, "manual_assign"], [onNoTeam, "manual_assign"],
    ]);
    const listeners = bindings.map(([event, handler]) => {
      const applyLegacy = (id: string, payload: unknown) => {
        const target = targets.get(handler);
        const current = bookingsRef.current.find(item => item._id === id);
        if (target && current && phase(current.status) > phase(target)) return;
        handler(payload);
      };
      const listener = (payload: unknown) => {
        const id = bookingIdFromSignal(payload);
        if (!id) return;
        const frequent = handler === onGlobalTimerStatus || handler === onServicerLocation;
        if (allowLegacyEvent(id)) {
          applyLegacy(id, payload);
          if (!frequent) signalBooking(id);
        } else if (!frequent) {
          void refreshBooking(id).then(booking => {
            if (!live || !booking) return;
            if (booking.capacityCheckout) signalBooking(id);
            else if (allowLegacyEvent(id)) applyLegacy(id, payload);
          });
        }
      };
      socket.on(event, listener);
      return () => socket.off(event, listener);
    });
    return () => {
      live = false;
      timers.forEach(clearTimeout);
      listeners.forEach(remove => remove());
    };
  }, [allowLegacyEvent, refreshBooking, signalBooking]);

  return null;
}
