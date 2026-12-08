# SyncWrite

**A real-time collaborative text editor with a custom Operational Transformation (OT) engine written from scratch.**
Several people can type in the same document at once, see each other's cursors, and every copy always ends up identical — even with slow networks and dropped connections.

🔗 **Live app:** https://sync-write-omega.vercel.app — sign up, create a document, and open it in a second window (or share it) to see live editing.

> The backend runs on Render's free tier — the first request after idle time can take up to a minute while the server wakes up.

![Two windows editing the same document in real time](Client/public/demo.gif)

---

## Highlights

| | |
|---|---|
| **12,000** randomized concurrent-edit tests | zero divergence |
| **300+** simulated multi-user sessions | with random delays, dropped connections and reconnects — no edit lost or applied twice |
| **3 roles** (owner, editor, viewer) + link sharing | enforced on every REST request and every WebSocket edit |
| **≤ 2 seconds** of unsaved work at risk | throttled saves + saving everything on server shutdown |
| **OT engine written from scratch** | the same file runs in the browser and on the server |

---

## Screenshots

| Editor with live cursors | Sharing |
|---|---|
| ![Editor with another user's live cursor](Client/public/screenshot-editor.png) | ![Share window with roles and link access](Client/public/screenshot-share.png) |

| Dashboard |
|---|
| ![Dashboard with my documents and shared documents](Client/public/screenshot-dashboard.png) |

---

## Features

**Collaboration**
- **Real-time editing** — everyone's changes appear in well under a second
- **Live cursors and presence** — coloured cursor markers with names, and avatars of who is in the document
- **Works through bad connections** — keep typing while offline; changes sync on reconnect, exactly once
- **Live title** — renaming a document updates it for everyone

**Sharing**
- **Invite by email** as *Can edit* or *Can view*
- **Link sharing** — *Restricted*, *Anyone with the link can view*, or *can edit*
- **Live permission changes** — if the owner changes your role, removes you, or deletes the document, your open editor reacts instantly

**Reliability and UX**
- **Auto-save** with a clear *Saving… / Saved / Offline* status, plus a warning before closing a tab with unsaved changes
- **Dashboard** with *My documents* and *Shared with me*, search, and delete confirmation
- **Clean, responsive design** — landing page, login, dashboard and a distraction-free editor that works on phones

**Security**
- JWT authentication with bcrypt password hashing, Gmail-only signup
- Rate-limited login, automatic logout when a session expires
- Access checks on every REST request, the socket handshake, and every single edit

---

## Tech stack

| Layer | Technology | Why |
|---|---|---|
| Frontend | **React 19**, **Vite**, React Router | Component-based UI; custom hooks keep all real-time logic out of the components |
| Real-time | **Socket.IO** (WebSockets) | Persistent two-way connection with auto-reconnect, heartbeats and rooms |
| Backend | **Node.js**, **Express** | Same language as the frontend, so the OT engine is literally one shared file |
| Database | **MongoDB Atlas**, Mongoose | A document and its sharing settings fit naturally into one record |
| Auth | **JWT**, **bcrypt** | Stateless tokens that work for both REST and the socket handshake |
| Testing | **Vitest** | Unit, fuzz and full protocol-simulation tests |
| Hosting | **Vercel** (frontend), **Render** (backend) | Free tiers, auto-deploy on every push |

---

## System architecture

```mermaid
flowchart LR
    subgraph Browser["Browser — React app (Vercel)"]
        UI["UI<br/>Landing · Dashboard · Editor · Share window"]
        Hooks["Hooks<br/>document sync · cursors · presence"]
        SC["SyncClient<br/>in-flight + buffered edits"]
        OTC["OT engine"]
        UI --> Hooks --> SC --> OTC
    end

    subgraph Server["Node.js server (Render)"]
        REST["Express REST API<br/>auth · documents · sharing · rate limits"]
        WS["Socket.IO gateway<br/>edits · cursors · presence"]
        ACL["Access control<br/>owner · editor · viewer"]
        LDM["Live documents in memory<br/>text · revision · last 500 edits"]
        OTS["OT engine"]
        WS --> LDM --> OTS
        REST --> ACL
        WS --> ACL
        REST -- "live title / role / delete events" --> WS
    end

    DB[("MongoDB Atlas<br/>users · documents")]

    Hooks -- "HTTPS (JSON)" --> REST
    SC <-- "WebSocket" --> WS
    REST --> DB
    LDM -- "saves ≤ every 2 s<br/>+ on shutdown" --> DB
```

| Channel | Used for |
|---|---|
| **REST (HTTPS)** | Signup and login, listing / creating / renaming / deleting documents, sharing settings |
| **WebSocket (Socket.IO)** | Opening a document, sending and receiving edits, cursors, presence, live permission changes |

While anyone has a document open, the server keeps it **in memory** (text, revision number, last 500 edits) and processes its edits one at a time, so typing never waits for the database.

---

## How the real-time sync works

### An edit describes the whole document

Every edit is a list of steps that walks over the full text:

| Step | Meaning |
|---|---|
| `5` | keep the next 5 characters |
| `"abc"` | insert this text |
| `-3` | delete the next 3 characters |

```
"hello world"  →  select "world", type "X"  →  [6, "X", -5]   (keep 6, insert "X", delete 5)
```

Because every edit covers the full length of the document, the server **rejects any edit that doesn't match the current text** instead of silently corrupting it.

### The OT engine

| Function | What it does |
|---|---|
| `transform(a, b)` | Two edits made on the same version → adjusted so applying them in either order gives the same text |
| `compose(a, b)` | Merges two edits made one after another into a single edit |
| `transformIndex(i, op)` | Moves a cursor position through an edit |
| `fromDiff(old, new)` | Turns a textarea change (typing, paste, replacing a selection) into an edit |
| `apply(text, op)` | Applies an edit, refusing it if it doesn't fit |

### The protocol

1. Each client keeps **one edit in flight** at a time; anything typed meanwhile is merged into a single buffered edit.
2. The server **transforms** an incoming edit against every edit applied since the client's last known revision, applies it, then acknowledges it and broadcasts it to everyone else.
3. Clients transform incoming edits against their own unconfirmed edits before applying them, and keep their own caret on the same character.
4. Every edit has a **unique id** — if it is ever sent twice, it is acknowledged but never applied twice.
5. On **reconnect**, the client sends its last revision and receives **only the edits it missed**, then re-sends anything the server never got.

### Example — two people typing at the same moment

```mermaid
sequenceDiagram
    participant A as Alice
    participant S as Server
    participant B as Bob
    Note over A,B: Everyone has "hello" (revision 5)
    A->>S: [5, "!"]  — "!" at the end
    B->>S: ["Hi ", 5]  — "Hi " at the start
    S->>S: apply Alice → "hello!" (rev 6)
    S-->>B: Alice's edit → Bob transforms it to [8, "!"] → "Hi hello!"
    S->>S: transform Bob's edit to ["Hi ", 6] → "Hi hello!" (rev 7)
    S-->>A: Bob's edit → "Hi hello!"
    Note over A,B: Everyone has "Hi hello!" (revision 7)
```

### Saving

Edits are applied in memory immediately. Text, revision and history are written to MongoDB **together** — at most every 2 seconds while people type, when the last person leaves, and before the server shuts down (Render stops it on every deploy and when it sleeps).

---

## Sharing and access control

| Role | Read | Edit text and title | Manage sharing | Delete |
|---|:---:|:---:|:---:|:---:|
| **Owner** | ✅ | ✅ | ✅ | ✅ |
| **Editor** | ✅ | ✅ | — | — |
| **Viewer** | ✅ | — | — | — |

Link access can be *Restricted*, *view* or *edit* (login required). A person gets the highest role that applies. Roles are checked on every REST request, on the socket handshake, and on **every edit** — viewers' edits are rejected by the server, not just hidden in the UI. When the owner changes sharing, everyone with the document open is updated instantly.

---

## Data model

| Collection | Main fields |
|---|---|
| **users** | `name`, `email` (unique), `password` (bcrypt hash, never returned by the API) |
| **documents** | `title`, `content`, `revision`, `history` (last 500 edits), `owner`, `members` (user + role), `linkAccess` |

---

## API

**REST**

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/signup` · `/auth/login` | Create an account (Gmail only) · log in |
| `GET` | `/auth/me` | Check the current session |
| `GET` · `POST` | `/documents` | My documents and documents shared with me · create a document |
| `GET` · `PUT` · `DELETE` | `/documents/:id` | Open details and my role · rename · delete (owner) |
| `PATCH` | `/documents/:id/share` | Invite, change a role, remove someone, or change link access (owner) |

**Socket.IO events:** `join-document`, `document-state`, `document-catchup`, `submit-operation`, `operation-ack`, `document-operation`, `cursor-update`, `presence-update`, `title-updated`, `role-updated`, `access-revoked`, `document-deleted`.

---

## Testing

```bash
cd Client && npm test    # OT engine + full protocol simulation (22 tests)
cd server && npm test    # OT engine (17 tests)
```

| Test | Scale |
|---|---|
| Every tricky overlap case (same character deleted twice, overlapping deletes, typing inside a deleted range, same-position inserts) | targeted tests |
| `transform` fuzz — random concurrent edits applied in both orders | 5,000 cases |
| `compose` fuzz — merged edit vs. applying one by one | 5,000 cases |
| Client with unsent edits vs. server with others' edits | 2,000 cases |
| Real client + server code, 3 users, random network delays | 150 sessions |
| Same with 4 users, **dropped connections, lost messages and reconnects** | 151 sessions |

Every test checks that all copies end identical and no edit is applied twice. Randomized tests use fixed seeds, so any failure is reproducible.

---

## Design decisions

- **OT instead of a CRDT library (like Yjs)** — building the algorithm was the goal, and with a central server OT is simpler and lighter: the server's order is the single source of truth.
- **One edit in flight per client** — keeps the server's job simple and the protocol easy to prove correct; typing during a round-trip is merged into one edit.
- **Edits cover the whole document** — every edit is self-checking, so a mismatched edit is rejected instead of corrupting the text.
- **Live documents in memory, saved in batches** — fast typing, at most a couple of seconds at risk in a hard crash.
- **Security on the server for every edit** — the UI hides editing for viewers, but the server is what enforces it.

---

## Known limitations

- Plain text only — no bold, headings or lists yet
- Single server instance — scaling out would need a Redis adapter for Socket.IO and routing each document to one server
- A client offline for longer than the last 500 edits reloads the document; its unsent edits are discarded (the user is told)
- Gmail-only signup, but no email verification or password reset yet
- JWT stored in `localStorage` rather than httpOnly cookies

## What's next

- Version history with restore
- Collaborative undo / redo
- Rich text (bold, italic, headings)
- "Sign in with Google"
- A live drawing layer on documents

---

## Running locally

Requires **Node.js 20+** and a MongoDB connection string (local or a free MongoDB Atlas cluster).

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
cd server && npm install && npm run dev    # terminal 1
cd Client && npm install && npm run dev    # terminal 2
```

Open http://localhost:5173, sign up, create a document, and open it in a second window.

## Deployment

| Part | Platform | Notes |
|---|---|---|
| Frontend | Vercel | Root directory `Client`, env `VITE_API_URL`; `vercel.json` makes refresh and share links work |
| Backend | Render | Root directory `server`, env `MONGO_URI`, `JWT_SECRET`, `FRONTEND_URL` |
| Database | MongoDB Atlas | Free cluster |

A free cron job pings `/health` every 10 minutes to reduce cold starts.

---

## License

MIT