# SyncWrite

**A real-time collaborative text editor with a custom Operational Transformation (OT) engine written from scratch.**
Several people can type in the same document at the same time, see each other's cursors, and every copy of the document always ends up identical — even with slow networks and dropped connections.

🔗 **Live app:** https://sync-write-omega.vercel.app — sign up, create a document, and open it in a second window (or share it) to see live editing.

> The backend runs on Render's free tier. If it has been idle, the first request can take up to a minute while the server wakes up.

<!-- Record a ~10 second GIF of two windows typing together and save it as Client/public/demo.gif -->
![Two windows editing the same document in real time](Client/public/demo.gif)

---

## Table of contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [System architecture](#system-architecture)
- [How real-time sync works](#how-real-time-sync-works)
- [Sharing and access control](#sharing-and-access-control)
- [Data model](#data-model)
- [API reference](#api-reference)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Design decisions and trade-offs](#design-decisions-and-trade-offs)
- [Known limitations](#known-limitations)
- [What I'd build next](#what-id-build-next)
- [Running it locally](#running-it-locally)
- [Deployment](#deployment)

---

## Features

- **Real-time collaborative editing** — edits appear for everyone in well under a second
- **Custom OT engine** — `transform`, `compose` and cursor mapping written from scratch, not a library
- **Live cursors and presence** — see who is in the document and exactly where they are typing
- **Offline-tolerant** — keep typing when the connection drops; changes sync on reconnect, exactly once
- **Sharing with roles** — invite people as *Can edit* or *Can view*, or share a link (Restricted / view / edit)
- **Live access changes** — if the owner changes your role, removes you, or deletes the document, your open editor reacts immediately
- **Auto-save** — clear *Saving… / Saved / Offline* status, plus a warning before closing a tab with unsaved changes
- **Auth** — JWT + bcrypt, Gmail-only signup, automatic logout when a session expires, rate-limited login
- **Clean, responsive UI** — landing page, dashboard with search, distraction-free editor; works on phones

---

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React 19, Vite, React Router, Socket.IO client |
| Backend | Node.js, Express, Socket.IO, Mongoose |
| Database | MongoDB Atlas |
| Auth | JSON Web Tokens, bcrypt |
| Testing | Vitest (unit, fuzz and protocol-simulation tests) |
| Hosting | Vercel (frontend), Render (backend) |

---

## System architecture

```mermaid
flowchart LR
    subgraph Browser["Browser — React app (Vercel)"]
        UI["UI components<br/>Landing · Dashboard · Editor · Share window"]
        Hooks["React hooks<br/>useOperationalDocument · useCursors · usePresence"]
        SC["SyncClient<br/>in-flight + buffered edits"]
        OTC["OT engine<br/>operations.js"]
        UI --> Hooks --> SC --> OTC
    end

    subgraph Server["Node.js server (Render)"]
        REST["Express REST API<br/>auth · documents · sharing<br/>rate limiting"]
        WS["Socket.IO gateway<br/>join · edits · cursors · presence"]
        LDM["Live document manager<br/>in-memory text, revision, history<br/>per-document lock"]
        OTS["OT engine<br/>operations.js + serverDocument.js"]
        ACL["Access control<br/>access.js"]
        WS --> LDM --> OTS
        REST --> ACL
        WS --> ACL
        REST -- "title / role / delete events" --> WS
    end

    DB[("MongoDB Atlas<br/>users · documents")]

    Hooks -- "HTTPS (JSON)" --> REST
    SC <-- "WebSocket" --> WS
    REST --> DB
    LDM -- "throttled saves<br/>+ save on shutdown" --> DB
```

**Two channels, two jobs:**

| Channel | Used for |
|---|---|
| **REST (HTTPS)** | Signup and login, listing / creating / renaming / deleting documents, sharing settings |
| **WebSocket (Socket.IO)** | Opening a document, sending and receiving edits, cursor positions, who is online, live access changes |

The **same OT engine file** (`operations.js`) runs in the browser and on the server, so both sides always agree on how edits combine.

---

## How real-time sync works

### 1. An edit describes the whole document

Every edit is a list of steps that walks over the entire text from start to end:

| Step | Meaning |
|---|---|
| `5` (positive number) | keep the next 5 characters |
| `"abc"` (text) | insert this text here |
| `-3` (negative number) | delete the next 3 characters |

```
"hello world"  →  select "world", type "X"  →  [6, "X", -5]
                                                 │   │    └ delete 5 characters ("world")
                                                 │   └ insert "X"
                                                 └ keep 6 characters ("hello ")
```

Because every edit covers the full length of the document, the server can **reject any edit that doesn't match the current text** instead of silently corrupting it.

### 2. The OT engine

| Function | What it does |
|---|---|
| `apply(text, op)` | applies an edit to a text |
| `transform(a, b)` | two edits made on the **same version** → two adjusted edits that give the **same result in either order**. Handles every overlap: both deleting the same text, deleting a range someone is typing inside, both inserting at the same spot (ties are broken the same way everywhere) |
| `compose(a, b)` | merges two edits made one after another into a single edit |
| `transformIndex(i, op)` | moves a cursor position through an edit — used for other people's cursors and to keep your own caret in place when others type |
| `fromDiff(old, new)` | turns a textarea change (typing, deleting, paste, replacing a selection) into an edit |

### 3. The protocol

**On the client — one edit in flight at a time.**
Each client has at most **one edit sent and waiting for the server's acknowledgement**. Anything typed meanwhile is merged with `compose` into a single **buffered** edit and sent after the acknowledgement arrives.

**On the server — one authoritative copy.**
The server keeps, in memory, the current text, a **revision number** (how many edits have been applied) and the **last 500 edits**. A per-document lock makes sure edits are processed one at a time, in arrival order.

When an edit arrives with the revision the client last saw, the server:
1. transforms it against every edit applied since that revision,
2. applies it and increases the revision,
3. acknowledges it to the sender and broadcasts it to everyone else.

When a client receives someone else's edit, it transforms it against its own in-flight and buffered edits before applying it.

### 4. Example: two people typing at the same moment

```mermaid
sequenceDiagram
    participant A as Alice
    participant S as Server
    participant B as Bob
    Note over A,B: Everyone has "hello" at revision 5
    A->>A: types "!" at the end → shows "hello!"
    B->>B: types "Hi " at the start → shows "Hi hello"
    A->>S: edit [5, "!"] based on revision 5
    B->>S: edit ["Hi ", 5] based on revision 5
    S->>S: apply Alice's edit → "hello!" (revision 6)
    S-->>A: acknowledged (revision 6)
    S-->>B: Alice's edit [5, "!"]
    B->>B: transform against own unacknowledged edit → [8, "!"] → "Hi hello!"
    S->>S: transform Bob's edit against revision 6 → ["Hi ", 6] → "Hi hello!" (revision 7)
    S-->>B: acknowledged (revision 7)
    S-->>A: Bob's edit ["Hi ", 6]
    A->>A: apply → "Hi hello!"
    Note over A,B: Everyone has "Hi hello!" at revision 7
```

### 5. Reconnecting without losing or duplicating edits

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    Note over C: Connection drops. User keeps typing (edits are buffered locally).
    C->>S: reconnect: "last revision I saw was 41"
    alt history still covers revision 41
        S-->>C: only the edits since revision 41
        C->>C: apply them, transforming its own unsent edits through them
        C->>S: send anything the server never received
    else too far behind
        S-->>C: fresh copy of the whole document
    end
```

Every edit carries a **unique id**. If the server already applied an edit (for example, the connection dropped just before the acknowledgement arrived), resending it is **acknowledged but never applied twice**.

### 6. Saving

- The live document stays in server memory while people are editing.
- Text, revision and history are written to MongoDB **together** — at most every 2 seconds while people type, when the last person leaves, and on server shutdown (Render stops the server on every deploy and when it sleeps).
- When nobody has a document open, it is removed from memory.

### 7. Cursors

Cursor positions are character indexes. A client only shares its cursor when all its own edits are acknowledged, so the index matches the server's text. The server moves it through any newer edits before broadcasting, and every client moves stored cursors through each edit it applies — so markers stay on the right character.

---

## Sharing and access control

| Role | Open & read | Edit text & title | Manage sharing | Delete |
|---|:---:|:---:|:---:|:---:|
| **Owner** | ✅ | ✅ | ✅ | ✅ |
| **Editor** (invited, *Can edit*) | ✅ | ✅ | — | — |
| **Viewer** (invited, *Can view*) | ✅ | — | — | — |
| **Anyone with the link** | depends on link setting: *Restricted* / *can view* / *can edit* (login required) | | — | — |

A person gets the **highest** role that applies (owner → invited role → link role).

**Where it is enforced:**
- **REST API** — every document request checks the role (`utils/access.js`)
- **Socket handshake** — every connection must carry a valid JWT
- **Joining a document** — the role is checked and stored on the connection
- **Every edit** — viewers' edits are rejected by the server, not just hidden in the UI

**Live updates:** when the owner changes sharing settings, the server re-checks everyone who has the document open — their role updates instantly, removed users are disconnected from it, and deleting a document notifies everyone inside.

---

## Data model

```mermaid
erDiagram
    USER ||--o{ DOCUMENT : owns
    USER }o--o{ DOCUMENT : "is member of"
    USER {
        ObjectId _id
        string name
        string email "unique, @gmail.com for new accounts"
        string password "bcrypt hash, never returned by the API"
    }
    DOCUMENT {
        ObjectId _id
        string title
        string content "current text"
        number revision "edits applied so far"
        array history "last 500 edits: revision, op, opId"
        ObjectId owner
        array members "user + role (editor / viewer)"
        string linkAccess "none / viewer / editor"
    }
```

Older documents that used the previous `collaborators` / `isPublic` fields keep working: they are read as editors / "anyone with the link can edit" and migrated the first time their sharing settings change.

---

## API reference

### REST

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/signup` | Create an account (Gmail addresses only) |
| `POST` | `/auth/login` | Log in, returns a JWT |
| `GET` | `/auth/me` | Check the current session |
| `GET` | `/documents` | My documents and documents shared with me |
| `POST` | `/documents` | Create a document |
| `GET` | `/documents/:id` | Document details, my role, who has access |
| `PUT` | `/documents/:id` | Rename (editors and owner) |
| `DELETE` | `/documents/:id` | Delete (owner only) |
| `PATCH` | `/documents/:id/share` | Invite, change role, remove, or change link access (owner only) |
| `GET` | `/health` | Health check |

Login and signup are limited to 20 attempts per 15 minutes per IP; document requests to 120 per minute.

### Socket.IO events

| Direction | Event | Purpose |
|---|---|---|
| client → server | `join-document` | Open a document (with last known revision, if reconnecting) |
| server → client | `document-state` / `document-catchup` | Full text, or only the missed edits |
| client → server | `submit-operation` | Send an edit `{ revision, op, opId }` |
| server → client | `operation-ack` / `document-operation` | Your edit was applied / someone else's edit |
| both | `cursor-update` | Cursor positions |
| server → client | `presence-update` | Who is in the document |
| server → client | `title-updated` · `role-updated` · `access-revoked` · `document-deleted` | Live changes |

---

## Testing

```bash
cd server && npm test     # OT engine tests
cd Client && npm test     # OT engine tests + full protocol simulation
```

**What is tested:**

- **Every tricky overlap case** — two users deleting the same character, a big delete containing a smaller one, partly overlapping deletes, typing inside text someone is deleting, both inserting at the same spot.
- **Fuzz tests** — thousands of random concurrent edits checking that `transform` always converges and that `compose` always matches applying edits one by one.
- **Protocol simulation** — runs the **real client code and the real server logic** with 3–4 simulated users, random network delays, **dropped connections and reconnects**, and checks that every client ends with exactly the server's text and that no edit is ever applied twice.

---

## Project structure

```
Client/                         React frontend
  vercel.json                   sends every URL to the app (refresh and share links work)
  src/
    ot/
      operations.js             OT engine (same file as on the server)
      syncClient.js             client side of the protocol: in-flight + buffered edits
      *.test.js                 engine tests + protocol simulation
    hooks/
      useOperationalDocument.js connects the textarea to the live document
      useCursors.js             other people's cursors
      usePresence.js            who is online
    components/                 Landing, Login, DocumentList, DocumentEditor, ShareModal, ...
    api/                        REST helpers (auto-logout on expired sessions), socket client
    context/AuthContext.jsx     login state
    utils/caretCoordinates.js   character index → pixel position for cursor markers

server/                         Node.js backend
  src/
    ot/
      operations.js             OT engine
      serverDocument.js         server side of the protocol: history, catch-up, de-duplication
    sockets/documentSocket.js   join, edits, cursors, presence, live access changes, saving
    utils/access.js             one place that decides owner / editor / viewer
    utils/documentStore.js      load and save documents
    controllers/ routes/        REST API
    models/                     User, Document
    middleware/                 JWT auth, rate limiting
```

---

## Design decisions and trade-offs

**OT instead of a CRDT library (like Yjs).**
Building the engine was the point of the project. OT with a central server is also easy to reason about: the server's order is the single source of truth.

**One edit in flight per client.**
This keeps the server's job simple (transform against history, apply) and makes the protocol easy to test. Edits typed during a round-trip are batched into one, which is invisible while typing.

**Edits cover the whole document.**
This makes every edit self-checking: an edit that doesn't fit the current text is rejected instead of corrupting it.

**Live documents in memory, saved in batches.**
Typing is fast because nothing waits for the database. Saves happen at most every 2 seconds and on shutdown, so at most a couple of seconds of typing is at risk if the server crashes unexpectedly.

**Server-side access checks on every edit.**
The UI hides the editor for viewers, but the server is what actually enforces it.

---

## Known limitations

- **Plain text only** — no bold, headings or lists yet.
- **Single server instance.** Live documents live in one process's memory. Running several instances would need a shared store and a Socket.IO adapter (for example Redis) with sticky sessions.
- **Limited history window.** The server keeps the last 500 edits per document. A client that was offline for longer reloads the document, and any edits it hadn't sent yet are discarded (the user is told).
- **Signup accepts only @gmail.com addresses, but does not verify ownership** — there's no email verification or password reset yet. "Sign in with Google" would be the natural next step.
- **JWT in `localStorage`** rather than httpOnly cookies with refresh tokens.
- **Free-tier cold starts** on Render.

---

## What I'd build next

- Rich text (bold, italic, headings) using the same OT approach
- Version history and restoring older versions
- A live drawing layer on documents
- "Sign in with Google", httpOnly cookie sessions and password reset
- Horizontal scaling with a Redis adapter

---

## Running it locally

**Requirements:** Node.js 20+ and a MongoDB connection string (local MongoDB or a free MongoDB Atlas cluster).

**1. Clone**
```bash
git clone https://github.com/Prajwalwho/SyncWrite.git
cd SyncWrite
```

**2. Environment variables**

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

**3. Install and run** (two terminals)
```bash
# terminal 1
cd server
npm install
npm run dev

# terminal 2
cd Client
npm install
npm run dev
```

Open http://localhost:5173, sign up, create a document, and open it in a second window.

---

## Deployment

| Part | Platform | Settings |
|---|---|---|
| Frontend | Vercel | Root directory `Client`, environment variable `VITE_API_URL` = backend URL. `vercel.json` sends every route to the app so refreshing and share links work |
| Backend | Render | Root directory `server`, start command `node src/server.js`, environment variables `MONGO_URI`, `JWT_SECRET`, `FRONTEND_URL` |
| Database | MongoDB Atlas | Free cluster |

A free cron job pings `/health` every 10 minutes to reduce cold starts.

---

## License

MIT