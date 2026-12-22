import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../firebase';

const DAYS_OF_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const OPENING_TASKS = [
  'Check fridge and freezer temperatures',
  'Check probe thermometer is clean and working',
  'Check handwash basin has soap and paper towels',
  'Check food is in date and stored correctly',
  'Check deliveries and overnight storage',
  'Switch on equipment and confirm it is working',
];
const CLOSING_TASKS = [
  'Store open food safely and label it',
  'Clean and sanitise food preparation surfaces',
  'Clean equipment used during service',
  'Dispose of waste and clean bins',
  'Check fridge and freezer temperatures',
  'Secure the premises',
];
const CLEANING_TASKS = [
  { taskName: 'Clean food preparation surfaces', frequency: 'daily', daysOfWeek: DAYS_OF_WEEK },
  { taskName: 'Clean sinks and handwash basins', frequency: 'daily', daysOfWeek: DAYS_OF_WEEK },
  { taskName: 'Sweep and mop kitchen floors', frequency: 'daily', daysOfWeek: DAYS_OF_WEEK },
  { taskName: 'Clean fridge and freezer handles and doors', frequency: 'weekly', daysOfWeek: [] as string[] },
  { taskName: 'Clean extractor filters', frequency: 'weekly', daysOfWeek: [] as string[] },
  { taskName: 'Deep clean ovens and cooking equipment', frequency: 'monthly', daysOfWeek: [] as string[] },
  { taskName: 'Clean behind and underneath equipment', frequency: 'monthly', daysOfWeek: [] as string[] },
];

function isFunctionUnavailable(error: { code?: string; message?: string }) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return ['not-found', 'internal', 'unavailable', 'unimplemented'].some(
    (value) => code.includes(value) || message.includes(value),
  );
}

function slugify(name: string) {
  const slug = String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'restaurant';
}

async function allocateRestaurantId(restaurantName: string) {
  const base = slugify(restaurantName);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const suffix = Math.random().toString(16).slice(2, 6);
    const restaurantId = `${base}-${suffix}`;
    const snap = await getDoc(doc(db, 'restaurants', restaurantId));
    if (!snap.exists()) return restaurantId;
  }
  throw new Error('Could not allocate a unique restaurant ID.');
}

async function seedRestaurantDefaults(restaurantId: string, actorUid: string) {
  const batch = writeBatch(db);
  OPENING_TASKS.forEach((name) => {
    const ref = doc(collection(db, 'restaurants', restaurantId, 'openinglist'));
    batch.set(ref, {
      name,
      done: false,
      createdAt: serverTimestamp(),
      createdBy: actorUid,
      restaurantId,
      completedAt: null,
    });
  });
  CLOSING_TASKS.forEach((name) => {
    const ref = doc(collection(db, 'restaurants', restaurantId, 'closinglist'));
    batch.set(ref, {
      name,
      done: false,
      createdAt: serverTimestamp(),
      createdBy: actorUid,
      restaurantId,
      completedAt: null,
    });
  });
  CLEANING_TASKS.forEach((task, index) => {
    const ref = doc(collection(db, 'restaurants', restaurantId, 'cleaningTasks'));
    batch.set(ref, {
      taskName: task.taskName,
      frequency: task.frequency,
      daysOfWeek: task.daysOfWeek,
      sortOrder: index + 1,
      active: true,
      createdAt: serverTimestamp(),
      createdBy: actorUid,
    });
  });
  await batch.commit();
}

async function assignManagerMembership(uid: string, restaurantId: string, actorUid: string) {
  const userRef = doc(db, 'users', uid);
  const userSnap = await getDoc(userRef);
  const userData = userSnap.exists() ? userSnap.data() : {};
  const existingIds = Array.isArray(userData.restaurantIds) ? userData.restaurantIds : [];
  await setDoc(doc(db, 'users', uid, 'memberships', restaurantId), {
    restaurantId,
    role: 'manager',
    status: 'active',
    invitedBy: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, { merge: true });
  await setDoc(userRef, {
    restaurantId: userData.restaurantId || restaurantId,
    restaurantIds: Array.from(new Set([...existingIds, restaurantId])),
    role: userData.role === 'employee' || !userData.role ? 'manager' : userData.role,
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

async function loadApplication(applicationId: string) {
  const ref = doc(db, 'restaurantApplications', applicationId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    throw new Error('Application not found.');
  }
  return { ref, data: snap.data() };
}

async function declineLocally(applicationId: string, rejectionReason: string) {
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('Sign in required.');
  const { ref, data } = await loadApplication(applicationId);
  if (data.status === 'declined') return { status: 'declined' };
  if (data.status === 'approved' && data.createdRestaurantId) {
    throw new Error('An approved application cannot be declined.');
  }
  await updateDoc(ref, {
    status: 'declined',
    decision: 'declined',
    rejectionReason: rejectionReason || '',
    decidedAt: serverTimestamp(),
    decidedBy: actorUid,
    reviewTokenUsedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { status: 'declined' };
}

async function approveLocally(applicationId: string) {
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('Sign in required.');
  const { ref, data } = await loadApplication(applicationId);
  if (data.createdRestaurantId) {
    return { status: 'approved', restaurantId: data.createdRestaurantId };
  }
  if (data.status === 'declined') {
    throw new Error('A declined application cannot create a restaurant.');
  }

  const restaurantId = data.pendingRestaurantId || await allocateRestaurantId(data.restaurantName);
  await updateDoc(ref, {
    status: 'approving',
    pendingRestaurantId: restaurantId,
    updatedAt: serverTimestamp(),
  });

  const restaurantRef = doc(db, 'restaurants', restaurantId);
  const restaurantSnap = await getDoc(restaurantRef);
  if (!restaurantSnap.exists()) {
    await setDoc(restaurantRef, {
      name: data.restaurantName,
      addressLine: data.addressLine,
      town: data.town,
      postcode: data.postcode,
      groupName: data.groupName || '',
      status: 'active',
      createdFromApplicationId: applicationId,
      onboarding: {
        restaurantDetailsConfirmed: false,
        checklistsReviewed: false,
        equipmentAdded: false,
        staffInvited: false,
      },
      createdAt: serverTimestamp(),
      createdBy: actorUid,
    });
    await seedRestaurantDefaults(restaurantId, actorUid);
  }

  if (data.applicantUid) {
    await assignManagerMembership(data.applicantUid, restaurantId, actorUid);
  }

  await updateDoc(ref, {
    status: 'approved',
    decision: 'approved',
    createdRestaurantId: restaurantId,
    decidedAt: serverTimestamp(),
    decidedBy: actorUid,
    reviewTokenUsedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { status: 'approved', restaurantId };
}

export async function decideApplication(params: {
  applicationId: string;
  token?: string;
  decision: 'approved' | 'declined';
  rejectionReason?: string;
}) {
  try {
    const decide = httpsCallable(functions, 'decideRestaurantApplication');
    const result = await decide({
      applicationId: params.applicationId,
      token: params.token || '',
      decision: params.decision,
      rejectionReason: params.rejectionReason || '',
      confirmed: true,
    });
    return result.data;
  } catch (error: any) {
    if (!isFunctionUnavailable(error)) throw error;
  }

  if (params.decision === 'declined') {
    return declineLocally(params.applicationId, params.rejectionReason || '');
  }
  return approveLocally(params.applicationId);
}
