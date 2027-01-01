// MCP JSON-RPC wrapper over the bot REST handlers.
const botApi = require('./botApi');

const TOOLS = [
  { name: 'get_me', description: 'Return this bot identity, scopes, and live status.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_current_ticket', description: 'Read the ticket this bot currently holds, plus the latest handoff note.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_tickets', description: 'List workspace tickets. Optional status or important filter.', inputSchema: { type: 'object', properties: { status: { type: 'string' }, important: { type: 'boolean' } } } },
  { name: 'get_ticket', description: 'Read one ticket and its handoff notes.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' } }, required: ['ticketId'] } },
  { name: 'list_team_members', description: 'List active workspace members, roles, and current work or review assignment.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_reviews', description: 'List tickets assigned to this bot for review.', inputSchema: { type: 'object', properties: {} } },
  { name: 'claim_next', description: 'Claim the next eligible Ready ticket.', inputSchema: { type: 'object', properties: { idempotencyKey: { type: 'string' } }, required: ['idempotencyKey'] } },
  { name: 'claim_ticket', description: 'Claim one Ready ticket by id.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, idempotencyKey: { type: 'string' } }, required: ['ticketId', 'idempotencyKey'] } },
  { name: 'heartbeat', description: 'Renew the current lease.', inputSchema: { type: 'object', properties: { leaseId: { type: 'string' }, attempt: { type: 'number' }, fencingToken: { type: 'string' } }, required: ['leaseId', 'attempt', 'fencingToken'] } },
  { name: 'handoff', description: 'Hand work to another bot, or submit for review when no target bot is set.', inputSchema: { type: 'object', properties: { leaseId: { type: 'string' }, attempt: { type: 'number' }, fencingToken: { type: 'string' }, idempotencyKey: { type: 'string' }, done: { type: 'string' }, next: { type: 'string' }, blockers: { type: 'string' }, toBotId: { type: 'string' }, reviewerBotId: { type: 'string' } }, required: ['leaseId', 'attempt', 'fencingToken', 'idempotencyKey', 'done', 'next'] } },
  { name: 'submit_for_review', description: 'Save the handoff note, release the worker, and assign a different reviewer bot.', inputSchema: { type: 'object', properties: { leaseId: { type: 'string' }, attempt: { type: 'number' }, fencingToken: { type: 'string' }, idempotencyKey: { type: 'string' }, done: { type: 'string' }, next: { type: 'string' }, blockers: { type: 'string' }, reviewerBotId: { type: 'string' } }, required: ['leaseId', 'attempt', 'fencingToken', 'idempotencyKey', 'done', 'next'] } },
  { name: 'record_test_results', description: 'Assigned reviewer records test results for the current review round.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, summary: { type: 'string' }, passed: { type: 'boolean' } }, required: ['ticketId', 'summary'] } },
  { name: 'approve_review', description: 'Assigned reviewer approves after recording passing tests. Does not merge.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' } }, required: ['ticketId'] } },
  { name: 'request_review_changes', description: 'Assigned reviewer sends the ticket back to the original author.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, note: { type: 'string' } }, required: ['ticketId'] } },
  { name: 'update_ticket', description: 'Update the claimed ticket fields. Use submit_for_review when the work is ready.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, leaseId: { type: 'string' }, attempt: { type: 'number' }, fencingToken: { type: 'string' }, patch: { type: 'object' } }, required: ['ticketId', 'leaseId', 'attempt', 'fencingToken', 'patch'] } },
  { name: 'create_ticket', description: 'Create a backlog or Ready ticket.', inputSchema: { type: 'object', properties: { fields: { type: 'object' } }, required: ['fields'] } },
  { name: 'flag_stuck', description: 'Flag Dalton that this ticket is stuck.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, reason: { type: 'string' } }, required: ['ticketId', 'reason'] } },
  { name: 'post_comment', description: 'Post a comment on a ticket channel.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, text: { type: 'string' } }, required: ['ticketId', 'text'] } },
  { name: 'list_comments', description: 'List comments on a ticket channel.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' } }, required: ['ticketId'] } },
  { name: 'link_pr', description: 'Link a GitHub pull request to a ticket.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, repo: { type: 'string' }, number: { type: 'number' }, title: { type: 'string' }, headSha: { type: 'string' } }, required: ['ticketId', 'repo', 'number'] } },
  { name: 'attach_screenshot', description: 'Upload a PNG, JPEG, or WebP screenshot to a ticket.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, contentBase64: { type: 'string' }, contentType: { type: 'string' }, name: { type: 'string' } }, required: ['ticketId', 'contentBase64'] } },
  { name: 'get_attachment', description: 'Read a ticket screenshot as base64 image content.', inputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, attachmentId: { type: 'string' } }, required: ['ticketId', 'attachmentId'] } },
];

