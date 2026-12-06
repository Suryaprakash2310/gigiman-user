import AppText from '@/src/components/ui/AppText';
import { useTheme } from '@/src/theme/useTheme';
import React from 'react';
import { ActivityIndicator, TouchableOpacity, View } from 'react-native';
import { Attempt, CheckoutBooking } from './checkout';
import { canPay, CapacityStatus, checkoutStatus, checkoutTerms, isResolved } from './contract';

export function CheckoutStatusText({ status, hasEvidence, assignmentStatus }: {
  status: CapacityStatus; hasEvidence?: boolean; assignmentStatus?: string;
}) {
  const deadline = status.holdExpiresAt && new Date(status.holdExpiresAt);
  return (
    <>
      <AppText size="body" weight="bold">{checkoutStatus(status, hasEvidence, assignmentStatus)}</AppText>
      {canPay(status) && deadline && Number.isFinite(+deadline) && (
        <AppText size="caption" color="textMuted">
          Checkout deadline {deadline.toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
          })} IST
        </AppText>
      )}
    </>
  );
}

export function CheckoutTerms({ status }: { status?: CapacityStatus }) {
  const { start, end, amount } = checkoutTerms(status);
  return (
    <>
      {start && <AppText size="caption" color="textMuted">Service starts {start}</AppText>}
      {end && <AppText size="caption" color="textMuted">Service ends {end}</AppText>}
      {amount && <AppText>Payment total {amount}</AppText>}
    </>
  );
}

interface Props {
  attempt?: Attempt;
  booking?: CheckoutBooking;
  busy: boolean;
  error?: string;
  onRefresh: () => void;
  onPay: () => void;
  onCancel: () => void;
  onDetails: (booking: CheckoutBooking) => void;
  onAcknowledge: () => void;
}

export function CheckoutPanel({
  attempt, booking, busy, error, onRefresh, onPay, onCancel, onDetails, onAcknowledge,
}: Props) {
  const { theme } = useTheme();
  const status = booking?.capacityCheckout;
  const action = (title: string, onPress: () => void) => (
    <TouchableOpacity disabled={busy} onPress={onPress} accessibilityRole="button" style={{ paddingVertical: 8 }}>
      <AppText color="primary" weight="semibold">{title}</AppText>
    </TouchableOpacity>
  );
  return (
    <View style={{
      margin: 16, padding: 12, gap: 6, borderWidth: 1, borderColor: theme.colors.border,
      borderRadius: theme.radius.md, backgroundColor: theme.colors.surface,
    }}>
      {status ? <CheckoutStatusText status={status} hasEvidence={Boolean(attempt?.evidence)} assignmentStatus={booking?.assignmentStatus} /> : (
        <AppText weight="bold">{attempt ? 'Checking your saved checkout' : busy || error ? 'Checkout recovery' : 'No saved checkout'}</AppText>
      )}
      {booking?.bookingCode && <AppText>{booking.bookingCode}</AppText>}
      <CheckoutTerms status={status} />
      {error && <AppText size="caption" color="textMuted">{error}</AppText>}
      {busy && <ActivityIndicator color={theme.colors.primary} />}
      {action('Check status', onRefresh)}
      {!error && canPay(status) && !attempt?.evidence &&
        !['paid', 'completed'].includes(booking?.paymentStatus || '') && action('Continue payment', onPay)}
      {booking && action('View booking', () => onDetails(booking))}
      {booking && status && !status.cancellationState && !status.refundState &&
        status.paymentState !== 'ABANDONED' && status.paymentState !== 'CAPTURED_UNALLOCATED' &&
        action('Request cancellation', onCancel)}
      {isResolved(status) && action('Finish checkout', onAcknowledge)}
    </View>
  );
}
