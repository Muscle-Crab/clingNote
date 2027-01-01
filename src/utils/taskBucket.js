// Personal | Work for Home tasks. Reuses Home's existing labels: a task is Work when it
// carries the Work label or the Work category chip; everything else (including unlabeled
// tasks, which Home already shows as Personal) is Personal. Missing prefs default to Personal.
export const PERSONAL = 'personal';
export const WORK = 'work';
export const DEFAULT_BUCKET = PERSONAL;
export const BUCKETS = [PERSONAL, WORK];
export const BUCKET_LABEL = { personal: 'Personal', work: 'Work' };

export const normBucket = (v) => (String(v || '').trim().toLowerCase() === WORK ? WORK : PERSONAL);
export const bucketLabel = (v) => BUCKET_LABEL[normBucket(v)];

const labelList = (t) => {
  const l = t && t.labels;
  if (Array.isArray(l)) return l.map((x) => String(x).trim()).filter(Boolean);
  if (typeof l === 'string') return l.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
};

export const isWorkTask = (t = {}) => {
  if (String(t.category || '').trim().toLowerCase() === WORK) return true;
  return labelList(t).some((l) => l.toLowerCase() === 'work');
};

export const bucketOf = (t) => (isWorkTask(t) ? WORK : PERSONAL);

export const filterByBucket = (tasks, bucket) => {
  const b = normBucket(bucket);
  return (Array.isArray(tasks) ? tasks : []).filter((t) => t && bucketOf(t) === b);
};

export const labelsForBucket = (bucket, existing) => {
  const want = bucketLabel(bucket);
  const other = want === 'Work' ? 'Personal' : 'Work';
  const list = labelList({ labels: existing }).filter((l) => l.toLowerCase() !== other.toLowerCase());
  if (!list.some((l) => l.toLowerCase() === want.toLowerCase())) list.unshift(want);
  return list;
};

export const defaultTaskCategoryFromDoc = (doc) => normBucket(doc && doc.defaultTaskCategory);

export const activeCacheKey = (uid) => `cn.taskCategory.active.v1:${uid || 'device'}`;

export const readLocalActive = (store, uid) => {
  try {
    const v = store && store.getItem(activeCacheKey(uid));
    return v === WORK || v === PERSONAL ? v : null;
  } catch (e) { return null; }
};

export const writeLocalActive = (store, uid, bucket) => {
  try { if (store) store.setItem(activeCacheKey(uid), normBucket(bucket)); } catch (e) { /* private mode */ }
};

// localStorage wins (this device's last switch), then users/{uid}.activeTaskCategory,
// then defaultTaskCategory, else Personal. Skip / missing / existing users land on Personal.
export const resolveActiveBucket = ({ local, userDoc } = {}) => {
  if (local === WORK || local === PERSONAL) return local;
  if (userDoc && (userDoc.activeTaskCategory === WORK || userDoc.activeTaskCategory === PERSONAL)) return userDoc.activeTaskCategory;
  return defaultTaskCategoryFromDoc(userDoc);
};

export const progressForBucket = (tasks, bucket) => {
  const list = filterByBucket(tasks, bucket);
  const done = list.filter((t) => t && t.completed).length;
  return { done, total: list.length, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
};

export const pointsForBucket = (tasks, bucket, pointsOf = (t) => Number(t && t.points) || 0) =>
  filterByBucket(tasks, bucket).filter((t) => t && t.completed).reduce((n, t) => n + (Number(pointsOf(t)) || 0), 0);

// Must-do app lock: every unfinished must-do / important task, regardless of the Home filter.
export const mustDosForLock = (tasks) => (Array.isArray(tasks) ? tasks : []).filter((t) => t && (t.mustDo || t.important) && t.status !== 'done' && !t.completed);
