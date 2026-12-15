import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  AdminAuditLog,
  OrderVerificationRecord,
  PublicPaymentConfig,
  StudentNotification,
} from './types';

export const ADMIN_EMAIL = 'irinkabir79@gmail.com';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string;
    email?: string | null;
    emailVerified?: boolean;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return errInfo;
}

export async function testFirebaseConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (err) {
    if (err instanceof Error && err.message.includes('the client is offline')) {
      console.error('Firebase client offline or unreachable');
    }
    return false;
  }
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export function isVerifiedAdminUser(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );
}

export async function syncOrderToFirestore(
  order: OrderVerificationRecord,
  user: User | null
): Promise<void> {
  if (!user || !user.emailVerified || order.studentUid !== user.uid) return;
  try {
    const orderRef = doc(db, 'orders', order.orderId);
    await setDoc(orderRef, {
      orderId: order.orderId,
      orderRef: order.orderRef,
      studentUid: order.studentUid,
      studentEmail: order.studentEmail,
      productId: order.productId,
      pdfTitle: order.pdfTitle,
      actualPrice: order.actualPrice,
      submittedAmount: order.submittedAmount,
      rashedBkashNumber: order.rashedBkashNumber,
      senderNumber: order.senderNumber,
      submittedTrxId: order.submittedTrxId,
      submittedReference: order.submittedReference,
      paymentStatus: order.paymentStatus,
      accessStatus: order.accessStatus,
      combinedScore: order.combinedScore,
      riskLevel: order.riskLevel,
      sha256Hash: order.sha256Hash,
      perceptualHash: order.perceptualHash,
      exifSuspicious: order.exifReport.suspicious,
      verificationSummaryBn: order.summaryBn.slice(0, 480),
      criticalMismatches: order.criticalMismatches.slice(0, 20),
      missingFields: order.missingFields.slice(0, 20),
      duplicateWarnings: order.duplicateWarnings.slice(0, 20),
      providerErrors: order.providerErrors.slice(0, 20),
      ...(order.pdfAccessToken ? { pdfAccessToken: order.pdfAccessToken } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (order.submittedTrxId) {
      const fpId = `trx_${order.submittedTrxId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      await setDoc(doc(db, 'paymentFingerprints', fpId), {
        kind: 'trx',
        value: order.submittedTrxId,
        orderId: order.orderId,
        createdAt: serverTimestamp(),
      }).catch(() => {
        // Deduplication guard may reject existing doc intentionally
      });
    }

    const entId = `${order.studentUid}_${order.productId}`.replace(/[^a-zA-Z0-9_-]/g, '');
    await setDoc(doc(db, 'entitlements', entId), {
      studentUid: order.studentUid,
      productId: order.productId,
      pdfTitle: order.pdfTitle,
      orderId: order.orderId,
      orderRef: order.orderRef,
      accessStatus: order.accessStatus,
      grantedBy: order.paymentStatus === 'PAYMENT_CONFIRMED' ? 'automatic' : 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {
      // Handled safely
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `orders/${order.orderId}`);
  }
}

export async function syncConfigToFirestore(
  cfg: PublicPaymentConfig,
  user: User | null
): Promise<void> {
  if (!isVerifiedAdminUser(user) || !user) return;
  try {
    await setDoc(doc(db, 'config', 'public_payment'), {
      businessName: cfg.businessName,
      rashedBkashNumber: cfg.rashedBkashNumber,
      verificationMode: cfg.verificationMode,
      allowPreview50Pct: cfg.allowPreview50Pct,
      maxReceiptAgeHours: cfg.maxReceiptAgeHours,
      amountTolerance: cfg.amountTolerance,
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'config/public_payment');
  }
}

export async function syncAuditLogToFirestore(
  log: AdminAuditLog,
  user: User | null
): Promise<void> {
  if (!isVerifiedAdminUser(user) || !user) return;
  try {
    await setDoc(doc(collection(db, 'auditLogs'), log.id), {
      actorUid: user.uid,
      actorEmail: user.email || ADMIN_EMAIL,
      action: log.action,
      targetOrderId: log.targetOrderId,
      details: log.details,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `auditLogs/${log.id}`);
  }
}

export async function syncAdminOrderActionToFirestore(
  order: OrderVerificationRecord,
  user: User | null
): Promise<void> {
  if (!isVerifiedAdminUser(user) || !user) return;
  try {
    const orderRef = doc(db, 'orders', order.orderId);
    const existingSnap = await getDocFromServer(orderRef).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await setDoc(
        orderRef,
        {
          paymentStatus: order.paymentStatus,
          accessStatus: order.accessStatus,
          combinedScore: order.combinedScore,
          riskLevel: order.riskLevel,
          verificationSummaryBn: order.summaryBn.slice(0, 480),
          criticalMismatches: order.criticalMismatches.slice(0, 20),
          missingFields: order.missingFields.slice(0, 20),
          duplicateWarnings: order.duplicateWarnings.slice(0, 20),
          providerErrors: order.providerErrors.slice(0, 20),
          ...(order.pdfAccessToken ? { pdfAccessToken: order.pdfAccessToken } : {}),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    const entId = `${order.studentUid}_${order.productId}`.replace(/[^a-zA-Z0-9_-]/g, '');
    if (existingSnap && existingSnap.exists()) {
      await setDoc(doc(db, 'entitlements', entId), {
        studentUid: order.studentUid,
        productId: order.productId,
        pdfTitle: order.pdfTitle,
        orderId: order.orderId,
        orderRef: order.orderRef,
        accessStatus: order.accessStatus,
        grantedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {
        // Ignored cleanly
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${order.orderId}`);
  }
}

export async function syncNotificationToFirestore(
  notif: StudentNotification,
  user: User | null
): Promise<void> {
  if (!user || !user.emailVerified) return;
  if (notif.studentUid !== user.uid && !isVerifiedAdminUser(user)) return;
  try {
    await setDoc(doc(db, 'notifications', notif.id), {
      studentUid: notif.studentUid,
      orderId: notif.orderId,
      orderRef: notif.orderRef,
      type: notif.type,
      titleBn: notif.titleBn,
      messageBn: notif.messageBn,
      read: notif.read,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${notif.id}`);
  }
}
