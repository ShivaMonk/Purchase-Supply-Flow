import type { BaseRole, Supplier, UserProfile } from './types';

export const NZ_TIMEZONE = 'Pacific/Auckland';
export const CHINA_YIWU_TIMEZONE = 'Asia/Shanghai';

export interface CountryLocationOption {
  country: string;
  timezone: string;
  label: string;
}

export const COUNTRY_LOCATIONS: CountryLocationOption[] = [
  { country: 'New Zealand', timezone: 'Pacific/Auckland', label: 'New Zealand (NZST / NZDT)' },
  { country: 'China (Yiwu)', timezone: 'Asia/Shanghai', label: 'China – Yiwu / Shanghai (CST UTC+8)' },
  { country: 'China', timezone: 'Asia/Shanghai', label: 'China (CST UTC+8)' },
  { country: 'Australia', timezone: 'Australia/Sydney', label: 'Australia – Sydney (AEST / AEDT)' },
  { country: 'Singapore', timezone: 'Asia/Singapore', label: 'Singapore (SGT UTC+8)' },
  { country: 'Malaysia', timezone: 'Asia/Kuala_Lumpur', label: 'Malaysia (MYT UTC+8)' },
  { country: 'Vietnam', timezone: 'Asia/Ho_Chi_Minh', label: 'Vietnam (ICT UTC+7)' },
  { country: 'India', timezone: 'Asia/Kolkata', label: 'India (IST UTC+5:30)' },
  { country: 'United Kingdom', timezone: 'Europe/London', label: 'United Kingdom (GMT / BST)' },
  { country: 'United States', timezone: 'America/Los_Angeles', label: 'United States – Pacific (PST / PDT)' },
  { country: 'Japan', timezone: 'Asia/Tokyo', label: 'Japan (JST UTC+9)' },
  { country: 'South Korea', timezone: 'Asia/Seoul', label: 'South Korea (KST UTC+9)' },
];

const CALENDAR_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Automatically detects the visitor's browser IANA time zone (e.g. Pacific/Auckland,
 * Asia/Shanghai, America/Los_Angeles) with a safe UTC fallback.
 */
export function detectBrowserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && typeof tz === 'string' && tz.trim().length > 0) {
      // Verify the timezone is accepted by Intl.DateTimeFormat
      new Intl.DateTimeFormat('en-NZ', { timeZone: tz }).format(new Date());
      return tz;
    }
  } catch {
    // Fallback below
  }
  return 'UTC';
}

export function getTimeZoneShortName(timezone: string, date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-NZ', {
      timeZone: timezone,
      timeZoneName: 'short',
    }).formatToParts(date);
    const shortPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (shortPart && shortPart.trim()) return shortPart.trim();
  } catch {
    // Fallback below
  }
  return timezone;
}

export function getTimeZoneDisplayLabel(timezone: string, date: Date = new Date()): string {
  const safeTz = timezone || detectBrowserTimeZone();
  const shortName = getTimeZoneShortName(safeTz, date);
  if (shortName && shortName !== safeTz) {
    return `${safeTz} (${shortName})`;
  }
  return safeTz;
}

export function defaultCountryForRole(role?: BaseRole): string {
  return role === 'supplier' ? 'China (Yiwu)' : 'New Zealand';
}

export function timezoneForCountry(country?: string | null, role?: BaseRole): string {
  const normalized = (country || '').trim().toLowerCase();
  if (normalized.includes('china') || normalized.includes('yiwu') || normalized.includes('shanghai') || normalized.includes('shenzhen') || normalized.includes('guangzhou')) {
    return CHINA_YIWU_TIMEZONE;
  }
  if (normalized.includes('new zealand') || normalized === 'nz') {
    return NZ_TIMEZONE;
  }
  if (normalized.includes('australia')) return 'Australia/Sydney';
  if (normalized.includes('singapore')) return 'Asia/Singapore';
  if (normalized.includes('malaysia')) return 'Asia/Kuala_Lumpur';
  if (normalized.includes('vietnam')) return 'Asia/Ho_Chi_Minh';
  if (normalized.includes('india')) return 'Asia/Kolkata';
  if (normalized.includes('uk') || normalized.includes('united kingdom') || normalized.includes('london')) return 'Europe/London';
  if (normalized.includes('us') || normalized.includes('united states') || normalized.includes('usa')) return 'America/Los_Angeles';
  if (normalized.includes('japan')) return 'Asia/Tokyo';
  if (normalized.includes('korea')) return 'Asia/Seoul';
  return role === 'supplier' ? CHINA_YIWU_TIMEZONE : NZ_TIMEZONE;
}

