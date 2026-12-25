import type { AxiosRequestConfig } from 'axios';
import { api } from '@/src/api/client';
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { availabilityPath, AvailabilityQuery, availabilityError, istDate, regionSlug, Slot } from './contract';

export function useActiveBookingScreen() {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState == null || AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => subscription.remove();
  }, []);
  return focused && foreground;
}

export async function fetchAvailability(query: AvailabilityQuery, config?: AxiosRequestConfig, duration?: number): Promise<Slot[]> {
  const { data } = await api.get(availabilityPath, { inlineServerErrors: true, ...config, params: query });
  const result = data?.data;
  if (!data?.success || result?.date !== query.date || result?.mode !== query.mode ||
    result?.region !== query.region || result?.serviceCategoryId !== query.serviceCategoryId ||
    ![60, 120, 180].includes(result?.durationMinutes) || (duration != null && result.durationMinutes !== duration) ||
    result?.employeeCount !== 1 ||
    result?.timezone !== 'Asia/Kolkata' || !Array.isArray(result?.slots) ||
    !result.slots.every((slot: Slot) => typeof slot?.serviceStartsAt === 'string' &&
      Number.isFinite(Date.parse(slot.serviceStartsAt)) && istDate(0, Date.parse(slot.serviceStartsAt)) === query.date &&
      Number.isInteger(slot.availableCount) && slot.availableCount >= 0)) {
    throw new Error('Unexpected availability response');
  }
  return result.slots;
}

type Result =
  | { state: 'loading'; slots?: undefined; error?: undefined }
  | { state: 'error'; slots?: undefined; error: string }
  | { state: 'ready'; slots: Slot[]; error?: undefined };

export function useHomeHelperAvailability(
  active: boolean, categoryId: string | undefined, regionHint: string, scheduled: boolean,
  selectedDay: string | undefined, addressKey: string, address?: string, longitude?: number, latitude?: number, duration?: number,
) {
  const [today, setToday] = useState(() => istDate());
  const todayMs = Date.parse(today + 'T00:00:00+05:30');
  const tomorrow = istDate(1, todayMs);
  const lastDay = istDate(6, todayMs);
  const requestedDate = scheduled
    ? selectedDay && selectedDay >= tomorrow && selectedDay <= lastDay ? selectedDay : tomorrow
    : today;
  const requestedMode: 'instant' | 'scheduled' = scheduled ? 'scheduled' : 'instant';
  const queryKey = JSON.stringify([categoryId, regionHint, requestedDate, requestedMode, addressKey, duration]);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    region: string;
    date: string;
    effectiveMode: 'instant' | 'scheduled';
    fallbackFromToday: boolean;
    result: Result;
  }>();
  const [refreshCount, setRefreshCount] = useState(0);
  const cachedRegion = useRef<{ addressKey: string; region: string } | undefined>(undefined);
  const hasCoordinates = Number.isFinite(longitude) && Number.isFinite(latitude);
  const canCheck = hasCoordinates || Boolean(address);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const refresh = useCallback(() => {
    setToday(istDate());
    setRefreshCount(count => count + 1);
  }, []);
  const invalidate = useCallback(() => {
    setSnapshot(undefined);
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!active || !categoryId) return;
    setToday(istDate());
    const interval = setInterval(refresh, 30_000);
    return () => clearInterval(interval);
  }, [active, categoryId, refresh]);

  useEffect(() => {
    if (!active || !categoryId || !canCheck) return;
    let current = true;
    queue.current = queue.current.then(async () => {
      if (!current) return;
      let result: Result;
      let region = '';
      let resolvedDate = requestedDate;
      let effectiveMode: 'instant' | 'scheduled' = requestedMode;
      let fallbackFromToday = false;
      try {
        if (cachedRegion.current?.addressKey === addressKey) {
          region = cachedRegion.current.region;
        } else {
          const payload = hasCoordinates
            ? { ...(address ? { address } : {}), coordinates: [longitude, latitude] }
            : { address };
          const { data } = await api.post('/booking/validate-region', payload, { inlineServerErrors: true });
          if (!current) return;
          if (data?.isAllowed === false) {
            throw Object.assign(new Error(data?.message || 'Service is not available in your region.'), { isRegionBlocked: true });
          }
          region = regionSlug(data?.detectedRegion);
          if (!data?.success || !region || ['unknown region', 'allowed_region'].includes(region)) {
            // The legacy location validator can omit a canonical city. The V2 checkout revalidates it.
            region = regionHint;
          }
          if (!region) throw new Error('Service region is missing');
          if (region === regionSlug(data?.detectedRegion)) cachedRegion.current = { addressKey, region };
        }
        let slots = await fetchAvailability({ region, serviceCategoryId: categoryId, date: requestedDate, mode: requestedMode }, undefined, duration);
        if (!current) return;
        if (!slots.some(slot => slot.availableCount > 0) && (!scheduled || !selectedDay)) {
          const startOffset = scheduled ? 2 : 1;
          for (let offset = startOffset; offset <= 6; offset++) {
            const nextDate = istDate(offset, todayMs);
            const nextSlots = await fetchAvailability({ region, serviceCategoryId: categoryId, date: nextDate, mode: 'scheduled' }, undefined, duration);
            if (!current) return;
            if (nextSlots.some(slot => slot.availableCount > 0)) {
              slots = nextSlots;
              resolvedDate = nextDate;
              effectiveMode = 'scheduled';
              fallbackFromToday = !scheduled;
              break;
            }
          }
        }
        result = { state: 'ready', slots };
      } catch (error) {
        result = { state: 'error', error: availabilityError(error) };
      }
      if (current) {
        setSnapshot({ key: queryKey, region, date: resolvedDate, effectiveMode, fallbackFromToday, result });
      }
    });
    return () => { current = false; };
  }, [active, categoryId, regionHint, requestedDate, requestedMode, scheduled, selectedDay, todayMs, queryKey, refreshCount, addressKey, address, longitude, latitude, hasCoordinates, canCheck, duration]);

  const isCurrent = snapshot?.key === queryKey;
  const result: Result = isCurrent ? snapshot.result : { state: 'loading' };
  return {
    ...result,
    canCheck,
    region: isCurrent ? snapshot.region : '',
    date: isCurrent ? snapshot.date : requestedDate,
    effectiveMode: isCurrent ? snapshot.effectiveMode : requestedMode,
    fallbackFromToday: isCurrent ? snapshot.fallbackFromToday : false,
    tomorrow,
    lastDay,
    queryKey,
    refresh,
    invalidate,
  };
}
