// End-to-end simulation of the whole sync protocol: several clients, one
// server, slow and out-of-step networks, dropped connections, reconnects.
// Uses the real client code (SyncClient) and the real server logic.
import { describe, it, expect } from 'vitest';
import { SyncClient } from './syncClient.js';
import {
    createServerDocument, receiveOperation, canCatchUp, opsSince, transformCursor,
} from '../../../server/src/ot/serverDocument.js';

const makeRandom = (seed) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};

const randomEdit = (rnd, text) => {
    const pos = Math.floor(rnd() * (text.length + 1));
    const del = Math.floor(rnd() * Math.min(4, text.length - pos + 1));
    const chars = 'abcxyz \n';
    let ins = '';
    const n = Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) ins += chars[Math.floor(rnd() * chars.length)];
    return text.slice(0, pos) + ins + text.slice(pos + del);
};

const runSimulation = (seed, { clients = 3, steps = 600, disconnects = true } = {}) => {
    const rnd = makeRandom(seed);
    const server = createServerDocument({ content: 'hello world', revision: 0, history: [] });
    const room = new Set();

    const peers = Array.from({ length: clients }, (_, id) => {
        const peer = { id, up: [], down: [], connected: true };
        peer.client = new SyncClient({ send: (msg) => peer.up.push({ type: 'op', ...msg }) });
        peer.up.push({ type: 'join', revision: null });
        return peer;
    });

    const serverHandle = (peer, msg) => {
        if (msg.type === 'join') {
            room.add(peer.id);
            if (Number.isInteger(msg.revision) && canCatchUp(server, msg.revision)) {
                peer.down.push({ type: 'catchup', ops: opsSince(server, msg.revision) });
            } else {
                peer.down.push({ type: 'state', content: server.content, revision: server.revision });
            }
            return;
        }
        try {
            const { duplicate, entry } = receiveOperation(server, { ...msg, clientId: String(peer.id) });
            peer.down.push({ type: 'ack', opId: msg.opId, revision: entry.revision });
            if (!duplicate) {
                for (const other of peers) {
                    if (other !== peer && room.has(other.id)) {
                        other.down.push({ type: 'op', op: entry.op, revision: entry.revision, opId: entry.opId });
                    }
                }
            }
        } catch (err) {
            peer.down.push({ type: 'error', resync: err.resync });
        }
    };

    const clientHandle = (peer, msg) => {
        const c = peer.client;
        if (msg.type === 'state') c.receiveState(msg);
        else if (msg.type === 'catchup') c.receiveCatchUp(msg);
        else if (msg.type === 'ack') c.receiveAck(msg);
        else if (msg.type === 'op') c.receiveOperation(msg);
        else if (msg.type === 'error') throw new Error('server rejected an operation');
    };

    const disconnect = (peer) => {
        peer.connected = false;
        peer.up = [];   // messages lost in the network
        peer.down = [];
        room.delete(peer.id);
        peer.client.disconnected();
    };

    const reconnect = (peer) => {
        peer.connected = true;
        peer.up.push({ type: 'join', revision: peer.client.revision });
    };

    for (let step = 0; step < steps; step++) {
        const peer = peers[Math.floor(rnd() * peers.length)];
        const r = rnd();
        if (r < 0.35) {
            if (peer.client.loaded) peer.client.localChange(randomEdit(rnd, peer.client.content));
        } else if (r < 0.6) {
            if (peer.connected && peer.up.length) serverHandle(peer, peer.up.shift());
        } else if (r < 0.9) {
            if (peer.connected && peer.down.length) clientHandle(peer, peer.down.shift());
        } else if (disconnects && r < 0.95) {
            if (peer.connected) disconnect(peer);
        } else if (!peer.connected) {
            reconnect(peer);
        }
    }

    // everyone comes back online and the network drains
    for (const peer of peers) if (!peer.connected) reconnect(peer);
    for (let guard = 0; guard < 100000; guard++) {
        const busy = peers.find((p) => p.up.length || p.down.length);
        if (!busy) break;
        if (busy.up.length) serverHandle(busy, busy.up.shift());
        else clientHandle(busy, busy.down.shift());
    }
    return { server, peers };
};

describe('full sync protocol simulation', () => {
    it('every client ends with exactly the server text (no disconnects)', () => {
        for (let seed = 1; seed <= 150; seed++) {
            const { server, peers } = runSimulation(seed, { disconnects: false });
            for (const p of peers) {
                expect(p.client.hasPending()).toBe(false);
                expect(p.client.content).toBe(server.content);
                expect(p.client.revision).toBe(server.revision);
            }
        }
    });

    it('still converges with dropped connections and reconnects', () => {
        for (let seed = 1000; seed <= 1150; seed++) {
            const { server, peers } = runSimulation(seed, { clients: 4, steps: 800 });
            for (const p of peers) {
                expect(p.client.hasPending()).toBe(false);
                expect(p.client.content).toBe(server.content);
            }
        }
    });

    it('never applies the same operation twice', () => {
        const server = createServerDocument({ content: 'abc', revision: 0, history: [] });
        const msg = { revision: 0, op: [3, 'd'], opId: 'same-id', clientId: 'x' };
        receiveOperation(server, msg);
        const second = receiveOperation(server, msg);
        expect(second.duplicate).toBe(true);
        expect(server.content).toBe('abcd');
        expect(server.revision).toBe(1);
    });
});

describe('cursor positions across revisions', () => {
    it('moves a cursor measured on an old revision to the right place', () => {
        const server = createServerDocument({ content: 'hello', revision: 0, history: [] });
        receiveOperation(server, { revision: 0, op: ['>> ', 5], opId: 'a', clientId: 'x' });
        // a client measured index 5 (end of "hello") before seeing ">> "
        expect(transformCursor(server, 5, 0)).toBe(8);
    });
});

describe('createServerDocument', () => {
    it('ignores old-format or broken history instead of trusting it', () => {
        const doc = createServerDocument({
            content: 'abc',
            revision: 5,
            history: [
                { revision: 3, op: [2, 'x'] },                   // gap before 4
                { revision: 4, type: 'insert', pos: 0, text: 'a' }, // old format
                { revision: 5, op: [2, 'c'], opId: 'z' },
            ],
        });
        expect(doc.history.map((h) => h.revision)).toEqual([5]);
    });
});