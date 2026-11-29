import { memo } from 'react';
import { CloudUpload, MapPin, Repeat } from 'lucide-react';
import { colorClass } from '../lib/colors';
import type { Member, ViewEvent } from '../lib/types';
import { hhmm } from '../lib/time';
import { Avatar } from '../components/ui';

export function timeLabel(e: ViewEvent, day?: string) {
  if (e.all_day) return 'Todo el día';
  const d = day ?? e.startDay;
  const startsToday = d === e.startDay;
  const endsToday = d === e.endDay;
  if (startsToday && endsToday) return `${hhmm(e.startMin)} – ${hhmm(e.endMin)}`;
  if (startsToday) return `Desde ${hhmm(e.startMin)}`;
  if (endsToday) return `Hasta ${hhmm(e.endMin)}`;
  return 'Todo el día';
}

export const memberOf = (e: ViewEvent, members: Map<number, Member>) => (e.memberIds.length ? members.get(e.memberIds[0]) : undefined);

export const EventCard = memo(function EventCard({ e, members, day, onOpen, size = 'md', showAvatar = true }: {
  e: ViewEvent;
  members: Map<number, Member>;
  day?: string;
  onOpen: (e: ViewEvent) => void;
  size?: 'sm' | 'md' | 'lg';
  showAvatar?: boolean;
}) {
  const m = memberOf(e, members);
  const pending = Boolean(e.pending);
  const big = size === 'lg';
  return (
    <button
      onClick={(ev) => {
        ev.stopPropagation();
        onOpen(e);
      }}
      className={`${colorClass(m?.color)} group relative flex w-full items-start gap-2 overflow-hidden rounded-xl text-left transition active:scale-[0.98] ${
        size === 'sm' ? 'px-2 py-1.5' : big ? 'px-4 py-3' : 'px-2.5 py-2'
      } ${pending ? 'pending-stripe outline-2 outline-dashed outline-[var(--m-strong)]' : ''}`}
      style={
        e.all_day
          ? { background: 'var(--m-strong)', color: 'white', borderLeft: '5px solid var(--m-strong)' }
          : { background: 'var(--m-soft)', color: 'var(--m-ink)', borderLeft: '5px solid var(--m-strong)' }
      }
    >
      <div className="min-w-0 flex-1">
        {!e.all_day && (
          <div className={`tabular font-bold opacity-80 ${size === 'sm' ? 'text-xs' : big ? 'text-base' : 'text-sm'}`}>
            {size === 'sm' && (day ?? e.startDay) === e.startDay ? hhmm(e.startMin) : timeLabel(e, day)}
          </div>
        )}
        <div className={`font-extrabold leading-snug ${size === 'sm' ? 'line-clamp-2 text-sm' : big ? 'text-xl' : 'line-clamp-2 text-[0.95rem]'}`}>
          {e.summary}
        </div>
        {big && e.location && (
          <div className="mt-0.5 flex items-center gap-1 truncate text-sm opacity-80">
            <MapPin size={14} aria-hidden /> {e.location}
          </div>
        )}
        {pending && (
          <div className="mt-0.5 flex items-center gap-1 text-xs font-bold">
            <CloudUpload size={13} aria-hidden /> Pendiente de envío
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {showAvatar && e.memberIds.length > 0 && (
          <div className="flex -space-x-2">
            {e.memberIds.slice(0, 3).map((id) => (
              <Avatar key={id} member={members.get(id)} size={size === 'sm' ? 18 : big ? 30 : 22} ring />
            ))}
          </div>
        )}
        {e.recurring_event_id && size !== 'sm' && <Repeat size={13} className="opacity-50" aria-label="Se repite" />}
      </div>
    </button>
  );
});
