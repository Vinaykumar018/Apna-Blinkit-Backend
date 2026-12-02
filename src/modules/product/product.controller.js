const { sendSuccess } = require("../../utils/apiResponse");
const productRepository = require("./product.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Product module is ready" });
}

async function list(req, res) {
  const { q, categoryId, vendorId } = req.query;
  const result = await productRepository.listProducts({ q, categoryId, vendorId });
  return sendSuccess(res, {
    message: "Products endpoint initialized",
    data: result,
  });
}

async function getById(req, res) {
  const product = await productRepository.findProductById(req.params.id);
  return sendSuccess(res, {
    message: "Product detail endpoint initialized",
    data: product,
  });
}

async function create(req, res) {
  const product = await productRepository.createProduct(req.body);
  return sendSuccess(res, {
    statusCode: 201,
    message: "Product create endpoint initialized",
    data: product,
  });
}

module.exports = { health, list, getById, create };
