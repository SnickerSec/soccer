import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getGuestCode, redeemGuestCode } from '@/modules/guest';
import { toast } from 'sonner';

/** Shows a code that opens this guest's membership on another device. */
export function GuestCodeButton() {
  const [issued, setIssued] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleGet = async () => {
    setBusy(true);
    const res = await getGuestCode();
    setBusy(false);
    if (res.success) setIssued(res.data);
    else toast.error(res.error || 'Could not get a code');
  };

  if (!issued) return <Button size="sm" variant="outline" disabled={busy} onClick={handleGet}>Get a code</Button>;

  return (
    <div className="space-y-1" role="status">
      <p className="guest-code select-all font-mono text-xl font-semibold tracking-widest">
        {issued.code.slice(0, 4)}-{issued.code.slice(4)}
      </p>
      <p className="text-xs text-muted-foreground">
        Works once, for {issued.minutes} minutes. Don&apos;t share it: it signs in as you.
      </p>
    </div>
  );
}

/** Where that code is typed, on the other device. */
export function GuestCodeForm({ id }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await redeemGuestCode(code);
    if (res.success) return;
    setBusy(false);
    setError(res.error || 'That did not work. Try again.');
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-1.5 text-left">
      <Label htmlFor={id} className="text-sm font-semibold">Your code</Label>
      <p className="text-xs text-muted-foreground">
        On the device you joined with, open Shinguard, then Settings, then Get a code.
      </p>
      <div className="flex gap-2">
        <Input
          id={id}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="ABCD-2345"
          maxLength={12}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
        <Button type="submit" disabled={busy || !code.trim()}>{busy ? 'Opening…' : 'Open'}</Button>
      </div>
      {error && <p className="text-sm text-destructive dark:text-red-400" role="alert">{error}</p>}
    </form>
  );
}
