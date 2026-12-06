const DEV_API = 'http://10.191.6.29:5000/api';
const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/i;
const privateSuffix = /\.(?:localhost|local|localdomain|internal|lan|home|test|invalid|example|onion)$/i;

/** @param {string} value @param {string} name @param {boolean} development @param {boolean} api */
function endpoint(value, name, development, api) {
  const parts = /^(https?):\/\/([a-z0-9.-]+)(?::([1-9]\d{0,4}))?(\/api)?\/?$/i.exec(value);
  const port = parts?.[3];
  if (!parts || Boolean(parts[4]) !== api || (port && Number(port) > 65535) ||
    (!development && (parts[1] !== 'https' || !dnsName.test(parts[2]) || privateSuffix.test(parts[2])))) {
    throw new Error(name + (api ? ' must be an HTTP(S) URL ending in /api' : ' must be an HTTP(S) origin') +
      (development ? '.' : ' with public DNS and HTTPS in release builds.'));
  }
  return value.replace(/\/$/, '');
}

/**
 * @param {{api?: string, socket?: string, mapbox?: string}} values
 * @param {boolean} development
 */
function resolveEnvironment(values, development) {
  const missing = [];
  if (!development) {
    if (!values.api) missing.push('EXPO_PUBLIC_API_BASE_URL');
    if (!values.socket) missing.push('EXPO_PUBLIC_SOCKET_URL');
    if (!values.mapbox) missing.push('EXPO_PUBLIC_MAPBOX_TOKEN');
  }
  if (missing.length) throw new Error('Missing release configuration: ' + missing.join(', '));

  const api = endpoint(values.api || DEV_API, 'EXPO_PUBLIC_API_BASE_URL', development, true);
  const socket = endpoint(values.socket || api.slice(0, -4), 'EXPO_PUBLIC_SOCKET_URL', development, false);
  if (values.mapbox && !/^pk\.[\w-]+\.[\w-]+$/.test(values.mapbox)) {
    throw new Error('EXPO_PUBLIC_MAPBOX_TOKEN must be a public Mapbox token.');
  }
  return { api, socket, mapbox: values.mapbox || '' };
}

module.exports = { resolveEnvironment };
