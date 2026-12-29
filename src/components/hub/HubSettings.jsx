import React, { useEffect, useRef, useState } from 'react';
import { Copy, RefreshCw, Share2, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { hubApi } from '@/modules/hub';
import { copyText } from '@/modules/clipboard';
import { toast } from 'sonner';
import { InstallCard } from '@/components/InstallCard';
import { NotificationsCard } from './NotificationsCard';
import { GuestCodeButton } from './GuestCode';

export function HubSettings({ hub, team, isGuest = false }) {
  const canCoach = team.role === 'coach' || team.role === 'owner';
  const { info } = hub;

  const save = async (action) => {
    const res = await action;
    if (!res.success) toast.error(res.error || 'Could not save that');
    return res.success;
  };

  return (
    <div className="space-y-3 pb-4" id="hubSettings">
      <h2 className="text-lg font-semibold">Settings</h2>
      {team.role === 'owner' && <FamilyLinkCard team={team} />}
      {isGuest && (
        <Card className="space-y-2 p-4" id="guestCodeCard">
          <h3 className="text-sm font-semibold">Use another device</h3>
          <p className="text-sm text-muted-foreground">
            You joined by name, so a new phone or the installed iPhone app needs a code from here.
            Open Shinguard there, tap Team, then &quot;I have a code&quot;.
          </p>
          <GuestCodeButton />
        </Card>
      )}
      <InstallCard isGuest={isGuest} />
      <NotificationsCard />
      {!info ? (
        <p className="text-sm text-muted-foreground" role="status">
          {hub.error ? `Could not load your settings. ${hub.error}` : 'Loading…'}
        </p>
      ) : (
        <>
          <Card className="space-y-1 p-4">
            <h3 className="text-sm font-semibold">What to hear about</h3>
            <Toggle
              id="notifySchedule"
              label="Games and practices"
              hint="Reminders, changes, cancellations and coach announcements"
              checked={info.notifySchedule}
              onChange={(notifySchedule) => save(hub.saveMine({ notifySchedule }))}
            />
            <Toggle
              id="notifyChat"
              label="Team chat"
              checked={info.notifyChat}
              onChange={(notifyChat) => save(hub.saveMine({ notifyChat }))}
            />
          </Card>
          <FamilyNameCard
            saved={info.familyLabel}
            isGuest={isGuest}
            onSave={async (familyLabel) => {
              if (await save(hub.saveMine({ familyLabel }))) toast.success('Family name saved');
            }}
          />
          {canCoach && (
            <Card className="space-y-2 p-4">
              <h3 className="text-sm font-semibold">Team reminders</h3>
              <Toggle
                id="remindersEnabled"
                label="Remind the team"
                hint="A day before and two hours before each game and practice"
                checked={info.remindersEnabled}
                onChange={(remindersEnabled) => save(hub.saveReminders({ remindersEnabled }))}
              />
              <TimezoneRow
                timezone={info.timezone}
                onUse={(timezone) => save(hub.saveReminders({ timezone }))}
              />
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Toggle({ id, label, hint, checked, onChange }) {
  return (
    <div className="flex min-h-11 items-center gap-3">
      {/* The whole row is the target, so the box need not be a thumb wide */}
      <Checkbox className="!min-h-6 !min-w-6" id={id} checked={checked} onCheckedChange={(on) => onChange(on === true)} />
      <Label htmlFor={id} className="flex-1 cursor-pointer py-2 text-sm font-normal leading-snug">
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </Label>
    </div>
  );
}

function TimezoneRow({ timezone, onUse }) {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const name = (zone) => zone.replace(/_/g, ' ');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>Time zone: <strong>{timezone ? name(timezone) : 'not set, so no reminders go out'}</strong></span>
      {here !== timezone && (
        <Button size="sm" variant="outline" onClick={() => onUse(here)}>Use {name(here)}</Button>
      )}
    </div>
  );
}

function FamilyNameCard({ saved, isGuest, onSave }) {
  const [label, setLabel] = useState(saved);
  useEffect(() => setLabel(saved), [saved]);

  return (
    <Card className="p-4">
      <form
        className="space-y-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(label.trim());
        }}
      >
        <Label htmlFor="familyLabel" className="text-sm font-semibold">{isGuest ? 'Your name' : 'Your family'}</Label>
        <p className="text-xs text-muted-foreground">{isGuest ? 'Shown on the snack list and in chat.' : 'Shown on the snack list and beside your name in chat.'}</p>
        <div className="flex gap-2">
          <Input
            id="familyLabel"
            value={label}
            maxLength={60}
            placeholder="e.g., Mia's Family"
            onChange={(e) => setLabel(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={label.trim() === saved || (isGuest && !label.trim())}>Save</Button>
        </div>
      </form>
    </Card>
  );
}

function FamilyLinkCard({ team }) {
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const inputRef = useRef(null);

  const load = async (reset) => {
    setBusy(true);
    const res = await hubApi.familyLink(team.id, reset);
    setBusy(false);
    setConfirming(false);
    if (!res.success) {
      toast.error(res.error || 'Could not make a link');
      return;
    }
    setLink(res.data);
    if (reset) toast.success('New link made. The old one no longer works.');
  };

  const handleCopy = async () => {
    if (await copyText(link.url)) {
      toast.success('Link copied');
      return;
    }
    inputRef.current?.select();
    toast.error('Could not copy the link. It is selected, so you can copy it yourself.');
  };

  const handleShare = () => {
    navigator.share({
      title: team.name,
      text: `Join ${team.name} for the schedule, snack sign-up and team chat:`,
      url: link.url,
    }).catch(() => {
      // Closing the share sheet rejects too; the link is still on screen
    });
  };

  return (
    <Card className="space-y-3 border-primary/40 p-4" id="familyLinkCard">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <UserPlus className="h-4 w-4 text-primary" aria-hidden="true" /> Invite families
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          One link for everyone. Families see the schedule, snack list and chat. They never see
          your roster, ratings, lineups or evaluations. They can join with just a name, so send it
          only to people you know.
        </p>
      </div>
      {!link ? (
        <Button disabled={busy} onClick={() => load(false)}>Get the link</Button>
      ) : (
        <>
          <Input ref={inputRef} readOnly value={link.url} aria-label="Family link" className="font-mono text-xs" />
          <div className="flex flex-wrap gap-2">
            {navigator.share && (
              <Button onClick={handleShare} className="gap-1.5"><Share2 className="h-4 w-4" aria-hidden="true" /> Share</Button>
            )}
            <Button variant={navigator.share ? 'outline' : 'default'} onClick={handleCopy} className="gap-1.5">
              <Copy className="h-4 w-4" aria-hidden="true" /> Copy
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(true)} className="gap-1.5">
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Reset
            </Button>
          </div>
          {confirming && (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <p>The current link stops working. Families who already joined stay on the team.</p>
              <div className="flex gap-2">
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => load(true)}>Reset link</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep it</Button>
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Works until {new Date(link.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.
            Anyone with it can join, so share it only with the team. To remove someone, open Manage teams.
          </p>
        </>
      )}
    </Card>
  );
}
