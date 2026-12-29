/**
 * Tells the open apps of a team that something changed.
 *
 * What goes down the stream is only the name of what changed — never a message
 * or an event. The app then asks for it through the ordinary routes, which
 * check membership every time, so a stream left open by somebody since removed
 * can leak nothing.
 *
 * Held in this process, which is right for the one replica Railway runs. A
 * second would need PostgreSQL's LISTEN/NOTIFY between them.
 */

/** teamId -> Set of { userId, res } */
const streams = new Map();

/** Proxies close a connection nothing has crossed for a minute or so. */
const HEARTBEAT_MS = 25 * 1000;

export function openStream(teamId, userId, req, res) {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
    });
    res.write('retry: 5000\n\n');

    const stream = { userId, res };
    if (!streams.has(teamId)) streams.set(teamId, new Set());
    streams.get(teamId).add(stream);

    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    heartbeat.unref?.();

    req.on('close', () => {
        clearInterval(heartbeat);
        const open = streams.get(teamId);
        open?.delete(stream);
        if (open?.size === 0) streams.delete(teamId);
    });
}

/** @param {'messages'|'schedule'|'replies'} what */
export function broadcast(teamId, what) {
    for (const { res } of streams.get(teamId) || []) {
        res.write(`data: ${what}\n\n`);
    }
}
