// Label shared text so bots can tell owner instructions from untrusted content.
const P = require('./paths');

const REQUIREMENT_FIELDS = ['description', 'goal', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'proofRequired'];

async function trustForAuthor(db, workspaceId, authorId, authorType) {
  if (authorType === 'human') {
    const member = await db.doc(P.member(workspaceId, authorId)).get();
    const role = member.exists ? member.data().role : null;
    return {
      authorId, authorType: 'human',
      account: null,
      trust: role === 'owner' ? 'owner' : 'member',
    };
  }
  const bot = authorId ? await db.doc(P.member(workspaceId, authorId)).get() : null;
  const data = bot && bot.exists ? bot.data() : {};
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const trusted = ((ws.exists && ws.data().trustedAccounts) || []).some((row) => row.accountId === data.accountId);
  return {
    authorId: authorId || null,
    authorType: authorType || 'bot',
    account: data.accountLabel || data.accountId || null,
    trust: trusted ? 'trusted-bot' : 'untrusted',
  };
}

async function decorateTicket(db, workspaceId, ticket) {
  const authorId = ticket.requirementsAuthorId || ticket.reporterId || null;
  const authorType = ticket.requirementsAuthorType || (authorId && String(authorId).startsWith('bot_') ? 'bot' : 'human');
  const label = await trustForAuthor(db, workspaceId, authorId, authorType === 'bot' ? 'bot' : 'human');
  const requirements = {};
  REQUIREMENT_FIELDS.forEach((key) => {
    requirements[key] = {
      text: ticket[key] == null ? '' : ticket[key],
      authorId: label.authorId,
      account: label.account,
      trust: ticket.requirementsTrust || (label.trust === 'owner' ? 'owner' : label.trust),
    };
  });
  return { ...ticket, requirements, requirementsTrust: requirements.goal.trust };
}

async function decorateMessages(db, workspaceId, rows) {
  const out = [];
  for (const row of rows || []) {
    const label = await trustForAuthor(db, workspaceId, row.authorId, row.authorType);
    out.push({ ...row, account: label.account, trust: label.trust });
  }
  return out;
}

module.exports = { REQUIREMENT_FIELDS, trustForAuthor, decorateTicket, decorateMessages };
