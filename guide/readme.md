Apna Blinkit
PROJECT DECISIONS  /  Key insights from discussions through 1 December 2026
01 Project vision
A local grocery delivery marketplace initially serving Kannauj and Bilhaur, Uttar Pradesh, built for small-town and rural customers. Connect customers with trusted nearby shops and make everyday groceries accessible through convenient home delivery.
Positioning: “Apni dukaan, ab aapke ghar!” Inspired by Blinkit, Zepto, Instamart and BigBasket, but with an original, locally appropriate interface.



02 Business model
Initially operate in Kannauj and Bilhaur using a multi-vendor marketplace model without owning warehouses or dark stores.
Local shopkeepers manage their own inventory and fulfil orders, while delivery partners handle doorstep delivery.
One vendor per order is recommended for the initial version to simplify fulfilment and delivery operations.
Future expansion: Based on customer demand, profitability and operational growth, Apna Blinkit can establish its own warehouses or dark stores, manage its own inventory and operate a hybrid business model combining local vendors with company-owned inventory.
The platform should be designed to support expansion into additional towns and serviceable areas without requiring major architectural changes


03 Product ecosystem
The platform will consist of three mobile applications and one web-based Super Admin panel, connected through a centralized backend.
Customer app — Browse nearby stores and groceries, search products, manage cart, select delivery address, checkout, make payments and track orders.
Vendor app — Manage assigned products, pricing, inventory, store availability, incoming orders, order preparation and earnings.
Delivery partner app — Manage availability, accept assigned deliveries, pick up orders, navigate to customer addresses, update delivery status and track earnings.
Super Admin panel — Manage the entire marketplace, including vendors, product master, categories, customers, inventory, orders, delivery partners, payments, settlements and platform settings.
04 Technology
Component
Technology
Customer mobile app
Flutter
Vendor mobile app
Flutter
Delivery partner mobile app
Flutter
Super Admin web panel
Next.js
Shared backend
Node.js + Express.js
Database
MongoDB or PostgreSQL — yet to be finalized
API communication
REST APIs
Payment gateway
Razorpay (proposed)
Cloud infrastructure
AWS (proposed)












05  Final design direction
Deep Purple + Orange was selected, replacing the earlier teal palette. Use a consistent, simple, friendly visual style across screens, suitable for the local audience.


Primary
#6D28D9


Accent
#FF8A00


Background
#F8F7FC


Text
#222222


Surface
#FFFFFF

Typography: Rubik selected for the main interface; Noto Sans Devanagari for Hindi support. English/Hindi-friendly content, clear icons, easy navigation and consistent styling.


06 Core customer workflow
Set location → Browse/search groceries → Select nearby store → Browse products → Add to cart → Sign in / select address → Checkout → Place order → Track delivery.
Homepage concepts: grocery search, categories, nearby stores, product cards and cart. Categories include produce, dairy, staples, snacks, beverages, household and personal care.


07 Core Super Admin workflow
Super Admin Login → Dashboard → Manage vendors → Manage categories and products → Monitor inventory and pricing → Manage orders → Assign delivery partners → Track deliveries → Manage payments and settlements.
Core modules: dashboard, vendor management, product master, categories and subcategories, inventory, order management, customer management, delivery partners, payments, refunds, coupons and banners.
Vendor onboarding: Add vendor → Enter shop and owner details → Configure location → Assign products → Set pricing and stock → Activate store.
Order management: Receive order → Vendor confirmation → Packing → Assign delivery partner → Out for delivery → Delivered.
Platform settings: serviceable areas, delivery charges, minimum order value, payment methods, vendor commissions and store availability. These business rules are yet to be finalized.




















08 Core Vendor workflow
Vendor Login → Dashboard → Manage assigned products → Update pricing and stock → Receive orders → Accept/Reject orders → Prepare and pack orders → Hand over to delivery partner → View earnings and settlements.
Core modules: dashboard, product inventory, pricing, order management, store profile, availability, sales history and payment settlements.
Product management: Browse assigned products → Update selling price → Update stock quantity → Mark products available/unavailable.
Order management: New order received → Accept/Reject → Preparing → Packed → Ready for pickup → Handed over to delivery partner.
Store management: Update shop details, opening/closing hours and store availability.
Vendor permissions: Vendors can manage their own inventory, pricing and orders but cannot modify the central product master, platform settings or other vendors' data.
Vendor commission, payout frequency and order cancellation rules are yet to be finalized.













09 Core Delivery Partner workflow
Delivery Partner Login → Dashboard → Go Online → Receive assigned delivery → Accept order → Reach vendor store → Pick up order → Navigate to customer address → Deliver order → Confirm delivery → View earnings.
Core modules: dashboard, availability status, assigned orders, active deliveries, navigation, delivery history, earnings and profile management.
Delivery management: Order assigned → Accept/Reject → Reached store → Order picked up → Out for delivery → Reached customer → Delivered.
Payment handling: Collect cash for COD orders and confirm payment collection. For prepaid orders, complete delivery without collecting payment.
Availability management: Delivery partners can switch between online/offline status to indicate their availability for new orders.
Delivery permissions: Delivery partners can access only their assigned orders, necessary customer contact details, delivery addresses and their own earnings.
Delivery charges, partner incentives, assignment rules, payout frequency and delivery verification through OTP are yet to be finalized.


//CONNECTED PROJECTED
this project is linked with quickAdminPanel which is Superadmin 