const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function callTool(db, auth, name, args = {}, nowMs = Date.now()) {
  if (name === 'get_me') return botApi.route(db, auth, { method: 'GET', path: '/me', nowMs, headers: {} });
  if (name === 'get_current_ticket') return botApi.route(db, auth, { method: 'GET', path: '/me/current-ticket', nowMs, headers: {} });
  if (name === 'list_tickets') return botApi.route(db, auth, { method: 'GET', path: '/tickets', query: args, nowMs, headers: {} });
  if (name === 'get_ticket') return botApi.route(db, auth, { method: 'GET', path: `/tickets/${args.ticketId}`, nowMs, headers: {} });
  if (name === 'list_team_members') return botApi.route(db, auth, { method: 'GET', path: '/members', nowMs, headers: {} });
  if (name === 'list_reviews') return botApi.route(db, auth, { method: 'GET', path: '/reviews', nowMs, headers: {} });
  if (name === 'claim_next') return botApi.route(db, auth, { method: 'POST', path: '/tickets/claim-next', body: args, nowMs, headers: { 'idempotency-key': args.idempotencyKey } });
  if (name === 'claim_ticket') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/claim`, body: args, nowMs, headers: { 'idempotency-key': args.idempotencyKey } });
  if (name === 'heartbeat') return botApi.route(db, auth, { method: 'POST', path: '/heartbeat', body: args, nowMs, headers: {} });
  if (name === 'handoff') return botApi.route(db, auth, { method: 'POST', path: '/handoff', body: { ...args, handoff: { done: args.done, next: args.next, blockers: args.blockers || '', toBotId: args.toBotId, reviewerBotId: args.reviewerBotId } }, nowMs, headers: { 'idempotency-key': args.idempotencyKey } });
  if (name === 'submit_for_review') return botApi.route(db, auth, { method: 'POST', path: '/submit-for-review', body: { ...args, handoff: { done: args.done, next: args.next, blockers: args.blockers || '', reviewerBotId: args.reviewerBotId } }, nowMs, headers: { 'idempotency-key': args.idempotencyKey } });
  if (name === 'record_test_results') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/review/tests`, body: args, nowMs, headers: {} });
  if (name === 'approve_review') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/review/approve`, body: args, nowMs, headers: {} });
  if (name === 'request_review_changes') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/review/changes`, body: args, nowMs, headers: {} });
  if (name === 'update_ticket') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}`, body: args, nowMs, headers: {} });
  if (name === 'create_ticket') return botApi.route(db, auth, { method: 'POST', path: '/tickets', body: args, nowMs, headers: {} });
  if (name === 'flag_stuck') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/stuck`, body: args, nowMs, headers: {} });
  if (name === 'post_comment') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/comments`, body: args, nowMs, headers: {} });
  if (name === 'list_comments') return botApi.route(db, auth, { method: 'GET', path: `/tickets/${args.ticketId}/comments`, nowMs, headers: {} });
  if (name === 'link_pr') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/pr`, body: args, nowMs, headers: {} });
  if (name === 'attach_screenshot') return botApi.route(db, auth, { method: 'POST', path: `/tickets/${args.ticketId}/attachments`, body: args, nowMs, headers: {} });
  if (name === 'get_attachment') return botApi.route(db, auth, { method: 'GET', path: `/tickets/${args.ticketId}/attachments/${args.attachmentId}`, nowMs, headers: {} });
  throw Object.assign(new Error('Unknown tool'), { status: 404, code: 'UNKNOWN_TOOL' });
}

async function handleRpc(db, auth, message, nowMs = Date.now()) {
  const id = message && message.id != null ? message.id : null;
  const method = message && message.method;
  if (method === 'initialize') {
    return rpcResult(id, { protocolVersion: '2024-11-05', serverInfo: { name: 'clingnote-team', version: '1.0.0' }, capabilities: { tools: {} } });
  }
  if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });
  if (method === 'notifications/initialized') return null;
  if (method === 'tools/call') {
    const name = message.params && message.params.name;
    const args = (message.params && message.params.arguments) || {};
    try {
      const result = await callTool(db, auth, name, args, nowMs);
      return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(result) }] });
    } catch (e) {
      return rpcResult(id, { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: e.message, code: e.code || 'ERROR' }) }] });
    }
  }
  return rpcError(id, -32601, 'Method not found');
}

module.exports = { TOOLS, handleRpc, callTool };
