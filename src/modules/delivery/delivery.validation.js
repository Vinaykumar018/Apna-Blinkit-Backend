const { body } = require("../../utils/schema");

const validateAvailability = body({ isOnline: { type: "boolean", required: true } });

module.exports = { validateAvailability };
