// The server's side of the OT protocol, kept free of sockets and database code
// so it can be unit-tested.
//
// A "server document" is the authoritative copy of one document in memory:
//   content   – current text
//   revision  – how many operations have been applied in total
//   history   – the most recent operations, oldest first:
//               { revision, op, opId, clientId, createdAt }
//
// Protocol:
//   A client sends (revision, op, opId). `revision` is the last server revision
//   the client had seen when it made `op`. The server transforms `op` against
//   every operation applied after that revision, applies it, and gives it the
//   next revision number.

import { apply, transform, transformIndex, baseLength, isValidOp } from './operations.js';

export const HISTORY_LIMIT = 500;

export class OTError extends Error {
    constructor(message, { resync = false } = {}) {
        super(message);
        this.resync = resync;
    }
}

// Build a server document from what was saved in the database. Only keeps the
// part of the history that is unbroken and ends exactly at `revision`, so a
// damaged or old-format history can never cause wrong transforms.
export const createServerDocument = ({ content = '', revision = 0, history = [] }) => {
    const clean = [];
    let expected = revision;
    for (let i = history.length - 1; i >= 0; i--) {
        const h = history[i];
        if (!h || h.revision !== expected || !Array.isArray(h.op) || !isValidOp(h.op)) break;
        clean.unshift({
            revision: h.revision,
            op: h.op,
            opId: h.opId,
            clientId: h.clientId,
            createdAt: h.createdAt,
        });
        expected--;
    }
    return { content, revision, history: clean.slice(-HISTORY_LIMIT) };
};

const oldestKnownRevision = (doc) =>
    doc.history.length ? doc.history[0].revision : doc.revision + 1;

// Can a client that last saw `revision` be brought up to date from history?
export const canCatchUp = (doc, revision) =>
    Number.isInteger(revision) &&
    revision >= 0 &&
    revision <= doc.revision &&
    revision >= oldestKnownRevision(doc) - 1;

export const opsSince = (doc, revision) => doc.history.filter((h) => h.revision > revision);

export const receiveOperation = (doc, { revision, op, opId, clientId }) => {
    if (typeof opId !== 'string' || opId.length === 0 || opId.length > 100) {
        throw new OTError('Invalid operation id');
    }

    // The same operation sent twice (e.g. after a reconnect) is applied only once.
    const existing = doc.history.find((h) => h.opId === opId);
    if (existing) return { duplicate: true, entry: existing };

    if (!isValidOp(op)) throw new OTError('Invalid operation');
    if (!canCatchUp(doc, revision)) {
        throw new OTError('Document is too far ahead, please resync', { resync: true });
    }

    let transformed = op;
    try {
        for (const h of opsSince(doc, revision)) {
            [transformed] = transform(transformed, h.op);
        }
    } catch {
        throw new OTError('Operation does not match the document', { resync: true });
    }
    if (baseLength(transformed) !== doc.content.length) {
        throw new OTError('Operation does not match the document', { resync: true });
    }

    doc.content = apply(doc.content, transformed);
    doc.revision += 1;
    const entry = {
        revision: doc.revision,
        op: transformed,
        opId,
        clientId,
        createdAt: new Date(),
    };
    doc.history.push(entry);
    if (doc.history.length > HISTORY_LIMIT) {
        doc.history.splice(0, doc.history.length - HISTORY_LIMIT);
    }
    return { duplicate: false, entry };
};

// A cursor index the client measured at `revision` -> index in the current text.
export const transformCursor = (doc, index, revision) => {
    if (!Number.isInteger(index) || index < 0 || !canCatchUp(doc, revision)) return null;
    let i = index;
    for (const h of opsSince(doc, revision)) i = transformIndex(i, h.op);
    return Math.min(i, doc.content.length);
};