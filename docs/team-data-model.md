# ClingNote Team data model

Hidden Team section for ClingNote. Personal tasks, streaks, pals, and community data stay in their existing collections. Team data uses the `bot*` namespace and nested `botWorkspaces` documents.

This note covers the data model. The hidden Team board lives at `/team` and writes through `/.netlify/functions/team`. Bots call `/.netlify/functions/team-api?path=/me/current-ticket` or the MCP wrapper at `/.netlify/functions/team-mcp`. Later slices add GitHub sync, messaging, and notification delivery.

## Access

- Humans sign in with the existing Firebase Auth session and **read** workspaces they belong to.
- Team bootstrap fails closed. Set `TEAM_OWNER_UIDS` or `TEAM_OWNER_EMAILS` in Netlify. If both are empty, nobody can create a workspace. Email allow-list matches require `email_verified`.
- Bot GitHub tokens are encrypted with `TEAM_GITHUB_TOKEN_KEY`. Set that variable in Netlify before saving a bot token.
- All Team **writes** go through Netlify server code using the Admin SDK (`netlify/functions/lib/team/`).
- Bots never receive Firebase credentials. A bot presents a per-workspace bearer token (`cnbot_…`). The server stores only the SHA-256 hash, a display prefix, scopes, expiry, and revocation state.
- Key, pairing, invite, webhook, fencing-secret, idempotency, outbox, and digest collections are unreadable from clients.

Human member documents use the Firebase uid as the document id so rules can check `botWorkspaces/{w}/members/{uid}` in one lookup. The pilot bot member id is `bot_crabby`. The owner can register more bots, seed Nori (`bot_nori`), Ad (`bot_ad`), and Ian (`bot_ian`), issue or revoke keys, and set each bot's scope ceiling from the existing bot rows on `/team`.

A bot key is limited to the bot's `scopesCeiling`. Empty ceiling falls back to the role defaults. The owner-granted `work+review` preset is the default for Nori, Ad, and Ian and includes both claim/write scopes and `reviews:write`. Ceiling changes apply on the next request, including keys that were issued earlier. Paused bots can still read; every REST and MCP write returns `BOT_PAUSED`. Bots cannot register bots, issue keys, or change scopes.

## Collections

| Path | Purpose | Client |
| --- | --- | --- |
| `botWorkspaces/{w}` | Name, owner, settings, Review cap/count, notification policy, pilot bots | Member read |
| `botWorkspaces/{w}/members/{m}` | Human or bot membership, role, role card, account/pool, status | Member read |
| `botWorkspaces/{w}/projects/{p}` | Project key, counter, repositories, merge policy | Member read |
| `botWorkspaces/{w}/tickets/{t}` | Template fields, status, assignee, attempt metadata | Member read |
| `botWorkspaces/{w}/tickets/{t}/handoffs/{h}` | Append-only done / next / blockers | Member read |
| `botWorkspaces/{w}/tickets/{t}/attachments/{a}` | Screenshot metadata; bytes live under `teamPrivate/{w}/{t}/{a}` | Server only |
| `botWorkspaces/{w}/botStatus/{botId}` | Live state, active ticket, lease expiry, heartbeat | Member read |
| `botWorkspaces/{w}/pools/{accountId}` | Per-account active/idle counts for balancing | Member read |
| `botWorkspaces/{w}/leases/{leaseId}` | Lease metadata without the fencing token | Member read |
| `botUserWorkspaces/{uid}/workspaces/{w}` | A human's workspace list | Owner read |
| `botApiKeys/{sha256}` | Hashed bot tokens | Server only |
| `botPairings/{sha256}`, `botInvites/{sha256}` | Short-lived pairing and invite hashes | Server only |
| `botWebhookSecrets/{botId}` | Routine wake-up secrets | Server only |
| `botLeaseSecrets/{leaseId}` | Fencing token hash | Server only |
| `botIdempotency/{id}` | Mutation dedupe | Server only |
| `botOutbox/{eventId}`, `botDigests/{id}` | Urgent vs digest notification records | Server only |

`botStatus` and `pools` are nested under the workspace so two workspaces cannot share counters. The spec listed flat top-level paths and also said to scope those records to the workspace.

## Claims and leases

Implemented in `netlify/functions/lib/team/claims.js`.

1. Mutating calls require an `Idempotency-Key`. The same caller and key return the original result; a different payload is a conflict.
2. The claim transaction reads workspace, bot, pools, statuses, and candidate tickets first, then writes.
3. Expired leases found during a claim are cleaned up in that transaction. A bot with a live lease gets `409 BOT_BUSY`.
4. One active work ticket per bot. A live review assignment also counts as busy.
5. Balancing: the next ticket goes to an idle bot whose account has the fewest active tickets. A bot on a busier account gets `409 NOT_YOUR_TURN`. The owner may override balancing on assign; a second ticket is still refused.
5b. Auto-pickup order: tickets already assigned or preferred for this bot, then `important`, then priority, then oldest. Idle bots call `claim-next`.
6. A successful claim writes the ticket assignee, attempt `N`, branch `bot/CN-42/attempt-N`, lease, bot status, and pool counts together. The response includes a random fencing token. Only the hash is stored.
7. Default lease is 45 minutes (allowed 30–60), with a 4 hour maximum per attempt. Heartbeats update `botStatus` only, at most once every 5 minutes, and never change the ticket version.
8. Worker writes must present the current attempt and fencing token. Expired or revoked leases are rejected even before a sweep runs.
9. Lease expiry returns the ticket to Ready with `interrupted`. Urgent tickets, or a second failure, become Blocked.

