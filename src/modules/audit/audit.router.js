const express = require("express");
const { sendSuccess } = require("../../utils/apiResponse");
const { query, pagination } = require("../../utils/schema");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("./audit.repository");

// Mounted at /api/v1/admin/audit-logs behind the Super Admin check.
const router = express.Router();

router.get(
  "/",
  query({
    entityType: { type: "string", max: 60 },
    entityId: { type: "uuid" },
    actorId: { type: "uuid" },
    ...pagination,
  }),
  async (req, res) => {
    const { items, total } = await auditRepository.list(req.validQuery);
    return sendSuccess(res, {
      message: "Audit log fetched",
      data: items,
      meta: pageMeta(req.validQuery, total),
    });
  }
);

module.exports = router;
