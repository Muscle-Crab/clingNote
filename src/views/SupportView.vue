<template>
  <div class="max-w-xl mx-auto p-6 text-gray-800 dark:text-gray-100" data-test="support-page">
    <p class="mb-4">Need help? Email us at
      <a :href="'mailto:' + EMAIL" class="text-blue-600 dark:text-blue-400 underline font-semibold" data-test="support-email">{{ EMAIL }}</a>
      and we will get back to you.</p>
    <p class="mb-4" data-test="support-report-ad">Saw an inappropriate ad?
      <a :href="reportAdHref" class="text-blue-600 dark:text-blue-400 underline font-semibold">Report an inappropriate ad</a></p>
    <p class="text-sm text-gray-600 dark:text-gray-400 mb-6">To delete your account: Profile &rarr; Delete account (<router-link :to="deletePath" class="underline" data-test="support-delete-account">open</router-link>).</p>
    <nav class="flex flex-wrap gap-4 text-sm" aria-label="Legal">
      <router-link to="/privacy-policy" class="text-blue-600 hover:underline">Privacy Policy</router-link>
      <router-link to="/terms" class="text-blue-600 hover:underline">Terms &amp; Conditions</router-link>
    </nav>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { auth } from '@/firebaseConfig';
import { SUPPORT_EMAIL as EMAIL } from '@/config/support';
// Guideline 2.5.18: let people report an inappropriate or age-inappropriate ad.
const reportAdHref = 'mailto:' + EMAIL + '?subject=' + encodeURIComponent('Report an inappropriate ad (ClingNote)') + '&body=' + encodeURIComponent([
  'What did the ad show?', '', '',
  'When did you see it (date and approximate time)?', '', '',
  'Where in the app did it appear (banner, full-screen ad, other)?', '', '',
  'App: ClingNote',
].join('\n'));
const deletePath = computed(() => (auth.currentUser ? `/profile/${auth.currentUser.uid}?delete=1` : '/login'));
</script>
