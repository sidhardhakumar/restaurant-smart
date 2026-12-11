# Deployment checklist

## 1. Database (Supabase)
1. Apply all migrations in `supabase/migrations` in order (the newest is `20261211040000_smart_table_seating.sql`).
2. **Admin account:** if you ever applied the old `create_admin_user` migration, the account
   `admin@restaurant.com` exists with a publicly known password. Change or delete it now
   (Dashboard -> Authentication -> Users).
3. Create your real admin in Authentication -> Users, then run `supabase/manual/grant_admin.sql`
   with that email.
4. Authentication -> Providers -> Email: disable "Allow new users to sign up" (staff are created by you only).
5. Authentication -> URL Configuration: set Site URL to your production domain.

## 2. Hosting (Vercel / Netlify / Cloudflare Pages)
- Build command: `npm run build`, output directory: `dist`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (anon key only), and `VITE_SITE_URL` (your live domain, so table QR codes point to it)
- SPA routing and security headers are already configured (`vercel.json`, `public/_redirects`, `public/_headers`).

## 3. Before going live
- Replace placeholder contact details (phone `+91 98765 43210`, email `hello@spicyspoon.in`) in
  `Footer.tsx`, `Contact.tsx`, `Help.tsx`.
- Confirm the WhatsApp number in `src/lib/whatsapp.ts` (set to `+91 93477 22858`).
- Run `npm ci && npm run typecheck && npm run lint && npm run build` once locally.

## 4. QR codes
Open `/tables` on the live site -> each table has a **QR** button (works without login). Print one per table.
Customers without a QR can use **Check In** in the menu bar (`/checkin`) to pick their table.
