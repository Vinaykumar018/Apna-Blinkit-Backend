const crypto = require("crypto");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta, slugify } = require("../../utils/rows");
const env = require("../../config/env");
const storage = require("../../services/storage");
const auditRepository = require("../audit/audit.repository");
const categoryRepository = require("../category/category.repository");
const repo = require("./product.repository");

function fieldError(field, message) {
  return new ApiError(400, message, [{ field, message }], "VALIDATION_ERROR");
}

async function getProductOr404(id, db, options) {
  const product = await repo.findProductById(id, db, options);
  if (!product) throw new ApiError(404, "Product not found");
  return product;
}

/** The storage key is internal; the API gives the URL. */
const publicImage = ({ storageKey: _key, productId: _productId, ...image }) => image;

/** The full product: its fields, pack sizes and pictures. */
async function withVariants(product, db) {
  const [variants, images] = [await repo.listVariants(product.id, db), await repo.listImages(product.id, db)];
  return { ...product, variants, images: images.map(publicImage) };
}

async function assertCategory(categoryId, db) {
  const category = await categoryRepository.findById(categoryId, db);
  if (!category) throw fieldError("categoryId", "categoryId does not match a category");
  return category;
}

async function uniqueSlug(name, db) {
  const base = slugify(name);
  if (!base) throw fieldError("name", "name must contain letters or numbers");
  if (!(await repo.slugTaken(base, db))) return base;
  return `${base}-${crypto.randomBytes(3).toString("hex")}`;
}

/** "Amul Taaza Milk" -> "AMULTA-3F9C". Admins can set their own SKU instead. */
async function generateSku(productName, db) {
  const stem = productName.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "ITEM";
  for (let i = 0; i < 5; i += 1) {
    const sku = `${stem}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    if (!(await repo.skuTaken(sku, db))) return sku;
  }
  return `${stem}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

const UNIT_LABEL = { g: "g", kg: "kg", ml: "ml", l: "L", piece: "pc", pack: "pack", dozen: "dozen", bunch: "bunch" };

/** "500 g", "1 L", "6 pc" when the admin does not name the variant. */
function defaultVariantName({ unitQuantity, baseUnit }) {
  return `${Number(unitQuantity)} ${UNIT_LABEL[baseUnit]}`;
}

async function addVariant(product, input, actorId, db) {
  const name = input.name || defaultVariantName(input);
  const sku = input.sku || (await generateSku(product.name, db));
  if (input.sku && (await repo.skuTaken(input.sku, db))) throw fieldError("sku", "This SKU is already used");
  // New pack sizes go last unless the admin sets an order.
  const sortOrder = input.sortOrder ?? (await repo.listVariants(product.id, db)).length;
  const id = await repo.createVariant(product.id, { ...input, name, sku, sortOrder }, db);
  const created = await repo.findVariantById(id, db);
  await auditRepository.record(db, {
    actorId,
    action: "product_variant.create",
    entityType: "product_variant",
    entityId: id,
    after: created,
  });
  return created;
}

/** What must be true before customers can see a product. */
function activationProblems(product, category, parent) {
  const problems = [];
  if (product.activeVariantCount === 0) {
    problems.push({ field: "variants", message: "Add at least one active pack size (variant)." });
  }
  if (!category.isActive || (parent && !parent.isActive)) {
    problems.push({ field: "categoryId", message: "Switch its category on first, or move it to an active category." });
  }
  return problems;
}

// ---------------------------------------------------------------- admin

async function list(req, res) {
  const { items, total } = await repo.listProducts(req.validQuery);
  return sendSuccess(res, { message: "Products fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  const product = await getProductOr404(req.params.id);
  return sendSuccess(res, { message: "Product fetched", data: await withVariants(product) });
}

async function create(req, res) {
  const { variants = [], ...fields } = req.body;
  const product = await withTransaction(async (db) => {
    await assertCategory(fields.categoryId, db);
    const slug = await uniqueSlug(fields.name, db);
    const id = await repo.createProduct({ ...fields, slug, actorId: req.user.id }, db);
    const created = await repo.findProductById(id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "product.create",
      entityType: "product",
      entityId: id,
      after: created,
    });
    for (const variant of variants) await addVariant(created, variant, req.user.id, db);
    return withVariants(await repo.findProductById(id, db), db);
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Product created. It stays hidden until you switch it on.",
    data: product,
  });
}

async function update(req, res) {
  const product = await withTransaction(async (db) => {
    const before = await getProductOr404(req.params.id, db, { lock: true });
    if (req.body.categoryId && req.body.categoryId !== before.categoryId) {
      const category = await assertCategory(req.body.categoryId, db);
      if (before.isActive && !category.isActive) {
        throw fieldError("categoryId", "A live product cannot move to a category that is switched off");
      }
    }
    await repo.updateProduct(before.id, { ...req.body, updatedBy: req.user.id }, db);
    const after = await repo.findProductById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "product.update",
      entityType: "product",
      entityId: before.id,
      before,
      after,
    });
    return withVariants(after, db);
  });
  return sendSuccess(res, { message: "Product updated", data: product });
}

async function changeStatus(req, res) {
  const { isActive, reason = null } = req.body;
  const product = await withTransaction(async (db) => {
    const before = await getProductOr404(req.params.id, db, { lock: true });
    if (before.isActive === isActive) {
      throw new ApiError(409, `Product is already ${isActive ? "on" : "off"}`);
    }
    if (isActive) {
      const category = await categoryRepository.findById(before.categoryId, db);
      const parent = category.parentId ? await categoryRepository.findById(category.parentId, db) : null;
      const problems = activationProblems(before, category, parent);
      if (problems.length) throw new ApiError(409, "The product is not ready to go live", problems, "NOT_READY");
    }
    await repo.updateProduct(before.id, { isActive, updatedBy: req.user.id }, db);
    const after = await repo.findProductById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: isActive ? "product.activate" : "product.deactivate",
      entityType: "product",
      entityId: before.id,
      before: { isActive: before.isActive },
      after: { isActive, reason },
    });
    return withVariants(after, db);
  });
  return sendSuccess(res, { message: isActive ? "Product is live" : "Product is hidden", data: product });
}

