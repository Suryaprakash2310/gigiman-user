import React from "react";
import { View, TouchableOpacity, StyleSheet } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useBooking } from "@/src/context/BookingContext";
import { getResumeBookingScreen } from '@/src/features/homeHelper/api';
import AppText from "@/src/components/ui/AppText";

export default function ResumeBar() {
  const navigation = useNavigation<any>();
  const { activeBookings, getLatestActiveBooking } = useBooking();

  if (activeBookings.length === 0) return null;

  const latest = getLatestActiveBooking();
  if (!latest) return null;

  const handlePress = async () => {
    if (latest.capacityCheckout) {
      navigation.navigate("BookingTab", { screen: "BookingDetails", params: { bookingId: latest._id } });
    } else if (latest.status === "searching") {
      const screen = await getResumeBookingScreen(latest._id);
      navigation.navigate("BookingTab", { screen, params: { bookingId: latest._id } });
    }
    else if (
      [
        "accepted",
        "assigned",
        "provider_started_trip",
        "provider_on_the_way",
        "provider_arrived",
        "otp",
        "otp_verified",
        "in_progress",
      ].includes(latest.status)
    ) {
      navigation.navigate("BookingTab", { screen: "BookingDetails", params: { bookingId: latest._id } });
    }
    else {
      navigation.navigate("BookingTab", {
        screen: "MyBookings",
        params: { tab: "ongoing" }
      });
    }
  };

  return (
    <TouchableOpacity style={styles.container} onPress={handlePress}>
      <AppText weight="bold">
        {activeBookings.length} Active Booking{activeBookings.length > 1 ? "s" : ""}
      </AppText>
      <AppText size="small">Tap to Resume</AppText>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    bottom: 20,
    left: 20,
    right: 20,
    padding: 16,
    borderRadius: 14,
    backgroundColor: "#16A34A",
    elevation: 8,
  },
});