/**
 * Resolves a profile's assigned country/timezone (used for Team directory and actor metadata).
 */
export function resolveUserLocation(
  profile: UserProfile | null | undefined,
  suppliers: Supplier[] = [],
): { country: string; timezone: string; timingName: string } {
  const sup = profile?.supplier_id ? suppliers.find((s) => s.id === profile.supplier_id) : undefined;
  const country =
    profile?.country?.trim() ||
    sup?.country?.trim() ||
    defaultCountryForRole(profile?.role);
  const timezone =
    profile?.timezone?.trim() ||
    timezoneForCountry(country, profile?.role);
  const timingName = getTimeZoneDisplayLabel(timezone);
  return { country, timezone, timingName };
}

/**
 * Resolves the active visitor's browser local timezone and display label.
 */
export function resolveBrowserLocation(now: Date = new Date()): {
  timezone: string;
  shortLabel: string;
  timingName: string;
} {
  const timezone = detectBrowserTimeZone();
  const shortLabel = getTimeZoneShortName(timezone, now);
  const timingName = getTimeZoneDisplayLabel(timezone, now);
  return { timezone, shortLabel, timingName };
}

/**
 * Formats a date-only calendar string (YYYY-MM-DD) WITHOUT any timezone conversion,
 * so ETAs, ETDs, and due dates never shift by a day in different user time zones.
 */
export function formatCalendarDate(value: string | undefined | null): string {
  if (!value) return '—';
  const trimmed = String(value).trim();
  if (!trimmed) return '—';
  const m = CALENDAR_DATE_ONLY_RE.exec(trimmed);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isNaN(utcDate.getTime())) {
      return new Intl.DateTimeFormat('en-NZ', {
        timeZone: 'UTC',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(utcDate);
    }
  }
  // If an ISO timestamp was passed for a date field, extract its calendar YYYY-MM-DD portion safely
  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})T/.exec(trimmed);
  if (isoPrefix) {
    const utcDate = new Date(Date.UTC(Number(isoPrefix[1]), Number(isoPrefix[2]) - 1, Number(isoPrefix[3])));
    if (!Number.isNaN(utcDate.getTime())) {
      return new Intl.DateTimeFormat('en-NZ', {
        timeZone: 'UTC',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(utcDate);
    }
  }
  return trimmed;
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in the specified (or browser-detected) timezone.
 */
export function getTodayCalendarDate(timezone: string = detectBrowserTimeZone(), now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  return now.toISOString().slice(0, 10);
}

/**
 * Formats a UTC timestamp in the visitor's local (or explicitly specified) timezone.
 * Preserves date-only YYYY-MM-DD strings as calendar dates with zero timezone shift.
 */
export function formatDateTimeInTimezone(
  isoOrDate: string | Date | undefined | null,
  timezone: string = detectBrowserTimeZone(),
  includeTzShort = true,
): string {
  if (!isoOrDate) return '—';
  if (typeof isoOrDate === 'string' && CALENDAR_DATE_ONLY_RE.test(isoOrDate.trim())) {
    return formatCalendarDate(isoOrDate);
  }
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    return typeof isoOrDate === 'string' ? isoOrDate : '—';
  }
  const safeTz = timezone || detectBrowserTimeZone();
  try {
    const parts = new Intl.DateTimeFormat('en-NZ', {
      timeZone: safeTz,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      ...(includeTzShort ? { timeZoneName: 'short' } : {}),
    }).formatToParts(date);

    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    const day = get('day');
    const month = get('month');
    const year = get('year');
    const hour = get('hour');
    const minute = get('minute');
    const dayPeriod = get('dayPeriod').toUpperCase();
    const tzName = get('timeZoneName');

    const base = `${day} ${month} ${year}, ${hour}:${minute} ${dayPeriod}`.trim();
    if (!includeTzShort || !tzName) return base;
    return `${base} ${tzName}`;
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }
}

export function getLiveTimingSummary(
  _profile: UserProfile | null | undefined,
  _suppliers: Supplier[] = [],
  now: Date = new Date(),
  explicitTimezone?: string,
): { country: string; timezone: string; shortLabel: string; timingName: string; formattedNow: string } {
  const timezone = explicitTimezone || detectBrowserTimeZone();
  const shortLabel = getTimeZoneShortName(timezone, now);
  const timingName = getTimeZoneDisplayLabel(timezone, now);
  return {
    country: timezone,
    timezone,
    shortLabel,
    timingName,
    formattedNow: formatDateTimeInTimezone(now, timezone, false),
  };
}
