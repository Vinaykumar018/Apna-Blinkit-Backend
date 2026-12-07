/**
 * One-time codes sent by SMS: sign in, reset a password, verify a phone.
 *
 * The SMS provider is not chosen yet (docs D-020), so OTP_PROVIDER defaults to
 * "disabled" and these endpoints answer 503. "console" prints codes in the
 * server log for local development; env.js refuses it in production. To add a
 * real provider, add it to PROVIDERS and to the allowed list in env.js.
 */
const crypto = require("crypto");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { withTransaction } = require("../../config/db");
const { maskPhone } = require("../../utils/phone");
const authRepository = require("./auth.repository");

const PROVIDERS = {
  console: {
    async send(phone, code, purpose) {
      console.log(`[OTP:console] ${purpose} code for ${maskPhone(phone)}: ${code}`);
    },
  },
};

// Per phone and purpose: one code a minute, at most this many an hour.
const MAX_CODES_PER_HOUR = 5;

function isEnabled() {
  return Boolean(PROVIDERS[env.otp.provider]);
}

function assertEnabled() {
  if (!isEnabled()) {
    throw new ApiError(503, "Codes by SMS are not available yet. Please use your password.", [], "OTP_DISABLED");
  }
}

function hashCode(phone, purpose, code) {
  return crypto.createHmac("sha256", env.jwtSecret).update(`${phone}:${purpose}:${code}`).digest("hex");
}

/** Create and send a new code. */
async function send(phone, purpose) {
  assertEnabled();
  const recent = await authRepository.countRecentOtps(phone, purpose, 60);
  if (recent.sent_last_minute) {
    throw new ApiError(429, "Please wait a minute before asking for another code.", [], "TOO_MANY_REQUESTS");
  }
  if (recent.total >= MAX_CODES_PER_HOUR) {
    throw new ApiError(429, "Too many codes requested. Please try again later.", [], "TOO_MANY_REQUESTS");
  }
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  await authRepository.createOtp({
    phone,
    purpose,
    codeHash: hashCode(phone, purpose, code),
    ttlMinutes: env.otp.ttlMinutes,
  });
  await PROVIDERS[env.otp.provider].send(phone, code, purpose);
}

/**
 * Check a code. True only once per code. Each wrong try counts, and a code dies
 * after OTP_MAX_ATTEMPTS tries. Runs in its own transaction so that a failed
 * attempt is recorded even when the caller then rejects the request.
 */
async function verify(phone, purpose, code) {
  assertEnabled();
  return withTransaction(async (db) => {
    const otp = await authRepository.findLiveOtp(phone, purpose, db);
    if (!otp) return false;
    const expected = Buffer.from(otp.code_hash, "hex");
    const given = Buffer.from(hashCode(phone, purpose, code), "hex");
    const matches = crypto.timingSafeEqual(expected, given);
    const usedUp = matches || otp.attempts + 1 >= env.otp.maxAttempts;
    await authRepository.recordOtpAttempt(otp.id, usedUp, db);
    return matches;
  });
}

module.exports = { send, verify, isEnabled };
