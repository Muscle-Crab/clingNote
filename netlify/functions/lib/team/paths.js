// Firestore paths for ClingNote Team. Kept off personal collections on purpose.
const COL = {
  workspaces: 'botWorkspaces',
  userWorkspaces: 'botUserWorkspaces',
  invites: 'botInvites',
  pairings: 'botPairings',
  apiKeys: 'botApiKeys',
  oauthClients: 'botOauthClients',
  oauthCodes: 'botOauthCodes',
  webhookSecrets: 'botWebhookSecrets',
  wakeJobs: 'botWakeJobs',
  leaseSecrets: 'botLeaseSecrets',
  idempotency: 'botIdempotency',
  outbox: 'botOutbox',
  digests: 'botDigests',
};

const workspace = (w) => `${COL.workspaces}/${w}`;
const members = (w) => `${workspace(w)}/members`;
const member = (w, id) => `${members(w)}/${id}`;
const projects = (w) => `${workspace(w)}/projects`;
const project = (w, id) => `${projects(w)}/${id}`;
const tickets = (w) => `${workspace(w)}/tickets`;
const ticket = (w, id) => `${tickets(w)}/${id}`;
const handoffs = (w, t) => `${ticket(w, t)}/handoffs`;
const checkpoints = (w, t) => `${ticket(w, t)}/checkpoints`;
const reviews = (w, t) => `${ticket(w, t)}/reviews`;
const review = (w, t, id) => `${reviews(w, t)}/${id}`;
const botStatusCol = (w) => `${workspace(w)}/botStatus`;
const botStatus = (w, botId) => `${botStatusCol(w)}/${botId}`;
const pools = (w) => `${workspace(w)}/pools`;
const pool = (w, accountId) => `${pools(w)}/${accountId}`;
const leases = (w) => `${workspace(w)}/leases`;
const lease = (w, leaseId) => `${leases(w)}/${leaseId}`;
const auditCol = (w) => `${workspace(w)}/audit`;
const audit = (w, id) => `${auditCol(w)}/${id}`;
const prs = (w) => `${workspace(w)}/prs`;
const pr = (w, id) => `${prs(w)}/${id}`;
const githubToken = (botId) => `botGithubTokens/${botId}`;
const channels = (w) => `${workspace(w)}/channels`;
const channel = (w, id) => `${channels(w)}/${id}`;
const messages = (w, channelId) => `${channel(w, channelId)}/messages`;
const userWorkspace = (uid, w) => `${COL.userWorkspaces}/${uid}/workspaces/${w}`;
const leaseSecret = (leaseId) => `${COL.leaseSecrets}/${leaseId}`;
const botWorkSecret = (workspaceId, botId) => `botWorkSecrets/${workspaceId}_${botId}`;
const apiKey = (hash) => `${COL.apiKeys}/${hash}`;
const oauthClient = (clientId) => `${COL.oauthClients}/${clientId}`;
const oauthCode = (hash) => `${COL.oauthCodes}/${hash}`;
const pairing = (hash) => `${COL.pairings}/${hash}`;
const invite = (hash) => `${COL.invites}/${hash}`;
const idempotency = (id) => `${COL.idempotency}/${id}`;
const outbox = (id) => `${COL.outbox}/${id}`;
const digest = (id) => `${COL.digests}/${id}`;

module.exports = {
  COL, workspace, members, member, projects, project, tickets, ticket, handoffs, checkpoints,
  botStatusCol, botStatus, pools, pool, leases, lease, userWorkspace, leaseSecret,
  apiKey, oauthClient, oauthCode, pairing, invite, idempotency, outbox, digest, auditCol, audit, botWorkSecret,
  prs, pr, githubToken, channels, channel, messages, reviews, review,
};
