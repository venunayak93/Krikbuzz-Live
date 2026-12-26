# Krikbuzz Live

Real-time demo cricket match centre. Requires **Node.js 24+** and npm.

## Run locally

```bash
npm install
SECRET='replace-with-a-long-random-secret' \
ADMIN_EMAIL='admin@example.com' ADMIN_PASSWORD='change-this-password' \
LLM_API_KEY='your-provider-key' LLM_MODEL='your-model-id' npm start
```

Open `http://localhost:3000`. The demo match is `demo` and runs continuously. Set `BALL_MS=2500` to change the simulator interval (minimum intended cadence is one delivery every three seconds). Set `DB_FILE` to a persistent disk path in deployment. `LLM_URL` defaults to the Groq OpenAI-compatible endpoint.

## Features

- Signup/login with scrypt password hashes, signed bearer tokens, and server-enforced fan/admin roles.
- Sequenced persisted balls, legal-ball over accounting, REST replay and WebSocket replay-before-live joining.
- Next-over predictions, duplicate prevention, scoring and leaderboard.
- Match-scoped persistent chat, five-message/10-second user rate limit and moderation (LLM when configured, local fallback filter otherwise).
- Ball-only LLM commentary (template fallback if the provider is unavailable) and data-derived Ask the Match answers.
- Innings summary endpoint: `GET /api/matches/demo/summary?innings=1` returns a summary and three highlights based on stored deliveries.
- Installable PWA shell, cached static assets and last-score offline snapshot. Voice questions use the browser Web Speech API where supported.
- Optional in-page wicket notifications while the match page is open and notification permission is granted.

## API contract

- `GET /api/health`
- `POST /api/auth/signup` `{email,password,name}`
- `POST /api/auth/login` `{email,password}`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>`
- `GET /api/matches/:id/leaderboard`
- `GET /api/matches/:id/chat`
- `GET /api/matches/:id/summary?innings=<n>`
- `POST /api/matches/:id/predictions` `{innings,over,bucket}`
- `POST /api/matches/:id/chat` `{text}`
- `POST /api/matches/:id/ask` `{question}`
- `POST /api/matches/:id/simulate` (admin only)
- WebSocket `/ws?matchId=demo&since=<seq>`

## Tests

```bash
npm test
```

## Deployment and known limitations

Use a host with WebSocket support and persistent storage. Set a stable `SECRET`; otherwise sessions become invalid after a restart. Set an LLM key and model to enable actual provider-backed commentary and moderation. Without credentials, commentary is templated and moderation uses the local denylist; this is not equivalent to AI moderation.

The Redis multi-instance pub/sub hub is **not implemented** in this single-process build. The current WebSocket fan-out and replay are single-instance only. Wicket notifications are browser notifications while the page is open, not server-originated Web Push. Offline support caches the app shell and last score, not the full ball-by-ball API history. These need a Redis adapter, Web Push subscription/VAPID backend, and richer IndexedDB sync respectively before claiming those bonuses as complete.

## Walkthrough notes

**Reconnect:** client stores its last delivered `seq`, reconnects with that cursor, and the server synchronously replays all later persisted balls before returning to the event loop for live fan-out. The client ignores duplicate sequence numbers.

**Grounded answers:** the application computes supported statistics from persisted ball records. The LLM can classify intent but does not supply numerical answers. Unsupported questions are refused.

**100,000 fans:** a single process and SQLite will bottleneck first: fan-out CPU/event-loop time, socket memory, and database reads/writes. Use multiple WebSocket instances with Redis pub/sub, a production database such as Postgres, bounded replay, and a queue for LLM jobs.
