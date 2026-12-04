import Link from 'next/link';
import { MODALITY_LABELS } from '@/modules/scheduling/availability-input';
import { STATUS_LABELS, type AppointmentListItem } from '@/modules/scheduling/appointments';
import type { AppointmentStatus } from '@/modules/scheduling/schema';
import { formatDayMonth, formatTime, toLocalDate } from '@/shared/time/zoned';

const STATUS_STYLES: Record<AppointmentStatus, string> = {
  scheduled: 'bg-sky-100 text-sky-900',
  confirmed: 'bg-green-100 text-green-900',
  cancelled: 'bg-slate-200 text-slate-700',
  completed: 'bg-slate-100 text-slate-800',
  no_show: 'bg-amber-100 text-amber-900',
};

export function StatusBadge({ status }: { status: AppointmentStatus }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

/** `showDate`: for lists that span several days (the panel's follow-ups). */
export function AppointmentCard({
  item,
  showDate = false,
}: {
  item: AppointmentListItem;
  showDate?: boolean;
}) {
  const cancelled = item.status === 'cancelled';
  return (
    <Link
      href={`/painel/agenda/${item.id}`}
      className={`flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 hover:border-brand-600 ${
        cancelled ? 'opacity-60' : ''
      }`}
    >
      <span className="w-14 shrink-0 font-mono text-sm font-semibold tabular-nums">
        {showDate && (
          <span className="block font-normal text-slate-600">
            {formatDayMonth(toLocalDate(item.startsAt))}
          </span>
        )}
        {formatTime(item.startsAt)}
        <span className="block font-normal text-slate-500">{formatTime(item.endsAt)}</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={`truncate font-medium ${cancelled ? 'line-through' : ''}`}>
          {item.patientName}
        </span>
        <span className="text-sm text-slate-600">
          {item.serviceTypeName} · {MODALITY_LABELS[item.modality]}
        </span>
      </span>
      <StatusBadge status={item.status} />
    </Link>
  );
}
