# Customer dates and access expiration

The private `/admin/customers` page records pilot and ongoing agreement dates for each organization. Only `brian@scoutclear.com` and `bennettb15@gmail.com` can read or edit these records. The API enforces this restriction, and other organization managers and owners do not receive platform admin email rows from Portal Access.

Each organization also has optional contact name and phone fields. These save separately from the commercial dates, so updating a contact cannot change an access cutoff. The values are kept in the private `organization_contact_details` table and are removed when the organization is deleted. Apply `supabase/migrations/202612110001_organization_contact_details.sql` before deploying the contact UI and API.

- The pilot cutoff defaults to exactly 30 days after the signed timestamp. A written extension can be recorded by changing the pilot expiration.
- An ongoing subscription needs a start date. Its end date stays blank while monthly access renews; when the customer cancels, enter the end of the current paid period. An ongoing start cannot be later than the pilot cutoff. Once ongoing access starts, its optional end date replaces the pilot cutoff.
- Saving a cutoff that has already passed requires confirmation and runs access expiration immediately.
- The existing daily Vercel cron also revokes customer organization memberships and pending invites once a cutoff passes. The cron runs at 03:00 UTC, so scheduled revocation can occur up to about a day after the timestamp. Platform admin memberships remain for cleanup.
- The existing organization retention process then schedules data removal after 90 days without active customer memberships. Clearing both dates of an expired pilot restores only memberships revoked by that exact pilot expiration, provided their user accounts still exist. It also reopens pending invites revoked by that expiration if they have not expired. Other date changes do not restore revoked memberships; invite the customer again through Portal Access.

Apply `supabase/migrations/202610190001_customer_lifecycle.sql` first, then `supabase/migrations/202610220001_open_ended_ongoing_access.sql`, before deploying the website code. The existing `ACCOUNT_DELETION_WORKER_ENABLED=true` production setting must remain enabled for the daily expiration job.

Apply `supabase/migrations/202612110003_restore_expired_pilot_access.sql` before deploying the pilot restoration website code. It restores the lifecycle and matching memberships in one transaction and leaves manual revocations untouched.

## Manual organization deletion

The same two owner logins can select an organization in Customers, choose **Delete organization**, and type its exact name to confirm. The server revokes all memberships and pending portal invites and hides the organization in one database transaction. It then starts the existing Storage-first purge immediately. The page shows progress and offers a retry if cleanup fails. The daily deletion cron can resume an interrupted purge. User login accounts are shared across organizations and remain intact.

Apply `supabase/migrations/202612090001_manual_organization_deletion.sql` before deploying the website code. The migration adds the owner-requested queue and includes on-demand report downloads in Storage and database cleanup. The API is restricted to the same two owner logins; Supabase grants the new database functions only to `service_role`.
