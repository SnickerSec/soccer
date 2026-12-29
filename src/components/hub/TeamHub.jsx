import React, { useState } from 'react';
import { CalendarDays, MessageCircle, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { HubEvents } from './HubEvents';
import { HubChat } from './HubChat';
import { HubSettings } from './HubSettings';
import { GuestCodeForm } from './GuestCode';

const VIEWS = [
  { id: 'events', label: 'Events', Icon: CalendarDays },
  { id: 'chat', label: 'Chat', Icon: MessageCircle },
  { id: 'settings', label: 'Settings', Icon: Settings2 },
];

/**
 * What families and coaches share: the events, who brings the snack, the chat.
 *
 * A family has this and nothing else; a coach has it as the Team tab.
 */
export function TeamHub({
  hub,
  user,
  team,
  view,
  onViewChange,
  isVisible,
  ageDivision,
  onSignIn,
  onCreateTeam,
}) {
  const [hasCode, setHasCode] = useState(false);

  if (!user || !team) {
    return (
      <Card className="mx-auto max-w-md space-y-3 border-dashed p-8 text-center" id="hubEmpty">
        <MessageCircle className="mx-auto h-10 w-10 text-primary" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Keep your families in the loop</h2>
        <p className="text-sm text-muted-foreground">
          Team chat, snack sign-up, and reminders before every game and practice.
          Send families one link and they can join.
        </p>
        <Button onClick={user ? onCreateTeam : onSignIn}>
          {user ? 'Create a team' : 'Sign in to start'}
        </Button>
        {!user && (hasCode
          ? <GuestCodeForm id="hubGuestCode" />
          : <Button variant="link" onClick={() => setHasCode(true)}>I have a code</Button>)}
      </Card>
    );
  }

  const unread = hub.info?.unread || 0;

  return (
    <div className="hub mx-auto flex max-w-2xl flex-col">
      <div className="hub-panel min-h-0 flex-1">
        {view === 'events' && (
          <HubEvents hub={hub} user={user} team={team} ageDivision={ageDivision} />
        )}
        {view === 'chat' && <HubChat key={team.id} hub={hub} team={team} isVisible={isVisible} />}
        {view === 'settings' && <HubSettings key={team.id} hub={hub} team={team} isGuest={user.isGuest} />}
      </div>

      <nav aria-label="Team" className="hub-nav grid grid-cols-3 gap-1 border-t bg-card p-1">
        {VIEWS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onViewChange(id)}
            aria-current={view === id ? 'page' : undefined}
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-xs font-medium text-muted-foreground',
              view === id && 'bg-primary/10 font-semibold text-primary'
            )}
          >
            <span className="relative">
              <Icon className="h-5 w-5" aria-hidden="true" />
              {id === 'chat' && unread > 0 && <UnreadBadge count={unread} />}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

export function UnreadBadge({ count }) {
  return (
    <span className="unread-badge absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground">
      {count > 99 ? '99+' : count}
      <span className="sr-only"> unread</span>
    </span>
  );
}
