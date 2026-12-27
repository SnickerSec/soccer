import React, { useEffect, useState } from 'react';
import { Bell, BellRing, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PUSH_STATE, disablePush, enablePush, getPushState } from '@/modules/push-client';
import { safeGetFromStorage, safeSetToStorage } from '@/modules/storage';
import { toast } from 'sonner';

const DISMISSED_KEY = 'shinguard_notifications_dismissed';

const EXPLANATION = {
  [PUSH_STATE.OFF]: 'Get a reminder before games and practices, and hear right away if one is canceled.',
  [PUSH_STATE.ON]: 'This device gets reminders, changes and chat.',
  [PUSH_STATE.BLOCKED]: 'Notifications are blocked for this site. Allow them in your browser or phone settings, then come back.',
  [PUSH_STATE.NEEDS_INSTALL]:
    'On an iPhone or iPad, add Shinguard to your Home Screen first: tap Share, then Add to Home Screen. Open it from there, sign in, and turn notifications on.',
  [PUSH_STATE.UNSUPPORTED]: 'This browser cannot show notifications. "Add to calendar" on the Events page is the next best thing.',
};

/** Turns notifications on for this device. `dismissible` is the nudge version. */
export function NotificationsCard({ dismissible = false }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(() => dismissible && Boolean(safeGetFromStorage(DISMISSED_KEY)));

  useEffect(() => {
    let live = true;
    getPushState()
      .catch(() => PUSH_STATE.UNSUPPORTED)
      .then((next) => live && setState(next));
    return () => { live = false; };
  }, []);

  if (!state || dismissed) return null;
  if (dismissible && ![PUSH_STATE.OFF, PUSH_STATE.NEEDS_INSTALL].includes(state)) return null;

  const isOn = state === PUSH_STATE.ON;

  const handleToggle = async () => {
    setBusy(true);
    if (isOn) {
      await disablePush();
    } else {
      const res = await enablePush();
      if (res.success) toast.success('Notifications are on');
      else toast.error(res.error || 'Could not turn on notifications');
    }
    setState(await getPushState());
    setBusy(false);
  };

  return (
    <Card className="flex items-start gap-3 p-4" id={dismissible ? 'notificationsNudge' : 'notificationsCard'}>
      {isOn ? <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        : <Bell className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />}
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-sm font-semibold">Notifications on this device</h3>
        <p className="text-sm text-muted-foreground">{EXPLANATION[state]}</p>
        {(isOn || state === PUSH_STATE.OFF) && (
          <Button size="sm" variant={isOn ? 'outline' : 'default'} disabled={busy} onClick={handleToggle}>
            {isOn ? 'Turn off' : 'Turn on'}
          </Button>
        )}
      </div>
      {dismissible && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Not now"
          onClick={() => { safeSetToStorage(DISMISSED_KEY, '1'); setDismissed(true); }}
          className="shrink-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </Card>
  );
}
