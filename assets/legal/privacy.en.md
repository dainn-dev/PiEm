# PiEm Privacy Policy

Updated: 25 November 2026

## 1. Principles

- **No account needed for basic use.** Playing, practising, basic lessons and composing with local storage run
  entirely on your device; we receive no data from those features.
- **Minimal collection**: only the data needed for the features you use (email, pieces, learning progress — see §3).
- **No ads, no selling of data, no third-party trackers** (Google Analytics, Facebook / TikTok ad pixels…). We only
  count **anonymous usage statistics** with a self-hosted system — no cookies, not linked to your account, and you can
  turn it off at any time (§3a).

## 2. Data that stays on your device

Settings, language, learning progress (`localStorage`), locally saved compositions (IndexedDB), the desktop PDF
recognition cache; a friend's referral code and the source (`utm_*`) of your first visit through a link (kept 60 days);
your anonymous-statistics on / off choice. Microphone audio ("Listen via microphone") and camera images are processed in real time on the
device only — **never recorded or sent**. You can remove it by clearing site data / uninstalling the app.

## 3. Data we process when you use an account / server features

| Data | Purpose | Retention |
|---|---|---|
| Email; Google account identifier (if you sign in with Google); display name (if set); password (if set — stored only as an Argon2id hash, nobody can read the original) | Sign-in, account communication | Until you delete your account |
| Sessions: hashed session token (SHA-256), created / last used / expiry times; `piem_session` cookie (HttpOnly) | Keep you signed in, remote sign-out | Until expiry / sign-out |
| One-time email sign-in code (hashed) | Email verification | 15 minutes |
| Compositions and edit history; invited collaborators (email); share links | Sync, sharing, co-editing | Until you delete them; deleted pieces stay in the trash for 30 days |
| Learning progress | Sync between devices | Until you delete your account |
| In-app notifications: messages sent to you personally (new exercises, class schedule, Pro plan ending, sign-in on a new device — with the device / browser type taken from the User-Agent, password changes…), read / hidden state of announcements | Tell you about things concerning your account and classes | Personal messages 90 days; announcement state until you delete your account |
| Reminder settings: practice schedule, streak reminder time, whether you get class emails | Share settings across your devices. Reminders are scheduled by your own device; the "remind me on this device" choice stays on that device | Until you delete your account |
| Classes: classes, students, exercises, class times set by the teacher | Learning in a class, reminders before class | Until the teacher deletes the class / time, or you leave the class / delete your account |
| PDF / image files sent for recognition (web) and results | Sheet-music recognition | 30 days |
| Server technical logs (IP address, time, request path) | Security, abuse prevention, debugging | 30 days |
| Referrals: your referral code; who referred you / whom you referred (a link between the two accounts); time and number of Pro days rewarded | Record referrals, add Pro days for both sides, prevent abuse (at most 12 rewards / year) | Until you delete your account; when either side deletes their account the referral is kept **detached from that account** to enforce the reward limit |
| Promo codes you redeemed and when | One use per person, usage limits | Until you delete your account |
| "AI check" (Pro): time of each use | Monthly measure quota | Until you delete your account. AI suggestions are cached by a hash of the image, **not linked to any account**; the image itself is not stored |
| Pro orders: order code, plan, amount, status, time, email at purchase — **card / bank details are never stored** | Pro entitlement, receipts, refunds, accounting / tax obligations | For the period required by accounting and tax law, including after account deletion |

### 3a. Anonymous usage statistics

To learn where people find PiEm and which features help, the website and the app send **anonymous events** to an
Umami analytics system that we **run ourselves on PiEm's server** (not shared with anyone):

- **Sent**: pages viewed (with the `utm_*` parameters of promotional links) and the referring website; language, screen
  size, browser / OS type; event names — app opened, download clicked, sign-up / sign-in (method only), upgrade sheet
  shown, checkout started / completed (plan), lesson completed (lesson id); app version and platform.
