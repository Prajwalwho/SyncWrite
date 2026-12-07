import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import Document from '../models/Document.js';
import User from '../models/User.js';
import { loadDocument, saveDocument } from '../utils/documentStore.js';
import { getRole, canEdit, ACCESS_FIELDS } from '../utils/access.js';
import {
  createServerDocument,
  receiveOperation,
  canCatchUp,
  opsSince,
  transformCursor,
} from '../ot/serverDocument.js';

const SAVE_DELAY_MS = 2000; // while people type, save at most every 2 seconds
const COLORS = ['#e63946', '#2a9d8f', '#e9a23b', '#457b9d', '#f4a261', '#8338ec', '#3a86ff', '#fb5607'];

const registerDocumentSocket = (io) => {
  const liveDocuments = new Map(); // documentId -> server document + { dirty, saveTimer }
  const locks = new Map();         // documentId -> promise chain
  const presence = new Map();      // documentId -> Map(socketId -> { userId, name, color })

  // Run fn for one document at a time, in arrival order.
  const withLock = (documentId, fn) => {
    const previous = locks.get(documentId) || Promise.resolve();
    const run = previous.then(fn);
    const tail = run.catch(() => {});
    locks.set(documentId, tail);
    tail.then(() => {
      if (locks.get(documentId) === tail) locks.delete(documentId);
    });
    return run;
  };

  const socketsInRoom = (documentId) =>
    [...(io.sockets.adapter.rooms.get(documentId) || [])]
      .map((id) => io.sockets.sockets.get(id))
      .filter(Boolean);

  // ---- live documents in memory ------------------------------------------------

  const getLive = async (documentId) => {
    let live = liveDocuments.get(documentId);
    if (!live) {
      const saved = await loadDocument(documentId);
      if (!saved) return null;
      live = { ...createServerDocument(saved), dirty: false, saveTimer: null };
      liveDocuments.set(documentId, live);
    }
    return live;
  };

  const save = async (documentId) => {
    const live = liveDocuments.get(documentId);
    if (!live) return;
    clearTimeout(live.saveTimer);
    live.saveTimer = null;
    if (!live.dirty) return;
    live.dirty = false;
    try {
      await saveDocument(documentId, {
        content: live.content,
        revision: live.revision,
        history: live.history.slice(),
      });
    } catch (err) {
      console.error(`Save failed for ${documentId}:`, err.message);
      live.dirty = true;
      scheduleSave(documentId);
    }
  };

  const scheduleSave = (documentId) => {
    const live = liveDocuments.get(documentId);
    if (!live || live.saveTimer) return;
    live.saveTimer = setTimeout(() => {
      live.saveTimer = null;
      save(documentId).catch((err) => console.error(err));
    }, SAVE_DELAY_MS);
  };

  // When nobody is left in a document: save it and free the memory.
  const releaseIfEmpty = (documentId) =>
    withLock(documentId, async () => {
      if (presence.get(documentId)?.size) return;
      await save(documentId);
      const live = liveDocuments.get(documentId);
      if (live && !live.dirty && !presence.get(documentId)?.size) {
        liveDocuments.delete(documentId);
        presence.delete(documentId);
      }
    }).catch((err) => console.error(err));

  // Used when the server shuts down (deploys, Render sleeping).
  const flushAll = async () => {
    await Promise.all([...liveDocuments.keys()].map((id) => save(id)));
  };

  // ---- presence ------------------------------------------------------------------

  const broadcastPresence = (documentId) => {
    const users = presence.get(documentId);
    const list = users
      ? [...users.entries()].map(([socketId, u]) => ({ socketId, name: u.name, color: u.color }))
      : [];
    io.to(documentId).emit('presence-update', list);
  };

  const pickColor = (documentId) => {
    const used = new Set([...(presence.get(documentId)?.values() || [])].map((u) => u.color));
    return COLORS.find((c) => !used.has(c)) || COLORS[Math.floor(Math.random() * COLORS.length)];
  };

  const leave = (socket, documentId) => {
    if (!socket.data.documents.has(documentId)) return;
    socket.data.documents.delete(documentId);
    socket.data.roles.delete(documentId);
    socket.leave(documentId);
    presence.get(documentId)?.delete(socket.id);
    broadcastPresence(documentId);
    releaseIfEmpty(documentId);
  };

  // ---- called by the REST API when sharing changes or a document is deleted ------

  const refreshAccess = async (documentId) => {
    const doc = await Document.findById(documentId).select(ACCESS_FIELDS);
    for (const socket of socketsInRoom(documentId)) {
      const role = doc ? getRole(doc, socket.user._id) : null;
      if (!role) {
        socket.emit('access-revoked', { documentId });
        leave(socket, documentId);
      } else if (socket.data.roles.get(documentId) !== role) {
        socket.data.roles.set(documentId, role);
        socket.emit('role-updated', { documentId, role });
      }
    }
  };

  const documentDeleted = async (documentId) => {
    for (const socket of socketsInRoom(documentId)) {
      socket.emit('document-deleted', { documentId });
      socket.data.documents.delete(documentId);
      socket.data.roles.delete(documentId);
      socket.leave(documentId);
    }
    await withLock(documentId, async () => {
      const live = liveDocuments.get(documentId);
      if (live) clearTimeout(live.saveTimer);
      liveDocuments.delete(documentId); // never save a deleted document
      presence.delete(documentId);
    });
  };

  // ---- authentication: every connection must carry a valid login token ----------

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Authentication required'));
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.userId);
      if (!user) return next(new Error('User no longer exists'));
      socket.user = user;
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    socket.data.documents = new Set(); // documents this socket has joined (access checked)
    socket.data.roles = new Map();     // documentId -> 'owner' | 'editor' | 'viewer'

    // Never let one bad message crash the whole server.
    const safe = (handler) => async (payload) => {
      try {
        await handler(payload || {});
      } catch (err) {
        console.error('Socket handler error:', err);
        socket.emit('document-error', { message: 'Something went wrong. Please reload the page.' });
      }
    };

    socket.on('join-document', safe(async ({ documentId, revision }) => {
      if (!mongoose.Types.ObjectId.isValid(documentId)) {
        socket.emit('document-error', { message: 'Invalid document link' });
        return;
      }
      const doc = await Document.findById(documentId).select(ACCESS_FIELDS);
      if (!doc) {
        socket.emit('document-error', { message: 'This document no longer exists' });
        return;
      }
      const role = getRole(doc, socket.user._id);
      if (!role) {
        socket.emit('document-error', { message: 'You do not have access to this document' });
        return;
      }

      // Join + snapshot happen inside the lock, so no operation is missed or doubled.
      await withLock(documentId, async () => {
        const live = await getLive(documentId);
        if (!live) {
          socket.emit('document-error', { message: 'This document no longer exists' });
          return;
        }

        socket.join(documentId);
        socket.data.documents.add(documentId);
        socket.data.roles.set(documentId, role);
        if (!presence.has(documentId)) presence.set(documentId, new Map());
        const users = presence.get(documentId);
        const existing = users.get(socket.id);
        users.set(socket.id, {
          userId: String(socket.user._id),
          name: socket.user.name,
          color: existing?.color || pickColor(documentId),
        });
        socket.emit('presence-self', { socketId: socket.id });

        if (Number.isInteger(revision) && canCatchUp(live, revision)) {
          socket.emit('document-catchup', {
            documentId,
            revision: live.revision,
            ops: opsSince(live, revision).map(({ revision: r, op, opId }) => ({ revision: r, op, opId })),
          });
        } else {
          socket.emit('document-state', {
            documentId,
            title: doc.title,
            content: live.content,
            revision: live.revision,
          });
        }
      });

      broadcastPresence(documentId);
    }));

    socket.on('submit-operation', safe(async ({ documentId, revision, op, opId }) => {
      if (!socket.data.documents.has(documentId)) {
        socket.emit('operation-error', { opId, message: 'Not connected to this document', resync: true });
        return;
      }
      if (!canEdit(socket.data.roles.get(documentId))) {
        socket.emit('operation-error', { opId, message: 'You can only view this document', resync: true });
        return;
      }

      await withLock(documentId, async () => {
        const live = await getLive(documentId);
        if (!live) {
          socket.emit('document-error', { message: 'This document no longer exists' });
          return;
        }

        let result;
        try {
          result = receiveOperation(live, { revision, op, opId, clientId: String(socket.user._id) });
        } catch (err) {
          socket.emit('operation-error', { opId, message: err.message, resync: Boolean(err.resync) });
          return;
        }

        const { entry, duplicate } = result;
        socket.emit('operation-ack', { opId, revision: entry.revision });
        if (!duplicate) {
          socket.to(documentId).emit('document-operation', {
            op: entry.op,
            revision: entry.revision,
            opId: entry.opId,
          });
          live.dirty = true;
          scheduleSave(documentId);
        }
      });
    }));

    socket.on('cursor-update', safe(async ({ documentId, index, revision }) => {
      if (!socket.data.documents.has(documentId)) return;
      const live = liveDocuments.get(documentId);
      if (!live) return;
      const mapped = transformCursor(live, index, revision);
      if (mapped === null) return;
      socket.to(documentId).emit('cursor-update', { socketId: socket.id, index: mapped });
    }));

    socket.on('leave-document', safe(async ({ documentId }) => {
      leave(socket, documentId);
    }));

    socket.on('disconnect', () => {
      for (const documentId of [...socket.data.documents]) leave(socket, documentId);
    });
  });

  return { flushAll, refreshAccess, documentDeleted };
};

export default registerDocumentSocket;