# Catalogue image storage setup

Product and category image endpoints are ready. The backend stores image files in Supabase Storage and stores only their object keys in PostgreSQL.

## One-time Supabase setup

1. In the **development** Supabase project used by the backend, open **Storage** and use a bucket for catalogue images. The bucket name in `.env` must match exactly (for example, `catalogue-images`).
2. Enable **Public bucket** access. Customer and admin screens load pictures directly from public URLs. If an existing bucket is marked `PRODUCTION`, don't point the development backend at it; use a development project's bucket.
3. In `backend/.env` (never `.env.example`), set:

   ```dotenv
   STORAGE_DRIVER=supabase
   SUPABASE_URL=https://<your-project-ref>.supabase.co
   SUPABASE_SECRET_KEY=<your-sb_secret-key>
   SUPABASE_STORAGE_BUCKET=catalogue-images
   ```

   Create a secret API key in **Project Settings → API Keys → Publishable and secret API keys**. Use the secret key (`sb_secret_...`), never the publishable key. Keep it private in backend `.env`; do not paste it into chat, commit it, or expose it through a `NEXT_PUBLIC_` variable. The backend also accepts the legacy `service_role` key if a project doesn't have the new key yet.

4. Restart the backend so it loads the new settings.
5. From `backend/`, run `npm run storage:verify`. It checks that the bucket exists and is public, uploads a temporary 1×1 PNG, reads it using the public URL, and deletes it. It refuses to run when `NODE_ENV=production`. If cleanup fails, remove the file under `health-check/` in Storage.
6. In the admin panel, open a demo product, upload a picture, then confirm its thumbnail appears on the product and catalogue screens. Upload a category picture too if you want to verify category images.

The demo seeder does not upload product images. If Storage is not configured, the panel keeps showing its image placeholder; no broken database image rows are created.
