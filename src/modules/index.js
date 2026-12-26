const express = require("express");
const authRouter = require("./auth/auth.router");
const adminRouter = require("./admin/admin.router");
const category = require("./category/category.router");
const product = require("./product/product.router");
const serviceArea = require("./serviceArea/serviceArea.router");
const vendor = require("./vendor/vendor.router");
const store = require("./store/store.router");
const auditRouter = require("./audit/audit.router");
const rider = require("./rider/rider.router");
const user = require("./user/user.router");
const address = require("./address/address.router");
const listing = require("./listing/listing.router");
const inventory = require("./inventory/inventory.router");
const catalogue = require("./catalogue/catalogue.router");
const { requireRoles } = require("../middlewares/auth.middleware");
const cartRouter = require("./cart/cart.router");
const order = require("./order/order.router");
const deliveryRouter = require("./delivery/delivery.router");
const notifications = require("./notification/notification.router");
const offer = require("./offer/offer.router");
const finance = require("./finance/finance.router");
const vendorGrowth = require("./vendorGrowth/vendorGrowth.router");
const vendorOperations = require("./vendorOperations/vendorOperations.router");
const partnerAdmin = require("./partnerAdmin/partnerAdmin.router");

const router = express.Router();
const superAdmin = requireRoles("super_admin");

/** Wrap a router so every request to it must come from a Super Admin. */
function superAdminOnly(inner) {
  // mergeParams keeps ids from the mount path, e.g. /admin/stores/:id/listings.
  const wrapped = express.Router({ mergeParams: true });
  wrapped.use(superAdmin, inner);
  return wrapped;
}

router.use("/auth", authRouter);
router.use("/notifications", notifications);

// Super Admin operations. Every route under these is checked here once.
router.use("/admin/service-areas", superAdminOnly(serviceArea.adminRouter));
router.use("/admin/zones", superAdminOnly(serviceArea.zoneAdminRouter));
router.use("/admin/vendors", superAdminOnly(vendor.adminRouter));
router.use("/admin/stores/:id/listings", superAdminOnly(listing.adminStoreRouter));
router.use("/admin/stores", superAdminOnly(store.adminRouter));
router.use("/admin/listings/:id/stock-movements", superAdminOnly(inventory.adminListingRouter));
router.use("/admin/listings", superAdminOnly(listing.adminRouter));
router.use("/admin/stock-movements", superAdminOnly(inventory.adminRouter));
router.use("/admin/audit-logs", superAdminOnly(auditRouter));
router.use("/admin/orders", superAdminOnly(order.adminRouter));
router.use("/admin/delivery-tasks", superAdminOnly(deliveryRouter.adminRouter));
router.use("/admin/delivery-partners", superAdminOnly(rider.adminRouter));
router.use("/admin/users", superAdminOnly(user.adminRouter));
router.use("/admin/categories", superAdminOnly(category.adminRouter));
router.use("/admin/products", superAdminOnly(product.adminRouter));
router.use("/admin/variants", superAdminOnly(product.variantAdminRouter));
router.use("/admin/offers", superAdminOnly(offer.adminRouter));
router.use("/admin/support-tickets", superAdminOnly(partnerAdmin.supportRouter));
router.use("/admin/product-requests", superAdminOnly(partnerAdmin.productRequestRouter));
router.use("/admin/payouts", superAdminOnly(partnerAdmin.payoutRouter));
router.use("/admin/cod-deposits", superAdminOnly(partnerAdmin.codDepositRouter));
router.use("/admin/reviews", superAdminOnly(partnerAdmin.reviewRouter));
router.use("/admin", adminRouter);

// Customer app.
router.use("/customer/addresses", requireRoles("customer"), address.customerRouter);
router.use("/customer/cart", requireRoles("customer"), cartRouter);
router.use("/customer/checkout", requireRoles("customer"), order.checkoutRouter);
router.use("/customer/orders", requireRoles("customer"), order.customerRouter);

// Vendor and rider onboarding (runs before a full session exists; guarded by signed onboarding JWT).
router.use("/auth/vendor/onboarding", vendor.onboardingRouter);
router.use("/auth/rider/onboarding", rider.onboardingRouter);

// Vendor app.
router.use("/vendor/stores/:id/listings", requireRoles("vendor"), listing.vendorStoreRouter);
router.use("/vendor/stores/:id/offers", requireRoles("vendor"), offer.vendorStoreRouter);
router.use("/vendor/stores", requireRoles("vendor"), store.vendorRouter);
router.use("/vendor/listings/:id/stock-movements", requireRoles("vendor"), inventory.vendorListingRouter);
router.use("/vendor/listings", requireRoles("vendor"), listing.vendorRouter);
router.use("/vendor/offers", requireRoles("vendor"), offer.vendorRouter);
router.use("/vendor/orders", requireRoles("vendor"), order.vendorRouter);
router.use("/vendor/bank-account", requireRoles("vendor"), finance.bankRouter);
router.use("/vendor/earnings", requireRoles("vendor"), finance.earningsRouter);
router.use("/vendor/transactions", requireRoles("vendor"), finance.transactionsRouter);
router.use("/vendor/settlements", requireRoles("vendor"), finance.settlementsRouter);
router.use("/vendor/catalog", requireRoles("vendor"), vendorGrowth.catalogRouter);
router.use("/vendor/product-requests", requireRoles("vendor"), vendorGrowth.productRequestsRouter);
router.use("/vendor/stores/:id/categories", requireRoles("vendor"), vendorGrowth.storeCategoriesRouter);
router.use("/vendor/stores/:id/analytics", requireRoles("vendor"), vendorGrowth.storeAnalyticsRouter);
router.use("/vendor/stores/:id/reviews", requireRoles("vendor"), vendorOperations.storeReviewsRouter);
router.use("/vendor/reviews", requireRoles("vendor"), vendorOperations.reviewsRouter);
router.use("/vendor/support/tickets", requireRoles("vendor"), vendorOperations.supportRouter);
router.use("/vendor/stores/:id/staff", requireRoles("vendor"), vendorOperations.storeStaffRouter);

// Public reads for the customer app.
router.use("/service-areas", serviceArea.publicRouter);
// Shop-first browsing (D-026): shops for a zone, a shop's products, search across shops.
router.use("/stores", catalogue.storeRouter);
router.use("/search", catalogue.searchRouter);
router.use("/categories", category.publicRouter);
router.use("/delivery", deliveryRouter);

module.exports = router;
