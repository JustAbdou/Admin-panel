import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { deleteUser, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { db, functions, secondaryAuth } from '../firebase';

function normalizeEmail(email: string) {
  return String(email || '').trim().toLowerCase();
}

function restaurantIdsFromUser(userData: { restaurantId?: string | null; restaurantIds?: string[] } | null) {
  if (!userData) return [];
  const primaryId = userData.restaurantId || '';
  const restaurantIds = Array.isArray(userData.restaurantIds) && userData.restaurantIds.length > 0
    ? userData.restaurantIds
    : (primaryId ? [primaryId] : []);
  return [...new Set([primaryId, ...restaurantIds].filter(Boolean))];
}

function isFunctionUnavailable(error: { code?: string; message?: string }) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return ['not-found', 'internal', 'unavailable', 'unimplemented'].some(
    (value) => code.includes(value) || message.includes(value),
  );
}

async function deleteMatchingRestaurantUsers(
  restaurantId: string,
  uid: string,
  email: string,
  restaurantUserId?: string,
) {
  const usersRef = collection(db, 'restaurants', restaurantId, 'users');
  if (restaurantUserId) {
    await deleteDoc(doc(usersRef, restaurantUserId)).catch(() => {});
  }
  if (uid) {
    await deleteDoc(doc(usersRef, uid)).catch(() => {});
  }

  const snapshot = await getDocs(usersRef);
  const matches = snapshot.docs.filter((snap) => {
    const data = snap.data() || {};
    return (uid && (snap.id === uid || data.authUid === uid))
      || (email && normalizeEmail(data.email) === email);
  });
  await Promise.all(matches.map((snap) => deleteDoc(snap.ref)));
  return snapshot.docs
    .map((snap) => snap.data() || {})
    .find((data) => (uid && data.authUid === uid) || (email && normalizeEmail(data.email) === email)) || null;
}

async function deleteAuthAccount(email: string, password: string) {
  if (!email || !password) return false;
  try {
    const credential = await signInWithEmailAndPassword(secondaryAuth, email, password);
    await deleteUser(credential.user);
    return true;
  } catch (error: any) {
    try {
      await signOut(secondaryAuth);
    } catch (signOutError) {
      // Ignore secondary session cleanup failures.
    }
    if (error?.code === 'auth/user-not-found') return true;
    return false;
  }
}

async function deleteStaffUserLocally({
  restaurantId,
  uid,
  restaurantUserId,
  email,
  password,
}: {
  restaurantId: string;
  uid?: string;
  restaurantUserId?: string;
  email?: string;
  password?: string;
}) {
  const normalizedEmail = normalizeEmail(email || '');
  let targetUid = uid || '';
  let authPassword = password || '';
  let restaurantIds = restaurantId ? [restaurantId] : [];

  if (normalizedEmail === 'massibouldjenet@gmail.com') {
    throw new Error('The Super Admin account cannot be deleted.');
  }

  const restaurantUsers = await getDocs(collection(db, 'restaurants', restaurantId, 'users'));
  const restaurantUser = restaurantUsers.docs
    .map((snap) => ({ id: snap.id, ...(snap.data() || {}) }))
    .find((data) => (
      (restaurantUserId && data.id === restaurantUserId)
      || (targetUid && (data.id === targetUid || data.authUid === targetUid))
      || (normalizedEmail && normalizeEmail(data.email) === normalizedEmail)
    ));
  if (restaurantUser) {
    targetUid = targetUid || restaurantUser.authUid || '';
    authPassword = authPassword || restaurantUser.password || '';
  }
  await deleteMatchingRestaurantUsers(
    restaurantId,
    targetUid,
    normalizedEmail,
    restaurantUserId,
  );

  if (!targetUid && normalizedEmail) {
    const claimSnap = await getDoc(doc(db, 'userEmails', normalizedEmail));
    if (claimSnap.exists()) targetUid = claimSnap.data().uid || '';
  }

  if (targetUid) {
    const userRef = doc(db, 'users', targetUid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      restaurantIds = [...new Set([...restaurantIds, ...restaurantIdsFromUser(userSnap.data())])];
      const memberships = await getDocs(collection(userRef, 'memberships'));
      await Promise.all(memberships.docs.map((snap) => deleteDoc(snap.ref)));
    }
  }

  for (const id of restaurantIds) {
    if (id === restaurantId) continue;
    await deleteMatchingRestaurantUsers(id, targetUid, normalizedEmail);
  }

  if (normalizedEmail) {
    await deleteDoc(doc(db, 'userEmails', normalizedEmail)).catch(() => {});
    try {
      const invitations = await getDocs(query(collection(db, 'invitations'), where('email', '==', normalizedEmail)));
      await Promise.all(invitations.docs.map((snap) => deleteDoc(snap.ref)));
    } catch (error) {
      // Invitations may be unreadable until the delete function is deployed.
    }
  }

  if (targetUid) {
    await deleteDoc(doc(db, 'users', targetUid));
  }

  const authDeleted = await deleteAuthAccount(normalizedEmail, authPassword);
  if (targetUid && !authDeleted) {
    throw new Error('The user records were removed, but the login account could not be deleted.');
  }
  return { ok: true, authDeleted };
}

export async function deleteStaffUserCompletely(payload: {
  restaurantId: string;
  uid?: string;
  restaurantUserId?: string;
  email?: string;
  password?: string;
}) {
  try {
    const callable = httpsCallable(functions, 'deleteStaffUser');
    return await callable(payload);
  } catch (error: any) {
    if (!isFunctionUnavailable(error)) throw error;
    return deleteStaffUserLocally(payload);
  }
}
