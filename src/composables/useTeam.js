import { auth } from '@/firebaseConfig';
import { fnUrl } from '@/config/api';

export const teamApi = async (action, payload = {}) => {
  const user = auth.currentUser;
  if (!user) throw Object.assign(new Error('Sign in required'), { status: 401 });
  const token = await user.getIdToken();
  const r = await fetch(fnUrl('team'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, action }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Team request failed'), { status: r.status, code: data.code });
  return data;
};
