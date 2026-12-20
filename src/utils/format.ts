export function formatTanggalID(dateInput: Date | string): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return String(dateInput);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatRentangTanggalID(startStr: string, endStr: string): string {
  const start = new Date(startStr + 'T00:00:00');
  const end = new Date(endStr + 'T00:00:00');
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startStr} – ${endStr}`;
  }
  if (startStr === endStr) {
    return formatTanggalID(start);
  }
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  if (sameMonth) {
    const monthYear = new Intl.DateTimeFormat('id-ID', { month: 'short', year: 'numeric' }).format(end);
    return `${start.getDate()}–${end.getDate()} ${monthYear}`;
  }
  if (sameYear) {
    const startFmt = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' }).format(start);
    return `${startFmt} – ${formatTanggalID(end)}`;
  }
  return `${formatTanggalID(start)} – ${formatTanggalID(end)}`;
}

export const RUBRIK_LABELS: Record<'sorotan' | 'ini-indonesia' | 'eksplorasi', string> = {
  sorotan: 'Sorotan',
  'ini-indonesia': 'Ini Indonesia!',
  eksplorasi: 'Eksplorasi',
};
