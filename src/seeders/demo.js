/**
 * Repeatable development dataset for admin and app integration.
 * Refuses production, creates no real orders and never assigns business-policy values.
 */
const bcrypt = require("bcryptjs");
const env = require("../config/env");
const { getPool } = require("../config/db");
const { assertSchemaUpToDate } = require("../database/migrate");
const { normalizePhone } = require("../utils/phone");
const { recordMovement } = require("../modules/inventory/inventory.service");

const AREA = { name: "Bilhaur", slug: "bilhaur", state: "Uttar Pradesh" };
const ZONES = ["Demo Ward North", "Demo Ward South"];
const CATEGORIES = ["Produce", "Dairy", "Staples", "Snacks", "Beverages", "Household", "Personal Care"];
const SHOPS = [
  { slug: "general", name: "Demo Kirana & General Store", owner: "Ramesh Gupta", address: "Main Market Road, Bilhaur", phone: "7000000101" },
  { slug: "sabzi", name: "Demo Fresh Sabzi Shop", owner: "Suresh Yadav", address: "Subzi Mandi Road, Bilhaur", phone: "7000000102" },
  { slug: "dairy", name: "Demo Dairy & Daily Needs", owner: "Amit Pal", address: "Station Road, Bilhaur", phone: "7000000103" },
  { slug: "mart", name: "Demo Value Mart", owner: "Neha Verma", address: "Bazar Ward, Bilhaur", phone: "7000000104" },
];
// All amounts are clearly labelled integration fixtures, not approved market prices.
const PRODUCTS = [
  ["atta", "Whole Wheat Atta", "Staples", "Demo Pantry", ["gehun atta", "wheat flour"], "kg", [["1 kg", 5200, 6000], ["5 kg", 24900, 28000]]],
  ["rice", "Everyday Rice", "Staples", "Demo Pantry", ["chawal", "rice"], "kg", [["1 kg", 6800, 7500], ["5 kg", 32500, 36000]]],
  ["toor-dal", "Toor Dal", "Staples", "Demo Pantry", ["arhar dal", "toor dal"], "kg", [["500 g", 7900, 9000], ["1 kg", 15400, 17500]]],
  ["moong-dal", "Moong Dal", "Staples", "Demo Pantry", ["moong dal"], "kg", [["500 g", 7200, 8200]]],
  ["sugar", "Refined Sugar", "Staples", "Demo Pantry", ["chini", "sugar"], "kg", [["1 kg", 4800, 5500]]],
  ["salt", "Iodized Salt", "Staples", "Demo Pantry", ["namak", "salt"], "kg", [["1 kg", 2200, 2500]]],
  ["mustard-oil", "Mustard Oil", "Staples", "Demo Pantry", ["sarson tel", "mustard oil"], "l", [["1 L", 14800, 16500]]],
  ["bread", "White Bread", "Staples", "Demo Bakery", ["bread", "double roti"], "piece", [["400 g loaf", 4000, 4500]]],
  ["milk", "Toned Milk", "Dairy", "Demo Dairy", ["doodh", "milk"], "l", [["500 ml", 3000, 3300], ["1 L", 5800, 6300]]],
  ["curd", "Fresh Curd", "Dairy", "Demo Dairy", ["dahi", "curd"], "kg", [["400 g", 3800, 4200]]],
  ["paneer", "Fresh Paneer", "Dairy", "Demo Dairy", ["paneer"], "kg", [["200 g", 8500, 9500]]],
  ["eggs", "Farm Eggs", "Dairy", "Demo Poultry", ["ande", "eggs"], "piece", [["6 pieces", 5400, 6000], ["12 pieces", 10500, 11500]]],
  ["potato", "Potato", "Produce", "Demo Fresh", ["aloo", "potato"], "kg", [["1 kg", 3000, 3500]]],
  ["onion", "Onion", "Produce", "Demo Fresh", ["pyaz", "onion"], "kg", [["1 kg", 3500, 4000]]],
  ["tomato", "Tomato", "Produce", "Demo Fresh", ["tamatar", "tomato"], "kg", [["1 kg", 4000, 4500]]],
  ["cauliflower", "Cauliflower", "Produce", "Demo Fresh", ["gobhi", "cauliflower"], "piece", [["1 piece", 3500, 4000]]],
  ["spinach", "Spinach", "Produce", "Demo Fresh", ["palak", "spinach"], "bunch", [["1 bunch", 2500, 3000]]],
  ["banana", "Banana", "Produce", "Demo Fresh", ["kela", "banana"], "dozen", [["6 pieces", 3000, 3500]]],
  ["apple", "Apple", "Produce", "Demo Fresh", ["seb", "apple"], "kg", [["500 g", 9000, 10500]]],
  ["biscuits", "Tea Biscuits", "Snacks", "Demo Snacks", ["biscuit", "biscuits"], "pack", [["1 pack", 1000, 1200]]],
  ["namkeen", "Mixed Namkeen", "Snacks", "Demo Snacks", ["namkeen"], "g", [["200 g", 3500, 4000]]],
  ["tea", "Leaf Tea", "Beverages", "Demo Drinks", ["chai patti", "tea"], "g", [["250 g", 8500, 9500]]],
  ["bottled-water", "Packaged Drinking Water", "Beverages", "Demo Drinks", ["pani", "water"], "l", [["1 L", 2000, 2500]]],
  ["dishwash", "Dishwash Bar", "Household", "Demo Home", ["bartan sabun", "dishwash"], "piece", [["1 piece", 2000, 2500]]],
  ["bathing-soap", "Bathing Soap", "Personal Care", "Demo Care", ["sabun", "soap"], "piece", [["1 piece", 3000, 3500]]],
];

