const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

for (const extension of ['.ts', '.tsx']) {
  require.extensions[extension] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
}

const {
  getApprovedExtraServices,
  hasApprovedExtraServices,
  getRemainingPaymentAmount,
  shouldShowRemainingPaymentButton,
} = require('../src/utils/bookingPayment');

function loadMocked(path, mocks) {
  const load = Module._load;
  delete require.cache[require.resolve(path)];
  Module._load = function (name, ...args) {
    return Object.hasOwn(mocks, name) ? mocks[name] : load.call(this, name, ...args);
  };
  try {
    return require(path);
  } finally {
    Module._load = load;
  }
}

test('shows remaining payment amount when extra service leaves a partial balance', () => {
  const booking = {
    _id: 'booking-extra-1',
    serviceCategoryName: 'Home Cleaning',
    address: 'Trichy',
    status: 'in_progress',
    totalPrice: 799,
    paymentStatus: 'partially_paid',
    remainingAmount: 250,
    extraServices: [
      { _id: 'ext-1', serviceName: 'Balcony Wash', price: 250, status: 'APPROVED' },
    ],
  };

  assert.equal(hasApprovedExtraServices(booking), true);
  assert.equal(getApprovedExtraServices(booking).length, 1);
  assert.equal(getRemainingPaymentAmount(booking), 250);
  assert.equal(shouldShowRemainingPaymentButton(booking), true);
});

test('shows remaining payment for confirmed capacityCheckout booking after adding extra service', () => {
  const booking = {
    _id: 'booking-cap-extra',
    serviceCategoryName: 'Home Helper',
    address: 'Trichy',
    status: 'in_progress',
    totalPrice: 549,
    paymentStatus: 'partially_paid',
    remainingAmount: 300,
    capacityCheckout: {
      paymentState: 'CONFIRMED',
      fulfillmentState: 'ASSIGNED',
    },
    extraServices: [
      { _id: 'ext-2', serviceName: 'Utensil Cleaning', price: 300, status: 'APPROVED' },
    ],
  };

  assert.equal(getRemainingPaymentAmount(booking), 300);
  assert.equal(shouldShowRemainingPaymentButton(booking), true);
});

test('never shows remaining payment for paid, cancelled, refunded, or unconfirmed capacity bookings', () => {
  assert.equal(
    shouldShowRemainingPaymentButton({
      _id: 'b-paid',
      serviceCategoryName: 'Cleaning',
      address: 'Trichy',
      status: 'in_progress',
      paymentStatus: 'paid',
      remainingAmount: 0,
      extraServices: [{ _id: 'e1', serviceName: 'Extra', price: 200, status: 'APPROVED' }],
    }),
    false
  );

  assert.equal(
    shouldShowRemainingPaymentButton({
      _id: 'b-cancelled',
      serviceCategoryName: 'Cleaning',
      address: 'Trichy',
      status: 'cancelled',
      paymentStatus: 'partially_paid',
      remainingAmount: 200,
    }),
    false
  );

  assert.equal(
    shouldShowRemainingPaymentButton({
      _id: 'b-unallocated',
      serviceCategoryName: 'Home Helper',
      address: 'Trichy',
      status: 'manual_assign',
      paymentStatus: 'partially_paid',
      remainingAmount: 200,
      capacityCheckout: {
        paymentState: 'CAPTURED_UNALLOCATED',
        fulfillmentState: 'NONE',
      },
    }),
    false
  );

  assert.equal(
    shouldShowRemainingPaymentButton({
      _id: 'b-refund-pending',
      serviceCategoryName: 'Home Helper',
      address: 'Trichy',
      status: 'in_progress',
      paymentStatus: 'partially_paid',
      remainingAmount: 200,
      capacityCheckout: {
        paymentState: 'CONFIRMED',
        fulfillmentState: 'ASSIGNED',
        refundState: 'PENDING',
      },
    }),
    false
  );
});

test('BookingListCard renders Pay Remaining button in booking tab when extra service has remaining balance', () => {
  const primitive = (tag) =>
    function Primitive({ children, onPress, accessibilityRole }) {
      return React.createElement(tag, { onPress, role: accessibilityRole }, children);
    };

  const BookingListCard = loadMocked('../src/components/BookingListCard.tsx', {
    'react-native': {
      View: primitive('div'),
      StyleSheet: { create: (value) => value },
      TouchableOpacity: primitive('button'),
      Platform: { OS: 'android' },
    },
    '@expo/vector-icons': { Ionicons: primitive('span') },
    'expo-linear-gradient': { LinearGradient: primitive('div') },
    '@/src/components/BookingProcessTracker': primitive('div'),
    '@/src/components/ui/AppCard': primitive('div'),
    '@/src/components/ui/AppText': primitive('span'),
    '@/src/theme/useTheme': {
      useTheme: () => ({
        theme: { colors: { primary: '#0D9488', text: '#0F172A', border: '#E2E8F0' } },
      }),
    },
    '@/src/features/homeHelper/contract': require('../src/features/homeHelper/contract'),
    '@/src/utils/bookingPayment': require('../src/utils/bookingPayment'),
  }).default;

  const withExtra = renderToStaticMarkup(
    React.createElement(BookingListCard, {
      booking: {
        _id: 'booking-1',
        serviceCategoryName: 'Home Cleaning',
        address: 'Trichy',
        status: 'in_progress',
        totalPrice: 799,
        paymentStatus: 'partially_paid',
        remainingAmount: 250,
        extraServices: [
          { _id: 'ext-1', serviceName: 'Balcony Wash', price: 250, status: 'APPROVED' },
        ],
      },
      onPress: () => {},
      onPayRemainingPress: () => {},
    })
  );

  assert.match(withExtra, /Pay Remaining ₹250 \(Extra Service\)/);

  const fullyPaid = renderToStaticMarkup(
    React.createElement(BookingListCard, {
      booking: {
        _id: 'booking-2',
        serviceCategoryName: 'Home Cleaning',
        address: 'Trichy',
        status: 'in_progress',
        totalPrice: 799,
        paymentStatus: 'paid',
        remainingAmount: 0,
      },
      onPress: () => {},
      onPayRemainingPress: () => {},
    })
  );

  assert.doesNotMatch(fullyPaid, /Pay Remaining/);
});
