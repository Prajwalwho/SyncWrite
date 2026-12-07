// The client's side of the OT protocol, kept free of React and sockets so it
// can be unit-tested.
//
// Rule that keeps everything consistent: only ONE operation is "in flight"
// (sent, waiting for the server's ack) at a time. Anything typed meanwhile is
// merged into a single "buffer" operation and sent after the ack arrives.
//
//   content   – what the user sees (server text + inflight + buffer)
//   revision  – last server revision this client has processed
//   inflight  – sent to the server, not acknowledged yet
//   buffer    – typed while waiting, not sent yet

import { apply, compose, transform, transformIndex, fromDiff, isNoop } from './operations.js';

let counter = 0;
const newOpId = () =>
    `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export class SyncClient {
    constructor({ send }) {
        this.send = send;        // (message) => void, message = { revision, op, opId }
        this.content = '';
        this.revision = null;    // null until the first state arrives from the server
        this.inflight = null;
        this.inflightId = null;
        this.sent = false;       // has the current inflight op been sent on this connection?
        this.buffer = null;
        this.ready = false;      // joined and up to date with the server
    }

    get loaded() {
        return this.revision !== null;
    }

    hasPending() {
        return this.inflight !== null || this.buffer !== null;
    }

    // ---- connection events --------------------------------------------------

    disconnected() {
        this.ready = false;
        this.sent = false; // will be re-sent (safely, same opId) after reconnecting
    }

    // Full document from the server (first load, or a forced resync).
    receiveState({ content, revision }) {
        const lostChanges = this.loaded && this.hasPending();
        this.content = content;
        this.revision = revision;
        this.inflight = null;
        this.inflightId = null;
        this.buffer = null;
        this.sent = false;
        this.ready = true;
        return { lostChanges };
    }

    // After a reconnect: every operation we missed. Returns the ops that were
    // applied to the local text (so the UI can move carets and cursors).
    receiveCatchUp({ ops }) {
        const applied = [];
        for (const entry of ops) {
            const op = this.receiveOperation(entry);
            if (op) applied.push(op);
        }
        this.ready = true;
        this.flush(); // anything the server never received is sent now
        return applied;
    }

    // ---- server messages ----------------------------------------------------

    receiveAck({ opId, revision }) {
        if (!this.inflight || opId !== this.inflightId) return; // stale or duplicate ack
        this.revision = revision;
        this.inflight = null;
        this.inflightId = null;
        this.sent = false;
        if (this.buffer) {
            this.inflight = this.buffer;
            this.inflightId = newOpId();
            this.buffer = null;
            this.flush();
        }
    }

    // Someone else's operation. Returns the op as applied to our text, or null.
    receiveOperation({ op, revision, opId }) {
        if (this.inflight && opId === this.inflightId) {
            // our own op, seen in catch-up after a reconnect: treat it as the ack
            this.receiveAck({ opId, revision });
            return null;
        }
        let incoming = op;
        if (this.inflight) {
            [this.inflight, incoming] = transform(this.inflight, incoming);
            if (this.buffer) {
                [this.buffer, incoming] = transform(this.buffer, incoming);
            }
        }
        this.content = apply(this.content, incoming);
        this.revision = revision;
        return incoming;
    }

    // ---- local edits ----------------------------------------------------------

    // Called with the textarea's new value. Returns the op (or null if no change).
    localChange(newContent) {
        const op = fromDiff(this.content, newContent);
        if (isNoop(op)) return null;
        this.content = apply(this.content, op);
        if (this.inflight) {
            this.buffer = this.buffer ? compose(this.buffer, op) : op;
        } else {
            this.inflight = op;
            this.inflightId = newOpId();
            this.sent = false;
            this.flush();
        }
        return op;
    }

    flush() {
        if (!this.ready || !this.inflight || this.sent) return;
        this.sent = true;
        this.send({ revision: this.revision, op: this.inflight, opId: this.inflightId });
    }

    // A cursor position in server text (at this.revision) -> position in our text.
    localIndexFromServer(index) {
        let i = index;
        if (this.inflight) i = transformIndex(i, this.inflight);
        if (this.buffer) i = transformIndex(i, this.buffer);
        return Math.max(0, Math.min(i, this.content.length));
    }
}