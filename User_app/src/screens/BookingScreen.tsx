import { getResumeBookingScreen } from '@/src/features/homeHelper/api';
import { useAuthContext } from '@/src/context/AuthContext';
import { useActiveBookingScreen } from '@/src/features/homeHelper/useAvailability';
import { useHomeHelperCheckout } from '@/src/features/homeHelper/useCheckout';
import { checkoutStatus } from '@/src/features/homeHelper/contract';
import { checkoutBookingTab, confirmedCheckout, takeConfirmedCheckout } from '@/src/features/homeHelper/checkout';
import AppText from "@/src/components/ui/AppText";
import { BookingItem, useBooking } from "@/src/context/BookingContext";
import { mapBookingToBookingItem } from "../utils/mapBooking";
import { useTheme } from "@/src/theme/useTheme";
import { Ionicons } from "@expo/vector-icons";
import { RouteProp, useNavigation, useRoute } from "@react-navigation/native";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookingAPI } from "../api/booking.api";
import BookingListCard from "../components/BookingListCard";
import AppHeader from "../components/ui/AppHeader";
import { BookingParamList } from "../navigation/stacks/BookingStack";

import { useRecurringStore } from "../store/recurringStore";
import PlanCard from "../components/recurring/PlanCard";

const ignoreSlotRefresh = () => {};

type TabType = "ongoing" | "manualAssignment" | "upcoming" | "history" | "recurring";
type BookingRouteProp = RouteProp<BookingParamList, "BookingsMain">;

