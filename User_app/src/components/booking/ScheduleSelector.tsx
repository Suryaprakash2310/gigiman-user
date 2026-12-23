import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AppText from '@/src/components/ui/AppText';
import { useTheme } from '@/src/theme/useTheme';
import apiClient from '@/src/api/client';
import { istDate, istTime, Slot } from '@/src/features/homeHelper/contract';

export interface ShiftSlotData {
  slotId: string;
  label: string;
  startHour: number;
  endHour: number;
  timeString: string;
  isAvailable: boolean;
  isPast?: boolean;
  isBufferRestricted?: boolean;
  availableWorkersCount: number;
}

export interface DaySlotData {
  date: string; // YYYY-MM-DD
  dayOfWeek: string;
  displayTitle: string;
  isToday: boolean;
  dayOffset: number;
  slots: ShiftSlotData[];
  acceptedSlotsCount?: number;
}

interface ScheduleSelectorProps {
  isInstant?: boolean;
  serviceCategoryId?: string;
  domainServiceId?: string;
  selectedDate: Date | null;
  selectedTime: Date | null;
  onDatePress?: () => void;
  onTimePress?: () => void;
  onSelectSlot?: (date: Date, time: Date, slotId: string, slotLabel: string) => void;
}

const LegacyScheduleSelector: React.FC<ScheduleSelectorProps> = ({
  isInstant = false,
  serviceCategoryId,
  domainServiceId,
  selectedDate,
  selectedTime,
  onDatePress,
  onTimePress,
  onSelectSlot,
}) => {
  const { theme } = useTheme();
  const styles = createStyles(theme);

  const [loading, setLoading] = useState<boolean>(true);
  const [daysData, setDaysData] = useState<DaySlotData[]>([]);
  const [isTimeBasedDomain, setIsTimeBasedDomain] = useState<boolean>(false);
  const [selectedScheduleDayIndex, setSelectedScheduleDayIndex] = useState<number>(0);

  // Helper to format startHour into clean "10:00 AM", "01:00 PM"
  const formatSlotTime = useCallback((startHour: number) => {
    const ampm = startHour >= 12 ? 'PM' : 'AM';
    const displayHour = startHour % 12 === 0 ? 12 : startHour % 12;
    return `${String(displayHour).padStart(2, '0')}:00 ${ampm}`;
  }, []);

  // Fetch 4-day horizon slots from backend API based strictly on available employees
  const fetchSlots = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/shift/slots/available', {
        params: {
          onlyAccepted: 'true',
          serviceCategoryId: serviceCategoryId && serviceCategoryId !== 'cart' ? serviceCategoryId : undefined,
          domainServiceId: domainServiceId || undefined,
        },
      });

      if (res?.data?.success && Array.isArray(res?.data?.data) && res.data.data.length > 0) {
        setDaysData(res.data.data);
        setIsTimeBasedDomain(res?.data?.domainServiceType === 'TIME_BASED');
      } else {
        setDaysData([]);
        setIsTimeBasedDomain(false);
      }
    } catch {
      setDaysData([]);
      setIsTimeBasedDomain(false);
    } finally {
      setLoading(false);
    }
  }, [serviceCategoryId, domainServiceId]);

  useEffect(() => {
    fetchSlots();
  }, [fetchSlots]);

  // Today data (dayOffset === 0)
  const todayData: DaySlotData | undefined = useMemo(() => {
    return daysData.find((d) => d.isToday) || daysData[0];
  }, [daysData]);

  // Future days for Schedule Later: Tomorrow, Next Day, After Next Day (EXCLUDES TODAY)
  const scheduleDays: DaySlotData[] = useMemo(() => {
    return daysData.filter((d) => !d.isToday);
  }, [daysData]);

  // Tomorrow data (dayOffset === 1)
  const tomorrowData: DaySlotData | undefined = useMemo(() => {
    return daysData.find((d) => d.dayOffset === 1) || scheduleDays[0];
  }, [daysData, scheduleDays]);

  // Today accepted slots check
  const todayAcceptedSlots = useMemo(() => {
    if (!todayData || !Array.isArray(todayData.slots)) return [];
    return todayData.slots.filter(
      (slot) => slot.availableWorkersCount > 0 && slot.isAvailable && !slot.isPast && !slot.isBufferRestricted
    );
  }, [todayData]);

  // If employees are already available today, show today!
  // If NOT slot available today, book/show Tomorrow slot to the user!
  const isTodayAvailable = todayAcceptedSlots.length > 0;

  // Active day determined by mode:
  // 1) Instant Mode: Today if available; else fallback to Tomorrow
  // 2) Schedule Later Mode: Tomorrow, Next Day, After Next Day (never Today)
  const currentDay: DaySlotData | undefined = useMemo(() => {
    if (isInstant) {
      return isTodayAvailable ? todayData : tomorrowData;
    }
    return scheduleDays[selectedScheduleDayIndex] || scheduleDays[0];
  }, [isInstant, isTodayAvailable, todayData, tomorrowData, scheduleDays, selectedScheduleDayIndex]);

  // STRICT RULE: If servicer did NOT accept the slot, DO NOT show it in the user app!
  const visibleAcceptedSlots = useMemo(() => {
    if (!currentDay || !Array.isArray(currentDay.slots)) return [];
    return currentDay.slots.filter(
      (slot) => slot.availableWorkersCount > 0 && slot.isAvailable && !slot.isPast && !slot.isBufferRestricted
    );
  }, [currentDay]);

  const slotsToRender = useMemo(() => {
    if (!currentDay || !Array.isArray(currentDay.slots)) return [];
    return isTimeBasedDomain ? currentDay.slots : visibleAcceptedSlots;
  }, [currentDay, isTimeBasedDomain, visibleAcceptedSlots]);

  // Auto-select earliest accepted slot for instant or scheduled mode if none selected
  useEffect(() => {
    if (visibleAcceptedSlots.length > 0 && !selectedTime && onSelectSlot && currentDay) {
      const earliest = visibleAcceptedSlots[0];
      const parts = currentDay.date.split('-');
      const slotDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      slotDate.setHours(earliest.startHour, 0, 0, 0);

      onSelectSlot(
        slotDate,
        slotDate,
        earliest.slotId,
        formatSlotTime(earliest.startHour)
      );
    }
  }, [isInstant, visibleAcceptedSlots, selectedTime, onSelectSlot, currentDay, formatSlotTime]);

  // Handle day tab click for Schedule Later mode
  const handleScheduleDaySelect = (index: number) => {
    setSelectedScheduleDayIndex(index);
    const targetDay = scheduleDays[index];
    if (targetDay && onSelectSlot) {
      const parts = targetDay.date.split('-');
      const dayDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      if (selectedTime) {
        const updatedTime = new Date(dayDate);
        updatedTime.setHours(selectedTime.getHours(), selectedTime.getMinutes(), 0, 0);
        onSelectSlot(dayDate, updatedTime, '', '');
      } else {
        onSelectSlot(dayDate, dayDate, '', '');
      }
    }
  };

  // Handle slot click
  const handleSlotSelect = (slot: ShiftSlotData) => {
    if (!currentDay || !onSelectSlot) return;

    const parts = currentDay.date.split('-');
    const chosenDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    chosenDate.setHours(slot.startHour, 0, 0, 0);

    const chosenTime = new Date(chosenDate);
    chosenTime.setHours(slot.startHour, 0, 0, 0);

    const slotLabel = formatSlotTime(slot.startHour);
    onSelectSlot(chosenDate, chosenTime, slot.slotId, slotLabel);
  };

  const formatDateDisplay = (date: Date) => {
    const today = new Date();
    if (date.toDateString() === today.toDateString()) {
      return 'Today';
    }
    const tomorrow = new Date();
    tomorrow.setDate(today.getDate() + 1);
    if (date.toDateString() === tomorrow.toDateString()) {
      return 'Tomorrow';
    }
    return date.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  };

  const formatTimeDisplay = (time: Date) => {
    return time.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.headerRow}>
        <View style={styles.heading}>
          <Ionicons
            name={isInstant ? 'flash' : 'calendar'}
            size={18}
            color={theme.dark ? theme.colors.primaryDark : theme.colors.primary}
          />
          <AppText weight="bold" size="body" style={[styles.title, { color: theme?.colors?.text || '#0F172A' }]}>
            {isInstant ? 'Select Instant Slot' : 'Schedule Later'}
          </AppText>
        </View>
        <AppText size="caption" color="textMuted" style={styles.dayLabel}>
          {isInstant
            ? (isTodayAvailable ? 'Today' : 'Tomorrow')
            : 'Next 3 Days'}
        </AppText>
      </View>

      {/* Fallback banner for Instant mode if today's slots are finished or unavailable */}
      {isInstant && !loading && !isTodayAvailable && (
        <View style={styles.fallbackNoticeBox}>
          <Ionicons name="information-circle" size={16} color="#D97706" />
          <AppText size="caption" weight="medium" style={{ color: '#B45309', marginLeft: 6, flex: 1 }}>
            No slots available today. Showing Tomorrow's earliest booking slots:
          </AppText>
        </View>
      )}

      {/* Schedule Later Mode: 3 Future Days (Tomorrow, Next Day, After Next Day) - NOT TODAY */}
      {!isInstant && scheduleDays.length > 0 && (
        <View style={styles.daysRow}>
          {scheduleDays.slice(0, 3).map((dayItem, index) => {
            const isSelected = selectedScheduleDayIndex === index;
            const parts = dayItem.date.split('-');
            const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
            const subtitle = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

            return (
              <TouchableOpacity
                key={dayItem.date}
                style={[
                  styles.dayCard,
                  isSelected && styles.dayCardActive,
                ]}
                onPress={() => handleScheduleDaySelect(index)}
                activeOpacity={0.7}
              >
                <AppText
                  weight="bold"
                  size="caption"
                  style={[
                    styles.dayCardTitle,
                    isSelected && { color: theme?.colors?.primary || '#26413C' },
                  ]}
                >
                  {dayItem.displayTitle}
                </AppText>
                <AppText
                  size="caption"
                  style={[
                    styles.dayCardSubtitle,
                    isSelected && { color: theme?.colors?.text || '#0F172A' },
                  ]}
                >
                  {subtitle}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Loading Indicator */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={theme?.colors?.primary || '#26413C'} />
          <AppText size="caption" color="textMuted" style={{ marginTop: 6 }}>
            Checking technician slots...
          </AppText>
        </View>
      ) : slotsToRender.length > 0 ? (
        /* Rectangle Box Grid (10, 11, 12, 1, 2, 3, 4, 5) */
        <View style={styles.slotsGrid}>
          {slotsToRender.map((slot) => {
            const isSlotAvailable =
              slot.availableWorkersCount > 0 && slot.isAvailable && !slot.isPast && !slot.isBufferRestricted;
            const isSlotSelected =
              isSlotAvailable &&
              selectedTime &&
              selectedTime.getHours() === slot.startHour &&
              currentDay &&
              selectedDate &&
              selectedDate.toDateString() === new Date(
                Number(currentDay.date.split('-')[0]),
                Number(currentDay.date.split('-')[1]) - 1,
                Number(currentDay.date.split('-')[2])
              ).toDateString();

            return (
              <TouchableOpacity
                key={slot.slotId}
                disabled={!isSlotAvailable}
                onPress={() => handleSlotSelect(slot)}
                style={[
                  styles.slotBox,
                  isSlotSelected && styles.slotBoxActive,
                  !isSlotAvailable && styles.slotBoxDisabled,
                ]}
                activeOpacity={0.7}
              >
                <AppText
                  weight={isSlotSelected ? 'bold' : 'medium'}
                  size="caption"
                  style={[
                    styles.slotBoxText,
                    isSlotSelected && styles.slotBoxTextActive,
                    !isSlotAvailable && { color: '#94A3B8' },
                  ]}
                >
                  {formatSlotTime(slot.startHour)}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : (
        /* Fallback when no servicer accepted slots for this day */
        <View style={styles.emptyContainer}>
          <Ionicons name="calendar-outline" size={28} color="#94A3B8" />
          <AppText weight="bold" size="caption" style={{ color: '#64748B', marginTop: 6 }}>
            No slots available for this day
          </AppText>
          {!isInstant && (
            <AppText size="caption" color="textMuted" style={{ marginTop: 2, textAlign: 'center' }}>
              Please select another day to see available technician shifts.
            </AppText>
          )}
        </View>
      )}

      {/* Selected Slot Summary Badge */}
      {selectedTime && (
        <View style={styles.confirmationBox}>
          <Ionicons name="checkmark-circle" size={16} color={theme.dark ? theme.colors.primaryDark : theme.colors.primary} />
          <AppText size="caption" weight="medium" style={styles.confirmationText}>
            Selected Slot: {formatDateDisplay(selectedDate || new Date())} • {formatTimeDisplay(selectedTime)}
          </AppText>
        </View>
      )}
    </View>
  );
};

const createStyles = (theme: any) =>
  StyleSheet.create({
    container: {
      padding: 12,
      marginHorizontal: 16,
      marginBottom: 12,
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.md,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
      gap: 8,
    },
    heading: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 1,
      gap: 6,
    },
    title: {
      flexShrink: 1,
      fontSize: 14,
    },
    dayLabel: {
      backgroundColor: theme.colors.background,
      borderRadius: theme.radius.round,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    fallbackNoticeBox: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#FEF3C7',
      borderRadius: theme?.radius?.md ?? 10,
      paddingVertical: 8,
      paddingHorizontal: 10,
      marginBottom: 12,
      borderWidth: 1,
      borderColor: '#FDE68A',
    },
    daysRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: 14,
    },
    dayCard: {
      flex: 1,
      backgroundColor: theme?.dark ? '#1A202C' : '#F7FAFC',
      borderRadius: theme?.radius?.md ?? 12,
      paddingVertical: 10,
      paddingHorizontal: 8,
      alignItems: 'center',
      borderWidth: 1.5,
      borderColor: 'transparent',
    },
    dayCardActive: {
      borderColor: theme?.colors?.primary || '#26413C',
      backgroundColor: `${theme?.colors?.primary || '#26413C'}12`,
    },
    dayCardTitle: {
      color: theme?.colors?.text || '#0F172A',
      marginBottom: 2,
    },
    dayCardSubtitle: {
      color: '#718096',
    },
    loadingContainer: {
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyContainer: {
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    slotsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'flex-start',
      gap: 6,
    },
    slotBox: {
      width: '32%',
      minWidth: 78,
      minHeight: 44,
      paddingVertical: 6,
      paddingHorizontal: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
    slotBoxActive: {
      borderColor: theme?.colors?.primary || '#26413C',
      backgroundColor: theme.colors.primary,
    },
    slotBoxDisabled: {
      backgroundColor: theme?.dark ? '#1E293B' : '#E2E8F0',
      borderColor: theme?.dark ? '#334155' : '#CBD5E1',
      opacity: 0.5,
    },
    slotBoxText: {
      fontSize: 13,
      color: theme?.colors?.text || '#1E293B',
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
    },
    slotBoxTextActive: {
      color: '#FFFFFF',
    },
    confirmationBox: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 8,
      paddingVertical: 6,
      paddingHorizontal: 8,
      backgroundColor: `${theme?.colors?.primary || '#26413C'}0D`,
      borderRadius: theme?.radius?.md ?? 10,
    },
    confirmationText: {
      marginLeft: 6,
      flexShrink: 1,
      color: theme.dark ? theme.colors.text : theme.colors.primary,
    },
  });

interface HomeHelperScheduleProps {
  date: string;
  selectedStart?: string;
  slots?: Slot[];
  state: 'loading' | 'error' | 'ready';
  error?: string;
  canCheck: boolean;
  fallbackFromToday?: boolean;
  tomorrow?: string;
  onSelectDate?: (date: string) => void;
  refresh: () => void;
  select: (start: string) => void;
}

export default function ScheduleSelector(props: ScheduleSelectorProps & { homeHelper?: HomeHelperScheduleProps }) {
  const { theme } = useTheme();
  const styles = createStyles(theme);
  const availability = props.homeHelper;
  if (!availability) return <LegacyScheduleSelector {...props} />;
  const slots = availability.slots;

  const dateLabel = new Date(availability.date + 'T00:00:00+05:30').toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata', weekday: 'short', month: 'short', day: 'numeric',
  });
  const quickDays = !props.isInstant && availability.tomorrow && availability.onSelectDate
    ? [0, 1, 2].map(offset => {
        const dayKey = istDate(offset, Date.parse(availability.tomorrow + 'T00:00:00+05:30'));
        const dayObj = new Date(dayKey + 'T00:00:00+05:30');
        return {
          date: dayKey,
          title: offset === 0 ? 'Tomorrow' : dayObj.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short' }),
          subtitle: dayObj.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric' }),
        };
      })
    : [];

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={styles.heading}>
          <Ionicons name={props.isInstant ? 'flash' : 'calendar'} size={18} color={theme.colors.primary} />
          <AppText weight="bold" size="body" style={styles.title}>
            {props.isInstant ? 'Select Instant Slot' : 'Schedule Later'}
          </AppText>
        </View>
        <TouchableOpacity disabled={props.isInstant} onPress={props.onDatePress} accessibilityRole="button">
          <AppText size="caption" style={styles.dayLabel}>{dateLabel} IST</AppText>
        </TouchableOpacity>
      </View>
      {availability.fallbackFromToday && availability.state === 'ready' && (
        <View style={styles.fallbackNoticeBox}>
          <Ionicons name="information-circle" size={16} color="#D97706" />
          <AppText size="caption" weight="medium" style={{ color: '#B45309', marginLeft: 6, flex: 1 }}>
            No slots available today. Showing {dateLabel}&apos;s earliest available slots:
          </AppText>
        </View>
      )}
      {quickDays.length > 0 && (
        <View style={styles.daysRow}>
          {quickDays.map(dayItem => {
            const isSelected = availability.date === dayItem.date;
            return (
              <TouchableOpacity
                key={dayItem.date}
                style={[styles.dayCard, isSelected && styles.dayCardActive]}
                onPress={() => availability.onSelectDate?.(dayItem.date)}
                activeOpacity={0.7}
              >
                <AppText
                  weight="bold"
                  size="caption"
                  style={[styles.dayCardTitle, isSelected && { color: theme?.colors?.primary || '#26413C' }]}
                >
                  {dayItem.title}
                </AppText>
                <AppText
                  size="caption"
                  style={[styles.dayCardSubtitle, isSelected && { color: theme?.colors?.text || '#0F172A' }]}
                >
                  {dayItem.subtitle}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      {!availability.canCheck ? <AppText size="caption">Select a service address to check availability.</AppText>
        : availability.state === 'loading' ? <ActivityIndicator color={theme.colors.primary} />
        : availability.state === 'error' ? <AppText size="caption">{availability.error}</AppText>
        : (
          <>
            {!slots?.some(slot => slot.availableCount > 0) &&
              <AppText size="caption" color="textMuted">{props.isInstant ? 'Book Now is unavailable today. Choose Schedule Later.' : 'No available slots for this day.'}</AppText>}
            <View style={styles.slotsGrid}>
              {slots?.map(slot => {
                const selected = slot.serviceStartsAt === availability.selectedStart;
                const disabled = slot.availableCount <= 0;
                return (
                  <TouchableOpacity
                    key={slot.serviceStartsAt}
                    disabled={disabled}
                    accessibilityRole="button"
                    accessibilityState={{ disabled, selected }}
                    onPress={() => availability.select(slot.serviceStartsAt)}
                    style={[styles.slotBox, selected && styles.slotBoxActive, disabled && styles.slotBoxDisabled]}
                  >
                    <AppText size="caption" style={[styles.slotBoxText, selected && styles.slotBoxTextActive, disabled && { color: '#94A3B8' }]}>
                      {istTime(slot.serviceStartsAt)}
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}
      {availability.canCheck && (
        <TouchableOpacity onPress={availability.refresh} accessibilityRole="button" style={{ paddingTop: 8 }}>
          <AppText size="caption" color="primary">Refresh availability</AppText>
        </TouchableOpacity>
      )}
    </View>
  );
}
