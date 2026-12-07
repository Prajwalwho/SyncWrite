# SyncWrite

A real-time collaborative text editor with a **custom Operational Transformation (OT) engine written from scratch** — several people can type in the same document at once, see each other's cursors, and every copy always ends up identical, even across slow networks and dropped connections.

**Live app:** https://sync-write-omega.vercel.app — click **“Try it now — no sign-up”**, then open the document link in a second tab.

<!-- Record a short GIF of two windows typing together and save it as Client/public/demo.gif -->
![Two windows editing the same document in real time](Client/public/demo.gif)

> The backend runs on Render's free tier. If it has been idle, the first request can take up to a minute while it wakes up.

---

## Features

- **Real-time collaborative editing** — edits appear for everyone in well under a second
- **Custom OT engine** — transform, compose and cursor-mapping written from scratch, not a library
- **Live cursors and presence** — see who is in the document and exactly where they are typing
- **Offline-tolerant** — keep typing when the connection drops; changes sync on reconnect, exactly once
- **Sharing with roles** — invite people as *Can edit* or *Can view*, or share a link (Restricted / view / edit)
- **Live access changes** — if the owner changes your role, removes you, or deletes the document, your open editor reacts immediately
- **One-click demo** — temporary guest accounts with a welcome document, cleaned up automatically after 24 hours
- **Auth** — JWT + bcrypt, automatic logout when a session expires, rate-limited login

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React 19, Vite, React Router, Socket.IO client |
| Backend | Node.js, Express, Socket.IO, Mongoose |
| Database | MongoDB Atlas |
| Testing | Vitest |
| Hosting | Vercel (frontend), Render (backend) |

---

## How the real-time sync works

### 1. Operations describe the whole document
An edit is a list of steps that walks over the entire text:

```
"hello world"  →  select "world", type "X"  →  [6, "X", -5]
                                                 │   │    └ delete 5 characters
                                                 │   └ insert "X"
                                                 └ keep 6 characters
```

Because every operation covers the full document length, the server can reject any operation that doesn't fit the current text instead of silently corrupting it.

### 2. The engine: `transform`, `compose`, `transformIndex`
- **`transform(a, b)`** — two edits made on the same version → two adjusted edits that give the same result in either order. Handles every overlap case (both deleting the same text, deleting a range someone is typing inside, both inserting at the same spot).
- **`compose(a, b)`** — merges two edits made one after another into a single edit.
- **`transformIndex(i, op)`** — moves a cursor position through an edit (used for remote cursors and for keeping your own caret in place when others type).

The same file (`ot/operations.js`) runs in the browser and on the server.

### 3. The client–server protocol
- Each client keeps **at most one edit in flight** (sent, waiting for the server's acknowledgement). Anything typed meanwhile is merged with `compose` into a single buffered edit and sent after the ack.
- The server keeps the authoritative text, a **revision number**, and a **history of recent operations** in memory. An incoming edit is transformed against every operation applied since the client's revision, then applied and broadcast.
- When a remote edit arrives, the client transforms it against its own in-flight and buffered edits before applying it.
- Every edit has a unique id. If a client reconnects and resends an edit the server already applied, it is **acknowledged but never applied twice**.

### 4. Reconnecting
On reconnect, the client sends the last revision it saw. The server replies with **only the operations it missed**, the client applies them (transforming its unsent edits through them), and then resends anything the server never received. If the client has been away too long for the history to cover the gap, it receives a fresh copy of the document instead.

### 5. Saving
The live document stays in server memory. Content, revision and history are written to MongoDB together at most every 2 seconds while people type, when the last person leaves, and when the server shuts down (Render stops instances on every deploy and when they sleep).

---

## Testing

```bash
cd Client
npm test    # OT engine tests + full protocol simulation
cd ../server
npm test    # OT engine tests
```

- **Engine tests** — every overlap case, plus **fuzz tests with thousands of random concurrent edits** checking that `transform` always converges and `compose` always matches applying edits one by one.
- **Protocol simulation** — runs the real client and server code with 3–4 simulated users, random network delays, **dropped connections and reconnects**, and checks that every client ends with exactly the server's text and no edit is applied twice.

---

## Project structure

```
Client/src/
  ot/operations.js         OT engine (shared with the server)
  ot/syncClient.js         client side of the protocol (in-flight + buffer)
  hooks/                   useOperationalDocument, useCursors, usePresence
  components/              Landing, Login, DocumentList, DocumentEditor, ShareModal
  api/                     REST helpers (auto-logout on expired sessions), socket
  utils/caretCoordinates   character offset → pixel position for cursor markers

server/src/
  ot/operations.js         OT engine
  ot/serverDocument.js     server side of the protocol (history, catch-up, de-duplication)
  sockets/documentSocket   join, edits, cursors, presence, live access changes
  utils/access.js          one place that decides owner / editor / viewer
  utils/guestCleanup.js    removes expired demo accounts
  controllers, routes, models, middleware (auth, rate limiting)
```

---

## Design decisions and trade-offs

- **OT instead of a CRDT library (like Yjs).** Building the engine was the point of the project. OT with a central server is also simple to reason about: the server's order is the truth.
- **One edit in flight per client.** This keeps the server's job simple (transform against history, apply) and makes the protocol easy to test. The cost is one round-trip of batching, which is invisible while typing.
- **In-memory live documents with throttled saves.** Fast for typing, with saves bounded to a couple of seconds and a flush on shutdown.

## Known limitations

- **Plain text only** — no bold, headings or lists yet.
- **Single server instance.** Live documents live in one process's memory. Running several instances would need a shared store and a Socket.IO adapter (e.g. Redis).
- **Limited history window.** The server keeps the last 500 operations per document. A client offline for longer than that reloads the document, and any edits it hadn't sent yet are discarded (the user is told).
- **No email verification or password reset.** Fine for a demo; a public launch would need both.
- **JWT in `localStorage`** rather than httpOnly cookies with refresh tokens.
- **Free-tier cold starts** on Render.

## What I'd build next

- Rich text (bold, italic, headings) on top of the same OT approach
- Version history and restoring old versions
- A live drawing layer on documents
- httpOnly cookie sessions, email verification and password reset

---

## Running it locally

**Requirements:** Node.js 20+, a MongoDB connection string (local or a free MongoDB Atlas cluster).

```bash
git clone https://github.com/Prajwalwho/SyncWrite.git
cd SyncWrite
```

`server/.env`
```env
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=a_long_random_string
PORT=3000
FRONTEND_URL=http://localhost:5173
```

`Client/.env`
```env
VITE_API_URL=http://localhost:3000
```

```bash
cd server && npm install && npm run dev      # terminal 1
cd Client && npm install && npm run dev      # terminal 2
```

Open http://localhost:5173, click **Try it now**, and open the document in a second tab.

---

## License

MIT