const { query } = require("../../config/db");
const logger = require("../../utils/logger");

// Write at most this often per rider; the rider app's home screen polls every 10 seconds.
const WRITE_EVERY_MS = 30_000;
const lastWrite = new Map();

/**
 * Records that a rider's app is open (D-035), so automatic dispatch skips riders who left the
 * online switch on and closed the app. Never delays or fails the request.
 */
function markRiderSeen(req, _res, next) {
  const userId = req.user?.id;
  const now = Date.now();
  if (userId && now - (lastWrite.get(userId) ?? 0) >= WRITE_EVERY_MS) {
    lastWrite.set(userId, now);
    query("UPDATE delivery_partners SET last_seen_at = NOW() WHERE user_id = $1;", [userId]).catch((error) => {
      lastWrite.delete(userId);
      logger.error("rider.seen_update_failed", { errorCode: error.code });
    });
  }
  next();
}

module.exports = { markRiderSeen };
