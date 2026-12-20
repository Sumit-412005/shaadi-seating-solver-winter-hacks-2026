import { Accessibility, CircleCheck, CircleHelp, CircleX, Flame, Lock, Minus, Split, Star, Wind } from 'lucide-react';
import { RSVP_LABEL, ZONE_LABEL } from '../../lib/labels.js';

/** @param {{ icon?: any, tone?: string, title?: string, children: import('react').ReactNode }} props */
export const Badge = ({ icon: Icon, tone = 'bg-plain-50 text-ink-soft', title, children }) => (
  <span title={title} className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${tone}`}>
    {Icon && <Icon aria-hidden className="size-3.5" />}
    {children}
  </span>
);

const RSVP = {
  CONFIRMED: { icon: CircleCheck, tone: 'bg-good-50 text-good-700' },
  PENDING: { icon: CircleHelp, tone: 'bg-note-50 text-note-800' },
  DECLINED: { icon: CircleX, tone: 'bg-plain-50 text-ink-soft' },
};
export const RsvpBadge = ({ status }) => <Badge {...RSVP[status]}>{RSVP_LABEL[status]}</Badge>;

const ZONE = {
  WARM: { icon: Flame, tone: 'bg-warm-50 text-warm-800' },
  NEUTRAL: { icon: Minus, tone: 'bg-plain-50 text-ink-soft' },
  DRAFT_PRONE: { icon: Wind, tone: 'bg-cold-50 text-cold-800' },
};
export const ZoneBadge = ({ zone }) => <Badge {...ZONE[zone]}>{ZONE_LABEL[zone]}</Badge>;

/** What a guest needs or wishes, each with icon and text. @param {{ guest: object, hasConflict?: boolean, isLocked?: boolean }} props */
export function NeedBadges({ guest, hasConflict = false, isLocked = false }) {
  return (
    <>
      {guest.requiresWheelchair && (
        <Badge icon={Accessibility} tone="bg-wheel-50 text-wheel-800">
          Wheelchair
        </Badge>
      )}
      {guest.requiresWarmSeating && (
        <Badge icon={Flame} tone="bg-warm-50 text-warm-800" title="Has to sit at a warm table">
          Needs warmth
        </Badge>
      )}
      {!guest.requiresWarmSeating && guest.preferredZone && <Badge title="A wish, not a requirement">Prefers {ZONE_LABEL[guest.preferredZone].toLowerCase()}</Badge>}
      {guest.vipTier !== 'NONE' && <Badge icon={Star}>VIP</Badge>}
      {hasConflict && (
        <Badge icon={Split} tone="bg-bad-50 text-bad-800" title="Must not share a table with somebody">
          Conflict
        </Badge>
      )}
      {isLocked && <Badge icon={Lock}>Locked</Badge>}
    </>
  );
}
