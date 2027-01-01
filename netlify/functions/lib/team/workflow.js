const STATUSES = ['backlog', 'ready', 'in_progress', 'in_review', 'done', 'canceled'];
const BOARD = ['backlog', 'ready', 'in_progress', 'in_review', 'done'];

const ALLOWED = {
  backlog: ['ready', 'canceled'],
  ready: ['backlog', 'in_progress', 'canceled'],
  in_progress: ['ready', 'in_review', 'canceled'],
  in_review: ['in_progress', 'ready', 'done', 'canceled'],
  done: ['ready'],
  canceled: ['backlog'],
};

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

function assertStatus(status) {
  if (!STATUSES.includes(status)) throw err(400, 'BAD_STATUS', 'Unknown ticket status');
}

function canMove(from, to) {
  assertStatus(from); assertStatus(to);
  return (ALLOWED[from] || []).includes(to);
}

function assertMove(from, to) {
  if (!canMove(from, to)) throw err(409, 'BAD_TRANSITION', `Cannot move ${from} to ${to}`);
}

module.exports = { STATUSES, BOARD, ALLOWED, canMove, assertMove, assertStatus };
