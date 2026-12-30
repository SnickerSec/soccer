import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Megaphone, Send, Trash2 } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { continuesRun } from '@/modules/hub';
import { toDateOnly } from '@/modules/schedule';
import { toast } from 'sonner';

/** Close enough to the end that a new message should be scrolled to. */
const NEAR_END = 80;

const newClientId = () => (crypto.randomUUID ? crypto.randomUUID()
  : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function dayLabel(iso) {
  const day = toDateOnly(new Date(iso));
  if (day === toDateOnly()) return 'Today';
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === toDateOnly(yesterday)) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function HubChat({ hub, team, isVisible }) {
  const canCoach = team.role === 'coach' || team.role === 'owner';
  const [draft, setDraft] = useState('');
  const [announce, setAnnounce] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [behind, setBehind] = useState(false);
  const listRef = useRef(null);
  const atEndRef = useRef(true);
  // Kept across a failed send: the server may have had the message and lost
  // only the answer, and the same id is what stops a retry posting it twice.
  const pendingRef = useRef(null);

  const messages = hub.messages;
  const lastId = messages?.at(-1)?.id ?? 0;
  const firstId = messages?.[0]?.id ?? 0;
  const { markRead } = hub;

  const scrollToEnd = () => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  };

  const newestRef = useRef(0);
  useLayoutEffect(() => {
    // Clearing the last line leaves an older one last, which is not news
    const isNews = lastId > newestRef.current;
    newestRef.current = lastId;
    if (atEndRef.current) scrollToEnd();
    else if (isNews) setBehind(true);
  }, [lastId]);

  // Older messages go in above; without this the one being read jumps away
  const heightRef = useRef(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (!atEndRef.current && heightRef.current) list.scrollTop += list.scrollHeight - heightRef.current;
    heightRef.current = 0;
  }, [firstId]);

  // Read means it was on screen: not from a tab or a phone nobody is looking at
  const unread = hub.info?.unread ?? 0;
  useEffect(() => {
    if (isVisible && lastId && unread > 0 && !behind && document.visibilityState === 'visible') markRead(lastId);
  }, [isVisible, lastId, unread, behind, markRead]);

  const handleScroll = () => {
    const list = listRef.current;
    atEndRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END;
    if (atEndRef.current) setBehind(false);
  };

  const handleOlder = async () => {
    atEndRef.current = false;
    heightRef.current = listRef.current.scrollHeight;
    await hub.loadOlder();
  };

  const handleSend = async (e) => {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    const pending = pendingRef.current;
    const message = pending?.body === body && pending.announcement === announce
      ? pending
      : { clientId: newClientId(), body, announcement: announce };
    pendingRef.current = message;

    setSending(true);
    setFailed(null);
    // Emptied now rather than when the answer comes, which on a slow signal
    // would wipe whatever had been typed since
    setDraft('');
    atEndRef.current = true;
    const res = await hub.send(message);
    setSending(false);
    if (!res.success) {
      setFailed(res.error || 'Not sent');
      setDraft((since) => (since ? `${body}\n${since}` : body));
      return;
    }
    pendingRef.current = null;
    setAnnounce(false);
  };

  const handleKeyDown = (e) => {
    // On a phone Enter is a new line; there the button is what sends
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing
        && window.matchMedia('(hover: hover)').matches) {
      handleSend(e);
    }
  };

  const handleRemove = async ({ id, deleted }) => {
    setRemoving(null);
    const res = await (deleted ? hub.clearRemoved(id) : hub.removeMessage(id));
    if (!res.success) toast.error(res.error || 'Could not remove the message');
  };

  let lastDay = null;

  return (
    <div className="hub-chat relative flex flex-col" id="hubChat">
      <h2 className="sr-only">{team.name} chat</h2>
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pb-3 pr-1"
        role="log"
        aria-label="Messages"
        tabIndex={0}
      >
        {hub.hasMore && (
          <div className="text-center">
            <Button variant="ghost" size="sm" onClick={handleOlder}>Earlier messages</Button>
          </div>
        )}
        {!messages && (
          <p className="py-10 text-center text-sm text-muted-foreground" role="status">
            {hub.error ? `Could not load the chat. ${hub.error}` : 'Loading chat…'}
          </p>
        )}
        {messages?.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No messages yet. Everyone on {team.name} sees what is posted here.
          </p>
        )}
        {messages?.map((message, i) => {
          const day = dayLabel(message.createdAt);
          const newDay = day !== lastDay;
          lastDay = day;
          return (
            <React.Fragment key={message.id}>
              {newDay && <p className="py-1 text-center text-xs font-medium text-muted-foreground">{day}</p>}
              <Message
                message={message}
                isFirst={!continuesRun(messages[i - 1], message)}
                isLast={!messages[i + 1] || !continuesRun(message, messages[i + 1])}
                canRemove={message.deleted ? team.role === 'owner' : message.mine || canCoach}
                isRemoving={removing === message.id}
                onAskRemove={() => setRemoving(removing === message.id ? null : message.id)}
                onRemove={() => handleRemove(message)}
              />
            </React.Fragment>
          );
        })}
      </div>

      {behind && (
        <Button
          size="sm"
          className="absolute bottom-20 left-1/2 -translate-x-1/2 gap-1 rounded-full shadow-lg"
          onClick={() => { scrollToEnd(); setBehind(false); }}
        >
          <ArrowDown className="h-4 w-4" aria-hidden="true" /> New messages
        </Button>
      )}

      <form onSubmit={handleSend} className="space-y-1 border-t py-2">
        {failed && (
          <p className="text-xs text-destructive dark:text-red-400" role="alert">
            Not sent: {failed}. Your message is still here, so you can try again.
          </p>
        )}
        <div className="flex items-end gap-1.5">
          {canCoach && (
            <Button
              type="button"
              variant={announce ? 'default' : 'outline'}
              size="icon"
              aria-pressed={announce}
              aria-label="Send as an announcement"
              title="Announcement: also notifies families who muted chat"
              onClick={() => setAnnounce((on) => !on)}
              className="shrink-0"
            >
              <Megaphone className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
          <textarea
            id="chatInput"
            rows={1}
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={announce ? 'Announcement to everyone' : 'Message the team'}
            aria-label="Message"
            className="max-h-32 min-h-9 min-w-0 flex-1 resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm [field-sizing:content] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" size="icon" disabled={!draft.trim() || sending} aria-label="Send" className="shrink-0">
            <Send className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </form>
    </div>
  );
}

