<template>
  <div class="oa" data-test="oauth-authorize">
    <div class="oa-card">
      <p class="oa-kicker">Sign in with ClingNote</p>
      <h1>{{ botName || 'Grok Bot' }}</h1>
      <p class="oa-muted">This bot wants to join your Team with the scopes below. Its access cannot exceed yours.</p>
      <ul class="oa-scopes" data-test="oauth-scopes">
        <li v-for="scope in scopes" :key="scope">{{ scope }}</li>
      </ul>
      <p v-if="accountLabel && !needsAccountPicker" class="oa-muted" data-test="oauth-account-label">{{ accountLabel }}</p>
      <label v-if="needsAccountPicker" class="oa-pick">Account
        <select v-model="pickedAccountId" data-test="oauth-account-picker">
          <option disabled value="">Pick account</option>
          <option v-for="row in accountLabels" :key="row.id" :value="row.id">{{ row.label }}</option>
        </select>
      </label>
      <p v-if="error" class="oa-err" data-test="oauth-error">{{ error }}</p>
      <p v-if="done" class="oa-done" data-test="oauth-connected">Connected, you can close this.</p>
      <div v-else class="oa-acts">
        <button type="button" class="oa-btn" data-test="oauth-authorize-btn" :disabled="busy || !ready || (needsAccountPicker && !pickedAccountId)" @click="approve">Authorize</button>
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
const botName = ref('');
const scopes = ref(['work', 'review']);
const accountLabel = ref('');
const accountLabels = ref([]);
const needsAccountPicker = ref(false);
const pickedAccountId = ref('');

const payload = () => ({
  client_id: route.query.client_id,
  redirect_uri: route.query.redirect_uri,
  response_type: route.query.response_type || 'code',
  scope: route.query.scope || 'work review',
  state: route.query.state || '',
  code_challenge: route.query.code_challenge,
  code_challenge_method: route.query.code_challenge_method || 'S256',
  bot_name: route.query.bot_name || '',
  account_id: route.query.account_id || '',
  account_email: route.query.account_email || '',
  picked_account_id: pickedAccountId.value || '',
  account_label: (accountLabels.value.find((row) => row.id === pickedAccountId.value) || {}).label || '',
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
    botName.value = 'Nori';
    scopes.value = ['work', 'review'];
    needsAccountPicker.value = true;
    accountLabels.value = [
      { id: 'acct-label-1', label: 'Account 1' },
      { id: 'acct-label-2', label: 'Account 2' },
      { id: 'acct-label-3', label: 'Account 3' },
    ];
    ready.value = true;
    return;
  }
  try {
    const preview = await oauthApi('preview', payload());
    botName.value = preview.botName;
    scopes.value = preview.scopes || ['work', 'review'];
    accountLabel.value = preview.accountLabel || '';
    accountLabels.value = preview.accountLabels || [];
    needsAccountPicker.value = !!preview.needsAccountPicker;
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
.oa-kicker { margin: 0; color: #8FA8FF; font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
h1 { margin: 0; font-size: 22px; }
.oa-muted { margin: 0; color: #8791A5; font-size: 14px; }
.oa-scopes { margin: 0; padding: 0; list-style: none; display: flex; gap: 8px; flex-wrap: wrap; }
.oa-scopes li { background: #19224A; border-radius: 999px; padding: 4px 10px; font-size: 13px; font-weight: 700; }
.oa-acts { display: flex; gap: 8px; margin-top: 6px; }
.oa-btn, .oa-deny { flex: 1; border: 0; border-radius: 10px; min-height: 44px; font-weight: 700; cursor: pointer; }
.oa-btn { background: #3D6FD8; color: #fff; }
.oa-deny { background: #19224A; color: #E6E9EF; }
.oa-err { color: #F87171; font-size: 13px; margin: 0; }
.oa-done { color: #86EFAC; font-size: 15px; font-weight: 700; margin: 0; }
.oa-pick { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #A9B4CC; }
.oa-pick select { background: #0C1630; color: #E6E9EF; border: 1px solid #1A2846; border-radius: 8px; min-height: 40px; padding: 6px 8px; }
</style>
