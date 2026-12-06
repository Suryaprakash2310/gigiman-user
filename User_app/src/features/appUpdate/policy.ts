export type PlatformName = 'android' | 'ios';
export type InstalledVersion = { version: string; build: string };
export type VersionPolicy = {
  application: 'customer';
  platform: PlatformName;
  latestVersion: string | null;
  minVersion: string | null;
  minBuild: string | null;
  forceUpdate: boolean;
  storeUrl: string | null;
};

const marketing = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
const androidStore = 'https://play.google.com/store/apps/details?id=com.suryaprakash23.gigiuser';
const iosStore = /^https:\/\/apps\.apple\.com\/app\/id[1-9]\d{0,19}$/;

function isBuild(platform: PlatformName, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return platform === 'android' ? /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2100000000 :
    /^\d{1,9}(?:\.\d{1,9}){0,2}$/.test(value) && Number(value.split('.')[0]) > 0;
}

function isVersion(value: unknown): value is string {
  return typeof value === 'string' && marketing.test(value);
}

function compare(left: string, right: string) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  return 0;
}

export function parsePolicy(value: unknown, platform: PlatformName): VersionPolicy | undefined {
  if (!value || typeof value !== 'object') return;
  const p = value as Record<string, unknown>;
  if (p.application !== 'customer' || p.platform !== platform || typeof p.forceUpdate !== 'boolean' ||
    (p.latestVersion !== null && !isVersion(p.latestVersion)) ||
    (p.minVersion !== null && (platform !== 'ios' || !isVersion(p.minVersion))) ||
    (p.minBuild !== null && !isBuild(platform, p.minBuild)) ||
    (p.storeUrl !== null && (typeof p.storeUrl !== 'string' ||
      (platform === 'android' ? p.storeUrl !== androidStore : !iosStore.test(p.storeUrl)))) ||
    (p.forceUpdate && (!p.latestVersion || !p.minBuild || !p.storeUrl || (platform === 'ios' && !p.minVersion))) ||
    (typeof p.minVersion === 'string' && typeof p.latestVersion === 'string' && compare(p.minVersion, p.latestVersion) > 0)) return;
  return p as VersionPolicy;
}

export function needsUpdate(policy: VersionPolicy, installed: InstalledVersion) {
  if (!policy.forceUpdate || !policy.minBuild || !isBuild(policy.platform, installed.build)) return false;
  if (policy.platform === 'android') return Number(installed.build) < Number(policy.minBuild);
  if (!policy.minVersion || !isVersion(installed.version)) return false;
  const version = compare(installed.version, policy.minVersion);
  return version < 0 || (version === 0 && compare(installed.build, policy.minBuild) < 0);
}

type Snapshot = { policy?: VersionPolicy; required: boolean; visible: boolean; unavailable: boolean };

export function createUpdateMonitor(platform: PlatformName, installed: InstalledVersion, load: () => Promise<unknown>) {
  let state: Snapshot = { required: false, visible: false, unavailable: false };
  let pending: Promise<void> | undefined;
  let policyRevision = 0;
  const listeners = new Set<() => void>();
  const publish = (next: Snapshot) => {
    state = next;
    listeners.forEach(listener => listener());
  };
  const apply = (policy: VersionPolicy) => {
    const required = needsUpdate(policy, installed);
    publish({ policy, required, visible: required && (!state.required || state.visible), unavailable: false });
  };

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh() {
      if (pending) return pending;
      const revision = policyRevision;
      pending = Promise.resolve().then(load).then(value => {
        if (revision !== policyRevision) return;
        const policy = parsePolicy(value, platform);
        if (!policy) throw new Error('Invalid app version policy');
        apply(policy);
      }).catch(() => {
        if (revision === policyRevision) publish({ ...state, unavailable: true });
      }).finally(() => { pending = undefined; });
      return pending;
    },
    applyRejection(value: unknown) {
      const policy = parsePolicy(value, platform);
      if (!policy || !needsUpdate(policy, installed)) return;
      policyRevision++;
      apply(policy);
    },
    blockNewBooking() {
      if (!state.required) return false;
      if (!state.visible) publish({ ...state, visible: true });
      return true;
    },
    dismiss() {
      if (state.visible) publish({ ...state, visible: false });
    },
  };
}

export function watchPolicyLifecycle(refresh: () => unknown,
  subscribe: (listener: (state: string) => void) => () => void, initialState?: string | null) {
  let previous = initialState;
  const unsubscribe = subscribe(state => {
    if (state === 'active' && previous !== 'active') void refresh();
    previous = state;
  });
  void refresh();
  return unsubscribe;
}

export function isNewBookingRequest(method?: string, path?: string, idempotencyKey?: unknown) {
  if (method?.toLowerCase() !== 'post' || !path) return false;
  const route = path.split('?')[0].replace(/\/$/, '');
  if (route === '/booking/auto-assign' || route === '/booking/schedule') return idempotencyKey == null;
  return route === '/recurring' || /^\/booking\/domain\/visit\/[^/]+$/.test(route);
}
