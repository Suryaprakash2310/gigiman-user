import { resolveEnvironment } from './environment';

const config = resolveEnvironment({
  api: process.env.EXPO_PUBLIC_API_BASE_URL,
  socket: process.env.EXPO_PUBLIC_SOCKET_URL,
  mapbox: process.env.EXPO_PUBLIC_MAPBOX_TOKEN,
}, __DEV__);

export const API_BASE_URL = config.api;
export const API_ORIGIN = config.api.slice(0, -4);
export const SOCKET_URL = config.socket;
export const MAPBOX_ACCESS_TOKEN = config.mapbox;
