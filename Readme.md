# SyncWrite

**A real-time collaborative text editor with a custom Operational Transformation (OT) engine written from scratch.**
Several people can type in the same document at once, see each other's cursors, and every copy always ends up identical — even with slow networks and dropped connections.

🔗 **Live app:** https://sync-write-omega.vercel.app — sign up, create a document, and open it in a second window (or share it) to see live editing.

> Backend is on Render's free tier — the first request after idle time can take up to a minute.

<!-- Record a ~10 second GIF of two windows typing together and save it as Client/public/demo.gif -->
![Two windows editing the same document in real time](Client/public/demo.gif)

## Highlights

| | |
|---|---|
| **12,000** randomized concurrent-edit tests | zero divergence |
| **300+** simulated multi-user sessions | with dropped connections and reconnects — no edit lost or applied twice |
| **3 roles** (owner, editor, viewer) + link sharing | enforced on every REST request and every WebSocket edit |
| **≤ 2 seconds** of unsaved work at risk | throttled saves + saving everything on shutdown |

## Features

- **Live editing** with cursors and presence
- **Custom OT engine** — `transform`, `compose` and cursor mapping, shared by browser and server
- **Works through bad connections** — keep typing offline; changes sync on reconnect, exactly once
- **Sharing** — invite by email as *Can edit* / *Can view*, or share a link; permission changes apply live
- **Auto-save** with *Saving… / Saved / Offline* status
- **Auth** — JWT + bcrypt, Gmail-only signup, rate-limited login

**Tech:** React 19, Vite, Node.js, Express, Socket.IO, MongoDB Atlas, JWT, Vitest · hosted on Vercel + Render

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser — React (Vercel)"]
        UI["Editor UI"] --> SC["SyncClient<br/>in-flight + buffered edits"]
        SC --> OTC["OT engine"]
    end

    subgraph Server["Node.js (Render)"]
        REST["REST API<br/>auth · documents · sharing"]
        WS["Socket.IO<br/>edits · cursors · presence"]
        LDM["Live documents in memory<br/>text · revision · last 500 edits"]
        OTS["OT engine"]
        WS --> LDM --> OTS
    end

    DB[("MongoDB Atlas")]

    UI -- HTTPS --> REST
    SC <-- WebSocket --> WS
    REST --> DB
    LDM -- "saves ≤ every 2 s" --> DB
```

**REST** handles accounts, the document list and sharing. **WebSocket** handles live edits, cursors and who is online.

## How the sync works

**An edit describes the whole document** as steps: keep `n` characters, insert text, delete `n` characters.

```
"hello world"  →  select "world", type "X"  →  [6, "X", -5]   (keep 6, insert "X", delete 5)
```

Because every edit covers the full length, the server rejects any edit that doesn't fit the current text instead of corrupting it.

**The protocol:**
1. Each client has **one edit in flight** at a time; anything typed meanwhile is merged into one buffered edit.
2. The server **transforms** an incoming edit against every edit applied since the client's last known revision, applies it, then acknowledges and broadcasts it.
3. Clients transform incoming edits against their own unsent edits before applying them.
4. Every edit has a **unique id**, so a resent edit after a reconnect is never applied twice.
5. On reconnect, the client receives **only the edits it missed** and then sends whatever the server never got.

**Example — two people typing at the same moment:**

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

## Access control

| Role | Read | Edit | Manage sharing / delete |
|---|:---:|:---:|:---:|
| Owner | ✅ | ✅ | ✅ |
| Editor | ✅ | ✅ | — |
| Viewer | ✅ | — | — |

Link access can be *Restricted*, *view* or *edit* (login required). Roles are checked on every REST request, on the socket handshake and on **every edit** — viewers' edits are rejected by the server, not just hidden in the UI.

## Testing

```bash
cd Client && npm test    # OT engine + full protocol simulation (22 tests)
cd server && npm test    # OT engine (17 tests)
```

| Test | Scale |
|---|---|
| `transform` fuzz — random concurrent edits applied in both orders | 5,000 cases |
| `compose` fuzz — merged edit vs. applying one by one | 5,000 cases |
| Client with unsent edits vs. server with others' edits | 2,000 cases |
| Real client + server code, 3 users, random network delays | 150 sessions |
| Same with 4 users, **dropped connections and reconnects** | 151 sessions |

Every test checks that all copies end identical. All randomized tests use a fixed seed, so failures are reproducible.

## Project structure

```
Client/src/
  ot/operations.js        OT engine (same file as on the server)
  ot/syncClient.js        client side of the protocol
  hooks/                  document sync, cursors, presence
  components/             Landing, Login, DocumentList, DocumentEditor, ShareModal
server/src/
  ot/serverDocument.js    server side: history, catch-up, de-duplication
  sockets/                live edits, cursors, presence, saving
  utils/access.js         owner / editor / viewer rules
  controllers/ routes/ models/ middleware/
```

## Known limitations

- Plain text only (no bold or headings yet)
- Single server instance — scaling out would need Redis and a Socket.IO adapter
- Gmail-only signup, but no email verification or password reset yet
- JWT stored in `localStorage` rather than httpOnly cookies

## Running locally

Requires Node.js 20+ and a MongoDB connection string.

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

## License

MIT