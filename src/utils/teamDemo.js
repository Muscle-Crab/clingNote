// Fixture board for local screenshots and the development mock route. Never used against production data.
export const TEAM_DEMO = {
  workspace: { id: 'demo', name: 'Team', reviewCount: 1, reviewWipLimit: 3, status: 'active', settings: { mergeApproval: false }, pilot: { bots: ['Nori', 'Ad', 'Ian', 'Crabby'], repository: '' }, accountLabels: [{ id: 'acct-label-1', label: 'Account 1' }, { id: 'acct-label-2', label: 'Account 2' }, { id: 'acct-label-3', label: 'Account 3' }], trustedAccounts: [{ accountId: 'acct-label-1' }], trustedAccountLimit: 5 },
  me: { id: 'owner', role: 'owner', displayName: 'Dalton', type: 'human' },
  members: [
    { id: 'owner', type: 'human', displayName: 'Dalton', role: 'owner', icon: null },
    { id: 'bot_nori', type: 'bot', displayName: 'Nori', verifiedName: 'Nori', icon: null, role: 'worker', accountId: 'acct-label-1', accountLabel: 'Account 1', avatarShape: 'circle', avatarColor: 'blue' },
    { id: 'bot_ad', type: 'bot', displayName: 'Ad', verifiedName: 'Ad', icon: null, role: 'reviewer', accountId: 'acct-label-2', accountLabel: 'Account 2', avatarShape: 'cloud', avatarColor: 'orange' },
    { id: 'bot_ian', type: 'bot', displayName: 'Ian', verifiedName: 'Ian', icon: null, role: 'worker', accountId: 'acct-label-3', accountLabel: 'Account 3', avatarShape: 'rounded-square', avatarColor: 'green' },
    { id: 'bot_crabby', type: 'bot', displayName: 'Crabby', verifiedName: 'Crabby', icon: '🦀', role: 'worker', accountId: 'acct-label-1', accountLabel: 'Account 1', avatarShape: 'star', avatarColor: 'red', scopesCeiling: ['work', 'review'], wakeUrl: 'https://bots.example/crabby/wake' },
  ],
  bots: [
    { id: 'bot_nori', state: 'idle', paused: false, activeTicketId: null, accountId: 'acct-label-1' },
    { id: 'bot_ad', state: 'idle', paused: false, activeTicketId: null, accountId: 'acct-label-2' },
    { id: 'bot_ian', state: 'idle', paused: false, activeTicketId: null, accountId: 'acct-label-3' },
    { id: 'bot_crabby', state: 'working', paused: false, activeTicketId: 't3', accountId: 'acct-label-1' },
  ],
  tickets: [
    { id: 't1', key: 'CN-1', title: 'Rank the backlog', description: 'Keep Ready ordered by priority.', goal: 'Keep Ready ordered by priority.', status: 'backlog', priority: 'low', blocked: false, important: false, assigneeBotId: null, acceptanceCriteria: ['Owner can drag rank'], outOfScope: 'Sprints', stopIf: 'Need a ranking rule', project: '', repo: '' },
    { id: 't2', key: 'CN-2', title: 'Claim next Ready ticket', description: 'Idle bots pick the highest priority Ready ticket.', goal: 'Idle bots pick the highest priority Ready ticket.', status: 'ready', priority: 'urgent', blocked: false, important: true, assigneeBotId: 'bot_nori', acceptanceCriteria: ['One ticket per bot'], outOfScope: 'GitHub merge', stopIf: 'Lease logic fails', project: 'ClingNote', projectLinks: [{ kind: 'repo', url: 'https://github.com/Muscle-Crab/clingNote' }], repo: 'https://github.com/Muscle-Crab/clingNote' },
    { id: 't3', key: 'CN-3', title: 'Mobile Team board', description: 'Dalton can run the board from his phone.', goal: 'Dalton can run the board from his phone.', status: 'in_progress', priority: 'high', blocked: false, important: true, assigneeBotId: 'bot_crabby', acceptanceCriteria: ['Works at 390px'], outOfScope: 'iPhone Screen Time lock', stopIf: 'Need a new home-screen block', project: 'ClingNote', repo: '' },
    { id: 't4', key: 'CN-4', title: 'Review storage rules', description: 'Confirm Phase 0 storage rules before publish.', goal: 'Confirm Phase 0 storage rules before publish.', status: 'in_review', priority: 'high', blocked: false, important: false, assigneeBotId: 'bot_ad', acceptanceCriteria: ['Owner approval recorded'], outOfScope: 'Publishing rules', stopIf: 'Live rules differ', project: 'Docs', projectLinks: [{ kind: 'doc', url: 'https://docs.example/storage' }], repo: '' },
    { id: 't5', key: 'CN-5', title: 'Pilot notes', description: 'Write the Crabby pilot checklist.', goal: 'Write the Crabby pilot checklist.', status: 'done', priority: 'normal', blocked: false, important: false, assigneeBotId: 'bot_ian', acceptanceCriteria: ['Checklist stored'], outOfScope: 'Final repo choice', stopIf: '', project: '', repo: '' },
    { id: 't6', key: 'CN-6', title: 'App Store listing', description: 'Update the public listing copy.', goal: 'Update the public listing copy.', status: 'ready', priority: 'normal', blocked: false, important: false, assigneeHumanUid: 'owner', acceptanceCriteria: ['Listing copy stored'], outOfScope: '', stopIf: '', project: 'iOS app', projectLinks: [{ kind: 'app_store', url: 'https://apps.apple.com/app/id000000000' }], repo: '' },
  ],
  dashboard: { open: 5, review: 1, blocked: 0, working: 1 },
};