async function listVariants(req, res) {
  const { items, total } = await repo.searchVariants(req.validQuery);
  return sendSuccess(res, { message: "Pack sizes fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function createVariant(req, res) {
  const variant = await withTransaction(async (db) => {
    const product = await getProductOr404(req.params.id, db, { lock: true });
    return addVariant(product, req.body, req.user.id, db);
  });
  return sendSuccess(res, { statusCode: 201, message: "Pack size added", data: variant });
}

async function updateVariant(req, res) {
  const variant = await withTransaction(async (db) => {
    const before = await repo.findVariantById(req.params.variantId, db);
    if (!before) throw new ApiError(404, "Variant not found");
    const product = await getProductOr404(before.productId, db, { lock: true });

    if (req.body.isActive === false && before.isActive && product.isActive && product.activeVariantCount <= 1) {
      throw new ApiError(409, "This is the last active pack size of a live product. Hide the product first.");
    }
    if (req.body.sku && req.body.sku !== before.sku && (await repo.skuTaken(req.body.sku, db))) {
      throw fieldError("sku", "This SKU is already used");
    }
    await repo.updateVariant(before.id, req.body, db);
    const after = await repo.findVariantById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "product_variant.update",
      entityType: "product_variant",
      entityId: before.id,
      before,
      after,
    });
    return after;
  });
  return sendSuccess(res, { message: "Pack size updated", data: variant });
}

// ---------------------------------------------------------------- images

/** Adds a picture after the existing ones. The first picture is the main one. */
async function uploadImage(req, res) {
  const existing = await getProductOr404(req.params.id);
  const { body, contentType, extension } = req.image;
  const storageKey = `products/${existing.id}/${crypto.randomUUID()}.${extension}`;
  await storage.upload({ key: storageKey, body, contentType });

  let product;
  try {
    product = await withTransaction(async (db) => {
      const locked = await getProductOr404(existing.id, db, { lock: true });
      const images = await repo.listImages(locked.id, db);
      if (images.length >= env.images.maxPerProduct) {
        throw new ApiError(409, `A product can have at most ${env.images.maxPerProduct} images. Delete one first.`);
      }
      const id = await repo.createImage(
        { productId: locked.id, storageKey, contentType, sizeBytes: body.length, actorId: req.user.id },
        db
      );
      await auditRepository.record(db, {
        actorId: req.user.id,
        action: "product_image.create",
        entityType: "product",
        entityId: locked.id,
        after: { imageId: id, storageKey, contentType, sizeBytes: body.length },
      });
      return withVariants(await repo.findProductById(locked.id, db), db);
    });
  } catch (err) {
    // The row was not saved, so the file must not stay behind.
    await storage.removeQuietly(storageKey);
    throw err;
  }
  return sendSuccess(res, { statusCode: 201, message: "Image added", data: product });
}

async function deleteImage(req, res) {
  let removedKey;
  const product = await withTransaction(async (db) => {
    const locked = await getProductOr404(req.params.id, db, { lock: true });
    const image = (await repo.listImages(locked.id, db)).find((item) => item.id === req.params.imageId);
    if (!image) throw new ApiError(404, "Image not found");
    await repo.deleteImage(image.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "product_image.delete",
      entityType: "product",
      entityId: locked.id,
      before: { imageId: image.id, storageKey: image.storageKey },
    });
    removedKey = image.storageKey;
    return withVariants(await repo.findProductById(locked.id, db), db);
  });
  await storage.removeQuietly(removedKey);
  return sendSuccess(res, { message: "Image deleted", data: product });
}

/** Sets the display order; the first id becomes the main picture. */
async function reorderImages(req, res) {
  const { imageIds } = req.body;
  const product = await withTransaction(async (db) => {
    const locked = await getProductOr404(req.params.id, db, { lock: true });
    const current = (await repo.listImages(locked.id, db)).map((image) => image.id);
    const sameSet = current.length === imageIds.length && current.every((id) => imageIds.includes(id));
    if (!sameSet) throw fieldError("imageIds", "imageIds must list every image of this product exactly once");
    await repo.setImageOrder(locked.id, imageIds, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "product_image.reorder",
      entityType: "product",
      entityId: locked.id,
      before: { imageIds: current },
      after: { imageIds },
    });
    return withVariants(await repo.findProductById(locked.id, db), db);
  });
  return sendSuccess(res, { message: "Image order saved", data: product });
}

module.exports = {
  uploadImage,
  deleteImage,
  reorderImages,
  list,
  getById,
  create,
  update,
  changeStatus,
  listVariants,
  createVariant,
  updateVariant,
  defaultVariantName,
};
