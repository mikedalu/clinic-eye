export type ExpiryBucket = 'expired' | 'critical' | 'soon' | 'valid' | 'none';

export interface ExpiryInfo {
  bucket: ExpiryBucket;
  daysLeft: number | null;
  label: string;
  color: string;
  isExpired: boolean;
  isAlert: boolean; // expired, <=30d, or 31-90d
}

/**
 * Computes exact local calendar-day expiry state (avoids UTC off-by-one bugs).
 * Buckets:
 * - expired:  daysLeft < 0
 * - critical: 0..30 days left
 * - soon:     31..90 days left
 * - valid:    > 90 days left
 * - none:     no expiry date recorded (e.g. frames, lenses)
 */
export function getExpiryInfo(expiryDate: string | undefined | null): ExpiryInfo {
  if (!expiryDate || !expiryDate.trim()) {
    return {
      bucket: 'none',
      daysLeft: null,
      label: 'No expiry',
      color: '#6B7A87',
      isExpired: false,
      isAlert: false,
    };
  }

  const parts = expiryDate.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return {
      bucket: 'none',
      daysLeft: null,
      label: expiryDate,
      color: '#6B7A87',
      isExpired: false,
      isAlert: false,
    };
  }

  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysLeft = Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));

  if (daysLeft < 0) {
    return {
      bucket: 'expired',
      daysLeft,
      label: `Expired ${Math.abs(daysLeft)}d ago`,
      color: '#B91C1C',
      isExpired: true,
      isAlert: true,
    };
  }
  if (daysLeft === 0) {
    return {
      bucket: 'critical',
      daysLeft: 0,
      label: 'Expires today',
      color: '#B91C1C',
      isExpired: false,
      isAlert: true,
    };
  }
  if (daysLeft <= 30) {
    return {
      bucket: 'critical',
      daysLeft,
      label: `${daysLeft}d left`,
      color: '#C2410C',
      isExpired: false,
      isAlert: true,
    };
  }
  if (daysLeft <= 90) {
    return {
      bucket: 'soon',
      daysLeft,
      label: `${daysLeft}d left`,
      color: '#B45309',
      isExpired: false,
      isAlert: true,
    };
  }

  return {
    bucket: 'valid',
    daysLeft,
    label: `${daysLeft}d left`,
    color: '#15803D',
    isExpired: false,
    isAlert: false,
  };
}
