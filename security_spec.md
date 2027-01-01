# Security Specification & Data Invariants — Meridian Signal Desk

## 1. Core Data Invariants
1. **Admin-Only Bot Secrets**: `/bot_config/{configId}` holds Telegram bot tokens and broadcast chat IDs. It is readable and writable exclusively by verified administrators (`isAdmin()`).
2. **Role Integrity & No Self-Upgrade**: Users registering at `/users/{uid}` must create profiles with `plan == 'free'`. Users cannot alter their own `plan`, `uid`, `email`, or `createdAt`.
3. **Signal Authority**: `/signals/{signalId}` documents are readable by signed-in and public users, but only administrators can create, update, or delete signals.
4. **PII Isolation**: `/users/{uid}` contains email and Telegram chat ID. Single-document `get` is restricted to `isOwner(uid) || isAdmin()`, and `list` is restricted strictly to `isAdmin()`.
5. **Alert Rule Ownership**: `/alert_rules/{ruleId}` can only be read, created, updated, or deleted by its owning user (`resource.data.userId == request.auth.uid`) or an administrator.
6. **Payment Verification Lock**: Users can only create `/payments/{paymentId}` documents for themselves with `status == 'pending'`. Only administrators can transition a payment to `completed`, `failed`, or `refunded`.
7. **Temporal Integrity**: Creation timestamps (`createdAt`) and update timestamps (`updatedAt`) must equal `request.time`.
8. **Strict Key Allowlisting**: Every create enforces exact `hasAll` + `hasOnly` key checks, and every update enforces `affectedKeys().hasOnly(...)` combined with `isValid[Entity](incoming())`.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Fail with PERMISSION_DENIED)
1. **Bot Token Theft**: Regular user calls `get /bot_config/telegram`.
2. **Bot Token Overwrite**: Regular user calls `update /bot_config/telegram` with attacker `botToken`.
3. **Self-Upgrade Privilege Escalation**: Regular user creates `/users/{uid}` with `plan: 'institutional'`.
4. **Plan Tampering on Update**: Regular user updates `/users/{uid}` changing `plan` from `'free'` to `'pro'`.
5. **Unverified Admin Email Spoof**: Caller with `email: 'muokltd@gmail.com'` and `email_verified: false` calls `create /signals/sig_1`.
6. **Cross-User PII Scraping**: Regular user A calls `get /users/{userB}` or `list /users`.
7. **Forged Signal Creation**: Non-admin authenticated user creates `/signals/fake_sig`.
8. **Shadow Field Injection**: Authenticated user updates `/alert_rules/r1` adding `{ isAdmin: true }`.
9. **Payment Self-Approval**: Regular user creates `/payments/p1` with `status: 'completed'`.
10. **Cross-User Alert Deletion**: Regular user A deletes `/alert_rules/{ruleOwnedByB}`.
11. **ID Poisoning Attack**: Attacker creates `/signals/` with a 500-character document ID containing invalid characters.
12. **Timestamp Spoofing**: Regular user creates `/alert_rules/r2` with a client-supplied past `createdAt`.
