/**
 * Category model definition placeholder.
 */
const DEFAULT_CATEGORIES = [
  "Produce",
  "Dairy",
  "Staples",
  "Snacks",
  "Beverages",
  "Household",
  "Personal Care",
];

const CategorySchemaFields = {
  name: "string",
  slug: "string",
  parentId: "string | null",
  isActive: "boolean",
};

module.exports = { DEFAULT_CATEGORIES, CategorySchemaFields };
