> Alight Motion Reverse Engineering

`universemotion` is a Node.js toolkit for interacting with the Alight Motion backend. It supports **CLI usage**, **programmatic import** (as a module), anonymous account creation, premium activation, session management with automatic token refresh, project sharing (`.amproj` upload), and project downloads via share link.

---

## Features

- **Anonymous accounts** — create email-less Alight Motion accounts
- **Premium activation** — activate premium subscription via purchase verification
- **Auto refresh token** — sessions stay alive automatically (no expiry)
- **Project sharing** — upload `.amproj` files and generate share links
- **Project download** — download shared projects by link or `uid:pid`
- **Session store** — persistent `data.json` with all accounts
- **API key rotation** — automatic fallback across multiple API keys
- **Daemon mode** — runs a background loop to keep every session fresh
- **Importable module** — use it from your own scripts with `require('./index')`

---

## Requirements

- Node.js **18+**
- npm

---

## Install

```bash
git clone https://github.com/Hanzz98/universemotion
cd universemotion
npm install
```

---

Quick Start (CLI)

Interactive mode

```bash
npm start
```

```
[0] create anonymous account
[1] send link
[2] verify + premium
[3] premium (session)
[4] sessions
[5] share project
[6] refresh token
[7] download
[8] keepalive (refresh + check premium)
```

Pick a number and follow the prompts.

CLI subcommands

```bash
# Create an anonymous account + auto premium
npm run anon

# Activate premium on an existing session
npm run premium -- <sessionKeyOrUid>

# Refresh a single session token
npm run keepalive -- <sessionKeyOrUid>

# Run auto-refresh daemon (every 45 minutes)
npm run daemon

# Share a project
npm run share -- ./project.amproj <sessionKey> "My Project"

# Download a shared project
npm run dl -- https://alightcreative.com/am/share/u/<uid>/p/<pid> out.zip
```

You can also invoke the CLI directly:

```bash
node index.js anon
node index.js premium anon_<uid>
node index.js keepalive anon_<uid>
node index.js daemon
node index.js share ./project.amproj anon_<uid> "My Project"
node index.js dl https://alightcreative.com/am/share/u/<uid>/p/<pid> out.zip
```

---

Usage as a Module (Import)

Everything is exported from index.js. Example:

```javascript
const am = require('./index')

;(async () => {
  // 1. Create an anonymous premium account
  const acc = await am.createAnonymous()
  if (!acc.ok) throw new Error(acc.why)
  console.log('uid:', acc.uid, '| premium:', acc.pro)

  // 2. Start background auto-refresh (default: every 45 minutes)
  am.startAutoRefresh()

  // 3. Ensure a session is premium (activates if missing)
  const s = await am.ensurePremium(`anon_${acc.uid}`)
  if (!s.ok) throw new Error(s.why)
  console.log('premium ready:', s.already ? 'already' : 'just activated')

  // 4. Share a project
  const out = await am.shareProject({
    token: s.id,
    uid: s.uid,
    filePath: './my.amproj',
    title: 'My Project'
  })
  console.log(out)

  // 5. Download a shared project
  const dl = await am.download(out.link, './downloaded.zip')
  console.log(dl)

  // Stop the refresh timer when done (optional)
  am.stopAutoRefresh()
})()
```

Exported API

| Export | Type | Description |
|---|---|---|
| `CREDIT` | string | Author credit string |
| `KEYS` | string[] | Default API keys |
| `cfg` | object | Endpoints (idt, stk, vfy) |
| `SHARE` | object | Share config (bucket, versions, timeouts) |
| `REFRESH_MS` | number | Default auto-refresh interval (ms) |
| `currentKey()` / `rotateKey()` | function | API key control |
| `link(email)` | async function | Send sign-in link to email |
| `code(raw)` | function | Extract oobCode from URL or raw string |
| `auth(email, raw)` | async function | Sign in with email link |
| `signup(email, password)` | async function | Email/password signup + premium |
| `anonSignup()` | async function | Anonymous signup + premium (no persist) |
| `createAnonymous(opts?)` | async function | Anonymous signup + premium, persists to data.json |
| `pro(idToken)` | async function | Activate premium on a token |
| `re(refreshToken)` | async function | Refresh an ID token |
| `ensurePremium(sel)` | async function | Ensure a session is premium |
| `decodeJwt(token)` | function | Decode JWT payload |
| `pickSession(sel?)` | function | Find a stored session |
| `getTokenAuto(sel?)` | async function | Get valid token, refreshing if needed |
| `keepAlive(sel?)` | async function | Refresh a session + re-apply premium if missing |
| `startAutoRefresh(ms?)` | function | Start background refresh loop (returns timer) |
| `stopAutoRefresh()` | function | Stop the background loop |
| `encodeComponent(s)` | function | Firebase storage path encoder |
| `parseShareIds(input)` | function | Parse share link or uid:pid |
| `download(input, outPath)` | async function | Download a shared project |
| `buildPackageInfo(o)` | function | Build metadata payload |
| `uploadResumable(...)` | async function | Low-level resumable upload |
| `uploadThumb/Meta/Zip(...)` | async function | Upload helpers |
| `shareProject(o)` | async function | Full share flow |
| `db()` / `save(d)` / `put(k, d)` / `get(k)` | function | Session store helpers |
| `run()` | async function | Interactive CLI entrypoint |

