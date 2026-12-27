import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { getInviteInfo, acceptInvite } from '@/modules/team-manager';
import { toast } from 'sonner';

const ROLE_NAMES = { family: 'Family', coach: 'Coach', viewer: 'Viewer' };

/**
 * `autoAccept` is for someone back from signing in, which they did by pressing
 * Join: asking them to press it again would read as the first one failing.
 */
export function InviteModal({ isOpen, token, signedIn, autoAccept, onSignIn, onClose, onInviteAccepted }) {
  const [inviteData, setInviteData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAccepting, setIsAccepting] = useState(false);

  useEffect(() => {
    if (isOpen && token) {
      setIsLoading(true);
      getInviteInfo(token)
        .then((res) => {
          if (res.success && res.data) {
            setInviteData(res.data);
          } else {
            toast.error(res.error || 'Invalid or expired invite');
            onClose();
          }
        })
        .catch(() => {
          toast.error('Failed to load invitation info');
          onClose();
        })
        .finally(() => setIsLoading(false));
    }
  }, [isOpen, token]);

  const shouldAutoAccept = Boolean(isOpen && autoAccept && signedIn && inviteData);
  useEffect(() => {
    if (shouldAutoAccept) handleAccept();
  }, [shouldAutoAccept]);

  if (!isOpen || !token) return null;

  async function handleAccept() {
    if (!signedIn) {
      onSignIn(token);
      return;
    }
    setIsAccepting(true);
    try {
      const res = await acceptInvite(token);
      if (res.success) {
        toast.success(`Joined ${inviteData?.teamName || 'team'} successfully!`);
        onInviteAccepted(res.data?.teamId);
        onClose();
      } else {
        toast.error(res.error || 'Failed to accept invitation');
      }
    } catch (e) {
      toast.error('Failed to accept invitation');
    } finally {
      setIsAccepting(false);
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" id="inviteModal">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">Team Invitation</DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <div className="py-6 text-center text-xs text-muted-foreground">
            Loading invitation details...
          </div>
        ) : inviteData ? (
          <div className="space-y-4 py-2">
            <p className="text-xs text-muted-foreground" id="inviteMessage">
              {inviteData.role === 'family'
                ? 'Join for the schedule, snack sign-up and team chat.'
                : "You've been invited to join a soccer team."}
            </p>

            <div className="p-3 rounded-lg border bg-muted/40 text-xs space-y-1.5" id="inviteDetails">
              <p>
                <strong className="text-foreground">Team:</strong>{' '}
                <span id="inviteTeamName">{inviteData.teamName || 'Soccer Team'}</span>
              </p>
              <p>
                <strong className="text-foreground">Role:</strong>{' '}
                <span id="inviteRoleName" className="capitalize">{ROLE_NAMES[inviteData.role] || 'Coach'}</span>
              </p>
              {inviteData.invitedBy && (
                <p>
                  <strong className="text-foreground">Invited by:</strong>{' '}
                  <span id="inviteByName">{inviteData.invitedBy}</span>
                </p>
              )}
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                id="declineInvite"
                onClick={onClose}
                className="text-xs"
              >
                Decline
              </Button>
              <Button
                type="button"
                size="sm"
                id="acceptInvite"
                onClick={handleAccept}
                disabled={isAccepting}
                className="text-xs"
              >
                {isAccepting ? 'Joining...' : signedIn ? 'Accept Invitation' : 'Join with Google'}
              </Button>
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
