// What the bot is doing right now, for the factory page: health, hunger, inventory, the action it is on,
// and a feed of its recent tool calls and what it said.
//
// Mindcraft's MindServer (loopback, no token) polls each bot's full state every second and sends it, with
// everything the bot says, to control clients that ask with 'listen-to-agents'. Tool calls come from
// Mindcraft's own output ("[TaskAgent] Calling tool <name> <args>"), which the supervisor already reads.
import { io } from 'socket.io-client';

const FEED_SIZE = 30;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function gameFeed(botName, port = Number(process.env.MINDSERVER_PORT || 18080)) {
    let state = null;
    let stateAt = null;
    let feed = [];
    let pendingTool = null; // a tool call whose arguments span several lines

    const push = (entry) => {
        feed.unshift({ at: new Date().toISOString(), ...entry });
        feed.length = Math.min(feed.length, FEED_SIZE);
    };

    // Socket.IO reconnects on its own: Mindcraft, and its MindServer, restart with every episode.
    const socket = io(`http://127.0.0.1:${port}`, { reconnectionDelay: 2000, reconnectionDelayMax: 5000 });
    socket.on('connect', () => socket.emit('listen-to-agents'));
    socket.on('state-update', (states) => {
        const s = states?.[botName];
        if (!s || s.error) return;
        state = {
            gameplay: s.gameplay,
            action: s.action,
            inventory: s.inventory,
            nearby: s.nearby?.entityTypes ?? [],
            goals: s.agentSystem?.goals ?? [],
        };
        stateAt = new Date().toISOString();
    });
    socket.on('bot-output', (name, message) => {
        if (name === botName && message) push({ kind: 'said', text: clip(String(message).trim(), 300) });
    });

    const pushTool = (tool, args) => {
        const compact = args.replace(/\s+/g, ' ').trim();
        push({ kind: 'tool', tool, text: clip(compact === '{}' ? '' : compact, 200) });
    };

    return {
        /** Feed one line of Mindcraft's output. */
        line(line) {
            if (pendingTool) {
                pendingTool.lines.push(line);
                if (/^\}\s*$/.test(line)) {
                    pushTool(pendingTool.tool, pendingTool.lines.join(' '));
                    pendingTool = null;
                }
                return;
            }
            const m = line.match(/\[TaskAgent\] Calling tool (\S+)\s*(.*)$/);
            if (!m) return;
            const [, tool, args] = m;
            // Node prints a short object on one line, and a long one across several, ending with "}".
            if (args.trim() === '{') pendingTool = { tool, lines: [args] };
            else pushTool(tool, args);
        },
        /** A new episode: forget the last bot's state and feed. */
        reset() {
            state = null;
            stateAt = null;
            feed = [];
            pendingTool = null;
        },
        snapshot() {
            return { connected: socket.connected, state, stateAt, feed };
        },
        close() {
            socket.close();
        },
    };
}
