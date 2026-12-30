/* User-facing number and unit formatting. */

export function clamp(x, lo, hi) {
  const n = Number(x);
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

export function fmtBytes(n) {
  const value = Number(n);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return Math.round(value) + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return (size >= 100 ? size.toFixed(0) : size.toFixed(1)) + ' ' + units[unit];
}

export function fmtNum(n, digits = 0) {
  const value = Number(n);
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-GB', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function fmtDuration(sec) {
  const value = Number(sec);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1) return Math.round(value * 1000) + ' ms';
  if (value < 60) return value.toFixed(value < 10 ? 1 : 0) + ' s';
  const mins = Math.floor(value / 60);
  const secs = Math.round(value % 60);
  return mins + ' m ' + String(secs).padStart(2, '0') + ' s';
}

export function fmtPercent(x) {
  const value = Number(x);
  if (!Number.isFinite(value)) return '—';
  return Math.round(value * 100) + '%';
}
