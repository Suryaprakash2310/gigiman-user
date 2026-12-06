const { resolveEnvironment } = require('../src/config/environment');

if (process.argv.includes('--production') || process.env.EAS_BUILD_PROFILE === 'production' ||
  process.env.GIGIMAN_REQUIRE_PRODUCTION_ENV === '1') {
  try {
    resolveEnvironment({
      api: process.env.EXPO_PUBLIC_API_BASE_URL,
      socket: process.env.EXPO_PUBLIC_SOCKET_URL,
      mapbox: process.env.EXPO_PUBLIC_MAPBOX_TOKEN,
    }, false);
    console.log('GIGIMAN production environment configuration is valid.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