export default function BookingScreen() {
  const { theme } = useTheme();
  const styles = createStyles(theme);
  const navigation = useNavigation<any>();
  const route = useRoute<BookingRouteProp>();
  const { ongoing, upcoming, manualBookings, bookings, upsertBooking, refreshBooking, refreshBookings } = useBooking();
  const { plans, fetchPlans } = useRecurringStore();
  const insets = useSafeAreaInsets();
  const { user, accessToken } = useAuthContext();
  const active = useActiveBookingScreen();
  const checkout = useHomeHelperCheckout(user?._id, accessToken, active, ignoreSlotRefresh);

  const [activeTab, setActiveTab] = useState<TabType>("ongoing");
  const prevManualBookingsCount = useRef(manualBookings?.length || 0);

  // Handle initial tab from params or logic
  useEffect(() => {
    // 1. Check if tab was explicitly passed from navigation
    if (route.params?.activeTab) {
      setActiveTab(route.params.activeTab as TabType);
    }
    // 2. If no param, auto-select based on status
    else if (ongoing.length > 0) {
      setActiveTab("ongoing");
    } else if (manualBookings?.length > 0) {
      setActiveTab("manualAssignment");
    } else if (upcoming.length > 0) {
      setActiveTab("upcoming");
    }
  }, [route.params?.activeTab, route.params?.checkoutBookingId]);

  const confirmed = confirmedCheckout(checkout.attempt, checkout.booking);
  const acknowledged = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!active) {
      acknowledged.current = undefined;
      return;
    }
    if (checkout.busy) return;
    const paid = takeConfirmedCheckout(acknowledged, checkout.attempt, confirmed);
    if (!paid) return;
    const item = mapBookingToBookingItem(paid);
    upsertBooking(item, true);
    setActiveTab(checkoutBookingTab(item.status));
    if (route.params?.checkoutBookingId !== item._id) {
      void refreshBooking(item._id, true);
      void refreshBookings();
    }
    void checkout.run('acknowledge');
  }, [active, checkout.busy, checkout.attempt, checkout.run, confirmed, route.params?.checkoutBookingId,
    upsertBooking, refreshBooking, refreshBookings]);

  // Auto-switch tabs if a manual booking gets assigned
  useEffect(() => {
    if (
      activeTab === "manualAssignment" &&
      (manualBookings?.length || 0) === 0 &&
      prevManualBookingsCount.current > 0 &&
      ongoing.length > 0
    ) {
      setActiveTab("ongoing");
    }
    prevManualBookingsCount.current = manualBookings?.length || 0;
  }, [manualBookings?.length, ongoing.length, activeTab]);

  // History state
  const [historyBookings, setHistoryBookings] = useState<BookingItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Fetch history when tab is selected
  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const bookings = await BookingAPI.getUserBookings();
      const mapped: BookingItem[] = (bookings || []).map((b: any) => mapBookingToBookingItem(b));

      // De-duplicate history bookings by _id
      const uniqueMapped = Array.from(
        new Map(mapped.map(item => [item._id, item])).values()
      );

      setHistoryBookings(uniqueMapped);
    } catch (err) {
      // History fetch error
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "history") {
      fetchHistory();
    }
  }, [activeTab, fetchHistory]);

  useEffect(() => {
    if (activeTab === "recurring") {
      fetchPlans();
    }
  }, [activeTab, fetchPlans]);

  const isBookingPaid = (b: BookingItem): boolean => {
    const paidStatuses = ["paid", "completed", "partially_paid", "refunded"];
    if (paidStatuses.includes(String(b.paymentStatus || "").toLowerCase())) {
      return true;
    }
    if (b.capacityCheckout) {
      return ["CONFIRMED", "CAPTURED_UNALLOCATED"].includes(
        String(b.capacityCheckout.paymentState || "").toUpperCase()
      );
    }
    return false;
  };

  // Get data for current tab
  const recoveredHistory = bookings.filter(booking => booking.capacityCheckout &&
    isBookingPaid(booking) &&
    ['cancelled', 'completed'].includes(booking.status));
  const recoveredHistoryIds = new Set(recoveredHistory.map(item => item._id));
  const history = [...recoveredHistory, ...historyBookings.filter(item => !recoveredHistoryIds.has(item._id))];

  const getTabData = (): any[] => {
    let rawData: any[] = [];
    if (activeTab === "history") {
      rawData = history.filter(isBookingPaid);
    } else if (activeTab === "recurring") {
      rawData = plans.filter(p => p.status !== "cancelled");
    } else if (activeTab === "manualAssignment") {
      rawData = (manualBookings || []).filter(isBookingPaid);
    } else {
      const sourceData = activeTab === "ongoing" ? ongoing : upcoming;
      rawData = sourceData.filter(
        b => b.status !== "completed" && b.status !== "cancelled" && isBookingPaid(b)
      );
    }

    if (activeTab === "recurring") {
      return rawData;
    }

    // De-duplicate items by _id to prevent duplicate key warnings
    return Array.from(
      new Map(rawData.map(item => [String(item._id), item])).values()
    );
  };

  const data = getTabData();
  const empty = data.length === 0;

  const handleCardPress = async (booking: BookingItem) => {
    if (booking.capacityCheckout || checkout.attempt?.bookingId === booking._id) {
      navigation.navigate("BookingDetails", { bookingId: booking._id, activeTab });
      return;
    }

    if (booking.status === "cancelled") {
      navigation.navigate("BookingDetails", { bookingId: booking._id, activeTab });
      return;
    }

    if (booking.assignmentStatus === "FAILED" || booking.status === "manual_assign") {
      navigation.navigate("BookingDetails", { bookingId: booking._id, activeTab });
      return;
    }

    if (booking.status === "searching") {
      const screen = await getResumeBookingScreen(booking._id);
      navigation.navigate(screen, { bookingId: booking._id, activeTab });
      return;
    }

    if (
      [
        "accepted",
        "assigned",
        "provider_started_trip",
        "provider_on_the_way",
        "provider_arrived",
        "otp",
        "otp_verified",
        "in_progress",
      ].includes(booking.status)
    ) {
      navigation.navigate("BookingDetails", { bookingId: booking._id, activeTab });
      return;
    }

    if (booking.status === "completed") {
      navigation.navigate("BookingDetails", { bookingId: booking._id, activeTab });
      return;
    }

    if (booking.status === "scheduled") {
      navigation.navigate("BookingDetails", { bookingId: booking._id, activeTab });
      return;
    }
  };

  const getEmptyText = () => {
    switch (activeTab) {
      case "ongoing":
        return {
          title: "No Ongoing Services",
          subtitle: "Book a service and track its live status here.",
        };
      case "manualAssignment":
        return {
          title: "No Bookings Pending Assignment",
          subtitle: "Bookings awaiting admin manual assignment will show here.",
        };
      case "upcoming":
        return {
          title: "No Upcoming Services",
          subtitle: "Your scheduled services will show here.",
        };
      case "history":
        return {
          title: "No Completed Bookings",
          subtitle: "Your completed service history will appear here.",
        };
      case "recurring":
        return {
          title: "No Active Recurring Plans",
          subtitle: "Set up a recurring schedule under service booking to clean automatically.",
        };
    }
  };

  const tabs: { key: TabType; label: string; icon: string }[] = [
    { key: "ongoing", label: "Ongoing", icon: "pulse-outline" },
    { key: "upcoming", label: "Upcoming", icon: "calendar-outline" },
    { key: "manualAssignment", label: "Awaiting Assignment", icon: "person-add-outline" },
    { key: "recurring", label: "Recurring", icon: "sync-outline" },
    { key: "history", label: "History", icon: "time-outline" },
  ];

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* HEADER */}
      <View style={styles.headerRow}>
        <AppHeader
          title="Your Bookings"
          showBack={true}
          onBackPress={() => {
            navigation.navigate("HomeTab");
          }}
        />
      </View>

      {confirmed && checkout.error && (
        <TouchableOpacity
          accessibilityRole="button"
          style={{ marginHorizontal: 16, marginBottom: 8, padding: 12, backgroundColor: theme.colors.surface }}
          onPress={() => {
            if (checkout.attempt?.cartLineId) navigation.navigate('ServiceTab', { screen: 'CartScreen' });
            else void checkout.run('acknowledge');
          }}
        >
          <AppText weight="bold">{checkout.attempt?.cartLineId ? 'Open cart' : 'Check checkout status'}</AppText>
          <AppText size="caption" color="textMuted">{checkout.error}</AppText>
        </TouchableOpacity>
      )}
      {!confirmed && (checkout.attempt || checkout.error) && (
        <TouchableOpacity
          accessibilityRole="button"
          style={{ marginHorizontal: 16, marginBottom: 8, padding: 12, backgroundColor: theme.colors.surface }}
          onPress={() => navigation.navigate('ServiceTab', { screen: 'Booking', params: {
            recoveryOnly: true, serviceCategoryId: undefined, domainServiceId: undefined, serviceData: undefined,
          } })}
        >
          <AppText weight="bold">Home Helper checkout</AppText>
          <AppText color="textMuted" size="caption">
            {checkoutStatus(checkout.booking?.capacityCheckout, Boolean(checkout.attempt?.evidence), checkout.booking?.assignmentStatus)}
          </AppText>
        </TouchableOpacity>
      )}

      {/* TABS */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabScrollStyle}
        contentContainerStyle={styles.tabRow}
      >
        {tabs.map((tab) => {
          const active = tab.key === activeTab;
          const rawData = tab.key === "ongoing" ? ongoing : upcoming;
          const count =
            tab.key === "recurring"
              ? plans.filter(p => p.status !== "cancelled").length
              : tab.key === "history"
                ? history.length
                : tab.key === "manualAssignment"
                  ? (manualBookings?.length || 0)
                  : rawData.filter(
                      b => b.status !== "completed" && b.status !== "cancelled"
                    ).length;

          return (
            <TouchableOpacity
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              style={[
                styles.tabButton,
                {
                  backgroundColor: active
                    ? theme.colors.primary
                    : theme.colors.surface,
                  borderColor: active
                    ? theme.colors.primary
                    : theme.colors.border,
                },
              ]}
            >
              <Ionicons
                name={tab.icon as any}
                size={16}
                color={active ? "#fff" : theme.colors.text}
                style={{ marginRight: 4 }}
              />
              <AppText
                weight={active ? "bold" : "medium"}
                style={{
                  color: active ? "#fff" : theme.colors.text,
                }}
              >
                {tab.label}
              </AppText>
              {count > 0 && (
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: active ? "#fff" : theme.colors.primary,
                    },
                  ]}
                >
                  <AppText
                    weight="bold"
                    style={[
                      styles.badgeText,
                      {
                        color: active ? theme.colors.primary : "#fff",
                      },
                    ]}
                  >
                    {count}
                  </AppText>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* LOADING (History tab) */}
      {activeTab === "history" && historyLoading && (
        <View style={styles.emptyContainer}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <AppText color="textMuted" style={{ marginTop: 12 }}>
            Loading booking history...
          </AppText>
        </View>
      )}

      {/* EMPTY STATE */}
      {empty && !(activeTab === "history" && historyLoading) && (
        <View style={styles.emptyContainer}>
          <View style={styles.emptyCircle}>
            <Ionicons
              name={
                activeTab === "ongoing"
                  ? "construct-outline"
                  : activeTab === "manualAssignment"
                    ? "person-add-outline"
                    : activeTab === "upcoming"
                      ? "calendar-outline"
                      : "checkmark-done-outline"
              }
              size={40}
              color="#9CA3AF"
            />
          </View>
          <AppText weight="bold" size="h3" style={{ marginTop: 12 }}>
            {getEmptyText().title}
          </AppText>
          <AppText
            color="textMuted"
            style={{ marginTop: 6, textAlign: "center", width: "70%", lineHeight: 20 }}
          >
            {getEmptyText().subtitle}
          </AppText>
          <TouchableOpacity
            style={{
              marginTop: 18,
              backgroundColor: theme.colors.primary,
              paddingHorizontal: 20,
              paddingVertical: 11,
              borderRadius: 12,
            }}
            onPress={() => navigation.navigate("ServiceTab", { screen: "MainServiceScreen" })}
            activeOpacity={0.85}
          >
            <AppText weight="bold" style={{ color: "#FFFFFF", fontSize: 14 }}>
              Explore Services
            </AppText>
          </TouchableOpacity>
        </View>
      )}


      {/* LIST */}
      {!empty && !(activeTab === "history" && historyLoading) && (
        <FlatList
          data={data}
          keyExtractor={(item) => String(item._id || item.id)}
          style={[styles.list, activeTab === "history" && { marginTop: 20 }]}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 90 }]}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => {
            if (activeTab === "recurring") {
              return (
                <PlanCard
                  plan={item}
                  onPress={() => {
                    navigation.navigate("HomeTab", {
                      screen: "RecurringPlans",
                      params: {
                        screen: "PlanDetails",
                        params: { planId: item.id }
                      }
                    });
                  }}
                  onPauseToggle={() => useRecurringStore.getState().pausePlan(item.id)}
                  onSkipNext={() => useRecurringStore.getState().skipNextVisit(item.id)}
                  onReschedule={() => {
                    navigation.navigate("HomeTab", {
                      screen: "RecurringPlans",
                      params: {
                        screen: "PlanDetails",
                        params: { planId: item.id }
                      }
                    });
                  }}
                  onEdit={() => {
                    navigation.navigate("HomeTab", {
                      screen: "RecurringPlans",
                      params: {
                        screen: "RecurringBooking",
                        params: { editPlanId: item.id }
                      }
                    });
                  }}
                  onCancel={() => useRecurringStore.getState().cancelPlan(item.id)}
                  style={{ marginBottom: 16 }}
                />
              );
            }
            return (
              <BookingListCard
                booking={item}
                onPress={() => handleCardPress(item)}
                onPayRemainingPress={() =>
                  navigation.navigate("BookingDetails", {
                    bookingId: String(item._id),
                    activeTab,
                    openPayment: true,
                  })
                }
                onReviewPress={() =>
                  navigation.navigate("Review", { bookingId: String(item._id) })
                }
              />
            );
          }}
        />
      )}
    </View>
  );
}


/* ------------ STYLES ------------- */

const createStyles = (theme: any) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 16,
      paddingTop: 16,
    },
    headerRow: {
      marginBottom: 12,
      flexShrink: 0,
    },
    tabScrollStyle: {
      height: 52,
      marginBottom: 12,
      flexShrink: 0,
      flexGrow: 0,
    },
    tabRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingRight: 16,
    },
    tabButton: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      borderWidth: 1,
    },
    badge: {
      marginLeft: 6,
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4,
    },
    badgeText: {
      fontSize: 10,
      lineHeight: 12,
    },
    list: {
      flex: 1,
    },
    listContent: {
      paddingBottom: 40,
    },
    emptyContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    emptyCircle: {
      width: 96,
      height: 96,
      borderRadius: 48,
      backgroundColor: "#F3F4F6",
      alignItems: "center",
      justifyContent: "center",
    },
  });