async function one(db, sql, params) {
  const result = await db.query(sql, params);
  return result.rows[0] || null;
}

async function seedDemo(db) {
  const password = process.env.DEMO_SEED_PASSWORD;
  if (!password || Buffer.byteLength(password, "utf8") < 8 || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Set DEMO_SEED_PASSWORD in backend/.env (8–72 bytes) before running npm run seed:demo.");
  }
  const passwordHash = await bcrypt.hash(password, 10);
  const area = await one(db, `INSERT INTO service_areas (name, slug, state, is_active)
    VALUES ($1, $2, $3, TRUE) ON CONFLICT (slug) DO UPDATE SET is_active = TRUE
    RETURNING id;`, [AREA.name, AREA.slug, AREA.state]);
  const zoneIds = [];
  for (const name of ZONES) {
    const zone = await one(db, `INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, is_active)
      VALUES ($1, $2, 'town', 'on_demand', TRUE)
      ON CONFLICT (service_area_id, name) DO UPDATE SET is_active = TRUE RETURNING id;`, [area.id, name]);
    zoneIds.push(zone.id);
  }
  const categoryIds = {};
  for (const name of CATEGORIES) {
    const found = await one(db, "SELECT id FROM categories WHERE LOWER(name) = LOWER($1) ORDER BY parent_id NULLS FIRST LIMIT 1;", [name]);
    if (!found) throw new Error(`Missing category '${name}'. Run npm run seed first.`);
    categoryIds[name] = found.id;
  }

  const vendorIds = {};
  for (const shop of SHOPS) {
    const phone = normalizePhone(shop.phone);
    const email = `demo.${shop.slug}@vendors.example.test`;
    let user = await one(db, "SELECT id FROM users WHERE LOWER(email) = LOWER($1);", [email]);
    if (!user) user = await one(db, `INSERT INTO users (name, email, phone, password_hash, role, is_active, password_changed_at)
      VALUES ($1, $2, $3, $4, 'vendor', TRUE, NOW()) RETURNING id;`, [shop.owner, email, phone, passwordHash]);
    else await db.query("UPDATE users SET name=$2, is_active=TRUE, password_hash=$3 WHERE id=$1;", [user.id, shop.owner, passwordHash]);
    let vendor = await one(db, "SELECT id FROM vendors WHERE user_id=$1;", [user.id]);
    if (!vendor) vendor = await one(db, `INSERT INTO vendors (user_id, business_name, owner_name, phone, email, status)
      VALUES ($1, $2, $3, $4, $5, 'active') RETURNING id;`, [user.id, shop.name, shop.owner, phone, email]);
    else await db.query("UPDATE vendors SET business_name=$2, owner_name=$3, phone=$4, status='active' WHERE id=$1;", [vendor.id, shop.name, shop.owner, phone]);
    vendorIds[shop.slug] = vendor.id;

    let store = await one(db, "SELECT id FROM stores WHERE vendor_id=$1 AND name=$2;", [vendor.id, shop.name]);
    if (!store) store = await one(db, `INSERT INTO stores (source_type, vendor_id, service_area_id, name, phone, address_line, status, is_accepting_orders)
      VALUES ('partner_store', $1, $2, $3, $4, $5, 'active', TRUE) RETURNING id;`, [vendor.id, area.id, shop.name, phone, shop.address]);
    else await db.query("UPDATE stores SET status='active', is_accepting_orders=TRUE WHERE id=$1;", [store.id]);
    shop.storeId = store.id;
    for (const zoneId of zoneIds) await db.query("INSERT INTO store_service_zones (store_id, zone_id) VALUES ($1,$2) ON CONFLICT DO NOTHING;", [store.id, zoneId]);
    for (let day = 0; day < 7; day++) await db.query(`INSERT INTO store_hours (store_id, day_of_week, opens_at, closes_at)
      VALUES ($1,$2,'08:00','21:00') ON CONFLICT (store_id,day_of_week) DO NOTHING;`, [store.id, day]);
  }

  // A customer and rider make profile/address/role screens useful as well.
  const customerPhone = normalizePhone("7000000191");
  let customer = await one(db, "SELECT id FROM users WHERE LOWER(email)='demo.customer@example.test';", []);
  if (!customer) customer = await one(db, `INSERT INTO users (name,email,phone,password_hash,role,is_active,password_changed_at)
    VALUES ('Demo Customer','demo.customer@example.test',$1,$2,'customer',TRUE,NOW()) RETURNING id;`, [customerPhone,passwordHash]);
  else await db.query("UPDATE users SET is_active=TRUE,password_hash=$2 WHERE id=$1;",[customer.id,passwordHash]);
  const riderPhone = normalizePhone("7000000192");
  let rider = await one(db, "SELECT id FROM users WHERE LOWER(email)='demo.rider@example.test';", []);
  if (!rider) rider = await one(db, `INSERT INTO users (name,email,phone,password_hash,role,is_active,password_changed_at)
    VALUES ('Demo Rider','demo.rider@example.test',$1,$2,'delivery_partner',TRUE,NOW()) RETURNING id;`, [riderPhone,passwordHash]);
  else await db.query("UPDATE users SET is_active=TRUE,password_hash=$2 WHERE id=$1;",[rider.id,passwordHash]);
  await db.query(`INSERT INTO delivery_partners (user_id,service_area_id,vehicle_type,status,is_online)
    VALUES ($1,$2,'bicycle','active',FALSE) ON CONFLICT (user_id) DO UPDATE SET status='active';`, [rider.id,area.id]);
  const address = await one(db, "SELECT id FROM customer_addresses WHERE user_id=$1 AND label='Demo Home';", [customer.id]);
  if (!address) await db.query(`INSERT INTO customer_addresses (user_id,label,recipient_name,phone,address_line,landmark,zone_id,is_default)
    VALUES ($1,'Demo Home','Demo Customer',$2,'House 1, Demo Ward, Bilhaur','Near Demo Market',$3,TRUE);`, [customer.id,customerPhone,zoneIds[0]]);

  const variantIds = new Map();
  for (let pIndex = 0; pIndex < PRODUCTS.length; pIndex++) {
    const [slug,name,category,brand,aliases,baseUnit,variants] = PRODUCTS[pIndex];
    let product = await one(db, "SELECT id FROM products WHERE slug=$1;", [`demo-${slug}`]);
    if (!product) product = await one(db, `INSERT INTO products (category_id,name,slug,brand,description,search_aliases,is_active)
      VALUES ($1,$2,$3,$4,$5,$6,TRUE) RETURNING id;`, [categoryIds[category],name,`demo-${slug}`,brand,
      `Sample integration item for development only. Confirm actual brand, pack and price before launch.`,aliases]);
    const ids = [];
    for (let vIndex = 0; vIndex < variants.length; vIndex++) {
      const [variantName,price,mrp] = variants[vIndex];
      let variant = await one(db, "SELECT id FROM product_variants WHERE product_id=$1 AND name=$2;", [product.id,variantName]);
      const unitQuantity = Number((variantName.match(/[\d.]+/) || ["1"])[0]);
      const unitMatch = variantName.match(/\b(kg|g|ml|l|pieces?|pack|dozen|bunch)\b/i);
      const variantUnit = unitMatch ? ({ pieces: "piece", piece: "piece" }[unitMatch[1].toLowerCase()] || unitMatch[1].toLowerCase()) : baseUnit;
      if (!variant) variant = await one(db, `INSERT INTO product_variants (product_id,name,sku,base_unit,unit_quantity,sort_order,is_active)
        VALUES ($1,$2,$3,$4,$5,$6,TRUE) RETURNING id;`, [product.id,variantName,`DEMO-${slug.toUpperCase()}-${vIndex+1}`,variantUnit,unitQuantity,vIndex]);
      ids.push({ id: variant.id, price, mrp, productSlug: slug });
    }
    variantIds.set(slug,ids);
  }

  // Shop-specific listings. The produce shop focuses on produce; the dairy shop on dairy;
  // other shops carry broad ranges. Several listings are tracked to populate inventory UI.
  const produce = new Set(["potato","onion","tomato","cauliflower","spinach","banana","apple"]);
  const dairy = new Set(["milk","curd","paneer","eggs"]);
  let listingCount = 0;
  let inventoryCount = 0;
  for (const [pIndex,[slug,name,category,brand,aliases,baseUnit,variants]] of PRODUCTS.entries()) {
    const selectedShops = SHOPS.filter((shop) => {
      if (shop.slug === "sabzi") return produce.has(slug);
      if (shop.slug === "dairy") return dairy.has(slug) || ["bread","tea","sugar"].includes(slug);
      if (shop.slug === "general") return true;
      return pIndex % 2 === 0 || ["milk","rice","atta","tomato"].includes(slug);
    });
    for (const shop of selectedShops) for (const v of variantIds.get(slug)) {
      const tracked = shop.slug === "general" && (pIndex % 3 === 0);
      await db.query(`INSERT INTO store_listings (store_id,variant_id,price_paise,mrp_paise,stock_mode,is_available,is_active,low_stock_threshold)
        VALUES ($1,$2,$3,$4,$5,TRUE,TRUE,$6) ON CONFLICT (store_id,variant_id) DO NOTHING;`,
      [shop.storeId,v.id,v.price + (shop.slug === "mart" ? 200 : 0),v.mrp + (shop.slug === "mart" ? 200 : 0),tracked ? "tracked" : "untracked",tracked ? 5 : null]);
      listingCount++;
      if (tracked) {
        const existing = await one(db,"SELECT id FROM inventory_balances WHERE store_id=$1 AND variant_id=$2;",[shop.storeId,v.id]);
        if (!existing) {
          await recordMovement(db,{storeId:shop.storeId,variantId:v.id,type:"opening_balance",onHandChange:18 + (pIndex % 12),reason:"Demo opening stock for integration preview",referenceType:"demo_seed",referenceText:`DEMO-${slug.toUpperCase()}`});
          inventoryCount++;
        }
      }
    }
  }
  return { serviceArea: AREA.name, zones: zoneIds.length, vendors: SHOPS.length, stores: SHOPS.length,
    products: PRODUCTS.length, variants: [...variantIds.values()].reduce((sum, values) => sum + values.length, 0),
    listings: listingCount, trackedOpeningBalancesAdded: inventoryCount,
    demoLogins: ["demo.general@vendors.example.test", "demo.sabzi@vendors.example.test", "demo.dairy@vendors.example.test", "demo.mart@vendors.example.test", "demo.customer@example.test", "demo.rider@example.test"] };
}

async function main() {
  if (env.nodeEnv === "production") throw new Error("Demo data seeding is disabled in production.");
  if (env.nodeEnv !== "development") throw new Error("Set NODE_ENV=development to run the demo seeder.");
  await assertSchemaUpToDate();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const summary = await seedDemo(client);
    await client.query("COMMIT");
    console.log("Demo data seeded (all prices and stock are fixtures):", summary);
    console.log("All listed demo accounts use DEMO_SEED_PASSWORD from backend/.env.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
    await getPool().end();
  }
}

if (require.main === module) main().catch((error) => { console.error("Demo seeder failed:", error.message); process.exitCode = 1; });
module.exports = { seedDemo, PRODUCTS, SHOPS };