Return shapes

All async functions return a plain object with at least:

```javascript
{ ok: true, ... }           // success
{ ok: false, why: '...' }   // failure
```

shareProject() returns either { stage: 'done', link, ... } or a stage failure:

```javascript
{
  stage: 'makeAMProjectPackageId' | 'register' | 'upload-thumb-*' | 'upload-meta' | 'upload-zip',
  status: 200,
  data: { ... },
  error: '...'
}
```

---

Auto Refresh

Sessions are refreshed automatically in two ways:

1. On demand — getTokenAuto() checks the JWT expiry and refreshes when the token is within 60 seconds of expiring.
2. Background daemon — startAutoRefresh() runs every 45 minutes and refreshes every session in data.json. It also re-applies premium if a session is missing it.

To keep an anonymous premium account alive indefinitely, run:

```bash
npm run daemon
```

Or use a process manager:

```bash
pm2 start index.js --name universemotion -- daemon
pm2 save
```

From code:

```javascript
const am = require('./index')
am.startAutoRefresh() // default 45 min
// am.startAutoRefresh(30 * 60 * 1000) // custom: every 30 min
```

---

Session Store

Sessions are stored in data.json next to index.js.

```json
{
  "anon_<uid>": {
    "id": "<idToken>",
    "ref": "<refreshToken>",
    "uid": "<uid>",
    "pro": true,
    "at": "2025-01-01T00:00:00.000Z"
  },
  "you@example.com": {
    "id": "<idToken>",
    "ref": "<refreshToken>",
    "uid": "<uid>",
    "pro": true,
    "at": "2025-01-01T00:00:00.000Z"
  }
}
```

⚠️ Keep data.json private — it contains valid refresh tokens.

---

Environment Variables

Variable Description
AM_API_KEY Override the default Firebase API key
AM_INSTANCE_ID_TOKEN Override the Firebase instance ID token
AM_TEST_MODE prod (default) or test mode for share endpoints

---

Examples

1. Create N anonymous premium accounts

```javascript
const am = require('./index')

;(async () => {
  for (let i = 0; i < 5; i++) {
    const r = await am.createAnonymous()
    console.log(i, r.ok ? r.uid : r.why, '| premium:', r.pro)
  }
})()
```

2. Share many projects with one account

```javascript
const am = require('./index')
const fs = require('fs')

;(async () => {
  const acc = await am.createAnonymous()
  const s = await am.ensurePremium(`anon_${acc.uid}`)

  const files = fs.readdirSync('./projects').filter(f => f.endsWith('.amproj'))
  for (const f of files) {
    const out = await am.shareProject({
      token: s.id,
      uid: s.uid,
      filePath: './projects/' + f
    })
    console.log(f, '->', out.link || out.stage)
  }
})()
```

3. Keep premium alive forever (Express app)

```javascript
const express = require('express')
const am = require('./index')

const app = express()
am.startAutoRefresh()

app.get('/new', async (_req, res) => {
  const r = await am.createAnonymous()
  res.json(r)
})

app.listen(3000, () => console.log('listening on :3000'))
```

4. Download a shared project from your app

```javascript
const am = require('./index')

;(async () => {
  const r = await am.download('https://alightcreative.com/am/share/u/<uid>/p/<pid>', './out.zip')
  console.log(r)
})()
```

---

Project Structure

```
universemotion/
├── index.js        # main CLI + library (require-able)
├── package.json
├── README.md
└── data.json       # created on first run
```

---

Troubleshooting

| Issue | Fix |
|---|---|
| `failed: API_KEY_INVALID` | Set `AM_API_KEY` env or add a valid key to `KEYS` |
| `failed: no session yet` | Run `npm run anon` or add a session first |
| `premium failed: ...` | Purchase verification endpoint may be rate-limited — retry after a few seconds |
| `no X-Goog-Upload-URL` | Token expired mid-upload — ensurePremium will auto-refresh on next run |
| Daemon exits immediately | Daemon needs to stay running (use pm2 or systemd) |

---

Disclaimer

This project is provided for educational and research purposes only. It is a reverse-engineering study of the Alight Motion mobile app's API surface. You are solely responsible for how you use it. Do not use it to violate the Alight Motion Terms of Service, distribute paid content, or perform any illegal activity. The author assumes no liability for any misuse.

---
