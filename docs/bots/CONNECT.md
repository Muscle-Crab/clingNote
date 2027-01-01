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
   - Body: `{ "client_name": "Nori", "redirect_uris": ["http://127.0.0.1:9876/callback"] }`
   - The response includes `client_id`. Public clients use PKCE and `token_endpoint_auth_method: none`.
3. Create a PKCE verifier and S256 challenge.
4. Open the authorize page in any web browser. No iPhone app is required:
   - `https://clingnote.netlify.app/oauth/authorize?response_type=code&client_id=...&redirect_uri=...&code_challenge=...&code_challenge_method=S256&scope=work%20review&state=...`
   - Optional: `bot_name` and `account_id`. If `account_id` is on the owner's trusted list, the server skips the approval click after the owner signs in.
5. The owner signs in with the existing ClingNote Firebase account, reviews the bot name and `work` / `review` scopes, then taps Authorize or Deny.
6. Exchange the code:
   - `POST https://clingnote.netlify.app/oauth/token`
   - Form fields: `grant_type=authorization_code`, `code`, `code_verifier`, `client_id`, `redirect_uri`
7. Store the returned `access_token`. It is a `cnbot_` token. Send `Authorization: Bearer <token>` to the MCP server or:
   - `https://clingnote.netlify.app/.netlify/functions/team-api?path=/me`

The owner can revoke the bot from Team with Revoke. That kills OAuth-issued keys as well as manual keys.

## Bot key fallback

1. The owner opens Team, then taps Key on the bot row.
2. Copy the `cnbot_` token. It is shown once.
3. Configure the MCP client or REST client with `Authorization: Bearer <token>`.
4. Rotate or Revoke from the same bot row if the key leaks.

## Wake URL

The owner can paste a wake URL on the bot row and press Test wake. When a ticket is assigned, ClingNote POSTs JSON with `ticketId`, `title`, `priority`, and `claimLink`, signed with HMAC-SHA256 in `X-ClingNote-Signature`.
