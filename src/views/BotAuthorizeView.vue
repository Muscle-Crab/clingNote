<template>
  <div class="oa" data-test="oauth-authorize">
    <div class="oa-card">
      <h1>Let {{ clientName || 'this bot' }} join your ClingNote board?</h1>
      <p v-if="error" class="oa-err" data-test="oauth-error">{{ error }}</p>
      <p v-if="done" class="oa-done" data-test="oauth-connected">Connected, you can close this.</p>
      <div v-else class="oa-acts">
        <button type="button" class="oa-btn" data-test="oauth-authorize-btn" :disabled="busy || !ready" @click="approve">Approve</button>
        <button type="button" class="oa-deny" data-test="oauth-deny-btn" :disabled="busy || !ready" @click="deny">Deny</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { auth } from '@/firebaseConfig';
import { fnUrl } from '@/config/api';

const route = useRoute();
const busy = ref(false);
const ready = ref(false);
const done = ref(false);
const error = ref('');
const clientName = ref('');

const payload = () => ({
  client_id: route.query.client_id,
  redirect_uri: route.query.redirect_uri,
  response_type: route.query.response_type || 'code',
  scope: route.query.scope || 'work review',
  state: route.query.state || '',
  code_challenge: route.query.code_challenge,
  code_challenge_method: route.query.code_challenge_method || 'S256',
});

const oauthApi = async (op, body) => {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required');
  const token = await user.getIdToken();
  const r = await fetch(`${fnUrl('team-oauth')}?op=${op}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Authorization failed');
  return data;
};

const finish = (redirectTo) => {
  done.value = true;
  if (redirectTo) setTimeout(() => { window.location.assign(redirectTo); }, 1200);
};

const approve = async () => {
  busy.value = true;
  error.value = '';
  try {
    const result = await oauthApi('approve', payload());
    finish(result.redirectTo);
  } catch (e) { error.value = e.message; }
  finally { busy.value = false; }
};

const deny = async () => {
  busy.value = true;
  error.value = '';
  try {
    const result = await oauthApi('deny', payload());
    if (result.redirectTo) window.location.assign(result.redirectTo);
    else error.value = 'Denied';
  } catch (e) { error.value = e.message; }
  finally { busy.value = false; }
};

onMounted(async () => {
  if (route.path === '/__mock/oauth-authorize') {
    clientName.value = 'Nori';
    ready.value = true;
    return;
  }
  try {
    const preview = await oauthApi('preview', payload());
    clientName.value = preview.clientName || preview.botName || '';
    if (preview.autoApproved && preview.redirectTo) {
      finish(preview.redirectTo);
      return;
    }
    ready.value = true;
  } catch (e) { error.value = e.message; }
});
</script>

<style scoped>
.oa { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px 16px; background: #070D1C; color: #E6E9EF; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
.oa-card { width: min(420px, 100%); background: #0A1226; border: 1px solid #16223F; border-radius: 16px; padding: 20px 16px; display: flex; flex-direction: column; gap: 10px; }
h1 { margin: 0; font-size: 22px; }
.oa-acts { display: flex; gap: 8px; margin-top: 6px; }
.oa-btn, .oa-deny { flex: 1; border: 0; border-radius: 10px; min-height: 44px; font-weight: 700; cursor: pointer; }
.oa-btn { background: #3D6FD8; color: #fff; }
.oa-deny { background: #19224A; color: #E6E9EF; }
.oa-err { color: #F87171; font-size: 13px; margin: 0; }
.oa-done { color: #86EFAC; font-size: 15px; font-weight: 700; margin: 0; }
</style>
