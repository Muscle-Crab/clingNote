// Active Personal | Work switch: localStorage for first paint, users/{uid}.activeTaskCategory to remember across devices.
import { ref } from 'vue';
import { PERSONAL, normBucket, readLocalActive, writeLocalActive, resolveActiveBucket, defaultTaskCategoryFromDoc } from '@/utils/taskBucket';
import { saveUserFields } from '@/utils/userDoc';
import { loadUserDoc } from '@/composables/usePro';

const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };

export const activeTaskCategory = ref(PERSONAL);
export const defaultTaskCategory = ref(PERSONAL);

export const applyTaskCategoryDoc = (uid, doc) => {
  defaultTaskCategory.value = defaultTaskCategoryFromDoc(doc);
  activeTaskCategory.value = resolveActiveBucket({ local: readLocalActive(store(), uid), userDoc: doc });
  return activeTaskCategory.value;
};

export const loadTaskCategory = async (uid) => {
  applyTaskCategoryDoc(uid, null);
  if (!uid) return activeTaskCategory.value;
  try { applyTaskCategoryDoc(uid, await loadUserDoc()); } catch (e) { /* keep local / Personal */ }
  return activeTaskCategory.value;
};

export const setActiveTaskCategory = async (uid, next) => {
  const b = normBucket(next);
  activeTaskCategory.value = b;
  writeLocalActive(store(), uid, b);
  if (uid) await saveUserFields(uid, { activeTaskCategory: b }).catch(() => {});
  return b;
};

export const setDefaultTaskCategory = async (uid, next) => {
  const b = normBucket(next);
  defaultTaskCategory.value = b;
  if (uid) await saveUserFields(uid, { defaultTaskCategory: b }).catch(() => {});
  return b;
};
