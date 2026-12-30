import React, { useState, useEffect, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  Plus,
  ArrowLeft,
  Copy,
  Trash2,
  LogOut,
  Settings,
  Users,
  Check,
  Link,
} from 'lucide-react';
import {
  getTeams,
  createTeam,
  updateTeam,
  deleteTeam,
  getTeamMembers,
  leaveTeam,
  generateInviteLink,
  removeMember,
  changeMemberRole,
  groupMembers,
  memberName,
} from '@/modules/team-manager';
import { copyText } from '@/modules/clipboard';
import { toast } from 'sonner';

const ROLES = [
  { value: 'family', label: 'Family', can: 'see the schedule, snack sign-up and team chat, and nothing about individual players' },
  { value: 'viewer', label: 'Viewer', can: 'see everything, including player ratings and evaluations, but not change it' },
  { value: 'coach', label: 'Coach', can: 'see player ratings and evaluations, and change the roster, games and schedule' },
  { value: 'owner', label: 'Owner', can: 'do everything you can: invite and remove people, change roles, and delete the team' },
];

export function TeamModal({
  isOpen,
  onClose,
  currentTeam,
  teams = [],
  initialTeamId = null,
  initialView = 'list',
  currentUserId = null,
  onTeamsUpdated,
  onSelectTeam,
}) {
  const [view, setView] = useState('list'); // 'list', 'edit', 'details'
  const [selectedTeam, setSelectedTeam] = useState(null);
  const [teamNameInput, setTeamNameInput] = useState('');
  const [teamDivisionInput, setTeamDivisionInput] = useState('10U');
  const [members, setMembers] = useState([]);
  const [inviteRole, setInviteRole] = useState('coach');
  const [inviteLink, setInviteLink] = useState('');
  const inviteLinkRef = useRef(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);

  const ownerCount = members.filter((m) => m.role === 'owner').length;
  const isOwner = selectedTeam?.role === 'owner';
  const canLeave = !isOwner || ownerCount > 1;
  const canDelete = isOwner;
  const { staff, families } = groupMembers(members);

  const loadTeamDetails = async (team) => {
    setSelectedTeam(team);
    setTeamNameInput(team.name);
    setTeamDivisionInput(team.ageDivision || '10U');
    setInviteLink('');
    setView('details');
    setMembers([]);
    // The member list carries e-mail addresses, which families do not get
    if (team.role === 'family') return;

    try {
      const res = await getTeamMembers(team.id);
      if (res.success) {
        setMembers(res.data || []);
      } else {
        toast.error(res.error || 'Failed to load team members');
      }
    } catch (e) {
      console.error('Failed to load team members:', e);
      toast.error('Failed to load team members');
    }
  };

  // Only the opening of the dialog picks the view. `teams` is in the deps so a
  // list that arrives late still resolves initialTeamId, but a refresh after
  // saving must not throw the form away and reopen it empty.
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;

    if (initialTeamId) {
      const team = teams.find((t) => t.id === initialTeamId);
      if (team) {
        loadTeamDetails(team);
        return;
      }
    }
    if (!justOpened) return;

    setInviteLink('');
    if (initialView === 'create') {
      handleCreateNew();
      return;
    }
    setView('list');
  }, [isOpen, initialTeamId, initialView, teams]);

  const handleCreateNew = () => {
    setSelectedTeam(null);
    setTeamNameInput('');
    setTeamDivisionInput('10U');
    setView('edit');
  };

  const handleCreateTeam = async (e) => {
    e.preventDefault();
    if (!teamNameInput.trim()) return;

    setIsSubmitting(true);
    try {
      const res = await createTeam(teamNameInput.trim(), teamDivisionInput);
      if (res.success) {
        toast.success(`Team "${teamNameInput.trim()}" created!`);
        onTeamsUpdated();
        onSelectTeam(res.data.id);
        onClose();
      } else {
        toast.error(res.error || 'Failed to create team');
      }
    } catch (e) {
      toast.error('Failed to create team');
    } finally {
      setIsSubmitting(false);
    }
  };

  // The form is one view for two operations, and it must stay one reference:
  // 719dde2 split the handler in two and left onSubmit pointing at the name it
  // had deleted, so opening the create form threw and unmounted the whole app.
  const handleSaveTeam = (e) => (selectedTeam ? handleUpdateTeam(e) : handleCreateTeam(e));

  const handleUpdateTeam = async (e) => {
    e.preventDefault();
    if (!teamNameInput.trim() || !selectedTeam) return;

    setIsSubmitting(true);
    try {
      const res = await updateTeam(selectedTeam.id, {
        name: teamNameInput.trim(),
        ageDivision: teamDivisionInput,
      });
      if (res.success) {
        toast.success('Team updated!');
        onTeamsUpdated();
        // The server answers with success alone, so what was sent is what there is
        setSelectedTeam({ ...selectedTeam, name: teamNameInput.trim(), ageDivision: teamDivisionInput });
        setView('details');
      } else {
        toast.error(res.error || 'Failed to update team');
      }
    } catch (e) {
      toast.error('Failed to update team');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGenerateInvite = async () => {
    if (!selectedTeam) return;
    try {
      const res = await generateInviteLink(selectedTeam.id, inviteRole);
      if (res.success && res.data) {
        const origin = window.location.origin;
        setInviteLink(`${origin}/?invite=${res.data.token}`);
        toast.success('Invite link generated!');
      } else {
        toast.error(res.error || 'Failed to generate invite');
      }
    } catch (e) {
      toast.error('Failed to generate invite');
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteLink) return;
    if (await copyText(inviteLink)) {
      toast.success('Invite link copied to clipboard!');
      return;
    }
    // The link is on screen, so leave it selected, ready to copy by hand
    inviteLinkRef.current?.focus();
    inviteLinkRef.current?.select();
    toast.error('Could not copy the link. It is selected, so you can copy it yourself.');
  };

  const handleRemoveMember = (member) => {
    const { id: memberId, role } = member;
    if (!selectedTeam) return;
    setConfirmDialog({
      title: `Remove ${memberName(member)}?`,
      description: role === 'family'
        ? 'Anything they had signed up to bring opens again. They can rejoin if they still have the family link. To stop that, reset the link in Team, then Settings.'
        : 'Are you sure you want to remove this member from the team?',
      confirmText: 'Remove Member',
      onConfirm: async () => {
        try {
          const res = await removeMember(selectedTeam.id, memberId);
          if (res.success) {
            toast.success('Member removed');
            setMembers((prev) => prev.filter((m) => m.id !== memberId));
          } else {
            toast.error(res.error || 'Failed to remove member');
          }
        } catch (e) {
          toast.error('Failed to remove member');
        }
      },
    });
  };

  const handleChangeRole = (member, role) => {
    if (!selectedTeam || role === member.role) return;
    const { label, can } = ROLES.find((r) => r.value === role);
    const isMe = member.userId === currentUserId;
    const name = isMe ? 'you' : memberName(member);
    setConfirmDialog({
      title: `Change ${isMe ? 'your role' : name} to ${label}?`,
      description: `${isMe ? 'You' : 'They'} will be able to ${can}.${
        isMe ? ' Only another owner can change it back.' : ''}`,
      confirmText: `Change to ${label}`,
      onConfirm: async () => {
        const res = await changeMemberRole(selectedTeam.id, member.id, role);
        if (!res.success) {
          toast.error(res.error || 'Failed to change the role');
          return;
        }
        toast.success(`${isMe ? 'You are' : `${name} is`} now ${label}`);
        setMembers((prev) => prev.map((m) => (m.id === member.id ? { ...m, role } : m)));
        if (isMe) {
          setSelectedTeam((prev) => ({ ...prev, role }));
          onTeamsUpdated();
        }
      },
    });
  };

  const handleLeaveTeam = () => {
    if (!selectedTeam) return;
    setConfirmDialog({
      title: `Leave ${selectedTeam.name}?`,
      description: `Are you sure you want to leave ${selectedTeam.name}? ${
        selectedTeam.role === 'family'
          ? 'You will lose the schedule and chat, and anything you signed up to bring opens again.'
          : "You will lose access to this team's roster and schedule."
      }`,
      confirmText: 'Leave Team',
      onConfirm: async () => {
        try {
          const res = await leaveTeam(selectedTeam.id);
          if (res.success) {
            toast.success(`Left ${selectedTeam.name}`);
            onTeamsUpdated();
            setView('list');
          } else {
            toast.error(res.error || 'Failed to leave team');
          }
        } catch (e) {
          toast.error('Failed to leave team');
        }
      },
    });
  };

  const handleDeleteTeam = () => {
    if (!selectedTeam) return;
    setConfirmDialog({
      title: `Delete ${selectedTeam.name}?`,
      description: `Are you sure you want to PERMANENTLY delete ${selectedTeam.name}? This will remove all roster data and game history for all members.`,
      confirmText: 'Delete Team',
      onConfirm: async () => {
        try {
          const res = await deleteTeam(selectedTeam.id);
          if (res.success) {
            toast.success('Team deleted');
            onTeamsUpdated();
            setView('list');
          } else {
            toast.error(res.error || 'Failed to delete team');
          }
        } catch (e) {
          toast.error('Failed to delete team');
        }
      },
    });
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" id="teamModal">
        <DialogHeader className="px-9 sm:pl-0">
          <DialogTitle className="text-base font-semibold" id="teamModalTitle">
            {view === 'list' && 'Manage Teams'}
            {view === 'edit' && (selectedTeam ? 'Edit Team' : 'Create New Team')}
            {view === 'details' && (selectedTeam?.name || 'Team Details')}
          </DialogTitle>
        </DialogHeader>

        {/* View 1: Teams List */}
        {view === 'list' && (
          <div className="space-y-4 py-2" id="teamListView">
            <ScrollArea className="max-h-64 pr-2" id="teamList">
              <div className="space-y-2">
              {teams.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">
                  No teams found. Create your first team below.
                </p>
              ) : (
                teams.map((team) => {
                  const isCurrent = currentTeam?.id === team.id;
                  return (
                    <div
                      key={team.id}
                      className="flex items-center justify-between p-3 rounded-lg border bg-card hover:bg-muted/40 transition-colors"
                    >
                      <div
                        className="flex-1 cursor-pointer rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          onSelectTeam(team.id);
                          onClose();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectTeam(team.id);
                            onClose();
                          }
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {team.name}
                          </span>
                          {isCurrent && (
                            <Badge variant="default" className="text-[10px] px-1.5 py-0">
                              Active
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                          <span>{team.ageDivision || '10U'}</span>
                          <span>•</span>
                          <span className="capitalize">{team.role || 'coach'}</span>
                        </div>
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => loadTeamDetails(team)}
                        className="h-8 w-8 text-muted-foreground"
                        title="Team settings & members"
                      >
                        <Settings className="h-4 w-4" />
                      </Button>
                    </div>
                  );
                })
              )}
              </div>
            </ScrollArea>

            <Button
              type="button"
              id="createTeamBtn"
              onClick={handleCreateNew}
              className="w-full flex items-center justify-center gap-2 text-xs"
            >
              <Plus className="h-4 w-4" />
              Create New Team
            </Button>
          </div>
        )}

        {/* View 2: Create / Edit Form */}
        {view === 'edit' && (
          <form onSubmit={handleSaveTeam} className="space-y-4 py-2" id="teamEditView">
            <div className="space-y-1.5">
              <Label htmlFor="teamNameInput" className="text-xs text-muted-foreground">
                Team Name:
              </Label>
              <Input
                type="text"
                id="teamNameInput"
                placeholder="e.g., Strikers FC"
                maxLength={50}
                value={teamNameInput}
                onChange={(e) => setTeamNameInput(e.target.value)}
                className="text-sm"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="teamDivision" className="text-xs text-muted-foreground">
                Age Division:
              </Label>
              <Select value={teamDivisionInput} onValueChange={setTeamDivisionInput}>
                <SelectTrigger id="teamDivision" className="text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="10U">10U</SelectItem>
                  <SelectItem value="12U">12U</SelectItem>
                  <SelectItem value="14U">14U</SelectItem>
                  <SelectItem value="16U">16U</SelectItem>
                  <SelectItem value="19U">19U</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                id="cancelTeamEdit"
                onClick={() => setView('list')}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                id="saveTeamBtn"
                disabled={isSubmitting}
                className="text-xs"
              >
                {isSubmitting ? 'Saving...' : 'Save Team'}
              </Button>
            </div>
          </form>
        )}

        {/* View 3: Team Details & Members */}
        {view === 'details' && selectedTeam && (
          <div className="space-y-4 py-2" id="teamDetailsView">
            {selectedTeam.role !== 'family' && (
              <ScrollArea className="max-h-[max(11rem,calc(100dvh-31rem))] pr-2" id="memberList">
                <div className="space-y-4">
                  <MemberGroup
                    title={staff.some((m) => m.role === 'viewer') ? 'Coaches and viewers' : 'Coaches'}
                    members={staff}
                    userId={currentUserId}
                    ownerCount={ownerCount}
                    canManage={isOwner}
                    onChangeRole={handleChangeRole}
                    onRemove={handleRemoveMember}
                  />
                  <MemberGroup
                    title="Families"
                    members={families}
                    userId={currentUserId}
                    ownerCount={ownerCount}
                    canManage={isOwner}
                    onChangeRole={handleChangeRole}
                    onRemove={handleRemoveMember}
                  />
                </div>
              </ScrollArea>
            )}

            {/* Invite Section */}
            {selectedTeam.role === 'owner' && (
              <div className="space-y-2 pt-2 border-t">
                <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Invite Coach
                </h4>
                <div className="flex items-center gap-2">
                  <Select value={inviteRole} onValueChange={setInviteRole}>
                    <SelectTrigger id="inviteRole" className="h-8 text-xs w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="coach">Coach (can edit)</SelectItem>
                      <SelectItem value="viewer">Viewer (read only)</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    id="generateInviteLink"
                    onClick={handleGenerateInvite}
                    className="h-8 text-xs flex items-center gap-1"
                  >
                    <Link className="h-3.5 w-3.5" />
                    Generate Link
                  </Button>
                </div>

                <p className="text-xs text-muted-foreground">
                  Coaches and viewers both see ratings and evaluations. To invite families, use
                  Settings on the Team tab.
                </p>

                {inviteLink && (
                  <div className="flex items-center gap-2 pt-1">
                    <Input
                      ref={inviteLinkRef}
                      type="text"
                      readOnly
                      value={inviteLink}
                      id="inviteLinkInput"
                      className="h-8 text-xs font-mono"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      id="copyInviteLink"
                      onClick={handleCopyInvite}
                      className="h-8 px-2 text-xs"
                      aria-label="Copy invite link"
                      title="Copy invite link"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Actions Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t">
              <Button
                type="button"
                variant="outline"
                size="sm"
                id="backToTeamList"
                onClick={() => setView('list')}
                className="text-xs flex items-center gap-1"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>

              <div className="flex items-center gap-1.5">
                {selectedTeam.role === 'owner' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    id="editTeamBtn"
                    onClick={() => setView('edit')}
                    className="text-xs"
                  >
                    Edit
                  </Button>
                )}

                {canLeave && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    id="leaveTeamBtn"
                    onClick={handleLeaveTeam}
                    className="text-xs"
                  >
                    Leave Team
                  </Button>
                )}

                {canDelete && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    id="deleteTeamBtn"
                    onClick={handleDeleteTeam}
                    className="text-xs"
                  >
                    Delete Team
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>

      <AlertDialog
        open={Boolean(confirmDialog)}
        onOpenChange={(open) => {
          if (!open) setConfirmDialog(null);
        }}
      >
        {confirmDialog && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirmDialog.title}</AlertDialogTitle>
              <AlertDialogDescription>
                {confirmDialog.description}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setConfirmDialog(null)}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant={confirmDialog.variant || "destructive"}
                onClick={() => {
                  const cb = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  if (cb) cb();
                }}
              >
                {confirmDialog.confirmText || "Confirm"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </Dialog>
  );
}

function MemberGroup({ title, members, userId, ownerCount, canManage, onChangeRole, onRemove }) {
  if (members.length === 0) return null;
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">{title} ({members.length})</h3>
      <ul className="space-y-1.5">
        {members.map((member) => {
          const name = memberName(member);
          const isMe = member.userId === userId;
          // The account name too, when the family goes by another
          const also = member.displayName && member.displayName !== name ? member.displayName : null;
          // Somebody in by name can only be family, and the last owner only owner
          const canChange = canManage && !member.isGuest && !(member.role === 'owner' && ownerCount <= 1);
          return (
            <li key={member.id} className="flex items-center gap-2 rounded-md bg-muted/40 p-2 text-sm">
              <Avatar className="h-7 w-7 shrink-0">
                <AvatarImage src={member.avatarUrl || ''} alt="" />
                <AvatarFallback>{name.charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{name}{isMe && ' (you)'}</p>
                <p className="break-words text-xs text-muted-foreground">
                  {[also, !canChange && ROLES.find((r) => r.value === member.role)?.label, member.isGuest && 'joined by name']
                    .filter(Boolean).join(', ')}
                </p>
              </div>
              {canChange && (
                <Select value={member.role} onValueChange={(role) => onChangeRole(member, role)}>
                  <SelectTrigger className="w-24 shrink-0 text-xs" aria-label={`Role of ${name}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLES.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {canManage && member.role !== 'owner' && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onRemove(member)}
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={`Remove ${name}`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
