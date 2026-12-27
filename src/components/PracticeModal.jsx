import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { toDateOnly } from '@/modules/schedule';
import { weeklyDates } from '@/modules/hub';

const blank = (last) => ({
  gameDate: toDateOnly(),
  gameTime: last?.gameTime || '17:00',
  endTime: last?.endTime || '18:00',
  location: last?.location || '',
  notes: '',
});

/** Adds a practice, or one a week; edits, cancels or deletes one. */
export function PracticeModal({ isOpen, practice, lastPractice, laterCount = 0, onClose, onSave, onCancelPractice, onDelete }) {
  const [form, setForm] = useState(() => blank());
  const [until, setUntil] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setForm(practice
      ? Object.fromEntries(Object.keys(blank()).map((key) => [key, practice[key] || '']))
      : blank(lastPractice));
    setUntil('');
    setDeleting(false);
    // Only what it opened with: lastPractice moves as practices are added
  }, [isOpen, practice]);

  const field = (key) => ({
    id: `practice-${key}`,
    value: form[key],
    onChange: (e) => setForm((prev) => ({ ...prev, [key]: e.target.value })),
  });
  const dates = form.gameDate ? weeklyDates(form.gameDate, practice ? '' : until) : [];
  const canceled = practice?.status === 'canceled';
  const badEnd = Boolean(form.endTime && form.gameTime && form.endTime <= form.gameTime);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (badEnd) return;
    onSave({ ...form, location: form.location.trim(), notes: form.notes.trim() }, dates);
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
                <Label htmlFor="practice-gameDate">Date</Label>
                <Input type="date" required {...field('gameDate')} />
              </div>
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
                  {dates.length > 1 && (
                    <p className="text-xs text-muted-foreground" role="status">Adds {dates.length} practices.</p>
                  )}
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
                    onClick={() => { onCancelPractice(practice, !canceled); onClose(); }}
                  >
                    {canceled ? 'Put this practice back on' : 'Cancel this practice'}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Families are notified when a practice is canceled. Deleting one tells nobody.
                  </p>
                  {!deleting ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full text-destructive dark:text-red-400"
                      onClick={() => (laterCount > 0 ? setDeleting(true) : onDelete(practice, false))}
                    >
                      Delete
                    </Button>
                  ) : (
                    <div className="grid gap-2">
                      <Button type="button" variant="destructive" onClick={() => onDelete(practice, false)}>
                        Delete only this one
                      </Button>
                      <Button type="button" variant="destructive" onClick={() => onDelete(practice, true)}>
                        Delete this and {laterCount} later
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </ScrollArea>
          <DialogFooter className="flex-row justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            <Button type="submit" disabled={badEnd}>{practice ? 'Save' : 'Add'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
