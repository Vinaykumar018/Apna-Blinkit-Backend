/**
 * File storage for catalogue pictures, behind one small interface so the
 * provider can change without touching the modules that use it:
 *
 *   upload({ key, body, contentType })  save a file (Buffer) under a key
 *   remove(key)                         delete a file
 *   publicUrl(key)                      the address apps load the file from
 *
 * The driver comes from STORAGE_DRIVER (see src/config/env.js):
 *   disabled  no storage set up; uploads answer 503 and no URLs are returned
 *   supabase  Supabase Storage (a public bucket)
 *   memory    keeps files in the process; for tests only
 */
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");

const drivers = {
  supabase: () => require("./supabase.driver")(env.storage.supabase),
  memory: () => require("./memory.driver")(),
};

let driver;
function getDriver() {
  if (driver === undefined) {
    const make = drivers[env.storage.driver];
    driver = make ? make() : null;
  }
  return driver;
}

function requireDriver() {
  const active = getDriver();
  if (!active) throw new ApiError(503, "Image storage is not set up on the server yet", [], "STORAGE_NOT_CONFIGURED");
  return active;
}

async function upload(file) {
  return requireDriver().upload(file);
}

async function remove(key) {
  return requireDriver().remove(key);
}

/** Delete a file whose database row is already gone. A failure only leaves an unused file, so it is logged, not thrown. */
async function removeQuietly(key) {
  try {
    await remove(key);
  } catch (err) {
    console.error("Could not delete stored file:", key, err.message);
  }
}

/** null when there is no key or no storage, so apps show a placeholder. */
function publicUrl(key) {
  const active = getDriver();
  return key && active ? active.publicUrl(key) : null;
}

/** Swap a row's imageKey (internal) for the imageUrl apps use. */
function withImageUrl(row) {
  if (!row) return row;
  const { imageKey, ...rest } = row;
  return { ...rest, imageUrl: publicUrl(imageKey) };
}

module.exports = { upload, remove, removeQuietly, publicUrl, withImageUrl };
