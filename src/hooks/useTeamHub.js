import { useCallback, useEffect, useRef, useState } from 'react';
import { hubApi, mergeLatest } from '@/modules/hub';

const EMPTY = {
  info: null,
  events: null,
  replies: null,
  messages: null,
  hasMore: false,
  error: null,
};

/**
 * What the hub shows for one team, kept current while the app is open.
 *
 * The server says only what changed and this asks for it again. Coming back to
 * the app asks for everything, since a phone drops the connection when its
 * screen locks and what was said meanwhile was never announced to it.
 *
 * Only the unread count is kept up while the hub is not on screen.
 */
export function useTeamHub({ user, team, isOpen, onEvents }) {
  const userId = user?.id ?? null;
  const teamId = userId ? team?.id ?? null : null;
  const canCoach = team?.role === 'coach' || team?.role === 'owner';
  const [state, setState] = useState(EMPTY);

  // An answer for a team that has since been left must not land in this one
  const teamRef = useRef(teamId);
  teamRef.current = teamId;
  const onEventsRef = useRef(onEvents);
  onEventsRef.current = onEvents;

  const patch = useCallback((forTeam, change) => {
    if (teamRef.current !== forTeam) return;
    setState((prev) => ({ ...prev, ...(typeof change === 'function' ? change(prev) : change) }));
  }, []);

  const loadInfo = useCallback(async () => {
    if (!teamId) return;
    const res = await hubApi.info(teamId);
    if (!res.success || !res.data) return;
    patch(teamId, { info: res.data });
    if (canCoach && !res.data.timezone) {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const saved = await hubApi.saveReminders(teamId, { timezone, onlyIfUnset: true });
      if (saved.success) {
        patch(teamId, (prev) => ({ info: { ...prev.info, ...saved.data } }));
      }
    }
  }, [teamId, canCoach, patch]);

  const loadEvents = useCallback(async () => {
    if (!teamId) return;
    const res = await hubApi.events(teamId);
    if (res.success && Array.isArray(res.data)) {
      patch(teamId, { events: res.data, error: null });
      if (teamRef.current === teamId) onEventsRef.current?.(res.data);
    } else {
      patch(teamId, { error: res.error || 'Could not load the team' });
    }
  }, [teamId, patch]);

  const loadReplies = useCallback(async () => {
    if (!teamId) return;
    const res = await hubApi.replies(teamId);
    if (res.success && res.data) patch(teamId, { replies: res.data });
  }, [teamId, patch]);

  const loadMessages = useCallback(async () => {
    if (!teamId) return;
    const res = await hubApi.messages(teamId);
    if (!res.success || !Array.isArray(res.data)) {
      patch(teamId, { error: res.error || 'Could not load the chat' });
      return;
    }
    patch(teamId, (prev) => {
      const merged = mergeLatest(prev.messages || [], res.data, res.hasMore);
      return {
        messages: merged.messages,
        hasMore: merged.reset ? Boolean(res.hasMore) : prev.hasMore,
        error: null,
      };
    });
  }, [teamId, patch]);

  const refresh = useCallback(() => {
    loadInfo();
    loadEvents();
    if (isOpen) {
      loadMessages();
      loadReplies();
    }
  }, [loadInfo, loadEvents, loadMessages, loadReplies, isOpen]);

  useEffect(() => {
    setState(EMPTY);
  }, [teamId]);

  useEffect(() => {
    if (!teamId) return undefined;
    refresh();

    let source = null;
    const connect = () => {
      if (typeof EventSource === 'undefined') return;
      source?.close();
      source = new EventSource(`/api/teams/${encodeURIComponent(teamId)}/stream`);
      source.onmessage = ({ data }) => {
        if (data === 'schedule') loadEvents();
        // An event that moved has lost its answers
        if (isOpen && (data === 'schedule' || data === 'replies')) loadReplies();
        if (data === 'messages') {
          loadInfo();
          if (isOpen) loadMessages();
        }
      };
    };
    connect();

    const handleReturn = () => {
      if (document.visibilityState !== 'visible') return;
      connect();
      refresh();
    };
    document.addEventListener('visibilitychange', handleReturn);
    window.addEventListener('online', handleReturn);
    return () => {
      source?.close();
      document.removeEventListener('visibilitychange', handleReturn);
      window.removeEventListener('online', handleReturn);
    };
  }, [teamId, isOpen, refresh, loadEvents, loadInfo, loadMessages, loadReplies]);

  const loadOlder = useCallback(async () => {
    const oldest = state.messages?.[0]?.id;
    if (!teamId || !oldest) return;
    const res = await hubApi.messages(teamId, oldest);
    if (!res.success) return;
    patch(teamId, (prev) => ({
      messages: [...res.data.filter((m) => m.id < prev.messages[0].id), ...prev.messages],
      hasMore: Boolean(res.hasMore),
    }));
  }, [teamId, state.messages, patch]);

  const send = useCallback(async (message) => {
    const res = await hubApi.send(teamId, message);
    if (res.success) {
      patch(teamId, (prev) => ({
        messages: [...(prev.messages || []).filter((m) => m.id !== res.data.id), res.data]
          .sort((a, b) => a.id - b.id),
      }));
    }
    return res;
  }, [teamId, patch]);

  const removeMessage = useCallback(async (id) => {
    const res = await hubApi.remove(teamId, id);
    if (res.success) await loadMessages();
    return res;
  }, [teamId, loadMessages]);

  /** Takes away the line a removed message left, for everyone. */
  const clearRemoved = useCallback(async (id) => {
    const res = await hubApi.clearRemoved(teamId, id);
    if (res.success) {
      // Dropped here too: a page scrolled back to is not fetched again
      patch(teamId, (prev) => ({ messages: (prev.messages || []).filter((m) => m.id !== id) }));
      await loadMessages();
    }
    return res;
  }, [teamId, patch, loadMessages]);

  const markRead = useCallback(async (lastId) => {
    const res = await hubApi.markRead(teamId, lastId);
    if (res.success) patch(teamId, (prev) => (prev.info ? { info: { ...prev.info, unread: 0 } } : {}));
  }, [teamId, patch]);

  /** Takes or gives back a sign-up, and shows whatever the server now has. */
  const changeSignup = useCallback(async (event, duty, take) => {
    const res = await (take ? hubApi.signUp : hubApi.backOut)(event.id, duty);
    if (res.data) {
      patch(teamId, (prev) => ({
        events: (prev.events || []).map((e) => (e.id === res.data.id ? res.data : e)),
      }));
      onEventsRef.current?.([res.data]);
    } else if (!res.success) {
      loadEvents();
    }
    return res;
  }, [teamId, patch, loadEvents]);

  /** Says whether you are going, or takes it back with null. */
  const setReply = useCallback(async (event, going) => {
    const res = await hubApi.reply(event, going);
    if (res.success) {
      patch(teamId, (prev) => ({
        replies: { ...prev.replies, [event.id]: { ...prev.replies?.[event.id], mine: going } },
      }));
    } else {
      loadEvents();
    }
    await loadReplies();
    return res;
  }, [teamId, patch, loadEvents, loadReplies]);

  const saveMine = useCallback(async (prefs) => {
    const res = await hubApi.saveMine(teamId, prefs);
    if (res.success) patch(teamId, (prev) => ({ info: { ...prev.info, ...prefs } }));
    return res;
  }, [teamId, patch]);

  const saveReminders = useCallback(async (settings) => {
    const res = await hubApi.saveReminders(teamId, settings);
    if (res.success) patch(teamId, (prev) => ({ info: { ...prev.info, ...res.data } }));
    return res;
  }, [teamId, patch]);

  return {
    ...state, teamId, refresh, loadOlder, send, removeMessage, clearRemoved, markRead, changeSignup, setReply, saveMine, saveReminders,
  };
}
