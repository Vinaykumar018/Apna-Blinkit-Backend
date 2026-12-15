// A separate six-digit code per checkout. The database stores a nonce and keyed digest,
// never the readable code. The same stable secret is needed to show/verify active codes.
const crypto = require("node:crypto");
const env = require("../../config/env");

function digest(label, ...parts) {
  return crypto.createHmac("sha256", env.delivery.otpSecret).update(label).update("\0").update(parts.join("\0")).digest();
}

function codeFromNonce(checkoutId, nonce) {
  const value = digest("delivery-code:v1", checkoutId, nonce.toString("hex")).readUInt32BE(0) % 1_000_000;
  return String(value).padStart(6, "0");
}

function codeHash(checkoutId, code) {
  return digest("delivery-code-check:v1", checkoutId, code);
}

function isEnabled() {
  return env.delivery.otpMode !== "disabled";
}

/** Create the per-checkout material stored on a delivery task. */
function createForCheckout(checkoutId) {
  if (env.delivery.otpMode !== "per_order") return { mode: env.delivery.otpMode, nonce: null, hash: null };
  const nonce = crypto.randomBytes(32);
  const code = codeFromNonce(checkoutId, nonce);
  return { mode: "per_order", nonce, hash: codeHash(checkoutId, code) };
}

/** Customer-only code lookup. Rider and admin task projections never include this material. */
function codeFor(checkoutId, material) {
  if (material?.otpMode === "static") return env.delivery.staticOtp;
  if (material?.otpMode !== "per_order" || !material?.otpCodeNonce) return null;
  return codeFromNonce(checkoutId, material.otpCodeNonce);
}

/** What is recorded on the task as proof. */
function proofMethod(mode) {
  return mode === "static" ? "otp_static" : "otp";
}

/** Constant-time comparison, so response timing does not reveal the code. */
function matches(checkoutId, material, code) {
  if (typeof code !== "string") return false;
  if (material?.otpMode === "static") {
    const givenStatic = Buffer.from(code);
    const wantedStatic = Buffer.from(env.delivery.staticOtp);
    return givenStatic.length === wantedStatic.length && crypto.timingSafeEqual(givenStatic, wantedStatic);
  }
  if (material?.otpMode !== "per_order" || !material?.otpCodeHash || !/^\d{6}$/.test(code)) return false;
  const given = codeHash(checkoutId, code);
  const wanted = Buffer.from(material.otpCodeHash);
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

/** The handover code is scoped to a pickup stop and its assigned rider. */
function pickupCodeFor(stopId, nonce, riderId) {
  const value = digest("pickup-code:v1", stopId, nonce, riderId).readUInt32BE(0) % 1_000_000;
  return String(value).padStart(6, "0");
}

function matchesPickupCode(stopId, nonce, riderId, code) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
  return crypto.timingSafeEqual(Buffer.from(pickupCodeFor(stopId, nonce, riderId)), Buffer.from(code));
}

module.exports = { isEnabled, createForCheckout, codeFor, proofMethod, matches, pickupCodeFor, matchesPickupCode };
