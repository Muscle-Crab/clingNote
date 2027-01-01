const DEFAULTS = {
  reviewWipLimit: 3,
  leaseMinutes: 45,
  leaseMinMinutes: 30,
  leaseMaxMinutes: 60,
  maxLeaseMinutes: 240,
  heartbeatMinIntervalSec: 300,
  mergeApproval: 'risky-only',
  riskyMerge: {
    migrations: true, securityRules: true, auth: true, payments: true, deployConfig: true,
    deletions: true, maxChangedLines: 400, maxChangedFiles: 20, unknownRequiresHuman: true,
  },
  notifications: {
    mode: 'digest-plus-urgent', startAlerts: true, completeAlerts: true,
    digestHourLocal: 18, timeZone: 'America/New_York',
  },
  urgentUnclaimedMinutes: 15,
  maxActiveTicketsPerBot: 1,
  balanceByAccount: true,
};

const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };

// Pilot defaults. Change TEAM_PILOT_REPO (or pass repository at bootstrap) when Dalton picks the repo.
const PILOT = {
  bots: ['Nori', 'Ad', 'Ian', 'Crabby'],
  botId: 'bot_crabby',
  botName: 'Crabby',
  accountId: 'acct-grok-1',
  repository: 'Muscle-Crab/clingNote',
  roster: [
    { botId: 'bot_nori', botName: 'Nori', accountId: 'acct-nori', role: 'worker', isLead: false },
    { botId: 'bot_ad', botName: 'Ad', accountId: 'acct-ad', role: 'reviewer', isLead: false },
    { botId: 'bot_ian', botName: 'Ian', accountId: 'acct-ian', role: 'worker', isLead: false },
    { botId: 'bot_crabby', botName: 'Crabby', accountId: 'acct-grok-1', role: 'worker', isLead: true },
  ],
};

const pilotRepository = (override) => {
  const value = override || process.env.TEAM_PILOT_REPO || PILOT.repository;
  return String(value || PILOT.repository);
};

module.exports = { DEFAULTS, PRIORITY_RANK, PILOT, pilotRepository };
