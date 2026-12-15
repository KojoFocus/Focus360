# Focus360 - Focus Honey workspace

Focus Honey's operations workspace: customers and enquiries, retention follow-ups, orders, traceable honey stock, quality control, rider tracking, individual payment receipts, and reports. One business, deployed on Vercel with Neon PostgreSQL and Prisma.

## Development

Use Node.js 22. Run npm ci, npm run db:generate, then npm run dev. Open http://localhost:3000.

For Neon, copy .env.example to .env.local, set pooled DATABASE_URL and direct DIRECT_URL (DATABASE_URL_UNPOOLED is also supported), and run npm run db:migrate. Keep actual credentials private. Production builds generate Prisma Client but do not migrate or replace a database automatically.

Without DATABASE_URL, the localhost-only development server uses data/business.json. This fallback is for development and tests. Vercel refuses API access without a database. Do not expose the local fallback to the internet.

## Deployment and owner access

The intended Vercel project is focus360 in kojofocus-projects and the source repository is KojoFocus/Focus360, branch main. Production/preview APIs require a signed-in owner session. Configure ADMIN_EMAIL and BOOTSTRAP_TOKEN_HASH after confirming the owner identity. A one-time /login#setup=TOKEN link lets the owner choose a password. Its fragment is removed immediately and is not sent in request URLs. Setup stops working after the first account exists.

Passwords use bcrypt. Session tokens are hashed in PostgreSQL and sent only in HTTP-only, same-site cookies (secure in production). Authentication has a persistent failed-login limit. Mutations require same-origin requests. Roles are enforced on the server.

Customer records, secrets, exports, and temporary files are excluded from Git and deployment uploads. The public repository contains code and public brand assets only.

## Data integrity

Prisma models represent customers, products, suppliers, orders and items, batches, packaging lots, allocations, payments/refunds, inspections, expenses, CRM history, stock movements, users, sessions, command receipts and audit entries. JSON fields retain additional profile/presentation data alongside relational identifiers and typed quantities and amounts.

The browser submits named operations to POST /api/commands. Transactions commit related records together. Workspace versions reject stale saves, and request IDs prevent duplicate submissions. PUT /api/data is disabled. GET /api/data supplies the read model. Money is validated in cents and honey quantities reconciled in millilitres.

## Daily workflow

