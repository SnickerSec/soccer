import React, { useState } from 'react';
import { Dumbbell, Edit2, MapPin, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { eventTimes, upcomingEvents } from '@/modules/hub';
import { formatMatchDate } from '@/modules/schedule';

const PREVIEW = 3;

/** The practices still to come, on the Schedule tab. */
export function PracticeList({ practices = [], onAdd, onEdit }) {
  const [showAll, setShowAll] = useState(false);
  const upcoming = upcomingEvents(practices);
  const visible = showAll ? upcoming : upcoming.slice(0, PREVIEW);

  return (
    <Card className="shadow-sm" id="practiceList">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Dumbbell className="h-4 w-4 text-primary" aria-hidden="true" /> Practices
          </h3>
          <Button size="sm" variant="outline" onClick={onAdd} className="h-8 gap-1.5 text-xs">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add Practice
          </Button>
        </div>
        {upcoming.length === 0 && (
          <p className="text-xs text-muted-foreground">No practices coming up.</p>
        )}
        <ul className="divide-y">
          {visible.map((practice) => (
            <li key={practice.id} className="flex items-center justify-between gap-2 py-1.5">
              <div className="min-w-0 text-sm">
                <p className={cn('font-medium', practice.status === 'canceled' && 'text-muted-foreground line-through')}>
                  {formatMatchDate(practice.gameDate)} · {eventTimes(practice)}
                </p>
                {practice.location && (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{practice.location}</span>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {practice.status === 'canceled' && <Badge variant="destructive" className="text-[10px]">Canceled</Badge>}
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => onEdit(practice)}
                  aria-label={`Edit practice on ${formatMatchDate(practice.gameDate)}`}
                  className="h-8 w-8"
                >
                  <Edit2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {upcoming.length > PREVIEW && (
          <Button size="sm" variant="ghost" onClick={() => setShowAll((all) => !all)} className="w-full text-xs">
            {showAll ? 'Show fewer' : `Show all ${upcoming.length}`}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
