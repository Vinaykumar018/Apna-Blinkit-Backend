const { sendSuccess } = require("../../utils/apiResponse");
const vendorRepository = require("./vendor.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Vendor module is ready" });
}

async function list(req, res) {
  const { town } = req.query;
  const result = await vendorRepository.listVendors({ town });
  return sendSuccess(res, {
    message: "Vendors endpoint initialized",
    data: result,
  });
}

async function getById(req, res) {
  const vendor = await vendorRepository.findVendorById(req.params.id);
  return sendSuccess(res, {
    message: "Vendor detail endpoint initialized",
    data: vendor,
  });
}

async function create(req, res) {
  const vendor = await vendorRepository.createVendor(req.body);
  return sendSuccess(res, {
    statusCode: 201,
    message: "Vendor create endpoint initialized",
    data: vendor,
  });
}

async function updateAvailability(req, res) {
  const vendor = await vendorRepository.updateVendorAvailability(
    req.params.id,
    req.body.isOpen
  );
  return sendSuccess(res, {
    message: "Vendor availability updated",
    data: vendor,
  });
}

module.exports = { health, list, getById, create, updateAvailability };
