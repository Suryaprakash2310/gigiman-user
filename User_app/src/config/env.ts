const backendOrigin = __DEV__ ? 'http://10.97.232.29:5000' : 'http://10.97.232.29:5000';

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL || process.env.API_BASE_URL || `${backendOrigin}/api`;
export const SOCKET_URL =
  process.env.EXPO_PUBLIC_SOCKET_URL || process.env.SOCKET_URL || API_BASE_URL.replace(/\/api\/?$/, '');
export const MAPBOX_ACCESS_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN!;
