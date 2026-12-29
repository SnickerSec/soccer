import React from 'react';
import { Smartphone, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useInstall } from '@/hooks/useInstall';
import { GuestCodeButton } from '@/components/hub/GuestCode';
import { INSTALL_STATE, appleSteps, dismissInstall, promptInstall } from '@/modules/install';

/** Offers to install the app. `dismissible` is the nudge, shown until told no. */
export function InstallCard({ dismissible = false, isGuest = false }) {
  const { state, nudge } = useInstall();
  const canInstall = state === INSTALL_STATE.READY || state === INSTALL_STATE.APPLE;
  if (dismissible ? !nudge : !canInstall) return null;

  return (
    <Card className="install-card flex items-start gap-3 p-4">
      <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-sm font-semibold">Install Shinguard as an app</h3>
        <p className="text-sm text-muted-foreground">
          {state === INSTALL_STATE.APPLE
            ? `Game reminders and chat alerts need it on an iPhone or iPad. ${appleSteps(isGuest)}`
            : 'Open it from its own icon, full screen. There is nothing to get from an app store.'}
        </p>
        {/* Settings has its own just above, and a new code cancels the last */}
        {state === INSTALL_STATE.APPLE && isGuest && dismissible && <GuestCodeButton />}
        {state === INSTALL_STATE.READY && <Button size="sm" onClick={promptInstall}>Install</Button>}
      </div>
      {dismissible && (
        <Button variant="ghost" size="icon" aria-label="Don't install" onClick={dismissInstall} className="shrink-0">
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </Card>
  );
}
