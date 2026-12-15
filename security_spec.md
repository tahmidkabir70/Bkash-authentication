# Security Specification (Phase 0)

## 1. Data Invariants
1. **Order Ownership & Immutable Pricing**: An `OrderRecord` must bind `studentUid` to `request.auth.uid`, validate `createdAt == request.time`, and keep `studentUid`, `orderRef`, `actualPrice`, and `createdAt` immutable on updates.
2. **Admin Exclusivity**: Only verified admins (`request.auth.token.email == 'irinkabir79@gmail.com' && request.auth.token.email_verified == true` or `/admins/{uid}`) may read all orders, switch verification mode, update Rashed Sir's bKash number, confirm/reject orders, revoke PDF access, or read/create audit logs.
3. **PII Isolation**: Raw screenshots are never exposed via public URLs. Student `orders`, `entitlements`, and `notifications` are isolated per `studentUid` and forbid blanket `list` queries without `resource.data.studentUid == request.auth.uid`.
4. **Atomic TrxID Lock**: `/paymentFingerprints/{fingerprintId}` prevents overwriting existing TrxID or SHA-256 fingerprint locks (`allow update, delete` restricted to Admin only).
5. **Immutable Audit Trail**: `/auditLogs/{logId}` entries require `actorUid == request.auth.uid`, `createdAt == request.time`, and cannot be modified or deleted.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/orders/ord_1` (`request.auth == null`).
2. Unverified email account (`email_verified == false`) attempting to create `/orders/ord_2`.
3. Student forging `studentUid: "other_user"` in `/orders/ord_3`.
4. Student attempting `list` on `/orders` without filtering `studentUid == request.auth.uid`.
5. Student attempting to update `/config/public_payment` to change `rashedBkashNumber`.
6. Student adding a shadow field `isAdminBypass: true` to `/orders/ord_4`.
7. Student injecting a 2KB oversized string into `orderId` path variable.
8. Student trying to overwrite an existing `/paymentFingerprints/trx_BL84K9X2QM`.
9. Student updating `actualPrice` or `orderRef` on an existing order.
10. Non-admin reading `/auditLogs/log_1` or creating a forged audit entry.
11. Student reading another student's `/notifications/notif_other`.
12. Student updating `/entitlements/other_uid_prod1` to set `accessStatus: "ACCESS_GRANTED"`.
