// The code a customer gives the rider to confirm delivery.
// Pilot: one static code from configuration (DELIVERY_OTP_MODE=static). Replace codeFor()
// with a per-checkout generated code (stored hashed) to make it real; callers stay the same.
const crypto = require("node:crypto");
const env = require("../../config/env");

function isEnabled() {
  return env.delivery.otpMode !== "disabled";
}

/** The code for this delivery task, or null when delivery codes are off. */
// eslint-disable-next-line no-unused-vars
function codeFor(task) {
  return env.delivery.otpMode === "static" ? env.delivery.staticOtp : null;
}

/** What is recorded on the task as proof. */
function proofMethod() {
  return env.delivery.otpMode === "static" ? "otp_static" : "otp";
}

/** Constant-time comparison, so response timing does not reveal the code. */
function matches(task, code) {
  const expected = codeFor(task);
  if (!expected || typeof code !== "string") return false;
  const given = Buffer.from(code);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

module.exports = { isEnabled, codeFor, proofMethod, matches };
