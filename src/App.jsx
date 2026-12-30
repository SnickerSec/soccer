import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Header } from '@/components/Header';
import { RosterTab } from '@/components/RosterTab';
import { GameSettings } from '@/components/GameSettings';
import { LineupSection } from '@/components/LineupSection';
import { SeasonTab } from '@/components/SeasonTab';
import { ScheduleTab } from '@/components/ScheduleTab';
import { EvaluationTab } from '@/components/EvaluationTab';
import { SharedLineupNotice } from '@/components/SharedLineupNotice';
import { loadLiveMatch } from '@/modules/live-match';
import { TeamModal } from '@/components/TeamModal';
import { SaveGameModal } from '@/components/SaveGameModal';
import { LoadGameDialog } from '@/components/LoadGameDialog';
import { EditGameModal } from '@/components/EditGameModal';
import { GameNotesModal } from '@/components/GameNotesModal';
import { MatchdayDialog } from '@/components/MatchdayDialog';
import { FixtureModal } from '@/components/FixtureModal';
import { CustomFormationModal } from '@/components/CustomFormationModal';
import { RosterImportModal } from '@/components/RosterImportModal';
import { ScheduleImportModal } from '@/components/ScheduleImportModal';
import { InviteModal } from '@/components/InviteModal';
import { Footer } from '@/components/Footer';
import { PracticeModal } from '@/components/PracticeModal';
import { TeamHub } from '@/components/hub/TeamHub';
import { InstallCard } from '@/components/InstallCard';
import { isApple, isInstalled } from '@/modules/install';
import { useTeamHub } from '@/hooks/useTeamHub';
import { adoptSignups, changedFields, hubTarget, isPractice } from '@/modules/hub';
import { refreshPush } from '@/modules/push-client';
import { PrintSheet } from '@/components/PrintSheet';
import { Tabs, TabsContent } from '@/components/ui/tabs';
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
import { cn } from '@/lib/utils';
import { CONSTANTS } from '@/constants';
import { UndoHistory } from '@/modules/history';
import {
  safeGetFromStorage,
  safeSetToStorage,
  safeRemoveFromStorage,
  safeParseJSON,
} from '@/modules/storage';
import { shuffleArray } from '@/modules/utils';
import {
  getPositionsForFormation,
  getFormationsForFieldSize,
  formationHasMidfieldLine,
} from '@/modules/formations';
import { generateLineup, validateLineup, sittingInQuarter } from '@/modules/lineup-engine';
import { ratedForStrategy } from '@/modules/line-strength';
import { recalculateGamePlayers } from '@/modules/game-edit';
import { rosterPushDecision } from '@/modules/roster-push-guard';
import { calculatePlayerStats, currentQuarters, currentPlayerPositions } from '@/modules/season-stats';
import {
  validateRename,
  renameInGames,
  renameInLineup,
  renameInFixtures,
} from '@/modules/player-rename';
import {
  initAuth,
  signInWithGoogle,
  signOut,
  getCurrentUser,
  getUserSettings,
  updateUserSettings,
} from '@/modules/auth';
import { useTheme } from '@/contexts/ThemeContext';
import {
  initSync,
  pushPlayers,
  pushGame,
  pushGameUpdate,
  pushGamesDelete,
  pushFixturesDelete,
  pushFixturesUpdate,
  pushGameDelete,
  pushFixture,
  pushFixturesBulk,
  pushFixtureUpdate,
  pushFixtureDelete,
  pushSettings,
  getSyncStatus,
  getCurrentTeamId,
  setCurrentTeam,
  SYNC_STATUS,
} from '@/modules/sync';
import { syncMessage } from '@/modules/sync-message';
import {
  getTeams,
  getInviteTokenFromUrl,
  clearInviteTokenFromUrl,
} from '@/modules/team-manager';
import {
  downloadTextFile,
  lineupCsv,
  lineupClipboardText,
  lineupText,
  rosterText,
  seasonStatsCsv,
  exportFilename,
  seasonStatsFilename,
} from '@/modules/export';
import { normalizeSettings, sameSettings } from '@/modules/team-settings';
import { generateMatchCardPdf } from '@/modules/match-card-pdf';
import { extractPlayersFromFile } from '@/modules/roster-importer';
import { extractFixturesFromFile } from '@/modules/schedule-importer';
import { copyText } from '@/modules/clipboard';
import { buildShareUrl, decodeShareData, sharePayload } from '@/modules/share-link';
import { toast } from 'sonner';

/** Who the generator is handed: the players who are here. */
const isAvailable = (p) => !p.status || p.status === 'available';

/** Says what became of a change that did not reach the team, if anything did. */
function reportSync(what, result) {
  const message = syncMessage(what, result);
  // One id for the queued notice: five taps with a bad signal are one notice.
  if (message?.level === 'info') toast.info(message.text, { id: 'sync-queued' });
  else if (message) toast.error(message.text);
}

/**
 * The schedule as localStorage has it.
 *
 * sync() writes the server's copy there, so this is also how a pull reaches
 * the screen: read it again once the sync that ran at sign-in or on a team
 * switch has finished.
 */
function readStoredFixtures() {
  const saved = safeParseJSON(
    safeGetFromStorage(CONSTANTS.STORAGE_KEYS.SCHEDULE),
    []
  );
  return Array.isArray(saved) ? saved : [];
}

/**
 * How the team plays, as localStorage has it — and, since sync() writes the
 * team's copy there, how a pull reaches the screen.
 *
 * Normalized on the way out: what is stored may have been written by another
 * coach's device, and may name a custom formation only they have.
 */
function readStoredSettings() {
  return normalizeSettings(
    safeParseJSON(safeGetFromStorage(CONSTANTS.STORAGE_KEYS.SETTINGS), {})
  );
}

/**
 * Creating a team needs an account, and signing in is a whole-page redirect to
 * Google — so the intent has to outlive this component. The flag is read once
 * and removed, so a later reload does not reopen the dialog on its own.
 */
const PENDING_CREATE_TEAM_KEY = 'shinguard_pending_create_team';

/** The same for an invitation opened signed out: which one, for the way back. */
const PENDING_INVITE_KEY = 'shinguard_pending_invite';

/**
 * Set while the open team is one this device follows as a family. The role is
 * not known until the teams load, and without this every visit would show a
 * parent the coach's lineup screen first.
 */
const FAMILY_VIEW_KEY = 'shinguard_family_view';

