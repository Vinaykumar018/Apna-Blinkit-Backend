const { sendSuccess } = require("../../utils/apiResponse");
const categoryRepository = require("./category.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Category module is ready" });
}

async function list(req, res) {
  const categories = await categoryRepository.listCategories();
  return sendSuccess(res, {
    message: "Categories fetched",
    data: categories,
  });
}

async function create(req, res) {
  const { name, parentId = null } = req.body;
  const category = await categoryRepository.createCategory({ name, parentId });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Category create endpoint initialized",
    data: category,
  });
}

module.exports = { health, list, create };