/** The text with its web addresses tappable. */
function Linked({ text }) {
  // split() with a capture puts the matches at the odd places
  return text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,!?)])/g).map((part, i) => (
    i % 2 === 1
      ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline">{part}</a>
      : part
  ));
}

function Message({ message, isFirst, isLast, canRemove, isRemoving, onAskRemove, onRemove }) {
  const { author, mine } = message;
  const time = new Date(message.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  return (
    <div className={cn('chat-message flex items-start gap-2', !isFirst && '!mt-1', mine && 'flex-row-reverse')}>
      {!mine && !isFirst && <span className="w-7 shrink-0" />}
      {!mine && isFirst && (
        <Avatar className="mt-0.5 h-7 w-7 shrink-0">
          <AvatarImage src={author.avatarUrl || ''} alt="" />
          <AvatarFallback className="text-xs">{author.name.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
      )}
      <div className={cn('min-w-0 max-w-[80%] space-y-0.5', mine && 'text-right')}>
        {!mine && isFirst && (
          <p className="flex flex-wrap items-center gap-1 px-1 text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">{author.name}</span>
            {author.familyLabel && author.familyLabel !== author.name && <span>{author.familyLabel}</span>}
            {author.isCoach && <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">Coach</Badge>}
          </p>
        )}
        <div className={cn('flex items-center gap-1', mine && 'flex-row-reverse')}>
        <div
          className={cn(
            'min-w-0 max-w-full whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-left text-sm [overflow-wrap:anywhere]',
            mine ? 'bg-primary text-primary-foreground' : 'bg-muted',
            message.announcement && 'border-2 border-warning bg-card text-foreground',
            message.deleted && 'bg-transparent italic text-muted-foreground'
          )}
        >
          {message.announcement && !message.deleted && (
            <span className="mb-0.5 flex items-center gap-1 text-xs font-bold">
              <Megaphone className="h-3.5 w-3.5" aria-hidden="true" /> Announcement
            </span>
          )}
          {message.deleted ? 'Message removed' : <Linked text={message.body} />}
        </div>
        {canRemove && !isRemoving && (
          <button
            type="button"
            onClick={onAskRemove}
            aria-label={`${message.deleted ? 'Clear removed' : 'Remove'} message from ${mine ? 'you' : author.name}`}
            className="flex shrink-0 items-center justify-center p-1 text-muted-foreground/60 hover:text-foreground"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        </div>
        <div className={cn('flex items-center gap-1 px-1 text-[11px] text-muted-foreground', mine && 'justify-end')}>
          {isLast && <span>{time}</span>}
          {isRemoving && (
            <>
              <Button size="sm" variant="destructive" onClick={onRemove}>{message.deleted ? 'Clear for everyone' : 'Remove'}</Button>
              <Button size="sm" variant="ghost" onClick={onAskRemove}>Keep</Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
