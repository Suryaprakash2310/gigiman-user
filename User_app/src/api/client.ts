// src/api/client.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { API_BASE_URL } from '../config/env';
import { isNewBookingRequest } from '@/src/features/appUpdate/policy';
import { blockNewBooking, updateMonitor, versionHeaders } from '@/src/features/appUpdate/runtime';

import { DeviceEventEmitter } from 'react-native';

declare module 'axios' {
  interface AxiosRequestConfig {
    inlineServerErrors?: boolean;
  }
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000, // 30s — handles Render free-tier cold start delays
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use(async (config) => {
  if (config.url?.startsWith('/') && !config.url.startsWith('//')) {
    if (versionHeaders) config.headers.set(versionHeaders);
    if (isNewBookingRequest(config.method, config.url, config.headers.get('Idempotency-Key')) && blockNewBooking()) {
      throw Object.assign(new Error('Update GIGIMAN to make a new booking.'), { code: 'APP_UPDATE_REQUIRED' });
    }
  }
  const token = await AsyncStorage.getItem('gg_access_token');
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    if (error?.response?.status === 426 && error.response.data?.code === 'APP_UPDATE_REQUIRED') {
      updateMonitor?.applyRejection(error.response.data.policy);
      return Promise.reject(error);
    }
    if (error?.code === 'APP_UPDATE_REQUIRED') return Promise.reject(error);
    //console.error('API ERROR:', error?.response?.data || error.message);
    if (error?.response?.status === 401) {
      // ⛔ Only emit FORCE_LOGOUT when the user was already fully verified.
      // A new user receives a tempToken before completing their profile.
      // If we emit FORCE_LOGOUT for their 401s, they get sent back to the
      // onboarding slider instead of staying on the profile completion screen.
      try {
        const savedUser = await AsyncStorage.getItem('gg_user');
        const parsedUser = savedUser ? JSON.parse(savedUser) : null;
        const currentToken = await AsyncStorage.getItem('gg_access_token');
        if (parsedUser?.isVerified && currentToken && error.config?.headers?.Authorization === `Bearer ${currentToken}`) {
          DeviceEventEmitter.emit('FORCE_LOGOUT');
        }
      } catch {
        // If we can't read the stored user, don't force logout.
      }
    }
    if (!error.config?.inlineServerErrors && (
      !error.response ||
      error.message === 'Network Error' ||
      error.code === 'ERR_NETWORK' ||
      error?.response?.status >= 500
    )) {
      DeviceEventEmitter.emit('SERVER_ERROR_500');
    }
    return Promise.reject(error);
  }
);

export default api;
