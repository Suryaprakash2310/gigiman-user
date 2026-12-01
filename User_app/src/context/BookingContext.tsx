import { socket } from "@/src/socket/socket";
import { useAuthContext } from "@/src/context/AuthContext";
import React, {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import AsyncStorage from '@react-native-async-storage/async-storage';
import { mergeCapacityDetails, needsRecovery } from "@/src/features/homeHelper/recovery";
import { useBookingRecovery } from "@/src/features/homeHelper/useBookingRecovery";

/* ============================= */
/*          STATUS TYPE          */
/* ============================= */

export type BookingStatus =
  | "scheduled"
  | "searching"
  | "accepted"
  | "provider_started_trip"
  | "provider_on_the_way"
  | "provider_arrived"
  | "otp"
  | "otp_verified"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "assigned"
  | "manual_assign";
/* ============================= */
/*          BOOKING TYPE         */
/* ============================= */
export type BookingItem = {
  capacityCheckout?: import('@/src/features/homeHelper/contract').CapacityStatus;
  _id: string;
  bookingCode?: string;
  serviceCategoryName: string;
  address: string;
  status: BookingStatus;
  totalPrice?: number;
  originalPrice?: number;
  offerPrice?: number;
  serviceId?: any;
  domainService?: string;
  isScheduled?: boolean;
  scheduleDateTime?: string;
  createdAt?: string;
  name?: string;
  rating?: number;
  reviews?: number;
  otp?: string;
  dateLabel?: string;
  timeLabel?: string;
  durationInMinutes?: number;
  pendingServiceProposal?: ServiceProposal | null;
  extraServices?: {
    _id: string;
    serviceName: string;
    price: number;
    originalPrice?: number;
    status: string;
  }[];
  paymentStatus?: string;
  assignmentStatus?: string;
  paymentType?: string;
  advanceAmount?: number;
  remainingAmount?: number;
  rawStatus?: string;
  image?: string;
  isManuallyAssigned?: boolean;
  phone?: string;
  receiverPhone?: string;
  userPhone?: string;
  eta?: string;
  customerCoordinates?: { latitude: number; longitude: number };
  providerCoordinates?: { latitude: number; longitude: number };
  primaryEmployee?: any;
  servicerCompany?: any;
  cartItems?: {
    _id?: string;
    serviceCategoryId: string;
    serviceCategoryName: string;
    price: number;
    originalPrice?: number;
    offerPrice?: number;
    durationInMinutes?: number;
    employeeCount?: number;
    quantity: number;
  }[];
  cancelReason?: string;
  serviceStartTime?: string;
  serviceTimer?: any;
  convenienceFee?: number;
  isReviewed?: boolean;
  userRating?: number;
  userReview?: string;
};

export type ServiceProposal = {
  _id?: string;
  serviceCategoryId: string;
  serviceCategoryName: string;
  serviceName?: string;
  price: number;
  durationInMinutes: number;
  employeeCount: number;
  proposedAt: string;
};

/* ============================= */
/*        CONTEXT TYPE           */
/* ============================= */

type BookingContextType = {
  bookings: BookingItem[];
  ongoing: BookingItem[];
  upcoming: BookingItem[];
  manualBookings: BookingItem[];

  upsertBooking: (booking: BookingItem, authoritative?: boolean) => void;
  updateBookingItem: (id: string, updates: Partial<BookingItem>) => void;
  updateStatus: (id: string, status: BookingStatus) => void;
  cancelBooking: (id: string, reason?: string) => void;
  getBookingById: (id: string) => BookingItem | null;

  getLatestActiveBooking: () => BookingItem | null;
  activeBookings: BookingItem[];
  resetBookings: () => void;
  refreshBookings: () => Promise<void>;
  refreshBooking: (id: string, force?: boolean) => Promise<BookingItem | undefined>;
  signalBooking: (id: string) => void;
  watchBooking: (id: string) => () => void;
  allowLegacyEvent: (id: string) => boolean;
};

const BookingContext = createContext<BookingContextType | null>(null);

/* ============================= */
/*        PROVIDER               */
/* ============================= */

export function BookingProvider({ children }: { children: ReactNode }) {
  const [rawBookings, setRawBookings] = useState<BookingItem[]>([]);
  const [manualAssignments, setManualAssignments] = useState<Record<string, Partial<BookingItem>>>({});
  const { accessToken, user } = useAuthContext();
  const owner = accessToken && user?.isVerified ? user._id : undefined;
  const [loadedOwner, setLoadedOwner] = useState<string>();

  const bookings = useMemo(() => {
    if (!owner || loadedOwner !== owner) return [];
    return rawBookings.map(b => {
      const saved = manualAssignments[b._id];
      if (saved && !b.capacityCheckout) {
        return {
          ...b,
          ...saved,
          name: b.name || saved.name,
          phone: b.phone || saved.phone,
          otp: b.otp || saved.otp,
          status: (b.status === "manual_assign" || b.assignmentStatus === "FAILED") ? (saved.status || b.status) : b.status,
          isManuallyAssigned: b.isManuallyAssigned || saved.isManuallyAssigned,
          eta: b.eta || saved.eta,
          image: b.image || saved.image,
          rating: b.rating || saved.rating,
          reviews: b.reviews || saved.reviews,
        };
      }
      return b;
    });
  }, [rawBookings, manualAssignments, loadedOwner, owner]);

  // Load manual assignments from AsyncStorage on mount / auth change
  useEffect(() => {
    const loadManualAssignments = async () => {
      try {
        const stored = await AsyncStorage.getItem("gg_manual_assignments");
        if (stored) {
          setManualAssignments(JSON.parse(stored));
        }
      } catch (err) {
        console.warn("Failed to load manual assignments:", err);
      }
    };
    if (accessToken) {
      loadManualAssignments();
    }
  }, [accessToken]);

  useEffect(() => {
    let live = true;
    setRawBookings([]);
    setLoadedOwner(undefined);
    if (!owner) return;
    void AsyncStorage.getItem("gg_cached_bookings_" + owner).then(stored => {
      if (!live || !stored) return;
      const cached: BookingItem[] = JSON.parse(stored);
      if (Array.isArray(cached)) {
        setRawBookings(previous => previous.length ? previous : cached);
      }
    }).catch(() => {}).finally(() => {
      if (live) setLoadedOwner(owner);
    });
    return () => { live = false; };
  }, [owner]);

  useEffect(() => {
    if (!owner || loadedOwner !== owner) return;
    const legacy = rawBookings.filter(booking => !booking.capacityCheckout);
    void AsyncStorage.setItem("gg_cached_bookings_" + owner, JSON.stringify(legacy)).catch(() => {});
  }, [rawBookings, owner, loadedOwner]);

  // Sync manual assignments on rawBookings changes (without deleting saved assignments)
  useEffect(() => {
    const updateStorage = async () => {
      try {
        const stored = await AsyncStorage.getItem("gg_manual_assignments");
        const current = stored ? JSON.parse(stored) : {};
        let changed = false;

        for (const b of rawBookings) {
          if (b.capacityCheckout) continue;
          if (b.status === "completed" || b.status === "cancelled") {
            if (current[b._id]) {
              delete current[b._id];
              changed = true;
            }
          } else if (b.isManuallyAssigned || (b.name && ["assigned", "otp", "in_progress"].includes(b.status))) {
            const existing = current[b._id];
            if (!existing || existing.name !== b.name || existing.status !== b.status || existing.otp !== b.otp) {
              current[b._id] = {
                _id: b._id,
                name: b.name,
                phone: b.phone,
                otp: b.otp,
                status: b.status,
                isManuallyAssigned: true,
                eta: b.eta,
                image: b.image,
                rating: b.rating,
                reviews: b.reviews,
                primaryEmployee: b.primaryEmployee,
                servicerCompany: b.servicerCompany,
              };
              changed = true;
            }
          } else if (current[b._id]) {
            const existing = current[b._id];

            // Ignore backend rollback for manually assigned bookings
            if (
              existing.isManuallyAssigned &&
              (b.status === "manual_assign" || b.assignmentStatus === "FAILED")
            ) {
              continue;
            }

            if (existing.status !== b.status) {
              current[b._id] = {
                ...existing,
                status: b.status,
              };
              changed = true;
            }
          }
        }

        if (changed) {
          await AsyncStorage.setItem("gg_manual_assignments", JSON.stringify(current));
          setManualAssignments(current);
        }
      } catch (err) {
        console.warn("Error updating manual assignments storage:", err);
      }
    };

    if (rawBookings.length > 0) {
      updateStorage();
    }
  }, [rawBookings]);


  const upsertBooking = React.useCallback((booking: BookingItem, authoritative = false) => {
    if (!booking || !booking._id) return;
    const targetId = String(booking._id);
    setRawBookings(prev => {
      if (!prev.length) return [booking];

      const exists = prev.find(b => String(b._id) === targetId);

      if (exists) {
        if (booking.capacityCheckout && authoritative) {
          return prev.map(b => b._id === targetId ? mergeCapacityDetails(b, booking) : b);
        }
        if (exists.capacityCheckout || booking.capacityCheckout) return prev;
        return prev.map(b => {
          if (String(b._id) !== targetId) return b;

          const mergedExtraServices =
            booking.extraServices !== undefined && Array.isArray(booking.extraServices)
              ? booking.extraServices.length > 0 || !Array.isArray(b.extraServices)
                ? booking.extraServices
                : b.extraServices
              : b.extraServices;

          const mergedCartItems =
            booking.cartItems !== undefined && Array.isArray(booking.cartItems)
              ? booking.cartItems.length > 0 || !Array.isArray(b.cartItems)
                ? booking.cartItems
                : b.cartItems
              : b.cartItems;

          return {
            ...b,
            ...booking,
            extraServices: mergedExtraServices,
            cartItems: mergedCartItems,
            serviceCategoryName: booking.serviceCategoryName || b.serviceCategoryName,
            address: booking.address || b.address,
            totalPrice:
              booking.totalPrice !== undefined && booking.totalPrice !== 0
                ? booking.totalPrice
                : (b.totalPrice ?? booking.totalPrice),
            remainingAmount:
              booking.remainingAmount !== undefined
                ? booking.remainingAmount
                : b.remainingAmount,
            advanceAmount:
              booking.advanceAmount !== undefined
                ? booking.advanceAmount
                : b.advanceAmount,
            durationInMinutes:
              booking.durationInMinutes !== undefined && booking.durationInMinutes !== 0
                ? booking.durationInMinutes
                : (b.durationInMinutes ?? booking.durationInMinutes),
            status: authoritative && ["otp_verified", "in_progress"].includes(b.status) &&
              !["completed", "cancelled", "otp_verified", "in_progress"].includes(booking.status) ? b.status : booking.status,
            createdAt: booking.createdAt ?? b.createdAt,
            isScheduled: booking.isScheduled || b.isScheduled,
            serviceStartTime: booking.serviceStartTime ?? b.serviceStartTime,
            providerCoordinates: booking.providerCoordinates ?? b.providerCoordinates,
            otp: booking.otp ?? b.otp,
            name: booking.name || b.name,
            phone: booking.phone || b.phone,
            image: booking.image || b.image,
            rating: booking.rating ?? b.rating,
            reviews: booking.reviews ?? b.reviews,
            isReviewed: booking.isReviewed !== undefined ? booking.isReviewed : b.isReviewed,
            userRating: booking.userRating !== undefined ? booking.userRating : b.userRating,
            userReview: booking.userReview !== undefined ? booking.userReview : b.userReview,
            pendingServiceProposal:
              booking.pendingServiceProposal !== undefined
                ? booking.pendingServiceProposal
                : b.pendingServiceProposal,
          };
        });
      }

      return [booking, ...prev];
    });
  }, []);


  useEffect(() => {
    const onServiceProposed = ({ bookingId, proposal }: any) => {
      if (!bookingId) return;
      setRawBookings(prev =>
        prev.map(b =>
          String(b._id) === String(bookingId) && !b.capacityCheckout
            ? { ...b, pendingServiceProposal: proposal }
            : b
        )
      );
    };

    socket.on("service-proposed", onServiceProposed);

    return () => {
      socket.off("service-proposed", onServiceProposed);
    };
  }, []);
  useEffect(() => {
    const onServiceApproved = ({ bookingId, totalPrice, service }: any) => {
      if (!bookingId) return;
      setRawBookings(prev =>
        prev.map(b =>
          String(b._id) === String(bookingId) && !b.capacityCheckout
            ? {
              ...b,
              pendingServiceProposal: null,
              totalPrice: totalPrice ?? b.totalPrice,
              serviceCategoryName: service || b.serviceCategoryName,
              status: "assigned",
            }
            : b
        )
      );
    };

    socket.on("service-approved", onServiceApproved);

    return () => {
      socket.off("service-approved", onServiceApproved);
    };
  }, []);

  const applyLists = React.useCallback((items: BookingItem[], complete: boolean) => {
    setRawBookings(previous => {
      const merged = new Map(previous.filter(item => !complete || item.capacityCheckout).map(item => [item._id, item]));
      const existing = new Map(previous.map(item => [item._id, item]));
      items.forEach(item => {
        const current = existing.get(item._id);
        if (current?.capacityCheckout) {
          merged.set(item._id, { ...current, isScheduled: current.isScheduled || item.isScheduled,
            createdAt: item.createdAt ?? current.createdAt,
            dateLabel: item.dateLabel || current.dateLabel, timeLabel: item.timeLabel || current.timeLabel });
        } else {
          const localProgress = current && ["otp_verified", "in_progress"].includes(current.status);
          const status = localProgress && !["completed", "cancelled", "otp_verified", "in_progress"].includes(item.status)
            ? current.status : item.status;
          merged.set(item._id, { ...current, ...item, status, otp: item.otp ?? current?.otp });
        }
      });
      return [...merged.values()];
    });
  }, []);
  const { refreshBooking, refreshBookings, watchBooking, allowLegacyEvent, signalBooking } =
    useBookingRecovery(owner, accessToken, upsertBooking, applyLists);
  /* ----------------------------- */
  /* SINGLE SOURCE OF TRUTH        */
  /* ----------------------------- */


  const updateBookingItem = (id: string, updates: Partial<BookingItem>) => {
    if (!id) return;
    const targetId = String(id);
    setRawBookings(prev =>
      prev.map(b => {
        if (String(b._id) !== targetId) return b;
        if (b.capacityCheckout) {
          return updates.isReviewed ? {
            ...b, isReviewed: true, userRating: updates.userRating, userReview: updates.userReview,
          } : b;
        }

        const mergedExtraServices =
          updates.extraServices !== undefined
            ? Array.isArray(updates.extraServices)
              ? updates.extraServices
              : b.extraServices
            : b.extraServices;

        const mergedCartItems =
          updates.cartItems !== undefined
            ? Array.isArray(updates.cartItems)
              ? updates.cartItems
              : b.cartItems
            : b.cartItems;

        return {
          ...b,
          ...updates,
          extraServices: mergedExtraServices,
          cartItems: mergedCartItems,
          totalPrice: updates.totalPrice !== undefined ? updates.totalPrice : b.totalPrice,
          remainingAmount:
            updates.remainingAmount !== undefined ? updates.remainingAmount : b.remainingAmount,
          advanceAmount:
            updates.advanceAmount !== undefined ? updates.advanceAmount : b.advanceAmount,
          durationInMinutes:
            updates.durationInMinutes !== undefined ? updates.durationInMinutes : b.durationInMinutes,
          otp: updates.otp ?? b.otp,
          isReviewed: updates.isReviewed !== undefined ? updates.isReviewed : b.isReviewed,
          userRating: updates.userRating !== undefined ? updates.userRating : b.userRating,
          userReview: updates.userReview !== undefined ? updates.userReview : b.userReview,
        };
      })
    );
  };

  const updateStatus = (id: string, status: BookingStatus) => {
    updateBookingItem(id, { status });
  };

  const cancelBooking = (id: string, reason?: string) => {
    updateBookingItem(id, { status: "cancelled", cancelReason: reason });
  };

  const getBookingById = (id: string) => {
    if (!id) return null;
    const targetId = String(id);
    return bookings.find(b => String(b._id) === targetId) ?? null;
  };

  const resetBookings = () => {
    setRawBookings([]);
    if (owner) void AsyncStorage.removeItem("gg_cached_bookings_" + owner).catch(() => {});
  };

  /* ============================= */
  /*            FILTERS            */
  /* ============================= */

  const upcoming = useMemo(
    () =>
      bookings.filter(
        b => b.status === "scheduled"
      ),
    [bookings]
  );

  const ongoing = useMemo(
    () =>
      bookings.filter(
        b =>
          [
            "searching",
            "accepted",
            "assigned",
            "provider_started_trip",
            "provider_on_the_way",
            "provider_arrived",
            "otp",
            "otp_verified",
            "in_progress",
          ].includes(b.status) &&
          !(b.status === "assigned" && b.isManuallyAssigned) &&
          (b.assignmentStatus !== "FAILED" || b.isManuallyAssigned || !!b.primaryEmployee || !!b.servicerCompany)
      ),
    [bookings]
  );

  const activeBookings = useMemo(
    () =>
      bookings.filter(
        b =>
          (b.status === "manual_assign" && needsRecovery(b)) ||
          [
            "searching",
            "accepted",
            "assigned",
            "provider_started_trip",
            "provider_on_the_way",
            "provider_arrived",
            "otp",
            "otp_verified",
            "in_progress",
          ].includes(b.status) &&
          !(b.status === "assigned" && b.isManuallyAssigned) &&
          (b.assignmentStatus !== "FAILED" || b.isManuallyAssigned || !!b.primaryEmployee || !!b.servicerCompany)
      ),
    [bookings]
  );

  const manualBookings = useMemo(
    () =>
      bookings.filter(
        b =>
          b.status !== "completed" &&
          b.status !== "cancelled" &&
          (
            ((b.assignmentStatus === "FAILED" || b.status === "manual_assign") &&
              !b.isManuallyAssigned &&
              !b.primaryEmployee &&
              !b.servicerCompany) ||
            (b.status === "assigned" && b.isManuallyAssigned)
          )
      ),
    [bookings]
  );
  /* ============================= */
  /*     LATEST ACTIVE BOOKING     */
  /* ============================= */

  const getLatestActiveBooking = () => {
    if (activeBookings.length === 0) return null;
    return activeBookings[0];
  };

  return (
    <BookingContext.Provider
      value={{
        bookings,
        ongoing,
        upcoming,
        manualBookings,
        upsertBooking,
        updateBookingItem,
        updateStatus,
        cancelBooking,
        getBookingById,
        getLatestActiveBooking,
        activeBookings,
        resetBookings,
        refreshBookings,
        refreshBooking,
        watchBooking,
        signalBooking,
        allowLegacyEvent,
      }}
    >
      {children}
    </BookingContext.Provider>
  );
}

/* ============================= */
/*           HOOK                */
/* ============================= */

export function useBooking() {
  const ctx = useContext(BookingContext);
  if (!ctx) {
    throw new Error("useBooking must be used inside BookingProvider");
  }
  return ctx;
}
