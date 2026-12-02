# Firestore Security Specification

## 1. Data Invariants
1. **Store Ownership & Public Share Gate**: Every `/stores/{storeId}` document has an immutable `ownerId` matching the creator's UID and an immutable `createdAt == request.time`. Unauthenticated H5 viewers may only `get` or `list` stores and subcollection snapshots explicitly marked `isPublicShare == true`.
2. **Master Gate on Subcollections**: `/stores/{storeId}/layouts/{layoutId}`, `/stores/{storeId}/saleMonths/{monthId}`, and `/stores/{storeId}/imports/{importId}` verify parent store existence and ownership/admin role via `get()` on `get`/`create`/`update`/`delete`.
3. **Private Import Audit Logs**: `/stores/{storeId}/imports/{importId}` is strictly owner/admin only and never publicly readable. Once `status` reaches terminal `'rolled_back'`, non-admin updates are blocked.
4. **Admin Isolation**: `/admins/{uid}` is never writable from client SDKs; admin privileges are granted only via `/admins/{uid}` with `email_verified == true`.
5. **Bounded Arrays & Strict Schemas**: All strings enforce `.size()` limits, all document IDs enforce `^[a-zA-Z0-9_\-]+$`, and all arrays (`shelves <= 30`, `cells <= 600`, `skus <= 500`, `records <= 5000`) enforce strict size caps and element type checks.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Store Write**: `create /stores/s1` with `auth == null`.
2. **Unverified Email Write**: `create /stores/s1` with `email_verified == false`.
3. **Identity Spoofing**: `create /stores/s1` where `ownerId != request.auth.uid` (non-admin).
4. **Shadow Ghost Field**: `create /stores/s1` including extra field `isSuperAdmin: true`.
5. **Immutable Owner Tampering**: `update /stores/s1` changing `ownerId`.
6. **Client Timestamp Forgery**: `create /stores/s1` with `createdAt != request.time`.
7. **ID Poisoning**: `create /stores/../../evil` or 200-char ID.
8. **Private Store Read Leak**: Unauthenticated `get /stores/private1` where `isPublicShare == false`.
9. **Import Log Public Read**: Unauthenticated `get /stores/s1/imports/b1`.
10. **Terminal Rollback Re-Activation**: Non-admin `update /stores/s1/imports/b1` changing `status` from `'rolled_back'` back to `'active'`.
11. **Oversized Array Denial-of-Wallet**: `create /stores/s1/layouts/current` with 700 cells (`> 600`).
12. **Self-Privilege Escalation**: `create /admins/{uid}` with `{ role: 'admin' }`.
