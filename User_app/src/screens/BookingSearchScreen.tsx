import { Ionicons } from "@expo/vector-icons";
import { RouteProp, useNavigation, useRoute } from "@react-navigation/native";
import React, { useEffect, useRef, useState } from "react";
import { Alert, Dimensions, StyleSheet, TouchableOpacity, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming
} from "react-native-reanimated";
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import AppText from "@/src/components/ui/AppText";
import { useBooking } from "@/src/context/BookingContext";
import { BookingParamList } from "@/src/navigation/stacks/BookingStack";
import { BookingAPI } from "@/src/api/booking.api";
import { useTheme } from "@/src/theme/useTheme";
import api from "../api/client";
import { BookingAPI } from "../api/booking.api";
import { mapBookingToBookingItem } from "../utils/mapBooking";
import CancellationModal from "@/src/components/CancellationModal";

type Route = RouteProp<BookingParamList, "Searching">;

const { width } = Dimensions.get('window');

// Reusable Orbit Ring Component
const OrbitRing = ({
  size,
  direction = 'cw',
  duration = 10000,
  children,
  delay = 0
}: {
  size: number;
  direction?: 'cw' | 'ccw';
  duration?: number;
  children?: React.ReactNode;
  delay?: number;
}) => {
  const rotation = useSharedValue(0);
  const { theme } = useTheme();

  useEffect(() => {
    rotation.value = withDelay(delay, withRepeat(
      withTiming(direction === 'cw' ? 360 : -360, {
        duration,
        easing: Easing.linear
      }),
      -1,
      false
    ));
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }]
  }));

  return (
    <View style={[
      styles.ringContainer,
      { width: size, height: size, borderRadius: size / 2 }
    ]}>

      <View style={[
        styles.ringBorder,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderColor: theme.colors.border
        }
      ]} />

      <Animated.View style={[
        StyleSheet.absoluteFillObject,
        { justifyContent: 'center', alignItems: 'center' },
        animatedStyle
      ]}>
        {children}
      </Animated.View>
    </View>
  );
};

// Reusable Satellite Icon (The orbiting elements)
const Satellite = ({ icon, color, offset, iconSize = 24 }: { icon: any; color: string; offset: number, iconSize?: number }) => {
  return (
    <View style={[styles.satellite, { transform: [{ translateY: -offset }] }]}>
      <View style={[styles.satelliteInner, { backgroundColor: color }]}>
        <Ionicons name={icon} size={iconSize} color="white" />
      </View>
    </View>
  );
};

// Center Pulse Core
const PulseCore = ({ icon, color }: { icon: any; color: string }) => {
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = withRepeat(
      withSequence(
        withTiming(1.2, { duration: 1000 }),
        withTiming(1, { duration: 1000 })
      ),
      -1,
      true
    );
  }, []);

  const style = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }]
  }));

  return (
    <Animated.View style={[styles.core, { backgroundColor: color }, style]}>
      <Ionicons name={icon} size={40} color="white" />
    </Animated.View>
  );
};

// Radar Wave Expanding Animation
const RadarPulseWave = ({ delay = 0 }: { delay?: number }) => {
  const scale = useSharedValue(0.3);
  const opacity = useSharedValue(0.7);
  const { theme } = useTheme();

  useEffect(() => {
    scale.value = withDelay(
      delay,
      withRepeat(
        withTiming(2.2, { duration: 2400, easing: Easing.out(Easing.ease) }),
        -1,
        false
      )
    );
    opacity.value = withDelay(
      delay,
      withRepeat(
        withTiming(0, { duration: 2400, easing: Easing.out(Easing.ease) }),
        -1,
        false
      )
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  return (
    <Animated.View
      style={[
        styles.radarWave,
        {
          borderColor: theme.colors.primary,
          backgroundColor: theme.colors.primary + "18",
        },
        animatedStyle,
      ]}
    />
  );
};

// Live Scanning Loading Bar
const LiveScanningBar = () => {
  const progress = useSharedValue(0);
  const { theme } = useTheme();

  useEffect(() => {
    progress.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 1400, easing: Easing.inOut(Easing.ease) })
      ),
      -1,
      true
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    width: `${25 + progress.value * 65}%`,
    opacity: 0.7 + progress.value * 0.3,
  }));

  return (
    <View style={styles.scanningTrack}>
      <Animated.View
        style={[
          styles.scanningBar,
          { backgroundColor: theme.colors.primary },
          animatedStyle,
        ]}
      />
    </View>
  );
};

