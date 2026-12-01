import type { BaseRole, Supplier, UserProfile } from './types';

export const NZ_TIMEZONE = 'Pacific/Auckland';
export const CHINA_YIWU_TIMEZONE = 'Asia/Shanghai';

export interface CountryLocationOption {
  country: string;
  timezone: string;
  label: string;
}

export const COUNTRY_LOCATIONS: CountryLocationOption[] = [
  { country: 'New Zealand', timezone: 'Pacific/Auckland', label: 'New Zealand (NZ Timing · Pacific/Auckland)' },
  { country: 'China (Yiwu)', timezone: 'Asia/Shanghai', label: 'China — Yiwu (China Yiwu Timing · CST UTC+8)' },
  { country: 'China (Shenzhen)', timezone: 'Asia/Shanghai', label: 'China — Shenzhen (CST UTC+8)' },
  { country: 'China (Ningbo)', timezone: 'Asia/Shanghai', label: 'China — Ningbo (CST UTC+8)' },
  { country: 'China (Shanghai / Guangzhou)', timezone: 'Asia/Shanghai', label: 'China — Shanghai / Guangzhou (CST UTC+8)' },
  { country: 'Hong Kong', timezone: 'Asia/Hong_Kong', label: 'Hong Kong (HKT UTC+8)' },
  { country: 'Taiwan', timezone: 'Asia/Taipei', label: 'Taiwan (CST UTC+8)' },
  { country: 'Australia', timezone: 'Australia/Sydney', label: 'Australia (Sydney · AEST/AEDT)' },
  { country: 'Singapore', timezone: 'Asia/Singapore', label: 'Singapore (SGT UTC+8)' },
  { country: 'Vietnam', timezone: 'Asia/Ho_Chi_Minh', label: 'Vietnam (ICT UTC+7)' },
  { country: 'India', timezone: 'Asia/Kolkata', label: 'India (IST UTC+5:30)' },
  { country: 'Japan', timezone: 'Asia/Tokyo', label: 'Japan (JST UTC+9)' },
  { country: 'South Korea', timezone: 'Asia/Seoul', label: 'South Korea (KST UTC+9)' },
  { country: 'United Kingdom', timezone: 'Europe/London', label: 'United Kingdom (GMT/BST)' },
  { country: 'United States (Pacific)', timezone: 'America/Los_Angeles', label: 'USA Pacific (PST/PDT)' },
  { country: 'United States (Eastern)', timezone: 'America/New_York', label: 'USA Eastern (EST/EDT)' },
  { country: 'Germany', timezone: 'Europe/Berlin', label: 'Germany (CET/CEST)' },
];

export function timezoneForCountry(country?: string | null, role?: BaseRole): string {
  const c = (country || '').trim().toLowerCase();
  if (
    c.includes('china') ||
    c.includes('yiwu') ||
    c.includes('yewu') ||
    c.includes('shenzhen') ||
    c.includes('ningbo') ||
    c.includes('shanghai') ||
    c.includes('guangzhou') ||
    c.includes('zhejiang') ||
    c.includes('guangdong') ||
    c.includes('beijing') ||
    c.includes('xiamen') ||
    c.includes('qingdao') ||
    c.includes('hangzhou') ||
    c.includes('foshan') ||
    c.includes('dongguan') ||
    c.includes('suzhou') ||
    c === 'cn'
  ) {
    return CHINA_YIWU_TIMEZONE;
  }
  if (
    c.includes('new zealand') ||
    c.includes('auckland') ||
    c.includes('wellington') ||
    c.includes('christchurch') ||
    c.includes('tauranga') ||
    c === 'nz'
  ) {
    return NZ_TIMEZONE;
  }
  const exact = COUNTRY_LOCATIONS.find((opt) => opt.country.toLowerCase() === c);
  if (exact) return exact.timezone;
  const partial = COUNTRY_LOCATIONS.find(
    (opt) => c && (opt.country.toLowerCase().includes(c) || c.includes(opt.country.toLowerCase())),
  );
  if (partial) return partial.timezone;
  return role === 'supplier' ? CHINA_YIWU_TIMEZONE : NZ_TIMEZONE;
}

export function resolveUserLocation(
  profile?: Pick<UserProfile, 'role' | 'supplier_id' | 'country' | 'timezone'> | null,
  suppliers?: Supplier[],
): { country: string; timezone: string; timingName: string } {
  if (profile?.role === 'supplier') {
    const linked = suppliers?.find((s) => s.id === profile.supplier_id);
    const country = profile.country?.trim() || linked?.country?.trim() || 'China (Yiwu)';
    const timezone = profile.timezone?.trim() || timezoneForCountry(country, 'supplier');
    const timingName =
      timezone === CHINA_YIWU_TIMEZONE ? 'China Yiwu Timing (CST UTC+8)' : `${country} (${timezone})`;
    return { country, timezone, timingName };
  }

  const country = profile?.country?.trim() || 'New Zealand';
  const timezone = profile?.timezone?.trim() || timezoneForCountry(country, profile?.role);
  const timingName = timezone === NZ_TIMEZONE ? 'NZ Timing (Pacific/Auckland)' : `${country} (${timezone})`;
  return { country, timezone, timingName };
}

export function formatDateTimeInTimezone(
  value: string | number | Date | undefined | null,
  timezone: string = NZ_TIMEZONE,
): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';

  try {
    const parts = new Intl.DateTimeFormat('en-NZ', {
      timeZone: timezone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    }).formatToParts(d);

    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    const dateStr = `${get('day')} ${get('month')} ${get('year')}`;
    const timeStr = `${get('hour')}:${get('minute')}:${get('second')} ${get('dayPeriod')}`.trim();
    const rawTz = get('timeZoneName');

    if (timezone === CHINA_YIWU_TIMEZONE) {
      return `${dateStr}, ${timeStr} CST (China Yiwu)`;
    }
    if (timezone === NZ_TIMEZONE) {
      const nzTag = rawTz && rawTz.toUpperCase().includes('NZ') ? rawTz : `${rawTz || 'NZT'} (NZ)`;
      return `${dateStr}, ${timeStr} ${nzTag}`;
    }
    return `${dateStr}, ${timeStr} ${rawTz}`.trim();
  } catch {
    return d.toISOString();
  }
}

export function getLiveTimingSummary(
  profile?: Pick<UserProfile, 'role' | 'supplier_id' | 'country' | 'timezone'> | null,
  suppliers?: Supplier[],
  now: Date = new Date(),
): { country: string; timezone: string; timingName: string; formattedNow: string } {
  const loc = resolveUserLocation(profile, suppliers);
  return {
    ...loc,
    formattedNow: formatDateTimeInTimezone(now, loc.timezone),
  };
}
