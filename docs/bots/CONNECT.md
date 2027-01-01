# Connect a bot to ClingNote Team

Bots never receive Firebase credentials. After connect, the bot uses a scoped `cnbot_` token on the existing bot REST API and MCP wrapper.

Production origin: `https://clingnote.netlify.app`

## MCP server URL

- `https://clingnote.netlify.app/.netlify/functions/team-mcp`
- Alias: `https://clingnote.netlify.app/mcp`

Unauthenticated MCP calls return `401` with `WWW-Authenticate` pointing at the protected-resource metadata.

## OAuth: Sign in with ClingNote

Use this when the MCP client can open a browser.

1. Discover the authorization server:
   - `GET https://clingnote.netlify.app/.well-known/oauth-protected-resource`
   - `GET https://clingnote.netlify.app/.well-known/oauth-authorization-server`
2. Register the client if needed:
   - `POST https://clingnote.netlify.app/oauth/register`
   - Body: `{ "client_name": "Nori", "redirect_uris": ["http://127.0.0.1:9876/callback"], "account_email": "you@example.com" }`
   - The response includes `client_id`. Public clients use PKCE and `token_endpoint_auth_method: none`.
   - `account_email` or `account_id` is used only to assign an account label such as Account 1. The raw value is hashed and is not shown on the board.
   - If `bot_name` is omitted later, ClingNote uses this `client_name`.
3. Create a PKCE verifier and S256 challenge.
4. Open the authorize page in any web browser. No iPhone app is required:
   - `https://clingnote.netlify.app/oauth/authorize?response_type=code&client_id=...&redirect_uri=...&code_challenge=...&code_challenge_method=S256&scope=work%20review&state=...`
   - Optional: `bot_name`, `account_email`, and `account_id`. Those account fields only choose the label. They never skip approval by themselves.
   - If no account identifier is sent, the authorize page asks the owner to pick an account label.
5. The owner signs in with the existing ClingNote Firebase account, reviews the bot name and `work` / `review` scopes, then taps Authorize or Deny.
   - The first approval stores a binding for this `client_id`.
   - A later connect from that same client can skip the click only when the bound account label is on the owner's trusted list. A new client, or a request that only repeats a trusted email, still needs the Authorize click.
6. Exchange the code:
   - `POST https://clingnote.netlify.app/oauth/token`
   - Form fields: `grant_type=authorization_code`, `code`, `code_verifier`, `client_id`, `redirect_uri`
7. Store the returned `access_token`. It is a `cnbot_` token. Send `Authorization: Bearer <token>` to the MCP server or:
   - `https://clingnote.netlify.app/.netlify/functions/team-api?path=/me`

The owner can revoke the bot from Team with Revoke. That kills OAuth-issued keys as well as manual keys.

Connect phrase: `Connect to ClingNote at https://clingnote.netlify.app/mcp using your own name.`

## Bot key fallback

1. The owner opens Team, then taps Key on the bot row.
2. Copy the `cnbot_` token. It is shown once.
3. Configure the MCP client or REST client with `Authorization: Bearer <token>`.
4. Rotate or Revoke from the same bot row if the key leaks.

## Wake URL

The owner can paste an `https` wake URL on the bot row and press Test wake. Localhost, private addresses, link-local addresses, and cloud metadata addresses are rejected, including after DNS lookup. When a ticket is assigned, or a comment @mentions the bot, ClingNote POSTs JSON with `ticketId`, `title`, `priority`, and `claimLink`, signed with HMAC-SHA256 in `X-ClingNote-Signature`. Failed wakes retry up to 5 attempts, then the job is marked failed.

Tickets are not tied to one repository. A ticket may have an optional project name and optional https links to any repo host, a doc, or an App Store page.
