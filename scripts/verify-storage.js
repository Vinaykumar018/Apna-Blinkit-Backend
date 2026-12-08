/**
 * Development-only check for the configured public Supabase image bucket.
 * Uploads one temporary PNG, reads it through its public URL, then removes it.
 * Never prints URLs, credentials, or provider response bodies.
 */
const { randomUUID } = require("node:crypto");
const env = require("../src/config/env");
const supabaseDriver = require("../src/services/storage/supabase.driver");

const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=",
  "base64",
);

async function verifyStorage() {
  if (env.nodeEnv === "production") {
    throw new Error("Storage verification is disabled in production.");
  }
  const { url, apiKey, bucket } = env.storage.supabase;
  if (env.storage.driver !== "supabase") {
    throw new Error("Set STORAGE_DRIVER=supabase in backend/.env before verification.");
  }
  if (!url || !apiKey || !bucket) {
    throw new Error(
      "Storage configuration is incomplete. Set SUPABASE_URL, SUPABASE_SECRET_KEY and SUPABASE_STORAGE_BUCKET in backend/.env.",
    );
  }

  const auth = supabaseDriver.apiKeyHeaders(apiKey);
  let response;
  try {
    response = await fetch(`${url.replace(/\/+$/, "")}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
      headers: auth,
    });
  } catch {
    throw new Error("Could not reach Supabase Storage. Check the project URL and network connection.");
  }
  if (!response.ok) {
    throw new Error(`Could not verify the bucket (HTTP ${response.status}). Check the bucket name and service key.`);
  }
  let details;
  try {
    details = await response.json();
  } catch {
    throw new Error("Supabase Storage returned an unreadable bucket response.");
  }
  if (details.public !== true) {
    throw new Error("The catalogue bucket exists but is not public. Enable public access for customer image URLs.");
  }

  const storage = supabaseDriver({ url, apiKey, bucket });
  const key = `health-check/${randomUUID()}.png`;
  let uploaded = false;
  let failed = false;
  try {
    await storage.upload({ key, body: TEST_PNG, contentType: "image/png" });
    uploaded = true;
    const publicResponse = await fetch(storage.publicUrl(key), { cache: "no-store" });
    if (!publicResponse.ok) {
      throw new Error(`Public image read failed (HTTP ${publicResponse.status}).`);
    }
    console.log("Supabase Storage verified: bucket is public and a test image is readable.");
  } catch (error) {
    failed = true;
    if (error instanceof Error && error.message.startsWith("Public image read failed")) throw error;
    throw new Error("Image upload failed. Check the service key's Storage permissions and bucket configuration.");
  } finally {
    if (uploaded) {
      try {
        await storage.remove(key);
      } catch {
        throw new Error("The test image uploaded, but cleanup failed. Remove the temporary health-check image from the bucket.");
      }
    }
    if (!failed && uploaded) console.log("Temporary test image removed.");
  }
}

if (require.main === module) {
  verifyStorage().catch((error) => {
    console.error("Storage verification failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { verifyStorage };
