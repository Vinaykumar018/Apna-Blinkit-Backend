const crypto = require("crypto");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { slugify } = require("../../utils/rows");
const storage = require("../../services/storage");
const auditRepository = require("../audit/audit.repository");
const repo = require("./category.repository");

// Docs: "Category and subcategory" — two levels keep the apps' menus simple.
const MAX_DEPTH_MESSAGE = "A subcategory cannot have its own subcategories";

function fieldError(field, message) {
  return new ApiError(400, message, [{ field, message }], "VALIDATION_ERROR");
}

async function getOr404(id, db, options) {
  const category = await repo.findById(id, db, options);
  if (!category) throw new ApiError(404, "Category not found");
  return category;
}

/** A parent must exist and be top-level. */
async function assertParent(parentId, db) {
  const parent = await repo.findById(parentId, db);
  if (!parent) throw fieldError("parentId", "parentId does not match a category");
  if (parent.parentId) throw fieldError("parentId", MAX_DEPTH_MESSAGE);
  return parent;
}

async function uniqueSlug(name, db) {
  const base = slugify(name);
  if (!base) throw fieldError("name", "name must contain letters or numbers");
  if (!(await repo.slugTaken(base, db))) return base;
  return `${base}-${crypto.randomBytes(3).toString("hex")}`;
}

// ---------------------------------------------------------------- public

async function listPublic(req, res) {
  const categories = await repo.listActive();
  const data = categories.map(({ id, parentId, name, slug, sortOrder, imageUrl }) => ({
    id,
    parentId,
    name,
    slug,
    sortOrder,
    imageUrl,
  }));
  return sendSuccess(res, { message: "Categories fetched", data });
}

// ---------------------------------------------------------------- admin

async function list(req, res) {
  return sendSuccess(res, { message: "Categories fetched", data: await repo.listAll() });
}

async function getById(req, res) {
  return sendSuccess(res, { message: "Category fetched", data: await getOr404(req.params.id) });
}

async function create(req, res) {
  const category = await withTransaction(async (db) => {
    if (req.body.parentId) await assertParent(req.body.parentId, db);
    const slug = await uniqueSlug(req.body.name, db);
    const id = await repo.create({ ...req.body, slug }, db);
    const created = await repo.findById(id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "category.create",
      entityType: "category",
      entityId: id,
      after: created,
    });
    return created;
  });
  return sendSuccess(res, { statusCode: 201, message: "Category created", data: category });
}

async function update(req, res) {
  const category = await withTransaction(async (db) => {
    const before = await getOr404(req.params.id, db, { lock: true });
    const { parentId, isActive } = req.body;

    if (parentId !== undefined && parentId !== before.parentId) {
      if (parentId === before.id) throw fieldError("parentId", "A category cannot be its own parent");
      if (parentId) {
        await assertParent(parentId, db);
        if (before.childCount > 0) throw fieldError("parentId", MAX_DEPTH_MESSAGE);
      }
    }
    if (isActive === false && before.isActive) {
      const problems = [];
      if (before.activeProductCount > 0) {
        problems.push({ field: "products", message: `Switch off or move its ${before.activeProductCount} active product(s) first.` });
      }
      const children = (await repo.listAll()).filter((c) => c.parentId === before.id && c.isActive);
      if (children.length) {
        problems.push({ field: "subcategories", message: `Switch off its ${children.length} active subcategory(ies) first.` });
      }
      if (problems.length) throw new ApiError(409, "This category is still in use", problems, "NOT_READY");
    }

    await repo.update(before.id, req.body, db);
    const after = await repo.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "category.update",
      entityType: "category",
      entityId: before.id,
      before,
      after,
    });
    return after;
  });
  return sendSuccess(res, { message: "Category updated", data: category });
}

/** Save a new picture key (or null to clear it), audit it, and delete the file it replaced. */
async function changeImage(req, imageKey, action) {
  let previousKey;
  const category = await withTransaction(async (db) => {
    const before = await getOr404(req.params.id, db, { lock: true });
    previousKey = await repo.setImageKey(before.id, imageKey, db);
    if (!imageKey && !previousKey) throw new ApiError(409, "This category has no image");
    const after = await repo.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action,
      entityType: "category",
      entityId: before.id,
      before: { imageUrl: before.imageUrl },
      after: { imageUrl: after.imageUrl },
    });
    return after;
  });
  if (previousKey) await storage.removeQuietly(previousKey);
  return category;
}

/** Sets the category's picture, replacing any earlier one. */
async function setImage(req, res) {
  const existing = await getOr404(req.params.id);
  const { body, contentType, extension } = req.image;
  const key = `categories/${existing.id}/${crypto.randomUUID()}.${extension}`;
  await storage.upload({ key, body, contentType });
  let category;
  try {
    category = await changeImage(req, key, "category.image_set");
  } catch (err) {
    await storage.removeQuietly(key);
    throw err;
  }
  return sendSuccess(res, { message: "Category image saved", data: category });
}

async function removeImage(req, res) {
  const category = await changeImage(req, null, "category.image_remove");
  return sendSuccess(res, { message: "Category image removed", data: category });
}

module.exports = { listPublic, list, getById, create, update, setImage, removeImage };