- Log an enquiry, conversation and follow-up date. Equivalent Ghanaian phone numbers share a profile.
- Record how customers heard about Focus Honey, referral/source details and what they use honey for. These optional fields appear on profiles, in contact search and in customer/enquiry CSV exports. Enquiry contact method is recorded separately from acquisition source.
- New order has three steps: choose or add a customer, add products, then review. Creating an order sets aside approved stock; Save for later keeps a draft without reserving stock. New customer details and the order save in the same transaction, and matching phone numbers reuse the existing profile.
- Type a name or phone number in New order and tap a matching customer, or choose New customer to use the typed details. Add from phone contacts is available in the customer directory, new customer form and order form. It opens the device picker and requests only the selected contact's name and phone numbers; review or choose a number before saving. Browser support is limited (Chrome on Android over HTTPS); other browsers retain manual entry. Cancelling the picker makes no changes. See [Chrome's Contact Picker documentation](https://developer.chrome.com/docs/capabilities/web-apis/contact-picker).
- Record payments independently, each with its own date, method, receipt reference and amount.
- On Android, open a WhatsApp location pin in Maps, choose Share, then Focus Honey. The installed Chrome app registers as a share target. Choose a customer, an open order (including drafts), or start a new order; review and apply the location without copying a link. Incoming shares remain in that window through sign-in, and cancelling a new order keeps the location available to use later. Nothing is attached automatically. Updated sharing registration depends on Chrome/the installed WebAPK receiving the new manifest; verify on the target phone. See [Chrome's share target documentation](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target).
- Pasting remains available for full Maps links, plain coordinates or Android geo links. Direct incoming sharing is not available in the iPhone web app. Delivery has Bolt, Yango and Uber handoff links with a copy-destination action. Booking and fare confirmation happen with the provider; there is no in-app provider API integration or automatic dispatch.
- Update delivery to On the way or Delivered without rider details or timestamps. Rider name, contact, departure and arrival are optional. Supplied times must be valid and chronological; held batches cannot be dispatched or delivered.
- Cancel an undispatched order to release stock; refund recorded payments first.
- Return delivered goods or failed deliveries to quarantine. Document inspection before releasing returned stock.
- Capture feedback, resolve it, and schedule the next customer action.

Order lists use one View order action and a direct receipt shortcut when payments exist. Customer profiles show orders once, with optional profile details, buying patterns and conversation history collapsed. Recording a payment opens its receipt.

Owners can delete mistaken unpaid, undispatched orders and unused batches. Deleting an order releases any reservation once. Records with payments/refunds, linked feedback or dispatch history cannot be deleted; batches with packaging or allocations retain their trace history. Removed records and inspections are copied into audit activity, and order/batch numbers are not reused. Deletions run through the same transactional command and offline sync path as other changes. No existing records are removed automatically.

Receipts acknowledge individual payments. Migrated cumulative balances are labelled opening balances because original payment dates cannot be reconstructed. Refunds are separate entries and cannot exceed net payments.

## Quality control

New honey starts pending inspection. Moisture, Brix and refractive index have separate fields and can all be recorded in one inspection. Approval requires a moisture reading within the configured acceptance criterion and acceptable observations. Brix or refractive index alone cannot release a batch. Failed checks cannot be overridden with a confirmation dialog. Each inspection retains its inspector, date, findings, decision and optional lab reference. Earlier single-scale inspections remain readable.

A batch hold blocks remaining packaged stock and affected reservations. History and trace lists affected orders and customer profiles. This workflow records checks; it does not certify authenticity or food safety. The business must establish its testing and release procedures with appropriate laboratory support.

## Retention

Profiles show completed purchases, average frequency, quantity-aware refill estimates where volume data exists, confidence labels, conversations, orders, feedback and follow-ups. Refill suggestions pause for open orders, recent outbound contact, future follow-ups and do-not-contact preferences. Predictions remain estimates.

Calling/WhatsApp/SMS actions prepare contact in the user's own apps. Staff records conversation outcomes and feedback replies. Marketing opt-in is separate from contact preference. No automatic messaging provider or public survey is connected.

## Phone installation and offline work

Open the HTTPS app in Chrome on Android or Safari on iPhone and sign in online once. Use Install app (or the browser's Add to Home Screen action). Keep the app open until Device & sync says the offline files are ready. The app shell is cached by a service worker; private workspace data and an operation queue live in IndexedDB on that device. API responses and authentication credentials are never placed in the service worker cache. No password or session token is saved in IndexedDB.

Customers, enquiries, conversations, feedback, follow-ups, orders, payments, delivery updates and stock workflows can be recorded offline. Local validation shares the server domain rules. All offline changes remain provisional until accepted by the server, particularly stock availability and quality holds. Documents/reports require internet and an empty queue; a private pending recovery JSON download is available offline.

The queue is written before transmission. Request IDs survive reloads and lost acknowledgements. The server returns created identifiers so dependent entries can map temporary device IDs to cloud IDs. Workspace versions stop automatic overwrites from other devices. Conflicts and rejected entries remain visible for review, retry or explicit discard; discarding an entry also discards following dependent entries. An entry with an uncertain acknowledgement must be retried before it can be discarded.

Network requests never hold the local writer lock. A separate sync lock coordinates tabs and workers, with short atomic queue commits that preserve entries added during a request. Fetch deadlines cover response bodies as well as headers; a stalled connection cannot keep Save waiting. Writer lock acquisition is bounded and leaves the form intact on contention.

For an installed client stuck on an older cached release, open /update.html online in the same browser. It updates the service worker and preserves IndexedDB. Copy unsaved form text and close other app windows first. The updater intentionally stays outside the offline shell so it is fetched fresh.

Sync runs when the app opens, regains focus/connectivity, periodically while visible, or when Sync now is selected. Background Sync adds retries in browsers that support it; iPhone users should reopen the app after reconnecting. Cross-window/worker writes use Web Locks with an IndexedDB lease fallback. Sign in online at least every seven days to renew offline access. Signing out requires a connection and a resolved queue, then removes the private device snapshot. Keep the phone locked: offline data remains accessible on that trusted device until sign-out or expiry. Clearing browser storage or removing the app can lose unsynced entries, so sync or export a recovery copy first.

Builds copy shared domain modules into public/generated and generate a service worker revision from the public asset contents. New service workers wait for existing windows to close; Update app is offered after pending entries are resolved. App updates never clear IndexedDB.

## Reports and private migration

Reports includes PDF summaries and CSV exports of sales, individual payments, deliveries, expenses, stock and CRM data. Draft, cancelled and returned orders are excluded from recorded sales. Payment exports use payment dates; paid-to-date order figures remain cumulative. Stock/CRM exports are snapshots. These operational totals are not a complete profit statement.

Export a private JSON copy from Workspace Settings. Neon recovery/backups are separate. Import a legacy JSON file or exported records into an empty workspace with npm run db:import -- /private/path/business.json. Import refuses a workspace with existing customers or orders. Validate any restoration on an isolated database first.

## Verification

Run npm test. Tests cover CRM history, conflicting saves, request replay, invalid amounts, reservations, batch holds, payments/refunds, returns/quarantine, retention suppression, protected downloads and PDF generation. They use isolated temporary local files and do not alter the production database. Restricted Windows environments can use node --test --test-isolation=none.

PDFKit is pinned to 0.20.0 for CommonJS compatibility in the Vercel Node 22 runtime. The Effect override fixes a Prisma CLI transitive dependency advisory. Verify PDF downloads and run the audit when updating these dependencies.

Original public branding, typography sources and font licences are documented in public/assets/brand/README.md.
