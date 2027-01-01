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
  bots: ['Crabby'],
  botId: 'bot_crabby',
  botName: 'Crabby',
  accountId: 'acct-grok-1',
  repository: 'Muscle-Crab/clingNote',
};

// Dalton's developer bots. Seeded only when the owner asks; Crabby stays the pilot.
const DEV_BOTS = [
  { botId: 'bot_nori', displayName: 'Nori', icon: '🌿', accountId: 'acct-grok-2', preset: 'work+review' },
  { botId: 'bot_ad', displayName: 'Ad', icon: '🅰️', accountId: 'acct-grok-3', preset: 'work+review' },
  { botId: 'bot_ian', displayName: 'Ian', icon: '🧭', accountId: 'acct-grok-4', preset: 'work+review' },
];

const pilotRepository = (override) => {
  const value = override || process.env.TEAM_PILOT_REPO || PILOT.repository;
  return String(value || PILOT.repository);
};

module.exports = { DEFAULTS, PRIORITY_RANK, PILOT, DEV_BOTS, pilotRepository };
