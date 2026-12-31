const dateFmt = new Intl.DateTimeFormat("id-ID", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const dateTimeFmt = new Intl.DateTimeFormat("id-ID", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const timeFmt = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
});

function toDate(d: Date | string | number): Date {
  return d instanceof Date ? d : new Date(d);
}

/** "Hari ini 14.05" / "Kemarin" / "12 Des 2025" */
export function formatRelativeDate(input: Date | string | number, now = new Date()): string {
  const d = toDate(input);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `Hari ini ${timeFmt.format(d)}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return `Kemarin ${timeFmt.format(d)}`;
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return sameYear
    ? new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short" }).format(d)
    : dateFmt.format(d);
}

export function formatDate(input: Date | string | number): string {
  return dateFmt.format(toDate(input));
}

export function formatDateTime(input: Date | string | number): string {
  return dateTimeFmt.format(toDate(input));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("id-ID").format(n);
}
