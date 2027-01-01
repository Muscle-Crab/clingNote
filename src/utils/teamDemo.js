// Fixture board for local screenshots and the development mock route. Never used against production data.
export const TEAM_DEMO = {
  workspace: { id: 'demo', name: 'Team', reviewCount: 1, reviewWipLimit: 3, status: 'active', pilot: { bots: ['Crabby'], repository: 'Muscle-Crab/clingNote' } },
  me: { id: 'owner', role: 'owner', displayName: 'Dalton', type: 'human' },
  members: [
    { id: 'owner', type: 'human', displayName: 'Dalton', role: 'owner', icon: null },
    { id: 'bot_crabby', type: 'bot', displayName: 'Crabby', verifiedName: 'Crabby', icon: '🦀', role: 'worker', accountId: 'acct-grok-1' },
  ],
  bots: [
    { id: 'bot_crabby', state: 'working', paused: false, activeTicketId: 't3', accountId: 'acct-grok-1' },
  ],
  tickets: [
    { id: 't1', key: 'CN-1', title: 'Rank the backlog', goal: 'Keep Ready ordered by priority.', status: 'backlog', priority: 'low', blocked: false, important: false, assigneeBotId: null, acceptanceCriteria: ['Owner can drag rank'], outOfScope: 'Sprints', stopIf: 'Need a ranking rule', repo: 'Muscle-Crab/clingNote' },
    { id: 't2', key: 'CN-2', title: 'Claim next Ready ticket', goal: 'Idle bots pick the highest priority Ready ticket.', status: 'ready', priority: 'urgent', blocked: false, important: true, assigneeBotId: null, acceptanceCriteria: ['One ticket per bot'], outOfScope: 'GitHub merge', stopIf: 'Lease logic fails', repo: 'Muscle-Crab/clingNote' },
    { id: 't3', key: 'CN-3', title: 'Mobile Team board', goal: 'Dalton can run the board from his phone.', status: 'in_progress', priority: 'high', blocked: false, important: true, assigneeBotId: 'bot_crabby', acceptanceCriteria: ['Works at 390px'], outOfScope: 'iPhone Screen Time lock', stopIf: 'Need a new home-screen block', repo: 'Muscle-Crab/clingNote' },
    { id: 't4', key: 'CN-4', title: 'Review storage rules', goal: 'Confirm Phase 0 storage rules before publish.', status: 'in_review', priority: 'high', blocked: false, important: false, assigneeBotId: 'bot_crabby', acceptanceCriteria: ['Owner approval recorded'], outOfScope: 'Publishing rules', stopIf: 'Live rules differ', repo: 'Muscle-Crab/clingNote' },
    { id: 't5', key: 'CN-5', title: 'Pilot notes', goal: 'Write the Crabby pilot checklist.', status: 'done', priority: 'normal', blocked: false, important: false, assigneeBotId: null, acceptanceCriteria: ['Checklist stored'], outOfScope: 'Final repo choice', stopIf: '', repo: 'Muscle-Crab/clingNote' },
    { id: 't6', key: 'CN-6', title: 'Confirm pilot repo', goal: 'Default is Muscle-Crab/clingNote until Dalton names another repo.', status: 'ready', priority: 'normal', blocked: false, important: false, assigneeBotId: null, acceptanceCriteria: ['Repo stored on the workspace'], outOfScope: '', stopIf: '', repo: 'Muscle-Crab/clingNote' },
  ],
  dashboard: { open: 5, review: 1, blocked: 0, working: 1 },
};