- **Not sent**: email, name, account id, the content of your pieces, microphone audio. No cookies. Your IP address is
  used only momentarily to estimate the country and group page views into a visit (hashed with a regularly rotated
  secret) and is **not stored**; this data cannot be used to identify you.
- **Kept**: up to 12 months, only as aggregate figures used to improve the product.
- **Turn off**: in the app — Settings → About → untick "Send anonymous usage statistics"; on the website — the
  "Anonymous statistics" button at the bottom of the page. Browsers with *Do Not Track* or *Global Privacy Control*
  enabled send nothing.

Legal basis: your consent when creating an account and performance of the contract (providing the service you
request), under Decree 13/2023/ND-CP. We do **not** process sensitive personal data, except where the user is a child
(see §7).

## 4. Third parties involved

- **Cloudflare** (tunnel / delivery network for https://piano.dainn.online) — forwards traffic.
- **Google** — only if you choose Google sign-in.
- **Anthropic** (Claude AI model, servers abroad; possibly through an intermediary API-access provider) — only when you
  press "AI check" on the PDF recognition review screen (Pro): receives a cropped image of **one measure** and the notes
  recognised in it, **without your email or any account details**.
- **Resend** (email delivery service, servers abroad) — receives your email address and the message content to send
  sign-in codes, co-editing invitations, payment receipts and notification emails: Pro plan ending / ended, sign-in on a
  new device, password changed, share link removed, refunds; new exercises and class time changes / cancellations (can
  be turned off in Settings → Notifications).
- **jsDelivr** (CDN) — the app downloads instrument samples when a piece needs them; **GitHub** — update checks and
  downloads. These services see your IP address when serving files, not your account data.
- **PayOS** (VietQR / bank-transfer payment gateway) — receives the order code, amount and plan description when you
  buy Pro. We never receive or store your bank account or card details.

Some of these operate servers abroad, so **cross-border transfer of personal data** may occur; we prepare the impact
assessment dossier required by Decree 13/2023/ND-CP. PiEm's main server is located
in Vietnam. Account details (email, name, plan) and orders are copied to an internal admin system (CMS) running
on that same server, accessible only to PiEm administrators, for customer support and refunds; when you delete your
account, its copy in the CMS is deleted too.

## 5. Your rights

Under Decree 13/2023/ND-CP (and GDPR where applicable) you have the right to be informed, to consent / withdraw
consent, to access, rectify and delete your data, to restrict or object to processing, to complain and to claim
compensation. In PiEm specifically:

- **Download all your account data** (a JSON file with your profile, compositions, learning progress, classes and orders)
  from the Account window in the app.
- **Delete your account** in the app (Settings → Account) or on the web at https://piano.dainn.online/account (sign
  in → "Delete account") — no need to reinstall the app. This removes the account, sessions, pieces, history, share links and
  progress from the server. Backups containing old data are purged on a rolling 30-day schedule. **Pro orders** (order
  code, plan, amount, time, email at purchase) are payment records, so they are kept for the period required by
  accounting and tax law, detached from the deleted account, and used only for accounting, refunds and complaints.
- Can't sign in any more (lost the email…)? Send a deletion request to dainndev@gmail.com from the account's email.
- Change your display name / email in the app; send any other request to dainndev@gmail.com — we respond within the
  legal time limit.

## 6. Security

HTTPS for all connections; passwords, session tokens and sign-in codes stored only as hashes; changing or resetting
your password signs out your other devices; HttpOnly, Secure session cookie.
In the event of a personal data breach we notify the competent authority (Ministry of Public Security — A05) within
72 hours and affected users as required.

## 7. Children

The app includes lessons for children. Children can use PiEm **without an account** (no data is sent to us). Users
under 16 may only create an account with parental / guardian consent.

## 8. Changes

Material changes are announced in the app or by email before they take effect.

## 9. Contact

Data controller and processor ("we", "us"): Nguyen Hoang Anh

- Address: 173/20 Binh Loi Trung, Binh Thanh, Ho Chi Minh City, Vietnam
- Phone: +84 961 645 096
- Email: dainndev@gmail.com