export default function BookingSearchScreen() {
  const route = useRoute<Route>();
  const navigation = useNavigation<any>();
  const { bookingId } = route.params;
  const { bookings, watchBooking, allowLegacyEvent, refreshBooking } = useBooking();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const booking = bookings.find(item => item._id === bookingId);
  const unpaid = ["pending", "unpaid"].includes(booking?.paymentStatus || "");
  const searchMessage = unpaid ? "Waiting for payment..." : "Searching for a service provider?";
  const redirectedRef = useRef<string | undefined>(undefined);
  const [cancelModalVisible, setCancelModalVisible] = useState(false);




  useEffect(() => watchBooking(bookingId), [bookingId, watchBooking]);

  useEffect(() => {
    if (!booking || redirectedRef.current === bookingId || !navigation.isFocused()) return;
    const assigned = ["accepted", "assigned", "provider_started_trip", "provider_on_the_way",
      "provider_arrived", "otp", "otp_verified", "in_progress", "completed"].includes(booking.status);
    if (booking.capacityCheckout || (!unpaid && assigned)) {
      redirectedRef.current = bookingId;
      navigation.replace("BookingDetails", { bookingId });
    } else if (!unpaid && (booking.assignmentStatus === "FAILED" || booking.status === "manual_assign")) {
      redirectedRef.current = bookingId;
      navigation.replace("BookingsMain", { activeTab: "manualAssignment" });
    }
  }, [booking, bookingId, navigation, unpaid]);
  const cancelInFlight = useRef(false);
  const handleCancelConfirm = async (reason: string) => {
    if (cancelInFlight.current) return;
    setCancelModalVisible(false);
    if (!allowLegacyEvent(bookingId)) {
      navigation.replace("BookingDetails", { bookingId });
    };

    socket.on("otp-generated", onOtpGenerated);

    return () => {
      socket.off("otp-generated", onOtpGenerated);
    };
  }, []);

  const handleCancelConfirm = async (reason: string) => {
    setCancelModalVisible(false);
    try {
      const res = await BookingAPI.cancelBooking(bookingId, reason);
      if (res?.booking) {
        upsertBooking(mapBookingToBookingItem(res.booking));
      }
    } catch (err) {
      console.warn("Search cancel booking API error:", err);
    }
    if (socket && socket.connected) {
      socket.emit("user-cancel-booking", { bookingId, reason, cancelReason: reason });
    }
    cancelBooking(bookingId, reason);
    navigation.navigate("BookingsMain", { activeTab: "history" });
  };

  const handleShowInfo = () => {
    Alert.alert(
      "Search Options",
      "What would you like to do?",
      [
        { text: "Close", style: "cancel" },
        {
          text: "Cancel Booking",
          style: "destructive",
          onPress: () => {
            const currentBooking = bookings.find((b) => b._id === bookingId);
            if (currentBooking) {
              const isScheduledBooking = currentBooking.isScheduled || currentBooking.status === 'scheduled';
              const scheduleTimeStr = currentBooking.scheduleDateTime;

              if (isScheduledBooking && scheduleTimeStr) {
                const scheduledTime = new Date(scheduleTimeStr).getTime();
                const currentTime = Date.now();
                const oneDayInMs = 24 * 60 * 60 * 1000;
                if (scheduledTime - currentTime < oneDayInMs) {
                  Alert.alert(
                    "Cannot Cancel Booking",
                    "Scheduled bookings can only be cancelled at least 24 hours (1 day) before the scheduled time.",
                    [{ text: "OK" }]
                  );
                  return;
                }
              }
            }
            setCancelModalVisible(true);
          }
        }
      ]
    );
  };



  return (
    <View style={[styles.container, { paddingTop: insets.top, backgroundColor: theme.colors.background }]}>
      <TouchableOpacity
        style={[styles.backButton, { top: insets.top + 12 }]}
        onPress={() => navigation.replace("BookingsMain")}
        activeOpacity={0.7}
      >
        <Ionicons name="chevron-back" size={22} color={theme.colors.text} />
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.infoButton, { top: insets.top + 12 }]}
        onPress={handleShowInfo}
        activeOpacity={0.7}
      >
        <Ionicons name="information-circle-outline" size={26} color={theme.colors.text} />
      </TouchableOpacity>
      <View style={styles.orbitContainer}>
        {/* Animated Radar Pulse Waves */}
        <RadarPulseWave delay={0} />
        <RadarPulseWave delay={800} />
        <RadarPulseWave delay={1600} />

        {/* Outer Ring - Slow */}
        <OrbitRing size={width * 0.85} duration={15000} direction="ccw">
          <Satellite icon="build" color="#8B5CF6" offset={width * 0.425} />
          <Satellite icon="color-palette" color="#EC4899" offset={-(width * 0.425)} />
        </OrbitRing>

        {/* Middle Ring - Medium */}
        <OrbitRing size={width * 0.6} duration={10000} direction="cw" delay={1000}>
          <Satellite icon="construct" color="#F59E0B" offset={width * 0.3} />
        </OrbitRing>

        {/* Inner Ring - Fast */}
        <OrbitRing size={width * 0.35} duration={6000} direction="ccw" delay={2000}>
          <Satellite icon="flash" color="#10B981" offset={width * 0.175} iconSize={18} />
          <Satellite icon="water" color="#3B82F6" offset={-(width * 0.175)} iconSize={18} />
        </OrbitRing>

        {/* Core */}
        <PulseCore icon="search" color={theme.colors.primary} />
      </View>

      <View style={styles.textContainer}>
        <AppText weight="bold" size="h2" style={{ textAlign: 'center', marginBottom: 8, color: theme.colors.text }}>
          {searchMessage}
        </AppText>
        <AppText color="textMuted" style={{ textAlign: 'center', marginBottom: 16 }}>
          Please wait while we connect you to GigiMan network
        </AppText>
        <LiveScanningBar />
      </View>
      <CancellationModal
        visible={cancelModalVisible}
        onConfirm={handleCancelConfirm}
        onCancel={() => setCancelModalVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: 'hidden',
  },
  orbitContainer: {
    width: width,
    height: width,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  radarWave: {
    position: 'absolute',
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 1.5,
  },
  ringContainer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringBorder: {
    position: 'absolute',
    borderWidth: 1,
    opacity: 0.2, // Subtle rings
    borderStyle: 'dashed',
  },
  satellite: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  satelliteInner: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
    elevation: 6,
  },
  core: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 10,
  },
  textContainer: {
    marginTop: 60,
    paddingHorizontal: 30,
    alignItems: 'center',
    width: '100%',
  },
  scanningTrack: {
    width: 140,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
    alignItems: 'center',
    marginTop: 6,
  },
  scanningBar: {
    height: '100%',
    borderRadius: 2,
  },
  backButton: {
    position: 'absolute',
    left: 16,
    zIndex: 20,
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoButton: {
    position: 'absolute',
    right: 16,
    zIndex: 20,
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  }
});
