import axios from 'axios';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { API_BASE_URL } from '@/src/config/env';
import { createUpdateMonitor } from './policy';

const platform = Platform.OS === 'android' || Platform.OS === 'ios' ? Platform.OS : undefined;
const native = platform ? requireOptionalNativeModule<Pick<typeof import('expo-application'),
  'nativeApplicationVersion' | 'nativeBuildVersion'>>('ExpoApplication') : null;
const { nativeApplicationVersion, nativeBuildVersion } = native ?? {};
const installed = nativeApplicationVersion && nativeBuildVersion ?
  { version: nativeApplicationVersion, build: nativeBuildVersion } : undefined;

export const versionHeaders = platform && installed ? {
  'X-Gigiman-Platform': platform,
  'X-Gigiman-Version': installed.version,
  'X-Gigiman-Build': installed.build,
} : undefined;

export const updateMonitor = platform && installed ? createUpdateMonitor(platform, installed, async () => {
  const { data } = await axios.get(API_BASE_URL + '/app-version/customer/' + platform, { timeout: 6_000 });
  return data?.success === true ? data.policy : undefined;
}) : undefined;

export const blockNewBooking = () => updateMonitor?.blockNewBooking() ?? false;
