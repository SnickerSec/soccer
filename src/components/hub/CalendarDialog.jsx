import React, { useEffect, useRef, useState } from 'react';
import { CalendarPlus, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { copyText } from '@/modules/clipboard';
import { googleCalendarUrl, hubApi, webcalUrl } from '@/modules/hub';
import { isApple } from '@/modules/install';
import { toast } from 'sonner';

/** Puts the team's schedule in the calendar on this device, and keeps it there. */
export function CalendarDialog({ team, isOpen, onClose, onDownload }) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const inputRef = useRef(null);
  // Google takes a new calendar from a computer only
  const isPhone = window.matchMedia('(pointer: coarse)').matches;
  const apple = isApple();

  const load = async (reset = false) => {
    setBusy(true);
    setError('');
    const res = await hubApi.calendarLink(team.id, reset);
    setBusy(false);
    setConfirming(false);
    if (!res.success) {
      setError(res.error || 'Could not get your calendar link');
      return;
    }
    setUrl(res.data.url);
    if (reset) toast.success('New link made. Add it to your calendar again.');
  };

  useEffect(() => {
    if (isOpen && !url) load();
  }, [isOpen]);

  const handleCopy = async () => {
    if (await copyText(url)) {
      toast.success('Link copied');
      return;
    }
    inputRef.current?.select();
    toast.error('Could not copy the link. It is selected, so you can copy it yourself.');
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" id="calendarDialog">
        <DialogHeader className="px-9 sm:pl-0">
          <DialogTitle>Add to your calendar</DialogTitle>
          <DialogDescription>
            New games and practices show up on their own, and ones that move or are canceled change to match.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="space-y-2" role="alert">
            <p className="text-sm text-destructive dark:text-red-400">{error}</p>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => load()}>Try again</Button>
          </div>
        )}
        {!url && !error && <p className="text-sm text-muted-foreground" role="status">Getting your link…</p>}

        {url && (
          <div className="space-y-4">
            {(apple || !isPhone) && (
              <Button asChild className="w-full gap-1.5">
                <a href={webcalUrl(url)}>
                  <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                  {apple ? 'Add to Apple Calendar' : 'Add to Apple Calendar or Outlook'}
                </a>
              </Button>
            )}
            {!isPhone && (
              <Button asChild variant="outline" className="w-full">
                <a href={googleCalendarUrl(url)} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>
              </Button>
            )}

            <div className="space-y-1.5">
              {isPhone && (
                <>
                  <h3 className="text-sm font-semibold">Google Calendar</h3>
                  <p className="text-sm text-muted-foreground">
                    Google only adds calendars from a computer. Open Shinguard there, or copy this link
                    and in Google Calendar choose Other calendars, +, From URL. It then shows on your phone too.
                  </p>
                </>
              )}
              <div className="flex gap-2">
                <Input ref={inputRef} readOnly value={url} aria-label="Calendar link" className="font-mono text-xs" />
                <Button variant="outline" onClick={handleCopy} className="shrink-0 gap-1.5">
                  <Copy className="h-4 w-4" aria-hidden="true" /> Copy
                </Button>
              </div>
            </div>

            <p className="text-sm text-muted-foreground">
              Your calendar app decides when to check for changes, and some take a day or more. For
              last-minute news, turn on notifications in Settings.
            </p>

            <div className="space-y-2 border-t pt-3">
              <p className="text-xs text-muted-foreground">
                This link is yours. Anyone who has it can see the schedule, so don&apos;t share it.
              </p>
              {confirming ? (
                <div className="space-y-2 text-sm">
                  <p>The old link stops working, so you will need to add the calendar again.</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive" disabled={busy} onClick={() => load(true)}>Make a new link</Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep it</Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-x-4">
                  <Button variant="link" className="px-0 text-xs" onClick={() => setConfirming(true)}>Replace this link</Button>
                  {onDownload && (
                    <Button variant="link" className="px-0 text-xs" onClick={onDownload}>
                      Download a copy that won&apos;t update
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
