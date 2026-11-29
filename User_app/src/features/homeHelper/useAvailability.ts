import type { AxiosRequestConfig } from 'axios';
import { api } from '@/src/api/client';
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { availabilityPath, AvailabilityQuery, disabledResponse, istDate, regionSlug, Slot } from './contract';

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
      Number.isFinite(Date.parse(slot.serviceStartsAt)) && Number.isInteger(slot.availableCount))) {
    throw new Error('Unexpected availability response');
  }
  return result.slots;
}

type Result =
  | { state: 'loading' | 'disabled' | 'error'; slots?: undefined }
  | { state: 'ready'; slots: Slot[] };

export function useHomeHelperAvailability(
  active: boolean, categoryId: string | undefined, regionHint: string, scheduled: boolean,
  selectedDay: string | undefined, addressKey: string, address?: string, longitude?: number, latitude?: number, duration?: number,
) {
  const [today, setToday] = useState(() => istDate());
  const tomorrow = istDate(1, Date.parse(today + 'T00:00:00+05:30'));
  const lastDay = istDate(6, Date.parse(today + 'T00:00:00+05:30'));
  const date = scheduled
    ? selectedDay && selectedDay >= tomorrow && selectedDay <= lastDay ? selectedDay : tomorrow
    : today;
  const mode = scheduled ? 'scheduled' : 'instant';
  const queryKey = JSON.stringify([categoryId, regionHint, date, mode, addressKey, duration]);
  const [snapshot, setSnapshot] = useState<{ key: string; region: string; result: Result }>();
  const [refreshCount, setRefreshCount] = useState(0);
  const [enabledCategory, setEnabledCategory] = useState<string>();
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
      try {
        if (cachedRegion.current?.addressKey === addressKey) {
          region = cachedRegion.current.region;
        } else {
          const { data } = await api.post('/booking/validate-region', hasCoordinates ? { coordinates: [longitude, latitude] } : { address }, { inlineServerErrors: true });
          if (!current) return;
          region = regionSlug(data?.detectedRegion);
          if (!data?.success || !region || ['unknown region', 'allowed_region'].includes(region)) {
            // The legacy location validator can omit a canonical city. The V2 checkout revalidates it.
            region = regionHint;
          }
          if (!region) throw new Error('Service region is missing');
          if (region === regionSlug(data?.detectedRegion)) cachedRegion.current = { addressKey, region };
        }
        const slots = await fetchAvailability({ region, serviceCategoryId: categoryId, date, mode }, undefined, duration);
        result = { state: 'ready', slots };
      } catch (error) {
        result = { state: disabledResponse(error) ? 'disabled' : 'error' };
      }
      if (current) {
        if (result.state === 'ready') setEnabledCategory(categoryId);
        if (result.state === 'disabled') setEnabledCategory(undefined);
        setSnapshot({ key: queryKey, region, result });
      }
    });
    return () => { current = false; };
  }, [active, categoryId, regionHint, date, mode, queryKey, refreshCount, addressKey, address, longitude, latitude, hasCoordinates, canCheck, duration]);

  const result: Result = snapshot?.key === queryKey ? snapshot.result : { state: 'loading' };
  return { ...result, enabled: Boolean(categoryId && enabledCategory === categoryId), canCheck, region: snapshot?.key === queryKey ? snapshot.region : '', date, tomorrow, lastDay, queryKey, refresh, invalidate };
}
