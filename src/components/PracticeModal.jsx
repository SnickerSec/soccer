import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { formatMatchDate, toDateOnly } from '@/modules/schedule';
import { weekday, weeklyDates } from '@/modules/hub';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const blank = (last) => ({
  gameDate: toDateOnly(),
  gameTime: last?.gameTime || '17:00',
  endTime: last?.endTime || '18:00',
  location: last?.location || '',
  notes: '',
});

const NONE = [];

/** Adds a practice, or a season of them on chosen weekdays; edits, cancels
 * or deletes one, alone or with the `later` ones of its set. */
export function PracticeModal({ isOpen, practice, lastPractice, later = NONE, onClose, onSave, onCancelPractice, onDelete }) {
  const [form, setForm] = useState(() => blank());
  const [until, setUntil] = useState('');
  // Null until a day is tapped: the date's own weekday, whatever the date becomes
  const [pickedDays, setPickedDays] = useState(null);
  const [andLater, setAndLater] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setForm(practice
      ? Object.fromEntries(Object.keys(blank()).map((key) => [key, practice[key] || '']))
      : blank(lastPractice));
    setUntil('');
    setPickedDays(null);
    setAndLater(false);
    setDeleting(false);
    // Only what it opened with: lastPractice moves as practices are added
  }, [isOpen, practice]);

  const field = (key) => ({
    id: `practice-${key}`,
    value: form[key],
    onChange: (e) => setForm((prev) => ({ ...prev, [key]: e.target.value })),
  });
  const days = pickedDays ?? (form.gameDate ? [weekday(form.gameDate)] : []);
  const dates = form.gameDate && !practice ? weeklyDates(form.gameDate, until, days) : [];
  const noDates = Boolean(!practice && form.gameDate && dates.length === 0);
  const toggleDay = (day) => setPickedDays(days.includes(day) ? days.filter((d) => d !== day) : [...days, day]);
  const canceled = practice?.status === 'canceled';
  // Each practice has its own date, so a new one can only be for this one
  const newDate = Boolean(practice) && form.gameDate !== practice.gameDate;
  const withLater = andLater && !newDate ? later : NONE;
  // Leaves out those already called off, or already on
  const toCancel = practice ? [practice, ...withLater.filter((p) => (p.status === 'canceled') === canceled)] : NONE;
  const badEnd = Boolean(form.endTime && form.gameTime && form.endTime <= form.gameTime);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (badEnd || noDates) return;
    onSave({ ...form, location: form.location.trim(), notes: form.notes.trim() }, dates, withLater);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-md" id="practiceModal">
        <DialogHeader>
          <DialogTitle>{practice ? 'Edit Practice' : 'Add Practice'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4">
          <ScrollArea className="min-h-0 flex-1 pr-3">
            <div className="space-y-3 p-1">
              <div className="space-y-1.5">
                <Label htmlFor="practice-gameDate">{practice ? 'Date' : 'Start date'}</Label>
                <Input type="date" required {...field('gameDate')} />
              </div>
              {later.length > 0 && (
                <fieldset className="space-y-1">
                  <legend className="text-sm font-medium leading-none">Change</legend>
                  {[
                    { value: false, label: 'Only this practice' },
                    { value: true, label: `This and ${later.length} later` },
                  ].map(({ value, label }) => (
                    <label key={label} className={cn('flex min-h-11 items-center gap-2 text-sm', value && newDate && 'text-muted-foreground')}>
                      <input
                        type="radio"
                        name="practice-scope"
                        className="h-4 w-4 accent-primary"
                        checked={(withLater.length > 0) === value}
                        disabled={value && newDate}
                        onChange={() => setAndLater(value)}
                      />
                      {label}
                    </label>
                  ))}
                  {newDate && <p className="text-xs text-muted-foreground">A new date is for this practice only.</p>}
                </fieldset>
              )}
              {!practice && (
                <div className="space-y-1.5" role="group" aria-labelledby="practice-days-label">
                  <p id="practice-days-label" className="text-sm font-medium leading-none">Days</p>
                  <div className="grid grid-cols-7 gap-1">
                    {DAYS.map((name, day) => {
                      const on = days.includes(day);
                      return (
                        <Button
                          key={name}
                          type="button"
                          variant={on ? 'default' : 'outline'}
                          aria-pressed={on}
                          aria-label={name}
                          onClick={() => toggleDay(day)}
                          className={cn('h-11 min-w-0 px-0 text-xs', !on && 'text-muted-foreground')}
                        >
                          {name.slice(0, 3)}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="practice-gameTime">Starts</Label>
                  <Input type="time" required {...field('gameTime')} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="practice-endTime">Ends</Label>
                  <Input type="time" aria-invalid={badEnd} aria-describedby={badEnd ? 'practice-end-error' : undefined} {...field('endTime')} />
                </div>
              </div>
              {badEnd && (
                <p id="practice-end-error" role="alert" className="text-xs text-destructive dark:text-red-400">
                  The end has to be after the start.
                </p>
              )}
              {!practice && (
                <div className="space-y-1.5">
                  <Label htmlFor="practice-until">Repeat weekly until (optional)</Label>
                  <Input
                    type="date"
                    id="practice-until"
                    min={form.gameDate}
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground" role="status">
                    {noDates && (days.length === 0 ? 'Pick at least one day.' : 'None of those days fall between these dates.')}
                    {dates.length === 1 && dates[0] !== form.gameDate && `Adds one practice, on ${formatMatchDate(dates[0])}.`}
                    {dates.length > 1 && `Adds ${dates.length} practices, ${formatMatchDate(dates[0])} to ${formatMatchDate(dates.at(-1))}.`}
                  </p>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="practice-location">Field / Park</Label>
                <Input placeholder="e.g., District Park, Field 2" maxLength={255} {...field('location')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="practice-notes">Note to families</Label>
                <Input placeholder="e.g., Bring a ball and water" maxLength={500} {...field('notes')} />
              </div>

              {practice && (
                <div className="space-y-2 border-t pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() => { onCancelPractice(toCancel, !canceled); onClose(); }}
                  >
                    {toCancel.length > 1
                      ? (canceled ? `Put this and ${toCancel.length - 1} later back on` : `Cancel this and ${toCancel.length - 1} later`)
                      : (canceled ? 'Put this practice back on' : 'Cancel this practice')}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Families are notified when a practice is canceled. Deleting one tells nobody.
                  </p>
                  {!deleting ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full text-destructive dark:text-red-400"
                      onClick={() => (later.length > 0 ? setDeleting(true) : onDelete(practice, false))}
                    >
                      Delete
                    </Button>
                  ) : (
                    <div className="grid gap-2">
                      <Button type="button" variant="destructive" onClick={() => onDelete(practice, false)}>
                        Delete only this one
                      </Button>
                      <Button type="button" variant="destructive" onClick={() => onDelete(practice, true)}>
                        Delete this and {later.length} later
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </ScrollArea>
          <DialogFooter className="flex-row justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            <Button type="submit" disabled={badEnd || noDates}>{practice ? 'Save' : 'Add'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
