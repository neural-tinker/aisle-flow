/*!
 * Aisle Flow (aisle-flow)
 * @version 2.0.8
 * @author neural-tinker
 * @license MIT
 * Copyright (c) 2026 neural-tinker
 * Bundled Lovelace card module for Home Assistant custom integration (HACS & HA Marketplace).
 */

const CARD_TAG = "aisle-flow";
const EDITOR_TAG = `${CARD_TAG}-editor`;
const CARD_TITLE = "Aisle Flow";
const CARD_VERSION = "2.0.8";
const CARD_DESCRIPTION =
  "Multi-store shared grocery list card with custom aisles, offline staple lookup, household history, and real-time household sync.";
const CARD_PREFIX = "aisle_flow";
const STORAGE_PREFIX = "aisle_flow";
const SESSION_UI_PREFIX = "aisle_flow_ui";
const SESSION_LAST_UID_KEY = "aisle_flow_last_uid";
const USER_ORDER_KEY = "aisle_flow_store_order";
const USER_PREFS_KEY = "aisle_flow_user_prefs";
const USER_STATE_CACHE_PREFIX = "aisle_flow_state_cache";
const OFFLINE_QUEUE_PREFIX = "aisle_flow_pending_ops";
const SANDBOX_STORE_KEY = "aisle_flow_sandbox_store";
const SYNC_CHANNEL_NAME = "aisle_flow_live_sync";
const ASSET_BASE_URL = "/aisle_flow_static/assets";
const SAVE_DEBOUNCE_MS = 500;
const SIGNED_URL_REFRESH_MS = 240000;
const PURCHASE_RETENTION_MIN_DAYS = 400;
const MAX_PURCHASE_EVENTS_PER_ITEM = 250;
const CARD_FRAMING_KEYS = Object.freeze([
  "title",
  "show_header",
  "haptics",
  "height_mode",
  "card_height",
  "compact_density",
]);

let lastKnownActiveUserId = null;
const memoryStateCacheByUser = new Map();

const INLINE_ASSETS = Object.freeze({});

const ADMIN_SUBLOCKS = Object.freeze([
  {
    key: "admin_lock_card_settings",
    label: "Block card & global settings",
    subtitle:
      "Hide Card Display, History Retention & Undo settings for non-admins (personal preferences stay unlocked)",
    defaultValue: true,
  },
  {
    key: "admin_lock_global_history",
    label: "Block global history editing (drawer)",
    subtitle: "Hide Manage Household History in the settings drawer for non-admins",
    defaultValue: true,
  },
  {
    key: "admin_lock_inlist_history",
    label: "Block in-list history deletion (\u00d7)",
    subtitle:
      "Hide the \u00d7 delete button on history suggestions inside lists & Quick Add",
    defaultValue: false,
  },
  {
    key: "admin_lock_list_creation",
    label: "Block non-admin list creation",
    subtitle:
      "Hide + List & prevent non-admins from creating private or shared store lists",
    defaultValue: false,
  },
]);

const ADMIN_SUBLOCK_KEYS = Object.freeze(ADMIN_SUBLOCKS.map((s) => s.key));

const DEFAULT_CONFIG = Object.freeze({
  type: `custom:${CARD_TAG}`,
  card_id: null,
  title: "Aisle Flow",
  show_header: true,
  haptics: true,
  height_mode: "auto",
  card_height: 520,
  compact_density: false,
  admin_control_only: true,
  admin_lock_card_settings: true,
  admin_lock_global_history: true,
  admin_lock_inlist_history: false,
  admin_lock_list_creation: false,
  history_expiration_days: 180,
  history_max_items: 400,
  undo_timeout_sec: 10,
});

function normalizeAdminLockFields(rawConfig) {
  const src = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
  let master =
    src.admin_control_only !== undefined
      ? Boolean(src.admin_control_only)
      : DEFAULT_CONFIG.admin_control_only;
  const sublocks = {};
  for (const def of ADMIN_SUBLOCKS) {
    sublocks[def.key] =
      src[def.key] !== undefined ? Boolean(src[def.key]) : def.defaultValue;
  }
  if (!master) {
    for (const key of ADMIN_SUBLOCK_KEYS) {
      sublocks[key] = false;
    }
  } else if (!ADMIN_SUBLOCK_KEYS.some((key) => sublocks[key])) {
    master = false;
  }
  return {
    admin_control_only: master,
    ...sublocks,
  };
}

const EDITOR_SCHEMA = Object.freeze([
  {
    key: "admin_control_only",
    label: "Admin Control Lock",
    subtitle:
      "Admins only \u00b7 Restrict selected features for non-admin household users",
    type: "boolean",
    adminOnly: true,
    prominentCard: true,
  },
  {
    key: "title",
    label: "Card Title",
    type: "text",
    placeholder: "Aisle Flow",
  },
  {
    key: "show_header",
    label: "Show Root Header Title",
    type: "boolean",
  },
  {
    key: "haptics",
    label: "Haptic Feedback",
    type: "boolean",
  },
  {
    key: "height_mode",
    label: "Card Height Mode",
    type: "select",
    options: [
      { value: "auto", label: "Auto (Full-Screen on Panel & Cast)" },
      { value: "fullscreen", label: "Always Full-Screen Height" },
      { value: "fixed", label: "Always Fixed Height" },
    ],
  },
  {
    key: "card_height",
    label: "Fixed Card Height",
    type: "range",
    min: 300,
    max: 800,
    step: 20,
    unit: "px",
  },
  {
    key: "compact_density",
    label: "Compact Row Spacing",
    type: "boolean",
  },
  {
    key: "history_expiration_days",
    label: "History Retention Age",
    type: "range",
    min: 30,
    max: 365,
    step: 5,
    unit: "d",
  },
  {
    key: "history_max_items",
    label: "History Max Item Cap",
    type: "range",
    min: 50,
    max: 500,
    step: 10,
    unit: " items",
  },
  {
    key: "undo_timeout_sec",
    label: "Checkout Undo Window",
    type: "range",
    min: 5,
    max: 30,
    step: 1,
    unit: "s",
  },
]);

const DEFAULT_AISLES = Object.freeze([
  { id: "produce", name: "Produce", is_default: true },
  { id: "bakery", name: "Bakery", is_default: true },
  { id: "meat-seafood", name: "Meat & Seafood", is_default: true },
  { id: "deli", name: "Deli", is_default: true },
  { id: "dairy-eggs", name: "Dairy & Eggs", is_default: true },
  { id: "frozen", name: "Frozen", is_default: true },
  { id: "pantry", name: "Pantry", is_default: true },
  { id: "beverages", name: "Beverages", is_default: true },
  { id: "snacks", name: "Snacks", is_default: true },
  { id: "household", name: "Household", is_default: true },
  { id: "personal-care", name: "Personal Care", is_default: true },
  { id: "uncategorized", name: "Uncategorized", is_default: true },
]);

const DEFAULT_AISLE_MAP = new Map(DEFAULT_AISLES.map((a) => [a.id, a.name]));

function isBuiltInAisle(aisle) {
  if (!aisle || typeof aisle !== "object") return false;
  return Boolean(aisle.is_default) || DEFAULT_AISLE_MAP.has(String(aisle.id || ""));
}

const STORE_ICON_PRESETS = Object.freeze([
  "mdi:cart-outline",
  "mdi:shopping-outline",
  "mdi:basket-outline",
  "mdi:storefront-outline",
  "mdi:sprout-outline",
  "mdi:food-apple-outline",
  "mdi:warehouse",
  "mdi:truck-delivery-outline",
  "mdi:leaf",
  "mdi:baguette",
  "mdi:pill",
  "mdi:paw",
]);

const MDI_SVG_PATHS = Object.freeze({
  "mdi:cart-outline":
    "M17 18a2 2 0 0 1 2 2 2 2 0 0 1-2 2 2 2 0 0 1-2-2c0-1.11.89-2 2-2M1 2h3.27l.94 2H20a1 1 0 0 1 1 1c0 .17-.05.34-.12.5l-3.58 6.47c-.34.61-1 1.03-1.75 1.03H8.1l-.9 1.63-.03.12a.25.25 0 0 0 .25.25H19v2H7a2 2 0 0 1-2-2c0-.35.09-.68.24-.96l1.36-2.45L3 4H1V2m6 16a2 2 0 0 1 2 2 2 2 0 0 1-2 2 2 2 0 0 1-2-2c0-1.11.89-2 2-2m9-7 2.78-5H6.14l2.36 5H16Z",
  "mdi:cart-check":
    "M9 20c0 1.11-.89 2-2 2s-2-.89-2-2 .9-2 2-2 2 .9 2 2m8-2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.89 2-2-.89-2-2-2m-9.8-3.37c-.03.12.06.25.2.25H19v2H7a2 2 0 0 1-2-2c0-.35.09-.68.24-.96l1.36-2.45L3 4H1V2h3.27l.94 2H11v2H6.14l2.36 5h7.05l3.15-5.69 1.74.97-3.29 5.95c-.34.61-1 1.03-1.75 1.03H8.1l-.9 1.62M15.5 9.5 12 6l1.41-1.41L15.5 6.67l4.59-4.59L21.5 3.5l-6 6Z",
  "mdi:shopping-outline":
    "M19 6h-2c0-2.8-2.2-5-5-5S7 3.2 7 6H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2m-7-3c1.7 0 3 1.3 3 3H9c0-1.7 1.3-3 3-3m7 17H5V8h14v12m-7-8c-1.7 0-3-1.3-3-3H7c0 2.8 2.2 5 5 5s5-2.2 5-5h-2c0 1.7-1.3 3-3 3Z",
  "mdi:basket-outline":
    "M5.5 21c-.78 0-1.46-.45-1.79-1.1L1.1 10.44L1 10a1 1 0 0 1 1-1h4.58l4.6-6.57a.997.997 0 0 1 1.65.01L17.42 9H22a1 1 0 0 1 1 1l-.04.29-2.67 9.61c-.33.65-1.01 1.1-1.79 1.1H5.5M12 4.74 9 9h6l-3-4.26M5.5 19h13l2.19-8H3.31L5.5 19m6.5-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z",
  "mdi:storefront-outline":
    "M18.36 9l.6 3H5.04l.6-3h12.72M20 4H4v2h16V4m0 3H4l-1 5v2h1v6h10v-6h4v6h2v-6h1v-2l-1-5M6 18v-4h6v4H6Z",
  "mdi:sprout-outline":
    "M17 3c3.31 0 6 2.69 6 6 0 2.97-2.16 5.44-5 5.92V21h-2v-6.09c-1.3-.22-2.47-.86-3.35-1.78-.88.92-2.05 1.56-3.35 1.78V21H7v-6.08C4.16 14.44 2 11.97 2 9c0-3.31 2.69-6 6-6 1.66 0 3.16.67 4.24 1.76C13.32 3.67 15.34 3 17 3M8 5C5.79 5 4 6.79 4 9s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4m9 0c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4Z",
  "mdi:food-apple-outline":
    "M20 10c2 3-3 12-5 12s-2-1-3-1-1 1-3 1-7-9-5-12 5-3 7-2V5C5.38 8.07 4.11 3.78 4.11 3.78S6.77.19 11 5V3h2v5c2-1 5-1 7 2m-8.71 9c.52-.25 1.15-.25 1.71-.25.56 0 1.19 0 1.71.25.79-.89 2.94-6.05 3.41-7.4-.69-.85-2.09-.98-3.83-.1L12 12.62l-2.29-1.12c-1.74-.88-3.14-.75-3.83.1.47 1.35 2.62 6.51 3.41 7.4Z",
  "mdi:warehouse":
    "M22 21V7L12 3 2 7v14h5v-9h10v9h5m-11-2H9v2h2v-2m2-3h-2v2h2v-2m2 3h-2v2h2v-2Z",
  "mdi:truck-delivery-outline":
    "M3 4a2 2 0 0 0-2 2v11h2a3 3 0 0 0 3 3 3 3 0 0 0 3-3h6a3 3 0 0 0 3 3 3 3 0 0 0 3-3h2v-5l-3-4h-3V4H3m0 2h12v9H9.22c-.55-.61-1.34-1-2.22-1s-1.67.39-2.22 1H3V6m14 4h2.5l1.96 2.5H17V10M6 15.5A1.5 1.5 0 0 1 7.5 17 1.5 1.5 0 0 1 6 18.5 1.5 1.5 0 0 1 4.5 17 1.5 1.5 0 0 1 6 15.5m12 0a1.5 1.5 0 0 1 1.5 1.5 1.5 1.5 0 0 1-1.5 1.5 1.5 1.5 0 0 1-1.5-1.5 1.5 1.5 0 0 1 1.5-1.5Z",
  "mdi:leaf":
    "M17 8C8 10 5.9 16.17 3.82 21.34l1.89.66.95-2.3c.48.17.98.3 1.34.3C19 20 22 3 22 3c-1 2-8 2.25-13 3.25S2 11.5 2 13.5s1.75 3.75 1.75 3.75C7 8 17 8 17 8Z",
  "mdi:baguette":
    "M19.63 3.65a4.5 4.5 0 0 0-6.36 0L3.65 13.27a4.5 4.5 0 0 0 6.36 6.36l9.62-9.62a4.5 4.5 0 0 0 0-6.36m-1.42 4.95-1.76 1.76-2.12-2.12 1.76-1.76a2.5 2.5 0 0 1 3.54 0 2.5 2.5 0 0 1-1.42 2.12m-4.59 1.77 2.12 2.12-2.12 2.12-2.12-2.12 2.12-2.12m-5 8.54a2.5 2.5 0 0 1-3.54-3.54l1.77-1.76 2.12 2.12 1.41-1.41-2.12-2.12 1.76-1.77 2.12 2.12-3.52 6.36Z",
  "mdi:pill":
    "M4.22 11.29l7.07-7.07a6 6 0 0 1 8.49 8.49l-7.07 7.07a6 6 0 0 1-8.49-8.49m1.42 1.42a4 4 0 0 0 5.65 5.65l2.83-2.83-5.65-5.65-2.83 2.83Z",
  "mdi:paw":
    "M8.35 3c1.18-.17 2.43 1.12 2.79 2.9.36 1.77-.29 3.35-1.47 3.53-1.17.18-2.43-1.12-2.79-2.89-.36-1.77.3-3.36 1.47-3.54m7.15 0c1.18.18 1.83 1.77 1.47 3.54-.36 1.77-1.61 3.07-2.79 2.89-1.18-.18-1.83-1.76-1.47-3.53.36-1.78 1.61-3.07 2.79-2.9M3 7.6c1.14-.49 2.69.4 3.46 1.98.76 1.58.46 3.26-.68 3.75-1.15.49-2.7-.4-3.46-1.98C1.56 9.77 1.85 8.09 3 7.6m18 0c1.15.49 1.44 2.17.68 3.75-.76 1.58-2.31 2.47-3.46 1.98-1.14-.49-1.44-2.17-.68-3.75.77-1.58 2.32-2.47 3.46-1.98m-1.66 10.63c.48 1.07-.32 2.45-1.76 2.72-1.88.36-3.65-.85-5.58-.85-1.93 0-3.7 1.21-5.58.85-1.44-.27-2.24-1.65-1.76-2.72.88-1.95 2.79-2.86 4.02-4.88.81-1.33 1.84-2.35 3.32-2.35s2.51 1.02 3.32 2.35c1.23 2.02 3.14 2.93 4.02 4.88Z",
  "mdi:pencil":
    "M20.71 7.04c.39-.39.39-1.04 0-1.41l-2.34-2.34c-.37-.39-1.02-.39-1.41 0l-1.84 1.83 3.75 3.75M3 17.25V21h3.75L17.81 9.93l-3.75-3.75L3 17.25Z",
  "mdi:pencil-outline":
    "M14.06 9.02l.92.92L5.92 19H5v-.92l9.06-9.06M17.66 3c-.25 0-.51.1-.7.29l-1.83 1.83 3.75 3.75 1.83-1.83c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.2-.2-.45-.29-.71-.29m-3.6 3.19L3 17.25V21h3.75L17.81 9.94l-3.75-3.75Z",
  "mdi:star":
    "M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27Z",
  "mdi:star-outline":
    "m12 15.39-3.76 2.27.99-4.28-3.32-2.88 4.38-.37L12 6.09l1.71 4.04 4.38.37-3.32 2.88.99 4.28M22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.64-7.03L22 9.24Z",
  "mdi:star-off-outline":
    "M20.84 22.73 15.92 17.81 12 15.45 8.24 17.72l1-4.28-3.33-2.88 2.13-.19L1.11 3.44 2.39 2.16l19.73 19.73-1.28.84M22 9.24l-7.19-.61L12 2 9.86 7.05l2.14 2.14.29-.69 1.71 4.04 4.38.37-2.61 2.26 1.46 1.46L22 9.24Z",
  "mdi:close":
    "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41Z",
  "mdi:check":
    "M21 7 9 19l-5.5-5.5 1.41-1.41L9 16.17 19.59 5.59 21 7Z",
  "mdi:dots-horizontal":
    "M16 12a2 2 0 0 1 2-2 2 2 0 0 1 2 2 2 2 0 0 1-2 2 2 2 0 0 1-2-2m-6 0a2 2 0 0 1 2-2 2 2 0 0 1 2 2 2 2 0 0 1-2 2 2 2 0 0 1-2-2m-6 0a2 2 0 0 1 2-2 2 2 0 0 1 2 2 2 2 0 0 1-2 2 2 2 0 0 1-2-2Z",
  "mdi:delete-outline":
    "M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12M8 9h8v10H8V9m7.5-5-1-1h-5l-1 1H5v2h14V4h-3.5Z",
  "mdi:cog":
    "M12 15.5A3.5 3.5 0 0 1 8.5 12 3.5 3.5 0 0 1 12 8.5a3.5 3.5 0 0 1 3.5 3.5 3.5 3.5 0 0 1-3.5 3.5m7.43-2.53c.04-.32.07-.64.07-.97s-.03-.66-.07-1l2.11-1.63c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.31-.61-.22l-2.49 1c-.52-.39-1.06-.73-1.69-.98l-.37-2.65A.506.506 0 0 0 14 2h-4c-.25 0-.46.18-.5.42l-.37 2.65c-.63.25-1.17.59-1.69.98l-2.49-1c-.22-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64L4.57 11c-.04.34-.07.67-.07 1s.03.65.07.97l-2.11 1.66c-.19.15-.25.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1.01c.52.4 1.06.74 1.69.99l.37 2.65c.04.24.25.42.5.42h4c.25 0 .46-.18.5-.42l.37-2.65c.63-.26 1.17-.59 1.69-.99l2.49 1.01c.22.08.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.66Z",
  "mdi:magnify-minus-outline":
    "M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5m-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14M7 9h5v1H7V9Z",
});

/* -------------------------------------------------------------------------- */
/* Bundled Offline Grocery Dictionary (~600 Common Grocery Staples)           */
/* -------------------------------------------------------------------------- */

const OFFLINE_DICTIONARY_BY_AISLE = Object.freeze({
  produce: [
    "Apples", "Honeycrisp Apples", "Granny Smith Apples", "Fuji Apples", "Gala Apples",
    "Avocados", "Bananas", "Bartlett Pears", "Blackberries", "Blueberries",
    "Raspberries", "Strawberries", "Cherries", "Seedless Grapes", "Red Grapes",
    "Green Grapes", "Lemons", "Limes", "Navel Oranges", "Mandarins",
    "Clementines", "Grapefruit", "Pineapple", "Mango", "Watermelon",
    "Cantaloupe", "Honeydew Melon", "Peaches", "Nectarines", "Plums",
    "Kiwi", "Pomegranate", "Figs", "Dates", "Tomatoes",
    "Cherry Tomatoes", "Grape Tomatoes", "Roma Tomatoes", "Heirloom Tomatoes", "Cucumbers",
    "English Cucumber", "Bell Peppers", "Red Bell Pepper", "Yellow Bell Pepper", "Green Bell Pepper",
    "Jalapeno Peppers", "Serrano Peppers", "Poblano Peppers", "Habanero Peppers", "Zucchini",
    "Yellow Squash", "Butternut Squash", "Acorn Squash", "Spaghetti Squash", "Eggplant",
    "Broccoli", "Broccoli Crowns", "Cauliflower", "Brussels Sprouts", "Asparagus",
    "Green Beans", "Snap Peas", "Snow Peas", "Carrots", "Baby Carrots",
    "Celery", "Radishes", "Beets", "Turnips", "Parsnips",
    "Russet Potatoes", "Yukon Gold Potatoes", "Red Potatoes", "Fingerling Potatoes", "Sweet Potatoes",
    "Yellow Onions", "Red Onions", "White Onions", "Sweet Onions", "Shallots",
    "Green Onions", "Scallions", "Leeks", "Garlic", "Fresh Ginger",
    "Romaine Lettuce", "Iceberg Lettuce", "Butter Lettuce", "Mixed Greens", "Spring Mix",
    "Baby Spinach", "Arugula", "Kale", "Green Cabbage", "Red Cabbage",
    "Napa Cabbage", "Bok Choy", "Mushrooms", "Cremini Mushrooms", "Portobello Mushrooms",
    "Shiitake Mushrooms", "Sweet Corn", "Artichokes", "Fennel", "Cilantro",
    "Flat-Leaf Parsley", "Fresh Basil", "Fresh Rosemary", "Fresh Thyme", "Fresh Dill",
    "Fresh Mint", "Chives", "Fresh Oregano", "Sage",
  ],
  bakery: [
    "Sourdough Bread", "Whole Wheat Bread", "Sandwich Bread", "Multigrain Bread", "Brioche Bread",
    "Rye Bread", "Ciabatta", "French Baguette", "Italian Bread", "Garlic Bread",
    "English Muffins", "Plain Bagels", "Everything Bagels", "Sesame Bagels", "Cinnamon Raisin Bagels",
    "Croissants", "Chocolate Croissants", "Dinner Rolls", "Hamburger Buns", "Hot Dog Buns",
    "Slider Buns", "Brioche Buns", "Pita Bread", "Naan", "Flour Tortillas",
    "Corn Tortillas", "Whole Wheat Tortillas", "Taco Shells", "Flatbread", "Focaccia",
    "Blueberry Muffins", "Banana Nut Muffins", "Cinnamon Rolls", "Scones", "Donuts",
    "Pound Cake", "Angel Food Cake", "Pie Crust", "Pizza Dough", "Breadcrumbs",
  ],
  "meat-seafood": [
    "Boneless Skinless Chicken Breasts", "Boneless Chicken Thighs", "Chicken Drumsticks", "Chicken Wings", "Whole Chicken",
    "Ground Chicken", "Ground Turkey", "Turkey Breast Cutlets", "Ground Beef", "Lean Ground Beef",
    "Ribeye Steak", "Sirloin Steak", "New York Strip Steak", "Filet Mignon", "Flank Steak",
    "Skirt Steak", "Chuck Roast", "Beef Stew Meat", "Beef Short Ribs", "Brisket",
    "Pork Chops", "Pork Tenderloin", "Pork Shoulder", "Baby Back Ribs", "Ground Pork",
    "Bacon", "Thick-Cut Bacon", "Turkey Bacon", "Breakfast Sausage", "Italian Sausage",
    "Chorizo", "Bratwurst", "Lamb Chops", "Ground Lamb", "Atlantic Salmon",
    "Wild Salmon Fillets", "Cod Fillets", "Halibut", "Tilapia", "Mahi Mahi",
    "Tuna Steaks", "Trout", "Sea Scallops", "Raw Shrimp", "Cooked Shrimp",
    "Crab Meat", "Mussels", "Clams",
  ],
  deli: [
    "Sliced Turkey Breast", "Honey Roasted Turkey", "Roast Beef", "Black Forest Ham", "Honey Ham",
    "Prosciutto", "Salami", "Genoa Salami", "Pepperoni", "Pastrami",
    "Rotisserie Chicken", "Sliced Provolone", "Sliced Swiss Cheese", "Sliced Havarti", "Sliced Gouda",
    "Fresh Mozzarella", "Burrata", "Brie", "Goat Cheese", "Feta Cheese",
    "Blue Cheese Crumbles", "Gorgonzola", "Parmigiano Reggiano", "Manchego", "Gruyere",
    "Hummus", "Roasted Red Pepper Hummus", "Guacamole", "Fresh Salsa", "Pico de Gallo",
    "Tzatziki", "Pesto", "Coleslaw", "Potato Salad", "Macaroni Salad",
    "Olives", "Kalamata Olives",
  ],
  "dairy-eggs": [
    "Large Eggs", "Organic Pasture Eggs", "Egg Whites", "Whole Milk", "2% Milk",
    "1% Milk", "Skim Milk", "Lactose-Free Milk", "Oat Milk", "Almond Milk",
    "Soy Milk", "Coconut Milk Beverage", "Heavy Whipping Cream", "Half & Half", "Coffee Creamer",
    "Buttermilk", "Unsalted Butter", "Salted Butter", "Plant-Based Butter", "Greek Yogurt",
    "Plain Yogurt", "Vanilla Yogurt", "Cottage Cheese", "Cream Cheese", "Sour Cream",
    "Ricotta Cheese", "Mascarpone", "Sharp Cheddar Cheese", "Mild Cheddar Cheese", "Shredded Mozzarella",
    "Shredded Mexican Blend", "Monterey Jack Cheese", "Colby Jack", "American Cheese", "Parmesan Cheese",
    "String Cheese", "Whipped Cream", "Orange Juice", "Cold Brew Concentrate", "Kefir",
  ],
  frozen: [
    "Frozen Blueberries", "Frozen Strawberries", "Frozen Mixed Berries", "Frozen Mango Chunks", "Frozen Peaches",
    "Frozen Peas", "Frozen Corn", "Frozen Broccoli", "Frozen Spinach", "Frozen Edamame",
    "Frozen Mixed Vegetables", "Stir-Fry Vegetable Blend", "French Fries", "Sweet Potato Fries", "Tater Tots",
    "Hash Browns", "Frozen Pizza", "Frozen Waffles", "Frozen Pancakes", "Frozen Burritos",
    "Potstickers", "Dumplings", "Chicken Nuggets", "Chicken Tenders", "Fish Sticks",
    "Veggie Burgers", "Meatballs", "Puff Pastry", "Phyllo Dough", "Vanilla Ice Cream",
    "Chocolate Ice Cream", "Strawberry Ice Cream", "Ice Cream Bars", "Fruit Popsicles", "Sorbet",
    "Ice Cubes",
  ],
  pantry: [
    "Extra Virgin Olive Oil", "Avocado Oil", "Vegetable Oil", "Canola Oil", "Sesame Oil",
    "Coconut Oil", "Cooking Spray", "Balsamic Vinegar", "Apple Cider Vinegar", "Red Wine Vinegar",
    "White Wine Vinegar", "Rice Vinegar", "All-Purpose Flour", "Bread Flour", "Whole Wheat Flour",
    "Almond Flour", "Cornstarch", "Granulated Sugar", "Brown Sugar", "Powdered Sugar",
    "Pure Maple Syrup", "Honey", "Local Wildflower Honey", "Agave Nectar", "Baking Powder",
    "Baking Soda", "Active Dry Yeast", "Vanilla Extract", "Cocoa Powder", "Chocolate Chips",
    "Rolled Oats", "Steel-Cut Oats", "Instant Oatmeal", "Granola", "Breakfast Cereal",
    "Pancake Mix", "Jasmine Rice", "Basmati Rice", "Brown Rice", "Arborio Rice",
    "Wild Rice", "Quinoa", "Couscous", "Farro", "Spaghetti",
    "Penne Pasta", "Rigatoni", "Fettuccine", "Macaroni", "Egg Noodles",
    "Ramen Noodles", "Rice Noodles", "Orzo", "Marinara Sauce", "Tomato Paste",
    "Crushed Tomatoes", "Diced Tomatoes", "Tomato Sauce", "Chicken Broth", "Beef Broth",
    "Vegetable Broth", "Coconut Milk", "Black Beans", "Pinto Beans", "Chickpeas",
    "Kidney Beans", "Cannellini Beans", "Refried Beans", "Lentils", "Canned Tuna",
    "Canned Salmon", "Artichoke Hearts", "Roasted Red Peppers", "Peanut Butter", "Almond Butter",
    "Strawberry Jam", "Raspberry Preserves", "Nutella", "Ketchup", "Yellow Mustard",
    "Dijon Mustard", "Mayonnaise", "Hot Sauce", "Sriracha", "Soy Sauce",
    "Tamari", "Worcestershire Sauce", "BBQ Sauce", "Teriyaki Sauce", "Fish Sauce",
    "Hoison Sauce", "Tahini", "Salsa", "Dill Pickles", "Capers",
    "Panko Breadcrumbs", "Taco Seasoning", "Kosher Salt", "Sea Salt", "Black Pepper",
    "Garlic Powder", "Onion Powder", "Smoked Paprika", "Ground Cumin", "Chili Powder",
    "Italian Seasoning", "Ground Cinnamon", "Cayenne Pepper", "Red Pepper Flakes", "Turmeric",
    "Curry Powder", "Bay Leaves", "Nutmeg",
  ],
  beverages: [
    "Coffee Beans", "Ground Coffee", "Espresso Roast", "Decaf Coffee", "Tea Bags",
    "Green Tea", "Chamomile Tea", "Black Tea", "Sparkling Water", "Mineral Water",
    "Club Soda", "Tonic Water", "Spring Water", "Apple Juice", "Cranberry Juice",
    "Lemonade", "Iced Tea", "Coconut Water", "Kombucha", "Ginger Beer",
    "Ginger Ale", "Cola", "Root Beer", "Electrolyte Drink", "Protein Shake",
    "Hot Cocoa Mix",
  ],
  snacks: [
    "Tortilla Chips", "Potato Chips", "Kettle Chips", "Pita Chips", "Pretzels",
    "Popcorn", "Microwave Popcorn", "Crackers", "Whole Grain Crackers", "Cheese Crackers",
    "Graham Crackers", "Rice Cakes", "Almonds", "Roasted Almonds", "Walnuts",
    "Pecans", "Cashews", "Pistachios", "Peanuts", "Macadamia Nuts",
    "Mixed Nuts", "Trail Mix", "Pumpkin Seeds", "Sunflower Seeds", "Chia Seeds",
    "Flaxseed", "Dried Cranberries", "Raisins", "Dried Apricots", "Dried Mango",
    "Granola Bars", "Protein Bars", "Fruit Snacks", "Applesauce Cups", "Dark Chocolate",
    "Milk Chocolate", "Cookies", "Chocolate Chip Cookies", "Beef Jerky",
  ],
  household: [
    "Paper Towels", "Toilet Paper", "Facial Tissues", "Napkins", "Dish Soap",
    "Dishwasher Pods", "Dishwasher Rinse Aid", "Sponges", "Trash Bags", "Recycling Bags",
    "Compostable Bags", "Zip-Top Storage Bags", "Freezer Bags", "Sandwich Bags", "Aluminum Foil",
    "Parchment Paper", "Plastic Wrap", "Wax Paper", "Laundry Detergent", "Fabric Softener",
    "Dryer Sheets", "Stain Remover", "Bleach", "All-Purpose Cleaner", "Glass Cleaner",
    "Disinfecting Wipes", "Bathroom Cleaner", "Floor Cleaner", "Hand Soap Refill", "AA Batteries",
    "AAA Batteries", "Light Bulbs", "Coffee Filters", "Matches",
  ],
  "personal-care": [
    "Toothpaste", "Toothbrushes", "Dental Floss", "Mouthwash", "Shampoo",
    "Conditioner", "Body Wash", "Bar Soap", "Hand Soap", "Deodorant",
    "Facial Cleanser", "Moisturizer", "Body Lotion", "Sunscreen", "Lip Balm",
    "Razors", "Shaving Cream", "Cotton Swabs", "Cotton Rounds", "Bandages",
    "Hand Sanitizer", "Contact Lens Solution", "Vitamins", "Ibuprofen", "Allergy Relief",
  ],
});

let cachedOfflineIndex = null;

function getOfflineDictionaryEntries() {
  if (cachedOfflineIndex) return cachedOfflineIndex;
  const entries = [];
  for (const [aisleId, items] of Object.entries(OFFLINE_DICTIONARY_BY_AISLE)) {
    for (const name of items) {
      entries.push({
        name,
        key: name.trim().toLowerCase(),
        aisle_id: aisleId,
      });
    }
  }
  cachedOfflineIndex = entries;
  return entries;
}

function findDictionaryAisleForName(rawName) {
  const key = String(rawName || "").trim().toLowerCase();
  if (!key) return null;
  const entries = getOfflineDictionaryEntries();
  const exact = entries.find((entry) => entry.key === key);
  return exact ? exact.aisle_id : null;
}

/* -------------------------------------------------------------------------- */
/* Utility & Data Model Helpers                                               */
/* -------------------------------------------------------------------------- */

function deepClone(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fallback to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function generateUniqueCardId() {
  return `${CARD_PREFIX}_${Math.random().toString(36).slice(2, 9)}`;
}

function generateEntityId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeItemKey(name) {
  return String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function isPurePositiveInteger(text) {
  const trimmed = String(text ?? "").trim();
  return /^\d+$/.test(trimmed) && parseInt(trimmed, 10) >= 1;
}

function getStorageKey(cardId) {
  return `${STORAGE_PREFIX}_${cardId || "default"}`;
}

function getUserOrderStorageKey(userId) {
  return `${USER_ORDER_KEY}_${userId || "local_user"}`;
}

function getUserPrefsStorageKey(userId) {
  return `${USER_PREFS_KEY}_${userId || "local_user"}`;
}

function readLocalUserPrefs(userId) {
  try {
    const raw = window.localStorage.getItem(getUserPrefsStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeLocalUserPrefs(userId, prefs) {
  try {
    window.localStorage.setItem(getUserPrefsStorageKey(userId), JSON.stringify(prefs));
  } catch (_) {
    // Ignore private-browsing quota limits
  }
}

function formatPurchaseDate(ts, hass = null) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  const dt = new Date(num);
  if (Number.isNaN(dt.getTime())) {
    return null;
  }
  const locale =
    (typeof hass?.locale?.language === "string" && hass.locale.language.trim()) ||
    (typeof navigator !== "undefined" && navigator.language) ||
    "en-US";
  try {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(dt);
  } catch (_) {
    return dt.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }
}

function normalizePurchaseEvents(rawPurchases, fallbackLastPurchased = null) {
  const purchases = [];
  const seenPairs = new Set();
  if (Array.isArray(rawPurchases)) {
    for (const rawEv of rawPurchases) {
      if (!rawEv || typeof rawEv !== "object") continue;
      const ts = Number(rawEv.ts);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      const roundedTs = Math.round(ts);
      const chkId =
        String(rawEv.checkout_id || "").trim() || `chk_${roundedTs.toString(16)}`;
      const pairKey = `${chkId}:${roundedTs}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      const rawQty = String(rawEv.quantity ?? "").trim();
      const rawUid = rawEv.user_id ? String(rawEv.user_id).trim() : "";
      purchases.push({
        checkout_id: chkId,
        ts: roundedTs,
        store_id: String(rawEv.store_id || "").trim(),
        store_name: String(rawEv.store_name || "").trim(),
        quantity: rawQty.length > 0 ? rawQty : "1",
        user_id: rawUid.length > 0 ? rawUid : null,
        user_name: String(rawEv.user_name || "").trim(),
      });
    }
  }

  if (purchases.length === 0 && fallbackLastPurchased !== null && fallbackLastPurchased !== undefined) {
    const fb = Number(fallbackLastPurchased);
    if (Number.isFinite(fb) && fb > 0) {
      const roundedFb = Math.round(fb);
      purchases.push({
        checkout_id: `legacy_${roundedFb.toString(16)}`,
        ts: roundedFb,
        store_id: "",
        store_name: "",
        quantity: "1",
        user_id: null,
        user_name: "",
      });
    }
  }

  purchases.sort((a, b) => a.ts - b.ts);
  const capped =
    purchases.length > MAX_PURCHASE_EVENTS_PER_ITEM
      ? purchases.slice(-MAX_PURCHASE_EVENTS_PER_ITEM)
      : purchases;
  const lastPurchased = capped.length > 0 ? capped[capped.length - 1].ts : null;
  return { purchases: capped, lastPurchased };
}

function readLocalConfigOverride(cardId) {
  try {
    const raw = window.localStorage.getItem(getStorageKey(cardId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeLocalConfigOverride(cardId, config) {
  try {
    window.localStorage.setItem(getStorageKey(cardId), JSON.stringify(config));
  } catch (_) {
    // Ignore private-browsing quota limits
  }
}

function clearLocalConfigOverride(cardId) {
  try {
    window.localStorage.removeItem(getStorageKey(cardId));
  } catch (_) {
    // Ignore storage errors
  }
}

function getPendingOpsStorageKey(userId) {
  return `${OFFLINE_QUEUE_PREFIX}_${userId || "local_user"}`;
}

function readPendingOps(userId) {
  try {
    const raw = window.localStorage.getItem(getPendingOpsStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((op) => op && typeof op === "object" && typeof op.action === "string")
      : [];
  } catch (_) {
    return [];
  }
}

function writePendingOps(userId, ops) {
  try {
    const key = getPendingOpsStorageKey(userId);
    if (!Array.isArray(ops) || ops.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(ops));
    }
  } catch (_) {
    // Ignore private-browsing quota limits
  }
}

function getUserStateCacheStorageKey(userId) {
  return `${USER_STATE_CACHE_PREFIX}_${userId}`;
}

function rememberSessionUserId(userId) {
  const clean = String(userId || "").trim();
  if (!clean || clean === "local_user") return;
  lastKnownActiveUserId = clean;
  try {
    window.sessionStorage.setItem(SESSION_LAST_UID_KEY, clean);
  } catch (_) {
    // Ignore storage errors
  }
}

function readSessionLastUserId() {
  if (lastKnownActiveUserId && lastKnownActiveUserId !== "local_user") {
    return lastKnownActiveUserId;
  }
  try {
    const raw = window.sessionStorage.getItem(SESSION_LAST_UID_KEY);
    if (raw && raw.trim() && raw.trim() !== "local_user") {
      lastKnownActiveUserId = raw.trim();
      return lastKnownActiveUserId;
    }
  } catch (_) {
    // Ignore storage errors
  }
  return null;
}

function sanitizeImageForLocalCache(img) {
  if (!img || typeof img !== "object" || !img.url) return null;
  const rawUrl = String(img.url);
  if (rawUrl.startsWith("data:") && rawUrl.length > 8192) {
    return null;
  }
  const cleanUrl = rawUrl.includes("/api/aisle_flow/image/")
    ? rawUrl.split("?")[0]
    : rawUrl;
  return {
    url: cleanUrl,
    image_id: img.image_id ? String(img.image_id) : null,
  };
}

function extractAisleFlowFramingSettings(cfg) {
  const src = cfg && typeof cfg === "object" ? cfg : {};
  const rawHeight = Number(src.card_height);
  return {
    title:
      typeof src.title === "string" ? src.title : DEFAULT_CONFIG.title,
    show_header: src.show_header !== false,
    haptics: src.haptics !== false,
    height_mode: ["auto", "fullscreen", "fixed"].includes(src.height_mode)
      ? src.height_mode
      : "auto",
    card_height: Number.isFinite(rawHeight)
      ? Math.min(800, Math.max(300, Math.round(rawHeight)))
      : DEFAULT_CONFIG.card_height,
    compact_density: Boolean(src.compact_density),
  };
}

function extractAisleFlowBaseConfig(rawCfg) {
  const src = rawCfg && typeof rawCfg === "object" ? rawCfg : {};
  const out = {};
  for (const k of CARD_FRAMING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(src, k)) {
      out[k] = src[k];
    }
  }
  const crev = Number(src.config_rev || 0);
  if (crev > 0) {
    out.config_rev = Math.trunc(crev);
  }
  return out;
}

function mergeAisleFlowCardSettings(rawLovelaceCfg, serverEntry) {
  const base = rawLovelaceCfg && typeof rawLovelaceCfg === "object" ? rawLovelaceCfg : {};
  const out = {};
  if (!serverEntry || typeof serverEntry !== "object" || !serverEntry.settings) {
    return out;
  }
  const lovelaceRev = Number(base.config_rev || 0);
  const entryRev = Number(serverEntry.updated_at || 0);
  if (lovelaceRev > 0 && lovelaceRev >= entryRev) {
    return out;
  }
  const snap =
    serverEntry.base_config && typeof serverEntry.base_config === "object"
      ? serverEntry.base_config
      : {};
  for (const k of CARD_FRAMING_KEYS) {
    const rawHas = Object.prototype.hasOwnProperty.call(base, k);
    const snapHas = Object.prototype.hasOwnProperty.call(snap, k);
    const editedInLovelace =
      rawHas !== snapHas || (rawHas && String(base[k]) !== String(snap[k]));
    if (
      !editedInLovelace &&
      Object.prototype.hasOwnProperty.call(serverEntry.settings, k)
    ) {
      out[k] = serverEntry.settings[k];
    }
  }
  return out;
}

function sanitizeStoreDataForLocalCache(storeData) {
  if (!storeData || typeof storeData !== "object") {
    return { schema_version: 1, lists: [], history: [] };
  }
  const lists = Array.isArray(storeData.lists)
    ? storeData.lists.map((store) => ({
        ...deepClone(store),
        items: Array.isArray(store.items)
          ? store.items.map((it) => ({
              ...deepClone(it),
              image: sanitizeImageForLocalCache(it.image),
            }))
          : [],
      }))
    : [];
  const history = Array.isArray(storeData.history)
    ? storeData.history.map((h) => ({
        ...deepClone(h),
        image: sanitizeImageForLocalCache(h.image),
      }))
    : [];
  return {
    schema_version: 5,
    lists,
    history,
  };
}

function readCachedUserState(userId) {
  const clean = String(userId || "").trim();
  if (!clean || clean === "local_user") return null;
  const inMem = memoryStateCacheByUser.get(clean);
  if (inMem && inMem.storeData) {
    return {
      storeData: deepClone(inMem.storeData),
      globalSettings: inMem.globalSettings ? deepClone(inMem.globalSettings) : null,
      cardSettings: inMem.cardSettings ? deepClone(inMem.cardSettings) : null,
    };
  }
  try {
    const raw = window.localStorage.getItem(getUserStateCacheStorageKey(clean));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.storeData && Array.isArray(parsed.storeData.lists)) {
      const entry = {
        storeData: parsed.storeData,
        globalSettings:
          parsed.globalSettings && typeof parsed.globalSettings === "object"
            ? parsed.globalSettings
            : null,
        cardSettings:
          parsed.cardSettings && typeof parsed.cardSettings === "object"
            ? parsed.cardSettings
            : null,
      };
      memoryStateCacheByUser.set(clean, deepClone(entry));
      return entry;
    }
  } catch (_) {
    // Ignore storage errors
  }
  return null;
}

function writeCachedUserState(
  userId,
  storeData,
  globalSettings = null,
  cardSettings = null
) {
  const clean = String(userId || "").trim();
  if (!clean || clean === "local_user" || !storeData || typeof storeData !== "object") {
    return;
  }
  memoryStateCacheByUser.set(clean, {
    storeData: deepClone(storeData),
    globalSettings: globalSettings ? deepClone(globalSettings) : null,
    cardSettings: cardSettings ? deepClone(cardSettings) : null,
  });
  try {
    const compactPayload = {
      updated_at: Date.now(),
      storeData: sanitizeStoreDataForLocalCache(storeData),
      globalSettings: globalSettings ? deepClone(globalSettings) : null,
      cardSettings: cardSettings ? deepClone(cardSettings) : null,
    };
    window.localStorage.setItem(
      getUserStateCacheStorageKey(clean),
      JSON.stringify(compactPayload)
    );
  } catch (_) {
    // Ignore private-browsing quota limits
  }
}

function readSandboxFallbackStore() {
  try {
    const raw = window.localStorage.getItem(SANDBOX_STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeSandboxFallbackStore(storeData) {
  try {
    window.localStorage.setItem(SANDBOX_STORE_KEY, JSON.stringify(storeData));
  } catch (_) {
    // Ignore storage errors
  }
}

function getUiSessionKey(cardId) {
  const path =
    typeof window !== "undefined" && window.location?.pathname
      ? window.location.pathname
      : "/";
  return `${SESSION_UI_PREFIX}:${path}:${cardId || "default"}`;
}

function readUiSessionState(cardId) {
  try {
    const raw = window.sessionStorage.getItem(getUiSessionKey(cardId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeUiSessionState(cardId, state) {
  try {
    window.sessionStorage.setItem(getUiSessionKey(cardId), JSON.stringify(state));
  } catch (_) {
    // Ignore storage errors
  }
}

function resolveAssetUrl(relativePath, hass = null) {
  const clean = String(relativePath || "").replace(/^\/+/, "");
  if (clean && Object.prototype.hasOwnProperty.call(INLINE_ASSETS, clean)) {
    return INLINE_ASSETS[clean];
  }

  try {
    if (
      typeof import.meta !== "undefined" &&
      import.meta.url &&
      /^https?:/i.test(import.meta.url) &&
      /\/(?:hacsfiles|local\/community|[a-z0-9_]+_static)\//i.test(import.meta.url)
    ) {
      const moduleDir = new URL("./", import.meta.url);
      return clean ? new URL(`assets/${clean}`, moduleDir).href : new URL("assets", moduleDir).href;
    }
  } catch (_) {
    // Fall through
  }

  const canonicalPath = clean ? `${ASSET_BASE_URL}/${clean}` : ASSET_BASE_URL;

  if (hass && typeof hass.hassUrl === "function") {
    try {
      const resolved = hass.hassUrl(canonicalPath);
      if (typeof resolved === "string" && resolved.length > 0) {
        return resolved;
      }
    } catch (_) {
      // Fall through
    }
  }

  if (typeof hass?.auth?.data?.hassUrl === "string" && hass.auth.data.hassUrl.length > 0) {
    try {
      return new URL(canonicalPath, hass.auth.data.hassUrl).href;
    } catch (_) {
      // Fall through
    }
  }

  try {
    if (
      typeof import.meta !== "undefined" &&
      import.meta.url &&
      /^https?:/i.test(import.meta.url)
    ) {
      return new URL(canonicalPath, import.meta.url).href;
    }
  } catch (_) {
    // Ignore blob: base URLs
  }

  return canonicalPath;
}

function cloneDefaultAisles() {
  return DEFAULT_AISLES.map((a) => ({ ...a }));
}

function createEmptyStoreData() {
  return {
    schema_version: 1,
    lists: [],
    history: [],
  };
}

function createDefaultStoreData() {
  const now = Date.now();
  const dayMs = 86400000;
  return {
    schema_version: 1,
    lists: [
      {
        id: "store_trader_joes",
        name: "Trader Joe's",
        icon: "mdi:shopping-outline",
        owner_id: null,
        owner_name: "Household",
        shared_user_ids: [],
        visible_aisles: cloneDefaultAisles(),
        hidden_aisles: [],
        items: [
          {
            id: "item_tj_1",
            name: "Avocados",
            description: "2 ripe + 1 firm",
            quantity: "3",
            aisle_id: "produce",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_2",
            name: "Honeycrisp Apples",
            description: "",
            quantity: "1.5 lb",
            aisle_id: "produce",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_3",
            name: "Sourdough Bread",
            description: "Sliced boule",
            quantity: "1",
            aisle_id: "bakery",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_4",
            name: "Greek Yogurt",
            description: "Plain whole milk",
            quantity: "2",
            aisle_id: "dairy-eggs",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_5",
            name: "Organic Pasture Eggs",
            description: "Brown dozen",
            quantity: "1",
            aisle_id: "dairy-eggs",
            image: null,
            checked: true,
          },
        ],
      },
      {
        id: "store_costco",
        name: "Costco Wholesale",
        icon: "mdi:cart-outline",
        owner_id: null,
        owner_name: "Household",
        shared_user_ids: [],
        visible_aisles: cloneDefaultAisles(),
        hidden_aisles: [],
        items: [
          {
            id: "item_co_1",
            name: "Wild Salmon Fillets",
            description: "Skin-on portions",
            quantity: "2 lb",
            aisle_id: "meat-seafood",
            image: null,
            checked: false,
          },
          {
            id: "item_co_2",
            name: "Extra Virgin Olive Oil",
            description: "Cold pressed",
            quantity: "1",
            aisle_id: "pantry",
            image: null,
            checked: false,
          },
          {
            id: "item_co_3",
            name: "Paper Towels",
            description: "12-roll pack",
            quantity: "1",
            aisle_id: "household",
            image: null,
            checked: false,
          },
        ],
      },
      {
        id: "store_farmers_mkt",
        name: "Farmers Market",
        icon: "mdi:sprout-outline",
        owner_id: null,
        owner_name: "Household",
        shared_user_ids: [],
        visible_aisles: cloneDefaultAisles(),
        hidden_aisles: [],
        items: [
          {
            id: "item_fm_1",
            name: "Heirloom Tomatoes",
            description: "",
            quantity: "4",
            aisle_id: "produce",
            image: null,
            checked: false,
          },
          {
            id: "item_fm_2",
            name: "Local Wildflower Honey",
            description: "Glass jar",
            quantity: "1",
            aisle_id: "pantry",
            image: null,
            checked: false,
          },
        ],
      },
    ],
    history: [
      {
        key: "avocados",
        name: "Avocados",
        default_aisle_id: "produce",
        store_aisle_overrides: {},
        last_description: "2 ripe + 1 firm",
        last_quantity: "3",
        image: null,
        last_used: now - dayMs * 1,
        last_purchased: now - dayMs * 1,
        purchases: [
          { checkout_id: "seed_chk_1", ts: now - dayMs * 19, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_2", ts: now - dayMs * 9, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_3", ts: now - dayMs * 1, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "oat milk",
        name: "Oat Milk",
        default_aisle_id: "dairy-eggs",
        store_aisle_overrides: {},
        last_description: "Unsweetened",
        last_quantity: "2",
        image: null,
        last_used: now - dayMs * 2,
        last_purchased: now - dayMs * 2,
        purchases: [
          { checkout_id: "seed_chk_4", ts: now - dayMs * 14, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_5", ts: now - dayMs * 2, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "sourdough bread",
        name: "Sourdough Bread",
        default_aisle_id: "bakery",
        store_aisle_overrides: {},
        last_description: "Sliced boule",
        last_quantity: "1",
        image: null,
        last_used: now - dayMs * 3,
        last_purchased: now - dayMs * 3,
        purchases: [
          { checkout_id: "seed_chk_6", ts: now - dayMs * 16, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "1", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_7", ts: now - dayMs * 3, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "1", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "coffee beans",
        name: "Coffee Beans",
        default_aisle_id: "beverages",
        store_aisle_overrides: {},
        last_description: "Medium roast whole bean",
        last_quantity: "1",
        image: null,
        last_used: now - dayMs * 5,
        last_purchased: now - dayMs * 5,
        purchases: [
          { checkout_id: "seed_chk_8", ts: now - dayMs * 5, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "1", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "sparkling water",
        name: "Sparkling Water",
        default_aisle_id: "beverages",
        store_aisle_overrides: {},
        last_description: "12-pack cans",
        last_quantity: "2",
        image: null,
        last_used: now - dayMs * 6,
        last_purchased: now - dayMs * 6,
        purchases: [
          { checkout_id: "seed_chk_9", ts: now - dayMs * 21, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_10", ts: now - dayMs * 6, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "2", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "boneless chicken thighs",
        name: "Boneless Chicken Thighs",
        default_aisle_id: "meat-seafood",
        store_aisle_overrides: {},
        last_description: "",
        last_quantity: "1.5 lb",
        image: null,
        last_used: now - dayMs * 8,
        last_purchased: now - dayMs * 8,
        purchases: [
          { checkout_id: "seed_chk_11", ts: now - dayMs * 8, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "1.5 lb", user_id: "local_user", user_name: "Household" },
        ],
      },
    ],
  };
}

function normalizeAisleEntry(rawAisle) {
  const id = String(rawAisle?.id || generateEntityId("aisle"));
  const builtInName = DEFAULT_AISLE_MAP.get(id);
  if (builtInName) {
    return {
      id,
      name: builtInName,
      is_default: true,
    };
  }
  return {
    id,
    name: String(rawAisle?.name || "Aisle").trim() || "Aisle",
    is_default: Boolean(rawAisle?.is_default),
  };
}

function normalizeStoreList(rawList) {
  const visible = Array.isArray(rawList?.visible_aisles) && rawList.visible_aisles.length > 0
    ? rawList.visible_aisles.map(normalizeAisleEntry)
    : cloneDefaultAisles();

  const hidden = Array.isArray(rawList?.hidden_aisles)
    ? rawList.hidden_aisles.map(normalizeAisleEntry)
    : [];

  if (
    !visible.some((a) => a.id === "uncategorized") &&
    !hidden.some((a) => a.id === "uncategorized")
  ) {
    visible.push({ id: "uncategorized", name: "Uncategorized", is_default: true });
  }

  const visibleIds = new Set(visible.map((a) => a.id));
  const items = Array.isArray(rawList?.items)
    ? rawList.items
        .filter((it) => it && typeof it.name === "string" && it.name.trim().length > 0)
        .map((it) => {
          const requestedAisle = String(it.aisle_id || "uncategorized");
          const resolvedAisle = visibleIds.has(requestedAisle) ? requestedAisle : "uncategorized";
          if (resolvedAisle === "uncategorized" && !visibleIds.has("uncategorized")) {
            const hiddenIdx = hidden.findIndex((a) => a.id === "uncategorized");
            if (hiddenIdx >= 0) {
              visible.push(hidden.splice(hiddenIdx, 1)[0]);
            } else {
              visible.push({ id: "uncategorized", name: "Uncategorized", is_default: true });
            }
            visibleIds.add("uncategorized");
          }
          const rawQty = String(it.quantity ?? "").trim();
          return {
            id: String(it.id || generateEntityId("item")),
            name: it.name.trim(),
            description: String(it.description || ""),
            quantity: rawQty.length > 0 ? rawQty : "1",
            aisle_id: resolvedAisle,
            image: it.image && typeof it.image === "object" && it.image.url
              ? { url: String(it.image.url), image_id: it.image.image_id ? String(it.image.image_id) : null }
              : null,
            checked: Boolean(it.checked),
            starred: Boolean(it.starred),
          };
        })
    : [];

  return {
    id: String(rawList?.id || generateEntityId("store")),
    name: String(rawList?.name || "Grocery Store").trim() || "Grocery Store",
    icon: String(rawList?.icon || "mdi:cart-outline").trim() || "mdi:cart-outline",
    owner_id: rawList?.owner_id ? String(rawList.owner_id) : null,
    owner_name: rawList?.owner_name ? String(rawList.owner_name) : "Household",
    shared_user_ids: Array.isArray(rawList?.shared_user_ids)
      ? Array.from(new Set(rawList.shared_user_ids.map(String).filter(Boolean)))
      : [],
    visible_aisles: visible,
    hidden_aisles: hidden,
    items,
  };
}

function normalizeStoreData(rawStoreData) {
  if (!rawStoreData || typeof rawStoreData !== "object") {
    return createEmptyStoreData();
  }
  const lists = Array.isArray(rawStoreData.lists)
    ? rawStoreData.lists.map(normalizeStoreList)
    : [];
  const history = Array.isArray(rawStoreData.history)
    ? rawStoreData.history
        .filter((h) => h && typeof h.name === "string" && h.name.trim().length > 0)
        .map((h) => {
          const cleanName = h.name.trim();
          const rawQty = String(h.last_quantity ?? "").trim();
          const { purchases, lastPurchased } = normalizePurchaseEvents(
            h.purchases,
            h.last_purchased
          );
          return {
            key: normalizeItemKey(h.key || cleanName),
            name: cleanName,
            default_aisle_id: String(h.default_aisle_id || "uncategorized"),
            store_aisle_overrides:
              h.store_aisle_overrides && typeof h.store_aisle_overrides === "object"
                ? { ...h.store_aisle_overrides }
                : {},
            last_description: String(h.last_description || ""),
            last_quantity: rawQty.length > 0 ? rawQty : "1",
            image: h.image && typeof h.image === "object" && h.image.url
              ? { url: String(h.image.url), image_id: h.image.image_id ? String(h.image.image_id) : null }
              : null,
            last_used: Number.isFinite(Number(h.last_used)) ? Number(h.last_used) : Date.now(),
            last_purchased: lastPurchased,
            purchases,
          };
        })
    : [];

  return {
    schema_version: 5,
    lists,
    history,
  };
}

function enforceHistoryRetention(storeData, expirationDaysRaw, maxItemsRaw) {
  const expDays = Math.min(365, Math.max(30, Number(expirationDaysRaw) || 180));
  const maxItems = Math.min(500, Math.max(50, Number(maxItemsRaw) || 400));
  const now = Date.now();
  const cutoff = now - expDays * 86400000;
  const purchaseCutoff = now - Math.max(expDays, PURCHASE_RETENTION_MIN_DAYS) * 86400000;

  const evictedImages = [];
  const valid = [];

  for (const entry of storeData.history || []) {
    const { purchases } = normalizePurchaseEvents(entry.purchases, entry.last_purchased);
    const prunedPurchases = purchases.filter((p) => p.ts >= purchaseCutoff);
    entry.purchases = prunedPurchases;
    entry.last_purchased =
      prunedPurchases.length > 0 ? prunedPurchases[prunedPurchases.length - 1].ts : null;

    if (entry.last_used >= cutoff || prunedPurchases.length > 0) {
      valid.push(entry);
    } else if (entry.image?.image_id) {
      evictedImages.push(entry.image.image_id);
    }
  }

  valid.sort(
    (a, b) =>
      Math.max(a.last_used || 0, a.last_purchased || 0) <
      Math.max(b.last_used || 0, b.last_purchased || 0)
        ? 1
        : -1
  );
  const kept = valid.slice(0, maxItems);
  for (const dropped of valid.slice(maxItems)) {
    if (dropped.image?.image_id) {
      evictedImages.push(dropped.image.image_id);
    }
  }

  storeData.history = kept;
  return evictedImages;
}

async function compressImageFile(file, maxDim = 600, maxBytes = 290 * 1024) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Unable to decode selected image"));
      el.src = objectUrl;
    });

    let width = img.naturalWidth || img.width || 300;
    let height = img.naturalHeight || img.height || 300;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, width, height);

    const encodeBlob = (mime, quality) =>
      new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), mime, quality);
      });

    let bestBlob = null;
    for (const mime of ["image/jpeg", "image/png"]) {
      for (const quality of [0.82, 0.68, 0.52, 0.38]) {
        const candidate = await encodeBlob(mime, quality);
        if (candidate && candidate.size > 0) {
          bestBlob = candidate;
          if (candidate.size <= maxBytes) {
            break;
          }
        }
      }
      if (bestBlob && bestBlob.size <= maxBytes) break;
    }

    if (!bestBlob) {
      throw new Error("Image compression failed");
    }

    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Failed reading compressed blob"));
      reader.readAsDataURL(bestBlob);
    });

    return { blob: bestBlob, dataUrl };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function createMdiIconElement(iconName, sizePx = 20) {
  const cleanIcon = String(iconName || "mdi:cart-outline").trim() || "mdi:cart-outline";
  if (typeof customElements !== "undefined" && customElements.get("ha-icon")) {
    const haIcon = document.createElement("ha-icon");
    haIcon.setAttribute("icon", cleanIcon);
    haIcon.style.cssText = `--mdc-icon-size:${sizePx}px;width:${sizePx}px;height:${sizePx}px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;`;
    return haIcon;
  }
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = `width:${sizePx}px;height:${sizePx}px;fill:currentColor;display:block;flex-shrink:0;`;
  const path = document.createElementNS(ns, "path");
  path.setAttribute(
    "d",
    MDI_SVG_PATHS[cleanIcon] || MDI_SVG_PATHS["mdi:cart-outline"]
  );
  svg.appendChild(path);
  return svg;
}

function hydrateFallbackHaIcons(root) {
  if (!root || (typeof customElements !== "undefined" && customElements.get("ha-icon"))) {
    return;
  }
  const ns = "http://www.w3.org/2000/svg";
  for (const el of root.querySelectorAll("ha-icon[icon]")) {
    const iconName = String(el.getAttribute("icon") || "").trim();
    const d = MDI_SVG_PATHS[iconName];
    if (!d) continue;
    const existingPath = el.querySelector("svg path");
    if (existingPath) {
      existingPath.setAttribute("d", d);
      continue;
    }
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText =
      "width:var(--mdc-icon-size,20px);height:var(--mdc-icon-size,20px);fill:currentColor;display:block;flex-shrink:0;";
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
    el.appendChild(svg);
  }
}

/**
 * Home Assistant Companion App Haptics (`window` `CustomEvent("haptic")`, zero audio).
 * Official HA `HapticType` values: "light", "medium", "heavy", "selection",
 * "success", "warning", "failure".
 */
const VALID_HAPTIC_TYPES = Object.freeze(
  new Set(["light", "medium", "heavy", "selection", "success", "warning", "failure"])
);
const HAPTIC_SELECTION_THROTTLE_MS = 50;
const HAPTIC_PENDING_DEFAULT_TTL_MS = 8000;
const HAPTIC_LONG_PRESS_MS = 450;

function isHapticTargetDisabled(el) {
  if (!el || typeof el !== "object") return true;
  if (el.disabled === true) return true;
  if (typeof el.matches === "function" && el.matches(":disabled")) return true;
  if (typeof el.getAttribute === "function" && el.getAttribute("aria-disabled") === "true") {
    return true;
  }
  if (typeof el.closest === "function" && el.closest("[disabled], [aria-disabled='true']")) {
    return true;
  }
  return false;
}

function dispatchCompanionHaptic(type = "light") {
  if (typeof window === "undefined" || !VALID_HAPTIC_TYPES.has(type)) return;
  window.dispatchEvent(new CustomEvent("haptic", { detail: type }));
}

/* -------------------------------------------------------------------------- */
/* Shared Visual Settings Editor (`aisle-flow-editor`)                        */
/* -------------------------------------------------------------------------- */

class AisleFlowEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._rawIncomingConfig = {};
    this._hass = null;
    this._lovelace = null;
    this._rendered = false;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
    this._hydratedBackendCardId = null;
    this._globalSettingsDebounceTimer = null;
    this._userPrefs = {
      userName: "Household Member",
      pinkify: false,
      showLastPurchased: false,
    };
  }

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const el = e.composedPath().find((n) => n?.dataset?.haptic);
        if (!el || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(el.dataset.haptic);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    if (this._config?.haptics === false) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (!VALID_HAPTIC_TYPES.has(type)) return;
    if (type === "selection") {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - (this._lastSelectionHaptic || 0) < HAPTIC_SELECTION_THROTTLE_MS) return;
      this._lastSelectionHaptic = now;
    }
    dispatchCompanionHaptic(type);
  }

  disconnectedCallback() {
    if (this._globalSettingsDebounceTimer) {
      clearTimeout(this._globalSettingsDebounceTimer);
      this._globalSettingsDebounceTimer = null;
    }
  }

  set hass(hass) {
    const prevIsAdmin = this._hass ? Boolean(this._hass.user?.is_admin) : null;
    const prevUid = this._hass?.user?.id || null;
    this._hass = hass;
    const nextIsAdmin = hass ? Boolean(hass.user?.is_admin) : null;
    const nextUid = hass?.user?.id || null;
    if (prevIsAdmin !== nextIsAdmin || prevUid !== nextUid) {
      if (hass?.user?.name) {
        this._userPrefs.userName = String(hass.user.name);
      }
      this._syncAdminVisibility();
      this._syncUserPrefsUI();
    }
    this._hydrateFromBackendIfNeeded();
  }

  get hass() {
    return this._hass;
  }

  set lovelace(lovelace) {
    this._lovelace = lovelace;
  }

  get lovelace() {
    return this._lovelace;
  }

  setUserPrefs(prefs = {}) {
    if (!prefs || typeof prefs !== "object") return;
    if (typeof prefs.userName === "string" && prefs.userName.trim()) {
      this._userPrefs.userName = prefs.userName.trim();
    }
    if (typeof prefs.pinkify === "boolean") {
      this._userPrefs.pinkify = prefs.pinkify;
    }
    if (typeof prefs.showLastPurchased === "boolean") {
      this._userPrefs.showLastPurchased = prefs.showLastPurchased;
    }
    this._syncUserPrefsUI();
    this._syncAdminVisibility();
  }

  _syncUserPrefsUI() {
    if (!this._rendered) return;
    const userPrefsWrap = this.shadowRoot.querySelector('[data-role="editor-user-prefs"]');
    if (userPrefsWrap) {
      userPrefsWrap.hidden = this.dataset?.liveDrawer !== "true";
    }
    const name = this._userPrefs.userName || this._hass?.user?.name || "Household Member";
    const pinkSub = this.shadowRoot.querySelector('[data-role="pinkify-pref-sub"]');
    if (pinkSub) {
      pinkSub.textContent = `Personal to ${name} \u00b7 Overrides HA theme with a colorful pink palette`;
    }
    const lpSub = this.shadowRoot.querySelector('[data-role="lp-pref-sub"]');
    if (lpSub) {
      lpSub.textContent = `Personal to ${name} \u00b7 Shows (date) after purchased item names`;
    }
    const pinkCb = this.shadowRoot.querySelector('[data-role="pinkify-checkbox"]');
    if (pinkCb) {
      pinkCb.checked = Boolean(this._userPrefs.pinkify);
    }
    const lpCb = this.shadowRoot.querySelector('[data-role="show-last-purchased-checkbox"]');
    if (lpCb) {
      lpCb.checked = Boolean(this._userPrefs.showLastPurchased);
    }
  }

  setConfig(config) {
    const incoming = deepClone(config || {});
    delete incoming.accent_color;
    delete incoming.pinkify_theme;
    delete incoming.store_data;
    this._rawIncomingConfig = deepClone(incoming);
    const merged = {
      ...deepClone(DEFAULT_CONFIG),
      ...incoming,
      type: `custom:${CARD_TAG}`,
      card_id: incoming.card_id || this._config.card_id || null,
    };
    this._config = {
      ...merged,
      ...normalizeAdminLockFields(merged),
    };

    if (!this._rendered) {
      this._buildDOM();
    }
    this._syncAdminVisibility();
    this._syncUserPrefsUI();
    this._syncControlsFromConfig();
    this._hydrateFromBackendIfNeeded();
  }

  async _hydrateFromBackendIfNeeded() {
    if (
      this.dataset?.liveDrawer === "true" ||
      typeof this._hass?.callWS !== "function"
    ) {
      return;
    }
    const cardId = this._config?.card_id || "default";
    if (this._hydratedBackendCardId === cardId) {
      return;
    }
    this._hydratedBackendCardId = cardId;
    try {
      const state = await this._hass.callWS({ type: "aisle_flow/get_state" });
      if (!state || typeof state !== "object") return;
      const slotKey = `${CARD_TAG}:${cardId}`;
      const framingOverlay = mergeAisleFlowCardSettings(
        this._rawIncomingConfig,
        state.card_settings?.[slotKey]
      );
      const gs =
        state.global_settings && typeof state.global_settings === "object"
          ? state.global_settings
          : null;
      const next = {
        ...this._config,
        ...framingOverlay,
        ...(gs
          ? {
              ...normalizeAdminLockFields(gs),
              history_expiration_days:
                Number(gs.history_expiration_days) ||
                this._config.history_expiration_days,
              history_max_items:
                Number(gs.history_max_items) || this._config.history_max_items,
              undo_timeout_sec:
                Number(gs.undo_timeout_sec) || this._config.undo_timeout_sec,
            }
          : {}),
      };
      this._config = next;
      this._syncAdminVisibility();
      this._syncControlsFromConfig();
    } catch (_) {
      // Standalone mode or integration not yet loaded
    }
  }

  _isCurrentUserAdmin() {
    if (!this._hass) return true;
    return Boolean(this._hass.user?.is_admin);
  }

  _isCardSettingsLockedForNonAdmin() {
    if (this._isCurrentUserAdmin()) return false;
    return Boolean(
      this._config.admin_control_only &&
        this._config.admin_lock_card_settings !== false
    );
  }

  _syncAdminVisibility() {
    if (!this._rendered) return;
    const isAdmin = this._isCurrentUserAdmin();
    const cardLocked = this._isCardSettingsLockedForNonAdmin();
    const inLiveDrawer = this.dataset?.liveDrawer === "true";

    for (const el of this.shadowRoot.querySelectorAll('[data-admin-only="true"]')) {
      el.hidden = !isAdmin;
    }
    for (const el of this.shadowRoot.querySelectorAll('[data-card-setting="true"]')) {
      el.hidden = cardLocked;
    }
    const footer = this.shadowRoot.querySelector('[data-role="editor-footer"]');
    if (footer) {
      footer.hidden = cardLocked;
    }
    const userPrefsWrap = this.shadowRoot.querySelector('[data-role="editor-user-prefs"]');
    if (userPrefsWrap) {
      userPrefsWrap.hidden = !inLiveDrawer;
    }
    const prefsDivider = this.shadowRoot.querySelector('[data-role="user-prefs-divider"]');
    if (prefsDivider) {
      prefsDivider.hidden = !inLiveDrawer || cardLocked;
    }
  }

  _buildDOM() {
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          box-sizing: border-box;
          font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, Noto, system-ui, -apple-system, sans-serif));
          color: var(--primary-text-color, #212121);
        }
        :host([data-pinkify="true"]) {
          color-scheme: light;
        }
        .editor-root {
          display: flex;
          flex-direction: column;
          gap: 13px;
          padding: 0;
        }
        .control-row {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .control-row[hidden],
        .admin-lock-card[hidden],
        .editor-divider[hidden],
        .editor-footer[hidden],
        .user-prefs-stack[hidden] {
          display: none !important;
        }
        .user-prefs-stack {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .user-pref-card {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 12px;
          border-radius: 12px;
          border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.14));
          background: var(--secondary-background-color, #f5f5f5);
          cursor: pointer;
          user-select: none;
          box-sizing: border-box;
          transition: border-color 0.16s ease, background 0.16s ease;
        }
        .user-pref-card:hover {
          border-color: var(--primary-color, #03a9f4);
        }
        .pinkify-pref-card {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 12px;
          border-radius: 12px;
          border: 1.5px solid rgba(236, 72, 153, 0.44);
          background: linear-gradient(
            135deg,
            rgba(252, 231, 243, 0.42) 0%,
            rgba(250, 232, 255, 0.42) 52%,
            rgba(255, 237, 213, 0.36) 100%
          );
          cursor: pointer;
          user-select: none;
          box-sizing: border-box;
          transition: border-color 0.16s ease, box-shadow 0.16s ease;
        }
        .pinkify-pref-card:hover {
          border-color: #ec4899;
          box-shadow: 0 4px 14px rgba(236, 72, 153, 0.18);
        }
        .pinkify-pref-copy {
          display: flex;
          flex-direction: column;
          gap: 3px;
          min-width: 0;
          flex: 1;
        }
        .pinkify-pref-title {
          display: flex;
          align-items: center;
          gap: 7px;
          font-size: 13.5px;
          font-weight: 700;
          color: var(--primary-text-color, #212121);
        }
        .pinkify-pref-dots {
          display: inline-flex;
          align-items: center;
          gap: 3.5px;
          flex-shrink: 0;
        }
        .pinkify-pref-dots span {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          display: inline-block;
        }
        .pinkify-pref-sub {
          font-size: 11.5px;
          color: var(--secondary-text-color, #727272);
          line-height: 1.32;
        }
        .pinkify-checkbox {
          width: 20px;
          height: 20px;
          accent-color: #ec4899;
          cursor: pointer;
          flex-shrink: 0;
        }
        .user-pref-checkbox {
          width: 20px;
          height: 20px;
          accent-color: var(--primary-color, #03a9f4);
          cursor: pointer;
          flex-shrink: 0;
        }
        .control-row.inline {
          flex-direction: row;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .admin-lock-card {
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 10px 12px;
          border-radius: 12px;
          border: 1.5px solid var(--primary-color, #03a9f4);
          border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 48%, var(--divider-color, rgba(0, 0, 0, 0.2)));
          background: var(--secondary-background-color, rgba(3, 169, 244, 0.08));
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, var(--ha-card-background, var(--card-background-color, transparent)));
          box-sizing: border-box;
          transition: border-color 0.16s ease, box-shadow 0.16s ease;
        }
        .admin-lock-card:hover {
          border-color: var(--primary-color, #03a9f4);
          box-shadow: 0 4px 12px rgba(3, 169, 244, 0.16);
        }
        .admin-lock-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          cursor: pointer;
          user-select: none;
        }
        .admin-lock-copy {
          display: flex;
          flex-direction: column;
          gap: 3px;
          min-width: 0;
          flex: 1;
        }
        .admin-lock-title {
          font-size: 13.5px;
          font-weight: 700;
          color: var(--primary-text-color, #212121);
        }
        .admin-lock-sub {
          font-size: 11.5px;
          color: var(--secondary-text-color, #727272);
          line-height: 1.32;
        }
        .admin-lock-header input[type="checkbox"] {
          width: 20px;
          height: 20px;
        }
        .admin-sublocks {
          display: flex;
          flex-direction: column;
          gap: 6px;
          padding-top: 8px;
          border-top: 1px solid var(--divider-color, rgba(0, 0, 0, 0.14));
          transition: opacity 0.16s ease;
        }
        .admin-lock-card[data-master-locked="false"] .admin-sublocks {
          opacity: 0.64;
        }
        .admin-sublock-row {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 10px;
          padding: 6px 8px;
          border-radius: 8px;
          background: var(--ha-card-background, var(--card-background-color, rgba(255, 255, 255, 0.65)));
          border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.1));
          cursor: pointer;
          user-select: none;
          box-sizing: border-box;
        }
        .admin-sublock-row:hover {
          border-color: var(--primary-color, #03a9f4);
        }
        .admin-sublock-copy {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
          flex: 1;
        }
        .admin-sublock-title {
          font-size: 12.5px;
          font-weight: 600;
          color: var(--primary-text-color, #212121);
          line-height: 1.25;
        }
        .admin-sublock-sub {
          font-size: 11px;
          color: var(--secondary-text-color, #727272);
          line-height: 1.28;
        }
        .admin-sublock-row input[type="checkbox"] {
          width: 17px;
          height: 17px;
          margin-top: 2px;
        }
        .editor-divider {
          border: 0;
          border-top: 1px solid var(--divider-color, rgba(0, 0, 0, 0.14));
          margin: 2px 0;
          width: 100%;
        }
        .control-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-size: 13px;
          font-weight: 500;
          color: var(--primary-text-color, #212121);
        }
        .value-badge {
          font-variant-numeric: tabular-nums;
          font-size: 11.5px;
          font-weight: 600;
          padding: 2px 8px;
          border-radius: 999px;
          background: var(--secondary-background-color, rgba(3, 169, 244, 0.12));
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
          color: var(--primary-text-color, #212121);
        }
        input[type="text"],
        select {
          width: 100%;
          box-sizing: border-box;
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--input-idle-line-color, var(--divider-color, rgba(0, 0, 0, 0.22)));
          background: var(--ha-card-background, var(--card-background-color, #ffffff));
          color: var(--primary-text-color, #212121);
          font-size: 13px;
          outline: none;
        }
        input[type="text"]:focus,
        select:focus {
          border-color: var(--primary-color, #03a9f4);
        }
        button:focus-visible,
        input:focus-visible,
        select:focus-visible {
          outline: 2px solid var(--primary-color, #03a9f4);
          outline-offset: 2px;
        }
        input[type="range"] {
          width: 100%;
          accent-color: var(--primary-color, #03a9f4);
          cursor: pointer;
        }
        .color-wrap {
          display: flex;
          align-items: center;
          gap: 10px;
        }
        input[type="color"] {
          width: 40px;
          height: 30px;
          padding: 0;
          border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.22));
          border-radius: 6px;
          background: transparent;
          cursor: pointer;
        }
        input[type="checkbox"] {
          width: 18px;
          height: 18px;
          accent-color: var(--primary-color, #03a9f4);
          cursor: pointer;
          flex-shrink: 0;
        }
        .editor-footer {
          display: flex;
          justify-content: flex-end;
          padding-top: 10px;
          margin-top: 4px;
          border-top: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
        }
        .reset-btn {
          appearance: none;
          border: 1px solid var(--error-color, #db4437);
          border-color: color-mix(in srgb, var(--error-color, #db4437) 45%, transparent);
          background: rgba(219, 68, 55, 0.1);
          background: color-mix(in srgb, var(--error-color, #db4437) 10%, transparent);
          color: var(--error-color, #db4437);
          border-radius: 8px;
          padding: 7px 12px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .reset-btn:hover {
          background: rgba(219, 68, 55, 0.18);
          background: color-mix(in srgb, var(--error-color, #db4437) 18%, transparent);
        }
      </style>
      <div class="editor-root" data-role="editor-controls"></div>
      <div class="editor-footer" data-role="editor-footer">
        <button type="button" class="reset-btn" data-role="reset-defaults" data-haptic="heavy">
          Reset to Defaults
        </button>
      </div>
    `;

    this._initHaptics();

    const container = this.shadowRoot.querySelector('[data-role="editor-controls"]');

    for (const field of EDITOR_SCHEMA) {
      if (field.key === "history_expiration_days") {
        const userPrefsStack = document.createElement("div");
        userPrefsStack.className = "user-prefs-stack";
        userPrefsStack.dataset.role = "editor-user-prefs";
        userPrefsStack.dataset.scope = "user";
        userPrefsStack.hidden = this.dataset?.liveDrawer !== "true";

        const pinkCard = document.createElement("label");
        pinkCard.className = "pinkify-pref-card";
        pinkCard.dataset.role = "pinkify-pref-card";
        pinkCard.dataset.scope = "user";

        const pinkCopy = document.createElement("div");
        pinkCopy.className = "pinkify-pref-copy";

        const pinkTitleRow = document.createElement("div");
        pinkTitleRow.className = "pinkify-pref-title";
        const pinkTitleText = document.createElement("span");
        pinkTitleText.textContent = '"Pink-ify" Theme';
        const dots = document.createElement("span");
        dots.className = "pinkify-pref-dots";
        dots.setAttribute("aria-hidden", "true");
        for (const hex of ["#ec4899", "#a855f7", "#f97316", "#14b8a6"]) {
          const dot = document.createElement("span");
          dot.style.background = hex;
          dots.appendChild(dot);
        }
        pinkTitleRow.append(pinkTitleText, dots);

        const pinkSub = document.createElement("div");
        pinkSub.className = "pinkify-pref-sub";
        pinkSub.dataset.role = "pinkify-pref-sub";
        pinkCopy.append(pinkTitleRow, pinkSub);

        const pinkCb = document.createElement("input");
        pinkCb.type = "checkbox";
        pinkCb.className = "pinkify-checkbox";
        pinkCb.dataset.role = "pinkify-checkbox";
        pinkCb.dataset.scope = "user";
        pinkCb.dataset.haptic = "light";
        pinkCb.setAttribute("aria-label", "Enable Pink-ify colorful theme for your account");
        pinkCb.addEventListener("change", () => {
          this._userPrefs.pinkify = pinkCb.checked;
          this.dispatchEvent(
            new CustomEvent("user-prefs-changed", {
              detail: { pinkify: pinkCb.checked },
              bubbles: true,
              composed: true,
            })
          );
        });
        pinkCard.append(pinkCopy, pinkCb);

        const lpCard = document.createElement("label");
        lpCard.className = "user-pref-card";
        lpCard.dataset.role = "last-purchased-pref-card";
        lpCard.dataset.scope = "user";

        const lpCopy = document.createElement("div");
        lpCopy.className = "pinkify-pref-copy";
        const lpTitle = document.createElement("div");
        lpTitle.className = "pinkify-pref-title";
        lpTitle.textContent = "Show Last Purchased Date on List";
        const lpSub = document.createElement("div");
        lpSub.className = "pinkify-pref-sub";
        lpSub.dataset.role = "lp-pref-sub";
        lpCopy.append(lpTitle, lpSub);

        const lpCb = document.createElement("input");
        lpCb.type = "checkbox";
        lpCb.className = "user-pref-checkbox";
        lpCb.dataset.role = "show-last-purchased-checkbox";
        lpCb.dataset.scope = "user";
        lpCb.dataset.haptic = "light";
        lpCb.setAttribute("aria-label", "Show Last Purchased Date on List");
        lpCb.addEventListener("change", () => {
          this._userPrefs.showLastPurchased = lpCb.checked;
          this.dispatchEvent(
            new CustomEvent("user-prefs-changed", {
              detail: { showLastPurchased: lpCb.checked },
              bubbles: true,
              composed: true,
            })
          );
        });
        lpCard.append(lpCopy, lpCb);

        userPrefsStack.append(pinkCard, lpCard);
        container.appendChild(userPrefsStack);

        const prefsDivider = document.createElement("hr");
        prefsDivider.className = "editor-divider";
        prefsDivider.dataset.role = "user-prefs-divider";
        container.appendChild(prefsDivider);
      }

      if (field.type === "boolean" && field.prominentCard) {
        const cardGroup = document.createElement("div");
        cardGroup.className = "admin-lock-card";
        cardGroup.dataset.role = "admin-lock-card";
        cardGroup.dataset.masterLocked = String(Boolean(this._config.admin_control_only));
        if (field.adminOnly) {
          cardGroup.dataset.adminOnly = "true";
        }

        const headerLabel = document.createElement("label");
        headerLabel.className = "admin-lock-header";

        const copy = document.createElement("div");
        copy.className = "admin-lock-copy";

        const titleEl = document.createElement("div");
        titleEl.className = "admin-lock-title";
        titleEl.textContent = field.label;

        const subEl = document.createElement("div");
        subEl.className = "admin-lock-sub";
        subEl.dataset.role = "admin-lock-summary";
        subEl.textContent = field.subtitle || "";

        copy.append(titleEl, subEl);

        const masterInput = document.createElement("input");
        masterInput.type = "checkbox";
        masterInput.id = `ctrl-${field.key}`;
        masterInput.dataset.key = field.key;
        masterInput.dataset.role = "admin-lock";
        masterInput.dataset.haptic = "light";
        masterInput.addEventListener("change", () => {
          if (field.adminOnly && !this._isCurrentUserAdmin()) {
            masterInput.checked = Boolean(this._config[field.key]);
            return;
          }
          this._handleMasterAdminLockToggle(masterInput.checked);
        });

        headerLabel.append(copy, masterInput);

        const sublocksWrap = document.createElement("div");
        sublocksWrap.className = "admin-sublocks";
        sublocksWrap.dataset.role = "admin-sublocks";

        for (const sub of ADMIN_SUBLOCKS) {
          const subRow = document.createElement("label");
          subRow.className = "admin-sublock-row";
          subRow.dataset.sublockKey = sub.key;

          const subCopy = document.createElement("div");
          subCopy.className = "admin-sublock-copy";

          const subTitle = document.createElement("span");
          subTitle.className = "admin-sublock-title";
          subTitle.textContent = sub.label;

          const subDesc = document.createElement("span");
          subDesc.className = "admin-sublock-sub";
          subDesc.textContent = sub.subtitle;

          subCopy.append(subTitle, subDesc);

          const subInput = document.createElement("input");
          subInput.type = "checkbox";
          subInput.id = `ctrl-${sub.key}`;
          subInput.dataset.key = sub.key;
          subInput.dataset.role = "admin-lock";
          subInput.dataset.haptic = "light";
          subInput.addEventListener("change", () => {
            if (!this._isCurrentUserAdmin()) {
              subInput.checked = Boolean(this._config[sub.key]);
              return;
            }
            this._handleAdminSublockToggle(sub.key, subInput.checked);
          });

          subRow.append(subCopy, subInput);
          sublocksWrap.appendChild(subRow);
        }

        cardGroup.append(headerLabel, sublocksWrap);
        container.appendChild(cardGroup);

        const adminDivider = document.createElement("hr");
        adminDivider.className = "editor-divider";
        adminDivider.dataset.adminOnly = "true";
        container.appendChild(adminDivider);
        continue;
      }

      const row = document.createElement("div");
      row.className = field.type === "boolean" ? "control-row inline" : "control-row";
      row.dataset.cardSetting = "true";
      if (field.adminOnly) {
        row.dataset.adminOnly = "true";
      }

      if (field.type === "boolean") {
        const label = document.createElement("label");
        label.className = "control-header";
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;

        const input = document.createElement("input");
        input.type = "checkbox";
        input.id = `ctrl-${field.key}`;
        input.dataset.key = field.key;
        if (field.key !== "haptics") {
          input.dataset.haptic = "light";
        }
        input.addEventListener("change", () => {
          if (field.adminOnly && !this._isCurrentUserAdmin()) {
            input.checked = Boolean(this._config[field.key]);
            return;
          }
          this._updateField(field.key, input.checked);
          if (field.key === "haptics" && input.checked) {
            this._haptic("light");
          }
        });

        row.append(label, input);
      } else if (field.type === "range") {
        const header = document.createElement("div");
        header.className = "control-header";

        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;

        const badge = document.createElement("span");
        badge.className = "value-badge";
        badge.dataset.badgeFor = field.key;

        header.append(label, badge);

        const input = document.createElement("input");
        input.type = "range";
        input.id = `ctrl-${field.key}`;
        input.dataset.key = field.key;
        input.min = String(field.min ?? 0);
        input.max = String(field.max ?? 100);
        input.step = String(field.step ?? 1);
        input.addEventListener("input", () => {
          const numericVal = Number(input.value);
          badge.textContent = `${numericVal}${field.unit || ""}`;
          if (String(numericVal) !== input.dataset.lastStepVal) {
            input.dataset.lastStepVal = String(numericVal);
            this._haptic("selection");
          }
          this._updateField(field.key, numericVal);
        });

        row.append(header, input);
      } else if (field.type === "select") {
        const header = document.createElement("div");
        header.className = "control-header";
        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;
        header.append(label);

        const select = document.createElement("select");
        select.id = `ctrl-${field.key}`;
        select.dataset.key = field.key;
        for (const opt of field.options || []) {
          const optionEl = document.createElement("option");
          optionEl.value = opt.value;
          optionEl.textContent = opt.label;
          select.appendChild(optionEl);
        }
        select.addEventListener("change", () => {
          this._haptic("selection");
          this._updateField(field.key, select.value);
        });

        row.append(header, select);
      } else if (field.type === "color") {
        const header = document.createElement("div");
        header.className = "control-header";
        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;
        header.append(label);

        const colorWrap = document.createElement("div");
        colorWrap.className = "color-wrap";

        const input = document.createElement("input");
        input.type = "color";
        input.id = `ctrl-${field.key}`;
        input.dataset.key = field.key;

        const badge = document.createElement("span");
        badge.className = "value-badge";
        badge.dataset.badgeFor = field.key;

        input.addEventListener("input", () => {
          badge.textContent = input.value;
          this._updateField(field.key, input.value);
        });

        colorWrap.append(input, badge);
        row.append(header, colorWrap);
      } else {
        const header = document.createElement("div");
        header.className = "control-header";
        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;
        header.append(label);

        const input = document.createElement("input");
        input.type = "text";
        input.id = `ctrl-${field.key}`;
        input.dataset.key = field.key;
        input.placeholder = field.placeholder || "";
        input.addEventListener("input", () => {
          this._updateField(field.key, input.value);
        });

        row.append(header, input);
      }

      container.appendChild(row);
    }

    const resetBtn = this.shadowRoot.querySelector('[data-role="reset-defaults"]');
    resetBtn.addEventListener("click", () => {
      this._resetToDefaults();
    });

    this._rendered = true;
  }

  _syncControlsFromConfig() {
    if (!this._rendered) return;

    for (const field of EDITOR_SCHEMA) {
      const control = this.shadowRoot.querySelector(`[data-key="${field.key}"]`);
      if (!control) continue;

      const val = this._config[field.key] ?? DEFAULT_CONFIG[field.key];
      if (field.type === "boolean") {
        control.checked = Boolean(val);
      } else {
        if (this.shadowRoot.activeElement !== control) {
          control.value = String(val ?? "");
        }
        if (field.type === "range") {
          control.dataset.lastStepVal = String(val ?? "");
        }
      }

      const badge = this.shadowRoot.querySelector(`[data-badge-for="${field.key}"]`);
      if (badge) {
        badge.textContent =
          field.type === "range" ? `${val}${field.unit || ""}` : String(val ?? "");
      }
    }

    const masterActive = Boolean(this._config.admin_control_only);
    let activeCount = 0;
    for (const sub of ADMIN_SUBLOCKS) {
      const checked = masterActive && Boolean(this._config[sub.key]);
      if (checked) activeCount += 1;
      const subCtrl = this.shadowRoot.querySelector(`[data-key="${sub.key}"]`);
      if (subCtrl) {
        subCtrl.checked = checked;
      }
    }

    const lockCard = this.shadowRoot.querySelector('[data-role="admin-lock-card"]');
    if (lockCard) {
      lockCard.dataset.masterLocked = String(masterActive);
    }
    const summaryEl = this.shadowRoot.querySelector('[data-role="admin-lock-summary"]');
    if (summaryEl) {
      summaryEl.textContent = masterActive
        ? `Admins only \u00b7 ${activeCount} of ${ADMIN_SUBLOCKS.length} non-admin locks active`
        : `Admins only \u00b7 Unlocked (check to enable all ${ADMIN_SUBLOCKS.length} locks)`;
    }
  }

  _handleMasterAdminLockToggle(checked) {
    const enableAll = Boolean(checked);
    const nextConfig = {
      ...deepClone(this._config),
      admin_control_only: enableAll,
      type: `custom:${CARD_TAG}`,
    };
    // Checking master lock enforces max security (all 4 sub-locks checked); unchecking clears all 4
    for (const key of ADMIN_SUBLOCK_KEYS) {
      nextConfig[key] = enableAll;
    }
    this._config = nextConfig;
    this._syncControlsFromConfig();
    this._emitConfigChanged(nextConfig);
  }

  _handleAdminSublockToggle(subKey, checked) {
    const nextConfig = {
      ...deepClone(this._config),
      [subKey]: Boolean(checked),
      type: `custom:${CARD_TAG}`,
    };
    const anyActive = ADMIN_SUBLOCK_KEYS.some((k) => Boolean(nextConfig[k]));
    nextConfig.admin_control_only = anyActive;
    if (!anyActive) {
      for (const key of ADMIN_SUBLOCK_KEYS) {
        nextConfig[key] = false;
      }
    }
    this._config = nextConfig;
    this._syncControlsFromConfig();
    this._emitConfigChanged(nextConfig);
  }

  _updateField(key, value) {
    const nextConfig = {
      ...deepClone(this._config),
      [key]: value,
      type: `custom:${CARD_TAG}`,
    };
    this._config = nextConfig;
    this._emitConfigChanged(nextConfig);
  }

  _resetToDefaults() {
    const preservedCardId = this._config?.card_id || generateUniqueCardId();
    const resetConfig = {
      ...deepClone(DEFAULT_CONFIG),
      type: `custom:${CARD_TAG}`,
      card_id: preservedCardId,
    };
    if (!this._isCurrentUserAdmin()) {
      resetConfig.admin_control_only = Boolean(this._config.admin_control_only);
      for (const key of ADMIN_SUBLOCK_KEYS) {
        resetConfig[key] = Boolean(this._config[key]);
      }
    }
    this._config = resetConfig;
    this._syncControlsFromConfig();
    this._emitConfigChanged(resetConfig);
  }

  _emitConfigChanged(updatedConfig) {
    const outConfig = deepClone(updatedConfig);
    if (outConfig.card_id) {
      clearLocalConfigOverride(outConfig.card_id);
    }

    if (this.dataset?.liveDrawer !== "true") {
      outConfig.config_rev = Date.now();
      this._config = deepClone(outConfig);
      if (typeof this._hass?.callWS === "function") {
        if (this._globalSettingsDebounceTimer) {
          clearTimeout(this._globalSettingsDebounceTimer);
        }
        this._globalSettingsDebounceTimer = setTimeout(() => {
          this._globalSettingsDebounceTimer = null;
          if (typeof this._hass?.callWS !== "function") return;
          const payload = {
            history_expiration_days: Number(outConfig.history_expiration_days) || 180,
            history_max_items: Number(outConfig.history_max_items) || 400,
            undo_timeout_sec: Number(outConfig.undo_timeout_sec) || 10,
          };
          if (this._isCurrentUserAdmin()) {
            Object.assign(payload, normalizeAdminLockFields(outConfig));
          }
          this._hass
            .callWS({
              type: "aisle_flow/mutate",
              action: "update_global_settings",
              payload,
            })
            .catch(() => {});
        }, 350);
      }
    }

    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: outConfig },
        bubbles: true,
        composed: true,
      })
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Card Stylesheet                                                            */
/* -------------------------------------------------------------------------- */

const CARD_STYLES = `
  :host {
    display: block;
    --al-accent: var(--primary-color, #03a9f4);
    --al-on-accent: var(--text-primary-color, #ffffff);
    --al-icon: var(--state-icon-color, #44739e);
    --al-bg: var(--ha-card-background, var(--card-background-color, #ffffff));
    --al-surface: var(--secondary-background-color, #f5f5f5);
    --al-text: var(--primary-text-color, #212121);
    --al-muted: var(--secondary-text-color, #727272);
    --al-disabled: var(--disabled-text-color, #bdbdbd);
    --al-border: var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.12)));
    --al-success: var(--success-color, #43a047);
    --al-danger: var(--error-color, #db4437);
    --al-warning: var(--warning-color, #ffa600);
    --al-info: var(--info-color, var(--primary-color, #03a9f4));
    font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, Noto, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif));
  }
  :host([data-fullscreen="true"]) {
    display: block;
    width: 100%;
    height: 100%;
  }
  ha-card {
    position: relative;
    overflow: hidden;
    min-height: 180px;
    border-radius: var(--ha-card-border-radius, 12px);
    background: var(--al-bg);
    color: var(--al-text);
    box-sizing: border-box;
  }
  :host([data-fullscreen="true"]) ha-card {
    width: 100%;
    height: 100%;
    border-radius: 0;
    border: none;
    box-shadow: none;
  }
  .viewport {
    position: relative;
    width: 100%;
    height: 520px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-sizing: border-box;
  }
  :host([data-fullscreen="true"]) .viewport {
    width: 100%;
    height: calc(100vh - var(--header-height, 0px));
    height: calc(100dvh - var(--header-height, 0px));
    min-height: 100%;
  }
  :host([data-picker-preview="true"]) .viewport {
    height: 180px !important;
    min-height: 180px;
  }
  [hidden] {
    display: none !important;
  }
  :host([data-picker-preview="true"]) .app-shell,
  :host([data-picker-preview="true"]) .settings-gear-float,
  :host([data-picker-preview="true"]) .photo-lightbox {
    display: none !important;
  }
  .picker-preview {
    display: none;
    position: absolute;
    inset: 0;
    background: var(--al-bg);
    color: var(--al-text);
    padding: 16px;
    box-sizing: border-box;
    flex-direction: column;
    justify-content: space-between;
    pointer-events: none;
  }
  :host([data-picker-preview="true"]) .picker-preview {
    display: flex;
  }
  .picker-mock-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .picker-mock-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--al-border);
    background: var(--al-surface);
    font-size: 12.5px;
    font-weight: 500;
  }
  .picker-mock-pill {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--al-accent);
    color: var(--al-on-accent);
    font-size: 11px;
    font-weight: 600;
  }
  .picker-badge {
    align-self: flex-start;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--al-surface);
    background: color-mix(in srgb, var(--al-accent) 12%, transparent);
    border: 1px solid var(--al-border);
    color: var(--al-accent);
    font-size: 11.5px;
    font-weight: 600;
  }

  /* App Shell & Header */
  .app-shell {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--al-border);
    flex-shrink: 0;
    background: var(--al-bg);
    z-index: 2;
  }
  .topbar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .topbar-icon {
    color: var(--al-icon);
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }
  .topbar-title {
    font-size: 18px;
    font-weight: 500;
    color: var(--ha-card-header-color, var(--al-text));
    min-width: 0;
    flex: 0 1 auto;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .sync-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: rgba(255, 166, 0, 0.15);
    background: color-mix(in srgb, var(--al-warning) 16%, transparent);
    color: var(--al-warning);
  }
  .sync-pill[hidden] {
    display: none !important;
  }

  /* Touch-Safe Buttons (>= 44x44px where interactive) */
  .icon-btn {
    appearance: none;
    min-width: 44px;
    min-height: 44px;
    padding: 0 11px;
    border-radius: 8px;
    border: 1px solid var(--al-border);
    background: transparent;
    color: var(--al-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.15s ease, border-color 0.15s ease;
    box-sizing: border-box;
  }
  .icon-btn:hover {
    background: var(--al-surface);
  }
  .icon-btn.primary {
    background: var(--al-accent);
    border-color: var(--al-accent);
    color: var(--al-on-accent);
    font-weight: 500;
  }
  .icon-btn.primary:hover {
    filter: brightness(0.95);
  }
  .icon-btn.ghost {
    border-color: transparent;
    background: transparent;
  }
  .icon-btn.ghost:hover {
    background: var(--al-surface);
  }
  .icon-btn[hidden] {
    display: none !important;
  }

  /* Store Overview List */
  .scroll-area {
    flex: 1;
    overflow-y: auto;
    padding: 12px 16px 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  :host([data-compact="true"]) .scroll-area {
    padding: 8px 12px 12px;
    gap: 6px;
  }
  .store-card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 10px 8px 12px;
    border-radius: var(--ha-card-border-radius, 12px);
    border: 1px solid var(--al-border);
    background: var(--al-bg);
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  :host([data-compact="true"]) .store-card {
    padding: 5px 8px 5px 10px;
  }
  .store-card:hover {
    background: var(--al-surface);
    border-color: color-mix(in srgb, var(--al-accent) 45%, var(--al-border));
  }
  .store-card.dragging {
    opacity: 0.55;
    border-style: dashed;
  }
  .store-icon-badge {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--al-surface);
    background: color-mix(in srgb, var(--al-accent) 12%, transparent);
    color: var(--al-accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .store-meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .store-name-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .store-name {
    font-size: 14.5px;
    font-weight: 500;
    color: var(--al-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .count-pill {
    font-variant-numeric: tabular-nums;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--al-accent);
    color: var(--al-on-accent);
    flex-shrink: 0;
  }
  .count-pill.zero {
    background: var(--al-surface);
    color: var(--al-muted);
  }
  .star-count-pill {
    font-variant-numeric: tabular-nums;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 700;
    background: color-mix(in srgb, var(--al-warning) 16%, var(--al-surface));
    border: 1px solid color-mix(in srgb, var(--al-warning) 42%, transparent);
    color: var(--al-warning);
    flex-shrink: 0;
  }
  .store-sub {
    font-size: 12px;
    color: var(--al-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .reorder-controls {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .drag-handle {
    cursor: grab;
    color: var(--al-muted);
    padding: 6px;
    display: inline-flex;
    align-items: center;
  }
  .mini-step-btn {
    appearance: none;
    min-width: 36px;
    min-height: 36px;
    border-radius: 8px;
    border: 1px solid var(--al-border);
    background: var(--al-bg);
    color: var(--al-text);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .mini-step-btn:hover:not(:disabled) {
    background: var(--al-surface);
  }
  .mini-step-btn:disabled {
    opacity: 0.38;
    cursor: not-allowed;
  }

  /* Sticky Add Item Lookup Bar */
  .sticky-lookup-wrap {
    position: relative;
    padding: 10px 16px;
    border-bottom: 1px solid var(--al-border);
    background: var(--al-bg);
    flex-shrink: 0;
    z-index: 4;
  }
  .lookup-input-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .lookup-input {
    flex: 1;
    min-width: 0;
    height: 44px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--input-idle-line-color, var(--al-border));
    background: var(--al-surface);
    color: var(--al-text);
    font-size: 14px;
    outline: none;
    box-sizing: border-box;
  }
  .lookup-input:focus {
    border-color: var(--al-accent);
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible {
    outline: 2px solid var(--al-accent, var(--primary-color, #03a9f4));
    outline-offset: 2px;
  }
  .lookup-dropdown {
    margin-top: 8px;
    max-height: 230px;
    overflow-y: auto;
    border-radius: 10px;
    border: 1px solid var(--al-border);
    background: var(--al-bg);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
  }
  .lookup-dropdown[hidden] {
    display: none !important;
  }
  .lookup-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 44px;
    padding: 4px 8px 4px 12px;
    border-bottom: 1px solid var(--al-border);
    cursor: pointer;
    font-size: 13.5px;
  }
  .lookup-row:last-child {
    border-bottom: none;
  }
  .lookup-row:hover {
    background: var(--al-surface);
  }
  .lookup-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
    flex-wrap: wrap;
  }
  .lookup-tag {
    font-size: 11px;
    font-weight: 500;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--al-surface);
    color: var(--al-muted);
  }
  .lookup-tag.dup-unchecked {
    background: rgba(3, 169, 244, 0.14);
    background: color-mix(in srgb, var(--al-info) 15%, transparent);
    color: var(--al-info);
  }
  .lookup-tag.dup-checked {
    background: rgba(67, 160, 71, 0.15);
    background: color-mix(in srgb, var(--al-success) 16%, transparent);
    color: var(--al-success);
  }
  .lookup-del-btn {
    appearance: none;
    min-width: 44px;
    min-height: 44px;
    border: none;
    background: transparent;
    color: var(--al-muted);
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
    border-radius: 8px;
    flex-shrink: 0;
  }
  .lookup-del-btn:hover {
    color: var(--al-danger);
    background: rgba(219, 68, 55, 0.1);
    background: color-mix(in srgb, var(--al-danger) 10%, transparent);
  }
  .manual-aisle-select {
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid var(--al-border);
    background: var(--al-surface);
    color: var(--al-text);
    font-size: 12px;
  }

  /* Active Store Aisle & Item Rows */
  .aisle-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .aisle-header {
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--al-accent);
    padding: 6px 4px 2px;
  }
  .item-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 48px;
    padding: 0 0 0 2px;
    border-radius: 10px;
    border: 1px solid var(--al-border);
    background: var(--al-bg);
    cursor: pointer;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    transition: border-color 0.14s ease, background-color 0.14s ease, box-shadow 0.2s ease;
  }
  .item-row:hover {
    background: var(--al-surface);
    border-color: color-mix(in srgb, var(--al-accent) 40%, var(--al-border));
  }
  .item-row[data-starred="true"] {
    border-inline-start: 3px solid var(--al-warning);
    background: color-mix(in srgb, var(--al-warning) 5%, var(--al-bg));
  }
  .item-row[data-starred="true"]:hover {
    background: color-mix(in srgb, var(--al-warning) 9%, var(--al-surface));
    border-color: color-mix(in srgb, var(--al-warning) 45%, var(--al-border));
    border-inline-start-color: var(--al-warning);
  }
  .item-row[data-starred="true"][data-checked="true"] {
    border-inline-start-color: color-mix(in srgb, var(--al-warning) 48%, var(--al-border));
    background: var(--al-bg);
  }
  .item-row[data-highlighted="true"] {
    box-shadow: 0 0 0 2px var(--al-warning);
    border-color: var(--al-warning);
  }
  :host([data-compact="true"]) .item-row {
    min-height: 44px;
  }
  .item-check-btn {
    appearance: none;
    width: 44px;
    height: 44px;
    border: none;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    padding: 0;
  }
  .check-circle {
    width: 20px;
    height: 20px;
    border-radius: 4px;
    border: 2px solid var(--al-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--al-on-accent);
    font-size: 12.5px;
    font-weight: 700;
    box-sizing: border-box;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .item-row:hover .check-circle {
    border-color: var(--al-accent);
  }
  .item-row[data-checked="true"] .check-circle {
    background: var(--al-accent);
    border-color: var(--al-accent);
  }
  .item-body {
    flex: 1;
    min-width: 0;
    padding: 8px 4px 8px 2px;
  }
  :host([data-compact="true"]) .item-body {
    padding: 6px 4px 6px 2px;
  }
  .item-title-line {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .item-name {
    font-size: 14px;
    font-weight: 500;
    color: var(--al-text);
    word-break: break-word;
  }
  .item-last-purchased {
    font-size: 12px;
    font-weight: 400;
    color: var(--al-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .item-row[data-checked="true"] .item-name {
    text-decoration: line-through;
    color: var(--al-muted);
    opacity: 0.72;
  }
  .item-row[data-checked="true"] .item-last-purchased,
  .item-row[data-checked="true"] .item-desc,
  .item-row[data-checked="true"] .qty-pill {
    opacity: 0.55;
  }
  .edit-item-last-purchased {
    font-size: 12px;
    font-weight: 400;
    color: var(--al-muted);
    margin-top: 3px;
    padding-left: 2px;
    line-height: 1.35;
    font-variant-numeric: tabular-nums;
  }
  .qty-pill {
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--al-surface);
    background: color-mix(in srgb, var(--al-accent) 14%, transparent);
    color: var(--al-accent);
  }
  .item-desc {
    font-size: 12px;
    color: var(--al-muted);
    margin-top: 1px;
  }
  .item-trailing {
    display: inline-flex;
    align-items: center;
    align-self: stretch;
    gap: 8px;
    flex-shrink: 0;
    padding: 0 4px 0 4px;
    cursor: default;
  }
  .item-thumb-btn {
    appearance: none;
    min-width: 44px;
    min-height: 44px;
    height: 100%;
    padding: 4px;
    border: none;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: zoom-in;
    border-radius: 8px;
    flex-shrink: 0;
    box-sizing: border-box;
    transition: background-color 0.14s ease;
  }
  .item-thumb-btn:hover {
    background: color-mix(in srgb, var(--al-text) 8%, transparent);
  }
  .item-thumb {
    width: 34px;
    height: 34px;
    border-radius: 6px;
    object-fit: cover;
    flex-shrink: 0;
    border: 1px solid var(--al-border);
    display: block;
  }
  .item-row[data-checked="true"] .item-thumb {
    opacity: 0.72;
  }
  .item-thumb-btn:hover .item-thumb {
    opacity: 1;
  }
  .item-star-btn {
    appearance: none;
    min-width: 44px;
    min-height: 44px;
    height: 100%;
    padding: 4px;
    border: none;
    background: transparent;
    color: var(--al-muted);
    opacity: 0.5;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    border-radius: 10px;
    flex-shrink: 0;
    box-sizing: border-box;
    transition: color 0.14s ease, opacity 0.14s ease, background-color 0.14s ease, transform 0.12s ease;
  }
  :host([data-compact="true"]) .item-star-btn {
    min-width: 40px;
    min-height: 44px;
  }
  .item-star-btn:hover {
    opacity: 0.92;
    color: var(--al-warning);
    background: color-mix(in srgb, var(--al-warning) 10%, transparent);
  }
  .item-star-btn:active {
    transform: scale(0.92);
  }
  .item-star-btn[data-starred="true"] {
    color: var(--al-warning);
    opacity: 1;
  }
  .item-star-btn[data-starred="true"]:hover {
    background: color-mix(in srgb, var(--al-warning) 14%, transparent);
  }
  .item-row[data-checked="true"] .item-star-btn[data-starred="true"] {
    opacity: 0.76;
  }
  .item-edit-btn {
    appearance: none;
    min-width: 44px;
    min-height: 44px;
    height: 100%;
    padding: 4px;
    border: none;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    border-radius: 10px;
    flex-shrink: 0;
    box-sizing: border-box;
  }
  .item-edit-box {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    background: var(--al-accent);
    color: var(--al-on-accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-sizing: border-box;
    transition: filter 0.14s ease, transform 0.12s ease, box-shadow 0.14s ease;
  }
  :host([data-compact="true"]) .item-edit-box {
    width: 34px;
    height: 34px;
  }
  .item-edit-btn:hover .item-edit-box {
    filter: brightness(0.93);
  }
  .item-edit-btn:active .item-edit-box {
    transform: scale(0.96);
  }

  /* Large Bottom Checkout Footer & Undo Toast */
  .store-footer {
    padding: 10px 16px 12px;
    border-top: 1px solid var(--al-border);
    background: var(--al-bg);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .checkout-btn {
    appearance: none;
    width: 100%;
    min-height: 48px;
    padding: 10px 18px;
    border-radius: 10px;
    border: none;
    background: var(--al-success);
    color: #ffffff;
    font-size: 14.5px;
    font-weight: 600;
    letter-spacing: 0.01em;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    cursor: pointer;
    transition: filter 0.14s ease, opacity 0.15s ease, background-color 0.15s ease;
  }
  .checkout-btn:hover:not(:disabled) {
    filter: brightness(0.95);
  }
  .checkout-btn:disabled {
    background: var(--al-surface);
    color: var(--al-disabled);
    border: 1px solid var(--al-border);
    cursor: not-allowed;
  }
  .undo-toast {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 12px;
    border-radius: 8px;
    background: var(--inverse-surface-color, #313131);
    color: var(--inverse-on-surface-color, #f5f5f5);
    font-size: 13px;
    font-weight: 500;
  }
  .undo-toast[hidden] {
    display: none !important;
  }
  .undo-btn {
    appearance: none;
    border: 1px solid rgba(255, 255, 255, 0.28);
    background: rgba(255, 255, 255, 0.14);
    color: #ffffff;
    padding: 5px 11px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .undo-btn:hover {
    background: rgba(255, 255, 255, 0.24);
  }

  /* Hybrid Freeform Quantity + [-][+][Reset] Control */
  .qty-control-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .qty-text-input {
    flex: 1;
    min-width: 0;
    height: 40px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--input-idle-line-color, var(--al-border));
    background: var(--al-surface);
    color: var(--al-text);
    font-size: 13.5px;
    box-sizing: border-box;
    outline: none;
  }
  .qty-text-input:focus {
    border-color: var(--al-accent);
  }
  .qty-step-btn,
  .qty-reset-btn {
    appearance: none;
    min-width: 40px;
    height: 40px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--al-border);
    background: var(--al-bg);
    color: var(--al-text);
    font-size: 15px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .qty-step-btn:hover:not(:disabled),
  .qty-reset-btn:hover {
    background: var(--al-surface);
  }
  .qty-reset-btn {
    font-size: 12px;
    font-weight: 500;
  }
  .qty-step-btn:disabled {
    opacity: 0.38;
    cursor: not-allowed;
    background: var(--al-surface);
  }

  /* Top-Layer Native Dialog Modals (MODAL-*) & Off-Canvas Settings Drawers */
  dialog.ha-modal {
    box-sizing: border-box;
    padding: 0;
    margin: auto;
    width: min(460px, calc(100vw - 32px));
    max-width: min(460px, calc(100vw - 32px));
    max-height: min(85vh, calc(100dvh - 32px));
    border: 2px solid var(--al-accent, var(--primary-color, #03a9f4));
    border-radius: var(--ha-dialog-border-radius, var(--ha-card-border-radius, 16px));
    background: var(--al-modal-bg, var(--card-background-color, var(--ha-card-background, #ffffff)));
    color: var(--primary-text-color, #212121);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.28);
    overflow: hidden;
    overscroll-behavior: contain;
  }
  dialog.ha-modal[open] {
    display: flex;
    flex-direction: column;
  }
  dialog.ha-modal::backdrop {
    background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.6));
    overflow: hidden;
    overscroll-behavior: contain;
  }
  @media (max-width: 600px) {
    dialog.ha-modal {
      width: 100vw;
      max-width: 100vw;
      height: 100vh;
      height: 100dvh;
      max-height: 100dvh;
      margin: 0;
      border: none;
      border-radius: 0;
      box-shadow: none;
      padding-top: env(safe-area-inset-top, 0px);
      padding-bottom: env(safe-area-inset-bottom, 0px);
      padding-left: env(safe-area-inset-left, 0px);
      padding-right: env(safe-area-inset-right, 0px);
    }
  }
  .ha-modal-surface {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    margin: 0;
    overflow: hidden;
  }
  .ha-modal-header {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 54px;
    padding: 8px 12px;
    background: var(--al-modal-header-bg, transparent);
    border-bottom: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
    flex-shrink: 0;
  }
  .ha-modal-title {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--primary-text-color, #212121);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ha-modal-actions {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .ha-modal-icon-btn {
    appearance: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--secondary-text-color, #727272);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: color 0.15s ease, background-color 0.15s ease;
  }
  .ha-modal-icon-btn:hover {
    color: var(--primary-text-color, #212121);
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.06));
    background: color-mix(in srgb, var(--primary-text-color, #212121) 8%, transparent);
  }
  .ha-modal-icon-btn[data-starred="true"],
  .ha-modal-icon-btn[data-starred="true"]:hover,
  .ha-modal-icon-btn[data-starred="true"] ha-icon {
    color: var(--warning-color, #ffa600);
  }
  .ha-modal-icon-btn[data-starred="true"]:hover {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 14%, transparent);
  }
  .ha-modal-confirm-btn {
    appearance: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #ffffff);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: opacity 0.15s ease;
  }
  .ha-modal-confirm-btn:hover {
    opacity: 0.9;
  }
  .ha-modal-confirm-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ha-modal-icon-btn:focus-visible,
  .ha-modal-confirm-btn:focus-visible,
  .ha-modal-menu-item:focus-visible,
  .item-star-btn:focus-visible,
  .starred-remain-item:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
  .ha-modal-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .ha-modal-menu {
    position: absolute;
    top: calc(100% + 4px);
    inset-inline-end: 0;
    z-index: 20;
    min-width: 188px;
    padding: 4px 0;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
    background: var(--card-background-color, var(--ha-card-background, #ffffff));
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
  }
  .ha-modal-menu[hidden] {
    display: none !important;
  }
  .ha-modal-menu-divider {
    height: 1px;
    margin: 4px 0;
    background: var(--divider-color, rgba(0, 0, 0, 0.12));
  }
  .ha-modal-menu-item {
    appearance: none;
    width: 100%;
    min-height: 40px;
    padding: 9px 14px;
    border: none;
    background: transparent;
    color: var(--primary-text-color, #212121);
    font: inherit;
    font-size: 14px;
    display: flex;
    align-items: center;
    gap: 10px;
    cursor: pointer;
    text-align: start;
  }
  .ha-modal-menu-item ha-icon {
    --mdc-icon-size: 18px;
    color: var(--secondary-text-color, #727272);
  }
  .ha-modal-menu-item:hover {
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.05));
  }
  .ha-modal-menu-item[data-destructive="true"],
  .ha-modal-menu-item[data-destructive="true"] ha-icon {
    color: var(--error-color, #db4437);
  }

  /* Pre-Checkout Unchecked Starred Items Confirmation */
  .starred-remain-notice {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    border-inline-start: 3px solid var(--warning-color, #ffa600);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 12%, var(--secondary-background-color, #f5f5f5));
    color: var(--primary-text-color, #212121);
    font-size: 13px;
    line-height: 1.35;
  }
  .starred-remain-notice-icon {
    color: var(--warning-color, #ffa600);
    display: inline-flex;
    flex-shrink: 0;
    margin-top: 2px;
  }
  .starred-remain-notice-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }
  .starred-remain-notice-lead {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--primary-text-color, #212121);
  }
  .starred-remain-notice-hints {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    font-size: 12px;
    color: var(--secondary-text-color, #727272);
  }
  .starred-remain-hint-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .starred-remain-hint-icon {
    display: inline-flex;
    flex-shrink: 0;
  }
  .starred-remain-hint-icon[data-kind="confirm"] {
    color: var(--primary-color, #03a9f4);
  }
  .starred-remain-hint-icon[data-kind="cancel"] {
    color: var(--secondary-text-color, #727272);
  }
  .starred-remain-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .starred-remain-item {
    appearance: none;
    width: 100%;
    min-height: 48px;
    padding: 9px 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.14));
    border-inline-start: 3px solid var(--warning-color, #ffa600);
    background: var(--secondary-background-color, #f5f5f5);
    color: var(--primary-text-color, #212121);
    font: inherit;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    cursor: pointer;
    text-align: start;
    box-sizing: border-box;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }
  .starred-remain-item:hover {
    border-color: var(--warning-color, #ffa600);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 10%, var(--secondary-background-color, #f5f5f5));
  }
  .starred-remain-item-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    flex: 1;
  }
  .starred-remain-star {
    color: var(--warning-color, #ffa600);
    display: inline-flex;
    flex-shrink: 0;
  }
  .starred-remain-item-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .starred-remain-item-title {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 14px;
    font-weight: 600;
    color: var(--primary-text-color, #212121);
  }
  .starred-remain-item-desc {
    font-size: 12px;
    color: var(--secondary-text-color, #727272);
  }
  .starred-remain-aisle-pill {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    padding: 3px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    color: var(--primary-color, #03a9f4);
    flex-shrink: 0;
    white-space: nowrap;
  }

  .drawer-backdrop {
    position: absolute;
    inset: 0;
    z-index: 10;
    background: rgba(0, 0, 0, 0.45);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.18s ease;
  }
  .drawer-backdrop[data-open="true"] {
    opacity: 1;
    pointer-events: auto;
  }
  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--al-border);
    flex-shrink: 0;
  }
  .drawer-title {
    font-size: 15px;
    font-weight: 500;
  }
  .drawer-close-btn {
    appearance: none;
    width: 38px;
    height: 38px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--al-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: color 0.15s ease, background-color 0.15s ease;
  }
  .drawer-close-btn:hover {
    color: var(--al-text);
    background: var(--al-surface);
  }
  .drawer-body {
    flex: 1;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .field-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--al-muted);
  }
  dialog.ha-modal .field-label {
    color: var(--al-accent, var(--primary-color, #03a9f4));
    font-weight: 600;
  }
  .text-field,
  .select-field {
    width: 100%;
    height: 40px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--input-idle-line-color, var(--al-border));
    background: var(--al-surface);
    color: var(--al-text);
    font-size: 13.5px;
    box-sizing: border-box;
    outline: none;
  }
  .text-field:focus,
  .select-field:focus {
    border-color: var(--al-accent);
  }
  .btn-row {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    flex-wrap: wrap;
  }
  .action-btn {
    appearance: none;
    min-height: 40px;
    padding: 0 14px;
    border-radius: 8px;
    border: 1px solid var(--al-border);
    background: transparent;
    color: var(--al-text);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
  }
  .action-btn:hover:not(:disabled) {
    background: var(--al-surface);
  }
  .action-btn.primary {
    background: var(--al-accent);
    border-color: var(--al-accent);
    color: var(--al-on-accent);
    font-weight: 500;
  }
  .action-btn.primary:hover:not(:disabled) {
    background: var(--al-accent);
    filter: brightness(0.95);
  }
  .action-btn.danger {
    border-color: var(--al-danger);
    border-color: color-mix(in srgb, var(--al-danger) 45%, transparent);
    background: rgba(219, 68, 55, 0.1);
    background: color-mix(in srgb, var(--al-danger) 10%, transparent);
    color: var(--al-danger);
  }
  .action-btn.danger:hover:not(:disabled) {
    background: rgba(219, 68, 55, 0.18);
    background: color-mix(in srgb, var(--al-danger) 18%, transparent);
  }
  .settings-drawer {
    position: absolute;
    top: 0;
    inset-inline-end: -360px;
    bottom: 0;
    z-index: 11;
    width: min(350px, 92%);
    max-height: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    background: var(--al-bg);
    border-inline-start: 1px solid var(--al-border);
    box-shadow: none;
    pointer-events: none;
    visibility: hidden;
    transform: none;
    transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0.22s;
  }
  .settings-drawer[data-open="true"] {
    inset-inline-end: 0;
    transform: none;
    box-shadow: -8px 0 28px rgba(0, 0, 0, 0.2);
    pointer-events: auto;
    visibility: visible;
    transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0s;
  }
  .drawer-backdrop[data-instant="true"],
  .settings-drawer[data-instant="true"] {
    transition: none !important;
  }
  .section-divider {
    border: none;
    border-top: 1px solid var(--al-border);
    margin: 6px 0;
  }
  .section-heading {
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--al-muted);
  }
  .icon-preset-grid {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 6px;
  }
  .icon-preset-btn {
    appearance: none;
    height: 38px;
    border-radius: 8px;
    border: 1px solid var(--al-border);
    background: var(--al-bg);
    color: var(--al-icon);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .icon-preset-btn:hover {
    background: var(--al-surface);
  }
  .icon-preset-btn[data-selected="true"] {
    border-color: var(--al-accent);
    background: var(--al-surface);
    background: color-mix(in srgb, var(--al-accent) 14%, transparent);
    color: var(--al-accent);
  }
  .aisle-manage-list {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .aisle-manage-row,
  .history-manage-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid var(--al-border);
    background: var(--al-surface);
    font-size: 13px;
    box-sizing: border-box;
  }
  .aisle-manage-list[data-dragging="true"] .aisle-manage-row {
    transition: transform 170ms cubic-bezier(0.2, 0, 0, 1),
                border-color 140ms ease,
                background-color 140ms ease;
    will-change: transform;
  }
  .aisle-manage-row.is-dragging {
    border: 2px dashed var(--al-accent);
    background: var(--al-surface);
    background: color-mix(in srgb, var(--al-accent) 12%, transparent);
    color: var(--al-accent);
    z-index: 2;
  }
  .aisle-manage-row.is-dragging .reorder-controls {
    opacity: 0.35;
    pointer-events: none;
  }
  .aisle-row-left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
  }
  .aisle-drag-handle {
    cursor: grab;
    touch-action: none;
    user-select: none;
    color: var(--al-muted);
    font-size: 15px;
    line-height: 1;
    padding: 4px 2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .aisle-drag-handle:active {
    cursor: grabbing;
  }
  .aisle-name-text {
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .aisle-inline-edit {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 10px;
    border: 1px solid var(--al-accent);
    background: var(--al-surface);
    box-sizing: border-box;
  }
  .aisle-floating-clone {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 5;
    pointer-events: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1.5px solid var(--al-accent);
    background: var(--al-bg);
    color: var(--al-text);
    font-size: 13px;
    font-weight: 600;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.22);
    opacity: 0.96;
  }
  .empty-state {
    padding: 28px 16px;
    text-align: center;
    color: var(--al-muted);
    font-size: 13.5px;
  }
  .inline-banner {
    padding: 7px 10px;
    border-radius: 8px;
    border-left: 3px solid var(--al-accent);
    background: var(--al-surface);
    background: color-mix(in srgb, var(--al-accent) 12%, transparent);
    color: var(--al-text);
    font-size: 12px;
    font-weight: 500;
  }
  .setup-banner {
    padding: 9px 12px;
    border-radius: 8px;
    border-left: 3px solid var(--al-warning);
    background: var(--al-surface);
    background: color-mix(in srgb, var(--al-warning) 14%, var(--al-surface));
    color: var(--al-text);
    font-size: 12px;
    font-weight: 500;
    line-height: 1.4;
  }

  /* Enlarged Photo Lightbox (Native Dialog with Pinch-to-Zoom) */
  dialog.photo-lightbox {
    width: min(820px, calc(100vw - 24px));
    max-width: min(820px, calc(100vw - 24px));
    height: min(88vh, calc(100dvh - 24px));
    max-height: min(88vh, calc(100dvh - 24px));
    border: 1px solid var(--divider-color, rgba(255, 255, 255, 0.18));
    background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.88));
    color: var(--text-primary-color, #ffffff);
  }
  @media (max-width: 600px) {
    dialog.photo-lightbox {
      width: 100vw;
      max-width: 100vw;
      height: 100vh;
      height: 100dvh;
      max-height: 100dvh;
      border: none;
      border-radius: 0;
    }
  }
  .photo-lightbox-topbar {
    color: var(--text-primary-color, #ffffff);
    background: var(--al-lightbox-bar-bg, rgba(0, 0, 0, 0.42));
    border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.14));
    z-index: 2;
  }
  .photo-lightbox-title {
    color: var(--text-primary-color, #ffffff);
  }
  .photo-lightbox-topbar .ha-modal-icon-btn {
    color: var(--text-primary-color, #ffffff);
  }
  .photo-lightbox-topbar .ha-modal-icon-btn:hover {
    color: var(--text-primary-color, #ffffff);
    background: var(--al-lightbox-btn-hover, rgba(255, 255, 255, 0.16));
  }
  .photo-lightbox-stage {
    flex: 1;
    min-height: 0;
    width: 100%;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .photo-lightbox-img {
    max-width: min(90vw, 680px);
    max-height: calc(100% - 32px);
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: 8px;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.48);
    transform-origin: center center;
    will-change: transform;
    user-select: none;
    -webkit-user-drag: none;
    cursor: grab;
  }
  .photo-lightbox-img[data-zoomed="false"] {
    cursor: zoom-in;
  }
  .photo-lightbox-img:active {
    cursor: grabbing;
  }

  /* Per-User Preference Cards in Main Settings Drawer */
  .user-prefs-stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .user-pref-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--al-border);
    background: var(--al-surface);
    cursor: pointer;
    user-select: none;
    box-sizing: border-box;
    transition: border-color 0.16s ease, background 0.16s ease;
  }
  .user-pref-card:hover {
    border-color: var(--al-accent);
  }
  .user-pref-checkbox {
    width: 20px;
    height: 20px;
    accent-color: var(--al-accent);
    cursor: pointer;
    flex-shrink: 0;
  }
  .pinkify-pref-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1.5px solid rgba(236, 72, 153, 0.44);
    background: linear-gradient(
      135deg,
      rgba(252, 231, 243, 0.42) 0%,
      rgba(250, 232, 255, 0.42) 52%,
      rgba(255, 237, 213, 0.36) 100%
    );
    cursor: pointer;
    user-select: none;
    box-sizing: border-box;
    transition: border-color 0.16s ease, box-shadow 0.16s ease, background 0.16s ease;
  }
  .pinkify-pref-card:hover {
    border-color: #ec4899;
    box-shadow: 0 4px 14px rgba(236, 72, 153, 0.18);
  }
  .pinkify-pref-copy {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    flex: 1;
  }
  .pinkify-pref-title {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--al-text);
  }
  .pinkify-pref-dots {
    display: inline-flex;
    align-items: center;
    gap: 3.5px;
    flex-shrink: 0;
  }
  .pinkify-pref-dots span {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    display: inline-block;
  }
  .pinkify-pref-sub {
    font-size: 11.5px;
    color: var(--al-muted);
    line-height: 1.32;
  }
  .pinkify-checkbox {
    width: 20px;
    height: 20px;
    accent-color: #ec4899;
    cursor: pointer;
    flex-shrink: 0;
  }

  /* Per-User "Pink-ify" Colorful Theme Override */
  :host([data-pinkify="true"]) {
    color-scheme: light;
    --primary-color: #ec4899;
    --text-primary-color: #ffffff;
    --state-icon-color: #db2777;
    --ha-card-background: #fff7fb;
    --card-background-color: #fff7fb;
    --secondary-background-color: #fce7f3;
    --primary-text-color: #4a1533;
    --secondary-text-color: #8a3b64;
    --disabled-text-color: #c48dad;
    --ha-card-border-color: rgba(236, 72, 153, 0.28);
    --divider-color: rgba(236, 72, 153, 0.22);
    --input-idle-line-color: rgba(236, 72, 153, 0.34);
    --ha-card-header-color: #59133b;
    --al-accent: #ec4899;
    --al-on-accent: #ffffff;
    --al-icon: #db2777;
    --al-bg: #fff7fb;
    --al-surface: #fce7f3;
    --al-text: #4a1533;
    --al-muted: #8a3b64;
    --al-disabled: #c48dad;
    --al-border: rgba(236, 72, 153, 0.26);
    --al-success: #10b981;
    --al-danger: #e11d48;
    --al-warning: #f59e0b;
    --al-info: #a855f7;
    --al-modal-bg: linear-gradient(165deg, #fff9fc 0%, #fdf4ff 100%);
    --al-modal-header-bg: linear-gradient(90deg, #ffe4f1 0%, #fae8ff 65%, #ffedd5 100%);
  }
  :host([data-pinkify="true"]) ha-card {
    background: linear-gradient(160deg, #fff5f9 0%, #fff0f7 48%, #faf0ff 100%);
    border: 1.5px solid rgba(236, 72, 153, 0.36);
    box-shadow: 0 8px 26px rgba(219, 39, 119, 0.12);
  }
  :host([data-pinkify="true"][data-fullscreen="true"]) ha-card {
    border: none;
    box-shadow: none;
  }
  :host([data-pinkify="true"]) .pinkify-pref-card {
    border-color: #ec4899;
    background: linear-gradient(135deg, #fce7f3 0%, #fae8ff 52%, #ffedd5 100%);
    box-shadow: 0 4px 16px rgba(236, 72, 153, 0.22);
  }
  :host([data-pinkify="true"]) .topbar {
    background: linear-gradient(90deg, #ffe4f1 0%, #fae8ff 52%, #ffedd5 100%);
    border-bottom: 1.5px solid rgba(236, 72, 153, 0.3);
  }
  :host([data-pinkify="true"]) .topbar-title {
    color: #59133b;
    font-weight: 600;
  }
  :host([data-pinkify="true"]) .icon-btn,
  :host([data-pinkify="true"]) .action-btn,
  :host([data-pinkify="true"]) .mini-step-btn,
  :host([data-pinkify="true"]) .qty-step-btn,
  :host([data-pinkify="true"]) .qty-reset-btn {
    background: rgba(255, 255, 255, 0.82);
    border-color: rgba(236, 72, 153, 0.32);
    color: #6b1646;
  }
  :host([data-pinkify="true"]) .icon-btn:hover,
  :host([data-pinkify="true"]) .action-btn:hover:not(:disabled),
  :host([data-pinkify="true"]) .mini-step-btn:hover:not(:disabled),
  :host([data-pinkify="true"]) .qty-step-btn:hover:not(:disabled),
  :host([data-pinkify="true"]) .qty-reset-btn:hover {
    background: #fce7f3;
    border-color: #ec4899;
  }
  :host([data-pinkify="true"]) .icon-btn.primary,
  :host([data-pinkify="true"]) .action-btn.primary {
    background: linear-gradient(135deg, #ec4899 0%, #f43f5e 52%, #d946ef 100%);
    border-color: #db2777;
    color: #ffffff;
    box-shadow: 0 3px 10px rgba(236, 72, 153, 0.28);
  }
  :host([data-pinkify="true"]) .action-btn.danger {
    background: rgba(225, 29, 72, 0.1);
    border-color: rgba(225, 29, 72, 0.42);
    color: #be123c;
  }
  :host([data-pinkify="true"]) .action-btn.danger:hover:not(:disabled) {
    background: rgba(225, 29, 72, 0.18);
  }
  :host([data-pinkify="true"]) .count-pill:not(.zero) {
    background: linear-gradient(135deg, #ec4899 0%, #d946ef 100%);
    color: #ffffff;
    box-shadow: 0 2px 6px rgba(219, 39, 119, 0.24);
  }
  :host([data-pinkify="true"]) .count-pill.zero {
    background: rgba(236, 72, 153, 0.14);
    color: #9d4e78;
  }
  :host([data-pinkify="true"]) .store-card {
    background: rgba(255, 255, 255, 0.9);
    border-color: rgba(236, 72, 153, 0.26);
    border-left-width: 4px;
    border-left-color: #ec4899;
    box-shadow: 0 2px 10px rgba(219, 39, 119, 0.06);
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 1) {
    border-left-color: #ec4899;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 1) .store-icon-badge {
    background: #fce7f3;
    color: #db2777;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 1) .count-pill:not(.zero) {
    background: linear-gradient(135deg, #ec4899, #f43f5e);
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 2) {
    border-left-color: #a855f7;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 2) .store-icon-badge {
    background: #f3e8ff;
    color: #9333ea;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 2) .count-pill:not(.zero) {
    background: linear-gradient(135deg, #a855f7, #ec4899);
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 3) {
    border-left-color: #fb7185;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 3) .store-icon-badge {
    background: #ffedd5;
    color: #ea580c;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 3) .count-pill:not(.zero) {
    background: linear-gradient(135deg, #fb7185, #f97316);
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 4) {
    border-left-color: #14b8a6;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 4) .store-icon-badge {
    background: #ccfbf1;
    color: #0d9488;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 4) .count-pill:not(.zero) {
    background: linear-gradient(135deg, #14b8a6, #06b6d4);
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 5) {
    border-left-color: #d946ef;
  }
  :host([data-pinkify="true"]) .store-card:nth-child(5n + 5) .store-icon-badge {
    background: #fae8ff;
    color: #c026d3;
  }
  :host([data-pinkify="true"]) .store-card:hover {
    background: #fffbfd;
    border-color: #ec4899;
  }
  :host([data-pinkify="true"]) .sticky-lookup-wrap {
    background: rgba(255, 244, 250, 0.94);
    border-bottom-color: rgba(236, 72, 153, 0.24);
  }
  :host([data-pinkify="true"]) .lookup-input,
  :host([data-pinkify="true"]) .text-field,
  :host([data-pinkify="true"]) .select-field,
  :host([data-pinkify="true"]) .qty-text-input,
  :host([data-pinkify="true"]) .manual-aisle-select {
    background: #ffffff;
    border-color: rgba(236, 72, 153, 0.34);
    color: #4a1533;
  }
  :host([data-pinkify="true"]) .lookup-input::placeholder,
  :host([data-pinkify="true"]) .text-field::placeholder,
  :host([data-pinkify="true"]) .qty-text-input::placeholder {
    color: #ad688e;
  }
  :host([data-pinkify="true"]) .lookup-dropdown {
    background: #fffafd;
    border-color: rgba(236, 72, 153, 0.34);
    box-shadow: 0 10px 26px rgba(157, 23, 77, 0.18);
  }
  :host([data-pinkify="true"]) .lookup-row:hover {
    background: #fce7f3;
  }
  :host([data-pinkify="true"]) .aisle-section:nth-of-type(5n + 1) .aisle-header {
    color: #db2777;
  }
  :host([data-pinkify="true"]) .aisle-section:nth-of-type(5n + 2) .aisle-header {
    color: #9333ea;
  }
  :host([data-pinkify="true"]) .aisle-section:nth-of-type(5n + 3) .aisle-header {
    color: #e11d48;
  }
  :host([data-pinkify="true"]) .aisle-section:nth-of-type(5n + 4) .aisle-header {
    color: #0d9488;
  }
  :host([data-pinkify="true"]) .aisle-section:nth-of-type(5n + 5) .aisle-header {
    color: #d97706;
  }
  :host([data-pinkify="true"]) .item-row {
    background: rgba(255, 255, 255, 0.92);
    border-color: rgba(236, 72, 153, 0.24);
  }
  :host([data-pinkify="true"]) .item-row:hover {
    background: #fff9fc;
    border-color: #f472b6;
  }
  :host([data-pinkify="true"]) .item-row[data-starred="true"] {
    border-inline-start-color: #f59e0b;
    background: linear-gradient(90deg, rgba(254, 243, 199, 0.55) 0%, rgba(255, 255, 255, 0.94) 48%);
  }
  :host([data-pinkify="true"]) .check-circle {
    border-color: #f472b6;
  }
  :host([data-pinkify="true"]) .item-row[data-checked="true"] .check-circle {
    background: linear-gradient(135deg, #ec4899 0%, #a855f7 100%);
    border-color: #db2777;
  }
  :host([data-pinkify="true"]) .qty-pill {
    background: linear-gradient(135deg, #fce7f3 0%, #fae8ff 100%);
    color: #be185d;
    border: 1px solid rgba(236, 72, 153, 0.25);
  }
  :host([data-pinkify="true"]) .item-edit-box {
    background: linear-gradient(135deg, #ec4899 0%, #d946ef 100%);
    color: #ffffff;
    box-shadow: 0 2px 7px rgba(219, 39, 119, 0.26);
  }
  :host([data-pinkify="true"]) .store-footer {
    background: linear-gradient(90deg, #fff0f7 0%, #faf0ff 100%);
    border-top-color: rgba(236, 72, 153, 0.26);
  }
  :host([data-pinkify="true"]) .checkout-btn:not(:disabled) {
    background: linear-gradient(135deg, #10b981 0%, #14b8a6 52%, #06b6d4 100%);
    box-shadow: 0 4px 14px rgba(16, 185, 129, 0.28);
  }
  :host([data-pinkify="true"]) .drawer-header {
    background: linear-gradient(90deg, #ffe4f1 0%, #fae8ff 65%, #ffedd5 100%);
    border-bottom-color: rgba(236, 72, 153, 0.26);
  }
  :host([data-pinkify="true"]) .settings-drawer {
    background: linear-gradient(170deg, #fff8fc 0%, #fdf5ff 100%);
    border-inline-start-color: rgba(236, 72, 153, 0.34);
  }
  :host([data-pinkify="true"]) .settings-drawer[data-open="true"] {
    box-shadow: -8px 0 28px rgba(157, 23, 77, 0.2);
  }
  :host([data-pinkify="true"]) .aisle-manage-row,
  :host([data-pinkify="true"]) .history-manage-row {
    background: rgba(255, 255, 255, 0.85);
    border-color: rgba(236, 72, 153, 0.24);
  }
  :host([data-pinkify="true"]) .undo-toast {
    background: linear-gradient(135deg, #831843 0%, #701a75 100%);
    color: #fff1f2;
  }
`;

/* -------------------------------------------------------------------------- */
/* Main Standalone Custom Card (`aisle-flow`)                                 */
/* -------------------------------------------------------------------------- */

class AisleFlowCard extends HTMLElement {
  static generateCardId() {
    return generateUniqueCardId();
  }

  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
  }

  static getStubConfig() {
    return {
      ...deepClone(DEFAULT_CONFIG),
      card_id: AisleFlowCard.generateCardId(),
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._rawLovelaceConfig = {};
    this._cardSettingsMap = {};
    this._storeData = createEmptyStoreData();
    this._hass = null;
    this._isPanel = false;
    this._editPreview = false;
    this._pickerPreviewMode = false;
    this._domBuilt = false;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
    this._pendingHaptics = new Map();
    this._itemHoldTimer = null;
    this._drawerOpen = false;
    this._listDrawerOpen = false;
    this._modalState = null;
    this._photoLightboxOpen = false;
    this._activeStoreId = null;
    this._reorderMode = false;
    this._userStoreOrder = [];
    this._loadedOrderForUser = null;
    this._userPinkify = false;
    this._userShowLastPurchasedOnList = false;
    this._loadedPrefsForUser = null;
    this._householdUsers = [];
    this._undoBatch = null;
    this._undoTimer = null;
    this._syncPending = false;
    this._offlineRetryTimer = null;
    this._signedUrlRefreshTimer = null;
    this._lastImageErrorRefreshAt = 0;
    this._backendStatus = "idle"; // "idle" | "connecting" | "connected" | "unavailable"
    this._backendHydrated = false;
    this._cacheHydrated = false;
    this._hydratedForUserId = null;
    this._backendRevision = 0;
    this._subscribedConnection = null;
    this._unsubBackend = null;
    this._pendingOps = [];
    this._loadedOpsForUser = null;
    this._flushingOps = false;
    this._broadcastChannel = null;
    this._instanceId = generateEntityId("inst");
    this._saveDebounceTimer = null;
    this._postLayoutTimer = null;
    this._historySearchQuery = "";
    this._editingHistoryKey = null;
    this._editingAisleId = null;
    this._activeLookupQuery = "";
    this._uiSessionHydrated = false;
    this._lastKnownScrollTop = 0;
    this._lastKnownDrawerScrollTop = 0;
    this._lastKnownListDrawerScrollTop = 0;
    this._pendingScrollTop = null;
    this._pendingDrawerScrollTop = null;
    this._pendingListDrawerScrollTop = null;
    this._pendingDrawerInstant = false;
    this._pendingEditorFocus = null;
    this._pendingLookupFocus = false;
    this._highlightedItemId = null;
    this._highlightTimer = null;
    this._modalSubmitHandler = null;
    this._modalStarToggleHandler = null;
    this._boundWindowResize = () => this._handleViewportEnvironmentChange();
    this._boundPageHide = () => {
      if (
        this._modalState?.kind === "starred-checkout-confirm" ||
        this._modalState?.kind === "starred-remaining"
      ) {
        this._closeModal();
      }
    };
    this._boundVisibilityRefresh = () => {
      if (!this.isConnected || this._pickerPreviewMode) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        if (
          this._modalState?.kind === "starred-checkout-confirm" ||
          this._modalState?.kind === "starred-remaining"
        ) {
          this._closeModal();
        }
        return;
      }
      this._handleForegroundResume();
    };
    this._resolveAssetUrl = (relPath) => resolveAssetUrl(relPath, this._hass);
  }

  _getEffectiveCacheUserId() {
    if (this._hass?.user?.id) {
      return String(this._hass.user.id);
    }
    return readSessionLastUserId();
  }

  _isStoreStateReadyToRender() {
    return Boolean(
      this._backendHydrated ||
        this._cacheHydrated ||
        this._backendStatus === "unavailable"
    );
  }

  _hydrateFromUserCache(userId) {
    const clean = String(userId || "").trim();
    if (!clean || clean === "local_user") {
      return false;
    }
    if (this._backendHydrated && this._hydratedForUserId === clean) {
      return true;
    }

    const cached = readCachedUserState(clean);
    if (!cached || !cached.storeData) {
      if (this._hydratedForUserId && this._hydratedForUserId !== clean) {
        this._storeData = createEmptyStoreData();
        this._cacheHydrated = false;
        this._hydratedForUserId = clean;
      }
      return false;
    }

    this._storeData = normalizeStoreData(cached.storeData);
    if (cached.cardSettings && typeof cached.cardSettings === "object") {
      this._cardSettingsMap = deepClone(cached.cardSettings);
    }
    const cardId = this._config?.card_id || "default";
    const slotKey = `${CARD_TAG}:${cardId}`;
    const framingOverlay = mergeAisleFlowCardSettings(
      this._rawLovelaceConfig,
      this._cardSettingsMap?.[slotKey]
    );
    if (Object.keys(framingOverlay).length > 0) {
      this._config = {
        ...this._config,
        ...framingOverlay,
      };
    }
    if (cached.globalSettings && typeof cached.globalSettings === "object") {
      const gs = cached.globalSettings;
      this._config = {
        ...this._config,
        ...normalizeAdminLockFields(gs),
        history_expiration_days:
          Number(gs.history_expiration_days) || this._config.history_expiration_days,
        history_max_items:
          Number(gs.history_max_items) || this._config.history_max_items,
        undo_timeout_sec:
          Number(gs.undo_timeout_sec) || this._config.undo_timeout_sec,
      };
    }
    this._cacheHydrated = true;
    this._hydratedForUserId = clean;
    return true;
  }

  _persistUserStateCache({ broadcast = false } = {}) {
    if (this._backendStatus === "unavailable") return;
    const userId = this._hass?.user?.id
      ? String(this._hass.user.id)
      : this._hydratedForUserId;
    if (!userId || userId === "local_user") return;

    const globalSettings = {
      ...normalizeAdminLockFields(this._config),
      history_expiration_days: Number(this._config.history_expiration_days) || 180,
      history_max_items: Number(this._config.history_max_items) || 400,
      undo_timeout_sec: Number(this._config.undo_timeout_sec) || 10,
    };
    writeCachedUserState(
      userId,
      this._storeData,
      globalSettings,
      this._cardSettingsMap
    );

    if (broadcast && this._broadcastChannel) {
      try {
        this._broadcastChannel.postMessage({
          type: "user_state_cache",
          sender: this._instanceId,
          user_id: userId,
          store_data: this._storeData,
          global_settings: globalSettings,
          card_settings: this._cardSettingsMap,
        });
      } catch (_) {}
    }
  }

  set isPanel(value) {
    const next = Boolean(value);
    if (this._isPanel !== next) {
      this._isPanel = next;
      if (this.isConnected && !this._pickerPreviewMode) {
        this._applyConfigToView();
      }
    }
  }

  get isPanel() {
    return this._isPanel;
  }

  set preview(value) {
    const next = Boolean(value);
    if (this._editPreview !== next) {
      this._editPreview = next;
      if (this.isConnected && !this._pickerPreviewMode) {
        this._handleViewportEnvironmentChange();
      }
    }
  }

  get preview() {
    return this._editPreview;
  }

  setConfig(config) {
    if (!config || typeof config !== "object") {
      throw new Error(`${CARD_TITLE}: Invalid configuration provided.`);
    }

    const clonedIncoming = deepClone(config);
    delete clonedIncoming.accent_color;
    delete clonedIncoming.pinkify_theme;
    delete clonedIncoming.store_data;
    this._rawLovelaceConfig = deepClone(clonedIncoming);

    const resolvedCardId =
      clonedIncoming.card_id || this._config?.card_id || "default";
    const slotKey = `${CARD_TAG}:${resolvedCardId}`;
    const serverFramingOverlay = mergeAisleFlowCardSettings(
      this._rawLovelaceConfig,
      this._cardSettingsMap?.[slotKey]
    );
    const useLocalOverride =
      !this._backendHydrated || this._backendStatus !== "connected";
    const localOverride = useLocalOverride
      ? readLocalConfigOverride(resolvedCardId) || {}
      : {};
    delete localOverride.accent_color;
    delete localOverride.pinkify_theme;
    delete localOverride.store_data;
    if (this._backendHydrated || this._cacheHydrated) {
      delete localOverride.admin_control_only;
      for (const key of ADMIN_SUBLOCK_KEYS) {
        delete localOverride[key];
      }
      delete localOverride.history_expiration_days;
      delete localOverride.history_max_items;
      delete localOverride.undo_timeout_sec;
    }

    const hydratedGlobalSettings =
      this._backendHydrated || this._cacheHydrated
        ? {
            ...normalizeAdminLockFields(this._config),
            history_expiration_days: Number(this._config.history_expiration_days) || 180,
            history_max_items: Number(this._config.history_max_items) || 400,
            undo_timeout_sec: Number(this._config.undo_timeout_sec) || 10,
          }
        : {};

    const mergedConfig = {
      ...deepClone(DEFAULT_CONFIG),
      ...clonedIncoming,
      ...serverFramingOverlay,
      ...localOverride,
      ...hydratedGlobalSettings,
      type: `custom:${CARD_TAG}`,
      card_id: resolvedCardId,
    };
    this._config = {
      ...mergedConfig,
      ...normalizeAdminLockFields(mergedConfig),
    };
    delete this._config.accent_color;
    delete this._config.pinkify_theme;
    delete this._config.store_data;

    if (this._backendStatus === "unavailable") {
      enforceHistoryRetention(
        this._storeData,
        this._config.history_expiration_days,
        this._config.history_max_items
      );
    }

    if (!this._domBuilt) {
      this._buildShadowDOM();
    }

    if (this.isConnected) {
      this._pickerPreviewMode = this._isInsideCardPicker();
      this.dataset.pickerPreview = String(this._pickerPreviewMode);
      if (this._pickerPreviewMode) {
        this._applyPickerPreviewMode();
      } else {
        this._restoreUiSessionStateIfNeeded();
        this._applyConfigToView();
      }
    }

    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor && typeof liveEditor.setConfig === "function") {
      liveEditor.setConfig(this._config);
    }
  }

  set hass(hass) {
    const prevExplicitUserId = this._hass?.user?.id
      ? String(this._hass.user.id)
      : null;
    const prevIsAdmin = this._isCurrentUserAdmin();
    const wasConnected = this._hass?.connected !== false;
    this._hass = hass;

    if (hass?.user?.id) {
      rememberSessionUserId(String(hass.user.id));
    }

    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor) {
      liveEditor.hass = hass;
    }

    if (!this.isConnected || this._pickerPreviewMode) {
      return;
    }

    const userId = this._getCurrentUserId();
    const isAdmin = this._isCurrentUserAdmin();
    const nowConnected = hass?.connected !== false;

    let userCacheChanged = false;
    if (userId !== "local_user" && this._hydratedForUserId !== userId) {
      if (this._hydratedForUserId && this._hydratedForUserId !== userId) {
        this._backendHydrated = false;
        this._cacheHydrated = false;
        this._storeData = createEmptyStoreData();
      }
      this._hydrateFromUserCache(userId);
      userCacheChanged = true;
    }

    if (this._loadedOrderForUser !== userId) {
      this._loadUserStoreOrder(userId);
    }
    if (this._loadedPrefsForUser !== userId) {
      this._loadUserPrefs(userId);
    }
    if (this._loadedOpsForUser !== userId) {
      this._loadPendingOpsForUser(userId);
    }

    if (prevExplicitUserId && userId !== prevExplicitUserId && this._subscribedConnection) {
      this._teardownBackendSubscription();
    }

    this._ensureBackendConnection();
    if (!wasConnected && nowConnected) {
      this._handleForegroundResume();
    }
    this._updateSyncIndicator();

    if (
      userCacheChanged ||
      (prevExplicitUserId !== null && userId !== prevExplicitUserId) ||
      isAdmin !== prevIsAdmin
    ) {
      this._applyConfigToView();
      if (this._drawerOpen) {
        this._syncSettingsDrawerSections();
      }
    } else if (
      this._domBuilt &&
      String(this._isFullHeightActive()) !== this.dataset.fullscreen
    ) {
      this._handleViewportEnvironmentChange();
    }
  }

  get hass() {
    return this._hass;
  }

  getCardSize() {
    return Math.max(4, Math.round(this._getCardHeight() / 50));
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: 6,
      min_rows: 4,
    };
  }

  connectedCallback() {
    if (!this._domBuilt) {
      this._buildShadowDOM();
    }

    this._pickerPreviewMode = this._isInsideCardPicker();
    this.dataset.pickerPreview = String(this._pickerPreviewMode);

    if (this._pickerPreviewMode) {
      this._applyPickerPreviewMode();
      return;
    }

    this._restoreUiSessionStateIfNeeded();
    const realUserId = this._hass?.user?.id ? String(this._hass.user.id) : null;
    if (realUserId) {
      rememberSessionUserId(realUserId);
    }
    const effectiveUserId =
      realUserId || this._getEffectiveCacheUserId() || "local_user";

    this._loadUserStoreOrder(effectiveUserId);
    this._loadUserPrefs(effectiveUserId);
    this._loadPendingOpsForUser(effectiveUserId);
    if (effectiveUserId !== "local_user") {
      this._hydrateFromUserCache(effectiveUserId);
    }
    this._ensureBackendConnection();
    this._setupBroadcastChannel();
    this._applyConfigToView();

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this._boundVisibilityRefresh);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._boundWindowResize, { passive: true });
      window.addEventListener("focus", this._boundVisibilityRefresh, { passive: true });
      window.addEventListener("pageshow", this._boundVisibilityRefresh, { passive: true });
      window.addEventListener("pagehide", this._boundPageHide, { passive: true });
      window.addEventListener("online", this._boundVisibilityRefresh, { passive: true });
      window.requestAnimationFrame(() => {
        this._handleViewportEnvironmentChange();
      });
      this._postLayoutTimer = setTimeout(() => {
        this._postLayoutTimer = null;
        this._handleViewportEnvironmentChange();
      }, 150);
    }
  }

  disconnectedCallback() {
    if (!this._pickerPreviewMode) {
      this._saveUiSessionState();
    }
    this._pendingHaptics.clear();
    if (this._itemHoldTimer) {
      clearTimeout(this._itemHoldTimer);
      this._itemHoldTimer = null;
    }
    if (this._highlightTimer) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    this._highlightedItemId = null;
    for (const dlg of this.shadowRoot?.querySelectorAll("dialog[open]") || []) {
      try {
        dlg.close();
      } catch (_) {}
    }
    this._photoLightboxOpen = false;
    this._modalState = null;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._boundVisibilityRefresh);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._boundWindowResize);
      window.removeEventListener("focus", this._boundVisibilityRefresh);
      window.removeEventListener("pageshow", this._boundVisibilityRefresh);
      window.removeEventListener("pagehide", this._boundPageHide);
      window.removeEventListener("online", this._boundVisibilityRefresh);
    }
    if (this._postLayoutTimer) {
      clearTimeout(this._postLayoutTimer);
      this._postLayoutTimer = null;
    }
    if (this._saveDebounceTimer) {
      clearTimeout(this._saveDebounceTimer);
      this._saveDebounceTimer = null;
      this._persistCardSettingsToBackend();
    }
    if (this._signedUrlRefreshTimer) {
      clearTimeout(this._signedUrlRefreshTimer);
      this._signedUrlRefreshTimer = null;
    }
    if (this._undoTimer) {
      clearTimeout(this._undoTimer);
      this._undoTimer = null;
    }
    if (this._offlineRetryTimer) {
      clearTimeout(this._offlineRetryTimer);
      this._offlineRetryTimer = null;
    }
    this._teardownBackendSubscription();
    if (this._broadcastChannel) {
      try {
        this._broadcastChannel.close();
      } catch (_) {}
      this._broadcastChannel = null;
    }
  }

  /* ------------------ Companion App Haptics (`window` event) --------------- */

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const el = e.composedPath().find((n) => n?.dataset?.haptic);
        if (!el || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(el.dataset.haptic);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    if (this._config?.haptics === false) return;
    if (this._pickerPreviewMode) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (!VALID_HAPTIC_TYPES.has(type)) return;
    if (type === "selection") {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - (this._lastSelectionHaptic || 0) < HAPTIC_SELECTION_THROTTLE_MS) return;
      this._lastSelectionHaptic = now;
    }
    dispatchCompanionHaptic(type);
  }

  _expectHapticConfirmation(actionKey = "default", ttlMs = HAPTIC_PENDING_DEFAULT_TTL_MS) {
    if (!actionKey || this._config?.haptics === false) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this._pendingHaptics.set(
      actionKey,
      now + Math.max(250, Number(ttlMs) || HAPTIC_PENDING_DEFAULT_TTL_MS)
    );
  }

  _confirmPendingHaptic(actionKey = "default", type = "success") {
    const expiresAt = this._pendingHaptics.get(actionKey);
    if (!expiresAt) return false;
    this._pendingHaptics.delete(actionKey);
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now <= expiresAt) {
      this._haptic(type);
      return true;
    }
    return false;
  }

  _clearPendingHaptic(actionKey = "default") {
    if (actionKey) {
      this._pendingHaptics.delete(actionKey);
    }
  }

  /* -------------- Card Picker, Panel & Google Cast Helpers ----------------- */

  _getCardHeight() {
    const raw = Number(this._config.card_height ?? DEFAULT_CONFIG.card_height);
    if (!Number.isFinite(raw)) return DEFAULT_CONFIG.card_height;
    return Math.min(800, Math.max(300, raw));
  }

  _isInsideCardPicker() {
    let node = this;
    while (node) {
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "HUI-CARD-PICKER" || tag.endsWith("-CARD-PICKER")) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (node.parentElement) {
        node = node.parentElement;
      } else if (root && root !== document && root.host) {
        node = root.host;
      } else {
        node = null;
      }
    }
    return false;
  }

  _isInsideEditDialog() {
    let node = this;
    while (node) {
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "HUI-DIALOG-EDIT-CARD" || tag === "HA-DIALOG" || tag === "HUI-CARD-PREVIEW") {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (node.parentElement) {
        node = node.parentElement;
      } else if (root && root !== document && root.host) {
        node = root.host;
      } else {
        node = null;
      }
    }
    return false;
  }

  _isFullHeightActive() {
    if (this._pickerPreviewMode || this._editPreview || this._isInsideEditDialog()) {
      return false;
    }

    const mode = this._config.height_mode || "auto";
    if (mode === "fullscreen") return true;
    if (mode === "fixed") return false;

    if (this._isPanel || this.hasAttribute("ispanel")) {
      return true;
    }

    let node = this;
    while (node) {
      if (node !== this && node.isPanel === true) {
        return true;
      }
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "HUI-PANEL-VIEW" || tag === "HC-LOVELACE" || tag === "HC-MAIN") {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (node.parentElement) {
        node = node.parentElement;
      } else if (root && root !== document && root.host) {
        node = root.host;
      } else {
        node = null;
      }
    }

    if (typeof document !== "undefined" && document.querySelector?.("hc-main, hc-lovelace")) {
      return true;
    }

    const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
    if (ua.includes("CrKey") || ua.includes("Fuchsia")) {
      return true;
    }

    return false;
  }

  _applyFullscreenHeight(viewport) {
    const fullHeight = this._isFullHeightActive();
    this.dataset.fullscreen = String(fullHeight);
    if (!viewport) return;

    if (!fullHeight) {
      viewport.style.height = `${this._getCardHeight()}px`;
      return;
    }

    viewport.style.height = "";

    if (this.isConnected && typeof window !== "undefined" && window.innerHeight > 0) {
      const hostRect = this.getBoundingClientRect();
      const pageTop = hostRect.top + (window.scrollY || 0);
      if (hostRect.width > 0 && pageTop >= 0 && pageTop <= 160) {
        const exactH = Math.max(240, Math.floor(window.innerHeight - pageTop));
        viewport.style.height = `${exactH}px`;
      }
    }
  }

  _applyPickerPreviewMode() {
    if (!this._domBuilt) return;
    this.dataset.fullscreen = "false";
    const viewport = this.shadowRoot.querySelector('[data-role="viewport"]');
    if (viewport) {
      viewport.style.height = "180px";
    }
    const pickerTitle = this.shadowRoot.querySelector('[data-role="picker-title"]');
    if (pickerTitle) {
      pickerTitle.textContent = this._config.title || "Aisle Flow";
    }
  }

  _handleViewportEnvironmentChange() {
    if (!this._domBuilt || this._pickerPreviewMode) return;
    if (
      this.shadowRoot?.querySelector(
        '.settings-drawer[data-open="true"]:focus-within, dialog[open]:focus-within'
      )
    ) {
      return;
    }
    const viewport = this.shadowRoot?.querySelector('[data-role="viewport"]');
    this._applyFullscreenHeight(viewport);
  }

  _saveUiSessionState(overrideCardId = null) {
    if (this._pickerPreviewMode || this._isInsideEditDialog()) return;
    const mainScroll = this.shadowRoot?.querySelector('[data-role="main-scroll"]');
    const drawerBody = this.shadowRoot?.querySelector('[data-role="drawer-body"]');
    const listDrawerBody = this.shadowRoot?.querySelector('[data-role="list-drawer-body"]');
    const lookupInput = this.shadowRoot?.querySelector('[data-role="lookup-input"]');
    if (mainScroll && mainScroll.clientHeight > 0) {
      this._lastKnownScrollTop = mainScroll.scrollTop;
    }
    if (drawerBody && this._drawerOpen && drawerBody.clientHeight > 0) {
      this._lastKnownDrawerScrollTop = drawerBody.scrollTop;
    }
    if (listDrawerBody && this._listDrawerOpen && listDrawerBody.clientHeight > 0) {
      this._lastKnownListDrawerScrollTop = listDrawerBody.scrollTop;
    }
    const lookupFocused = Boolean(
      lookupInput && this.shadowRoot?.activeElement === lookupInput
    );

    let editorFocus = null;
    if (this._drawerOpen) {
      const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
      const activeCtrl = liveEditor?.shadowRoot?.activeElement;
      if (activeCtrl && activeCtrl.dataset?.key) {
        editorFocus = {
          key: String(activeCtrl.dataset.key),
          selectionStart:
            typeof activeCtrl.selectionStart === "number"
              ? activeCtrl.selectionStart
              : null,
          selectionEnd:
            typeof activeCtrl.selectionEnd === "number"
              ? activeCtrl.selectionEnd
              : null,
        };
      }
    }

    const validUndo =
      this._undoBatch &&
      Number(this._undoBatch.expiresAt) > Date.now()
        ? this._undoBatch
        : null;

    const validEditModal =
      this._modalState &&
      this._modalState.kind === "edit-item" &&
      this._modalState.storeId &&
      this._modalState.itemId
        ? {
            storeId: String(this._modalState.storeId),
            itemId: String(this._modalState.itemId),
          }
        : null;

    const currentPathname =
      typeof window !== "undefined" ? String(window.location?.pathname || "") : "";

    const payload = {
      pathname: currentPathname,
      activeStoreId: this._activeStoreId || null,
      reorderMode: Boolean(this._reorderMode),
      drawerOpen: Boolean(this._drawerOpen),
      drawerScrollTop: Number(this._lastKnownDrawerScrollTop || 0),
      listDrawerOpen: Boolean(!this._drawerOpen && this._listDrawerOpen && this._activeStoreId),
      listDrawerScrollTop: Number(this._lastKnownListDrawerScrollTop || 0),
      editorFocus,
      savedAt: Date.now(),
      scrollTop: Number(this._lastKnownScrollTop || 0),
      activeLookupQuery: String(this._activeLookupQuery || ""),
      lookupFocused,
      undoBatch: validUndo,
      editItemModal: validEditModal,
    };

    const targetId = overrideCardId || this._config?.card_id || "default";
    writeUiSessionState(targetId, payload);
  }

  _restoreUiSessionStateIfNeeded() {
    if (this._uiSessionHydrated || this._pickerPreviewMode || this._isInsideEditDialog()) {
      return;
    }
    const cardId = this._config?.card_id || "default";
    const session =
      readUiSessionState(cardId) ||
      (cardId !== "default" ? readUiSessionState("default") : null);

    this._uiSessionHydrated = true;
    if (!session) return;

    const currentPathname =
      typeof window !== "undefined" ? String(window.location?.pathname || "") : "";
    const samePathname = !session.pathname || session.pathname === currentPathname;

    this._activeStoreId = session.activeStoreId ? String(session.activeStoreId) : null;
    this._reorderMode = Boolean(session.reorderMode);
    this._drawerOpen = Boolean(samePathname && session.drawerOpen);
    this._listDrawerOpen = Boolean(
      samePathname && !this._drawerOpen && session.listDrawerOpen && this._activeStoreId
    );
    this._lastKnownDrawerScrollTop = Math.max(0, Number(session.drawerScrollTop || 0));
    this._lastKnownListDrawerScrollTop = Math.max(
      0,
      Number(session.listDrawerScrollTop || 0)
    );
    this._pendingDrawerScrollTop = this._drawerOpen
      ? this._lastKnownDrawerScrollTop
      : null;
    this._pendingListDrawerScrollTop = this._listDrawerOpen
      ? this._lastKnownListDrawerScrollTop
      : null;
    this._pendingDrawerInstant = Boolean(
      (this._drawerOpen || this._listDrawerOpen) &&
        session.savedAt &&
        Date.now() - Number(session.savedAt) < 5000
    );
    this._pendingEditorFocus =
      this._drawerOpen && session.editorFocus && session.editorFocus.key
        ? session.editorFocus
        : null;
    this._activeLookupQuery = String(session.activeLookupQuery || "");
    this._lastKnownScrollTop = Math.max(0, Number(session.scrollTop || 0));
    this._pendingScrollTop = this._lastKnownScrollTop;
    this._pendingLookupFocus = Boolean(session.lookupFocused);
    this._pendingEditModal =
      session.editItemModal &&
      session.editItemModal.storeId &&
      session.editItemModal.itemId
        ? {
            storeId: String(session.editItemModal.storeId),
            itemId: String(session.editItemModal.itemId),
          }
        : null;

    if (
      session.undoBatch &&
      session.undoBatch.storeId &&
      Array.isArray(session.undoBatch.items) &&
      Number(session.undoBatch.expiresAt) > Date.now()
    ) {
      this._undoBatch = session.undoBatch;
      const remainingMs = Math.max(250, Number(session.undoBatch.expiresAt) - Date.now());
      if (this._undoTimer) clearTimeout(this._undoTimer);
      this._undoTimer = setTimeout(() => {
        this._undoTimer = null;
        this._undoBatch = null;
        this._saveUiSessionState();
        this._renderActiveView();
      }, remainingMs);
    }
  }

  /* ------------------ User Identity & Permissions Helpers ------------------ */

  _getCurrentUserId() {
    return this._hass?.user?.id ? String(this._hass.user.id) : "local_user";
  }

  _getCurrentUserName() {
    return this._hass?.user?.name ? String(this._hass.user.name) : "Household Member";
  }

  _isCurrentUserAdmin() {
    if (!this._hass || !this._hass.user) return true;
    return Boolean(this._hass.user.is_admin);
  }

  _isAdminSublockActive(sublockKey) {
    if (this._isCurrentUserAdmin()) return false;
    if (!this._config.admin_control_only) return false;
    return Boolean(this._config[sublockKey]);
  }

  _isCardSettingsLocked() {
    return this._isAdminSublockActive("admin_lock_card_settings");
  }

  _isGlobalHistoryLocked() {
    return this._isAdminSublockActive("admin_lock_global_history");
  }

  _isInListHistoryLocked() {
    return this._isAdminSublockActive("admin_lock_inlist_history");
  }

  _isListCreationLocked() {
    return this._isAdminSublockActive("admin_lock_list_creation");
  }

  _canAccessStore(store) {
    if (!store) return false;
    if (!store.owner_id) return true;
    if (!this._hass || !this._hass.user?.id) return true;
    const uid = this._getCurrentUserId();
    if (store.owner_id === uid) return true;
    return Array.isArray(store.shared_user_ids) && store.shared_user_ids.includes(uid);
  }

  _isListOwner(store) {
    if (!store) return false;
    if (!store.owner_id) return this._isCurrentUserAdmin();
    if (!this._hass || !this._hass.user?.id) return true;
    return store.owner_id === this._getCurrentUserId();
  }

  _getOrderedAccessibleStores() {
    const accessible = (this._storeData.lists || []).filter((s) => this._canAccessStore(s));
    const orderMap = new Map();
    (this._userStoreOrder || []).forEach((id, idx) => {
      orderMap.set(id, idx);
    });

    return accessible.slice().sort((a, b) => {
      const hasA = orderMap.has(a.id);
      const hasB = orderMap.has(b.id);
      if (hasA && hasB) return orderMap.get(a.id) - orderMap.get(b.id);
      if (hasA) return -1;
      if (hasB) return 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }

  /* ------------------------------ DOM Shell -------------------------------- */

  _buildShadowDOM() {
    this.shadowRoot.innerHTML = `
      <style>
        @media (max-width: 600px) {
          dialog.ha-modal.ha-modal,
          dialog.photo-lightbox.photo-lightbox {
            border-radius: 0;
          }
        }
        ${CARD_STYLES}
      </style>
      <ha-card>
        <div class="viewport" data-role="viewport">
          <div class="picker-preview" data-role="picker-preview" aria-hidden="true">
            <div class="picker-mock-list">
              <div class="picker-mock-row">
                <span>Trader Joe's</span>
                <span class="picker-mock-pill">4</span>
              </div>
              <div class="picker-mock-row">
                <span>Costco Wholesale</span>
                <span class="picker-mock-pill">3</span>
              </div>
            </div>
            <div class="picker-badge" data-role="picker-title">Aisle Flow</div>
          </div>

          <div class="app-shell" data-role="app-shell">
            <header class="topbar" data-role="topbar">
              <div class="topbar-left" data-role="topbar-left"></div>
              <div class="topbar-actions" data-role="topbar-actions">
                <span class="sync-pill" data-role="sync-pill" hidden>Offline / Syncing...</span>
                <button
                  type="button"
                  class="icon-btn"
                  data-role="reorder-btn"
                  data-haptic="light"
                  aria-label="Reorder Stores"
                  title="Reorder Stores"
                >
                  Reorder
                </button>
                <button
                  type="button"
                  class="icon-btn primary"
                  data-role="create-store-btn"
                  data-haptic="light"
                  aria-label="Create Store List"
                  title="Create Store List"
                >
                  + List
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  data-role="list-settings-btn"
                  data-haptic="light"
                  aria-label="Store Settings"
                  title="Store Settings"
                  hidden
                >
                  List
                </button>
                <button
                  type="button"
                  class="icon-btn settings-gear-btn"
                  data-role="settings-gear"
                  data-haptic="light"
                  aria-label="Card Settings"
                  title="Root & Card Settings"
                >
                  <ha-icon icon="mdi:cog" aria-hidden="true"></ha-icon>
                </button>
              </div>
            </header>

            <div class="sticky-lookup-wrap" data-role="store-lookup-bar" hidden></div>
            <main class="scroll-area" data-role="main-scroll"></main>
            <footer class="store-footer" data-role="store-footer" hidden></footer>
          </div>
        </div>

        <dialog
          class="ha-modal"
          data-role="modal-dialog"
          data-modal-kind="form"
          aria-labelledby="al-modal-title"
        >
          <form class="ha-modal-surface" data-role="modal-form" novalidate>
            <header class="ha-modal-header" data-role="modal-header">
              <button
                type="button"
                class="ha-modal-icon-btn"
                data-role="modal-close"
                data-modal-action="close"
                data-haptic="light"
                aria-label="Close"
                title="Close"
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
              <h2 class="ha-modal-title" id="al-modal-title" data-role="modal-title"></h2>
              <div class="ha-modal-actions">
                <button
                  type="button"
                  class="ha-modal-icon-btn"
                  data-role="modal-star-btn"
                  data-modal-action="star"
                  data-starred="false"
                  data-haptic="light"
                  aria-label="Star for this trip"
                  aria-pressed="false"
                  title="Star for this trip"
                  hidden
                >
                  <ha-icon icon="mdi:star-outline" aria-hidden="true"></ha-icon>
                </button>
                <button
                  type="button"
                  class="ha-modal-icon-btn"
                  data-role="modal-overflow-btn"
                  data-modal-action="overflow"
                  data-haptic="light"
                  aria-label="More options"
                  title="More options"
                  aria-haspopup="menu"
                  aria-expanded="false"
                  hidden
                >
                  <ha-icon icon="mdi:dots-horizontal" aria-hidden="true"></ha-icon>
                </button>
                <div
                  class="ha-modal-menu"
                  data-role="modal-overflow-menu"
                  role="menu"
                  hidden
                ></div>
                <button
                  type="submit"
                  class="ha-modal-confirm-btn"
                  data-role="modal-confirm-btn"
                  data-modal-action="confirm"
                  data-haptic="light"
                  aria-label="Save"
                  title="Save"
                  hidden
                >
                  <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
                </button>
              </div>
            </header>
            <div class="ha-modal-body" data-role="modal-body"></div>
          </form>
        </dialog>

        <div class="drawer-backdrop" data-role="drawer-backdrop" data-open="false"></div>
        <aside class="settings-drawer" data-role="settings-drawer" data-open="false" aria-label="Root Settings Drawer">
          <div class="drawer-header">
            <span class="drawer-title" data-role="settings-drawer-title">Root & Card Settings</span>
            <button
              type="button"
              class="drawer-close-btn"
              data-role="settings-close"
              data-haptic="light"
              aria-label="Close Settings"
              title="Close Settings"
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          </div>
          <div class="drawer-body" data-role="drawer-body">
            <div data-role="live-editor-mount"></div>
            <hr class="section-divider" data-role="history-divider" />
            <div data-role="history-manager"></div>
          </div>
        </aside>

        <aside class="settings-drawer" data-role="list-drawer" data-open="false" aria-label="Per-List Settings Drawer">
          <div class="drawer-header">
            <span class="drawer-title" data-role="list-drawer-title">Store Settings</span>
            <button
              type="button"
              class="drawer-close-btn"
              data-role="list-drawer-close"
              data-haptic="light"
              aria-label="Close Store Settings"
              title="Close Store Settings"
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          </div>
          <div class="drawer-body" data-role="list-drawer-body"></div>
        </aside>
      </ha-card>

      <dialog
        class="ha-modal photo-lightbox"
        data-role="photo-lightbox"
        data-modal-kind="view"
        aria-labelledby="al-lightbox-title"
      >
        <div class="ha-modal-surface">
          <header class="ha-modal-header photo-lightbox-topbar">
            <button
              type="button"
              class="ha-modal-icon-btn"
              data-role="photo-lightbox-close"
              data-modal-action="close"
              data-haptic="light"
              aria-label="Close photo"
              title="Close"
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
            <h2
              class="ha-modal-title photo-lightbox-title"
              id="al-lightbox-title"
              data-role="photo-lightbox-title"
            ></h2>
            <div class="ha-modal-actions">
              <button
                type="button"
                class="ha-modal-icon-btn"
                data-role="photo-lightbox-reset"
                data-haptic="light"
                aria-label="Reset zoom"
                title="Reset zoom"
                hidden
              >
                <ha-icon icon="mdi:magnify-minus-outline" aria-hidden="true"></ha-icon>
              </button>
            </div>
          </header>
          <div class="photo-lightbox-stage" data-role="photo-lightbox-stage">
            <img
              class="photo-lightbox-img"
              data-role="photo-lightbox-img"
              data-zoomed="false"
              data-scale="1.00"
              alt=""
              draggable="false"
            />
          </div>
        </div>
      </dialog>
    `;

    this._initHaptics();

    const mainScroll = this.shadowRoot.querySelector('[data-role="main-scroll"]');
    mainScroll.addEventListener(
      "scroll",
      () => {
        if (this._itemHoldTimer) {
          clearTimeout(this._itemHoldTimer);
          this._itemHoldTimer = null;
        }
        this._lastKnownScrollTop = mainScroll.scrollTop;
        this._saveUiSessionState();
      },
      { passive: true }
    );

    const drawerBody = this.shadowRoot.querySelector('[data-role="drawer-body"]');
    drawerBody.addEventListener(
      "scroll",
      () => {
        if (this._drawerOpen) {
          this._lastKnownDrawerScrollTop = drawerBody.scrollTop;
          this._saveUiSessionState();
        }
      },
      { passive: true }
    );

    const listDrawerBody = this.shadowRoot.querySelector('[data-role="list-drawer-body"]');
    listDrawerBody.addEventListener(
      "scroll",
      () => {
        if (this._listDrawerOpen) {
          this._lastKnownListDrawerScrollTop = listDrawerBody.scrollTop;
          this._saveUiSessionState();
        }
      },
      { passive: true }
    );

    this.shadowRoot.querySelector('[data-role="reorder-btn"]').addEventListener("click", () => {
      this._reorderMode = !this._reorderMode;
      this._saveUiSessionState();
      this._renderActiveView();
    });

    this.shadowRoot.querySelector('[data-role="create-store-btn"]').addEventListener("click", () => {
      if (this._isListCreationLocked()) return;
      this._openCreateStoreModal();
    });

    this.shadowRoot.querySelector('[data-role="list-settings-btn"]').addEventListener("click", () => {
      this._toggleListDrawer(!this._listDrawerOpen);
    });

    this.shadowRoot.querySelector('[data-role="settings-gear"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(!this._drawerOpen);
    });

    this.shadowRoot.querySelector('[data-role="settings-close"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(false);
    });

    this.shadowRoot.querySelector('[data-role="list-drawer-close"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleListDrawer(false);
    });

    this.shadowRoot.querySelector('[data-role="drawer-backdrop"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(false);
      this._toggleListDrawer(false);
    });

    const modalDialog = this.shadowRoot.querySelector('[data-role="modal-dialog"]');
    const modalForm = this.shadowRoot.querySelector('[data-role="modal-form"]');
    const modalCloseBtn = this.shadowRoot.querySelector('[data-role="modal-close"]');
    const modalStarBtn = this.shadowRoot.querySelector('[data-role="modal-star-btn"]');
    const overflowBtn = this.shadowRoot.querySelector('[data-role="modal-overflow-btn"]');
    const overflowMenu = this.shadowRoot.querySelector('[data-role="modal-overflow-menu"]');

    modalCloseBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._closeModal();
    });

    modalStarBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (typeof this._modalStarToggleHandler === "function") {
        this._modalStarToggleHandler();
      }
    });

    overflowBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const nextOpen = Boolean(overflowMenu.hidden);
      overflowMenu.hidden = !nextOpen;
      overflowBtn.setAttribute("aria-expanded", String(nextOpen));
    });

    modalDialog.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (ev.target === modalDialog) {
        this._closeModal();
        return;
      }
      if (
        overflowMenu &&
        !overflowMenu.hidden &&
        !ev.target?.closest?.('[data-role="modal-overflow-menu"], [data-role="modal-overflow-btn"]')
      ) {
        overflowMenu.hidden = true;
        overflowBtn.setAttribute("aria-expanded", "false");
      }
    });

    modalDialog.addEventListener("cancel", (ev) => {
      if (overflowMenu && !overflowMenu.hidden) {
        ev.preventDefault();
        overflowMenu.hidden = true;
        overflowBtn.setAttribute("aria-expanded", "false");
        try {
          overflowBtn.focus({ preventScroll: true });
        } catch (_) {}
      }
    });

    modalDialog.addEventListener("close", () => {
      if (overflowMenu) {
        overflowMenu.hidden = true;
      }
      overflowBtn?.setAttribute("aria-expanded", "false");
      if (modalStarBtn) {
        modalStarBtn.hidden = true;
        modalStarBtn.dataset.starred = "false";
        modalStarBtn.setAttribute("aria-pressed", "false");
      }
      if (modalCloseBtn) {
        modalCloseBtn.title = "Close";
        modalCloseBtn.setAttribute("aria-label", "Close");
      }
      const modalConfirmBtn = this.shadowRoot.querySelector('[data-role="modal-confirm-btn"]');
      if (modalConfirmBtn) {
        modalConfirmBtn.dataset.haptic = "light";
      }
      this._modalSubmitHandler = null;
      this._modalStarToggleHandler = null;
      if (this._modalState) {
        this._modalState = null;
        this._saveUiSessionState();
      }
    });

    modalForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (typeof this._modalSubmitHandler === "function") {
        this._modalSubmitHandler();
      }
    });

    this._setupPhotoLightbox();

    this.shadowRoot.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        if (this._drawerOpen || this._listDrawerOpen) {
          ev.stopPropagation();
          this._toggleDrawer(false);
          this._toggleListDrawer(false);
        }
      }
    });

    hydrateFallbackHaIcons(this.shadowRoot);
    this._domBuilt = true;
  }

  _setupPhotoLightbox() {
    const lightbox = this.shadowRoot.querySelector('[data-role="photo-lightbox"]');
    const stage = this.shadowRoot.querySelector('[data-role="photo-lightbox-stage"]');
    const imgEl = this.shadowRoot.querySelector('[data-role="photo-lightbox-img"]');
    const closeBtn = this.shadowRoot.querySelector('[data-role="photo-lightbox-close"]');
    const resetBtn = this.shadowRoot.querySelector('[data-role="photo-lightbox-reset"]');
    if (!lightbox || !stage || !imgEl || !closeBtn || !resetBtn) return;

    const pointers = new Map();
    const state = {
      scale: 1,
      tx: 0,
      ty: 0,
      pinchStart: null,
      panStart: null,
      hadMultiTouch: false,
      lastTapAt: 0,
      lastTapX: 0,
      lastTapY: 0,
    };

    const applyTransform = () => {
      let s = Math.min(5, Math.max(1, Number(state.scale) || 1));
      let tx = Number(state.tx) || 0;
      let ty = Number(state.ty) || 0;

      if (s <= 1.005) {
        s = 1;
        tx = 0;
        ty = 0;
      } else {
        const baseW = imgEl.offsetWidth || 320;
        const baseH = imgEl.offsetHeight || 320;
        const stageW = stage.clientWidth || 360;
        const stageH = stage.clientHeight || 360;
        const maxTx = Math.max(48, (baseW * s - Math.min(stageW * 0.82, baseW)) * 0.5);
        const maxTy = Math.max(48, (baseH * s - Math.min(stageH * 0.82, baseH)) * 0.5);
        tx = Math.min(maxTx, Math.max(-maxTx, tx));
        ty = Math.min(maxTy, Math.max(-maxTy, ty));
      }

      state.scale = s;
      state.tx = tx;
      state.ty = ty;

      imgEl.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
      imgEl.dataset.scale = s.toFixed(2);
      imgEl.dataset.zoomed = String(s > 1.02);

      if (s > 1.02) {
        const label = `Reset zoom (${s.toFixed(1)}x)`;
        resetBtn.hidden = false;
        resetBtn.title = label;
        resetBtn.setAttribute("aria-label", label);
      } else {
        resetBtn.hidden = true;
        resetBtn.title = "Reset zoom";
        resetBtn.setAttribute("aria-label", "Reset zoom");
      }
    };

    this._resetPhotoLightboxTransform = () => {
      pointers.clear();
      state.scale = 1;
      state.tx = 0;
      state.ty = 0;
      state.pinchStart = null;
      state.panStart = null;
      state.hadMultiTouch = false;
      applyTransform();
    };

    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._closePhotoLightbox();
    });

    resetBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._resetPhotoLightboxTransform();
    });

    lightbox.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (ev.target === lightbox) {
        this._closePhotoLightbox();
      }
    });

    lightbox.addEventListener("close", () => {
      this._photoLightboxOpen = false;
      if (typeof this._resetPhotoLightboxTransform === "function") {
        this._resetPhotoLightboxTransform();
      }
      imgEl.onload = null;
      imgEl.onerror = null;
    });

    for (const evtName of ["gesturestart", "gesturechange", "gestureend"]) {
      stage.addEventListener(evtName, (ev) => {
        if (this._photoLightboxOpen) ev.preventDefault();
      });
    }

    stage.addEventListener("pointerdown", (ev) => {
      if (!this._photoLightboxOpen) return;
      ev.preventDefault();
      ev.stopPropagation();
      try {
        stage.setPointerCapture(ev.pointerId);
      } catch (_) {}

      pointers.set(ev.pointerId, {
        x: ev.clientX,
        y: ev.clientY,
        target: ev.target,
      });

      if (pointers.size === 1) {
        state.hadMultiTouch = false;
        state.pinchStart = null;
        state.panStart = {
          pointerId: ev.pointerId,
          origX: ev.clientX,
          origY: ev.clientY,
          baseTx: state.tx,
          baseTy: state.ty,
          moved: false,
          downTarget: ev.target,
        };
      } else if (pointers.size >= 2) {
        state.hadMultiTouch = true;
        state.panStart = null;
        const [p1, p2] = Array.from(pointers.values());
        state.pinchStart = {
          dist: Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
          midX: (p1.x + p2.x) * 0.5,
          midY: (p1.y + p2.y) * 0.5,
          scale: state.scale,
          tx: state.tx,
          ty: state.ty,
        };
      }
    });

    stage.addEventListener("pointermove", (ev) => {
      if (!this._photoLightboxOpen || !pointers.has(ev.pointerId)) return;
      ev.preventDefault();
      const prev = pointers.get(ev.pointerId);
      pointers.set(ev.pointerId, {
        ...prev,
        x: ev.clientX,
        y: ev.clientY,
      });

      if (pointers.size >= 2 && state.pinchStart) {
        const [p1, p2] = Array.from(pointers.values());
        const curDist = Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const curMidX = (p1.x + p2.x) * 0.5;
        const curMidY = (p1.y + p2.y) * 0.5;
        const rect = stage.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;

        const nextScale = Math.min(
          5,
          Math.max(1, state.pinchStart.scale * (curDist / state.pinchStart.dist))
        );
        const ratio = nextScale / state.pinchStart.scale;

        state.scale = nextScale;
        state.tx =
          curMidX - cx - (state.pinchStart.midX - cx - state.pinchStart.tx) * ratio;
        state.ty =
          curMidY - cy - (state.pinchStart.midY - cy - state.pinchStart.ty) * ratio;
        applyTransform();
      } else if (
        pointers.size === 1 &&
        state.panStart &&
        state.panStart.pointerId === ev.pointerId
      ) {
        const dx = ev.clientX - state.panStart.origX;
        const dy = ev.clientY - state.panStart.origY;
        if (Math.hypot(dx, dy) > 6) {
          state.panStart.moved = true;
        }
        if (state.scale > 1.01) {
          state.tx = state.panStart.baseTx + dx;
          state.ty = state.panStart.baseTy + dy;
          applyTransform();
        }
      }
    });

    const handlePointerEnd = (ev, isCancel) => {
      if (!pointers.has(ev.pointerId)) return;
      try {
        if (stage.hasPointerCapture?.(ev.pointerId)) {
          stage.releasePointerCapture(ev.pointerId);
        }
      } catch (_) {}
      pointers.delete(ev.pointerId);

      if (pointers.size === 1) {
        const [remId, remPt] = Array.from(pointers.entries())[0];
        state.pinchStart = null;
        state.panStart = {
          pointerId: remId,
          origX: remPt.x,
          origY: remPt.y,
          baseTx: state.tx,
          baseTy: state.ty,
          moved: true,
          downTarget: remPt.target,
        };
      } else if (pointers.size === 0) {
        if (!isCancel && !state.hadMultiTouch && state.panStart && !state.panStart.moved) {
          if (state.panStart.downTarget === stage) {
            this._closePhotoLightbox();
          } else {
            const now = Date.now();
            if (
              now - state.lastTapAt < 300 &&
              Math.hypot(ev.clientX - state.lastTapX, ev.clientY - state.lastTapY) < 36
            ) {
              state.lastTapAt = 0;
              if (state.scale > 1.05) {
                state.scale = 1;
                state.tx = 0;
                state.ty = 0;
              } else {
                const rect = stage.getBoundingClientRect();
                const cx = rect.left + rect.width * 0.5;
                const cy = rect.top + rect.height * 0.5;
                state.scale = 2.5;
                state.tx = -(ev.clientX - cx) * 1.5;
                state.ty = -(ev.clientY - cy) * 1.5;
              }
              this._haptic("medium");
              applyTransform();
            } else {
              state.lastTapAt = now;
              state.lastTapX = ev.clientX;
              state.lastTapY = ev.clientY;
            }
          }
        }
        state.pinchStart = null;
        state.panStart = null;
        state.hadMultiTouch = false;
      }
    };

    stage.addEventListener("pointerup", (ev) => handlePointerEnd(ev, false));
    stage.addEventListener("pointercancel", (ev) => handlePointerEnd(ev, true));

    stage.addEventListener(
      "wheel",
      (ev) => {
        if (!this._photoLightboxOpen) return;
        ev.preventDefault();
        ev.stopPropagation();
        const factor = ev.deltaY < 0 ? 1.18 : 1 / 1.18;
        const prevScale = state.scale;
        const nextScale = Math.min(5, Math.max(1, prevScale * factor));
        if (Math.abs(nextScale - prevScale) < 0.001) return;

        const rect = stage.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const ratio = nextScale / prevScale;
        state.scale = nextScale;
        state.tx = ev.clientX - cx - (ev.clientX - cx - state.tx) * ratio;
        state.ty = ev.clientY - cy - (ev.clientY - cy - state.ty) * ratio;
        applyTransform();
      },
      { passive: false }
    );
  }

  _openPhotoLightbox(item) {
    const src = this._resolveImageDisplayUrl(item?.image);
    if (!src || !this.shadowRoot) return;

    const lightbox = this.shadowRoot.querySelector('[data-role="photo-lightbox"]');
    const titleEl = this.shadowRoot.querySelector('[data-role="photo-lightbox-title"]');
    const imgEl = this.shadowRoot.querySelector('[data-role="photo-lightbox-img"]');
    const closeBtn = this.shadowRoot.querySelector('[data-role="photo-lightbox-close"]');
    if (!lightbox || !imgEl) return;

    const itemName = String(item?.name || "Item Photo");
    if (titleEl) {
      titleEl.textContent = itemName;
    }

    imgEl.style.width = "";
    imgEl.alt = itemName;
    imgEl.onload = () => {
      const nw = imgEl.naturalWidth || 0;
      const nh = imgEl.naturalHeight || 0;
      if (nw > 0 && nh > 0 && Math.max(nw, nh) < 360) {
        const scaleUp = 360 / Math.max(nw, nh);
        imgEl.style.width = `${Math.round(nw * scaleUp)}px`;
      } else {
        imgEl.style.width = "";
      }
    };
    imgEl.onerror = () => {
      this._handleSignedImageError(item?.image);
    };
    imgEl.src = src;

    if (typeof this._resetPhotoLightboxTransform === "function") {
      this._resetPhotoLightboxTransform();
    }

    this._photoLightboxOpen = true;
    if (!lightbox.open) {
      try {
        lightbox.showModal();
      } catch (_) {
        lightbox.setAttribute("open", "");
      }
    }

    setTimeout(() => {
      try {
        closeBtn?.focus({ preventScroll: true });
      } catch (_) {}
    }, 20);
  }

  _closePhotoLightbox() {
    this._photoLightboxOpen = false;
    const lightbox = this.shadowRoot?.querySelector('[data-role="photo-lightbox"]');
    const imgEl = this.shadowRoot?.querySelector('[data-role="photo-lightbox-img"]');
    if (lightbox && lightbox.open) {
      try {
        lightbox.close();
      } catch (_) {
        lightbox.removeAttribute("open");
      }
    }
    if (typeof this._resetPhotoLightboxTransform === "function") {
      this._resetPhotoLightboxTransform();
    }
    if (imgEl) {
      imgEl.onload = null;
      imgEl.onerror = null;
    }
  }

  _toggleDrawer(open) {
    this._drawerOpen = Boolean(open);
    if (this._drawerOpen) {
      this._listDrawerOpen = false;
      this._syncSettingsDrawerSections();
    }

    const drawer = this.shadowRoot.querySelector('[data-role="settings-drawer"]');
    const listDrawer = this.shadowRoot.querySelector('[data-role="list-drawer"]');
    const backdrop = this.shadowRoot.querySelector('[data-role="drawer-backdrop"]');

    drawer.dataset.open = String(this._drawerOpen);
    listDrawer.dataset.open = String(this._listDrawerOpen);
    backdrop.dataset.open = String(this._drawerOpen || this._listDrawerOpen);
    this._saveUiSessionState();
  }

  _syncSettingsDrawerSections() {
    if (!this._domBuilt || !this.shadowRoot) return;

    const cardSettingsLocked = this._isCardSettingsLocked();
    const globalHistoryLocked = this._isGlobalHistoryLocked();
    const drawerTitle = this.shadowRoot.querySelector('[data-role="settings-drawer-title"]');
    const editorMount = this.shadowRoot.querySelector('[data-role="live-editor-mount"]');
    const historyDivider = this.shadowRoot.querySelector('[data-role="history-divider"]');
    const historyMount = this.shadowRoot.querySelector('[data-role="history-manager"]');

    if (drawerTitle) {
      if (cardSettingsLocked && globalHistoryLocked) {
        drawerTitle.textContent = "Personal Display Settings";
      } else if (cardSettingsLocked && !globalHistoryLocked) {
        drawerTitle.textContent = "Display & Household History";
      } else {
        drawerTitle.textContent = "Root & Card Settings";
      }
    }

    if (editorMount) {
      editorMount.hidden = false;
      let liveEditor = editorMount.querySelector('[data-role="live-editor"]');
      if (!liveEditor) {
        liveEditor = document.createElement(EDITOR_TAG);
        liveEditor.dataset.role = "live-editor";
        liveEditor.dataset.liveDrawer = "true";
        liveEditor.hass = this._hass;
        liveEditor.addEventListener("config-changed", (ev) => {
          this._handleLiveEditorConfigChanged(ev);
        });
        liveEditor.addEventListener("user-prefs-changed", (ev) => {
          const detail = ev.detail || {};
          if (typeof detail.pinkify === "boolean") {
            this._saveUserPinkify(detail.pinkify);
          }
          if (typeof detail.showLastPurchased === "boolean") {
            this._saveUserShowLastPurchasedOnList(detail.showLastPurchased);
          }
        });
        editorMount.appendChild(liveEditor);
      }
      liveEditor.dataset.liveDrawer = "true";
      liveEditor.dataset.pinkify = String(Boolean(this._userPinkify));
      liveEditor.hass = this._hass;
      liveEditor.setConfig(this._config);
      if (typeof liveEditor.setUserPrefs === "function") {
        liveEditor.setUserPrefs({
          userName: this._getCurrentUserName(),
          pinkify: Boolean(this._userPinkify),
          showLastPurchased: Boolean(this._userShowLastPurchasedOnList),
        });
      }
    }

    if (historyDivider) {
      historyDivider.hidden = globalHistoryLocked;
    }
    if (historyMount) {
      historyMount.hidden = globalHistoryLocked;
      if (!globalHistoryLocked) {
        this._renderHistoryManager();
      }
    }
  }

  _toggleListDrawer(open) {
    this._listDrawerOpen = Boolean(open);
    if (!this._listDrawerOpen) {
      this._editingAisleId = null;
    }
    if (this._listDrawerOpen) {
      this._drawerOpen = false;
      this._fetchHouseholdUsers();
      this._renderListDrawer();
    }

    const drawer = this.shadowRoot.querySelector('[data-role="settings-drawer"]');
    const listDrawer = this.shadowRoot.querySelector('[data-role="list-drawer"]');
    const backdrop = this.shadowRoot.querySelector('[data-role="drawer-backdrop"]');

    drawer.dataset.open = String(this._drawerOpen);
    listDrawer.dataset.open = String(this._listDrawerOpen);
    backdrop.dataset.open = String(this._drawerOpen || this._listDrawerOpen);
    this._saveUiSessionState();
  }

  /* ---------------- Persistence, Sync & Media Storage ---------------------- */

  _setupBroadcastChannel() {
    if (this._broadcastChannel || typeof BroadcastChannel !== "function") return;
    try {
      this._broadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      this._broadcastChannel.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.sender === this._instanceId) return;
        if (
          msg.type === "user_prefs" &&
          msg.user_id === this._getCurrentUserId() &&
          msg.prefs &&
          typeof msg.prefs === "object"
        ) {
          if (typeof msg.prefs.pinkify_theme === "boolean") {
            this._userPinkify = Boolean(msg.prefs.pinkify_theme);
            this._applyPinkifyThemeState();
          }
          if (typeof msg.prefs.show_last_purchased_on_list === "boolean") {
            const nextShowLp = Boolean(msg.prefs.show_last_purchased_on_list);
            if (this._userShowLastPurchasedOnList !== nextShowLp) {
              this._userShowLastPurchasedOnList = nextShowLp;
              this._syncUserPrefsControls();
              this._renderActiveView();
            }
          }
          return;
        }
        if (
          msg.type === "user_state_cache" &&
          msg.user_id &&
          msg.user_id === (this._hass?.user?.id ? String(this._hass.user.id) : this._hydratedForUserId) &&
          msg.store_data
        ) {
          writeCachedUserState(
            msg.user_id,
            msg.store_data,
            msg.global_settings || null,
            msg.card_settings || this._cardSettingsMap
          );
          if (!this._backendHydrated) {
            if (msg.card_settings && typeof msg.card_settings === "object") {
              this._cardSettingsMap = deepClone(msg.card_settings);
            }
            this._storeData = normalizeStoreData(msg.store_data);
            this._cacheHydrated = true;
            this._hydratedForUserId = String(msg.user_id);
            this._renderActiveView();
          }
          return;
        }
        if (
          msg.type === "sandbox_store" &&
          this._backendStatus !== "connected" &&
          msg.store_data
        ) {
          this._storeData = normalizeStoreData(msg.store_data);
          this._renderActiveView();
          if (this._drawerOpen && !this._isGlobalHistoryLocked()) this._renderHistoryManager();
          if (this._listDrawerOpen) this._renderListDrawer();
        }
      };
    } catch (_) {
      this._broadcastChannel = null;
    }
  }

  _loadPendingOpsForUser(userId) {
    this._loadedOpsForUser = userId;
    this._pendingOps = readPendingOps(userId);
  }

  _teardownBackendSubscription() {
    const prevConn = this._subscribedConnection;
    const prevUnsub = this._unsubBackend;
    this._subscribedConnection = null;
    this._unsubBackend = null;
    if (typeof prevUnsub === "function" && prevConn?.connected !== false && this._hass?.connected !== false) {
      try {
        Promise.resolve(prevUnsub()).catch(() => {});
      } catch (_) {}
    }
    if (this._backendStatus === "connected" || this._backendStatus === "connecting") {
      this._backendStatus = "idle";
    }
  }

  _hydrateSandboxFallbackStore() {
    const fallback = readSandboxFallbackStore();
    if (fallback) {
      this._storeData = normalizeStoreData(fallback);
    } else {
      this._storeData = createDefaultStoreData();
    }
  }

  _ensureBackendConnection() {
    if (this._pickerPreviewMode || !this.isConnected || !this._hass) return;

    if (typeof this._hass?.connection?.subscribeMessage !== "function") {
      if (this._backendStatus === "idle") {
        this._backendStatus = "unavailable";
        this._backendHydrated = true;
        this._hydrateSandboxFallbackStore();
        this._applyConfigToView();
      }
      return;
    }

    if (
      this._subscribedConnection === this._hass.connection &&
      (this._backendStatus === "connecting" || this._backendStatus === "connected")
    ) {
      return;
    }

    if (this._unsubBackend) {
      const oldUnsub = this._unsubBackend;
      this._unsubBackend = null;
      try {
        Promise.resolve(oldUnsub()).catch(() => {});
      } catch (_) {}
    }

    const activeConn = this._hass.connection;
    this._subscribedConnection = activeConn;
    this._backendStatus = "connecting";

    try {
      activeConn
        .subscribeMessage(
          (statePayload) => {
            if (this._subscribedConnection !== activeConn) return;
            this._handleBackendStateUpdate(statePayload);
          },
          { type: "aisle_flow/subscribe" }
        )
        .then((unsub) => {
          if (!this.isConnected || this._subscribedConnection !== activeConn) {
            try {
              Promise.resolve(unsub()).catch(() => {});
            } catch (_) {}
            return;
          }
          this._unsubBackend = unsub;
          if (this._backendHydrated) {
            this._backendStatus = "connected";
            if (this._pendingOps.length > 0) {
              this._flushPendingMutations();
            }
          }
          this._updateSyncIndicator();
        })
        .catch((err) => {
          if (this._subscribedConnection !== activeConn) return;
          const code = String(err?.code || "");
          const message = String(err?.message || "");
          if (code === "unknown_command" || /unknown command/i.test(message)) {
            this._backendStatus = "unavailable";
            this._backendHydrated = true;
            this._hydrateSandboxFallbackStore();
            this._applyConfigToView();
          } else {
            this._subscribedConnection = null;
            this._backendStatus = "idle";
          }
          this._updateSyncIndicator();
        });
    } catch (_) {
      this._subscribedConnection = null;
      this._backendStatus = "idle";
    }
  }

  async _handleForegroundResume() {
    if (!this.isConnected || this._pickerPreviewMode || !this._hass) return;
    this._ensureBackendConnection();
    if (this._pendingOps.length > 0) {
      await this._flushPendingMutations();
    } else if (this._backendStatus === "connected") {
      await this._pullBackendStateNow();
    }
    this._updateSyncIndicator();
  }

  async _pullBackendStateNow() {
    if (!this._hass?.callWS || this._flushingOps || this._pendingOps.length > 0) return;
    try {
      const snapshot = await this._hass.callWS({ type: "aisle_flow/get_state" });
      if (snapshot && typeof snapshot === "object") {
        this._handleBackendStateUpdate(snapshot);
      }
    } catch (err) {
      const code = String(err?.code || "");
      if (code === "unknown_command") {
        this._backendStatus = "unavailable";
        this._backendHydrated = true;
        this._hydrateSandboxFallbackStore();
        this._applyConfigToView();
      }
    }
  }

  _handleBackendStateUpdate(statePayload, { forceApply = false } = {}) {
    if (!statePayload || typeof statePayload !== "object") return;
    this._backendStatus = "connected";
    this._backendHydrated = true;

    const currentUid = this._getCurrentUserId();
    if (currentUid !== "local_user") {
      rememberSessionUserId(currentUid);
    }

    if (!forceApply && (this._flushingOps || this._pendingOps.length > 0)) {
      if (!this._cacheHydrated && (!this._storeData.lists || this._storeData.lists.length === 0)) {
        this._storeData = normalizeStoreData({
          lists: statePayload.lists,
          history: statePayload.history,
        });
        this._cacheHydrated = true;
        if (currentUid !== "local_user") {
          this._hydratedForUserId = currentUid;
        }
        if (this._domBuilt && !this._pickerPreviewMode) {
          this._renderActiveView();
        }
      }
      if (!this._flushingOps && this._pendingOps.length > 0) {
        this._flushPendingMutations();
      }
      return;
    }

    const incomingRev = Number(statePayload.revision || 0);
    if (incomingRev > 0) {
      this._backendRevision = incomingRev;
    }

    const resolvedCardId = this._config.card_id || "default";
    const slotKey = `${CARD_TAG}:${resolvedCardId}`;
    if (statePayload.card_settings && typeof statePayload.card_settings === "object") {
      const nextCardSettings = deepClone(statePayload.card_settings);
      if (this._saveDebounceTimer && this._cardSettingsMap?.[slotKey]) {
        nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
      }
      this._cardSettingsMap = nextCardSettings;
    }

    const framingOverlay = mergeAisleFlowCardSettings(
      this._rawLovelaceConfig,
      this._cardSettingsMap?.[slotKey]
    );

    const gs =
      statePayload.global_settings && typeof statePayload.global_settings === "object"
        ? statePayload.global_settings
        : null;

    this._config = {
      ...deepClone(DEFAULT_CONFIG),
      ...deepClone(this._rawLovelaceConfig),
      ...framingOverlay,
      ...(gs
        ? {
            ...normalizeAdminLockFields(gs),
            history_expiration_days:
              Number(gs.history_expiration_days) || this._config.history_expiration_days,
            history_max_items:
              Number(gs.history_max_items) || this._config.history_max_items,
            undo_timeout_sec:
              Number(gs.undo_timeout_sec) || this._config.undo_timeout_sec,
          }
        : {
            ...normalizeAdminLockFields(this._config),
            history_expiration_days: this._config.history_expiration_days,
            history_max_items: this._config.history_max_items,
            undo_timeout_sec: this._config.undo_timeout_sec,
          }),
      type: `custom:${CARD_TAG}`,
      card_id: resolvedCardId,
    };
    delete this._config.accent_color;
    delete this._config.pinkify_theme;
    delete this._config.store_data;

    if (!this._saveDebounceTimer && this._pendingOps.length === 0) {
      clearLocalConfigOverride(resolvedCardId);
    }

    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor && typeof liveEditor.setConfig === "function") {
      liveEditor.setConfig(this._config);
    }

    this._storeData = normalizeStoreData({
      lists: statePayload.lists,
      history: statePayload.history,
    });
    this._cacheHydrated = true;
    if (currentUid !== "local_user") {
      this._hydratedForUserId = currentUid;
    }
    this._persistUserStateCache({ broadcast: false });
    this._scheduleSignedUrlRefreshIfNeeded();

    this._updateSyncIndicator();

    if (!this._domBuilt || this._pickerPreviewMode) return;

    const viewport = this.shadowRoot.querySelector('[data-role="viewport"]');
    this._applyFullscreenHeight(viewport);
    this.dataset.compact = String(Boolean(this._config.compact_density));

    if (this._activeStoreId) {
      const activeStore = this._getStoreById(this._activeStoreId);
      if (!activeStore || !this._canAccessStore(activeStore)) {
        this._activeStoreId = null;
        if (this._listDrawerOpen) {
          this._toggleListDrawer(false);
        }
      }
    }

    this._renderActiveView();
    if (this._pendingEditModal) {
      const pending = this._pendingEditModal;
      this._pendingEditModal = null;
      this._openItemEditModal(pending.storeId, pending.itemId);
    } else if (
      (this._modalState?.kind === "starred-checkout-confirm" ||
        this._modalState?.kind === "starred-remaining") &&
      this._modalState.storeId
    ) {
      const modalStore = this._getStoreById(this._modalState.storeId);
      const stillChecked = modalStore
        ? modalStore.items.filter((it) => it.checked)
        : [];
      const stillRemaining = modalStore
        ? modalStore.items.filter((it) => !it.checked && Boolean(it.starred))
        : [];
      if (stillChecked.length === 0 || stillRemaining.length === 0) {
        this._closeModal();
      } else {
        this._openStarredCheckoutConfirmModal(modalStore.id);
      }
    }
    if (this._drawerOpen) {
      this._syncSettingsDrawerSections();
    }
    if (this._listDrawerOpen) {
      this._renderListDrawer();
    }
  }

  _updateSyncIndicator() {
    const pill = this.shadowRoot?.querySelector('[data-role="sync-pill"]');
    if (!pill) return;
    const wsDisconnected = this._hass && this._hass.connected === false;
    const hasQueuedOps =
      this._backendStatus !== "unavailable" &&
      Boolean(this._hass?.connection?.subscribeMessage) &&
      this._pendingOps.length > 0 &&
      (wsDisconnected || !this._flushingOps);
    pill.hidden = !(wsDisconnected || this._syncPending || hasQueuedOps);
  }

  _dispatchStoreMutation(action, payload = {}) {
    const cardId = this._config.card_id || "default";
    this._saveUiSessionState(cardId);

    if (
      this._backendStatus === "unavailable" ||
      typeof this._hass?.connection?.subscribeMessage !== "function"
    ) {
      const evicted = enforceHistoryRetention(
        this._storeData,
        this._config.history_expiration_days,
        this._config.history_max_items
      );
      if (evicted.length > 0) {
        this._cleanupOrphanedImages(evicted);
      }
      writeSandboxFallbackStore(this._storeData);
      if (this._broadcastChannel) {
        try {
          this._broadcastChannel.postMessage({
            type: "sandbox_store",
            sender: this._instanceId,
            store_data: this._storeData,
          });
        } catch (_) {}
      }
      if (action === "checkout_store" && payload?.checkout_id) {
        this._confirmPendingHaptic(`checkout:${payload.checkout_id}`, "success");
      }
      return;
    }

    this._persistUserStateCache({ broadcast: true });

    const userId = this._getCurrentUserId();
    const op = {
      op_id: generateEntityId("op"),
      action,
      payload: deepClone(payload),
    };
    this._pendingOps.push(op);
    writePendingOps(userId, this._pendingOps);
    this._ensureBackendConnection();
    this._flushPendingMutations();
  }

  async _flushPendingMutations() {
    if (this._flushingOps || this._pendingOps.length === 0) return;

    if (
      !this._hass?.callWS ||
      this._hass.connected === false ||
      this._backendStatus === "unavailable"
    ) {
      this._updateSyncIndicator();
      this._scheduleOfflineMutationRetry();
      return;
    }

    if (this._backendStatus !== "connected") {
      this._ensureBackendConnection();
      this._updateSyncIndicator();
      this._scheduleOfflineMutationRetry();
      return;
    }

    this._flushingOps = true;
    this._updateSyncIndicator();
    const userId = this._getCurrentUserId();
    let latestServerState = null;
    let shouldResyncFromServer = false;

    try {
      while (this._pendingOps.length > 0) {
        if (!this._hass?.callWS || this._hass.connected === false) {
          this._scheduleOfflineMutationRetry();
          break;
        }
        const currentOp = this._pendingOps[0];
        try {
          const resp = await this._hass.callWS({
            type: "aisle_flow/mutate",
            action: currentOp.action,
            payload: currentOp.payload,
            op_id: currentOp.op_id,
          });
          this._pendingOps.shift();
          writePendingOps(userId, this._pendingOps);
          if (currentOp.action === "checkout_store" && currentOp.payload?.checkout_id) {
            this._confirmPendingHaptic(`checkout:${currentOp.payload.checkout_id}`, "success");
          }
          if (resp?.state) {
            latestServerState = resp.state;
          }
        } catch (err) {
          const code = String(err?.code || "");
          if (code === "unknown_command") {
            this._backendStatus = "unavailable";
            writeSandboxFallbackStore(this._storeData);
            if (currentOp.action === "checkout_store" && currentOp.payload?.checkout_id) {
              this._confirmPendingHaptic(`checkout:${currentOp.payload.checkout_id}`, "success");
            }
            break;
          }
          if (
            code === "unauthorized" ||
            code === "not_found" ||
            code === "invalid_format"
          ) {
            this._pendingOps.shift();
            writePendingOps(userId, this._pendingOps);
            if (currentOp.action === "checkout_store" && currentOp.payload?.checkout_id) {
              this._clearPendingHaptic(`checkout:${currentOp.payload.checkout_id}`);
            }
            this._haptic("failure");
            shouldResyncFromServer = true;
            continue;
          }
          this._scheduleOfflineMutationRetry();
          break;
        }
      }
    } finally {
      this._flushingOps = false;
      this._updateSyncIndicator();
    }

    if (this._pendingOps.length === 0) {
      if (shouldResyncFromServer) {
        await this._pullBackendStateNow();
      } else if (latestServerState) {
        this._handleBackendStateUpdate(latestServerState, { forceApply: true });
      }
    }
  }

  _scheduleOfflineMutationRetry() {
    if (this._offlineRetryTimer) return;
    this._offlineRetryTimer = setTimeout(() => {
      this._offlineRetryTimer = null;
      if (this.isConnected && !this._pickerPreviewMode) {
        if (this._pendingOps.length > 0) {
          this._flushPendingMutations();
        }
      }
    }, 2500);
  }

  _handleLiveEditorConfigChanged(event) {
    event.stopPropagation();
    const rawUpdated = event.detail?.config;
    if (!rawUpdated || typeof rawUpdated !== "object") return;

    const updated = deepClone(rawUpdated);
    const prevLocks = normalizeAdminLockFields(this._config);
    if (!this._isCurrentUserAdmin()) {
      Object.assign(updated, prevLocks);
    }

    const prevTitle = String(this._config.title ?? DEFAULT_CONFIG.title);
    const prevShowHeader = Boolean(this._config.show_header !== false);
    const prevHaptics = Boolean(this._config.haptics !== false);
    const prevHeightMode = String(this._config.height_mode || "auto");
    const prevCardHeight = Number(this._config.card_height || DEFAULT_CONFIG.card_height);
    const prevCompact = Boolean(this._config.compact_density);

    const prevExpDays = Number(this._config.history_expiration_days);
    const prevMaxItems = Number(this._config.history_max_items);
    const prevUndoSec = Number(this._config.undo_timeout_sec);

    const cardId =
      updated.card_id || this._config?.card_id || "default";

    const merged = {
      ...deepClone(DEFAULT_CONFIG),
      ...updated,
      type: `custom:${CARD_TAG}`,
      card_id: cardId,
    };
    const nextLocks = normalizeAdminLockFields(merged);
    this._config = {
      ...merged,
      ...nextLocks,
    };
    delete this._config.accent_color;
    delete this._config.pinkify_theme;
    delete this._config.store_data;

    const locksChanged =
      nextLocks.admin_control_only !== prevLocks.admin_control_only ||
      ADMIN_SUBLOCK_KEYS.some((k) => nextLocks[k] !== prevLocks[k]);
    const retentionChanged =
      Number(this._config.history_expiration_days) !== prevExpDays ||
      Number(this._config.history_max_items) !== prevMaxItems ||
      Number(this._config.undo_timeout_sec) !== prevUndoSec;
    const framingChanged =
      String(this._config.title ?? DEFAULT_CONFIG.title) !== prevTitle ||
      Boolean(this._config.show_header !== false) !== prevShowHeader ||
      Boolean(this._config.haptics !== false) !== prevHaptics ||
      String(this._config.height_mode || "auto") !== prevHeightMode ||
      Number(this._config.card_height || DEFAULT_CONFIG.card_height) !== prevCardHeight ||
      Boolean(this._config.compact_density) !== prevCompact;

    if (locksChanged || retentionChanged) {
      const settingsPayload = {};
      if (!this._isCardSettingsLocked() && retentionChanged) {
        settingsPayload.history_expiration_days = this._config.history_expiration_days;
        settingsPayload.history_max_items = this._config.history_max_items;
        settingsPayload.undo_timeout_sec = this._config.undo_timeout_sec;
      }
      if (this._isCurrentUserAdmin() && locksChanged) {
        Object.assign(settingsPayload, nextLocks);
      }
      if (Object.keys(settingsPayload).length > 0) {
        this._dispatchStoreMutation("update_global_settings", settingsPayload);
      }
    }

    if (this._isInsideEditDialog()) {
      const dialogConfig = {
        ...deepClone(this._config),
        config_rev: Date.now(),
      };
      this._rawLovelaceConfig = deepClone(dialogConfig);
      this._applyConfigToView();
      if (this._drawerOpen) {
        this._syncSettingsDrawerSections();
      }
      this.dispatchEvent(
        new CustomEvent("config-changed", {
          detail: { config: dialogConfig },
          bubbles: true,
          composed: true,
        })
      );
      return;
    }

    if (framingChanged && !this._isCardSettingsLocked()) {
      const slotKey = `${CARD_TAG}:${cardId}`;
      this._cardSettingsMap = {
        ...this._cardSettingsMap,
        [slotKey]: {
          card_type: CARD_TAG,
          card_id: cardId,
          updated_at: Date.now(),
          settings: extractAisleFlowFramingSettings(this._config),
          base_config: extractAisleFlowBaseConfig(this._rawLovelaceConfig),
        },
      };
      writeLocalConfigOverride(cardId, this._config);
      this._scheduleCardSettingsSave();
    } else if (this._backendStatus === "unavailable") {
      writeLocalConfigOverride(cardId, this._config);
    }

    this._persistUserStateCache({ broadcast: false });
    this._saveUiSessionState(cardId);
    this._applyConfigToView();
    if (this._drawerOpen) {
      this._syncSettingsDrawerSections();
    }
  }

  _scheduleCardSettingsSave() {
    if (this._saveDebounceTimer) {
      clearTimeout(this._saveDebounceTimer);
    }
    this._saveDebounceTimer = setTimeout(() => {
      this._saveDebounceTimer = null;
      this._persistCardSettingsToBackend();
    }, SAVE_DEBOUNCE_MS);
  }

  _persistCardSettingsToBackend() {
    if (this._isCardSettingsLocked()) return;
    const cardId = this._config.card_id || "default";
    if (
      this._backendStatus === "unavailable" ||
      typeof this._hass?.connection?.subscribeMessage !== "function"
    ) {
      writeLocalConfigOverride(cardId, this._config);
      return;
    }
    this._dispatchStoreMutation("update_card_settings", {
      card_type: CARD_TAG,
      card_id: cardId,
      settings: extractAisleFlowFramingSettings(this._config),
      base_config: extractAisleFlowBaseConfig(this._rawLovelaceConfig),
    });
  }

  _hasBackendMediaImages() {
    for (const store of this._storeData?.lists || []) {
      for (const item of store?.items || []) {
        const u = String(item?.image?.url || "");
        if (u.includes("/api/aisle_flow/image/")) return true;
      }
    }
    for (const hist of this._storeData?.history || []) {
      const u = String(hist?.image?.url || "");
      if (u.includes("/api/aisle_flow/image/")) return true;
    }
    return false;
  }

  _scheduleSignedUrlRefreshIfNeeded() {
    if (this._signedUrlRefreshTimer) {
      clearTimeout(this._signedUrlRefreshTimer);
      this._signedUrlRefreshTimer = null;
    }
    if (
      !this.isConnected ||
      this._pickerPreviewMode ||
      this._backendStatus !== "connected" ||
      !this._hasBackendMediaImages()
    ) {
      return;
    }
    this._signedUrlRefreshTimer = setTimeout(() => {
      this._signedUrlRefreshTimer = null;
      if (
        this.isConnected &&
        !this._pickerPreviewMode &&
        this._backendStatus === "connected"
      ) {
        this._pullBackendStateNow();
      }
    }, SIGNED_URL_REFRESH_MS);
  }

  _handleSignedImageError(imageObj) {
    const u = String(imageObj?.url || "");
    if (!u.includes("/api/aisle_flow/image/")) return;
    const now = Date.now();
    if (now - this._lastImageErrorRefreshAt < 10000) return;
    this._lastImageErrorRefreshAt = now;
    if (this.isConnected && !this._pickerPreviewMode) {
      this._pullBackendStateNow();
    }
  }

  async _loadUserStoreOrder(userId) {
    this._loadedOrderForUser = userId;
    let nextOrder = [];
    try {
      const localRaw = window.localStorage.getItem(getUserOrderStorageKey(userId));
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        if (Array.isArray(parsed)) {
          nextOrder = parsed.map(String);
        }
      }
    } catch (_) {}
    this._userStoreOrder = nextOrder;

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        const res = await this._hass.callWS({
          type: "frontend/get_user_data",
          key: USER_ORDER_KEY,
        });
        const activeUid = this._hass?.user?.id
          ? String(this._hass.user.id)
          : this._loadedOrderForUser;
        if (activeUid !== userId) return;
        if (Array.isArray(res?.value?.order)) {
          const remoteOrder = res.value.order.map(String);
          const changed = JSON.stringify(this._userStoreOrder) !== JSON.stringify(remoteOrder);
          this._userStoreOrder = remoteOrder;
          try {
            window.localStorage.setItem(
              getUserOrderStorageKey(userId),
              JSON.stringify(this._userStoreOrder)
            );
          } catch (_) {}
          if (
            changed &&
            this._domBuilt &&
            !this._pickerPreviewMode &&
            !this._activeStoreId &&
            this._isStoreStateReadyToRender()
          ) {
            this._renderActiveView();
          }
        }
      } catch (_) {}
    }
  }

  async _saveUserStoreOrder(orderedIds) {
    const userId = this._getCurrentUserId();
    this._userStoreOrder = orderedIds.map(String);
    try {
      window.localStorage.setItem(
        getUserOrderStorageKey(userId),
        JSON.stringify(this._userStoreOrder)
      );
    } catch (_) {}

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        await this._hass.callWS({
          type: "frontend/set_user_data",
          key: USER_ORDER_KEY,
          value: { order: this._userStoreOrder },
        });
      } catch (err) {
        console.debug(`[${CARD_TAG}] Per-user order WS save fallback:`, err?.message || err);
      }
    }
  }

  async _loadUserPrefs(userId) {
    this._loadedPrefsForUser = userId;
    let nextPinkify = false;
    let nextShowLp = false;
    const localPrefs = readLocalUserPrefs(userId);
    if (localPrefs && typeof localPrefs === "object") {
      if (typeof localPrefs.pinkify_theme === "boolean") {
        nextPinkify = Boolean(localPrefs.pinkify_theme);
      }
      if (typeof localPrefs.show_last_purchased_on_list === "boolean") {
        nextShowLp = Boolean(localPrefs.show_last_purchased_on_list);
      }
    }
    const lpChangedLocally = this._userShowLastPurchasedOnList !== nextShowLp;
    this._userPinkify = nextPinkify;
    this._userShowLastPurchasedOnList = nextShowLp;

    if (this._domBuilt && !this._pickerPreviewMode) {
      this._applyPinkifyThemeState();
      this._syncUserPrefsControls();
      if (lpChangedLocally && this._isStoreStateReadyToRender()) {
        this._renderActiveView();
      }
    }

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        const res = await this._hass.callWS({
          type: "frontend/get_user_data",
          key: USER_PREFS_KEY,
        });
        if (res?.value && typeof res.value === "object") {
          const remotePinkify =
            typeof res.value.pinkify_theme === "boolean"
              ? Boolean(res.value.pinkify_theme)
              : nextPinkify;
          const remoteShowLp =
            typeof res.value.show_last_purchased_on_list === "boolean"
              ? Boolean(res.value.show_last_purchased_on_list)
              : nextShowLp;
          writeLocalUserPrefs(userId, {
            pinkify_theme: remotePinkify,
            show_last_purchased_on_list: remoteShowLp,
          });
          if (this._getCurrentUserId() === userId) {
            const pinkifyDiff = this._userPinkify !== remotePinkify;
            const showLpDiff = this._userShowLastPurchasedOnList !== remoteShowLp;
            this._userPinkify = remotePinkify;
            this._userShowLastPurchasedOnList = remoteShowLp;
            if (this._domBuilt && !this._pickerPreviewMode) {
              if (pinkifyDiff) {
                this._applyPinkifyThemeState();
              }
              this._syncUserPrefsControls();
              if (showLpDiff && this._isStoreStateReadyToRender()) {
                this._renderActiveView();
              }
            }
          }
        }
      } catch (_) {}
    }
  }

  async _persistUserPrefsPayload() {
    const userId = this._getCurrentUserId();
    const prefsPayload = {
      pinkify_theme: Boolean(this._userPinkify),
      show_last_purchased_on_list: Boolean(this._userShowLastPurchasedOnList),
    };
    writeLocalUserPrefs(userId, prefsPayload);

    if (this._broadcastChannel) {
      try {
        this._broadcastChannel.postMessage({
          type: "user_prefs",
          sender: this._instanceId,
          user_id: userId,
          prefs: prefsPayload,
        });
      } catch (_) {}
    }

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        await this._hass.callWS({
          type: "frontend/set_user_data",
          key: USER_PREFS_KEY,
          value: prefsPayload,
        });
      } catch (err) {
        console.debug(`[${CARD_TAG}] Per-user prefs WS save fallback:`, err?.message || err);
      }
    }
  }

  async _saveUserPinkify(enabled) {
    this._userPinkify = Boolean(enabled);
    this._applyPinkifyThemeState();
    this._syncUserPrefsControls();
    await this._persistUserPrefsPayload();
  }

  async _saveUserShowLastPurchasedOnList(enabled) {
    const next = Boolean(enabled);
    if (this._userShowLastPurchasedOnList === next) return;
    this._userShowLastPurchasedOnList = next;
    this._syncUserPrefsControls();
    if (this._domBuilt && !this._pickerPreviewMode) {
      this._renderActiveView();
    }
    await this._persistUserPrefsPayload();
  }

  _syncUserPrefsControls() {
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor && typeof liveEditor.setUserPrefs === "function") {
      liveEditor.setUserPrefs({
        userName: this._getCurrentUserName(),
        pinkify: Boolean(this._userPinkify),
        showLastPurchased: Boolean(this._userShowLastPurchasedOnList),
      });
    }
  }

  _applyPinkifyThemeState() {
    const active = Boolean(this._userPinkify);
    this.dataset.pinkify = String(active);
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor) {
      liveEditor.dataset.pinkify = String(active);
    }
    this._syncUserPrefsControls();
  }

  async _fetchHouseholdUsers() {
    if (!this._hass?.callWS) return;
    try {
      const users = await this._hass.callWS({ type: "aisle_flow/household_users" });
      if (Array.isArray(users)) {
        this._householdUsers = users
          .filter((u) => u && u.id)
          .map((u) => ({
            id: String(u.id),
            name: String(u.name || u.id),
            is_admin: Boolean(u.is_admin),
          }));
        if (this._listDrawerOpen) {
          this._renderListDrawer();
        }
        return;
      }
    } catch (_) {
      // Fall back to config/auth/list if running without the integration as an admin
    }

    try {
      const users = await this._hass.callWS({ type: "config/auth/list" });
      if (Array.isArray(users)) {
        this._householdUsers = users
          .filter((u) => u && u.id && u.is_active !== false && !u.system_generated)
          .map((u) => ({
            id: String(u.id),
            name: String(u.name || u.id),
            is_admin: Boolean(u.is_admin),
          }));
        if (this._listDrawerOpen) {
          this._renderListDrawer();
        }
      }
    } catch (_) {
      // Manual user.id fallback remains available when integration is inactive
    }
  }

  async _uploadItemImage(file) {
    const { blob, dataUrl } = await compressImageFile(file);
    const token = this._hass?.auth?.data?.access_token;
    const uploadUrl =
      typeof this._hass?.hassUrl === "function"
        ? this._hass.hassUrl("/api/aisle_flow/image")
        : "/api/aisle_flow/image";

    if (this._backendStatus !== "unavailable" && token && typeof fetch === "function") {
      try {
        const form = new FormData();
        const ext = blob.type === "image/png" ? "png" : "jpg";
        form.append("file", blob, `grocery_${Date.now()}.${ext}`);
        const resp = await fetch(uploadUrl, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        if (resp.ok) {
          const payload = await resp.json();
          if (payload && payload.url && payload.image_id) {
            return {
              url: String(payload.url),
              image_id: String(payload.image_id),
            };
          }
        }
      } catch (_) {
        // Fall back to compressed inline dataUrl when offline or in frontend-only sandbox
      }
    }

    return { url: dataUrl, image_id: null };
  }

  _resolveImageDisplayUrl(imageObj) {
    if (!imageObj || !imageObj.url) return "";
    const rawUrl = String(imageObj.url);
    if (
      rawUrl.includes("/api/aisle_flow/image/") &&
      !rawUrl.includes("authSig=") &&
      this._backendStatus !== "unavailable"
    ) {
      return "";
    }
    if (/^data:image\//i.test(rawUrl) || /^https?:/i.test(rawUrl)) {
      return rawUrl;
    }
    if (typeof this._hass?.hassUrl === "function") {
      try {
        return this._hass.hassUrl(rawUrl);
      } catch (_) {}
    }
    return rawUrl;
  }

  _cleanupOrphanedImages(_candidateImageIds = []) {
    // Orphaned .storage/aisle_flow_media/ files are garbage-collected server-side by AisleFlowStoreManager.
  }

  /* ---------------------- Visual & State Mutators -------------------------- */

  _applyConfigToView() {
    if (!this._domBuilt) return;
    if (this._pickerPreviewMode) {
      this._applyPickerPreviewMode();
      return;
    }

    const viewport = this.shadowRoot.querySelector('[data-role="viewport"]');
    this._applyFullscreenHeight(viewport);

    this.style.removeProperty("--al-accent");
    this._applyPinkifyThemeState();
    this.dataset.compact = String(Boolean(this._config.compact_density));

    if (
      this._activeStoreId &&
      (this._backendHydrated || this._backendStatus === "unavailable")
    ) {
      const activeStore = this._getStoreById(this._activeStoreId);
      if (!activeStore || !this._canAccessStore(activeStore)) {
        this._activeStoreId = null;
      }
    }

    this._updateSyncIndicator();
    this._renderActiveView();
    this._syncRestoredDrawerState();
    if (
      this._pendingEditModal &&
      (this._backendHydrated || this._backendStatus === "unavailable")
    ) {
      const pending = this._pendingEditModal;
      this._pendingEditModal = null;
      this._openItemEditModal(pending.storeId, pending.itemId);
    }
  }

  _syncRestoredDrawerState() {
    if (!this._domBuilt || !this.shadowRoot) return;
    const drawer = this.shadowRoot.querySelector('[data-role="settings-drawer"]');
    const drawerBody = this.shadowRoot.querySelector('[data-role="drawer-body"]');
    const listDrawer = this.shadowRoot.querySelector('[data-role="list-drawer"]');
    const listDrawerBody = this.shadowRoot.querySelector('[data-role="list-drawer-body"]');
    const backdrop = this.shadowRoot.querySelector('[data-role="drawer-backdrop"]');
    if (!drawer || !listDrawer || !backdrop) return;

    if (this._listDrawerOpen && !this._activeStoreId) {
      this._listDrawerOpen = false;
    }

    const anyOpen = Boolean(this._drawerOpen || this._listDrawerOpen);
    if (this._pendingDrawerInstant && anyOpen) {
      drawer.dataset.instant = "true";
      listDrawer.dataset.instant = "true";
      backdrop.dataset.instant = "true";
    }

    if (this._drawerOpen) {
      this._syncSettingsDrawerSections();
    } else if (this._listDrawerOpen && this._activeStoreId) {
      this._fetchHouseholdUsers();
      this._renderListDrawer();
    }

    drawer.dataset.open = String(Boolean(this._drawerOpen));
    listDrawer.dataset.open = String(Boolean(this._listDrawerOpen));
    backdrop.dataset.open = String(anyOpen);

    if (this._drawerOpen && drawerBody && this._pendingDrawerScrollTop !== null) {
      drawerBody.scrollTop = this._pendingDrawerScrollTop;
      this._pendingDrawerScrollTop = null;
    }
    if (
      this._listDrawerOpen &&
      listDrawerBody &&
      this._pendingListDrawerScrollTop !== null
    ) {
      listDrawerBody.scrollTop = this._pendingListDrawerScrollTop;
      this._pendingListDrawerScrollTop = null;
    }

    if (this._drawerOpen && this._pendingEditorFocus) {
      const focusReq = this._pendingEditorFocus;
      this._pendingEditorFocus = null;
      const liveEditor = this.shadowRoot.querySelector('[data-role="live-editor"]');
      const ctrl = liveEditor?.shadowRoot?.querySelector(
        `[data-key="${focusReq.key}"]`
      );
      if (ctrl && typeof ctrl.focus === "function") {
        try {
          ctrl.focus({ preventScroll: true });
          if (
            typeof focusReq.selectionStart === "number" &&
            typeof ctrl.setSelectionRange === "function"
          ) {
            ctrl.setSelectionRange(
              focusReq.selectionStart,
              typeof focusReq.selectionEnd === "number"
                ? focusReq.selectionEnd
                : focusReq.selectionStart
            );
          }
        } catch (_) {}
      }
    }

    if (this._pendingDrawerInstant) {
      this._pendingDrawerInstant = false;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            drawer.dataset.instant = "false";
            listDrawer.dataset.instant = "false";
            backdrop.dataset.instant = "false";
          });
        });
      } else {
        drawer.dataset.instant = "false";
        listDrawer.dataset.instant = "false";
        backdrop.dataset.instant = "false";
      }
    }
  }

  _getStoreById(storeId) {
    return (this._storeData.lists || []).find((s) => s.id === storeId) || null;
  }

  _ensureUncategorizedVisible(store) {
    if (!store.visible_aisles.some((a) => a.id === "uncategorized")) {
      const hiddenIdx = store.hidden_aisles.findIndex((a) => a.id === "uncategorized");
      if (hiddenIdx >= 0) {
        store.visible_aisles.push(store.hidden_aisles.splice(hiddenIdx, 1)[0]);
      } else {
        store.visible_aisles.push({
          id: "uncategorized",
          name: "Uncategorized",
          is_default: true,
        });
      }
    }
  }

  _resolveAisleForStore(store, candidateAisleId) {
    if (candidateAisleId && store.visible_aisles.some((a) => a.id === candidateAisleId)) {
      return candidateAisleId;
    }
    this._ensureUncategorizedVisible(store);
    return "uncategorized";
  }

  _buildQuantityControl({ value = "1", onChange }) {
    const wrap = document.createElement("div");
    wrap.className = "qty-control-row";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "qty-text-input";
    input.dataset.role = "qty-input";
    input.placeholder = "1, 2, 1.5 lb...";
    input.value = String(value ?? "").trim() || "1";

    const decBtn = document.createElement("button");
    decBtn.type = "button";
    decBtn.className = "qty-step-btn";
    decBtn.dataset.qtyAction = "dec";
    decBtn.setAttribute("aria-label", "Decrease Quantity");
    decBtn.textContent = "\u2212";

    const incBtn = document.createElement("button");
    incBtn.type = "button";
    incBtn.className = "qty-step-btn";
    incBtn.dataset.qtyAction = "inc";
    incBtn.setAttribute("aria-label", "Increase Quantity");
    incBtn.textContent = "+";

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "qty-reset-btn";
    resetBtn.dataset.qtyAction = "reset";
    resetBtn.setAttribute("aria-label", "Reset Quantity to 1");
    resetBtn.textContent = "Reset";

    const syncButtons = () => {
      const trimmed = input.value.trim();
      const pureInt = /^\d+$/.test(trimmed);
      const parsed = pureInt ? parseInt(trimmed, 10) : NaN;
      incBtn.disabled = !pureInt || parsed < 0;
      decBtn.disabled = !pureInt || parsed <= 1;
    };

    const emit = () => {
      syncButtons();
      if (typeof onChange === "function") {
        onChange(input.value);
      }
    };

    input.addEventListener("input", emit);

    decBtn.addEventListener("click", () => {
      const trimmed = input.value.trim();
      if (!/^\d+$/.test(trimmed)) return;
      const prev = parseInt(trimmed, 10);
      const next = Math.max(1, prev - 1);
      if (next !== prev) {
        this._haptic("selection");
      }
      input.value = String(next);
      emit();
    });

    incBtn.addEventListener("click", () => {
      const trimmed = input.value.trim();
      if (!/^\d+$/.test(trimmed)) return;
      const next = Math.max(1, parseInt(trimmed, 10) + 1);
      this._haptic("selection");
      input.value = String(next);
      emit();
    });

    resetBtn.addEventListener("click", () => {
      if (input.value.trim() !== "1") {
        this._haptic("selection");
      }
      input.value = "1";
      emit();
    });

    syncButtons();
    wrap.append(input, decBtn, incBtn, resetBtn);
    return {
      element: wrap,
      getValue: () => input.value.trim() || "1",
      setValue: (nextVal) => {
        input.value = String(nextVal ?? "").trim() || "1";
        syncButtons();
      },
    };
  }

  _getLastPurchasedTimestampForName(rawName) {
    const key = normalizeItemKey(rawName);
    if (!key || !Array.isArray(this._storeData?.history)) return null;
    const entry = this._storeData.history.find((h) => h.key === key);
    if (!entry) return null;
    if (Array.isArray(entry.purchases) && entry.purchases.length > 0) {
      let maxTs = 0;
      for (const p of entry.purchases) {
        const ts = Number(p?.ts);
        if (Number.isFinite(ts) && ts > maxTs) maxTs = ts;
      }
      if (maxTs > 0) return maxTs;
    }
    const direct = Number(entry.last_purchased);
    return Number.isFinite(direct) && direct > 0 ? direct : null;
  }

  _upsertHistoryFromItem(storeId, item, { overwriteImage = false } = {}) {
    const key = normalizeItemKey(item.name);
    if (!key) return;
    let entry = this._storeData.history.find((h) => h.key === key);
    if (!entry) {
      entry = {
        key,
        name: item.name.trim(),
        default_aisle_id: item.aisle_id || "uncategorized",
        store_aisle_overrides: {},
        last_description: item.description || "",
        last_quantity: item.quantity || "1",
        image: item.image ? deepClone(item.image) : null,
        last_used: Date.now(),
        last_purchased: null,
        purchases: [],
      };
      this._storeData.history.unshift(entry);
    } else {
      entry.name = item.name.trim();
      entry.last_description = item.description ?? entry.last_description;
      entry.last_quantity = String(item.quantity || "1").trim() || "1";
      if (overwriteImage) {
        entry.image = item.image ? deepClone(item.image) : null;
      } else if (item.image) {
        entry.image = deepClone(item.image);
      }
      if (item.aisle_id) {
        entry.default_aisle_id = item.aisle_id;
      }
      if (!Array.isArray(entry.purchases)) {
        entry.purchases = [];
      }
      if (entry.last_purchased === undefined) {
        entry.last_purchased =
          entry.purchases.length > 0
            ? entry.purchases[entry.purchases.length - 1].ts
            : null;
      }
      entry.last_used = Date.now();
    }

    if (storeId && item.aisle_id) {
      entry.store_aisle_overrides = entry.store_aisle_overrides || {};
      entry.store_aisle_overrides[storeId] = item.aisle_id;
    }
  }

  _deleteHistoryEntry(historyKey, source = "global") {
    if (source === "inlist" && this._isInListHistoryLocked()) return;
    if (source === "global" && this._isGlobalHistoryLocked()) return;
    const idx = this._storeData.history.findIndex((h) => h.key === historyKey);
    if (idx < 0) return;
    const [removed] = this._storeData.history.splice(idx, 1);
    this._dispatchStoreMutation("delete_history", { key: historyKey, source });
    if (removed?.image?.image_id) {
      this._cleanupOrphanedImages([removed.image.image_id]);
    }
  }

  _addOrActivateItemOnStore(store, { name, quantity, description, aisleId, image }) {
    const cleanName = String(name || "").trim();
    if (!cleanName || !store) return { status: "noop" };

    const key = normalizeItemKey(cleanName);
    const existing = store.items.find((it) => normalizeItemKey(it.name) === key);

    if (existing) {
      if (existing.checked) {
        existing.checked = false;
        if (quantity && String(quantity).trim() !== "1") {
          existing.quantity = String(quantity).trim();
        }
        this._upsertHistoryFromItem(store.id, existing);
        this._dispatchStoreMutation("add_item", {
          store_id: store.id,
          name: cleanName,
          quantity: existing.quantity,
        });
        this._renderActiveView();
        return { status: "unchecked", item: existing };
      }
      this._openItemEditModal(store.id, existing.id);
      return { status: "edit_existing", item: existing };
    }

    const historyMatch = this._storeData.history.find((h) => h.key === key);
    const dictAisle = findDictionaryAisleForName(cleanName);
    const preferredAisle =
      aisleId ||
      historyMatch?.store_aisle_overrides?.[store.id] ||
      historyMatch?.default_aisle_id ||
      dictAisle ||
      "uncategorized";

    const resolvedAisle = this._resolveAisleForStore(store, preferredAisle);
    const finalQty =
      String(quantity ?? "").trim() ||
      (historyMatch?.last_quantity ? String(historyMatch.last_quantity).trim() : "") ||
      "1";

    const newItem = {
      id: generateEntityId("item"),
      name: cleanName,
      description:
        description !== undefined ? String(description) : historyMatch?.last_description || "",
      quantity: finalQty,
      aisle_id: resolvedAisle,
      image: image ? deepClone(image) : historyMatch?.image ? deepClone(historyMatch.image) : null,
      checked: false,
      starred: false,
    };

    store.items.push(newItem);
    this._upsertHistoryFromItem(store.id, newItem);
    this._dispatchStoreMutation("add_item", {
      store_id: store.id,
      item_id: newItem.id,
      name: newItem.name,
      quantity: newItem.quantity,
      description: newItem.description,
      aisle_id: newItem.aisle_id,
      dictionary_aisle_id: dictAisle,
      image: newItem.image,
    });
    this._renderActiveView();
    return { status: "added", item: newItem };
  }

  _toggleItemChecked(store, itemId) {
    const item = store?.items?.find((it) => it.id === itemId);
    if (!item) return;
    item.checked = !item.checked;
    this._dispatchStoreMutation("toggle_item", {
      store_id: store.id,
      item_id: item.id,
      checked: item.checked,
    });
    this._renderActiveView();
  }

  _toggleItemStarred(store, itemId) {
    const item = store?.items?.find((it) => it.id === itemId);
    if (!item) return;
    item.starred = !Boolean(item.starred);
    this._dispatchStoreMutation("toggle_item_star", {
      store_id: store.id,
      item_id: item.id,
      starred: item.starred,
    });
    this._renderActiveView();
  }

  _clearStoreStars(storeId, itemIds = null) {
    const store = this._getStoreById(storeId);
    if (!store) return;
    const idFilter = Array.isArray(itemIds) ? new Set(itemIds.map(String)) : null;
    let changed = false;
    for (const it of store.items) {
      if ((!idFilter || idFilter.has(it.id)) && Boolean(it.starred)) {
        it.starred = false;
        changed = true;
      }
    }
    if (!changed) return;
    const payload = { store_id: store.id };
    if (Array.isArray(itemIds)) {
      payload.item_ids = itemIds.map(String);
    }
    this._dispatchStoreMutation("clear_store_stars", payload);
    this._renderActiveView();
  }

  _scrollToAndHighlightItem(itemId) {
    if (!itemId || !this.shadowRoot) return;
    const mainScroll = this.shadowRoot.querySelector('[data-role="main-scroll"]');
    if (!mainScroll) return;
    let targetRow = null;
    for (const row of mainScroll.querySelectorAll(".item-row[data-item-id]")) {
      if (row.dataset.itemId === itemId) {
        targetRow = row;
        break;
      }
    }
    if (!targetRow) return;

    if (this._highlightTimer) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    for (const prev of mainScroll.querySelectorAll('.item-row[data-highlighted="true"]')) {
      delete prev.dataset.highlighted;
    }
    this._highlightedItemId = itemId;
    targetRow.dataset.highlighted = "true";

    try {
      const scrollRect = mainScroll.getBoundingClientRect();
      const rowRect = targetRow.getBoundingClientRect();
      const targetTop = Math.max(
        0,
        mainScroll.scrollTop +
          (rowRect.top - scrollRect.top) -
          Math.max(24, (scrollRect.height - rowRect.height) * 0.32)
      );
      mainScroll.scrollTo({ top: targetTop, behavior: "smooth" });
    } catch (_) {
      try {
        targetRow.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (_err) {}
    }

    this._highlightTimer = setTimeout(() => {
      this._highlightTimer = null;
      if (this._highlightedItemId === itemId) {
        this._highlightedItemId = null;
      }
      for (const row of this.shadowRoot?.querySelectorAll('.item-row[data-highlighted="true"]') || []) {
        delete row.dataset.highlighted;
      }
    }, 1800);
  }

  _checkoutStore(store, { skipStarredCheck = false } = {}) {
    if (!store) return;
    const checkedItems = store.items.filter((it) => it.checked);
    if (checkedItems.length === 0) return;

    if (!skipStarredCheck) {
      const remainingStarred = store.items.filter(
        (it) => !it.checked && Boolean(it.starred)
      );
      if (remainingStarred.length > 0) {
        this._haptic("warning");
        this._openStarredCheckoutConfirmModal(store.id);
        return;
      }
    }

    this._executeCheckoutStore(store);
  }

  _executeCheckoutStore(store) {
    if (!store) return;
    const checkedItems = store.items.filter((it) => it.checked);
    if (checkedItems.length === 0) return;

    if (
      this._modalState?.kind === "starred-checkout-confirm" ||
      this._modalState?.kind === "starred-remaining"
    ) {
      this._closeModal();
    }

    const now = Date.now();
    const checkoutId = generateEntityId("chk");
    const activeUid = this._hass?.user?.id ? String(this._hass.user.id) : null;
    const activeUname = activeUid ? this._getCurrentUserName() : "Household";
    for (const item of checkedItems) {
      this._upsertHistoryFromItem(store.id, item);
      const key = normalizeItemKey(item.name);
      const hist = this._storeData.history.find((h) => h.key === key);
      if (hist) {
        const { purchases } = normalizePurchaseEvents(
          hist.purchases,
          hist.last_purchased
        );
        if (!purchases.some((p) => p.checkout_id === checkoutId)) {
          purchases.push({
            checkout_id: checkoutId,
            ts: now,
            store_id: store.id,
            store_name: store.name,
            quantity: String(item.quantity || "1").trim() || "1",
            user_id: activeUid,
            user_name: activeUname,
          });
          purchases.sort((a, b) => a.ts - b.ts);
        }
        hist.purchases =
          purchases.length > MAX_PURCHASE_EVENTS_PER_ITEM
            ? purchases.slice(-MAX_PURCHASE_EVENTS_PER_ITEM)
            : purchases;
        hist.last_purchased =
          hist.purchases.length > 0
            ? hist.purchases[hist.purchases.length - 1].ts
            : null;
        hist.last_used = now;
      }
    }

    const timeoutMs =
      Math.min(30, Math.max(5, Number(this._config.undo_timeout_sec) || 10)) * 1000;

    this._undoBatch = {
      storeId: store.id,
      checkoutId,
      purchasedAt: now,
      items: deepClone(checkedItems),
      count: checkedItems.length,
      expiresAt: now + timeoutMs,
    };

    store.items = store.items.filter((it) => !it.checked);

    if (this._undoTimer) {
      clearTimeout(this._undoTimer);
    }
    this._undoTimer = setTimeout(() => {
      this._undoTimer = null;
      this._undoBatch = null;
      this._saveUiSessionState();
      this._renderActiveView();
    }, timeoutMs);

    this._saveUiSessionState();
    this._expectHapticConfirmation(`checkout:${checkoutId}`);
    this._dispatchStoreMutation("checkout_store", {
      store_id: store.id,
      item_ids: checkedItems.map((it) => it.id),
      checkout_id: checkoutId,
      purchased_at: now,
    });
    this._renderActiveView();
  }

  _undoLastCheckout() {
    if (!this._undoBatch) return;
    if (
      this._modalState?.kind === "starred-checkout-confirm" ||
      this._modalState?.kind === "starred-remaining"
    ) {
      this._closeModal();
    }
    const batch = deepClone(this._undoBatch);
    const store = this._getStoreById(batch.storeId);
    const restoredKeys = new Set();
    if (Array.isArray(batch.items)) {
      for (const it of batch.items) {
        const k = normalizeItemKey(it?.name);
        if (k) restoredKeys.add(k);
      }
    }
    if (store) {
      const existingIds = new Set(store.items.map((it) => it.id));
      for (const restored of deepClone(batch.items || [])) {
        if (!existingIds.has(restored.id)) {
          restored.aisle_id = this._resolveAisleForStore(store, restored.aisle_id);
          restored.starred = Boolean(restored.starred);
          store.items.push(restored);
        }
      }
    }

    const undoChkId = String(batch.checkoutId || "").trim();
    for (const hist of this._storeData.history || []) {
      const { purchases } = normalizePurchaseEvents(
        hist.purchases,
        hist.last_purchased
      );
      if (purchases.length === 0) {
        hist.purchases = [];
        hist.last_purchased = null;
        continue;
      }
      if (undoChkId) {
        const nextPurchases = purchases.filter((p) => p.checkout_id !== undoChkId);
        if (nextPurchases.length !== purchases.length) {
          hist.purchases = nextPurchases;
          hist.last_purchased =
            nextPurchases.length > 0
              ? nextPurchases[nextPurchases.length - 1].ts
              : null;
        }
      } else if (restoredKeys.has(hist.key)) {
        let popIdx = -1;
        for (let i = purchases.length - 1; i >= 0; i -= 1) {
          if (!purchases[i].store_id || purchases[i].store_id === batch.storeId) {
            popIdx = i;
            break;
          }
        }
        if (popIdx < 0) popIdx = purchases.length - 1;
        const nextPurchases = purchases.filter((_, idx) => idx !== popIdx);
        hist.purchases = nextPurchases;
        hist.last_purchased =
          nextPurchases.length > 0
            ? nextPurchases[nextPurchases.length - 1].ts
            : null;
      }
    }

    if (this._undoTimer) {
      clearTimeout(this._undoTimer);
      this._undoTimer = null;
    }
    this._undoBatch = null;
    this._saveUiSessionState();
    this._dispatchStoreMutation("undo_checkout", {
      store_id: batch.storeId,
      items: batch.items,
      checkout_id: undoChkId || null,
    });
    this._renderActiveView();
  }

  _moveStoreInOrder(storeId, delta) {
    const ordered = this._getOrderedAccessibleStores().map((s) => s.id);
    const idx = ordered.indexOf(storeId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ordered.length) return;
    const [moved] = ordered.splice(idx, 1);
    ordered.splice(targetIdx, 0, moved);
    this._haptic("selection");
    this._saveUserStoreOrder(ordered);
    this._renderActiveView();
  }

  _reorderStoreDrop(draggedId, targetId) {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const ordered = this._getOrderedAccessibleStores().map((s) => s.id);
    const fromIdx = ordered.indexOf(draggedId);
    const toIdx = ordered.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, moved);
    this._haptic("selection");
    this._saveUserStoreOrder(ordered);
    this._renderActiveView();
  }

  _isBuiltInAisle(aisle) {
    return isBuiltInAisle(aisle);
  }

  _renameCustomAisle(store, aisleId, nextRawName) {
    if (!store || !this._isListOwner(store)) {
      return { ok: false, reason: "not_owner" };
    }
    const target =
      store.visible_aisles.find((a) => a.id === aisleId) ||
      store.hidden_aisles.find((a) => a.id === aisleId) ||
      null;
    if (!target) {
      return { ok: false, reason: "not_found" };
    }
    if (this._isBuiltInAisle(target)) {
      return { ok: false, reason: "builtin_locked" };
    }
    const clean = String(nextRawName || "").trim().replace(/\s+/g, " ");
    if (!clean) {
      return { ok: false, reason: "empty" };
    }
    const lower = clean.toLowerCase();
    const conflict = [...store.visible_aisles, ...store.hidden_aisles].some(
      (a) => a.id !== target.id && a.name.trim().replace(/\s+/g, " ").toLowerCase() === lower
    );
    if (conflict) {
      return { ok: false, reason: "duplicate" };
    }
    if (target.name === clean) {
      if (this._editingAisleId === aisleId) {
        this._editingAisleId = null;
      }
      return { ok: true, unchanged: true, aisle: target };
    }
    target.name = clean;
    if (this._editingAisleId === aisleId) {
      this._editingAisleId = null;
    }
    this._dispatchStoreMutation("rename_aisle", {
      store_id: store.id,
      aisle_id: aisleId,
      name: clean,
    });
    this._renderActiveView();
    return { ok: true, aisle: target };
  }

  _hideAisleOnStore(store, aisleId) {
    if (!store || !this._isListOwner(store) || aisleId === "uncategorized") return 0;
    const idx = store.visible_aisles.findIndex((a) => a.id === aisleId);
    if (idx < 0) return 0;

    const [aisle] = store.visible_aisles.splice(idx, 1);
    store.hidden_aisles.push(aisle);

    let reassignedCount = 0;
    for (const item of store.items) {
      if (item.aisle_id === aisleId) {
        item.aisle_id = "uncategorized";
        reassignedCount += 1;
      }
    }
    if (reassignedCount > 0) {
      this._ensureUncategorizedVisible(store);
    }

    this._dispatchStoreMutation("hide_aisle", {
      store_id: store.id,
      aisle_id: aisleId,
    });
    this._renderActiveView();
    return reassignedCount;
  }

  _restoreAisleOnStore(store, aisleId) {
    if (!store || !this._isListOwner(store)) return;
    const idx = store.hidden_aisles.findIndex((a) => a.id === aisleId);
    if (idx < 0) return;
    const [aisle] = store.hidden_aisles.splice(idx, 1);
    const uncatIdx = store.visible_aisles.findIndex((a) => a.id === "uncategorized");
    if (uncatIdx >= 0) {
      store.visible_aisles.splice(uncatIdx, 0, aisle);
    } else {
      store.visible_aisles.push(aisle);
    }
    this._dispatchStoreMutation("restore_aisle", {
      store_id: store.id,
      aisle_id: aisleId,
    });
    this._renderActiveView();
  }

  _deleteHiddenCustomAisle(store, aisleId) {
    if (!store || !this._isListOwner(store)) return 0;
    const idx = store.hidden_aisles.findIndex(
      (a) => a.id === aisleId && !this._isBuiltInAisle(a)
    );
    if (idx < 0) return 0;
    store.hidden_aisles.splice(idx, 1);

    let reassignedCount = 0;
    for (const item of store.items) {
      if (item.aisle_id === aisleId) {
        item.aisle_id = "uncategorized";
        reassignedCount += 1;
      }
    }
    if (reassignedCount > 0) {
      this._ensureUncategorizedVisible(store);
    }
    this._dispatchStoreMutation("delete_aisle", {
      store_id: store.id,
      aisle_id: aisleId,
    });
    this._renderActiveView();
    return reassignedCount;
  }

  /* ----------------------- 3-Tier Reactive Lookup -------------------------- */

  _computeLookupSuggestions(store, rawQuery) {
    const query = String(rawQuery || "").trim();
    if (!query || !store) {
      return { historyMatches: [], dictMatches: [], manualText: "" };
    }

    const qLower = query.toLowerCase();
    const seenKeys = new Set();

    const historyPrefix = [];
    const historySub = [];
    for (const h of this._storeData.history || []) {
      const hLower = h.name.toLowerCase();
      if (hLower.startsWith(qLower)) {
        historyPrefix.push(h);
      } else if (hLower.includes(qLower)) {
        historySub.push(h);
      }
    }
    historyPrefix.sort((a, b) => b.last_used - a.last_used);
    historySub.sort((a, b) => b.last_used - a.last_used);
    const historyMatches = [...historyPrefix, ...historySub].slice(0, 6).map((h) => {
      seenKeys.add(h.key);
      const resolvedAisleId = this._resolveAisleForStore(
        store,
        h.store_aisle_overrides?.[store.id] || h.default_aisle_id
      );
      return {
        source: "history",
        key: h.key,
        name: h.name,
        aisle_id: resolvedAisleId,
        last_quantity: h.last_quantity || "1",
      };
    });

    const dictPrefix = [];
    const dictSub = [];
    for (const d of getOfflineDictionaryEntries()) {
      if (seenKeys.has(d.key)) continue;
      if (d.key.startsWith(qLower)) {
        dictPrefix.push(d);
      } else if (d.key.includes(qLower)) {
        dictSub.push(d);
      }
    }
    const dictMatches = [...dictPrefix, ...dictSub].slice(0, 6).map((d) => ({
      source: "dictionary",
      key: d.key,
      name: d.name,
      aisle_id: this._resolveAisleForStore(store, d.aisle_id),
    }));

    return {
      historyMatches,
      dictMatches,
      manualText: query,
    };
  }

  _mountLookupWidget(container, store, { getQuantity, onAdded, placeholder } = {}) {
    container.innerHTML = "";
    let activeStore = store;

    const inputRow = document.createElement("div");
    inputRow.className = "lookup-input-row";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "lookup-input";
    input.dataset.role = "lookup-input";
    input.placeholder = placeholder || `Add item to ${activeStore.name}...`;
    input.value = this._activeLookupQuery || "";

    inputRow.append(input);

    const dropdown = document.createElement("div");
    dropdown.className = "lookup-dropdown";
    dropdown.dataset.role = "lookup-dropdown";
    dropdown.hidden = true;

    let selectedManualAisle = "uncategorized";

    const aisleLabel = (aisleId) => {
      const found = activeStore.visible_aisles.find((a) => a.id === aisleId);
      return found ? found.name : "Uncategorized";
    };

    const getDupState = (name) => {
      const k = normalizeItemKey(name);
      const match = activeStore.items.find((it) => normalizeItemKey(it.name) === k);
      if (!match) return null;
      return match.checked ? "checked" : "unchecked";
    };

    const commitChoice = ({ name, aisleId }, ev = null) => {
      if (!ev || !ev.__forgeHapticHandled) {
        if (ev) ev.__forgeHapticHandled = true;
        this._haptic("light");
      }
      const qty = typeof getQuantity === "function" ? getQuantity() : undefined;
      this._activeLookupQuery = "";
      input.value = "";
      dropdown.hidden = true;
      const result = this._addOrActivateItemOnStore(activeStore, {
        name,
        quantity: qty,
        aisleId,
      });
      if (typeof onAdded === "function") {
        onAdded(result);
      }
    };

    const renderSuggestions = () => {
      const q = input.value;
      this._activeLookupQuery = q;
      const { historyMatches, dictMatches, manualText } = this._computeLookupSuggestions(
        activeStore,
        q
      );

      dropdown.innerHTML = "";
      if (!manualText) {
        dropdown.hidden = true;
        return;
      }
      dropdown.hidden = false;

      const exactDict = findDictionaryAisleForName(manualText);
      selectedManualAisle = this._resolveAisleForStore(
        activeStore,
        exactDict || selectedManualAisle || "uncategorized"
      );

      for (const h of historyMatches) {
        const row = document.createElement("div");
        row.className = "lookup-row";
        row.dataset.lookupSource = "history";

        const main = document.createElement("div");
        main.className = "lookup-main";
        const title = document.createElement("strong");
        title.textContent = h.name;
        const aisleTag = document.createElement("span");
        aisleTag.className = "lookup-tag";
        aisleTag.textContent = `History \u00b7 ${aisleLabel(h.aisle_id)}`;
        main.append(title, aisleTag);

        const dup = getDupState(h.name);
        if (dup) {
          const dupTag = document.createElement("span");
          dupTag.className = `lookup-tag ${dup === "checked" ? "dup-checked" : "dup-unchecked"}`;
          dupTag.textContent = dup === "checked" ? "Checked \u2014 tap to uncheck" : "On list";
          main.appendChild(dupTag);
        }

        row.addEventListener("click", (ev) => {
          commitChoice({ name: h.name, aisleId: h.aisle_id }, ev);
        });

        row.appendChild(main);
        if (!this._isInListHistoryLocked()) {
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "lookup-del-btn";
          delBtn.dataset.haptic = "heavy";
          delBtn.title = "Delete from Household History";
          delBtn.setAttribute("aria-label", `Delete ${h.name} from history`);
          delBtn.textContent = "\u00d7";
          delBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this._deleteHistoryEntry(h.key, "inlist");
            renderSuggestions();
          });
          row.appendChild(delBtn);
        }
        dropdown.appendChild(row);
      }

      for (const d of dictMatches) {
        const row = document.createElement("div");
        row.className = "lookup-row";
        row.dataset.lookupSource = "dictionary";

        const main = document.createElement("div");
        main.className = "lookup-main";
        const title = document.createElement("span");
        title.textContent = d.name;
        const aisleTag = document.createElement("span");
        aisleTag.className = "lookup-tag";
        aisleTag.textContent = aisleLabel(d.aisle_id);
        main.append(title, aisleTag);

        const dup = getDupState(d.name);
        if (dup) {
          const dupTag = document.createElement("span");
          dupTag.className = `lookup-tag ${dup === "checked" ? "dup-checked" : "dup-unchecked"}`;
          dupTag.textContent = dup === "checked" ? "Checked \u2014 tap to uncheck" : "On list";
          main.appendChild(dupTag);
        }

        row.addEventListener("click", (ev) => {
          commitChoice({ name: d.name, aisleId: d.aisle_id }, ev);
        });

        row.appendChild(main);
        dropdown.appendChild(row);
      }

      const manualRow = document.createElement("div");
      manualRow.className = "lookup-row";
      manualRow.dataset.lookupSource = "manual";

      const manualMain = document.createElement("div");
      manualMain.className = "lookup-main";
      const manualTextEl = document.createElement("span");
      manualTextEl.textContent = `Add "${manualText}"`;
      manualMain.appendChild(manualTextEl);

      const dupManual = getDupState(manualText);
      if (dupManual) {
        const dupTag = document.createElement("span");
        dupTag.className = `lookup-tag ${dupManual === "checked" ? "dup-checked" : "dup-unchecked"}`;
        dupTag.textContent =
          dupManual === "checked" ? "Checked \u2014 tap to uncheck" : "On list";
        manualMain.appendChild(dupTag);
      }

      const aisleSelect = document.createElement("select");
      aisleSelect.className = "manual-aisle-select";
      aisleSelect.setAttribute("aria-label", "Quick Aisle Selection");
      for (const aisle of activeStore.visible_aisles) {
        const opt = document.createElement("option");
        opt.value = aisle.id;
        opt.textContent = aisle.name;
        if (aisle.id === selectedManualAisle) opt.selected = true;
        aisleSelect.appendChild(opt);
      }
      aisleSelect.addEventListener("click", (ev) => ev.stopPropagation());
      aisleSelect.addEventListener("change", (ev) => {
        ev.stopPropagation();
        selectedManualAisle = aisleSelect.value;
        this._haptic("selection");
      });

      manualRow.addEventListener("click", (ev) => {
        commitChoice({ name: manualText, aisleId: selectedManualAisle }, ev);
      });

      manualRow.append(manualMain, aisleSelect);
      dropdown.appendChild(manualRow);
    };

    input.addEventListener("input", () => {
      renderSuggestions();
      this._saveUiSessionState();
    });
    input.addEventListener("focus", () => {
      if (input.value.trim()) {
        renderSuggestions();
      }
      this._saveUiSessionState();
    });
    input.addEventListener("blur", () => this._saveUiSessionState());
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && input.value.trim()) {
        ev.preventDefault();
        commitChoice({ name: input.value.trim(), aisleId: selectedManualAisle }, ev);
      }
    });

    container.append(inputRow, dropdown);
    container._lookupBinding = {
      storeId: activeStore.id,
      input,
      updateStore: (nextStore) => {
        activeStore = nextStore;
        input.placeholder = placeholder || `Add item to ${nextStore.name}...`;
        if (!dropdown.hidden && input.value.trim()) {
          renderSuggestions();
        }
      },
    };
    if (this._activeLookupQuery) {
      renderSuggestions();
    }
    return { input };
  }

  _buildIntegrationSetupBannerIfNeeded() {
    if (this._backendStatus !== "unavailable" || this._isCurrentUserAdmin()) {
      return null;
    }
    const banner = document.createElement("div");
    banner.className = "setup-banner";
    banner.dataset.role = "integration-setup-banner";
    banner.textContent =
      "Aisle Flow integration is not active yet. Ask a Home Assistant admin to add 'Aisle Flow' under Settings \u2192 Devices & Services so shared lists sync across household accounts.";
    return banner;
  }

  /* ------------------------- Primary View Renderers ------------------------ */

  _renderUnhydratedShell() {
    const topbarLeft = this.shadowRoot.querySelector('[data-role="topbar-left"]');
    const reorderBtn = this.shadowRoot.querySelector('[data-role="reorder-btn"]');
    const createBtn = this.shadowRoot.querySelector('[data-role="create-store-btn"]');
    const listSettingsBtn = this.shadowRoot.querySelector('[data-role="list-settings-btn"]');
    const gearBtn = this.shadowRoot.querySelector('[data-role="settings-gear"]');
    const lookupBar = this.shadowRoot.querySelector('[data-role="store-lookup-bar"]');
    const mainScroll = this.shadowRoot.querySelector('[data-role="main-scroll"]');
    const storeFooter = this.shadowRoot.querySelector('[data-role="store-footer"]');

    topbarLeft.innerHTML = "";
    if (this._config.show_header !== false) {
      const iconWrap = document.createElement("span");
      iconWrap.className = "topbar-icon";
      iconWrap.appendChild(createMdiIconElement("mdi:cart-outline", 22));

      const titleEl = document.createElement("span");
      titleEl.className = "topbar-title";
      titleEl.dataset.role = "title-text";
      titleEl.textContent = this._config.title || "Aisle Flow";
      topbarLeft.append(iconWrap, titleEl);
    }

    reorderBtn.hidden = true;
    createBtn.hidden = true;
    listSettingsBtn.hidden = true;
    gearBtn.hidden = false;
    lookupBar.hidden = true;
    delete lookupBar._lookupBinding;
    storeFooter.hidden = true;
    mainScroll.innerHTML = "";
  }

  _renderActiveView() {
    if (!this._domBuilt || this._pickerPreviewMode) return;
    if (!this._isStoreStateReadyToRender()) {
      this._renderUnhydratedShell();
      return;
    }

    const activeStore = this._activeStoreId
      ? this._getStoreById(this._activeStoreId)
      : null;

    if (activeStore && this._canAccessStore(activeStore)) {
      this._renderStoreShoppingView(activeStore);
    } else {
      if (this._backendHydrated || this._backendStatus === "unavailable") {
        this._activeStoreId = null;
      }
      this._renderRootOverview();
    }
  }

  _renderRootOverview() {
    const topbarLeft = this.shadowRoot.querySelector('[data-role="topbar-left"]');
    const reorderBtn = this.shadowRoot.querySelector('[data-role="reorder-btn"]');
    const createBtn = this.shadowRoot.querySelector('[data-role="create-store-btn"]');
    const listSettingsBtn = this.shadowRoot.querySelector('[data-role="list-settings-btn"]');
    const gearBtn = this.shadowRoot.querySelector('[data-role="settings-gear"]');
    const lookupBar = this.shadowRoot.querySelector('[data-role="store-lookup-bar"]');
    const mainScroll = this.shadowRoot.querySelector('[data-role="main-scroll"]');
    const storeFooter = this.shadowRoot.querySelector('[data-role="store-footer"]');

    topbarLeft.innerHTML = "";
    if (this._config.show_header !== false) {
      const iconWrap = document.createElement("span");
      iconWrap.className = "topbar-icon";
      iconWrap.appendChild(createMdiIconElement("mdi:cart-outline", 22));

      const titleEl = document.createElement("span");
      titleEl.className = "topbar-title";
      titleEl.dataset.role = "title-text";
      titleEl.textContent = this._config.title || "Aisle Flow";
      topbarLeft.append(iconWrap, titleEl);
    }

    const listCreationLocked = this._isListCreationLocked();
    reorderBtn.hidden = false;
    reorderBtn.textContent = this._reorderMode ? "Done" : "Reorder";
    reorderBtn.classList.toggle("primary", this._reorderMode);

    createBtn.hidden = listCreationLocked;
    listSettingsBtn.hidden = true;
    gearBtn.hidden = false;
    lookupBar.hidden = true;
    delete lookupBar._lookupBinding;
    storeFooter.hidden = true;

    mainScroll.innerHTML = "";
    const setupBanner = this._buildIntegrationSetupBannerIfNeeded();
    if (setupBanner) {
      mainScroll.appendChild(setupBanner);
    }

    const stores = this._getOrderedAccessibleStores();

    if (stores.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = listCreationLocked
        ? "No shared grocery lists available for your account."
        : "No store lists yet. Tap + List to create your first store.";
      mainScroll.appendChild(empty);
      return;
    }

    let draggedStoreId = null;

    stores.forEach((store, idx) => {
      const uncheckedCount = store.items.filter((it) => !it.checked).length;
      const uncheckedStarredCount = store.items.filter(
        (it) => !it.checked && Boolean(it.starred)
      ).length;
      const checkedCount = store.items.length - uncheckedCount;

      const row = document.createElement("div");
      row.className = "store-card";
      row.dataset.storeId = store.id;

      if (this._reorderMode) {
        row.draggable = true;
        row.addEventListener("dragstart", (ev) => {
          draggedStoreId = store.id;
          row.classList.add("dragging");
          this._haptic("medium");
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "move";
            ev.dataTransfer.setData("text/plain", store.id);
          }
        });
        row.addEventListener("dragend", () => {
          row.classList.remove("dragging");
          draggedStoreId = null;
        });
        row.addEventListener("dragover", (ev) => {
          ev.preventDefault();
        });
        row.addEventListener("drop", (ev) => {
          ev.preventDefault();
          const sourceId =
            draggedStoreId || (ev.dataTransfer ? ev.dataTransfer.getData("text/plain") : "");
          this._reorderStoreDrop(sourceId, store.id);
        });
      }

      const iconBadge = document.createElement("div");
      iconBadge.className = "store-icon-badge";
      iconBadge.appendChild(createMdiIconElement(store.icon, 22));

      const meta = document.createElement("div");
      meta.className = "store-meta";

      const nameRow = document.createElement("div");
      nameRow.className = "store-name-row";

      const nameEl = document.createElement("span");
      nameEl.className = "store-name";
      nameEl.textContent = store.name;

      const pill = document.createElement("span");
      pill.className = `count-pill${uncheckedCount === 0 ? " zero" : ""}`;
      pill.textContent = String(uncheckedCount);

      nameRow.append(nameEl, pill);

      if (uncheckedStarredCount > 0) {
        const starPill = document.createElement("span");
        starPill.className = "star-count-pill";
        starPill.dataset.role = "store-star-pill";
        starPill.title = `${uncheckedStarredCount} starred item${
          uncheckedStarredCount === 1 ? "" : "s"
        } for this trip`;
        starPill.append(
          createMdiIconElement("mdi:star", 12),
          document.createTextNode(String(uncheckedStarredCount))
        );
        nameRow.appendChild(starPill);
      }

      const subEl = document.createElement("span");
      subEl.className = "store-sub";
      const parts = [];
      parts.push(
        uncheckedCount === 1 ? "1 item needed" : `${uncheckedCount} items needed`
      );
      if (checkedCount > 0) parts.push(`${checkedCount} in cart`);
      if (store.shared_user_ids.length > 0) parts.push("Shared");
      subEl.textContent = parts.join(" \u00b7 ");

      meta.append(nameRow, subEl);
      row.append(iconBadge, meta);

      if (this._reorderMode) {
        const reorderWrap = document.createElement("div");
        reorderWrap.className = "reorder-controls";

        const handle = document.createElement("span");
        handle.className = "drag-handle";
        handle.title = "Drag to reorder";
        handle.textContent = "\u2261";

        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.className = "mini-step-btn";
        upBtn.disabled = idx === 0;
        upBtn.setAttribute("aria-label", `Move ${store.name} up`);
        upBtn.textContent = "\u2191";
        upBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._moveStoreInOrder(store.id, -1);
        });

        const downBtn = document.createElement("button");
        downBtn.type = "button";
        downBtn.className = "mini-step-btn";
        downBtn.disabled = idx === stores.length - 1;
        downBtn.setAttribute("aria-label", `Move ${store.name} down`);
        downBtn.textContent = "\u2193";
        downBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._moveStoreInOrder(store.id, 1);
        });

        reorderWrap.append(handle, upBtn, downBtn);
        row.appendChild(reorderWrap);
      } else {
        row.dataset.haptic = "light";

        const quickBtn = document.createElement("button");
        quickBtn.type = "button";
        quickBtn.className = "icon-btn";
        quickBtn.dataset.role = "quick-add-btn";
        quickBtn.dataset.haptic = "light";
        quickBtn.setAttribute("aria-label", `Quick add to ${store.name}`);
        quickBtn.title = `Quick add to ${store.name}`;
        quickBtn.textContent = "+";
        quickBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._openQuickAddModal(store.id);
        });

        row.addEventListener("click", () => {
          this._activeStoreId = store.id;
          this._activeLookupQuery = "";
          this._lastKnownScrollTop = 0;
          this._pendingScrollTop = 0;
          this._saveUiSessionState();
          this._renderActiveView();
        });

        row.appendChild(quickBtn);
      }

      mainScroll.appendChild(row);
    });
  }

  _renderStoreShoppingView(store) {
    const topbarLeft = this.shadowRoot.querySelector('[data-role="topbar-left"]');
    const reorderBtn = this.shadowRoot.querySelector('[data-role="reorder-btn"]');
    const createBtn = this.shadowRoot.querySelector('[data-role="create-store-btn"]');
    const listSettingsBtn = this.shadowRoot.querySelector('[data-role="list-settings-btn"]');
    const gearBtn = this.shadowRoot.querySelector('[data-role="settings-gear"]');
    const lookupBar = this.shadowRoot.querySelector('[data-role="store-lookup-bar"]');
    const mainScroll = this.shadowRoot.querySelector('[data-role="main-scroll"]');
    const storeFooter = this.shadowRoot.querySelector('[data-role="store-footer"]');

    const preservedScroll =
      this._pendingScrollTop !== null
        ? this._pendingScrollTop
        : mainScroll.scrollTop || this._lastKnownScrollTop || 0;
    this._pendingScrollTop = null;

    topbarLeft.innerHTML = "";
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "icon-btn";
    backBtn.dataset.role = "back-to-overview";
    backBtn.dataset.haptic = "light";
    backBtn.setAttribute("aria-label", "Back to Store Overview");
    backBtn.textContent = "\u2039";
    backBtn.style.fontSize = "20px";
    backBtn.addEventListener("click", () => {
      if (
        this._modalState?.kind === "starred-checkout-confirm" ||
        this._modalState?.kind === "starred-remaining"
      ) {
        this._closeModal();
      }
      this._activeStoreId = null;
      this._activeLookupQuery = "";
      this._lastKnownScrollTop = 0;
      this._pendingScrollTop = 0;
      this._toggleListDrawer(false);
      this._saveUiSessionState();
      this._renderActiveView();
    });

    const storeIconEl = document.createElement("span");
    storeIconEl.className = "topbar-icon";
    storeIconEl.appendChild(createMdiIconElement(store.icon, 21));

    const titleEl = document.createElement("span");
    titleEl.className = "topbar-title";
    titleEl.dataset.role = "store-title";
    titleEl.title = store.name;
    titleEl.textContent = store.name;

    const uncheckedCount = store.items.filter((it) => !it.checked).length;
    const uncheckedStarredCount = store.items.filter(
      (it) => !it.checked && Boolean(it.starred)
    ).length;
    const listCountPill = document.createElement("span");
    listCountPill.className = `count-pill${uncheckedCount === 0 ? " zero" : ""}`;
    listCountPill.dataset.role = "list-count-pill";
    listCountPill.textContent = String(uncheckedCount);

    topbarLeft.append(backBtn, storeIconEl, titleEl, listCountPill);

    if (uncheckedStarredCount > 0) {
      const listStarPill = document.createElement("span");
      listStarPill.className = "star-count-pill";
      listStarPill.dataset.role = "list-star-pill";
      listStarPill.title = `${uncheckedStarredCount} starred item${
        uncheckedStarredCount === 1 ? "" : "s"
      } remaining for this trip`;
      listStarPill.append(
        createMdiIconElement("mdi:star", 12),
        document.createTextNode(String(uncheckedStarredCount))
      );
      topbarLeft.appendChild(listStarPill);
    }

    reorderBtn.hidden = true;
    createBtn.hidden = true;
    listSettingsBtn.hidden = false;
    gearBtn.hidden = false;

    let lookupInput = null;
    if (
      !lookupBar.hidden &&
      lookupBar._lookupBinding?.storeId === store.id &&
      lookupBar._lookupBinding.input?.isConnected
    ) {
      lookupBar._lookupBinding.updateStore(store);
      lookupInput = lookupBar._lookupBinding.input;
    } else {
      lookupBar.hidden = false;
      const mounted = this._mountLookupWidget(lookupBar, store, {
        placeholder: `Add item to ${store.name}...`,
      });
      lookupInput = mounted.input;
    }

    mainScroll.innerHTML = "";
    const setupBanner = this._buildIntegrationSetupBannerIfNeeded();
    if (setupBanner) {
      mainScroll.appendChild(setupBanner);
    }

    const itemsByAisle = new Map();
    for (const item of store.items) {
      const resolvedId = this._resolveAisleForStore(store, item.aisle_id);
      if (!itemsByAisle.has(resolvedId)) {
        itemsByAisle.set(resolvedId, []);
      }
      itemsByAisle.get(resolvedId).push(item);
    }

    let renderedAnyAisle = false;
    for (const aisle of store.visible_aisles) {
      const group = itemsByAisle.get(aisle.id);
      if (!group || group.length === 0) continue;
      renderedAnyAisle = true;

      group.sort((a, b) => {
        const aStar = Boolean(a.starred);
        const bStar = Boolean(b.starred);
        if (aStar !== bStar) return aStar ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      });

      const section = document.createElement("section");
      section.className = "aisle-section";
      section.dataset.aisleId = aisle.id;

      const header = document.createElement("div");
      header.className = "aisle-header";
      header.textContent = aisle.name;
      section.appendChild(header);

      for (const item of group) {
        const isStarred = Boolean(item.starred);
        const row = document.createElement("div");
        row.className = "item-row";
        row.dataset.itemId = item.id;
        row.dataset.checked = String(Boolean(item.checked));
        row.dataset.starred = String(isStarred);
        if (this._highlightedItemId === item.id) {
          row.dataset.highlighted = "true";
        }

        const checkBtn = document.createElement("button");
        checkBtn.type = "button";
        checkBtn.className = "item-check-btn";
        checkBtn.dataset.role = "item-check-btn";
        checkBtn.dataset.haptic = "light";
        checkBtn.setAttribute(
          "aria-label",
          `${item.checked ? "Uncheck" : "Check"} ${item.name}`
        );
        const circle = document.createElement("span");
        circle.className = "check-circle";
        circle.textContent = item.checked ? "\u2713" : "";
        checkBtn.appendChild(circle);
        checkBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._toggleItemChecked(store, item.id);
        });

        row.appendChild(checkBtn);

        const body = document.createElement("div");
        body.className = "item-body";

        const titleLine = document.createElement("div");
        titleLine.className = "item-title-line";

        const nameSpan = document.createElement("span");
        nameSpan.className = "item-name";
        nameSpan.dataset.role = "item-name";
        nameSpan.textContent = item.name;
        titleLine.appendChild(nameSpan);

        if (this._userShowLastPurchasedOnList) {
          const lpTs = this._getLastPurchasedTimestampForName(item.name);
          const formattedLp = lpTs ? formatPurchaseDate(lpTs, this._hass) : null;
          if (formattedLp) {
            const lpSpan = document.createElement("span");
            lpSpan.className = "item-last-purchased";
            lpSpan.dataset.role = "item-last-purchased";
            lpSpan.textContent = `(${formattedLp})`;
            titleLine.appendChild(lpSpan);
          }
        }

        const cleanQty = String(item.quantity || "1").trim() || "1";
        if (cleanQty !== "1") {
          const qtyPill = document.createElement("span");
          qtyPill.className = "qty-pill";
          qtyPill.textContent = /^\d+$/.test(cleanQty) ? `\u00d7${cleanQty}` : cleanQty;
          titleLine.appendChild(qtyPill);
        }

        body.appendChild(titleLine);

        if (item.description) {
          const desc = document.createElement("div");
          desc.className = "item-desc";
          desc.textContent = item.description;
          body.appendChild(desc);
        }

        const trailing = document.createElement("div");
        trailing.className = "item-trailing";
        trailing.dataset.role = "item-trailing";
        trailing.addEventListener("pointerdown", (ev) => {
          ev.stopPropagation();
        });
        trailing.addEventListener("click", (ev) => {
          ev.stopPropagation();
        });

        const thumbSrc = this._resolveImageDisplayUrl(item.image);
        if (thumbSrc) {
          const thumbBtn = document.createElement("button");
          thumbBtn.type = "button";
          thumbBtn.className = "item-thumb-btn";
          thumbBtn.dataset.role = "item-thumb-btn";
          thumbBtn.dataset.haptic = "light";
          thumbBtn.setAttribute("aria-label", `View photo of ${item.name}`);
          thumbBtn.title = `View photo of ${item.name}`;

          const thumb = document.createElement("img");
          thumb.className = "item-thumb";
          thumb.alt = item.name;
          thumb.decoding = "async";
          thumb.addEventListener("error", () => {
            this._handleSignedImageError(item.image);
          });
          thumb.src = thumbSrc;
          thumbBtn.appendChild(thumb);

          thumbBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this._openPhotoLightbox(item);
          });

          trailing.appendChild(thumbBtn);
        }

        const starBtn = document.createElement("button");
        starBtn.type = "button";
        starBtn.className = "item-star-btn";
        starBtn.dataset.role = "item-star-btn";
        starBtn.dataset.starred = String(isStarred);
        starBtn.dataset.haptic = "light";
        starBtn.setAttribute("aria-pressed", String(isStarred));
        const starLabel = isStarred
          ? `Unstar ${item.name}`
          : `Star ${item.name} for this trip`;
        starBtn.setAttribute("aria-label", starLabel);
        starBtn.title = starLabel;
        starBtn.appendChild(
          createMdiIconElement(isStarred ? "mdi:star" : "mdi:star-outline", 20)
        );
        starBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._toggleItemStarred(store, item.id);
        });
        trailing.appendChild(starBtn);

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "item-edit-btn";
        editBtn.dataset.role = "item-edit-btn";
        editBtn.dataset.haptic = "light";
        editBtn.setAttribute("aria-label", `Edit ${item.name}`);
        editBtn.title = `Edit ${item.name}`;

        const editBox = document.createElement("span");
        editBox.className = "item-edit-box";
        editBox.dataset.role = "item-edit-box";
        editBox.appendChild(createMdiIconElement("mdi:pencil", 20));
        editBtn.appendChild(editBox);

        editBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._openItemEditModal(store.id, item.id);
        });

        trailing.appendChild(editBtn);

        let holdTriggered = false;
        let holdStartX = 0;
        let holdStartY = 0;
        const cancelItemHold = () => {
          if (this._itemHoldTimer) {
            clearTimeout(this._itemHoldTimer);
            this._itemHoldTimer = null;
          }
        };

        row.addEventListener("pointerdown", (ev) => {
          holdTriggered = false;
          if (ev.button !== undefined && ev.button !== 0) return;
          if (
            ev.target &&
            typeof ev.target.closest === "function" &&
            ev.target.closest(
              ".item-trailing, .item-star-btn, .item-thumb-btn, .item-edit-btn, .item-check-btn"
            )
          ) {
            return;
          }
          holdStartX = ev.clientX;
          holdStartY = ev.clientY;
          cancelItemHold();
          this._itemHoldTimer = setTimeout(() => {
            this._itemHoldTimer = null;
            holdTriggered = true;
            this._haptic("medium");
            this._openItemEditModal(store.id, item.id);
          }, HAPTIC_LONG_PRESS_MS);
        });

        row.addEventListener("pointermove", (ev) => {
          if (!this._itemHoldTimer) return;
          if (Math.hypot(ev.clientX - holdStartX, ev.clientY - holdStartY) > 8) {
            cancelItemHold();
          }
        });
        row.addEventListener("pointerup", cancelItemHold);
        row.addEventListener("pointercancel", cancelItemHold);
        row.addEventListener("pointerleave", cancelItemHold);

        row.addEventListener("click", (ev) => {
          if (holdTriggered) {
            holdTriggered = false;
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
          if (
            ev.target &&
            typeof ev.target.closest === "function" &&
            ev.target.closest(
              ".item-trailing, .item-star-btn, .item-thumb-btn, .item-edit-btn, .item-check-btn"
            )
          ) {
            return;
          }
          if (!ev.__forgeHapticHandled) {
            ev.__forgeHapticHandled = true;
            this._haptic("light");
          }
          this._toggleItemChecked(store, item.id);
        });

        row.append(body, trailing);
        section.appendChild(row);
      }

      mainScroll.appendChild(section);
    }

    if (!renderedAnyAisle) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "This list is clear! Use the bar above to add groceries.";
      mainScroll.appendChild(empty);
    }

    storeFooter.hidden = false;
    storeFooter.innerHTML = "";

    if (this._undoBatch && this._undoBatch.storeId === store.id) {
      const toast = document.createElement("div");
      toast.className = "undo-toast";
      toast.dataset.role = "undo-toast";

      const label = document.createElement("span");
      const n = this._undoBatch.count;
      label.textContent = `Checked out ${n} item${n === 1 ? "" : "s"}`;

      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "undo-btn";
      undoBtn.dataset.role = "undo-checkout-btn";
      undoBtn.dataset.haptic = "light";
      undoBtn.textContent = "Undo";
      undoBtn.addEventListener("click", () => {
        this._undoLastCheckout();
      });

      toast.append(label, undoBtn);
      storeFooter.appendChild(toast);
    }

    const checkedCount = store.items.filter((it) => it.checked).length;
    const checkoutBtn = document.createElement("button");
    checkoutBtn.type = "button";
    checkoutBtn.className = "checkout-btn";
    checkoutBtn.dataset.role = "checkout-btn";
    checkoutBtn.disabled = checkedCount === 0;
    checkoutBtn.setAttribute("aria-disabled", String(checkedCount === 0));

    checkoutBtn.appendChild(createMdiIconElement("mdi:cart-check", 20));
    const checkoutLabel = document.createElement("span");
    checkoutLabel.dataset.role = "checkout-label";
    if (checkedCount > 0) {
      checkoutLabel.textContent =
        uncheckedStarredCount > 0
          ? `Checkout (${checkedCount}) \u00b7 \u2605 ${uncheckedStarredCount} starred left`
          : `Checkout (${checkedCount})`;
    } else {
      checkoutLabel.textContent = "Checkout";
    }
    checkoutBtn.appendChild(checkoutLabel);

    checkoutBtn.addEventListener("click", () => {
      if (checkedCount > 0) {
        this._checkoutStore(store);
      }
    });

    storeFooter.appendChild(checkoutBtn);

    if (preservedScroll > 0) {
      mainScroll.scrollTop = preservedScroll;
      this._lastKnownScrollTop = preservedScroll;
    }

    if (this._listDrawerOpen) {
      const listDrawer = this.shadowRoot.querySelector('[data-role="list-drawer"]');
      const backdrop = this.shadowRoot.querySelector('[data-role="drawer-backdrop"]');
      if (listDrawer && backdrop) {
        listDrawer.dataset.open = "true";
        backdrop.dataset.open = "true";
        this._renderListDrawer();
      }
    }

    if (this._pendingLookupFocus && lookupInput) {
      this._pendingLookupFocus = false;
      try {
        lookupInput.focus({ preventScroll: true });
        const len = lookupInput.value.length;
        lookupInput.setSelectionRange(len, len);
      } catch (_) {}
    }
  }

  /* ------------------------------ Modals ----------------------------------- */

  _openModal(
    title,
    buildBodyFn,
    {
      kind = "default",
      modalKind = "view",
      storeId = null,
      itemId = null,
      closeLabel = "Close",
      confirmLabel = "Save",
      confirmHaptic = "light",
      onSubmit = null,
      starToggle = null,
      menuItems = [],
    } = {}
  ) {
    this._modalState = { title, kind, modalKind, storeId, itemId };
    const dialog = this.shadowRoot.querySelector('[data-role="modal-dialog"]');
    const titleEl = this.shadowRoot.querySelector('[data-role="modal-title"]');
    const bodyEl = this.shadowRoot.querySelector('[data-role="modal-body"]');
    const closeBtn = this.shadowRoot.querySelector('[data-role="modal-close"]');
    const starBtn = this.shadowRoot.querySelector('[data-role="modal-star-btn"]');
    const confirmBtn = this.shadowRoot.querySelector('[data-role="modal-confirm-btn"]');
    const overflowBtn = this.shadowRoot.querySelector('[data-role="modal-overflow-btn"]');
    const overflowMenu = this.shadowRoot.querySelector('[data-role="modal-overflow-menu"]');
    if (!dialog || !titleEl || !bodyEl) return;

    dialog.dataset.modalKind = modalKind;
    dialog.dataset.modalView = kind;
    this._modalSubmitHandler =
      modalKind === "form" && typeof onSubmit === "function" ? onSubmit : null;

    if (closeBtn) {
      const resolvedClose = String(closeLabel || "Close").trim() || "Close";
      closeBtn.title = resolvedClose;
      closeBtn.setAttribute("aria-label", resolvedClose);
    }

    if (starBtn) {
      const starIconEl = starBtn.querySelector("ha-icon");
      const applyStarBtnState = (starredVal) => {
        const active = Boolean(starredVal);
        starBtn.dataset.starred = String(active);
        starBtn.setAttribute("aria-pressed", String(active));
        starBtn.setAttribute("aria-label", "Star for this trip");
        starBtn.title = active
          ? "Starred for this trip (click to unstar)"
          : "Star for this trip";
        if (starIconEl) {
          starIconEl.setAttribute("icon", active ? "mdi:star" : "mdi:star-outline");
        }
        hydrateFallbackHaIcons(starBtn);
      };
      if (starToggle && typeof starToggle === "object") {
        let starActive = Boolean(starToggle.initial);
        starBtn.hidden = false;
        applyStarBtnState(starActive);
        this._modalStarToggleHandler = () => {
          starActive = !starActive;
          applyStarBtnState(starActive);
          if (typeof starToggle.onToggle === "function") {
            starToggle.onToggle(starActive);
          }
        };
      } else {
        this._modalStarToggleHandler = null;
        starBtn.hidden = true;
        applyStarBtnState(false);
      }
    } else {
      this._modalStarToggleHandler = null;
    }

    if (confirmBtn) {
      confirmBtn.hidden = modalKind !== "form";
      confirmBtn.title = confirmLabel;
      confirmBtn.setAttribute("aria-label", confirmLabel);
      if (confirmHaptic) {
        confirmBtn.dataset.haptic = String(confirmHaptic);
      } else {
        delete confirmBtn.dataset.haptic;
      }
    }

    if (overflowMenu && overflowBtn) {
      overflowMenu.innerHTML = "";
      overflowMenu.hidden = true;
      overflowBtn.setAttribute("aria-expanded", "false");
      if (Array.isArray(menuItems) && menuItems.length > 0) {
        overflowBtn.hidden = false;
        let sawNonDestructive = false;
        let addedDivider = false;
        for (const mi of menuItems) {
          if (!mi || !mi.label) continue;
          if (mi.destructive && sawNonDestructive && !addedDivider) {
            const divider = document.createElement("div");
            divider.className = "ha-modal-menu-divider";
            divider.setAttribute("role", "separator");
            overflowMenu.appendChild(divider);
            addedDivider = true;
          }
          if (!mi.destructive) {
            sawNonDestructive = true;
          }
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ha-modal-menu-item";
          btn.setAttribute("role", "menuitem");
          if (mi.action) {
            btn.dataset.menuAction = String(mi.action);
          }
          if (mi.destructive) {
            btn.dataset.destructive = "true";
          }
          btn.dataset.haptic = mi.haptic || (mi.destructive ? "heavy" : "light");
          if (mi.icon) {
            const iconEl = document.createElement("ha-icon");
            iconEl.setAttribute("icon", mi.icon);
            iconEl.setAttribute("aria-hidden", "true");
            btn.appendChild(iconEl);
          }
          const textSpan = document.createElement("span");
          textSpan.textContent = String(mi.label);
          btn.appendChild(textSpan);
          btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            overflowMenu.hidden = true;
            overflowBtn.setAttribute("aria-expanded", "false");
            if (typeof mi.onSelect === "function") {
              mi.onSelect();
            }
          });
          overflowMenu.appendChild(btn);
        }
        hydrateFallbackHaIcons(overflowMenu);
      } else {
        overflowBtn.hidden = true;
      }
    }

    titleEl.textContent = title;
    bodyEl.innerHTML = "";
    buildBodyFn(bodyEl);

    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch (_) {
        dialog.setAttribute("open", "");
      }
    }
    this._saveUiSessionState();
  }

  _closeModal() {
    this._modalState = null;
    this._modalSubmitHandler = null;
    this._modalStarToggleHandler = null;
    const dialog = this.shadowRoot?.querySelector('[data-role="modal-dialog"]');
    const closeBtn = this.shadowRoot?.querySelector('[data-role="modal-close"]');
    const starBtn = this.shadowRoot?.querySelector('[data-role="modal-star-btn"]');
    const confirmBtn = this.shadowRoot?.querySelector('[data-role="modal-confirm-btn"]');
    const overflowBtn = this.shadowRoot?.querySelector('[data-role="modal-overflow-btn"]');
    const overflowMenu = this.shadowRoot?.querySelector('[data-role="modal-overflow-menu"]');
    if (overflowMenu) {
      overflowMenu.hidden = true;
    }
    overflowBtn?.setAttribute("aria-expanded", "false");
    if (starBtn) {
      starBtn.hidden = true;
      starBtn.dataset.starred = "false";
      starBtn.setAttribute("aria-pressed", "false");
    }
    if (closeBtn) {
      closeBtn.title = "Close";
      closeBtn.setAttribute("aria-label", "Close");
    }
    if (confirmBtn) {
      confirmBtn.dataset.haptic = "light";
    }
    if (dialog && dialog.open) {
      try {
        dialog.close();
      } catch (_) {
        dialog.removeAttribute("open");
      }
    }
    this._saveUiSessionState();
  }

  _buildIconPickerField(initialIcon, onSelectIcon) {
    const group = document.createElement("div");
    group.className = "field-group";

    const label = document.createElement("label");
    label.className = "field-label";
    label.textContent = "Store MDI Icon";
    group.appendChild(label);

    let currentIcon = String(initialIcon || "mdi:cart-outline").trim() || "mdi:cart-outline";

    const textInput = document.createElement("input");
    textInput.type = "text";
    textInput.className = "text-field";
    textInput.value = currentIcon;
    textInput.placeholder = "mdi:cart-outline";

    const grid = document.createElement("div");
    grid.className = "icon-preset-grid";

    const syncGridSelection = () => {
      for (const btn of grid.querySelectorAll(".icon-preset-btn")) {
        btn.dataset.selected = String(btn.dataset.icon === currentIcon);
      }
    };

    if (typeof customElements !== "undefined" && customElements.get("ha-icon-picker")) {
      const haPicker = document.createElement("ha-icon-picker");
      haPicker.hass = this._hass;
      haPicker.value = currentIcon;
      haPicker.addEventListener("value-changed", (ev) => {
        const nextVal = ev.detail?.value;
        if (typeof nextVal === "string" && nextVal.trim()) {
          const trimmed = nextVal.trim();
          if (trimmed !== currentIcon) {
            this._haptic("selection");
          }
          currentIcon = trimmed;
          textInput.value = currentIcon;
          syncGridSelection();
          onSelectIcon(currentIcon);
        }
      });
      group.appendChild(haPicker);
    } else {
      group.appendChild(textInput);
    }

    textInput.addEventListener("input", () => {
      currentIcon = textInput.value.trim() || "mdi:cart-outline";
      syncGridSelection();
      onSelectIcon(currentIcon);
    });

    for (const preset of STORE_ICON_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "icon-preset-btn";
      btn.dataset.icon = preset;
      btn.dataset.haptic = "light";
      btn.title = preset;
      btn.appendChild(createMdiIconElement(preset, 19));
      btn.addEventListener("click", () => {
        currentIcon = preset;
        textInput.value = preset;
        syncGridSelection();
        onSelectIcon(currentIcon);
      });
      grid.appendChild(btn);
    }

    syncGridSelection();
    group.appendChild(grid);
    return group;
  }

  _openCreateStoreModal() {
    let storeName = "";
    let storeIcon = "mdi:cart-outline";
    let nameInputRef = null;

    this._openModal(
      "Create Store List",
      (body) => {
        const nameGroup = document.createElement("div");
        nameGroup.className = "field-group";
        const nameLabel = document.createElement("label");
        nameLabel.className = "field-label";
        nameLabel.textContent = "Store Name";
        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "text-field";
        nameInput.dataset.role = "create-store-name-input";
        nameInput.placeholder = "e.g., Trader Joe's, Target, Hardware Store";
        nameInput.addEventListener("input", () => {
          storeName = nameInput.value;
        });
        nameInputRef = nameInput;
        nameGroup.append(nameLabel, nameInput);

        const iconGroup = this._buildIconPickerField(storeIcon, (next) => {
          storeIcon = next;
        });

        body.append(nameGroup, iconGroup);
        setTimeout(() => nameInput.focus(), 30);
      },
      {
        kind: "create-store",
        modalKind: "form",
        confirmLabel: "Create Store List",
        onSubmit: () => {
          const clean = storeName.trim();
          if (!clean || this._isListCreationLocked()) {
            this._haptic("warning");
            nameInputRef?.focus();
            return;
          }
          const newStore = normalizeStoreList({
            id: generateEntityId("store"),
            name: clean,
            icon: storeIcon,
            owner_id: this._getCurrentUserId(),
            owner_name: this._getCurrentUserName(),
            shared_user_ids: [],
            visible_aisles: cloneDefaultAisles(),
            hidden_aisles: [],
            items: [],
          });
          this._storeData.lists.push(newStore);
          this._dispatchStoreMutation("create_store", {
            id: newStore.id,
            name: newStore.name,
            icon: newStore.icon,
          });
          this._closeModal();
          this._renderActiveView();
        },
      }
    );
  }

  _openQuickAddModal(storeId) {
    const store = this._getStoreById(storeId);
    if (!store || !this._canAccessStore(store)) return;

    this._activeLookupQuery = "";
    this._openModal(
      `Quick Add \u2014 ${store.name}`,
      (body) => {
        const banner = document.createElement("div");
        banner.className = "inline-banner";
        banner.hidden = true;

        const qtyGroup = document.createElement("div");
        qtyGroup.className = "field-group";
        const qtyLabel = document.createElement("label");
        qtyLabel.className = "field-label";
        qtyLabel.textContent = "Quantity (defaults to 1)";
        const qtyCtrl = this._buildQuantityControl({ value: "1" });
        qtyGroup.append(qtyLabel, qtyCtrl.element);

        const lookupWrap = document.createElement("div");
        const { input } = this._mountLookupWidget(lookupWrap, store, {
          getQuantity: () => qtyCtrl.getValue(),
          placeholder: `Type grocery item for ${store.name}...`,
          onAdded: (res) => {
            qtyCtrl.setValue("1");
            if (res.status === "added") {
              banner.hidden = false;
              banner.textContent = `Added "${res.item.name}" to ${store.name}`;
            } else if (res.status === "unchecked") {
              banner.hidden = false;
              banner.textContent = `Unchecked "${res.item.name}" on ${store.name}`;
            }
          },
        });

        body.append(banner, qtyGroup, lookupWrap);
        setTimeout(() => input.focus(), 30);
      },
      { kind: "quick-add", modalKind: "view" }
    );
  }

  _openItemEditModal(storeId, itemId) {
    const store = this._getStoreById(storeId);
    const item = store?.items?.find((it) => it.id === itemId);
    if (!store || !item) return;

    let draftImage = item.image ? deepClone(item.image) : null;
    let draftStarred = Boolean(item.starred);
    const previousImageId = item.image?.image_id || null;
    let nameInputRef = null;
    let qtyCtrlRef = null;
    let descInputRef = null;
    let aisleSelectRef = null;

    this._openModal(
      "Edit Item",
      (body) => {
        const nameGroup = document.createElement("div");
        nameGroup.className = "field-group";
        const nameLabel = document.createElement("label");
        nameLabel.className = "field-label";
        nameLabel.textContent = "Item Name";
        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "text-field";
        nameInput.dataset.role = "edit-item-name-input";
        nameInput.value = item.name;
        nameInputRef = nameInput;

        const lastPurchasedMeta = document.createElement("div");
        lastPurchasedMeta.className = "edit-item-last-purchased";
        lastPurchasedMeta.dataset.role = "edit-item-last-purchased";
        const syncLastPurchasedMeta = (candidateName) => {
          const lookupName = String(candidateName || "").trim() || item.name;
          const lpTs = this._getLastPurchasedTimestampForName(lookupName);
          const formatted = lpTs ? formatPurchaseDate(lpTs, this._hass) : null;
          lastPurchasedMeta.textContent = formatted
            ? `Last purchased: ${formatted}`
            : "Last purchased: Never";
        };
        syncLastPurchasedMeta(item.name);
        nameInput.addEventListener("input", () => {
          syncLastPurchasedMeta(nameInput.value);
        });

        nameGroup.append(nameLabel, nameInput, lastPurchasedMeta);

        const qtyGroup = document.createElement("div");
        qtyGroup.className = "field-group";
        const qtyLabel = document.createElement("label");
        qtyLabel.className = "field-label";
        qtyLabel.textContent = "Quantity";
        const qtyCtrl = this._buildQuantityControl({ value: item.quantity || "1" });
        qtyCtrlRef = qtyCtrl;
        qtyGroup.append(qtyLabel, qtyCtrl.element);

        const descGroup = document.createElement("div");
        descGroup.className = "field-group";
        const descLabel = document.createElement("label");
        descLabel.className = "field-label";
        descLabel.textContent = "Notes / Description";
        const descInput = document.createElement("input");
        descInput.type = "text";
        descInput.className = "text-field";
        descInput.dataset.role = "edit-item-desc-input";
        descInput.placeholder = "Brand, size, ripeness notes...";
        descInput.value = item.description || "";
        descInputRef = descInput;
        descGroup.append(descLabel, descInput);

        const aisleGroup = document.createElement("div");
        aisleGroup.className = "field-group";
        const aisleLabel = document.createElement("label");
        aisleLabel.className = "field-label";
        aisleLabel.textContent = "Aisle";
        const aisleSelect = document.createElement("select");
        aisleSelect.className = "select-field";
        aisleSelect.dataset.role = "edit-item-aisle-select";
        for (const aisle of store.visible_aisles) {
          const opt = document.createElement("option");
          opt.value = aisle.id;
          opt.textContent = aisle.name;
          if (aisle.id === item.aisle_id) opt.selected = true;
          aisleSelect.appendChild(opt);
        }
        aisleSelect.addEventListener("change", () => {
          this._haptic("selection");
        });
        aisleSelectRef = aisleSelect;
        aisleGroup.append(aisleLabel, aisleSelect);

        const photoGroup = document.createElement("div");
        photoGroup.className = "field-group";
        const photoLabel = document.createElement("label");
        photoLabel.className = "field-label";
        photoLabel.textContent = "Item Photo (auto-compressed <= 600px)";
        const photoRow = document.createElement("div");
        photoRow.className = "btn-row";
        photoRow.style.justifyContent = "flex-start";

        const previewImg = document.createElement("img");
        previewImg.className = "item-thumb";
        previewImg.style.cssText = "width:52px;height:52px;cursor:zoom-in;";
        previewImg.title = "Click to enlarge photo";
        previewImg.addEventListener("error", () => {
          this._handleSignedImageError(draftImage);
        });
        const initialPreviewSrc = this._resolveImageDisplayUrl(draftImage);
        previewImg.hidden = !initialPreviewSrc;
        if (initialPreviewSrc) {
          previewImg.src = initialPreviewSrc;
        }
        previewImg.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (draftImage?.url) {
            this._haptic("light");
            this._openPhotoLightbox({
              name: nameInput.value.trim() || item.name,
              image: draftImage,
            });
          }
        });

        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = "image/*";
        fileInput.hidden = true;

        const uploadBtn = document.createElement("button");
        uploadBtn.type = "button";
        uploadBtn.className = "action-btn";
        uploadBtn.dataset.haptic = "light";
        uploadBtn.textContent = draftImage ? "Change Photo" : "Upload Photo";
        uploadBtn.addEventListener("click", () => fileInput.click());

        const removePhotoBtn = document.createElement("button");
        removePhotoBtn.type = "button";
        removePhotoBtn.className = "action-btn danger";
        removePhotoBtn.dataset.haptic = "heavy";
        removePhotoBtn.textContent = "Remove";
        removePhotoBtn.hidden = !draftImage;
        removePhotoBtn.addEventListener("click", () => {
          draftImage = null;
          previewImg.hidden = true;
          removePhotoBtn.hidden = true;
          uploadBtn.textContent = "Upload Photo";
        });

        fileInput.addEventListener("change", async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          uploadBtn.textContent = "Compressing...";
          uploadBtn.disabled = true;
          this._expectHapticConfirmation("photo_upload");
          try {
            draftImage = await this._uploadItemImage(file);
            const nextPreviewSrc = this._resolveImageDisplayUrl(draftImage);
            if (nextPreviewSrc) {
              previewImg.src = nextPreviewSrc;
              previewImg.hidden = false;
            }
            removePhotoBtn.hidden = false;
            uploadBtn.textContent = "Change Photo";
            this._confirmPendingHaptic("photo_upload", "success");
          } catch (_) {
            this._clearPendingHaptic("photo_upload");
            this._haptic("failure");
            uploadBtn.textContent = "Upload Failed";
          } finally {
            uploadBtn.disabled = false;
          }
        });

        photoRow.append(previewImg, fileInput, uploadBtn, removePhotoBtn);
        photoGroup.append(photoLabel, photoRow);

        body.append(nameGroup, qtyGroup, descGroup, aisleGroup, photoGroup);
      },
      {
        kind: "edit-item",
        modalKind: "form",
        storeId: store.id,
        itemId: item.id,
        closeLabel: "Cancel",
        confirmLabel: "Save Item",
        starToggle: {
          initial: draftStarred,
          onToggle: (nextStarred) => {
            draftStarred = Boolean(nextStarred);
          },
        },
        menuItems: [
          {
            action: "delete-item",
            label: "Delete Item",
            icon: "mdi:delete-outline",
            destructive: true,
            haptic: "heavy",
            onSelect: () => {
              store.items = store.items.filter((it) => it.id !== item.id);
              this._dispatchStoreMutation("delete_item", {
                store_id: store.id,
                item_id: item.id,
              });
              if (previousImageId) {
                this._cleanupOrphanedImages([previousImageId]);
              }
              this._closeModal();
              this._renderActiveView();
            },
          },
        ],
        onSubmit: () => {
          const cleanName = String(nameInputRef?.value || "").trim();
          if (!cleanName) {
            this._haptic("warning");
            nameInputRef?.focus();
            return;
          }
          item.name = cleanName;
          item.quantity = qtyCtrlRef ? qtyCtrlRef.getValue() : item.quantity;
          item.description = String(descInputRef?.value || "").trim();
          item.aisle_id = this._resolveAisleForStore(
            store,
            aisleSelectRef ? aisleSelectRef.value : item.aisle_id
          );
          item.image = draftImage;
          item.starred = Boolean(draftStarred);

          this._upsertHistoryFromItem(store.id, item, { overwriteImage: true });
          this._dispatchStoreMutation("update_item", {
            store_id: store.id,
            item_id: item.id,
            name: item.name,
            quantity: item.quantity,
            description: item.description,
            aisle_id: item.aisle_id,
            image: item.image,
            starred: item.starred,
          });
          if (previousImageId && previousImageId !== draftImage?.image_id) {
            this._cleanupOrphanedImages([previousImageId]);
          }
          this._closeModal();
          this._renderActiveView();
        },
      }
    );
  }

  _openRemainingStarredModal(storeId) {
    return this._openStarredCheckoutConfirmModal(storeId);
  }

  _openStarredCheckoutConfirmModal(storeId) {
    const store = this._getStoreById(storeId);
    if (!store) return;

    const checkedCount = store.items.filter((it) => it.checked).length;
    const aisleIndexMap = new Map();
    const aisleNameMap = new Map();
    store.visible_aisles.forEach((a, idx) => {
      aisleIndexMap.set(a.id, idx);
      aisleNameMap.set(a.id, a.name);
    });

    const remaining = store.items
      .filter((it) => !it.checked && Boolean(it.starred))
      .slice()
      .sort((a, b) => {
        const aAisleId = this._resolveAisleForStore(store, a.aisle_id);
        const bAisleId = this._resolveAisleForStore(store, b.aisle_id);
        const aOrder = aisleIndexMap.has(aAisleId) ? aisleIndexMap.get(aAisleId) : 9999;
        const bOrder = aisleIndexMap.has(bAisleId) ? aisleIndexMap.get(bAisleId) : 9999;
        if (aOrder !== bOrder) return aOrder - bOrder;
        return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      });

    if (checkedCount === 0 || remaining.length === 0) {
      if (
        this._modalState?.kind === "starred-checkout-confirm" ||
        this._modalState?.kind === "starred-remaining"
      ) {
        this._closeModal();
      }
      return;
    }

    const modalTitle = `Starred Items Left (${remaining.length})`;
    this._openModal(
      modalTitle,
      (body) => {
        const notice = document.createElement("div");
        notice.className = "starred-remain-notice";
        notice.dataset.role = "starred-remain-notice";

        const noticeIcon = document.createElement("span");
        noticeIcon.className = "starred-remain-notice-icon";
        noticeIcon.appendChild(createMdiIconElement("mdi:star", 18));

        const noticeBody = document.createElement("div");
        noticeBody.className = "starred-remain-notice-body";

        const noticeLead = document.createElement("div");
        noticeLead.className = "starred-remain-notice-lead";
        noticeLead.dataset.role = "starred-remain-lead";
        noticeLead.textContent = "Not checked off yet. Checkout anyway?";

        const noticeHints = document.createElement("div");
        noticeHints.className = "starred-remain-notice-hints";
        noticeHints.dataset.role = "starred-remain-hints";

        const confirmChip = document.createElement("span");
        confirmChip.className = "starred-remain-hint-chip";
        const confirmIcon = document.createElement("span");
        confirmIcon.className = "starred-remain-hint-icon";
        confirmIcon.dataset.kind = "confirm";
        confirmIcon.appendChild(createMdiIconElement("mdi:check", 14));
        const confirmText = document.createElement("span");
        confirmText.textContent = "Checkout (keep on list)";
        confirmChip.append(confirmIcon, confirmText);

        const sepText = document.createElement("span");
        sepText.setAttribute("aria-hidden", "true");
        sepText.textContent = "\u00b7";

        const cancelChip = document.createElement("span");
        cancelChip.className = "starred-remain-hint-chip";
        const cancelIcon = document.createElement("span");
        cancelIcon.className = "starred-remain-hint-icon";
        cancelIcon.dataset.kind = "cancel";
        cancelIcon.appendChild(createMdiIconElement("mdi:close", 14));
        const cancelText = document.createElement("span");
        cancelText.textContent = "Cancel";
        cancelChip.append(cancelIcon, cancelText);

        noticeHints.append(confirmChip, sepText, cancelChip);
        noticeBody.append(noticeLead, noticeHints);
        notice.append(noticeIcon, noticeBody);

        const listEl = document.createElement("div");
        listEl.className = "starred-remain-list";
        listEl.dataset.role = "starred-remain-list";

        for (const item of remaining) {
          const resolvedAisleId = this._resolveAisleForStore(store, item.aisle_id);
          const aisleName = aisleNameMap.get(resolvedAisleId) || "Uncategorized";

          const itemBtn = document.createElement("button");
          itemBtn.type = "button";
          itemBtn.className = "starred-remain-item";
          itemBtn.dataset.role = "starred-remain-item";
          itemBtn.dataset.itemId = item.id;
          itemBtn.dataset.haptic = "light";

          const left = document.createElement("div");
          left.className = "starred-remain-item-left";

          const starSpan = document.createElement("span");
          starSpan.className = "starred-remain-star";
          starSpan.appendChild(createMdiIconElement("mdi:star", 18));

          const meta = document.createElement("div");
          meta.className = "starred-remain-item-meta";

          const titleRow = document.createElement("div");
          titleRow.className = "starred-remain-item-title";

          const nameText = document.createElement("span");
          nameText.textContent = item.name;
          titleRow.appendChild(nameText);

          const cleanQty = String(item.quantity || "1").trim() || "1";
          if (cleanQty !== "1") {
            const qtyPill = document.createElement("span");
            qtyPill.className = "qty-pill";
            qtyPill.textContent = /^\d+$/.test(cleanQty) ? `\u00d7${cleanQty}` : cleanQty;
            titleRow.appendChild(qtyPill);
          }
          meta.appendChild(titleRow);

          if (item.description) {
            const desc = document.createElement("div");
            desc.className = "starred-remain-item-desc";
            desc.textContent = item.description;
            meta.appendChild(desc);
          }

          left.append(starSpan, meta);

          const aislePill = document.createElement("span");
          aislePill.className = "starred-remain-aisle-pill";
          aislePill.textContent = aisleName;

          itemBtn.append(left, aislePill);
          itemBtn.addEventListener("click", () => {
            this._closeModal();
            if (this._activeStoreId !== store.id) {
              this._activeStoreId = store.id;
              this._renderActiveView();
            }
            this._scrollToAndHighlightItem(item.id);
          });

          listEl.appendChild(itemBtn);
        }

        body.append(notice, listEl);
      },
      {
        kind: "starred-checkout-confirm",
        modalKind: "form",
        storeId: store.id,
        closeLabel: "Cancel checkout",
        confirmLabel: "Proceed with checkout",
        confirmHaptic: null,
        menuItems: [
          {
            action: "unstar-remaining",
            label: "Unstar Remaining",
            icon: "mdi:star-off-outline",
            haptic: "light",
            onSelect: () => {
              this._clearStoreStars(
                store.id,
                remaining.map((it) => it.id)
              );
              this._closeModal();
            },
          },
        ],
        onSubmit: () => {
          const latestStore = this._getStoreById(store.id);
          if (!latestStore) {
            this._closeModal();
            return;
          }
          this._executeCheckoutStore(latestStore);
        },
      }
    );
  }

  /* ---------------- Per-List Drawer & History Manager ---------------------- */

  _renderListDrawer() {
    const body = this.shadowRoot.querySelector('[data-role="list-drawer-body"]');
    const titleEl = this.shadowRoot.querySelector('[data-role="list-drawer-title"]');
    if (!body) return;

    const preservedDrawerScroll = body.scrollTop;
    const store = this._activeStoreId ? this._getStoreById(this._activeStoreId) : null;
    body.innerHTML = "";
    if (!store) return;

    const isOwner = this._isListOwner(store);
    titleEl.textContent = `${store.name} \u2014 Settings`;

    if (!isOwner) {
      const info = document.createElement("div");
      info.className = "field-group";
      const label = document.createElement("span");
      label.className = "field-label";
      label.textContent = store.owner_id ? "Shared Store List" : "Household Store List";
      const ownerLine = document.createElement("div");
      ownerLine.style.fontSize = "14px";
      ownerLine.textContent = store.owner_id
        ? `List Owner: ${store.owner_name || "Household Admin"}`
        : "Managed by Home Assistant Admins";
      info.append(label, ownerLine);
      body.appendChild(info);

      if (store.owner_id) {
        let confirmLeave = false;
        const leaveBtn = document.createElement("button");
        leaveBtn.type = "button";
        leaveBtn.className = "action-btn danger";
        leaveBtn.textContent = "Leave Shared List";
        leaveBtn.addEventListener("click", () => {
          if (!confirmLeave) {
            confirmLeave = true;
            this._haptic("warning");
            leaveBtn.textContent = "Tap Again to Confirm Leave";
            return;
          }
          this._haptic("heavy");
          const uid = this._getCurrentUserId();
          store.shared_user_ids = store.shared_user_ids.filter((id) => id !== uid);
          this._activeStoreId = null;
          this._toggleListDrawer(false);
          this._dispatchStoreMutation("leave_store", { store_id: store.id });
          this._renderActiveView();
        });
        body.appendChild(leaveBtn);
      }
      return;
    }

    const noticeBanner = document.createElement("div");
    noticeBanner.className = "inline-banner";
    noticeBanner.hidden = true;
    body.appendChild(noticeBanner);

    const nameGroup = document.createElement("div");
    nameGroup.className = "field-group";
    const nameLabel = document.createElement("label");
    nameLabel.className = "field-label";
    nameLabel.textContent = "Store Name";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "text-field";
    nameInput.value = store.name;
    nameInput.addEventListener("change", () => {
      const clean = nameInput.value.trim();
      if (!clean) return;
      store.name = clean;
      titleEl.textContent = `${store.name} \u2014 Settings`;
      this._dispatchStoreMutation("update_store_meta", {
        store_id: store.id,
        name: clean,
      });
      this._renderActiveView();
    });
    nameGroup.append(nameLabel, nameInput);
    body.appendChild(nameGroup);

    const iconGroup = this._buildIconPickerField(store.icon, (nextIcon) => {
      store.icon = nextIcon;
      this._dispatchStoreMutation("update_store_meta", {
        store_id: store.id,
        icon: nextIcon,
      });
      this._renderActiveView();
    });
    body.appendChild(iconGroup);

    const shareHeading = document.createElement("div");
    shareHeading.className = "section-heading";
    shareHeading.textContent = "Share with Household Members";
    body.appendChild(shareHeading);

    const shareWrap = document.createElement("div");
    shareWrap.className = "field-group";

    if (this._backendStatus === "unavailable") {
      const integNotice = document.createElement("div");
      integNotice.className = "setup-banner";
      integNotice.textContent =
        "Add the 'Aisle Flow' integration under Settings \u2192 Devices & Services so shared lists sync in real time with normal (non-admin) household accounts.";
      shareWrap.appendChild(integNotice);
    }

    const myId = this._getCurrentUserId();
    const otherUsers = (this._householdUsers || []).filter((u) => u.id !== myId);

    if (otherUsers.length > 0) {
      for (const user of otherUsers) {
        const uRow = document.createElement("label");
        uRow.className = "aisle-manage-row";
        uRow.style.cursor = "pointer";

        const uName = document.createElement("span");
        uName.textContent = user.name;

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.dataset.haptic = "light";
        cb.checked = store.shared_user_ids.includes(user.id);
        cb.addEventListener("change", () => {
          if (!store.owner_id && myId !== "local_user") {
            store.owner_id = myId;
            store.owner_name = this._getCurrentUserName();
          }
          if (cb.checked) {
            if (!store.shared_user_ids.includes(user.id)) {
              store.shared_user_ids.push(user.id);
            }
          } else {
            store.shared_user_ids = store.shared_user_ids.filter((id) => id !== user.id);
          }
          this._dispatchStoreMutation("set_store_sharing", {
            store_id: store.id,
            target_user_id: user.id,
            shared: cb.checked,
          });
          this._renderActiveView();
        });

        uRow.append(uName, cb);
        shareWrap.appendChild(uRow);
      }
    } else {
      const shareHint = document.createElement("div");
      shareHint.style.cssText = "font-size:12px;color:var(--al-muted);";
      shareHint.textContent =
        store.shared_user_ids.length > 0
          ? `Shared user IDs: ${store.shared_user_ids.join(", ")}`
          : "Private to you (create additional Home Assistant users or enter a user.id below to share).";
      shareWrap.appendChild(shareHint);

      const manualShareRow = document.createElement("div");
      manualShareRow.className = "lookup-input-row";
      const uidInput = document.createElement("input");
      uidInput.type = "text";
      uidInput.className = "text-field";
      uidInput.placeholder = "Home Assistant user.id...";
      const uidBtn = document.createElement("button");
      uidBtn.type = "button";
      uidBtn.className = "action-btn";
      uidBtn.textContent = "Toggle";
      uidBtn.addEventListener("click", () => {
        const targetUid = uidInput.value.trim();
        if (!targetUid) {
          this._haptic("warning");
          uidInput.focus();
          return;
        }
        this._haptic("light");
        if (!store.owner_id && myId !== "local_user") {
          store.owner_id = myId;
          store.owner_name = this._getCurrentUserName();
        }
        const willShare = !store.shared_user_ids.includes(targetUid);
        if (willShare) {
          store.shared_user_ids.push(targetUid);
        } else {
          store.shared_user_ids = store.shared_user_ids.filter((id) => id !== targetUid);
        }
        this._dispatchStoreMutation("set_store_sharing", {
          store_id: store.id,
          target_user_id: targetUid,
          shared: willShare,
        });
        this._renderListDrawer();
        this._renderActiveView();
      });
      manualShareRow.append(uidInput, uidBtn);
      shareWrap.appendChild(manualShareRow);
    }
    body.appendChild(shareWrap);

    const aisleManagerSection = document.createElement("div");
    aisleManagerSection.className = "field-group";
    aisleManagerSection.style.gap = "10px";

    const aisleHeading = document.createElement("div");
    aisleHeading.className = "section-heading";
    aisleHeading.textContent = "Aisle Manager";
    aisleManagerSection.appendChild(aisleHeading);

    const addAisleRow = document.createElement("div");
    addAisleRow.className = "lookup-input-row";
    const addAisleInput = document.createElement("input");
    addAisleInput.type = "text";
    addAisleInput.className = "text-field";
    addAisleInput.dataset.role = "add-aisle-input";
    addAisleInput.placeholder = "Add custom aisle (e.g., Pet Supplies)...";
    const addAisleBtn = document.createElement("button");
    addAisleBtn.type = "button";
    addAisleBtn.className = "action-btn primary";
    addAisleBtn.dataset.role = "add-aisle-btn";
    addAisleBtn.textContent = "Add";

    const submitNewCustomAisle = () => {
      const clean = addAisleInput.value.trim().replace(/\s+/g, " ");
      if (!clean) {
        this._haptic("warning");
        addAisleInput.focus();
        return;
      }
      const lower = clean.toLowerCase();
      const duplicate = [...store.visible_aisles, ...store.hidden_aisles].some(
        (a) => a.name.trim().replace(/\s+/g, " ").toLowerCase() === lower
      );
      if (duplicate) {
        this._haptic("warning");
        noticeBanner.hidden = false;
        noticeBanner.textContent = `Aisle "${clean}" already exists on this store.`;
        addAisleInput.focus();
        return;
      }
      this._haptic("light");
      const customAisle = {
        id: generateEntityId("aisle"),
        name: clean,
        is_default: false,
      };
      const uncatIdx = store.visible_aisles.findIndex((a) => a.id === "uncategorized");
      if (uncatIdx >= 0) {
        store.visible_aisles.splice(uncatIdx, 0, customAisle);
      } else {
        store.visible_aisles.push(customAisle);
      }
      this._dispatchStoreMutation("add_aisle", {
        store_id: store.id,
        aisle_id: customAisle.id,
        name: clean,
      });
      this._renderActiveView();
      if (!this._listDrawerOpen) {
        this._renderListDrawer();
      }
    };

    addAisleBtn.addEventListener("click", submitNewCustomAisle);
    addAisleInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        submitNewCustomAisle();
      }
    });
    addAisleRow.append(addAisleInput, addAisleBtn);
    aisleManagerSection.appendChild(addAisleRow);

    const buildInlineAisleEditor = (aisle) => {
      const editWrap = document.createElement("div");
      editWrap.className = "aisle-inline-edit";
      editWrap.dataset.role = "aisle-inline-edit";
      editWrap.dataset.aisleId = aisle.id;

      const renameInput = document.createElement("input");
      renameInput.type = "text";
      renameInput.className = "text-field";
      renameInput.dataset.role = "aisle-rename-input";
      renameInput.setAttribute("aria-label", `Rename ${aisle.name}`);
      renameInput.value = aisle.name;

      const errEl = document.createElement("div");
      errEl.dataset.role = "aisle-rename-error";
      errEl.style.cssText = "font-size:11.5px;font-weight:600;color:var(--al-danger);";
      errEl.hidden = true;

      const btnRow = document.createElement("div");
      btnRow.className = "btn-row";

      const cancelEdit = () => {
        this._editingAisleId = null;
        this._renderListDrawer();
      };

      const saveEdit = () => {
        const res = this._renameCustomAisle(store, aisle.id, renameInput.value);
        if (!res.ok) {
          this._haptic("warning");
          errEl.hidden = false;
          errEl.textContent =
            res.reason === "duplicate"
              ? "An aisle with that name already exists on this store."
              : res.reason === "builtin_locked"
                ? "Built-in aisles cannot be renamed."
                : "Enter a non-empty aisle name.";
          renameInput.focus();
          return;
        }
        this._haptic("light");
        this._editingAisleId = null;
        if (res.unchanged || !this._listDrawerOpen) {
          this._renderListDrawer();
        }
      };

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "action-btn";
      cancelBtn.dataset.role = "aisle-rename-cancel";
      cancelBtn.dataset.haptic = "light";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        cancelEdit();
      });

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "action-btn primary";
      saveBtn.dataset.role = "aisle-rename-save";
      saveBtn.textContent = "Save";
      saveBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        saveEdit();
      });

      renameInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          ev.stopPropagation();
          saveEdit();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          cancelEdit();
        }
      });

      btnRow.append(cancelBtn, saveBtn);
      editWrap.append(renameInput, errEl, btnRow);
      setTimeout(() => {
        try {
          renameInput.focus({ preventScroll: true });
          renameInput.select();
        } catch (_) {}
      }, 20);
      return editWrap;
    };

    const visibleWrap = document.createElement("div");
    visibleWrap.className = "aisle-manage-list";
    visibleWrap.dataset.role = "aisle-manage-list";

    const isEditingVisibleAisle = store.visible_aisles.some(
      (a) => a.id === this._editingAisleId && !this._isBuiltInAisle(a)
    );

    let dragState = null;

    const getDraggableRows = () =>
      Array.from(visibleWrap.querySelectorAll(".aisle-manage-row[data-aisle-index]"));

    const computeTargetIndex = (fromIdx, clientY, fallbackRowEl = null) => {
      const rows = getDraggableRows();
      if (rows.length === 0) return fromIdx;
      let effectiveClientY = Number(clientY);
      if ((!Number.isFinite(effectiveClientY) || effectiveClientY === 0) && fallbackRowEl) {
        const rRect = fallbackRowEl.getBoundingClientRect();
        effectiveClientY = rRect.top + rRect.height * 0.5;
      }
      if (!Number.isFinite(effectiveClientY)) return fromIdx;

      const wrapRect = visibleWrap.getBoundingClientRect();
      const relY = effectiveClientY - wrapRect.top;
      const fromRow = rows[fromIdx];
      if (!fromRow) return fromIdx;

      const fromMid = fromRow.offsetTop + fromRow.offsetHeight * 0.5;
      let nextIdx = fromIdx;
      if (relY > fromMid) {
        for (let i = fromIdx + 1; i < rows.length; i += 1) {
          const mid = rows[i].offsetTop + rows[i].offsetHeight * 0.5;
          if (relY >= mid) {
            nextIdx = i;
          }
        }
      } else if (relY < fromMid) {
        for (let i = fromIdx - 1; i >= 0; i -= 1) {
          const mid = rows[i].offsetTop + rows[i].offsetHeight * 0.5;
          if (relY <= mid) {
            nextIdx = i;
          }
        }
      }
      return nextIdx;
    };

    const applyLiveShifts = (fromIdx, targetIdx) => {
      const rows = getDraggableRows();
      const dragRow = rows[fromIdx];
      if (!dragRow) return;

      let gap = 6;
      if (rows.length > 1) {
        gap =
          fromIdx < rows.length - 1
            ? rows[fromIdx + 1].offsetTop - (dragRow.offsetTop + dragRow.offsetHeight)
            : dragRow.offsetTop - (rows[fromIdx - 1].offsetTop + rows[fromIdx - 1].offsetHeight);
        if (!Number.isFinite(gap) || gap < 0) gap = 6;
      }
      const shiftPx = dragRow.offsetHeight + gap;

      let slotDeltaY = 0;
      if (targetIdx > fromIdx && rows[targetIdx]) {
        slotDeltaY =
          rows[targetIdx].offsetTop +
          rows[targetIdx].offsetHeight -
          (dragRow.offsetTop + dragRow.offsetHeight);
      } else if (targetIdx < fromIdx && rows[targetIdx]) {
        slotDeltaY = rows[targetIdx].offsetTop - dragRow.offsetTop;
      }

      rows.forEach((r, i) => {
        if (i === fromIdx) {
          r.style.transform = slotDeltaY !== 0 ? `translateY(${slotDeltaY}px)` : "";
          r.dataset.dropSlot = String(targetIdx);
        } else if (targetIdx > fromIdx && i > fromIdx && i <= targetIdx) {
          r.style.transform = `translateY(${-shiftPx}px)`;
          r.dataset.shifted = "up";
        } else if (targetIdx < fromIdx && i >= targetIdx && i < fromIdx) {
          r.style.transform = `translateY(${shiftPx}px)`;
          r.dataset.shifted = "down";
        } else {
          r.style.transform = "";
          delete r.dataset.shifted;
        }
      });
    };

    const clearLiveShifts = () => {
      if (dragState?.rafId) {
        cancelAnimationFrame(dragState.rafId);
      }
      if (dragState?.cloneEl) {
        dragState.cloneEl.remove();
      }
      delete visibleWrap.dataset.dragging;
      for (const r of getDraggableRows()) {
        r.classList.remove("is-dragging");
        r.style.transform = "";
        delete r.dataset.shifted;
        delete r.dataset.dropSlot;
      }
      dragState = null;
    };

    const commitAisleMove = (fromIdx, targetIdx) => {
      clearLiveShifts();
      if (
        fromIdx < 0 ||
        targetIdx < 0 ||
        fromIdx >= store.visible_aisles.length ||
        targetIdx >= store.visible_aisles.length ||
        fromIdx === targetIdx
      ) {
        return;
      }
      const [moved] = store.visible_aisles.splice(fromIdx, 1);
      store.visible_aisles.splice(targetIdx, 0, moved);
      this._dispatchStoreMutation("reorder_aisles", {
        store_id: store.id,
        aisle_ids: store.visible_aisles.map((a) => a.id),
      });
      this._renderActiveView();
      if (!this._listDrawerOpen) {
        this._renderListDrawer();
      }
    };

    const autoScrollDrawerNearEdges = (clientY) => {
      if (!Number.isFinite(clientY) || clientY <= 0) return;
      const rect = body.getBoundingClientRect();
      const edge = 42;
      if (clientY < rect.top + edge && body.scrollTop > 0) {
        body.scrollTop = Math.max(0, body.scrollTop - 10);
      } else if (
        clientY > rect.bottom - edge &&
        body.scrollTop + body.clientHeight < body.scrollHeight
      ) {
        body.scrollTop = Math.min(body.scrollHeight - body.clientHeight, body.scrollTop + 10);
      }
    };

    const handleHtml5DragOver = (ev) => {
      if (!dragState || dragState.mode !== "html5") return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "move";
      }
      if (visibleWrap.dataset.dragging !== "true") {
        visibleWrap.dataset.dragging = "true";
        const rows = getDraggableRows();
        if (rows[dragState.fromIdx]) {
          rows[dragState.fromIdx].classList.add("is-dragging");
        }
      }
      autoScrollDrawerNearEdges(ev.clientY);
      const hoveredRow =
        ev.target && typeof ev.target.closest === "function"
          ? ev.target.closest(".aisle-manage-row[data-aisle-index]")
          : null;
      const nextIdx = computeTargetIndex(dragState.fromIdx, ev.clientY, hoveredRow);
      if (nextIdx !== dragState.targetIdx) {
        dragState.targetIdx = nextIdx;
        this._haptic("selection");
        applyLiveShifts(dragState.fromIdx, nextIdx);
      }
    };

    const handleHtml5Drop = (ev) => {
      if (!dragState || dragState.mode !== "html5") return;
      ev.preventDefault();
      ev.stopPropagation();
      const hoveredRow =
        ev.target && typeof ev.target.closest === "function"
          ? ev.target.closest(".aisle-manage-row[data-aisle-index]")
          : null;
      const finalIdx =
        Number.isFinite(ev.clientY) && ev.clientY > 0
          ? computeTargetIndex(dragState.fromIdx, ev.clientY, hoveredRow)
          : hoveredRow
            ? computeTargetIndex(dragState.fromIdx, 0, hoveredRow)
            : dragState.targetIdx;
      commitAisleMove(dragState.fromIdx, finalIdx);
    };

    aisleManagerSection.addEventListener("dragover", handleHtml5DragOver);
    aisleManagerSection.addEventListener("drop", handleHtml5Drop);

    store.visible_aisles.forEach((aisle, idx) => {
      const builtIn = this._isBuiltInAisle(aisle);

      if (!builtIn && this._editingAisleId === aisle.id) {
        visibleWrap.appendChild(buildInlineAisleEditor(aisle));
        return;
      }

      const row = document.createElement("div");
      row.className = "aisle-manage-row";
      row.dataset.aisleId = aisle.id;
      row.dataset.aisleIndex = String(idx);
      row.dataset.isDefault = String(builtIn);

      const left = document.createElement("div");
      left.className = "aisle-row-left";

      const handle = document.createElement("span");
      handle.className = "aisle-drag-handle";
      handle.dataset.role = "aisle-drag-handle";
      handle.title = "Drag to reorder";
      handle.setAttribute("aria-hidden", "true");
      handle.textContent = "\u2261";

      const nameSpan = document.createElement("span");
      nameSpan.className = "aisle-name-text";
      nameSpan.dataset.role = "aisle-name";
      nameSpan.textContent = aisle.name;

      left.append(handle, nameSpan);

      if (!isEditingVisibleAisle) {
        row.draggable = true;

        row.addEventListener("dragstart", (ev) => {
          if (
            ev.target &&
            typeof ev.target.closest === "function" &&
            ev.target.closest("button, input, select")
          ) {
            ev.preventDefault();
            return;
          }
          this._haptic("medium");
          const rafId =
            typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
              ? window.requestAnimationFrame(() => {
                  if (dragState && dragState.fromIdx === idx) {
                    visibleWrap.dataset.dragging = "true";
                    row.classList.add("is-dragging");
                  }
                })
              : null;
          dragState = {
            mode: "html5",
            fromIdx: idx,
            targetIdx: idx,
            rafId,
            cloneEl: null,
          };
          row.dataset.dropSlot = String(idx);
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "move";
            ev.dataTransfer.setData("text/plain", aisle.id);
          }
        });

        row.addEventListener("dragend", () => {
          if (dragState && dragState.mode === "html5") {
            clearLiveShifts();
          }
        });

        handle.addEventListener("pointerdown", (ev) => {
          if (ev.pointerType === "mouse") return;
          ev.preventDefault();
          ev.stopPropagation();
          this._haptic("medium");

          const wrapRect = visibleWrap.getBoundingClientRect();
          const rowRect = row.getBoundingClientRect();
          const grabOffsetY = ev.clientY - rowRect.top;

          const cloneEl = document.createElement("div");
          cloneEl.className = "aisle-floating-clone";
          cloneEl.textContent = `\u2261 ${aisle.name}`;
          cloneEl.style.height = `${rowRect.height}px`;
          cloneEl.style.top = `${ev.clientY - wrapRect.top - grabOffsetY}px`;
          visibleWrap.appendChild(cloneEl);

          visibleWrap.dataset.dragging = "true";
          row.classList.add("is-dragging");
          row.dataset.dropSlot = String(idx);

          dragState = {
            mode: "pointer",
            pointerId: ev.pointerId,
            fromIdx: idx,
            targetIdx: idx,
            grabOffsetY,
            cloneEl,
            rafId: null,
          };

          try {
            handle.setPointerCapture(ev.pointerId);
          } catch (_) {}
        });

        handle.addEventListener("pointermove", (ev) => {
          if (!dragState || dragState.mode !== "pointer" || dragState.pointerId !== ev.pointerId) {
            return;
          }
          ev.preventDefault();
          autoScrollDrawerNearEdges(ev.clientY);
          const wrapRect = visibleWrap.getBoundingClientRect();
          if (dragState.cloneEl) {
            dragState.cloneEl.style.top = `${ev.clientY - wrapRect.top - dragState.grabOffsetY}px`;
          }
          const probeClientY = ev.clientY - dragState.grabOffsetY + row.offsetHeight * 0.5;
          const nextIdx = computeTargetIndex(dragState.fromIdx, probeClientY, null);
          if (nextIdx !== dragState.targetIdx) {
            dragState.targetIdx = nextIdx;
            this._haptic("selection");
            applyLiveShifts(dragState.fromIdx, nextIdx);
          }
        });

        const finishPointerDrag = (ev, shouldCommit) => {
          if (!dragState || dragState.mode !== "pointer" || dragState.pointerId !== ev.pointerId) {
            return;
          }
          try {
            if (handle.hasPointerCapture?.(ev.pointerId)) {
              handle.releasePointerCapture(ev.pointerId);
            }
          } catch (_) {}
          if (shouldCommit) {
            commitAisleMove(dragState.fromIdx, dragState.targetIdx);
          } else {
            clearLiveShifts();
          }
        };

        handle.addEventListener("pointerup", (ev) => finishPointerDrag(ev, true));
        handle.addEventListener("pointercancel", (ev) => finishPointerDrag(ev, false));
      }

      const controls = document.createElement("div");
      controls.className = "reorder-controls";

      if (!builtIn) {
        const editAisleBtn = document.createElement("button");
        editAisleBtn.type = "button";
        editAisleBtn.className = "mini-step-btn";
        editAisleBtn.dataset.role = "edit-aisle-btn";
        editAisleBtn.dataset.haptic = "light";
        editAisleBtn.title = `Rename ${aisle.name}`;
        editAisleBtn.setAttribute("aria-label", `Edit ${aisle.name}`);
        editAisleBtn.textContent = "\u270e";
        editAisleBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._editingAisleId = aisle.id;
          this._renderListDrawer();
        });
        controls.appendChild(editAisleBtn);
      }

      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.className = "mini-step-btn";
      upBtn.disabled = idx === 0;
      upBtn.setAttribute("aria-label", `Move ${aisle.name} up`);
      upBtn.textContent = "\u2191";
      upBtn.addEventListener("click", () => {
        const [moved] = store.visible_aisles.splice(idx, 1);
        store.visible_aisles.splice(idx - 1, 0, moved);
        this._haptic("selection");
        this._dispatchStoreMutation("reorder_aisles", {
          store_id: store.id,
          aisle_ids: store.visible_aisles.map((a) => a.id),
        });
        this._renderActiveView();
        if (!this._listDrawerOpen) {
          this._renderListDrawer();
        }
      });

      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.className = "mini-step-btn";
      downBtn.disabled = idx === store.visible_aisles.length - 1;
      downBtn.setAttribute("aria-label", `Move ${aisle.name} down`);
      downBtn.textContent = "\u2193";
      downBtn.addEventListener("click", () => {
        const [moved] = store.visible_aisles.splice(idx, 1);
        store.visible_aisles.splice(idx + 1, 0, moved);
        this._haptic("selection");
        this._dispatchStoreMutation("reorder_aisles", {
          store_id: store.id,
          aisle_ids: store.visible_aisles.map((a) => a.id),
        });
        this._renderActiveView();
        if (!this._listDrawerOpen) {
          this._renderListDrawer();
        }
      });

      controls.append(upBtn, downBtn);

      if (aisle.id !== "uncategorized") {
        const hideBtn = document.createElement("button");
        hideBtn.type = "button";
        hideBtn.className = "mini-step-btn";
        hideBtn.dataset.haptic = "light";
        hideBtn.style.padding = "0 8px";
        hideBtn.textContent = "Hide";
        hideBtn.addEventListener("click", () => {
          const movedItems = this._hideAisleOnStore(store, aisle.id);
          if (!this._listDrawerOpen) {
            this._renderListDrawer();
          }
          if (movedItems > 0) {
            const b = body.querySelector(".inline-banner");
            if (b) {
              b.hidden = false;
              b.textContent = `Reassigned ${movedItems} item(s) to Uncategorized.`;
            }
          }
        });
        controls.appendChild(hideBtn);
      }

      row.append(left, controls);
      visibleWrap.appendChild(row);
    });
    aisleManagerSection.appendChild(visibleWrap);
    body.appendChild(aisleManagerSection);

    if (store.hidden_aisles.length > 0) {
      const details = document.createElement("details");
      details.open = true;
      const summary = document.createElement("summary");
      summary.className = "field-label";
      summary.dataset.haptic = "light";
      summary.style.cursor = "pointer";
      summary.textContent = `Hidden Aisles (${store.hidden_aisles.length})`;
      details.appendChild(summary);

      const hiddenList = document.createElement("div");
      hiddenList.className = "field-group";
      hiddenList.style.marginTop = "6px";

      for (const hAisle of store.hidden_aisles) {
        const hBuiltIn = this._isBuiltInAisle(hAisle);
        if (!hBuiltIn && this._editingAisleId === hAisle.id) {
          hiddenList.appendChild(buildInlineAisleEditor(hAisle));
          continue;
        }

        const hRow = document.createElement("div");
        hRow.className = "aisle-manage-row";
        hRow.dataset.aisleId = hAisle.id;
        hRow.dataset.isDefault = String(hBuiltIn);
        const hName = document.createElement("span");
        hName.className = "aisle-name-text";
        hName.dataset.role = "aisle-name";
        hName.textContent = hAisle.name;

        const hActions = document.createElement("div");
        hActions.className = "reorder-controls";

        if (!hBuiltIn) {
          const editHiddenBtn = document.createElement("button");
          editHiddenBtn.type = "button";
          editHiddenBtn.className = "mini-step-btn";
          editHiddenBtn.dataset.role = "edit-aisle-btn";
          editHiddenBtn.dataset.haptic = "light";
          editHiddenBtn.title = `Rename ${hAisle.name}`;
          editHiddenBtn.setAttribute("aria-label", `Edit ${hAisle.name}`);
          editHiddenBtn.textContent = "\u270e";
          editHiddenBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this._editingAisleId = hAisle.id;
            this._renderListDrawer();
          });
          hActions.appendChild(editHiddenBtn);
        }

        const restoreBtn = document.createElement("button");
        restoreBtn.type = "button";
        restoreBtn.className = "mini-step-btn";
        restoreBtn.dataset.haptic = "light";
        restoreBtn.style.padding = "0 8px";
        restoreBtn.textContent = "Restore";
        restoreBtn.addEventListener("click", () => {
          this._restoreAisleOnStore(store, hAisle.id);
          if (!this._listDrawerOpen) {
            this._renderListDrawer();
          }
        });
        hActions.appendChild(restoreBtn);

        if (!hBuiltIn) {
          const delAisleBtn = document.createElement("button");
          delAisleBtn.type = "button";
          delAisleBtn.className = "mini-step-btn";
          delAisleBtn.dataset.haptic = "heavy";
          delAisleBtn.style.cssText = "padding:0 8px;color:var(--al-danger);";
          delAisleBtn.textContent = "Delete";
          delAisleBtn.addEventListener("click", () => {
            this._deleteHiddenCustomAisle(store, hAisle.id);
            if (!this._listDrawerOpen) {
              this._renderListDrawer();
            }
          });
          hActions.appendChild(delAisleBtn);
        }

        hRow.append(hName, hActions);
        hiddenList.appendChild(hRow);
      }
      details.appendChild(hiddenList);
      body.appendChild(details);
    }

    let confirmDelete = false;
    const deleteStoreBtn = document.createElement("button");
    deleteStoreBtn.type = "button";
    deleteStoreBtn.className = "action-btn danger";
    deleteStoreBtn.textContent = "Delete Store List";
    deleteStoreBtn.addEventListener("click", () => {
      if (!confirmDelete) {
        confirmDelete = true;
        this._haptic("warning");
        deleteStoreBtn.textContent = "Tap Again to Permanently Delete";
        return;
      }
      this._haptic("heavy");
      const imgIds = store.items
        .map((it) => it.image?.image_id)
        .filter(Boolean);
      const deletedId = store.id;
      this._storeData.lists = this._storeData.lists.filter((s) => s.id !== deletedId);
      this._activeStoreId = null;
      this._toggleListDrawer(false);
      this._dispatchStoreMutation("delete_store", { store_id: deletedId });
      if (imgIds.length > 0) this._cleanupOrphanedImages(imgIds);
      this._renderActiveView();
    });
    body.appendChild(deleteStoreBtn);

    if (preservedDrawerScroll > 0) {
      body.scrollTop = preservedDrawerScroll;
    }
  }

  _renderHistoryManager() {
    const container = this.shadowRoot.querySelector('[data-role="history-manager"]');
    if (!container) return;
    container.innerHTML = "";

    const headingRow = document.createElement("div");
    headingRow.style.cssText =
      "display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;";

    const heading = document.createElement("span");
    heading.className = "section-heading";
    heading.textContent = "Manage Household History";

    const cap = Math.min(500, Math.max(50, Number(this._config.history_max_items) || 400));
    const countBadge = document.createElement("span");
    countBadge.className = "lookup-tag";
    countBadge.textContent = `${this._storeData.history.length} / ${cap}`;

    headingRow.append(heading, countBadge);
    container.appendChild(headingRow);

    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "text-field";
    searchInput.style.marginBottom = "8px";
    searchInput.placeholder = "Search saved household history...";
    searchInput.value = this._historySearchQuery;
    container.appendChild(searchInput);

    const listWrap = document.createElement("div");
    listWrap.className = "field-group";
    container.appendChild(listWrap);

    const renderList = () => {
      listWrap.innerHTML = "";
      const q = this._historySearchQuery.trim().toLowerCase();
      const filtered = this._storeData.history
        .slice()
        .sort((a, b) => b.last_used - a.last_used)
        .filter((h) => !q || h.name.toLowerCase().includes(q));

      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.style.cssText = "font-size:12.5px;color:var(--al-muted);padding:8px 0;";
        empty.textContent = "No matching history items.";
        listWrap.appendChild(empty);
        return;
      }

      for (const entry of filtered.slice(0, 30)) {
        if (this._editingHistoryKey === entry.key) {
          const editBox = document.createElement("div");
          editBox.className = "field-group";
          editBox.style.cssText =
            "padding:10px;border-radius:10px;border:1px solid var(--al-accent);background:var(--al-surface);";

          const nInput = document.createElement("input");
          nInput.type = "text";
          nInput.className = "text-field";
          nInput.value = entry.name;

          const qCtrl = this._buildQuantityControl({ value: entry.last_quantity || "1" });

          const aSelect = document.createElement("select");
          aSelect.className = "select-field";
          for (const dAisle of DEFAULT_AISLES) {
            const opt = document.createElement("option");
            opt.value = dAisle.id;
            opt.textContent = dAisle.name;
            if (dAisle.id === entry.default_aisle_id) opt.selected = true;
            aSelect.appendChild(opt);
          }
          aSelect.addEventListener("change", () => {
            this._haptic("selection");
          });

          const dInput = document.createElement("input");
          dInput.type = "text";
          dInput.className = "text-field";
          dInput.placeholder = "Default notes...";
          dInput.value = entry.last_description || "";

          const bRow = document.createElement("div");
          bRow.className = "btn-row";

          const cancelBtn = document.createElement("button");
          cancelBtn.type = "button";
          cancelBtn.className = "action-btn";
          cancelBtn.dataset.haptic = "light";
          cancelBtn.textContent = "Cancel";
          cancelBtn.addEventListener("click", () => {
            this._editingHistoryKey = null;
            renderList();
          });

          const saveBtn = document.createElement("button");
          saveBtn.type = "button";
          saveBtn.className = "action-btn primary";
          saveBtn.textContent = "Save";
          saveBtn.addEventListener("click", () => {
            if (this._isGlobalHistoryLocked()) return;
            const clean = nInput.value.trim();
            if (!clean) {
              this._haptic("warning");
              nInput.focus();
              return;
            }
            this._haptic("light");
            const origKey = entry.key;
            const nextKey = normalizeItemKey(clean);
            if (nextKey && nextKey !== origKey) {
              const mergedRaw = Array.isArray(entry.purchases)
                ? [...entry.purchases]
                : [];
              for (const other of this._storeData.history) {
                if (other !== entry && other.key === nextKey && Array.isArray(other.purchases)) {
                  mergedRaw.push(...other.purchases);
                }
              }
              const { purchases, lastPurchased } = normalizePurchaseEvents(
                mergedRaw,
                entry.last_purchased
              );
              entry.purchases = purchases;
              entry.last_purchased = lastPurchased;
              this._storeData.history = this._storeData.history.filter(
                (h) => h.key !== nextKey || h === entry
              );
            }
            entry.name = clean;
            entry.key = nextKey;
            entry.last_quantity = qCtrl.getValue();
            entry.default_aisle_id = aSelect.value;
            entry.last_description = dInput.value.trim();
            entry.last_used = Date.now();
            this._editingHistoryKey = null;
            this._dispatchStoreMutation("update_history", {
              original_key: origKey,
              name: entry.name,
              last_quantity: entry.last_quantity,
              default_aisle_id: entry.default_aisle_id,
              last_description: entry.last_description,
            });
            renderList();
          });

          bRow.append(cancelBtn, saveBtn);
          editBox.append(nInput, qCtrl.element, aSelect, dInput, bRow);
          listWrap.appendChild(editBox);
          continue;
        }

        const row = document.createElement("div");
        row.className = "history-manage-row";

        const info = document.createElement("div");
        info.style.cssText = "min-width:0;flex:1;";
        const nameEl = document.createElement("div");
        nameEl.style.cssText = "font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
        nameEl.textContent = entry.name;

        const aisleObj = DEFAULT_AISLES.find((a) => a.id === entry.default_aisle_id);
        const formattedLp = entry.last_purchased
          ? formatPurchaseDate(entry.last_purchased, this._hass)
          : null;
        const metaEl = document.createElement("div");
        metaEl.style.cssText = "font-size:11.5px;color:var(--al-muted);";
        metaEl.textContent = `${aisleObj ? aisleObj.name : "Uncategorized"} \u00b7 Qty ${entry.last_quantity || "1"}${formattedLp ? ` \u00b7 Last: ${formattedLp}` : ""}`;
        info.append(nameEl, metaEl);

        const actions = document.createElement("div");
        actions.className = "reorder-controls";

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "mini-step-btn";
        editBtn.dataset.haptic = "light";
        editBtn.textContent = "\u270e";
        editBtn.title = "Edit History Entry";
        editBtn.addEventListener("click", () => {
          if (this._isGlobalHistoryLocked()) return;
          this._editingHistoryKey = entry.key;
          renderList();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "mini-step-btn";
        delBtn.dataset.haptic = "heavy";
        delBtn.style.color = "var(--al-danger)";
        delBtn.textContent = "\u00d7";
        delBtn.title = "Delete History Entry";
        delBtn.addEventListener("click", () => {
          this._deleteHistoryEntry(entry.key, "global");
          countBadge.textContent = `${this._storeData.history.length} / ${cap}`;
          renderList();
        });

        actions.append(editBtn, delBtn);
        row.append(info, actions);
        listWrap.appendChild(row);
      }
    };

    searchInput.addEventListener("input", () => {
      this._historySearchQuery = searchInput.value;
      renderList();
    });

    renderList();
  }
}

/* -------------------------------------------------------------------------- */
/* Custom Element & Home Assistant Card Picker Registration                   */
/* -------------------------------------------------------------------------- */

if (!customElements.get(EDITOR_TAG)) {
  customElements.define(EDITOR_TAG, AisleFlowEditor);
}

if (!customElements.get(CARD_TAG)) {
  customElements.define(CARD_TAG, AisleFlowCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === CARD_TAG)) {
  window.customCards.push({
    type: CARD_TAG,
    name: CARD_TITLE,
    description: CARD_DESCRIPTION,
    preview: true,
  });
}

if (typeof window !== "undefined") {
  window.__forgeHaLoggedCards = window.__forgeHaLoggedCards || new Set();
  if (!window.__forgeHaLoggedCards.has(CARD_TAG)) {
    window.__forgeHaLoggedCards.add(CARD_TAG);
    console.info(
      `%c ${CARD_TITLE} %c v${CARD_VERSION} `,
      "background:#03a9f4;color:#ffffff;font-weight:700;padding:2px 6px;border-radius:4px 0 0 4px;",
      "background:#212121;color:#ffffff;font-weight:600;padding:2px 6px;border-radius:0 4px 4px 0;"
    );
  }
}