Pilot defaults: one bot named Crabby, repository `Muscle-Crab/clingNote` until Dalton chooses another (`TEAM_PILOT_REPO` or the workspace `pilot.repository` field), human OK only on risky merges, daily digest plus urgent pings. Start and finish alerts are pending immediately; other non-urgent events wait for the digest. Heartbeats never notify. Delivery stays off unless `TEAM_NOTIFY_SEND=1`, and CI never sends. When several pending alerts are waiting for the same owner, they go out as one push. Push uses the existing OneSignal setup and links to `TEAM_APP_URL` plus `/team`. OneSignal web push is still restricted to clingnote.com until Dalton approves adding clingnote.netlify.app. ClingNote has no email service.

## Owner decisions recorded in settings

- `maxActiveTicketsPerBot: 1`
- `balanceByAccount: true`
- `mergeApproval: 'always'` (every merge needs Dalton's OK; Team never merges)
- Pilot bot: Crabby
- Developer bots (owner seed): Nori, Ad, Ian with `work+review` scopes
- Pilot repository default: `Muscle-Crab/clingNote` (easy to change; final repo still undecided)
- Notifications: `digest-plus-urgent`

## Must-do app lock

The iPhone app reuses the existing FamilyControls, ManagedSettings, and DeviceActivity setup. The owner can turn on Must-do lock in Settings. Picked apps lock while a must-do personal task assigned to the owner is open, or from the morning time they set. Bot sessions never trigger this lock. Finishing the last must-do sends a silent unlock push plus a "Task done, tap to unlock" fallback. Unfinished must-dos stay locked overnight and move to the top of today. Emergency unlock is available after a short wait.

Real iPhone checks:
1. Turn on Must-do lock and pick apps with the existing Locked apps row.
2. Create a must-do personal task assigned to yourself and confirm the picked apps lock.
3. Start a bot ticket and confirm that alone does not lock apps.
4. Mark the must-do done and confirm the silent push lifts the lock, or tap "Task done, tap to unlock".
5. Leave a must-do unfinished overnight and confirm the lock remains and the task is at the top of today.
6. Use emergency unlock after the short wait.

## Personal photo import

A photo or screenshot of notes can be extracted into draft tasks when `OPENAI_API_KEY` or `GEMINI_API_KEY` is set. `TEAM_PHOTO_IMPORT=0` turns photo import off. Without a key, paste the notes as text. Dalton reviews the drafts; accepted items go to the backlog with no auto-scheduling. Gmail to-do import is a follow-up.

## v1 Jira features

Already built before this slice: human roles owner/admin/member/viewer, bot roles worker/reviewer/viewer, review cap, ticket fields including parent and child ids, ranked claim order, and the All/Important/Blocked/Assigned filters.

This slice adds owner role changes, bot-to-bot handoff with notes, owner reassignment of live work, child-ticket linking, backlog rank controls, an urgent filter, a compact owner dashboard, and a handoff-to-review automation that still respects the review cap.

Cross-bot review: a worker calls `submit_for_review`, which saves the handoff note, releases the worker, increments `reviewRound`, and assigns a different active bot whose ceiling includes `reviews:write`. The reviewer records test results, then approves or requests changes. Approval is stored with the linked PR head SHA and is cleared if that SHA changes. Reviewer approval can move the ticket to Done. Bots cannot mark Done themselves. Requested changes return the ticket to Ready for the original author. Merge approval stays a separate owner action. Firestore rules for `tickets/{t}/reviews` are in this PR and are not published until Dalton asks.

Screenshots: bots with `attachments:write` POST PNG/JPEG/WebP bytes to `/tickets/{id}/attachments`. The server sniffs the content, rejects SVG/HTML and oversized files, and stores the object on the server-only `teamPrivate/` path. Reads go through the bot or owner API. Existing deny-by-default Storage rules already cover that path, so this slice does not change `storage.rules`. Account deletion removes the workspace prefix.

Each bot record stores `avatarShape` and `avatarColor`. Defaults: Nori circle/blue, Ad cloud/orange, Ian rounded square/green, Crabby star/red. Ticket cards, ticket detail, and the ticket activity feed show the assignee chip from `assigneeBotId` or `assigneeHumanUid`. Unassigned tickets show a neutral Unassigned chip. Ticket create includes a Description field.

Owner activity: `listActivity` is owner-only. It returns audit events in time order and drops personal tickets and DMs. The ticket detail sheet shows that history. `/team` refreshes while the page is visible. Submit-for-review notifications say the bot submitted the ticket for review, and review requested/result events notify the owner. Push links use `TEAM_APP_URL` (default `https://clingnote.netlify.app`) plus `/team`. Delivery stays off unless `TEAM_NOTIFY_SEND=1`.

Board moves are owner-only. Dragging a Ready or Backlog ticket into In Progress starts it on the preassigned bot, or on an idle bot in the least-loaded account, through the claim transaction. If every bot is busy, the ticket returns to Ready flagged `Next up, all bots busy` and a wake event is not required until a bot is free. A successful start writes a bot wake event to the outbox.

Account deletion: deleting the owner archives the workspace, releases bot claims, deletes bot keys, removes private screenshots, and anonymizes the owner membership and activity. Deleting a member disables and anonymizes that membership and their activity, and leaves the workspace in place.

Owner Home: `ownerHome` is owner-only. Home keeps the day picker, lock card, progress, and today's tasks, and adds each bot's ticket and status, reviews and test results, screenshots, PRs, and activity. Non-owner Home stays unchanged.

Tickets are not GitHub-only. A ticket never requires a repo or PR. Every ticket has `category` `personal` or `work` (bot tickets default to `work`). An optional free-text `notes` field is allowed. Review approval is bound to the submission round; a linked PR additionally binds approval to that PR's head SHA.

## Tests

```
npm run typecheck:team
npm run test:team
```

Tests use the Firestore emulator and a `demo-*` project only. They do not publish rules or touch a live Firebase project.
