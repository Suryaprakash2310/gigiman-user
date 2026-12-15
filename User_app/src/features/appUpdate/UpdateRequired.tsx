import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, AppState, Linking, Modal, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppButton from '@/src/components/ui/AppButton';
import AppText from '@/src/components/ui/AppText';
import { useTheme } from '@/src/theme/useTheme';
import { watchPolicyLifecycle } from './policy';
import { updateMonitor } from './runtime';

function UpdateScreen({ monitor }: { monitor: NonNullable<typeof updateMonitor> }) {
  const { theme } = useTheme();
  const state = useSyncExternalStore(monitor.subscribe, monitor.getSnapshot);
  const opening = useRef(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => watchPolicyLifecycle(monitor.refresh, listener => {
    const sub = AppState.addEventListener('change', listener);
    return () => sub.remove();
  }, AppState.currentState), [monitor]);

  const openStore = async () => {
    if (opening.current || !state.policy?.storeUrl) return;
    opening.current = true;
    try {
      await Linking.openURL(state.policy.storeUrl);
    } catch {
      Alert.alert('Store unavailable', 'Try opening your app store again or contact support.');
    } finally {
      opening.current = false;
    }
  };

  const contactSupport = () => {
    void Linking.openURL('mailto:support@gigiman.in?subject=GIGIMAN%20app%20update').catch(() => {
      Alert.alert('Contact support', 'Email support@gigiman.in for help with the update.');
    });
  };

  const checkAgain = async () => {
    setChecking(true);
    await monitor.refresh();
    setChecking(false);
  };

  return (
    <Modal visible={state.visible} animationType="fade" onRequestClose={monitor.dismiss}>
      <SafeAreaView style={[styles.screen, { backgroundColor: theme.colors.surface }]}>
        <View style={styles.content}>
          <Ionicons name="cloud-download-outline" size={52} color={theme.colors.primary} />
          <AppText weight="bold" color="primary">GIGIMAN</AppText>
          <AppText size="h1" weight="bold" style={styles.center}>Update required</AppText>
          <AppText color="textMuted" style={styles.center}>
            Update GIGIMAN to make new bookings. You can still manage existing bookings, payments and refunds.
          </AppText>
          {state.unavailable && (
            <AppText color="textMuted" style={styles.center}>
              We couldn&apos;t check the latest update status. Try again when you&apos;re connected.
            </AppText>
          )}
          <View style={styles.actions}>
            <AppButton title="Update Now" onPress={() => { void openStore(); }} />
            <AppButton title="Contact Support" variant="outline" onPress={contactSupport} />
            <AppButton title="Continue using GIGIMAN" variant="text" onPress={monitor.dismiss} />
            <AppButton title="Check again" variant="text" loading={checking} onPress={() => { void checkAgain(); }} />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export default function UpdateRequired() {
  return updateMonitor ? <UpdateScreen monitor={updateMonitor} /> : null;
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', padding: 24 },
  content: { width: '100%', maxWidth: 440, alignItems: 'center', alignSelf: 'center', gap: 12 },
  center: { textAlign: 'center' },
  actions: { width: '100%', marginTop: 16, gap: 10 },
});
