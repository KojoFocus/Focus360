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
- Save an order as a draft or confirm it to reserve approved stock. Multiple products can be included.
- Record payments independently, each with its own date, method, receipt reference and amount.
- Record rider name/contact, departure and arrival. Held batches cannot be dispatched or delivered.
- Cancel an undispatched order to release stock; refund recorded payments first.
- Return delivered goods or failed deliveries to quarantine. Document inspection before releasing returned stock.
- Capture feedback, resolve it, and schedule the next customer action.

Receipts acknowledge individual payments. Migrated cumulative balances are labelled opening balances because original payment dates cannot be reconstructed. Refunds are separate entries and cannot exceed net payments.

## Quality control

New honey starts pending inspection. Approval requires moisture within the configured acceptance criterion and acceptable observations. Brix alone cannot release a batch. Failed checks cannot be overridden with a confirmation dialog. Each inspection retains its inspector, date, findings, decision and optional lab reference.

A batch hold blocks remaining packaged stock and affected reservations. History and trace lists affected orders and customer profiles. This workflow records checks; it does not certify authenticity or food safety. The business must establish its testing and release procedures with appropriate laboratory support.

## Retention

Profiles show completed purchases, average frequency, quantity-aware refill estimates where volume data exists, confidence labels, conversations, orders, feedback and follow-ups. Refill suggestions pause for open orders, recent outbound contact, future follow-ups and do-not-contact preferences. Predictions remain estimates.

Calling/WhatsApp/SMS actions prepare contact in the user's own apps. Staff records conversation outcomes and feedback replies. Marketing opt-in is separate from contact preference. No automatic messaging provider or public survey is connected.

## Reports and private migration

Reports includes PDF summaries and CSV exports of sales, individual payments, deliveries, expenses, stock and CRM data. Draft, cancelled and returned orders are excluded from recorded sales. Payment exports use payment dates; paid-to-date order figures remain cumulative. Stock/CRM exports are snapshots. These operational totals are not a complete profit statement.

Export a private JSON copy from Workspace Settings. Neon recovery/backups are separate. Import a legacy JSON file or exported records into an empty workspace with npm run db:import -- /private/path/business.json. Import refuses a workspace with existing customers or orders. Validate any restoration on an isolated database first.

## Verification

Run npm test. Tests cover CRM history, conflicting saves, request replay, invalid amounts, reservations, batch holds, payments/refunds, returns/quarantine, retention suppression, protected downloads and PDF generation. They use isolated temporary local files and do not alter the production database. Restricted Windows environments can use node --test --test-isolation=none.

PDFKit is pinned to 0.20.0 for CommonJS compatibility in the Vercel Node 22 runtime. The Effect override fixes a Prisma CLI transitive dependency advisory. Verify PDF downloads and run the audit when updating these dependencies.

Original public branding, typography sources and font licences are documented in public/assets/brand/README.md.
