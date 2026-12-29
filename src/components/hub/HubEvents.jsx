import React, { useState } from 'react';
import {
  Apple, CalendarPlus, Check, Cookie, ExternalLink, Flag, MapPin, Shirt, Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { eventTimes, eventTitle, isPractice, upcomingEvents } from '@/modules/hub';
import { formatMatchDate, generateSeasonIcs, toDateOnly } from '@/modules/schedule';
import { downloadTextFile, exportFilename } from '@/modules/export';
import { toast } from 'sonner';
import { InstallCard } from '@/components/InstallCard';
import { useInstall } from '@/hooks/useInstall';
import { NotificationsCard } from './NotificationsCard';

const DUTIES = [
  { id: 'snack', label: 'Snack', name: 'snackParent', userId: 'snackUserId', Icon: Cookie },
  { id: 'fruit', label: 'Halftime fruit', name: 'fruitParent', userId: 'fruitUserId', Icon: Apple },
];

const PAGE = 8;

export function HubEvents({ hub, user, team, ageDivision }) {
  const [shown, setShown] = useState(PAGE);
  // The sign-up waiting on a family name, asked for once
  const [naming, setNaming] = useState(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(null);
  const { nudge: offerInstall } = useInstall();

  if (!hub.events) {
    return hub.error ? (
      <div className="space-y-3 py-10 text-center" role="alert">
        <p className="text-sm text-muted-foreground">Could not load the schedule. {hub.error}</p>
        <Button variant="outline" onClick={hub.refresh}>Try again</Button>
      </div>
    ) : (
      <p className="py-10 text-center text-sm text-muted-foreground" role="status">Loading schedule…</p>
    );
  }

  const events = upcomingEvents(hub.events);

  const change = async (event, duty, take) => {
    setBusy(`${event.id}-${duty.id}`);
    const res = await hub.changeSignup(event, duty.id, take);
    setBusy(null);
    if (!res.success) toast.error(res.error || 'That did not go through. Try again.');
    else if (take) toast.success(`You're down for ${duty.label.toLowerCase()} on ${formatMatchDate(event.gameDate)}`);
    else toast.info(`${duty.label} is open again`);
  };

  const handleSignUp = (event, duty) => {
    if (hub.info?.familyLabel) {
      change(event, duty, true);
      return;
    }
    setLabel(user.displayName || '');
    setNaming({ event, duty });
  };

  const handleName = async (e) => {
    e.preventDefault();
    const { event, duty } = naming;
    const res = await hub.saveMine({ familyLabel: label.trim() });
    if (!res.success) {
      toast.error(res.error || 'Could not save your family name');
      return;
    }
    setNaming(null);
    change(event, duty, true);
  };

  const handleCalendar = () => {
    downloadTextFile(
      exportFilename(team.name || 'Team', 'ics'),
      generateSeasonIcs(events, team.name, ageDivision),
      'text/calendar;charset=utf-8'
    );
  };

  return (
    <div className="space-y-3 pb-4" id="hubEvents">
      <div className="flex items-center justify-between gap-2">
        <h2 className="truncate text-lg font-semibold">{team.name}</h2>
        {events.length > 0 && (
          <Button variant="outline" size="sm" onClick={handleCalendar} className="shrink-0 gap-1.5 text-xs">
            <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Add to calendar
          </Button>
        )}
      </div>

      {/* One request at a time, or the events start halfway down a phone */}
      {offerInstall ? <InstallCard dismissible isGuest={user.isGuest} /> : <NotificationsCard dismissible />}

      {events.length === 0 && (
        <Card className="border-dashed p-8 text-center text-sm text-muted-foreground">
          Nothing coming up yet. Games and practices show here once the coach adds them in the Schedule tab.
        </Card>
      )}

      {events.slice(0, shown).map((event) => (
        <EventCard
          key={event.id}
          event={event}
          userId={user.id}
          busy={busy}
          onSignUp={handleSignUp}
          onBackOut={(e, duty) => change(e, duty, false)}
        />
      ))}

      {events.length > shown && (
        <Button variant="outline" className="w-full" onClick={() => setShown((n) => n + PAGE)}>
          Show more ({events.length - shown})
        </Button>
      )}

      <Dialog open={Boolean(naming)} onOpenChange={(open) => !open && setNaming(null)}>
        <DialogContent className="sm:max-w-sm" id="familyNameDialog">
          <form onSubmit={handleName} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Who should we put down?</DialogTitle>
              <DialogDescription>
                The team sees this on the snack list and in chat. We only ask once.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="familyNameInput">Your family</Label>
              <Input
                id="familyNameInput"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., Mia's Family"
                maxLength={60}
                required
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={!label.trim()}>Sign up</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EventCard({ event, userId, busy, onSignUp, onBackOut }) {
  const canceled = event.status === 'canceled';
  const today = event.gameDate === toDateOnly();

  return (
    <Card className={cn('hub-event space-y-3 p-4', today && !canceled && 'border-primary')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-primary">
            {today ? 'Today' : formatMatchDate(event.gameDate)} · {eventTimes(event)}
          </p>
          <h3 className={cn('break-words text-base font-bold', canceled && 'text-muted-foreground line-through')}>
            {eventTitle(event)}
          </h3>
        </div>
        {canceled ? (
          <Badge variant="destructive">Canceled</Badge>
        ) : (
          <Badge variant="outline">
            {isPractice(event) ? 'Practice' : event.homeAway === 'away' ? 'Away' : 'Home'}
          </Badge>
        )}
      </div>

      {(event.location || event.jerseyColor) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {event.location && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 py-1 text-primary underline-offset-2 hover:underline"
            >
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{event.location}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="sr-only">(opens a map)</span>
            </a>
          )}
          {event.jerseyColor && (
            <span className="flex items-center gap-1.5 py-1">
              <Shirt className="h-4 w-4 shrink-0" aria-hidden="true" /> {event.jerseyColor}
            </span>
          )}
        </div>
      )}

      {event.notes && <p className="whitespace-pre-line break-words text-sm">{event.notes}</p>}

      {!canceled && !isPractice(event) && (
        <ul className="divide-y rounded-lg border">
          {DUTIES.map((duty) => {
            const holder = event[duty.name];
            const mine = event[duty.userId] === userId;
            const waiting = busy === `${event.id}-${duty.id}`;
            return (
              <li key={duty.id} className="flex min-h-12 items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <duty.Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 break-words">
                    {duty.label}
                    {holder && <strong className="font-semibold">: {holder}</strong>}
                  </span>
                </span>
                {mine ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={waiting}
                    onClick={() => onBackOut(event, duty)}
                    aria-label={`Can't bring ${duty.label.toLowerCase()} ${eventTitle(event)}`}
                    className="shrink-0"
                  >
                    Can&apos;t make it
                  </Button>
                ) : holder ? (
                  <Check className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-label="Covered" />
                ) : (
                  <Button
                    size="sm"
                    disabled={waiting}
                    onClick={() => onSignUp(event, duty)}
                    aria-label={`Sign up for ${duty.label.toLowerCase()} ${eventTitle(event)}`}
                    className="shrink-0"
                  >
                    Sign up
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!canceled && (event.refereeDuty || event.fieldSetup) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {event.refereeDuty && (
            <span className="flex items-center gap-1"><Flag className="h-3.5 w-3.5" aria-hidden="true" /> Referee: {event.refereeDuty}</span>
          )}
          {event.fieldSetup && (
            <span className="flex items-center gap-1"><Wrench className="h-3.5 w-3.5" aria-hidden="true" /> Setup: {event.fieldSetup}</span>
          )}
        </div>
      )}
    </Card>
  );
}
