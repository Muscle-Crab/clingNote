// Apply or lift the must-do app lock from Team status. Bot sessions never call this.
import { teamApi } from '@/composables/useTeam';
import { clingLock, lockAvailable } from '@/native/clingNative';

const LABEL = 'ClingNote must-do';

export async function syncMustDoLock() {
  if (!lockAvailable()) return { locked: false };
  try {
    const session = await teamApi('session');
    const ws = (session.workspaces || [])[0];
    if (!ws) return { locked: false };
    const status = await teamApi('taskLockStatus', { workspaceId: ws.id || ws.workspaceId });
    const native = await clingLock.status();
    if (status.locked) {
      if (native && native.locked && native.label && native.label !== LABEL) return status;
      const untilMs = Date.now() + 12 * 3600 * 1000;
      await clingLock.startLock(untilMs, LABEL);
    } else if (native && native.locked && (!native.label || native.label === LABEL)) {
      await clingLock.stopLock();
    }
    return status;
  } catch (e) {
    return { locked: false, error: String((e && e.message) || e) };
  }
}

export async function liftMustDoLock() {
  const status = await syncMustDoLock();
  if (status && (status.openMustDos || []).length) return status;
  return status;
}

export async function bumpLockSelectionBeforeSave() {
  const { auth } = await import('@/firebaseConfig');
  if (!auth.currentUser) return { ok: true, skipped: true };
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const session = await teamApi('session');
      const ws = (session.workspaces || [])[0];
      if (!ws) return { ok: true, skipped: true };
      await teamApi('noteLockAppsChanged', { workspaceId: ws.id || ws.workspaceId });
      return { ok: true };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
