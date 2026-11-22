# PiEm Privacy Policy

> **DRAFT — not legally binding.** Must be reviewed by a lawyer (Vietnam Decree 13/2023/ND-CP on personal data
> protection; GDPR if sold internationally) before accounts are opened to users. Fill in / confirm the bracketed parts.

Version 0.2 (draft) · Updated: 2026-11-23 · Tiếng Việt: `privacy.vi.md`

Data controller and processor: Nguyen Hoang Anh, 173/20 Binh Loi Trung, Binh Thanh, Ho Chi Minh City, Vietnam, dainndev@gmail.com ("we", "us").

## 1. Principles

- **No account needed for basic use.** Playing, practising, basic lessons and composing with local storage run
  entirely on your device; we receive no data from those features.
- **Minimal collection**: only the data needed for the features you use (email, pieces, learning progress — see §3).
- **No ads, no selling of data, no analytics by default.** If measurement is ever added it will be self-hosted,
  anonymous and switchable off.

## 2. Data that stays on your device

Settings, language, learning progress (`localStorage`), locally saved compositions (IndexedDB), the desktop PDF
recognition cache. Microphone audio ("Listen via microphone") and camera images are processed in real time on the
device only — **never recorded or sent**. You can remove it by clearing site data / uninstalling the app.

## 3. Data we process when you use an account / server features

| Data | Purpose | Retention |
|---|---|---|
| Email; Google account identifier (if you sign in with Google); display name (if set) | Sign-in, account communication | Until you delete your account |
| Sessions: hashed session token (SHA-256), created / last used / expiry times; `piem_session` cookie (HttpOnly) | Keep you signed in, remote sign-out | Until expiry / sign-out |
| One-time email sign-in code (hashed) | Email verification | 15 minutes |
| Compositions and edit history; invited collaborators (email); share links | Sync, sharing, co-editing | Until you delete them; deleted pieces stay in the trash for 30 days |
| Learning progress | Sync between devices | Until you delete your account |
| PDF / image files sent for recognition (web) and results | Sheet-music recognition | 30 days |
| Server technical logs (IP address, time, request path) | Security, abuse prevention, debugging | 30 days |
| Pro orders: order code, plan, amount, status, Pro period — **card / bank details are never stored** | Pro entitlement, invoices, refunds | As required by accounting / tax law |

Legal basis: your consent when creating an account and performance of the contract (providing the service you
request), under Decree 13/2023/ND-CP. We do **not** process sensitive personal data, except where the user is a child
(see §7).

## 4. Third parties involved

- **Cloudflare** (tunnel / delivery network for https://piano.dainn.online) — forwards traffic.
- **Google** — only if you choose Google sign-in.
- **Resend** (email delivery service, servers abroad) — receives your email address and the message content to send
  sign-in codes and co-editing invitations.
- **jsDelivr** (CDN) — the app downloads instrument samples when a piece needs them; **GitHub** — update checks and
  downloads. These services see your IP address when serving files, not your account data.
- **PayOS** (VietQR / bank-transfer payment gateway) — receives the order code, amount and plan description when you
  buy Pro. We never receive or store your bank account or card details.

Some of these operate servers abroad, so **cross-border transfer of personal data** may occur; we prepare the impact
assessment dossier required by Decree 13/2023/ND-CP. [Lawyer to confirm the procedure.] PiEm's main server is located
in Vietnam.

## 5. Your rights

Under Decree 13/2023/ND-CP (and GDPR where applicable) you have the right to be informed, to consent / withdraw
consent, to access, rectify and delete your data, to restrict or object to processing, to complain and to claim
compensation. In PiEm specifically:

- **Download all your account data** (a JSON file with your profile, compositions, learning progress and classes)
  from the Account window in the app.
- **Delete your account** under Settings → Account: removes the account, sessions, pieces, history, share links and
  progress from the server. [Planned: a 7-day grace period during which deletion can be cancelled.] Backups containing
  old data are purged on a rolling 30-day schedule.
- Change your display name / email in the app; send any other request to dainndev@gmail.com — we respond within the
  legal time limit ([72 hours] for consent withdrawal / deletion under Decree 13 — lawyer to confirm).

## 6. Security

HTTPS for all connections; session tokens and sign-in codes stored only as hashes; HttpOnly, Secure session cookie.
In the event of a personal data breach we notify the competent authority (Ministry of Public Security — A05) within
72 hours and affected users as required.

## 7. Children

The app includes lessons for children. Children can use PiEm **without an account** (no data is sent to us). Users
under 16 may only create an account with parental / guardian consent. [Verification mechanism — lawyer to advise.]

## 8. Changes

Material changes are announced in the app or by email before they take effect.

## 9. Contact

dainndev@gmail.com