const newId = () => ((typeof crypto !== 'undefined' && crypto.randomUUID)
  ? crypto.randomUUID()
  : `fix-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export default function App() {
  // Navigation
  const [hubView, setHubView] = useState('events');
  // Where a tapped notification wants to go, until its team is open
  const [pendingHub, setPendingHub] = useState(null);
  const [authSettled, setAuthSettled] = useState(false);

  // Players & Captains
  const [players, setPlayers] = useState(() => {
    const saved = safeParseJSON(
      safeGetFromStorage(CONSTANTS.STORAGE_KEYS.PLAYERS),
      []
    );
    return Array.isArray(saved) ? saved : [];
  });

  const [activeTab, setActiveTab] = useState(
    // The app an iPhone has just installed is empty and signed out. The Team tab
    // is where a family gets in from there.
    () => (isApple() && isInstalled() && players.length === 0 ? 'team' : 'roster')
  );
  const [captains, setCaptains] = useState(() => {
    const saved = safeParseJSON(
      safeGetFromStorage(CONSTANTS.STORAGE_KEYS.PLAYERS),
      []
    );
    return Array.isArray(saved) ? saved.filter((p) => p && p.isCaptain).map((p) => p.name) : [];
  });

  // Settings
  const [settings, setSettings] = useState(readStoredSettings);

  // Lineup. Kept in storage so a refresh does not lose it — a lineup opened
  // from a saved game or generated at the field is the one the coach is about
  // to use. It is stamped with the team it was made for, since the team is not
  // known until sign-in settles and another side's lineup must not reappear.
  const [storedLineup] = useState(() => {
    const saved = safeParseJSON(safeGetFromStorage(CONSTANTS.STORAGE_KEYS.CURRENT_LINEUP), null);
    return saved && saved.lineup && Array.isArray(saved.lineup.quarters) ? saved : null;
  });
  const [lineup, setLineup] = useState(() => storedLineup?.lineup || null);
  const [isGenerating, setIsGenerating] = useState(false);
  // State would be a render late: a second tap in the same frame still sees
  // isGenerating false, so the guard against running twice is a ref.
  const generatingRef = useRef(false);
  // On a phone the roster and Game Settings sit between the Generate button
  // and the lineup, so a tap that worked showed only a toast: the lineup was
  // two screens further down. A lineup the coach asked for is scrolled to once
  // it has rendered. A swap, an undo or Regenerate (which is on the lineup
  // already) changes the lineup without asking to be taken anywhere.
  const revealLineupRef = useRef(false);
  useEffect(() => {
    if (!lineup || !revealLineupRef.current) return;
    revealLineupRef.current = false;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('lineupDisplay')?.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  }, [lineup]);

  // Game History / Season
  const [gameHistory, setGameHistory] = useState(() => {
    const saved = safeParseJSON(
      safeGetFromStorage(CONSTANTS.STORAGE_KEYS.LINEUP_HISTORY),
      []
    );
    return Array.isArray(saved) ? saved : [];
  });

  // Match Schedule Fixtures
  const [fixtures, setFixtures] = useState(readStoredFixtures);

  // Auth & Teams
  const [currentUser, setCurrentUser] = useState(null);
  const [teams, setTeams] = useState([]);
  const [currentTeam, setCurrentTeamState] = useState(null);
  const [syncStatus, setSyncStatus] = useState(SYNC_STATUS.OFFLINE);

  // Modals
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [teamModalInitialTeamId, setTeamModalInitialTeamId] = useState(null);
  const [teamModalInitialView, setTeamModalInitialView] = useState('list');
  const [isSaveGameOpen, setIsSaveGameOpen] = useState(false);
  const [isLoadGameOpen, setIsLoadGameOpen] = useState(false);
  const [isMatchdayOpen, setIsMatchdayOpen] = useState(false);
  const [isCustomFormationOpen, setIsCustomFormationOpen] = useState(false);
  const [isFixtureModalOpen, setIsFixtureModalOpen] = useState(false);
  const [editingFixture, setEditingFixture] = useState(null);
  const [practiceModal, setPracticeModal] = useState({ isOpen: false, practice: null });
  const [matchdayFixture, setMatchdayFixture] = useState(null);
  const [rosterImportData, setRosterImportData] = useState(null);
  const [scheduleImportData, setScheduleImportData] = useState(null);
  const [editingGame, setEditingGame] = useState(null);
  const [notesModalGame, setNotesModalGame] = useState(null);
  const [inviteToken, setInviteToken] = useState(null);
  const [autoAcceptInvite, setAutoAcceptInvite] = useState(false);
  // A lineup opened from a share link. Held apart from the coach's own and
  // saved nowhere: it used to be loaded as this device's roster, captains and
  // formation, which replaced theirs.
  const [sharedView, setSharedView] = useState(null);
  // A Live Match started on this device and not finished. The dialog keeps
  // it in storage; this is only whether there is one, for the button label
  // and the offer to resume after a reload.
  const [liveMatchInProgress, setLiveMatchInProgress] = useState(false);
  const offeredResumeRef = useRef(false);
  const [confirmDialog, setConfirmDialog] = useState(null);

  // Undo / Redo History
  const historyRef = useRef(new UndoHistory({ limit: CONSTANTS.MAX_UNDO_STACK_SIZE }));
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  // State Refs to prevent stale closure timing issues
  const playersRef = useRef(players);
  playersRef.current = players;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const teamsRef = useRef(teams);
  teamsRef.current = teams;
  const currentTeamRef = useRef(currentTeam);
  currentTeamRef.current = currentTeam;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  // Written whenever the lineup changes, but not for the copy just read back:
  // at that moment the team has not loaded, and rewriting it would lose the
  // team it was stamped with.
  useEffect(() => {
    if (lineup === storedLineup?.lineup) return;
    if (!lineup) {
      safeRemoveFromStorage(CONSTANTS.STORAGE_KEYS.CURRENT_LINEUP);
      return;
    }
    safeSetToStorage(
      CONSTANTS.STORAGE_KEYS.CURRENT_LINEUP,
      JSON.stringify({ teamId: currentTeamRef.current?.id || null, lineup })
    );
  }, [lineup, storedLineup]);

  // Once the team is known, a restored lineup made for a different one goes.
  useEffect(() => {
    if (!currentTeam || !storedLineup?.teamId) return;
    if (storedLineup.teamId !== currentTeam.id) {
      setLineup((prev) => (prev === storedLineup.lineup ? null : prev));
    }
  }, [currentTeam, storedLineup]);
  const testAuthUserRef = useRef(null);
  // Renames waiting to be told to the server. Held rather than sent on their
  // own so they travel with the roster push that already carries the new name.
  const pendingRenamesRef = useRef([]);

  // What undo and redo move between. UndoHistory holds the stacks and clones
  // what it is given, so a later edit cannot reach back into a snapshot.
  const snapshot = useCallback(
    () => ({ players, captains, settings }),
    [players, captains, settings]
  );

  const restore = (state) => {
    setPlayers(state.players);
    setCaptains(state.captains);
    setSettings(state.settings);
  };

  const syncHistoryFlags = () => {
    setCanUndo(historyRef.current.canUndo);
    setCanRedo(historyRef.current.canRedo);
  };

  // Track state for undo
  const saveSnapshot = useCallback(() => {
    historyRef.current.record(snapshot());
    syncHistoryFlags();
  }, [snapshot]);

  const handleUndo = useCallback(() => {
    const previous = historyRef.current.undo(snapshot());
    if (!previous) return;
    restore(previous);
    syncHistoryFlags();
    toast.info('Undo applied');
  }, [snapshot]);

  const handleRedo = useCallback(() => {
    const next = historyRef.current.redo(snapshot());
    if (!next) return;
    restore(next);
    syncHistoryFlags();
    toast.info('Redo applied');
  }, [snapshot]);

  /**
   * The roster this effect has already accounted for, per team.
   *
   * The push below must not fire merely because a sign-in or a team switch
   * just set currentUser/currentTeam. At that moment `players` is whatever
   * this device happens to hold — [] in a browser opening this origin for the
   * first time — and the pull that fills it in has not landed yet. Pushing
   * then hands PUT /players an empty roster, and that route replaces the whole
   * list, so signing in deletes the team's players for everyone.
   *
   * That is not hypothetical: it is how the roster was lost when the app moved
   * to a new domain, because a new origin gets empty localStorage. The same
   * hazard is why the settings push is deliberately not an effect.
   *
   * So the first run for a team only records what it saw, and handleSelectTeam
   * records the roster it adopts from the pull. A push happens when the roster
   * differs from that — which is a real edit.
   */
  const syncedRosterRef = useRef(null);

  // Persist players to storage & cloud sync
  useEffect(() => {
    const roster = players.map((p) => ({
      ...p,
      isCaptain: captains.includes(p.name),
    }));
    const serialized = JSON.stringify(roster);
    safeSetToStorage(CONSTANTS.STORAGE_KEYS.PLAYERS, serialized);

    if (!currentUser || !currentTeam) {
      syncedRosterRef.current = null;
      return;
    }

    const { push, next } = rosterPushDecision(syncedRosterRef.current, {
      teamKey: `${currentUser.id}:${currentTeam.id}`,
      serialized,
    });
    syncedRosterRef.current = next;
    if (!push) return;

    // Drained here so the rename and the roster that already carries the new
    // name reach the server as one write: it moves the player's saved games
    // in the same transaction that saves the roster. Put back if the write
    // fails, so the next push carries them again rather than leaving the
    // server's history pointing at a name nobody holds.
    const renames = pendingRenamesRef.current;
    pendingRenamesRef.current = [];
    const keepForRetry = () => {
      if (renames.length > 0) {
        pendingRenamesRef.current = [...renames, ...pendingRenamesRef.current];
      }
    };
    pushPlayers(roster, { renames })
      .then((result) => {
        if (!result) return;
        if (result.success === false) {
          // A queued write carries its renames with it; holding them here too
          // would send them a second time on the next push, against a roster
          // that already has the new names.
          if (!result.queued) keepForRetry();
          return;
        }
        // Players another coach edited at the same time, which the merge
        // settled in their favour — including a rename it had to abandon.
        // Saying so is the point of tracking them: an edit that vanishes
        // without a word is the one a coach acts on at the next game.
        if (result.conflicts?.length > 0) {
          toast.warning(
            `Another coach was editing at the same time. Their version won for: ${result.conflicts.join(', ')}.`
          );
        }
      })
      .catch(keepForRetry);
  
  }, [players, captains, currentUser, currentTeam]);

  // Persist settings
  useEffect(() => {
    safeSetToStorage(CONSTANTS.STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
  }, [settings]);

  /**
   * Take up the roster and history a pull left in localStorage.
   *
   * sync() writes the server's roster to storage but cannot touch React state,
   * and startup used to adopt only the schedule and the settings from it. So
   * the roster sat in storage unread, `players` stayed [], and the effect that
   * persists players then wrote that [] straight back over it — the coach
   * signed in and found an empty roster tab even when the server had one.
   */
  const adoptRoster = useCallback(() => {
    const localPlayers = safeParseJSON(
      safeGetFromStorage(CONSTANTS.STORAGE_KEYS.PLAYERS),
      []
    );
    // What the pull adopted, so the effect does not push the server its own
    // roster back and bump roster_version for every other coach.
    const user = currentUserRef.current;
    const team = currentTeamRef.current;
    if (user && team) {
      syncedRosterRef.current = {
        team: `${user.id}:${team.id}`,
        roster: JSON.stringify(
          localPlayers.map((p) => ({ ...p, isCaptain: !!p.isCaptain }))
        ),
      };
    }
    setPlayers(localPlayers);
    setCaptains(localPlayers.filter((p) => p.isCaptain).map((p) => p.name));
    setGameHistory(
      safeParseJSON(safeGetFromStorage(CONSTANTS.STORAGE_KEYS.LINEUP_HISTORY), [])
    );
  }, []);

  /** Take up what a pull or a team switch left in localStorage. */
  const adoptSettings = useCallback(() => {
    const stored = readStoredSettings();
    settingsRef.current = stored;
    setSettings(stored);
  }, []);

  /**
   * Change how the team plays.
   *
   * Everything that moves the division, the field size or the formation comes
   * through here, so the change reaches the other coaches instead of only this
   * device. It is deliberately not an effect on `settings`: those fire on a
   * pull and on a team switch too, which would push the team its own settings
   * back — or, worse, hand the team being switched to the settings of the one
   * being left.
   *
   * `push: false` is for the caller that is not changing the team at all:
   * reopening a saved game sets the screen up the way that game was played,
   * which is nobody else's business.
   */
  const updateSettings = useCallback((patch, { push = true } = {}) => {
    const previous = settingsRef.current;
    const next = normalizeSettings({ ...previous, ...patch });
    settingsRef.current = next;
    setSettings(next);

    const canWrite = currentTeamRef.current?.role !== 'viewer';
    if (push && canWrite && currentUserRef.current && currentTeamRef.current
        && !sameSettings(previous, next)) {
      pushSettings(next)
        .then((result) => {
          reportSync('Team settings', result);
        })
        .catch(() => {
          toast.error('Failed to sync team settings to cloud');
        });
    }
  }, []);

  // Persist game history
  useEffect(() => {
    safeSetToStorage(
      CONSTANTS.STORAGE_KEYS.LINEUP_HISTORY,
      JSON.stringify(gameHistory)
    );
  }, [gameHistory]);

  // Persist schedule fixtures
  useEffect(() => {
    safeSetToStorage(
      CONSTANTS.STORAGE_KEYS.SCHEDULE,
      JSON.stringify(fixtures)
    );
  }, [fixtures]);

  // Check URL for share parameter or invite token on mount
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const lineupParam = urlParams.get('lineup') || urlParams.get('share');
    if (lineupParam) {
      const raw = decodeShareData(lineupParam);
      const decoded = raw && raw.quarters ? sharePayload(raw) : null;
      if (decoded) {
        setSharedView({
          teamName: decoded.teamName || '',
          players: decoded.players,
          captains: Array.isArray(decoded.captains) ? decoded.captains : [],
          lineup: {
            quarters: decoded.quarters,
            formation: decoded.formation || settingsRef.current.formation,
            fieldPlayers: decoded.fieldPlayers || settingsRef.current.fieldPlayers,
            warnings: [],
            playerStats: decoded.players,
            generatedAt: Date.now(),
          },
        });
        setActiveTab('roster');
      } else {
        // A chat app that cuts a long link short is how this happens
        toast.error('This share link is incomplete or damaged. Ask for it to be sent again.');
      }
    }

    const token = getInviteTokenFromUrl();
    if (token) {
      setInviteToken(token);
    } else {
      try {
        const pending = sessionStorage.getItem(PENDING_INVITE_KEY);
        if (pending) {
          sessionStorage.removeItem(PENDING_INVITE_KEY);
          setInviteToken(pending);
          setAutoAcceptInvite(true);
        }
      } catch {
        // No session storage: the link in the chat still works, signed in now
      }
    }

    const target = hubTarget(window.location.href);
    if (target) {
      setPendingHub(target);
      const url = new URL(window.location.href);
      url.searchParams.delete('hub');
      url.searchParams.delete('team');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  }, []);

  // The same destination, handed over by the service worker to an open app
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const handleMessage = (event) => {
      if (event.data?.type === 'open-hub') setPendingHub(hubTarget(event.data.url));
    };
    navigator.serviceWorker.addEventListener('message', handleMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleMessage);
  }, []);

  const handleSignOut = useCallback(() => {
    if (!currentUser?.isGuest) {
      signOut();
      return;
    }
    setConfirmDialog({
      title: 'Sign out?',
      description: 'You joined by name, so there is nothing to sign back in with. You would have to join again from the family link, as somebody new.',
      confirmText: 'Sign out',
      onConfirm: signOut,
    });
  }, [currentUser]);

  const handleInviteSignIn = useCallback((token) => {
    try {
      sessionStorage.setItem(PENDING_INVITE_KEY, token);
    } catch {
      // They can open the link again once signed in
    }
    signInWithGoogle();
  }, []);

  // Re-read when the team settles or changes and whenever the dialog closes,
  // which is when a match is finished, discarded or set aside.
  useEffect(() => {
    if (isMatchdayOpen) return;
    const inProgress = Boolean(loadLiveMatch(currentTeam?.id ?? null));
    setLiveMatchInProgress(inProgress);
    // Once per page load: a reload mid-match lands on the Lineup tab with
    // the dialog shut, and a coach should not have to know where to look.
    if (inProgress && !offeredResumeRef.current) {
      offeredResumeRef.current = true;
      toast('A match is in progress', {
        id: 'resume-live-match',
        duration: 15000,
        action: {
          label: 'Resume',
          onClick: () => {
            setMatchdayFixture(null);
            setIsMatchdayOpen(true);
          },
        },
      });
    }
  }, [currentTeam, isMatchdayOpen]);

  /** Leave a shared lineup, and take it out of the address so a reload does not reopen it. */
  const closeSharedView = useCallback(() => {
    setSharedView(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('lineup');
    url.searchParams.delete('share');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, []);

  // Initialize Auth & Sync
  const refreshTeams = useCallback(async () => {
    try {
      const res = await getTeams();
      if (res.success && res.data) {
        teamsRef.current = res.data;
        setTeams(res.data);
        const teamId = getCurrentTeamId();
        const active = res.data.find((t) => t.id === teamId) || res.data[0];
        setCurrentTeamState(active || null);
        return active || null;
      } else if (!res.success) {
        console.error('Failed to load teams:', res.error);
        toast.error(res.error || 'Failed to load teams');
      }
    } catch (e) {
      console.error('Failed to load teams:', e);
      toast.error('Failed to load teams');
    }
    return null;
  }, []);

  // The coach's theme, which user_settings has held all along and nothing ever
  // read back. It is adopted only on a device with no preference of its own —
  // a phone being signed into for the first time — and pushed whenever it
  // changes after that, so the next new device starts where this one left off.
  const { theme, setTheme, hasStoredPreference } = useTheme();
  const themeAdoptedRef = useRef(false);
  const syncedThemeRef = useRef(null);

  const adoptRemoteTheme = useCallback(async () => {
    const remote = await getUserSettings();
    // What the server already holds, so the push below does not send it
    // straight back on every sign-in.
    syncedThemeRef.current = remote?.theme || null;
    if (!hasStoredPreference && (remote?.theme === 'dark' || remote?.theme === 'light')) {
      setTheme(remote.theme);
    }
    themeAdoptedRef.current = true;
  }, [hasStoredPreference, setTheme]);

  useEffect(() => {
    // Not before the adoption has run, or the dark this device defaults to
    // would overwrite the light the coach chose on the other one.
    if (!currentUser || !themeAdoptedRef.current) return;
    if (syncedThemeRef.current === theme) return;
    syncedThemeRef.current = theme;
    updateUserSettings({ theme }).catch(() => {
      // Swallowed intentionally: theme preference is non-critical and will resync on next session
    });
  }, [theme, currentUser]);

  useEffect(() => {
    const setupAuth = async () => {
      try {
        const user = await initAuth((event, u) => {
          if (!testAuthUserRef.current) {
            setCurrentUser(u);
          }
        });
        if (!testAuthUserRef.current && user) {
          setCurrentUser(user);
          await initSync((status, meta) => {
            setSyncStatus(status);
            // A pull — from the online handler as much as from startup — has
            // just replaced the stored schedule with the server's.
            if (meta?.pulled) {
              setFixtures(readStoredFixtures());
              adoptSettings();
              adoptRoster();
            }
          });
          // initSync drains the queue and pulls; the schedule and the
          // settings it wrote are newer than the ones this component read when
          // it mounted.
          setFixtures(readStoredFixtures());
          adoptSettings();
          const active = await refreshTeams();
          // With no default team saved, or one since left or deleted, the
          // screen falls back to the first team while the sync engine still
          // has none, or the old one — and then nothing done here was sent.
          if (active && active.id !== getCurrentTeamId()) {
            await setCurrentTeam(active.id);
            setFixtures(readStoredFixtures());
            adoptSettings();
          }
          // refreshTeams is what settles which team is open, so the roster the
          // pull left in storage is taken up after it rather than before.
          adoptRoster();
          await adoptRemoteTheme();
          refreshPush();
        }
      } catch (err) {
        console.error('Auth/Sync init error:', err);
        toast.error('Could not initialize cloud sync. Working in offline mode.');
      } finally {
        setAuthSettled(true);
      }
    };
    setupAuth();
  }, [refreshTeams, adoptSettings, adoptRemoteTheme]);

  const openCreateTeamDialog = useCallback(() => {
    setTeamModalInitialTeamId(null);
    setTeamModalInitialView('create');
    setIsTeamModalOpen(true);
  }, []);

  // The button is there whether or not anyone is signed in — a coach with no
  // account is precisely the one with no team — so signed out it starts the
  // sign-in and leaves a note to open the dialog once the redirect lands back.
  const handleCreateTeam = useCallback(() => {
    if (currentUser) {
      openCreateTeamDialog();
      return;
    }
    try {
      sessionStorage.setItem(PENDING_CREATE_TEAM_KEY, '1');
    } catch {
      // A browser that refuses session storage still gets the sign-in.
    }
    signInWithGoogle();
  }, [currentUser, openCreateTeamDialog]);

  useEffect(() => {
    if (!currentUser) return;
    let pending = false;
    try {
      pending = sessionStorage.getItem(PENDING_CREATE_TEAM_KEY) === '1';
      if (pending) sessionStorage.removeItem(PENDING_CREATE_TEAM_KEY);
    } catch {
      pending = false;
    }
    if (pending) openCreateTeamDialog();
  }, [currentUser, openCreateTeamDialog]);

  // Expose lineupGenerator on window for tests and integration
  useEffect(() => {
    window.lineupGenerator = {
      get currentUser() {
        return currentUser;
      },
      set currentUser(user) {
        testAuthUserRef.current = user;
        setCurrentUser(user);
      },
      get teams() {
        return teamsRef.current;
      },
      set teams(newTeams) {
        teamsRef.current = newTeams || [];
        setTeams(newTeams || []);
      },
      get currentTeamId() {
        return currentTeamRef.current?.id;
      },
      set currentTeamId(id) {
        const list = teamsRef.current || [];
        const found = list.find((t) => t.id === id) || (id ? { id } : null);
        currentTeamRef.current = found;
        setCurrentTeamState(found);
        if (id) setCurrentTeam(id);
      },
      updateAuthUI: (user) => {
        testAuthUserRef.current = user;
        setCurrentUser(user);
        const userMenu = document.getElementById('userMenu');
        const authSignedOut = document.getElementById('authSignedOut');
        if (user) {
          if (userMenu) userMenu.classList.remove('hidden');
          if (authSignedOut) authSignedOut.classList.add('hidden');
          const nameEl = document.getElementById('accountName');
          if (nameEl) nameEl.textContent = user.displayName || 'Coach';
          const emailEl = document.getElementById('accountEmail');
          if (emailEl) emailEl.textContent = user.email || '';
        } else {
          if (userMenu) userMenu.classList.add('hidden');
          if (authSignedOut) authSignedOut.classList.remove('hidden');
          const panel = document.getElementById('accountPanel');
          if (panel) panel.classList.add('hidden');
        }
        if (window.__authCallback) window.__authCallback(user);
      },
      updateTeamSelector: () => {},
      updateSyncStatusUI: (status) => {
        const norm = ['syncing', 'synced', 'error', 'offline'].includes(status) ? status : 'offline';
        setSyncStatus(norm);
        const el = document.getElementById('syncStatus');
        if (el) {
          el.className = `sync-status flex items-center gap-1.5 text-xs ${norm}`;
          const textEl = el.querySelector('.sync-text');
          if (textEl) {
            textEl.textContent =
              norm === 'syncing'
                ? 'Syncing...'
                : norm === 'synced'
                ? 'Synced'
                : norm === 'error'
                ? 'Sync Error'
                : 'Offline';
          }
          const useEl = el.querySelector('.sync-icon use');
          if (useEl) {
            useEl.setAttribute('href', `/assets/icons.svg#icon-sync-${norm}`);
          }
        }
      },
      switchTeam: (teamId) => {
        if (window.__switched) window.__switched.push(teamId);
        handleSelectTeam(teamId);
      },
      showTeamModal: () => {
        setIsTeamModalOpen(true);
      },
      showTeamDetails: async (teamId) => {
        setTeamModalInitialTeamId(teamId);
        setIsTeamModalOpen(true);
      },
    };
  }, [currentUser, currentTeam, teams, syncStatus]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Don't trigger when typing in input or textarea
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        handleGenerateLineup();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  // Team Selection
  const handleSelectTeam = async (teamId) => {
    // The ref, because a team just joined is not in this render's list yet
    const selected = teamsRef.current.find((t) => t.id === teamId);
    setCurrentTeamState(selected || null);
    // setCurrentTeam sends whatever is queued and then pulls. A sync() of our
    // own beside it would race that pull ahead of the drain, and a game still
    // queued for this team would be missing from what the pull wrote.
    await setCurrentTeam(teamId);
    // The roster, the captains and the history the pull just wrote to storage.
    adoptRoster();
    // sync() has already pulled this team's schedule into localStorage. The
    // fetch that used to live here adopted the cloud list only when it had at
    // least one match in it, so a team whose last match another coach deleted
    // kept showing the one this device remembered.
    setFixtures(readStoredFixtures());
    // Each team keeps its own division, field size and formation, so the
    // switch brings this one's rather than leaving the last one's on screen.
    adoptSettings();
    toast.success(`Switched to ${selected?.name || 'team'}`);
  };

  // Player handlers
  const handleAddPlayer = ({ name, number }) => {
    if (players.length >= CONSTANTS.MAX_PLAYERS) {
      toast.error(`Maximum of ${CONSTANTS.MAX_PLAYERS} players allowed`);
      return;
    }
    if (players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      toast.error(`Player with name "${name}" already exists`);
      return;
    }

    saveSnapshot();
    setPlayers((prev) => [
      ...prev,
      {
        id: `p-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        name,
        number,
        status: 'available',
        noKeeper: false,
        mustRest: false,
        overallRating: null,
        positionalRatings: {},
      },
    ]);
    toast.success(`Added ${name}`);
  };

  const handleRemovePlayer = (name) => {
    saveSnapshot();
    setPlayers((prev) => prev.filter((p) => p.name !== name));
    setCaptains((prev) => prev.filter((c) => c !== name));
    toast.info(`Removed ${name}`);
  };

  const handleUpdatePlayer = (indexOrName, fieldsOrPlayer) => {
    saveSnapshot();
    setPlayers((prev) => {
      let updated;
      if (typeof indexOrName === 'number') {
        updated = prev.map((p, i) => (i === indexOrName ? { ...p, ...fieldsOrPlayer } : p));
      } else {
        updated = prev.map((p) => (p.name === indexOrName ? { ...p, ...fieldsOrPlayer } : p));
      }
      safeSetToStorage(CONSTANTS.STORAGE_KEYS.PLAYERS, JSON.stringify(updated));
      return updated;
    });
  };

  /**
   * Renames a player and moves their season history with them.
   *
   * A player is identified by name throughout — season stats key on it, and a
   * saved game records it rather than an id — so the name is rewritten across
   * the saved games, the current lineup and the captain list together. Leaving
   * any of them behind would split one player into two: the renamed one with
   * no history, and an orphan holding all of it.
   *
   * Deliberately not added to the undo stack. Undo restores players, captains
   * and settings but not the game history, so undoing a rename would put the
   * old name back on the roster while the games kept the new one — the very
   * split this avoids. Renaming back is the exact inverse and costs a tap.
   */
  const handleRenamePlayer = (from, newName) => {
    const to = (newName || '').trim();
    if (to === from) return;

    const error = validateRename(players, from, to);
    if (error) {
      toast.error(error);
      return;
    }

    setPlayers((prev) => prev.map((p) => (p.name === from ? { ...p, name: to } : p)));
    setCaptains((prev) => prev.map((c) => (c === from ? to : c)));
    setGameHistory((prev) => renameInGames(prev, from, to));
    setLineup((prev) => renameInLineup(prev, from, to));
    setFixtures((prev) => {
      const next = renameInFixtures(prev, from, to);
      if (next !== prev && currentUser && currentTeam) {
        next.forEach((f, idx) => {
          if (f !== prev[idx] && f.id) {
            pushFixtureUpdate(f.id, f).then((res) => reportSync('Match update', res)).catch(() => {
              toast.error('Failed to sync match update to cloud');
            });
          }
        });
      }
      return next;
    });

    pendingRenamesRef.current.push({ from, to });
    toast.success(`Renamed ${from} to ${to}`);
  };

  const handleToggleMustRest = (name) => {
    saveSnapshot();
    let updated;
    setPlayers((prev) => {
      updated = prev.map((p) => (p.name === name ? { ...p, mustRest: !p.mustRest } : p));
      safeSetToStorage(CONSTANTS.STORAGE_KEYS.PLAYERS, JSON.stringify(updated));
      return updated;
    });
    setLineup((prev) => {
      if (!prev || !prev.playerStats) return prev;
      return {
        ...prev,
        playerStats: prev.playerStats.map((p) =>
          p.name === name ? { ...p, mustRest: !p.mustRest } : p
        ),
      };
    });
  };

  const handleToggleNoKeeper = (name) => {
    saveSnapshot();
    let updated;
    setPlayers((prev) => {
      updated = prev.map((p) => (p.name === name ? { ...p, noKeeper: !p.noKeeper } : p));
      safeSetToStorage(CONSTANTS.STORAGE_KEYS.PLAYERS, JSON.stringify(updated));
      return updated;
    });
    setLineup((prev) => {
      if (!prev || !prev.playerStats) return prev;
      return {
        ...prev,
        playerStats: prev.playerStats.map((p) =>
          p.name === name ? { ...p, noKeeper: !p.noKeeper } : p
        ),
      };
    });
  };

  const handleToggleCaptain = (name) => {
    saveSnapshot();
    setCaptains((prev) => {
      if (prev.includes(name)) {
        return prev.filter((c) => c !== name);
      }
      if (prev.length >= CONSTANTS.MAX_CAPTAINS) {
        toast.warning(
          `Maximum ${CONSTANTS.MAX_CAPTAINS} captains allowed. Replacing first captain.`
        );
        return [prev[1] || name, name];
      }
      return [...prev, name];
    });
  };

  const handleImportFile = (file) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target.result;
        const result = extractPlayersFromFile(text, file.name);
        if (result.players && result.players.length > 0) {
          setRosterImportData(result);
        } else {
          toast.error('No valid players found in file');
        }
      } catch (err) {
        console.error('File import parse error:', err);
        toast.error('Failed to read file: invalid format');
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmRosterImport = (importedPlayers, mode = 'replace') => {
    saveSnapshot();
    if (mode === 'replace') {
      setPlayers(importedPlayers);
      setCaptains([]);
      setLineup(null);
    } else {
      // Append mode: keep existing players and add new ones (skip duplicate names)
      const existingNames = new Set(players.map((p) => p.name.toLowerCase().trim()));
      const uniqueNew = importedPlayers.filter(
        (p) => !existingNames.has(p.name.toLowerCase().trim())
      );
      setPlayers([...players, ...uniqueNew]);
    }
  };

  const handleExportRoster = () => {
    const content = rosterText(players);
    downloadTextFile(exportFilename(currentTeam?.name || 'Roster', 'txt'), content);
    toast.success('Downloaded roster file');
  };

  const handleClearAll = () => {
    setConfirmDialog({
      title: 'Clear Roster?',
      description: 'Are you sure you want to clear all players and reset the roster?',
      confirmText: 'Clear Roster',
      onConfirm: () => {
        saveSnapshot();
        setPlayers([]);
        setCaptains([]);
        setLineup(null);
        toast.info('Cleared all players');
      },
    });
  };

  const handleLoadDemo = () => {
    saveSnapshot();
    const demoNames = [
      'Alex Martinez', 'Sam Johnson', 'Jordan Chen', 'Taylor Brown', 'Casey Rivera',
      'Morgan Davis', 'Avery Thompson', 'Riley Kim', 'Cameron Wilson', 'Sage Anderson',
      'Quinn Rodriguez', 'Emery Williams', 'River Patel', 'Skyler Garcia', 'Rowan Clark',
      'Phoenix Lee', 'Sage Mitchell', 'Harley Cooper', 'Justice Turner', 'Cameron Hill',
      'Mason Garcia', 'Isabella Thompson', 'Ethan Williams', 'Sophia Rodriguez', 'Liam Anderson',
      'Emma Johnson', 'Noah Martinez', 'Olivia Davis', 'William Brown', 'Ava Wilson',
      'James Miller', 'Charlotte Moore', 'Benjamin Taylor', 'Amelia Jackson', 'Lucas White',
      'Harper Lewis', 'Henry Walker', 'Evelyn Hall', 'Alexander Allen', 'Abigail Young'
    ];

    const shuffled = [...demoNames];
    shuffleArray(shuffled);

    const curFieldPlayers = settingsRef.current?.fieldPlayers || settings.fieldPlayers;
    let count = 10;
    if (curFieldPlayers === 11) count = 18;
    else if (curFieldPlayers === 9) count = 14;
    else if (curFieldPlayers === 6) count = 8;

    const selected = shuffled.slice(0, count);
    const usedNums = new Set();

    const created = selected.map((name) => {
      let num;
      do {
        num = Math.floor(Math.random() * 99) + 1;
      } while (usedNums.has(num));
      usedNums.add(num);

      return {
        id: `demo-${num}`,
        name,
        number: num,
        status: 'available',
        noKeeper: Math.random() < 0.2,
        mustRest: false,
        overallRating: Math.floor(Math.random() * 3) + 3,
        positionalRatings: {},
      };
    });

    playersRef.current = created;
    setPlayers(created);
    setCaptains(created.slice(0, 2).map((p) => p.name));
    toast.success(`Loaded ${created.length} demo players`);
  };

  // Lineup generation
  //
  // Resolves once the lineup is set, for a caller that needs it (opening the
  // matchday screen). A call while one is running is ignored: a second tap used
  // to queue a whole second run, which drew the captains again and replaced the
  // lineup the coach had just been shown.
  const handleGenerateLineup = ({ reveal = false } = {}) => {
    if (generatingRef.current) return Promise.resolve();

    const curPlayers = (playersRef.current && playersRef.current.length > 0) ? playersRef.current : players;
    const curSettings = settingsRef.current || settings;

    const activePlayers = curPlayers.filter(
      (p) => !p.status || p.status === 'available'
    );

    if (activePlayers.length < curSettings.fieldPlayers) {
      toast.error(
        `Need at least ${curSettings.fieldPlayers} available players for ${curSettings.fieldPlayers}v${curSettings.fieldPlayers} format`
      );
      return;
    }

    generatingRef.current = true;
    setIsGenerating(true);

    // The generator runs on the main thread and takes most of a second on a
    // phone when the roster cannot pass every rule, so it waits until the
    // "Generating..." state has been painted. Called straight away, React never
    // got to render it: the button looked like it had ignored the tap. The
    // animation-frame callback runs before the next paint and a timeout queued
    // from it runs after; a hidden page gets no frames, so it skips the wait.
    return new Promise((resolve) => {
      const run = () => {
        try {
          const positions = getPositionsForFormation(curSettings.fieldPlayers, curSettings.formation);
          const stats = calculatePlayerStats(curPlayers, gameHistory);

          // Select 2 team captains from active players (favoring players who have served as captain least)
          const statsMap = stats || {};
          const activeCandidates = [...activePlayers]
            .map((p) => ({
              name: p.name,
              captainCount: statsMap[p.name]?.captainGames || 0,
              randomKey: Math.random(),
            }))
            .sort((a, b) => {
              if (a.captainCount !== b.captainCount) return a.captainCount - b.captainCount;
              return a.randomKey - b.randomKey;
            });

          const selectedCaptains = activeCandidates.slice(0, 2).map((c) => c.name);
          if (selectedCaptains.length > 0) {
            setCaptains(selectedCaptains);
          }

          const result = generateLineup({
            players: JSON.parse(JSON.stringify(activePlayers)),
            positions,
            playersOnField: curSettings.fieldPlayers,
            quarters: curSettings.quarters || 4,
            maxAttempts: CONSTANTS.MAX_GENERATION_ATTEMPTS,
            seasonStats: stats,
            keeperPlaysThree: curSettings.keeperPlaysThree,
            strategy: curSettings.lineupStrategy,
          });

          if (result && result.lineup) {
            revealLineupRef.current = reveal === true;
            setLineup({
              quarters: result.lineup,
              warnings: result.validation || [],
              formation: curSettings.formation,
              fieldPlayers: curSettings.fieldPlayers,
              playerStats: result.players || [],
            });
            // "Balanced" is a strategy now, so it is not how every lineup is described.
            const focus = { defense: ' with a defense focus', offense: ' with an offense focus' }[curSettings.lineupStrategy] || '';
            toast.success(`Generated lineup${focus}!`);
          } else {
            toast.error('Failed to generate a valid lineup rotation');
          }
        } catch (err) {
          console.error('Lineup generation error:', err);
          toast.error('An error occurred during lineup generation');
        } finally {
          generatingRef.current = false;
          setIsGenerating(false);
          resolve();
        }
      };
      if (document.hidden) run();
      else requestAnimationFrame(() => setTimeout(run, 0));
    });
  };

  // Lineup Action Handlers

  /**
   * The per-player records the export helpers read.
   *
   * They want the generated stats — quartersPlayed, quartersSitting,
   * positionsPlayed — not the plain roster, and they mark captains off
   * `isCaptain`, which the engine's copies do not carry.
   */
  const exportPlayers = () =>
    (lineup?.playerStats || players).map((p) => ({
      ...p,
      isCaptain: captains.includes(p.name),
    }));

  const handleCopyLineup = async () => {
    if (!lineup) return;
    const text = lineupClipboardText(
      lineup.quarters,
      exportPlayers(),
      lineup.formation || settings.formation
    );
    if (await copyText(text)) toast.success('Lineup copied to clipboard!');
    else toast.error('Could not copy the lineup. Export it as Text instead.');
  };

  const handleShareLineup = async () => {
    if (!lineup) return;
    const shareData = sharePayload({
      quarters: lineup.quarters,
      formation: lineup.formation,
      fieldPlayers: lineup.fieldPlayers,
      players,
      captains,
      teamName: currentTeam?.name,
    });
    const url = buildShareUrl(shareData, window.location);
    if (await copyText(url)) toast.success('Share link copied to clipboard!');
    else toast.error('Failed to copy share link to clipboard');
  };

  const handleExportCSV = () => {
    if (!lineup) return;
    const csv = lineupCsv(lineup.quarters, exportPlayers());
    downloadTextFile(exportFilename(currentTeam?.name || 'Lineup', 'csv'), csv, 'text/csv');
    toast.success('Downloaded CSV lineup');
  };

  const handleExportText = () => {
    if (!lineup) return;
    const positions = getPositionsForFormation(
      lineup.fieldPlayers || settings.fieldPlayers,
      lineup.formation || settings.formation
    );
    const text = lineupText(lineup.quarters, positions, exportPlayers());
    downloadTextFile(exportFilename(currentTeam?.name || 'Lineup', 'txt'), text);
    toast.success('Downloaded text lineup');
  };

  const handlePrintLineup = () => {
    window.print();
  };

  const handleExportPdf = async () => {
    if (!lineup) return;
    try {
      toast.info('Generating official AYSO Match Card PDF...');
      await generateMatchCardPdf({
        lineup,
        players,
        captains,
        teamName: currentTeam?.name || 'Our Team',
        ageDivision: settings.ageDivision,
        date: new Date().toLocaleDateString(),
        coachName: currentUser?.name || currentUser?.email || 'Coach',
      });
      toast.success('Downloaded official AYSO Match Card PDF!');
    } catch (err) {
      console.error('Match card PDF export failed:', err);
      toast.error('Failed to generate match card PDF');
    }
  };

  const handleSwapPositions = (fromQuarter, fromPosition, toQuarter, toPosition) => {
    if (!lineup) return;
    saveSnapshot();
    const fQ = Number(fromQuarter);
    const tQ = Number(toQuarter);
    // Materialise the resting list first: a quarter that does not carry one
    // would otherwise start an empty list holding only the swapped player.
    const newQuarters = JSON.parse(JSON.stringify(lineup.quarters)).map((q) => ({
      ...q,
      sitting: [...sittingInQuarter(q, lineup.playerStats || players)],
    }));
    const qFrom = newQuarters.find((q, idx) => Number(q.quarter != null ? q.quarter : idx + 1) === fQ);
    const qTo = newQuarters.find((q, idx) => Number(q.quarter != null ? q.quarter : idx + 1) === tQ);
    if (!qFrom || !qTo) return;

    const getVal = (q, pos) => {
      if (pos.startsWith('Sitting:')) {
        return pos.replace('Sitting:', '');
      }
      return q.positions[pos];
    };

    const fromVal = getVal(qFrom, fromPosition);
    const toVal = getVal(qTo, toPosition);

    const setVal = (q, pos, val) => {
      if (pos.startsWith('Sitting:')) {
        const oldName = pos.replace('Sitting:', '');
        q.sitting = q.sitting || [];
        const idx = q.sitting.indexOf(oldName);
        if (idx !== -1) {
          if (val) q.sitting[idx] = val;
          else q.sitting.splice(idx, 1);
        } else if (val) {
          q.sitting.push(val);
        }
      } else {
        q.positions[pos] = val;
      }
    };

    setVal(qFrom, fromPosition, toVal);
    setVal(qTo, toPosition, fromVal);

    // Recounted from the edited quarters the way a corrected game is, which
    // mirrors the engine, and over the players generation was given: the ones
    // who are here. A loop of its own counted everyone on the roster who was
    // not on the field as sitting, so an absent player sat all four quarters —
    // four rotation warnings and a Player Summary row for someone who was not
    // there, and four sat quarters in the season stats once the game was saved.
    const present = players.filter((p) => !p.status || p.status === 'available');
    const updatedPlayers = recalculateGamePlayers(present, newQuarters, { captains });

    const warnings = validateLineup(updatedPlayers, settings.quarters || 4, {
      keeperPlaysThree: settings.keeperPlaysThree,
    });

    setLineup({
      ...lineup,
      quarters: newQuarters,
      warnings,
      playerStats: updatedPlayers,
    });
    toast.success('Swapped players successfully');
  };

  const handleSaveGameClick = () => {
    if (!lineup || !lineup.quarters || lineup.quarters.length === 0) {
      toast.error('Generate a lineup first');
      const errToast = document.createElement('div');
      errToast.className = 'notification notification-error';
      errToast.textContent = 'Generate a lineup first';
      document.body.appendChild(errToast);
      setTimeout(() => errToast.remove(), 4000);
      return;
    }
    setIsSaveGameOpen(true);
  };

  /**
   * Who was on the roster for a game, and what each of them did in it.
   *
   * The engine is only ever handed the available players, so `playerStats`
   * holds the ones who took the field. Saving that alone made every game look
   * like a full turnout: calculatePlayerStats counts a game towards a player's
   * attendance only when the game names them, so nobody was ever recorded
   * absent, every row of the Season tab read 100%, Squad Attendance Rate could
   * not be anything else, and "Returning from Absence" could never fire.
   *
   * Captains were lost the same way. They live in their own state rather than
   * on the roster rows, so no snapshot ever carried `isCaptain`, `captainGames`
   * stayed 0 for the whole squad, and Captain Candidates was the first three
   * names on the roster every week — which is also what the balancing in
   * handleGenerateLineup was reading.
   */
  const gameRosterSnapshot = (playerStats = lineup?.playerStats) => {
    const played = new Map(
      (playerStats || []).map((p) => [p.name, p])
    );
    const roster = (playersRef.current && playersRef.current.length > 0)
      ? playersRef.current
      : players;

    // The evaluation comment stays on the roster. A game is history that is
    // never rewritten, so a comment copied into it would outlive the coach
    // clearing or rewording it. Taken off last: the engine's playerStats are
    // copies of the roster rows too, so they carry it as well.
    return roster.map((player) => {
      const { comments, ...snapshot } = {
        ...player,
        quartersPlayed: [],
        quartersSitting: [],
        positionsPlayed: [],
        offensiveQuarters: 0,
        defensiveQuarters: 0,
        goalieQuarter: null,
        ...(played.get(player.name) || {}),
        status: player.status || 'available',
        isCaptain: captains.includes(player.name),
      };
      return snapshot;
    });
  };

  /**
   * `quarters` is the lineup as it was actually played, when that differs
   * from the one on screen — the live match dialog subs players on its own
   * copy. It used to save the planned lineup regardless, so every sub made at
   * the touchline was missing from Game History and from the season stats.
   */
  const handleSaveGame = ({
    name,
    date,
    notes = '',
    quarters: playedQuarters,
    lineup: playedLineup,
    fixtureId = null,
  }) => {
    // A match resumed after the lineup on screen was cleared still carries its
    // own lineup snapshot from storage.
    const baseLineup = lineup || playedLineup;
    if (!baseLineup) return;

    let quarters = baseLineup.quarters;
    let playerStats = baseLineup.playerStats;
    if (playedQuarters) {
      // Recounted from what was played, over the players who were here, the
      // same way a swap recounts — and the screen is brought up to date, so
      // the Lineup tab shows the match that was saved rather than the plan.
      const present = players.filter((p) => !p.status || p.status === 'available');
      quarters = playedQuarters;
      playerStats = recalculateGamePlayers(present, playedQuarters, { captains });
      setLineup({
        ...baseLineup,
        quarters,
        playerStats,
        warnings: validateLineup(playerStats, settings.quarters || 4, {
          keeperPlaysThree: settings.keeperPlaysThree,
        }),
      });
    }

    const gameEntry = {
      id: `game-${Date.now()}`,
      name,
      date,
      ageDivision: settingsRef.current.ageDivision,
      division: settingsRef.current.ageDivision,
      formation: baseLineup.formation || settingsRef.current.formation,
      fieldPlayers: baseLineup.fieldPlayers || settingsRef.current.fieldPlayers,
      quarters,
      players: gameRosterSnapshot(playerStats),
      captains: [...captains],
      notes: notes || '',
      createdAt: new Date().toISOString(),
    };

    setGameHistory((prev) => {
      const updated = [gameEntry, ...prev];
      safeSetToStorage(CONSTANTS.STORAGE_KEYS.LINEUP_HISTORY, JSON.stringify(updated));
      return updated;
    });

    if (fixtureId) {
      setFixtures((prev) =>
        prev.map((f) =>
          f.id === fixtureId
            ? { ...f, status: 'completed', gameId: gameEntry.id, updatedAt: new Date().toISOString() }
            : f
        )
      );
      if (currentUser && currentTeam) {
        pushFixtureUpdate(fixtureId, { status: 'completed' })
          .then((res) => {
            reportSync('Match status', res);
          })
          .catch(() => {
            toast.error('Failed to sync match status to cloud');
          });
      }
    }

    if (currentUser && currentTeam) {
      // The server issues the id a later edit or delete has to quote, and the
      // local 'game-<timestamp>' is no use to it. sync.js writes the cloud copy
      // to localStorage, but the effect that persists this state would put the
      // local one straight back, so the swap has to happen here too.
      pushGame(gameEntry)
        .then((result) => {
          reportSync(`"${name}"`, result);
          const saved = result?.success && result.data;
          if (!saved || result.data.id === gameEntry.id) return;
          setGameHistory((prev) =>
            prev.map((g) => (g.id === gameEntry.id ? { ...g, ...result.data } : g))
          );
          if (fixtureId) {
            setFixtures((prev) =>
              prev.map((f) => (f.id === fixtureId ? { ...f, gameId: result.data.id } : f))
            );
          }
        })
        .catch(() => {
          toast.error(`"${name}" could not be synced to cloud: network error`);
        });
    }

    toast.success(`Saved game: "${name}"`);
  };

  const handleDeleteGame = (gameId) => {
    setConfirmDialog({
      title: 'Delete Game Record?',
      description: 'Are you sure you want to delete this game record from season history?',
      confirmText: 'Delete Game',
      onConfirm: async () => {
        setGameHistory((prev) => {
          const updated = prev.filter((g) => g.id !== gameId);
          safeSetToStorage(CONSTANTS.STORAGE_KEYS.LINEUP_HISTORY, JSON.stringify(updated));
          return updated;
        });

        if (currentUser && currentTeam) {
          // pushGameDelete quotes the game's own id — the call here passed the
          // team's, so the row survived and the next sync brought it back — and
          // queues the delete when there is no signal to send it over.
          try {
            const result = await pushGameDelete(gameId);
            reportSync('Game deletion', result);
          } catch (e) {
            toast.error('Failed to sync game deletion to cloud');
          }
        }

        toast.info('Game deleted');
      },
    });
  };

  /**
   * Put a saved game's lineup back on the field.
   *
   * This is what opening a game from the Season tab used to do on its own, and
   * it is a lot: it moves the coach to the Lineup tab and sets the division,
   * field size and formation to that game's. Reading a game is now done where
   * the game is, and this happens only when the button that says so is pressed.
   */
  const handleOpenGameOnField = (game) => {
    const ageDivision = game.ageDivision || game.division || '10U';
    const fieldPlayers = game.fieldPlayers || (CONSTANTS.AGE_DIVISIONS[ageDivision] ? CONSTANTS.AGE_DIVISIONS[ageDivision].fieldSize : 7);
    const formation = game.formation || '2-3-1';
    // The screen alone: this is how that game was played, not a decision about
    // how the team plays from here on.
    updateSettings({ ageDivision, fieldPlayers, formation }, { push: false });
    setLineup({
      // Under the names this formation uses now: a 3-3 saved before its middle
      // line was renamed stores Left/Center/Right Mid, and the forward rows
      // would all read TBD.
      quarters: currentQuarters(game),
      formation,
      fieldPlayers,
      warnings: [],
      playerStats: game.players ? currentPlayerPositions(game) : players,
      generatedAt: Date.now(),
    });
    setActiveTab('roster');
    toast.info(`Viewing lineup from "${game.name}"`);
  };

  const handleUpdateGame = (gameId, updates) => {
    setGameHistory((prev) => {
      const updated = prev.map((g) => (g.id === gameId ? { ...g, ...updates } : g));
      safeSetToStorage(CONSTANTS.STORAGE_KEYS.LINEUP_HISTORY, JSON.stringify(updated));
      return updated;
    });

    if (currentUser && currentTeam) {
      pushGameUpdate(gameId, updates)
        .then((result) => {
          reportSync('Game update', result);
        })
        .catch(() => {
          toast.error('Failed to sync game update to cloud');
        });
    }

    toast.success('Game updated');
  };

  const handleSaveNotes = (gameId, notes) => {
    setGameHistory((prev) => {
      const updated = prev.map((g) => (g.id === gameId ? { ...g, notes } : g));
      safeSetToStorage(CONSTANTS.STORAGE_KEYS.LINEUP_HISTORY, JSON.stringify(updated));
      return updated;
    });

    // Notes stayed on the device until this: the next sync replaced local
    // history with the server's copy and took them with it.
    if (currentUser && currentTeam) {
      pushGameUpdate(gameId, { notes })
        .then((result) => {
          reportSync('Game notes', result);
        })
        .catch(() => {
          toast.error('Failed to sync notes to cloud');
        });
    }

    toast.success('Game notes saved');
  };

  const handleExportSeasonStats = () => {
    // players first: calculatePlayerStats keys its rows off the roster, and
    // handing it the game history alone produced a CSV of game names and zeros.
    const stats = calculatePlayerStats(players, gameHistory);
    downloadTextFile(
      seasonStatsFilename(currentTeam?.name || 'Season'),
      seasonStatsCsv(stats, { midfieldLine: formationHasMidfieldLine(settings?.formation) }),
      'text/csv'
    );
    toast.success('Downloaded season statistics CSV');
  };

  const handleClearSeasonHistory = () => {
    const shared = Boolean(currentUser && currentTeam);
    if (shared && currentTeam.role === 'viewer') {
      toast.error('Only a coach or owner can clear the season history');
      return;
    }

    setConfirmDialog({
      title: 'Clear Season History?',
      description: shared
        ? `This permanently deletes every saved game for "${currentTeam.name}", for every coach on the team.`
        : 'Are you sure you want to permanently clear all season game history?',
      confirmText: 'Clear History',
      onConfirm: async () => {
        // The games on screen when the coach confirmed, by id: one a pull
        // brings in meanwhile was never part of what they agreed to delete.
        const ids = gameHistory.map((g) => g.id);
        const cleared = new Set(ids);
        setGameHistory((prev) => prev.filter((g) => !cleared.has(g.id)));

        if (shared) {
          const result = await pushGamesDelete(ids);
          if (result.queued) {
            toast.info('Season history cleared here. The team copy will follow once the server can be reached.');
            return;
          }
          if (!result.success) {
            toast.error(`Season history cleared on this device only: ${result.error}`);
            return;
          }
        }
        toast.info('Season history cleared');
      },
    });
  };

  // Schedule & Fixture handlers
  const handleAddFixture = () => {
    setEditingFixture(null);
    setIsFixtureModalOpen(true);
  };

  const handleEditFixture = (fixture) => {
    setEditingFixture(fixture);
    setIsFixtureModalOpen(true);
  };

  const matches = fixtures.filter((f) => !isPractice(f));
  const practices = fixtures.filter(isPractice);

  const isFamily = Boolean(currentUser && currentTeam?.role === 'family');
  useEffect(() => {
    if (!currentTeam) return;
    if (isFamily) safeSetToStorage(FAMILY_VIEW_KEY, '1');
    else safeRemoveFromStorage(FAMILY_VIEW_KEY);
  }, [currentTeam, isFamily]);
  const expectsFamily = !isFamily && !currentTeam && Boolean(safeGetFromStorage(FAMILY_VIEW_KEY));
  const isFamilyScreen = isFamily || (expectsFamily && (!authSettled || !navigator.onLine));

  const isHubOpen = isFamily || activeTab === 'team';
  const hub = useTeamHub({
    user: currentUser,
    team: currentTeam,
    isOpen: isHubOpen,
    // Families sign up through the hub, and the Schedule tab has its own copy
    onEvents: isFamily ? undefined : (events) => setFixtures((prev) => adoptSignups(prev, events)),
  });

  useEffect(() => {
    if (!pendingHub || !currentTeam) return;
    const { view, teamId } = pendingHub;
    setPendingHub(null);
    setActiveTab('team');
    setHubView(view);
    if (teamId && teamId !== currentTeam.id && teamsRef.current.some((t) => t.id === teamId)) {
      handleSelectTeam(teamId);
    }
  }, [pendingHub, currentTeam]);

  /** Puts events on the schedule here, and then on the team's. */
  const addFixtures = async (added, what) => {
    setFixtures((prev) => [...prev, ...added]);
    if (!currentUser || !currentTeam) return;
    try {
      const res = await pushFixturesBulk(added);
      if (res.success && Array.isArray(res.data)) {
        const savedById = new Map(res.data.map((saved, i) => [added[i]?.id, saved]));
        setFixtures((prev) => prev.map((f) => savedById.get(f.id) || f));
      } else {
        reportSync(what, res);
      }
    } catch (e) {
      console.error('Failed to save events:', e);
      toast.error(`${what} could not be synced to the cloud`);
    }
  };

  const updateFixture = (id, changes, what) => {
    setFixtures((prev) => prev.map((f) => (
      f.id === id ? { ...f, ...changes, updatedAt: new Date().toISOString() } : f
    )));
    if (!currentUser || !currentTeam) return;
    pushFixtureUpdate(id, changes)
      .then((res) => reportSync(what, res))
      .catch(() => toast.error(`${what} could not be synced to the cloud`));
  };

  const updateFixtures = (ids, changes, what) => {
    if (ids.length === 1) {
      updateFixture(ids[0], changes, what);
      return;
    }
    const changing = new Set(ids);
    const updatedAt = new Date().toISOString();
    setFixtures((prev) => prev.map((f) => (changing.has(f.id) ? { ...f, ...changes, updatedAt } : f)));
    if (!currentUser || !currentTeam) return;
    pushFixturesUpdate(ids, changes)
      .then((res) => reportSync(what, res))
      .catch(() => toast.error(`${what} could not be synced to the cloud`));
  };

  /** `later`: the practices after it in its set that are to change with it. */
  const handleSavePractice = (form, dates, later) => {
    const { practice } = practiceModal;
    if (practice) {
      const changes = changedFields(practice, form);
      if (Object.keys(changes).length > 0) {
        updateFixtures([practice, ...later].map((p) => p.id), changes, 'Practice update');
        if (later.length > 0) toast.success(`${later.length + 1} practices updated`);
      } else if (later.length > 0) {
        // Or it would look as if the later ones had been made to match this one
        toast.info('Nothing was changed, so the later practices stay as they are.');
      }
      return;
    }
    const seriesId = dates.length > 1 ? newId() : null;
    const now = new Date().toISOString();
    addFixtures(dates.map((gameDate) => ({
      ...form,
      id: newId(),
      eventType: 'practice',
      opponent: 'Practice',
      homeAway: 'home',
      status: 'upcoming',
      seriesId,
      gameDate,
      createdAt: now,
      updatedAt: now,
    })), 'New practice');
    toast.success(dates.length > 1 ? `${dates.length} practices added` : 'Practice added');
  };

  const laterInSeries = (practice) => (practice?.seriesId
    ? practices.filter((p) => p.seriesId === practice.seriesId && p.gameDate > practice.gameDate)
    : []);

  const handleDeletePractice = (practice, andLater) => {
    const ids = [practice, ...(andLater ? laterInSeries(practice) : [])].map((p) => p.id);
    const gone = new Set(ids);
    setFixtures((prev) => prev.filter((f) => !gone.has(f.id)));
    setPracticeModal({ isOpen: false, practice: null });
    toast.info(ids.length > 1 ? `${ids.length} practices deleted` : 'Practice deleted');
    if (!currentUser || !currentTeam) return;
    pushFixturesDelete(ids)
      .then((res) => reportSync('Practice deletion', res))
      .catch(() => toast.error('Practice deletion could not be synced to the cloud'));
  };

  const handleSaveFixture = async (fixtureData) => {
    if (fixtureData.id) {
      const changes = changedFields(editingFixture, fixtureData);
      if (Object.keys(changes).length === 0) return;
      setFixtures((prev) =>
        prev.map((f) => (f.id === fixtureData.id ? { ...f, ...changes, updatedAt: new Date().toISOString() } : f))
      );
      if (currentUser && currentTeam) {
        // Through the sync engine, like a game edit: the call this replaced
        // went straight to the API inside a catch that only logged, so a match
        // rescheduled with no signal never left the device — and the next pull
        // put the old kick-off time back.
        pushFixtureUpdate(fixtureData.id, changes)
          .then((res) => {
            reportSync('Match update', res);
          })
          .catch(() => {
            toast.error('Failed to sync match update to cloud');
          });
      }
    } else {
      const newFixture = {
        ...fixtureData,
        id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `fix-${Date.now()}`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setFixtures((prev) => [...prev, newFixture]);
      if (currentUser && currentTeam) {
        try {
          // Through the sync engine rather than straight to the API: with no
          // signal this queues the match instead of dropping it
          const res = await pushFixture(newFixture);
          if (res.success && res.data?.id) {
            setFixtures((prev) =>
              prev.map((f) => (f.id === newFixture.id ? res.data : f))
            );
          } else {
            reportSync('New match', res);
          }
        } catch (e) {
          console.error('Failed to save cloud fixture:', e);
          toast.error('Failed to sync match to cloud');
        }
      }
    }
  };

  const handleDeleteFixture = (fixture) => {
    setConfirmDialog({
      title: 'Delete Match?',
      description: `Are you sure you want to delete match vs "${fixture.opponent}"?`,
      confirmText: 'Delete Match',
      onConfirm: async () => {
        setFixtures((prev) => prev.filter((f) => f.id !== fixture.id));
        if (currentUser && currentTeam && fixture.id) {
          // Queues the delete when there is no signal, and drops the creation
          // instead if the match has not reached the server yet.
          pushFixtureDelete(fixture.id)
            .then((res) => {
              reportSync('Match deletion', res);
            })
            .catch(() => {
              toast.error('Failed to sync match deletion to cloud');
            });
        }
        toast.info('Match deleted');
      },
    });
  };

  const handleGenerateLineupForFixture = (fixture) => {
    setActiveTab('roster');
    if (!lineup) {
      handleGenerateLineup({ reveal: true });
    }
    toast.info(`Match against ${fixture.opponent} selected. Lineup ready for review!`);
  };

  const handleLaunchMatchdayForFixture = async (fixture) => {
    // Awaited: generation now resolves after a frame, and the matchday screen
    // opened before then would have no lineup to run.
    if (!lineup) {
      await handleGenerateLineup();
    }
    setMatchdayFixture(fixture);
    setIsMatchdayOpen(true);
  };

  const handleImportScheduleFile = async (file) => {
    try {
      const parsed = await extractFixturesFromFile(file, currentTeam?.name || '');
      if (!parsed.fixtures || parsed.fixtures.length === 0) {
        toast.error(
          parsed.skipped
            ? `No matches in this calendar — its ${parsed.skipped} events are all practices or team events.`
            : 'No matches found in this calendar file.'
        );
        return;
      }
      setScheduleImportData(parsed);
    } catch (err) {
      console.error('Schedule import error:', err);
      toast.error(`Could not read schedule file: ${err.message}`);
    }
  };

  const handleConfirmScheduleImport = async (importedFixtures, mode = 'merge') => {
    let finalFixtures = [];
    let toSync = [];
    if (mode === 'replace') {
      // The practices are not part of the match schedule being replaced
      finalFixtures = [...practices, ...importedFixtures];
      toSync = [...importedFixtures];
    } else {
      const isDuplicate = (incoming, existing) => {
        const d1 = incoming.gameDate || '';
        const d2 = existing.gameDate || '';
        const t1 = incoming.gameTime || '';
        const t2 = existing.gameTime || '';
        const o1 = (incoming.opponent || '').toLowerCase().trim();
        const o2 = (existing.opponent || '').toLowerCase().trim();
        return d1 === d2 && t1 === t2 && o1 === o2;
      };

      const uniqueNew = importedFixtures.filter(
        (imported) => !matches.some((existing) => isDuplicate(imported, existing))
      );

      finalFixtures = [...fixtures, ...uniqueNew];
      toSync = uniqueNew;
    }

    finalFixtures.sort((a, b) => {
      const dA = a.gameDate || '';
      const dB = b.gameDate || '';
      if (dA !== dB) return dA.localeCompare(dB);
      return (a.gameTime || '').localeCompare(b.gameTime || '');
    });

    setFixtures(finalFixtures);
    safeSetToStorage(CONSTANTS.STORAGE_KEYS.SCHEDULE, JSON.stringify(finalFixtures));

    if (currentUser && currentTeam && toSync.length > 0) {
      try {
        const res = await pushFixturesBulk(toSync);
        if (mode === 'replace') {
          // The new schedule goes up before the old one comes down, so a
          // refused import costs the coach nothing. The old matches used to be
          // left on the server, and the next pull showed both schedules.
          if (!res.success && !res.queued) {
            setFixtures(fixtures);
            toast.error(`Schedule not replaced: ${res.error || 'the server refused it'}`);
            return;
          }
          const oldIds = matches.map((f) => f.id);
          const replaced = new Set(oldIds);
          await pushFixturesDelete(oldIds);
          // In case a pull landed between the two and put them back on screen
          setFixtures((prev) => prev.filter((f) => !replaced.has(f.id)));
        }
        if (res?.success && Array.isArray(res.data)) {
          const idMap = new Map();
          res.data.forEach((saved, index) => {
            const localId = toSync[index]?.id;
            if (localId && saved?.id) {
              idMap.set(localId, saved.id);
            }
          });
          if (idMap.size > 0) {
            setFixtures((prev) =>
              prev.map((f) => (idMap.has(f.id) ? { ...f, id: idMap.get(f.id) } : f))
            );
          }
        } else {
          reportSync('Imported matches', res);
        }
      } catch (e) {
        console.error('Failed to sync imported fixtures:', e);
        toast.error('Some imported matches could not be synced to cloud');
      }
    }
  };

  return (
    <div className="app-shell min-h-screen flex flex-col bg-background text-foreground">
      {/* Header */}
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        currentUser={currentUser}
        currentTeam={currentTeam}
        teams={teams}
        syncStatus={syncStatus}
        onSelectTeam={handleSelectTeam}
        onOpenTeamModal={() => setIsTeamModalOpen(true)}
        onSignIn={signInWithGoogle}
        onSignOut={handleSignOut}
        familyView={isFamilyScreen}
        unread={hub.info?.unread || 0}
      />

      {/* Main Content Area */}
      {/*
        No `space-y` here: main's children are the four tab panels and exactly
        one is ever visible, so the utility only put a 2rem margin above
        whichever of the last three was showing — the Lineup panel, being
        first, never got one. That read as a gap at the top of Season,
        Schedule and Evaluation and nowhere else.
      */}
      <main
        className={cn('container max-w-6xl mx-auto px-4 py-6 flex-1', (isHubOpen || isFamilyScreen) && 'hub-main')}
        id="main-content"
      >
        {/* Team Tab Panel, and all a family sees */}
        <div id="team-tab" className={isHubOpen || isFamilyScreen ? 'active block' : 'hidden'}>
          {isFamilyScreen && !isFamily ? (
            <p className="py-10 text-center text-sm text-muted-foreground" role="status">
              {authSettled ? "You're offline. Your team will load once there is a signal." : 'Loading your team…'}
            </p>
          ) : isHubOpen && (
            <TeamHub
              hub={hub}
              user={currentUser}
              team={currentTeam}
              view={hubView}
              onViewChange={setHubView}
              isVisible={isHubOpen}
              ageDivision={currentTeam?.ageDivision || settings.ageDivision}
              onSignIn={signInWithGoogle}
              onCreateTeam={handleCreateTeam}
            />
          )}
        </div>

        {!isFamilyScreen && (
        <>
        {/* Roster Tab Panel */}
        <div
          id="roster-tab"
          className={cn("player-section space-y-6", activeTab === 'roster' ? "active block" : "hidden")}
        >
          {sharedView ? (
            <>
              <SharedLineupNotice teamName={sharedView.teamName} onClose={closeSharedView} />
              <LineupSection
                lineup={sharedView.lineup}
                captains={sharedView.captains}
                readOnly
              />
            </>
          ) : (
          <>
          {/* Signed in only: an iPhone gives the installed app storage of its
              own, so a roster kept on the device alone would not be in it */}
          {currentUser && <InstallCard dismissible />}
          <RosterTab
            players={players}
            captains={captains}
            onAddPlayer={handleAddPlayer}
            onRemovePlayer={handleRemovePlayer}
            onUpdatePlayer={handleUpdatePlayer}
            onRenamePlayer={handleRenamePlayer}
            onToggleCaptain={handleToggleCaptain}
            onImportFile={handleImportFile}
            onExportRoster={handleExportRoster}
            onClearAll={handleClearAll}
            onLoadDemo={handleLoadDemo}
            onCreateTeam={handleCreateTeam}
          />

          {/* Game Settings */}
          <GameSettings
            ageDivision={settings.ageDivision}
            fieldPlayers={settings.fieldPlayers}
            formation={settings.formation}
            onAgeDivisionChange={(ageDivision) => {
              const mapping = CONSTANTS.AGE_DIVISIONS[ageDivision];
              const fieldPlayers = mapping ? mapping.fieldSize : 7;
              const forms = getFormationsForFieldSize(fieldPlayers);
              updateSettings({
                ageDivision,
                fieldPlayers,
                formation: forms[0] || '2-3-1',
              });
            }}
            onFieldPlayersChange={(fieldPlayers) => {
              const forms = getFormationsForFieldSize(fieldPlayers);
              updateSettings({
                fieldPlayers,
                formation: forms[0] || '2-3-1',
              });
            }}
            onFormationChange={(formation) => {
              updateSettings({ formation });
            }}
            keeperPlaysThree={settings.keeperPlaysThree}
            lineupStrategy={settings.lineupStrategy}
            onLineupStrategyChange={(lineupStrategy) => {
              updateSettings({ lineupStrategy });
            }}
            onKeeperPlaysThreeChange={(keeperPlaysThree) => {
              updateSettings({ keeperPlaysThree });
            }}
            onGenerateLineup={() => handleGenerateLineup({ reveal: true })}
            isGenerating={isGenerating}
            playerCount={players.length}
            availablePlayerCount={players.filter(isAvailable).length}
            ratedPlayerCount={players.filter((p) => isAvailable(p) && ratedForStrategy(p)).length}
            onOpenCustomFormation={() => setIsCustomFormationOpen(true)}
            savedGameCount={gameHistory.length}
            onLoadSavedGame={() => setIsLoadGameOpen(true)}
          />

          {/* Lineup Section */}
          <LineupSection
            lineup={lineup}
            captains={captains}
            onCopyLineup={handleCopyLineup}
            onShareLineup={handleShareLineup}
            onExportCSV={handleExportCSV}
            onExportText={handleExportText}
            onPrintLineup={handlePrintLineup}
            onSaveGame={handleSaveGameClick}
            onSwapPositions={handleSwapPositions}
            onRegenerate={handleGenerateLineup}
            onToggleMustRest={handleToggleMustRest}
            onToggleNoKeeper={handleToggleNoKeeper}
            onOpenMatchday={() => {
              setMatchdayFixture(null);
              setIsMatchdayOpen(true);
            }}
            onExportPdf={handleExportPdf}
            matchInProgress={liveMatchInProgress}
          />
          </>
          )}
        </div>

        {/* Season Tab Panel */}
        <div
          id="season-tab"
          className={cn(activeTab === 'season' ? "active block" : "hidden")}
        >
          <SeasonTab
            formation={settings?.formation}
            gameHistory={gameHistory}
            players={players}
            captains={captains}
            onExportStats={handleExportSeasonStats}
            onClearHistory={handleClearSeasonHistory}
            onDeleteGame={handleDeleteGame}
            onOpenNotes={(game) => setNotesModalGame(game)}
            onViewGame={(game) => setEditingGame(game)}
            onAddPlayer={handleAddPlayer}
            onRemovePlayer={handleRemovePlayer}
            onUpdatePlayer={handleUpdatePlayer}
            onRenamePlayer={handleRenamePlayer}
            onToggleCaptain={handleToggleCaptain}
          />
        </div>

        {/* Schedule Tab Panel */}
        <div
          id="schedule-tab"
          className={cn(activeTab === 'schedule' ? "active block" : "hidden")}
        >
          <ScheduleTab
            fixtures={matches}
            practices={practices}
            onAddPractice={() => setPracticeModal({ isOpen: true, practice: null })}
            onEditPractice={(practice) => setPracticeModal({ isOpen: true, practice })}
            players={players}
            teamName={currentTeam?.name || 'Our Team'}
            ageDivision={settings.ageDivision}
            onAddFixture={handleAddFixture}
            onEditFixture={handleEditFixture}
            onDeleteFixture={handleDeleteFixture}
            onGenerateLineupForFixture={handleGenerateLineupForFixture}
            onLaunchMatchdayForFixture={handleLaunchMatchdayForFixture}
            onImportScheduleFile={handleImportScheduleFile}
          />
        </div>

        {/* Evaluation Tab Panel */}
        <div
          id="evaluation-tab"
          className={cn(activeTab === 'evaluation' ? "active block" : "hidden")}
        >
          <EvaluationTab
            players={players}
            onUpdatePlayer={handleUpdatePlayer}
            settings={settings}
            onUpdateSettings={updateSettings}
            signedIn={Boolean(currentUser && currentTeam)}
            canWrite={currentTeam?.role !== 'viewer'}
            syncStatus={syncStatus}
          />
        </div>
        </>
        )}
      </main>

      {/* Footer. The hub fills the screen and ends in its own bar. */}
      {!isHubOpen && !isFamilyScreen && <Footer />}

      {/* What the Print button puts on paper; hidden on screen */}
      <PrintSheet
        lineup={sharedView ? sharedView.lineup : lineup}
        players={sharedView ? sharedView.players : players}
        captains={sharedView ? sharedView.captains : captains}
      />

      {/* Modals & Dialogs */}
      <TeamModal
        isOpen={isTeamModalOpen}
        onClose={() => {
          setIsTeamModalOpen(false);
          setTeamModalInitialTeamId(null);
          setTeamModalInitialView('list');
        }}
        currentTeam={currentTeam}
        teams={teams}
        initialTeamId={teamModalInitialTeamId}
        initialView={teamModalInitialView}
        currentUserId={currentUser?.id}
        onTeamsUpdated={refreshTeams}
        onSelectTeam={handleSelectTeam}
      />

      <SaveGameModal
        isOpen={isSaveGameOpen}
        onClose={() => setIsSaveGameOpen(false)}
        onSave={handleSaveGame}
      />

      <LoadGameDialog
        isOpen={isLoadGameOpen}
        onClose={() => setIsLoadGameOpen(false)}
        gameHistory={gameHistory}
        onLoad={handleOpenGameOnField}
      />

      <MatchdayDialog
        isOpen={isMatchdayOpen}
        onClose={() => {
          setIsMatchdayOpen(false);
          setMatchdayFixture(null);
        }}
        lineup={lineup}
        players={players}
        captains={captains}
        teamName={currentTeam?.name || 'Our Team'}
        teamId={currentTeam?.id ?? null}
        ageDivision={settings.ageDivision}
        fixture={matchdayFixture}
        onSaveGame={handleSaveGame}
      />

      <FixtureModal
        isOpen={isFixtureModalOpen}
        onClose={() => {
          setIsFixtureModalOpen(false);
          setEditingFixture(null);
        }}
        fixture={editingFixture}
        players={players}
        onSave={handleSaveFixture}
      />

      <PracticeModal
        isOpen={practiceModal.isOpen}
        practice={practiceModal.practice}
        lastPractice={practices.at(-1)}
        later={laterInSeries(practiceModal.practice)}
        onClose={() => setPracticeModal({ isOpen: false, practice: null })}
        onSave={handleSavePractice}
        onCancelPractice={(changing, cancel) => {
          updateFixtures(changing.map((p) => p.id), { status: cancel ? 'canceled' : 'upcoming' }, 'Practice update');
          const many = changing.length > 1;
          if (cancel) toast.info(many ? `${changing.length} practices canceled` : 'Practice canceled');
          else toast.info(many ? `${changing.length} practices are back on` : 'Practice is back on');
        }}
        onDelete={handleDeletePractice}
      />

      <CustomFormationModal
        isOpen={isCustomFormationOpen}
        onClose={() => setIsCustomFormationOpen(false)}
        initialFieldSize={settings.fieldPlayers || 7}
        onFormationCreated={(formName, sz) => {
          updateSettings({ fieldPlayers: sz, formation: formName });
        }}
      />

      <RosterImportModal
        isOpen={Boolean(rosterImportData)}
        onClose={() => setRosterImportData(null)}
        parsedData={rosterImportData}
        onConfirmImport={handleConfirmRosterImport}
      />

      <ScheduleImportModal
        isOpen={Boolean(scheduleImportData)}
        onClose={() => setScheduleImportData(null)}
        parsedData={scheduleImportData}
        onConfirmImport={handleConfirmScheduleImport}
      />

      <GameNotesModal
        isOpen={Boolean(notesModalGame)}
        game={notesModalGame}
        onClose={() => setNotesModalGame(null)}
        onSaveNotes={handleSaveNotes}
      />

      <EditGameModal
        isOpen={Boolean(editingGame)}
        game={editingGame}
        players={players}
        onClose={() => setEditingGame(null)}
        onSave={handleUpdateGame}
        onOpenOnField={handleOpenGameOnField}
      />

      <InviteModal
        isOpen={Boolean(inviteToken)}
        token={inviteToken}
        user={currentUser}
        autoAccept={autoAcceptInvite}
        onSignIn={handleInviteSignIn}
        onClose={() => {
          setInviteToken(null);
          setAutoAcceptInvite(false);
          clearInviteTokenFromUrl();
        }}
        onInviteAccepted={async (teamId) => {
          await refreshTeams();
          if (teamId) handleSelectTeam(teamId);
        }}
      />

      <AlertDialog
        open={Boolean(confirmDialog)}
        onOpenChange={(open) => {
          if (!open) setConfirmDialog(null);
        }}
      >
        {confirmDialog && (
          <AlertDialogContent id="confirmDialog">
            <AlertDialogHeader>
              <AlertDialogTitle id="confirmDialogTitle">{confirmDialog.title}</AlertDialogTitle>
              <AlertDialogDescription>
                {confirmDialog.description}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel id="confirmDialogCancel" onClick={() => setConfirmDialog(null)}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                id="confirmDialogConfirm"
                variant={confirmDialog.variant || 'destructive'}
                onClick={() => {
                  const cb = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  if (cb) cb();
                }}
              >
                {confirmDialog.confirmText || 'Confirm'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}
