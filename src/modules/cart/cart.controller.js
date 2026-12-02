const { sendSuccess } = require("../../utils/apiResponse");
const cartRepository = require("./cart.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Cart module is ready" });
}

async function get(req, res) {
  const cart = await cartRepository.getCart(req.user.id);
  return sendSuccess(res, {
    message: "Cart endpoint initialized",
    data: cart,
  });
}

async function addItem(req, res) {
  const item = await cartRepository.addCartItem({ ...req.body, customerId: req.user.id });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Cart item add endpoint initialized",
    data: item,
  });
}

async function removeItem(req, res) {
  const result = await cartRepository.removeCartItem(req.params.itemId);
  return sendSuccess(res, {
    message: "Cart item remove endpoint initialized",
    data: result,
  });
}

module.exports = { health, get, addItem, removeItem };
