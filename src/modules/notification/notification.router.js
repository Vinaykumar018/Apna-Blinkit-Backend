const express = require("express");
const { requireRoles } = require("../../middlewares/auth.middleware");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { sendSuccess } = require("../../utils/apiResponse");
const { pageMeta } = require("../../utils/rows");
const ApiError = require("../../utils/ApiError");
const repo = require("./notification.repository");

const router = express.Router();
router.use(...requireRoles("vendor", "delivery_partner"));
router.use((req, res, next) => {
  if (!["vendor", "rider"].includes(req.user.app)) {
    return next(new ApiError(403, "Use a vendor or rider app session", [], "FORBIDDEN"));
  }
  res.set("Cache-Control", "no-store");
  return next();
});

router.get("/", query(pagination), async (req, res) => {
  const { items, total } = await repo.list(req.user, req.validQuery);
  return sendSuccess(res, {
    message: "Notifications fetched", data: items, meta: pageMeta(req.validQuery, total),
  });
});

router.patch("/:id/read", idParam("id"), async (req, res) => {
  const item = await repo.markRead(req.user, req.params.id);
  if (!item) throw new ApiError(404, "Notification not found");
  return sendSuccess(res, { message: "Notification marked as read", data: item });
});

router.post("/read-all", async (req, res) => {
  const updatedCount = await repo.markAllRead(req.user);
  return sendSuccess(res, { message: "All notifications marked as read", data: { updatedCount } });
});

router.put("/devices", body({
  token: { type: "string", required: true, max: 255, pattern: /^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/ },
}), async (req, res) => {
  const data = await repo.registerDevice(req.user.sessionId, req.body.token);
  return sendSuccess(res, { message: "Push device registered", data });
});

router.delete("/devices/:id", idParam("id"), async (req, res) => {
  await repo.removeDevice(req.user.sessionId, req.params.id);
  return sendSuccess(res, { message: "Push device removed" });
});

module.exports = router;
