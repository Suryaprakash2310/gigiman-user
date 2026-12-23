import React, { useEffect } from 'react';
import messaging from '@react-native-firebase/messaging';
import * as Location from 'expo-location';
import { AppState, InteractionManager, PermissionsAndroid, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ThemeProvider } from './src/theme/ThemeProvider';
import { AuthProvider } from './src/context/AuthContext';
import RootNavigation from './src/navigation/RootNavigation';
import { BookingProvider } from './src/context/BookingContext';
import { CartProvider } from './src/context/CartContext';
import { SocketProvider } from './src/socket/SocketProvider';
import { NotificationProvider } from './src/context/NotificationContext';
import { AlertProvider } from './src/context/AlertContext';
import UpdateRequired from './src/features/appUpdate/UpdateRequired';

export default function App() {
  useEffect(() => {
    let cancelled = false;
    let appStateSub: { remove: () => void } | null = null;
    let interactionTask: { cancel: () => void } | null = null;

    const requestPermissions = async (retryCount = 0) => {
      if (cancelled) return;
      try {
        // 1. Request Notification Permission
        if (Platform.OS === 'android' && typeof Platform.Version === 'number' && Platform.Version >= 33) {
          const alreadyGranted = await PermissionsAndroid.check(
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
          );
          if (!alreadyGranted) {
            await PermissionsAndroid.request(
              PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
            );
          }
        } else {
          await messaging().requestPermission();
        }
      } catch (err: any) {
        const msg = String(err?.message || err);
        if (msg.includes('not attached to an Activity') && retryCount < 3 && !cancelled) {
          setTimeout(() => { void requestPermissions(retryCount + 1); }, 500);
          return;
        }
        console.error('Failed to request notification permission:', err);
      }

      if (cancelled) return;
      try {
        // 2. Request Location Permission
        const { status } = await Location.requestForegroundPermissionsAsync();
        
        if (status === 'granted') {
          // Trigger the native GPS/Location Accuracy enabler popup immediately on startup
          await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }).catch(() => {
            // Ignore error if user taps "No, thanks"
          });
        }
      } catch (err) {
        console.error('Failed to request location permission:', err);
      }
    };

    const schedulePermissions = () => {
      interactionTask = InteractionManager.runAfterInteractions(() => {
        void requestPermissions();
      });
    };

    if (AppState.currentState === 'active') {
      schedulePermissions();
    } else {
      appStateSub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          appStateSub?.remove();
          appStateSub = null;
          schedulePermissions();
        }
      });
    }

    // Foreground notification handler
    const unsubscribe = messaging().onMessage(async () => {});
    return () => {
      cancelled = true;
      appStateSub?.remove();
      interactionTask?.cancel();
      unsubscribe();
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AuthProvider>
          <CartProvider>
            <BookingProvider>
              <SocketProvider>
                <ThemeProvider>
                  <NotificationProvider>
                    <AlertProvider>
                      <RootNavigation />
                      <UpdateRequired />
                      <StatusBar style="auto" />
                    </AlertProvider>
                  </NotificationProvider>
                </ThemeProvider>
              </SocketProvider>
            </BookingProvider>
          </CartProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
