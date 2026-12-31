/*!
 * Aisle Flow History (aisle-flow-history)
 * @version 2.0.7
 * @author neural-tinker
 * @license MIT
 * Copyright (c) 2026 neural-tinker
 * Bundled Lovelace card module for Home Assistant custom integration (HACS & HA Marketplace).
 */

const CARD_TAG = "aisle-flow-history";
const EDITOR_TAG = `${CARD_TAG}-editor`;
const CARD_TITLE = "Aisle Flow History";
const CARD_VERSION = "2.0.7";
const CARD_DESCRIPTION =
  "Interactive household grocery purchase history bar graph with date range, store & shopper filters, and toggleable item rows.";
const CARD_PREFIX = "aisle_flow_history";
const STORAGE_PREFIX = "aisle_flow_history";
const SESSION_LAST_UID_KEY = "aisle_flow_last_uid";
const USER_PREFS_KEY = "aisle_flow_user_prefs";
const USER_STATE_CACHE_PREFIX = "aisle_flow_state_cache";
const SANDBOX_STORE_KEY = "aisle_flow_sandbox_store";
const SYNC_CHANNEL_NAME = "aisle_flow_live_sync";
const ASSET_BASE_URL = "/aisle_flow_static/assets";
const SAVE_DEBOUNCE_MS = 500;
const DAY_MS = 86400000;
const MAX_PURCHASE_EVENTS_PER_ITEM = 250;
const HISTORY_FRAMING_KEYS = Object.freeze([
  "title",
  "show_header",
  "haptics",
  "height_mode",
  "card_height",
  "compact_density",
  "default_range",
  "default_chart_mode",
  "max_bars",
]);

const INLINE_ASSETS = Object.freeze({});

const DEFAULT_AISLE_LABELS = Object.freeze({
  produce: "Produce",
  bakery: "Bakery",
  "meat-seafood": "Meat & Seafood",
  deli: "Deli",
  "dairy-eggs": "Dairy & Eggs",
  frozen: "Frozen",
  pantry: "Pantry",
  beverages: "Beverages",
  snacks: "Snacks",
  household: "Household",
  "personal-care": "Personal Care",
  uncategorized: "Uncategorized",
});

const RANGE_OPTIONS = Object.freeze([
  { value: "week", label: "Week", days: 7 },
  { value: "month", label: "Month", days: 30 },
  { value: "quarter", label: "Quarter", days: 90 },
  { value: "year", label: "Year", days: 365 },
  { value: "custom", label: "Custom", days: null },
]);

const DEFAULT_CONFIG = Object.freeze({
  type: `custom:${CARD_TAG}`,
  card_id: null,
  title: "Purchase History",
  show_header: true,
  haptics: true,
  height_mode: "auto",
  card_height: 540,
  compact_density: false,
  default_range: "month",
  default_chart_mode: "by_item",
  max_bars: 15,
});

const EDITOR_SCHEMA = Object.freeze([
  {
    key: "title",
    label: "Card Title",
    type: "text",
    placeholder: "Purchase History",
  },
  {
    key: "show_header",
    label: "Show Header Title",
    type: "boolean",
  },
  {
    key: "haptics",
    label: "Haptic Feedback",
    type: "boolean",
  },
  {
    key: "default_range",
    label: "Default Time Range",
    type: "select",
    options: [
      { value: "week", label: "Past Week (7 days)" },
      { value: "month", label: "Past Month (30 days)" },
      { value: "quarter", label: "Past Quarter (90 days)" },
      { value: "year", label: "Past Year (365 days)" },
      { value: "custom", label: "Custom Date Range" },
    ],
  },
  {
    key: "default_chart_mode",
    label: "Default Graph View",
    type: "select",
    options: [
      { value: "by_item", label: "By Item (Purchase Count)" },
      { value: "over_time", label: "Over Time (Bucketed Timeline)" },
    ],
  },
  {
    key: "max_bars",
    label: "Max Bars (By Item View)",
    type: "range",
    min: 5,
    max: 50,
    step: 5,
    unit: " items",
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
    min: 320,
    max: 900,
    step: 20,
    unit: "px",
  },
  {
    key: "compact_density",
    label: "Compact Item Rows",
    type: "boolean",
  },
]);

/* -------------------------------------------------------------------------- */
/* Home Assistant Companion App Haptics Bridge (Single-File, No Audio)        */
/* -------------------------------------------------------------------------- */

const VALID_HAPTIC_TYPES = Object.freeze(
  new Set([
    "success",
    "warning",
    "failure",
    "light",
    "medium",
    "heavy",
    "selection",
  ])
);
const HAPTIC_SELECTION_THROTTLE_MS = 50;
const HAPTIC_PENDING_DEFAULT_TTL_MS = 8000;

function isHapticTargetDisabled(el) {
  let node = el;
  while (node && (node instanceof HTMLElement || node instanceof SVGElement)) {
    if (
      node.hasAttribute("disabled") ||
      node.getAttribute("aria-disabled") === "true"
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

function dispatchCompanionHaptic(host, type = "light") {
  if (!VALID_HAPTIC_TYPES.has(type)) return false;
  if (host?._config?.haptics === false) return false;
  if (host?._pickerPreviewMode) return false;
  if (typeof document !== "undefined" && document.hidden) return false;
  if (typeof window === "undefined") return false;
  if (type === "selection") {
    const now =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - (host._lastSelectionHaptic || 0) < HAPTIC_SELECTION_THROTTLE_MS) {
      return false;
    }
    host._lastSelectionHaptic = now;
  }
  window.dispatchEvent(new CustomEvent("haptic", { detail: type }));
  return true;
}

function deepClone(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fallback for non-cloneable proxies
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function generateEntityId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeItemKey(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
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
      return clean
        ? new URL(`assets/${clean}`, moduleDir).href
        : new URL("assets", moduleDir).href;
    }
  } catch (_) {
    // Ignore invalid module URLs
  }

  const canonicalPath = clean ? `${ASSET_BASE_URL}/${clean}` : ASSET_BASE_URL;
  if (typeof hass?.hassUrl === "function") {
    try {
      return hass.hassUrl(canonicalPath);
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
    if (typeof import.meta !== "undefined" && /^https?:/i.test(import.meta.url || "")) {
      return new URL(canonicalPath, import.meta.url).href;
    }
  } catch (_) {
    // Ignore blob URLs
  }
  return canonicalPath;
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

function formatShortBucketDate(ts, mode, hass = null) {
  const dt = new Date(ts);
  const locale =
    (typeof hass?.locale?.language === "string" && hass.locale.language.trim()) ||
    (typeof navigator !== "undefined" && navigator.language) ||
    "en-US";
  try {
    if (mode === "month") {
      return new Intl.DateTimeFormat(locale, {
        month: "short",
        year: "2-digit",
      }).format(dt);
    }
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
    }).format(dt);
  } catch (_) {
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
  }
}

function toLocalDateInputValue(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseLocalDateInputBounds(startStr, endStr) {
  const now = Date.now();
  const parseParts = (raw) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw || "").trim());
    if (!m) return null;
    return {
      y: Number(m[1]),
      mo: Number(m[2]) - 1,
      d: Number(m[3]),
    };
  };
  const s = parseParts(startStr);
  const e = parseParts(endStr);
  let startMs = s
    ? new Date(s.y, s.mo, s.d, 0, 0, 0, 0).getTime()
    : now - 29 * DAY_MS;
  let endMs = e
    ? new Date(e.y, e.mo, e.d, 23, 59, 59, 999).getTime()
    : now;
  if (startMs > endMs) {
    const tmp = startMs;
    startMs = new Date(new Date(endMs).getFullYear(), new Date(endMs).getMonth(), new Date(endMs).getDate(), 0, 0, 0, 0).getTime();
    endMs = new Date(new Date(tmp).getFullYear(), new Date(tmp).getMonth(), new Date(tmp).getDate(), 23, 59, 59, 999).getTime();
  }
  return { startMs, endMs };
}

function getEventShopperKey(ev) {
  if (!ev || typeof ev !== "object") return null;
  if (ev.user_id) return `uid:${ev.user_id}`;
  if (ev.user_name) return `name:${ev.user_name}`;
  return null;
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

function createStarterFallbackState() {
  const now = Date.now();
  return {
    lists: [
      { id: "store_trader_joes", name: "Trader Joe's" },
      { id: "store_costco", name: "Costco Wholesale" },
      { id: "store_farmers_mkt", name: "Farmers Market" },
    ],
    history: [
      {
        key: "avocados",
        name: "Avocados",
        default_aisle_id: "produce",
        last_purchased: now - DAY_MS * 1,
        purchases: [
          { checkout_id: "seed_chk_1", ts: now - DAY_MS * 19, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_2", ts: now - DAY_MS * 9, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_3", ts: now - DAY_MS * 1, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "oat milk",
        name: "Oat Milk",
        default_aisle_id: "dairy-eggs",
        last_purchased: now - DAY_MS * 2,
        purchases: [
          { checkout_id: "seed_chk_4", ts: now - DAY_MS * 14, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_5", ts: now - DAY_MS * 2, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "sourdough bread",
        name: "Sourdough Bread",
        default_aisle_id: "bakery",
        last_purchased: now - DAY_MS * 3,
        purchases: [
          { checkout_id: "seed_chk_6", ts: now - DAY_MS * 16, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "1", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_7", ts: now - DAY_MS * 3, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "1", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "coffee beans",
        name: "Coffee Beans",
        default_aisle_id: "beverages",
        last_purchased: now - DAY_MS * 5,
        purchases: [
          { checkout_id: "seed_chk_8", ts: now - DAY_MS * 5, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "1", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "sparkling water",
        name: "Sparkling Water",
        default_aisle_id: "beverages",
        last_purchased: now - DAY_MS * 6,
        purchases: [
          { checkout_id: "seed_chk_9", ts: now - DAY_MS * 21, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_chk_10", ts: now - DAY_MS * 6, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "2", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "boneless chicken thighs",
        name: "Boneless Chicken Thighs",
        default_aisle_id: "meat-seafood",
        last_purchased: now - DAY_MS * 8,
        purchases: [
          { checkout_id: "seed_chk_11", ts: now - DAY_MS * 8, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "1.5 lb", user_id: "local_user", user_name: "Household" },
        ],
      },
    ],
  };
}

function normalizeHistoryState(raw) {
  if (!raw || typeof raw !== "object") {
    return { lists: [], history: [] };
  }
  const lists = Array.isArray(raw.lists)
    ? raw.lists
        .filter((s) => s && s.id)
        .map((s) => ({
          id: String(s.id),
          name: String(s.name || "Store").trim() || "Store",
        }))
    : [];
  const history = Array.isArray(raw.history)
    ? raw.history
        .filter((h) => h && typeof h.name === "string" && h.name.trim().length > 0)
        .map((h) => {
          const cleanName = h.name.trim();
          const { purchases, lastPurchased } = normalizePurchaseEvents(
            h.purchases,
            h.last_purchased
          );
          return {
            key: normalizeItemKey(h.key || cleanName),
            name: cleanName,
            default_aisle_id: String(h.default_aisle_id || "uncategorized"),
            last_purchased: lastPurchased,
            purchases,
          };
        })
    : [];
  return { lists, history };
}

function getStorageKey(cardId) {
  return `${STORAGE_PREFIX}_${cardId || "default"}`;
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
    // Ignore storage quota limits
  }
}

function clearLocalConfigOverride(cardId) {
  try {
    window.localStorage.removeItem(getStorageKey(cardId));
  } catch (_) {
    // Ignore storage errors
  }
}

function readLocalUserPrefs(userId) {
  try {
    const raw = window.localStorage.getItem(`${USER_PREFS_KEY}_${userId || "local_user"}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeLocalUserPrefs(userId, prefs) {
  try {
    window.localStorage.setItem(
      `${USER_PREFS_KEY}_${userId || "local_user"}`,
      JSON.stringify(prefs)
    );
  } catch (_) {
    // Ignore storage errors
  }
}

function readCachedUserState(userId) {
  if (!userId) return null;
  try {
    const raw = window.localStorage.getItem(`${USER_STATE_CACHE_PREFIX}_${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const storeData = parsed?.storeData || parsed?.store_data || null;
    if (!storeData) return null;
    return {
      storeData,
      globalSettings:
        parsed?.globalSettings && typeof parsed.globalSettings === "object"
          ? parsed.globalSettings
          : null,
      cardSettings:
        parsed?.cardSettings && typeof parsed.cardSettings === "object"
          ? parsed.cardSettings
          : null,
    };
  } catch (_) {
    return null;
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

function readSessionLastUserId() {
  try {
    return window.sessionStorage.getItem(SESSION_LAST_UID_KEY) || null;
  } catch (_) {
    return null;
  }
}

function sanitizeCardConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const validRanges = new Set(RANGE_OPTIONS.map((r) => r.value));
  const defaultRange = validRanges.has(src.default_range)
    ? src.default_range
    : DEFAULT_CONFIG.default_range;
  const defaultChartMode =
    src.default_chart_mode === "over_time" ? "over_time" : "by_item";
  const heightMode = ["auto", "fullscreen", "fixed"].includes(src.height_mode)
    ? src.height_mode
    : "auto";
  const rawHeight = Number(src.card_height);
  const cardHeight = Number.isFinite(rawHeight)
    ? Math.min(900, Math.max(320, Math.round(rawHeight)))
    : DEFAULT_CONFIG.card_height;
  const rawMaxBars = Number(src.max_bars);
  const maxBars = Number.isFinite(rawMaxBars)
    ? Math.min(50, Math.max(5, Math.round(rawMaxBars)))
    : DEFAULT_CONFIG.max_bars;
  const out = {
    type: `custom:${CARD_TAG}`,
    card_id: src.card_id || null,
    title:
      typeof src.title === "string" ? src.title : DEFAULT_CONFIG.title,
    show_header:
      src.show_header !== undefined
        ? Boolean(src.show_header)
        : DEFAULT_CONFIG.show_header,
    haptics:
      src.haptics !== undefined ? Boolean(src.haptics) : DEFAULT_CONFIG.haptics,
    height_mode: heightMode,
    card_height: cardHeight,
    compact_density: Boolean(src.compact_density),
    default_range: defaultRange,
    default_chart_mode: defaultChartMode,
    max_bars: maxBars,
  };
  const crev = Number(src.config_rev || 0);
  if (crev > 0) {
    out.config_rev = Math.trunc(crev);
  }
  return out;
}

function extractHistoryFramingSettings(cfg) {
  const clean = sanitizeCardConfig(cfg);
  const out = {};
  for (const k of HISTORY_FRAMING_KEYS) {
    out[k] = clean[k];
  }
  return out;
}

function extractHistoryBaseConfig(rawCfg) {
  const src = rawCfg && typeof rawCfg === "object" ? rawCfg : {};
  const out = {};
  for (const k of HISTORY_FRAMING_KEYS) {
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

function mergeHistoryCardSettings(rawLovelaceCfg, serverEntry) {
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
  for (const k of HISTORY_FRAMING_KEYS) {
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

/* -------------------------------------------------------------------------- */
/* Shared Visual Settings Editor (`aisle-flow-history-editor`)                */
/* -------------------------------------------------------------------------- */

const EDITOR_STYLES = `
  :host {
    display: block;
    box-sizing: border-box;
    color: var(--primary-text-color, #212121);
    font-family: var(--paper-font-body1_-_font-family, inherit);
  }
  :host([data-pinkify="true"]) {
    --primary-color: #ec4899;
    --text-primary-color: #ffffff;
    --primary-text-color: #4a1533;
    --secondary-text-color: #8a3b64;
    --card-background-color: #fff7fb;
    --secondary-background-color: #fce7f3;
    --divider-color: rgba(236, 72, 153, 0.25);
  }
  .editor-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .editor-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .editor-row.toggle-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.03));
  }
  .editor-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .editor-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--primary-text-color, #212121);
  }
  .value-badge {
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--secondary-background-color, rgba(3, 169, 244, 0.12));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--primary-color, #03a9f4);
  }
  input[type="text"],
  select {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.18));
    background: var(--card-background-color, var(--ha-card-background, #ffffff));
    color: var(--primary-text-color, #212121);
    font-size: 13.5px;
    font-family: inherit;
  }
  input[type="range"] {
    width: 100%;
    accent-color: var(--primary-color, #03a9f4);
    cursor: pointer;
  }
  input[type="checkbox"] {
    width: 18px;
    height: 18px;
    accent-color: var(--primary-color, #03a9f4);
    cursor: pointer;
  }
  .reset-btn {
    margin-top: 4px;
    padding: 9px 12px;
    border-radius: 9px;
    border: 1px solid var(--error-color, #db4437);
    background: transparent;
    color: var(--error-color, #db4437);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }
  .reset-btn:hover {
    background: color-mix(in srgb, var(--error-color, #db4437) 10%, transparent);
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
`;

class AisleFlowHistoryEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._rawIncomingConfig = {};
    this._hass = null;
    this._lovelace = null;
    this._domBuilt = false;
    this._hydratedBackendCardId = null;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
  }

  set hass(hass) {
    this._hass = hass;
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

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        const el = path.find(
          (n) =>
            (n instanceof HTMLElement || n instanceof SVGElement) &&
            (n.dataset?.haptic || n.getAttribute?.("data-haptic"))
        );
        const type = el?.dataset?.haptic || el?.getAttribute?.("data-haptic");
        if (!el || !type || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(type);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    return dispatchCompanionHaptic(this, type);
  }

  connectedCallback() {
    if (!this._domBuilt) {
      this._buildDom();
    }
    this._syncControlValues();
    this._hydrateFromBackendIfNeeded();
  }

  setConfig(config) {
    const cloned = deepClone(config || {});
    this._rawIncomingConfig = deepClone(cloned);
    const cardId = cloned.card_id || this._config?.card_id || null;
    this._config = {
      ...sanitizeCardConfig({
        ...deepClone(DEFAULT_CONFIG),
        ...cloned,
      }),
      card_id: cardId,
    };
    if (!this._domBuilt) {
      this._buildDom();
    }
    this._syncControlValues();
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
      const framingOverlay = mergeHistoryCardSettings(
        this._rawIncomingConfig,
        state.card_settings?.[slotKey]
      );
      if (Object.keys(framingOverlay).length > 0) {
        this._config = sanitizeCardConfig({
          ...this._config,
          ...framingOverlay,
          card_id: this._config.card_id,
        });
        this._syncControlValues();
      }
    } catch (_) {
      // Standalone mode or integration not yet loaded
    }
  }

  _buildDom() {
    this._domBuilt = true;
    const styleEl = document.createElement("style");
    styleEl.textContent = EDITOR_STYLES;

    const form = document.createElement("div");
    form.className = "editor-form";

    for (const field of EDITOR_SCHEMA) {
      if (field.type === "boolean") {
        const row = document.createElement("label");
        row.className = "editor-row toggle-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const input = document.createElement("input");
        input.type = "checkbox";
        input.dataset.key = field.key;
        if (field.key !== "haptics") {
          input.dataset.haptic = "light";
        }
        input.addEventListener("change", () => {
          this._emitChange({ [field.key]: input.checked });
          if (field.key === "haptics" && input.checked) {
            this._haptic("light");
          }
        });
        row.append(lbl, input);
        form.appendChild(row);
      } else if (field.type === "range") {
        const row = document.createElement("div");
        row.className = "editor-row";
        const top = document.createElement("div");
        top.className = "editor-label-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const badge = document.createElement("span");
        badge.className = "value-badge";
        badge.dataset.badgeFor = field.key;
        top.append(lbl, badge);

        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = String(field.min);
        slider.max = String(field.max);
        slider.step = String(field.step || 1);
        slider.dataset.key = field.key;
        const onRangeInput = () => {
          const val = Number(slider.value);
          badge.textContent = `${val}${field.unit || ""}`;
          if (String(val) !== slider.dataset.lastStepVal) {
            slider.dataset.lastStepVal = String(val);
            this._haptic("selection");
          }
          this._emitChange({ [field.key]: val });
        };
        slider.addEventListener("input", onRangeInput);
        slider.addEventListener("change", onRangeInput);
        row.append(top, slider);
        form.appendChild(row);
      } else if (field.type === "select") {
        const row = document.createElement("div");
        row.className = "editor-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const select = document.createElement("select");
        select.dataset.key = field.key;
        for (const optDef of field.options) {
          const opt = document.createElement("option");
          opt.value = optDef.value;
          opt.textContent = optDef.label;
          select.appendChild(opt);
        }
        select.addEventListener("change", () => {
          this._haptic("selection");
          this._emitChange({ [field.key]: select.value });
        });
        row.append(lbl, select);
        form.appendChild(row);
      } else {
        const row = document.createElement("div");
        row.className = "editor-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const input = document.createElement("input");
        input.type = "text";
        input.placeholder = field.placeholder || "";
        input.dataset.key = field.key;
        const onTextChange = () => {
          this._emitChange({ [field.key]: input.value });
        };
        input.addEventListener("input", onTextChange);
        input.addEventListener("change", onTextChange);
        row.append(lbl, input);
        form.appendChild(row);
      }
    }

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "reset-btn";
    resetBtn.dataset.role = "reset-defaults";
    resetBtn.dataset.haptic = "heavy";
    resetBtn.textContent = "Reset to Defaults";
    resetBtn.addEventListener("click", () => {
      const preservedId = this._config?.card_id || null;
      const resetCfg = {
        ...deepClone(DEFAULT_CONFIG),
        card_id: preservedId,
        ...(this.dataset?.liveDrawer !== "true" ? { config_rev: Date.now() } : {}),
      };
      if (preservedId) {
        clearLocalConfigOverride(preservedId);
      }
      this._config = resetCfg;
      this._syncControlValues();
      this.dispatchEvent(
        new CustomEvent("config-changed", {
          detail: { config: deepClone(resetCfg) },
          bubbles: true,
          composed: true,
        })
      );
    });
    form.appendChild(resetBtn);

    this.shadowRoot.innerHTML = "";
    this.shadowRoot.append(styleEl, form);
    this._initHaptics();
  }

  _syncControlValues() {
    if (!this._domBuilt || !this.shadowRoot) return;
    for (const field of EDITOR_SCHEMA) {
      const el = this.shadowRoot.querySelector(`[data-key="${field.key}"]`);
      if (!el) continue;
      const val = this._config[field.key];
      if (field.type === "boolean") {
        el.checked = Boolean(val);
      } else if (field.type === "range") {
        if (this.shadowRoot.activeElement !== el) {
          el.value = String(val);
          el.dataset.lastStepVal = String(val ?? "");
        }
        const badge = this.shadowRoot.querySelector(`[data-badge-for="${field.key}"]`);
        if (badge) {
          badge.textContent = `${val}${field.unit || ""}`;
        }
      } else if (field.type === "select") {
        if (this.shadowRoot.activeElement !== el) {
          el.value = String(val);
        }
      } else if (this.shadowRoot.activeElement !== el) {
        el.value = String(val ?? "");
      }
    }
  }

  _emitChange(patch) {
    const updatedConfig = sanitizeCardConfig({
      ...this._config,
      ...patch,
      card_id: this._config?.card_id || null,
      ...(this.dataset?.liveDrawer !== "true" ? { config_rev: Date.now() } : {}),
    });
    this._config = updatedConfig;
    if (updatedConfig.card_id) {
      clearLocalConfigOverride(updatedConfig.card_id);
    }
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: deepClone(updatedConfig) },
        bubbles: true,
        composed: true,
      })
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Main Custom Card (`aisle-flow-history`)                                    */
/* -------------------------------------------------------------------------- */

const CARD_STYLES = `
  :host {
    display: block;
    box-sizing: border-box;
    --afh-accent: var(--primary-color, #03a9f4);
    --afh-on-accent: var(--text-primary-color, #ffffff);
    --afh-bg: var(--ha-card-background, var(--card-background-color, #ffffff));
    --afh-surface: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    --afh-text: var(--primary-text-color, #212121);
    --afh-muted: var(--secondary-text-color, #727272);
    --afh-disabled: var(--disabled-text-color, #bdbdbd);
    --afh-border: var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.12)));
    --afh-icon: var(--state-icon-color, #44739e);
    color: var(--afh-text);
  }
  :host([data-pinkify="true"]) {
    color-scheme: light;
    --primary-color: #ec4899;
    --text-primary-color: #ffffff;
    --afh-accent: #ec4899;
    --afh-on-accent: #ffffff;
    --afh-bg: #fff7fb;
    --afh-surface: #fce7f3;
    --afh-text: #4a1533;
    --afh-muted: #8a3b64;
    --afh-border: rgba(236, 72, 153, 0.24);
    --afh-icon: #db2777;
  }
  ha-card {
    position: relative;
    overflow: hidden;
    background: var(--afh-bg);
    color: var(--afh-text);
    border-radius: var(--ha-card-border-radius, 12px);
    border: 1px solid var(--afh-border);
    box-sizing: border-box;
  }
  :host([data-pinkify="true"]) ha-card {
    background: linear-gradient(160deg, #fff5f9 0%, #fff8fc 52%, #faf0ff 100%);
  }
  :host([data-fullscreen="true"]) ha-card {
    border-radius: 0;
    border: none;
  }
  .viewport {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: var(--afh-card-height, 540px);
    box-sizing: border-box;
    overflow: hidden;
  }
  :host([data-fullscreen="true"]) .viewport {
    height: calc(100vh - var(--header-height, 0px));
    height: calc(100dvh - var(--header-height, 0px));
  }

  /* Zero-Lag Card Picker Static Preview */
  .picker-preview {
    display: none;
    height: 180px;
    padding: 14px 16px;
    box-sizing: border-box;
    flex-direction: column;
    justify-content: space-between;
    gap: 10px;
    background: var(--afh-bg);
  }
  :host([data-picker-preview="true"]) .picker-preview {
    display: flex;
  }
  :host([data-picker-preview="true"]) .viewport,
  :host([data-picker-preview="true"]) .drawer-backdrop,
  :host([data-picker-preview="true"]) .settings-drawer {
    display: none !important;
  }
  .picker-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .picker-title {
    font-size: 14px;
    font-weight: 700;
    color: var(--afh-text);
  }
  .picker-pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--afh-surface);
    background: color-mix(in srgb, var(--afh-accent) 14%, transparent);
    color: var(--afh-accent);
  }
  .picker-bars {
    display: flex;
    align-items: flex-end;
    gap: 10px;
    height: 68px;
    padding: 6px 8px 0;
    border-bottom: 1px solid var(--afh-border);
  }
  .picker-bar {
    flex: 1;
    border-radius: 5px 5px 0 0;
    background: var(--afh-accent);
    opacity: 0.88;
  }
  .picker-rows {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 11.5px;
    color: var(--afh-muted);
  }
  .picker-check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .picker-check-box {
    width: 13px;
    height: 13px;
    border-radius: 3px;
    background: var(--afh-accent);
    color: var(--afh-on-accent);
    font-size: 10px;
    line-height: 13px;
    text-align: center;
    font-weight: 700;
  }

  /* Header & Controls */
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px 8px;
    border-bottom: 1px solid var(--afh-border);
    flex-shrink: 0;
  }
  .topbar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .topbar-icon {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: var(--afh-surface);
    background: color-mix(in srgb, var(--afh-accent) 14%, transparent);
    color: var(--afh-accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .topbar-icon ha-icon {
    --mdc-icon-size: 18px;
  }
  .topbar-title {
    font-size: 16px;
    font-weight: 700;
    color: var(--afh-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .mode-toggle {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border-radius: 9px;
    border: 1px solid var(--afh-border);
    background: var(--afh-surface);
  }
  .mode-btn {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--afh-muted);
    font-size: 11.5px;
    font-weight: 600;
    padding: 4px 8px;
    border-radius: 7px;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
    white-space: nowrap;
  }
  .mode-btn[data-active="true"] {
    background: var(--afh-accent);
    color: var(--afh-on-accent);
  }
  .settings-gear-btn {
    appearance: none;
    width: 34px;
    height: 34px;
    border-radius: 9px;
    border: 1px solid var(--afh-border);
    background: var(--afh-surface);
    color: var(--afh-icon);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    opacity: 0.82;
    transition: opacity 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }
  .settings-gear-btn:hover,
  .settings-gear-btn:focus-visible {
    opacity: 1;
    border-color: var(--afh-accent);
    color: var(--afh-accent);
  }

  .controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--afh-border);
    background: var(--afh-surface);
    background: color-mix(in srgb, var(--afh-surface) 60%, transparent);
    flex-shrink: 0;
  }
  .range-pills {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .range-pill {
    appearance: none;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-muted);
    font-size: 12px;
    font-weight: 600;
    padding: 4px 9px;
    border-radius: 999px;
    cursor: pointer;
    transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
  }
  .range-pill:hover {
    border-color: var(--afh-accent);
    color: var(--afh-text);
  }
  .range-pill[data-active="true"] {
    border-color: var(--afh-accent);
    background: var(--afh-accent);
    color: var(--afh-on-accent);
  }
  .filter-selects {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .store-select {
    padding: 4px 8px;
    border-radius: 8px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-text);
    font-size: 12px;
    font-weight: 500;
    max-width: 155px;
  }
  .custom-dates-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--afh-border);
    background: var(--afh-surface);
    font-size: 12px;
    color: var(--afh-muted);
    flex-shrink: 0;
  }
  .custom-dates-row[hidden] {
    display: none !important;
  }
  .date-field-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 600;
  }
  .date-input {
    padding: 4px 7px;
    border-radius: 7px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-text);
    font-size: 12px;
    font-family: inherit;
  }

  /* Scrollable Content Area */
  .content-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    box-sizing: border-box;
  }
  .kpi-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--afh-muted);
  }
  .kpi-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .kpi-badge {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--afh-surface);
    color: var(--afh-text);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .kpi-badge.accent {
    background: color-mix(in srgb, var(--afh-accent) 14%, transparent);
    color: var(--afh-accent);
  }

  /* Graph Frame */
  .graph-frame {
    border: 1px solid var(--afh-border);
    border-radius: 12px;
    background: var(--afh-surface);
    background: color-mix(in srgb, var(--afh-surface) 45%, var(--afh-bg));
    padding: 10px 10px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }
  .graph-scroll-x {
    width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .chart-svg {
    display: block;
    width: 100%;
    height: 196px;
    overflow: visible;
  }
  .bar-group {
    cursor: pointer;
  }
  .bar-rect {
    fill: var(--afh-accent);
    transition: opacity 0.14s ease;
  }
  .bar-group:hover .bar-rect,
  .bar-group[data-selected="true"] .bar-rect {
    opacity: 0.82;
  }
  .chart-detail-line {
    min-height: 18px;
    font-size: 11.5px;
    color: var(--afh-muted);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 2px;
  }
  .chart-empty {
    height: 150px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    color: var(--afh-muted);
    font-size: 13px;
    padding: 0 16px;
  }

  /* Read-Only Filterable Items Section */
  .items-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .items-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .items-heading {
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--afh-accent);
  }
  .bulk-btns {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .mini-link-btn {
    appearance: none;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-muted);
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 6px;
    cursor: pointer;
  }
  .mini-link-btn:hover {
    border-color: var(--afh-accent);
    color: var(--afh-accent);
  }
  .items-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .history-item-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    cursor: pointer;
    user-select: none;
    transition: border-color 0.14s ease, opacity 0.14s ease, background-color 0.14s ease;
    min-height: 44px;
    box-sizing: border-box;
  }
  :host([data-compact="true"]) .history-item-row {
    padding: 5px 10px;
    min-height: 38px;
  }
  .history-item-row:hover {
    border-color: var(--afh-accent);
  }
  .history-item-row[data-included="false"] {
    opacity: 0.56;
    background: var(--afh-surface);
  }
  .item-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }
  .item-checkbox {
    width: 18px;
    height: 18px;
    accent-color: var(--afh-accent);
    cursor: pointer;
    flex-shrink: 0;
    margin: 0;
  }
  .item-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .item-name-line {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .item-name-text {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--afh-text);
    word-break: break-word;
  }
  .item-aisle-tag {
    font-size: 11px;
    color: var(--afh-muted);
  }
  .item-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex-shrink: 0;
    text-align: right;
  }
  .count-pill {
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    font-weight: 700;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--afh-surface);
    background: color-mix(in srgb, var(--afh-accent) 15%, transparent);
    color: var(--afh-accent);
  }
  .last-date-text {
    font-size: 11px;
    color: var(--afh-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    max-width: 195px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .items-empty {
    padding: 18px 12px;
    text-align: center;
    font-size: 12.5px;
    color: var(--afh-muted);
    border: 1px dashed var(--afh-border);
    border-radius: 10px;
  }

  /* Live Settings Drawer (with strict closed-drawer shadow hygiene) */
  .drawer-backdrop {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.36);
    opacity: 0;
    pointer-events: none;
    visibility: hidden;
    transition: opacity 0.2s ease;
    z-index: 20;
  }
  .drawer-backdrop[data-open="true"] {
    opacity: 1;
    pointer-events: auto;
    visibility: visible;
  }
  .settings-drawer {
    position: absolute;
    top: 0;
    inset-inline-end: -360px;
    bottom: 0;
    width: min(350px, 90%);
    max-height: 100%;
    background: var(--afh-bg);
    color: var(--afh-text);
    border-inline-start: 1px solid var(--afh-border);
    transform: none;
    box-shadow: none;
    pointer-events: none;
    visibility: hidden;
    transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0.22s;
    z-index: 21;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
  }
  .settings-drawer[data-open="true"] {
    inset-inline-end: 0;
    transform: none;
    box-shadow: -8px 0 24px rgba(0, 0, 0, 0.22);
    pointer-events: auto;
    visibility: visible;
    transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0s;
  }
  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--afh-border);
    flex-shrink: 0;
  }
  .drawer-title {
    font-size: 14.5px;
    font-weight: 700;
  }
  .settings-gear-btn ha-icon {
    --mdc-icon-size: 18px;
  }
  .drawer-close-btn {
    appearance: none;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 50%;
    border: none;
    background: transparent;
    color: var(--afh-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: color 0.15s ease, background-color 0.15s ease;
  }
  .drawer-close-btn ha-icon {
    --mdc-icon-size: 20px;
  }
  .drawer-close-btn:hover {
    color: var(--afh-text);
    background: var(--afh-surface);
  }
  .drawer-body {
    flex: 1;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding: 12px 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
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
  }
  .pinkify-pref-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--afh-text);
  }
  .pinkify-pref-sub {
    font-size: 11px;
    color: var(--afh-muted);
    margin-top: 2px;
  }
  .pinkify-checkbox {
    width: 18px;
    height: 18px;
    accent-color: #ec4899;
    cursor: pointer;
    flex-shrink: 0;
  }
`;

const HISTORY_MDI_PATHS = Object.freeze({
  "mdi:chart-bar":
    "M3 13h4v8H3v-8Zm7-6h4v14h-4V7Zm7-4h4v18h-4V3Z",
  "mdi:cog":
    "M12 15.5A3.5 3.5 0 0 1 8.5 12 3.5 3.5 0 0 1 12 8.5a3.5 3.5 0 0 1 3.5 3.5 3.5 3.5 0 0 1-3.5 3.5m7.43-2.53c.04-.32.07-.64.07-.97s-.03-.66-.07-1l2.11-1.63c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.31-.61-.22l-2.49 1c-.52-.39-1.06-.73-1.69-.98l-.37-2.65A.506.506 0 0 0 14 2h-4c-.25 0-.46.18-.5.42l-.37 2.65c-.63.25-1.17.59-1.69.98l-2.49-1c-.22-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64L4.57 11c-.04.34-.07.67-.07 1s.03.65.07.97l-2.11 1.66c-.19.15-.25.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1.01c.52.4 1.06.74 1.69.99l.37 2.65c.04.24.25.42.5.42h4c.25 0 .46-.18.5-.42l.37-2.65c6.3-.26 1.17-.59 1.69-.99l2.49 1.01c.22.08.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.66Z".replace("6.3-", ".63-"),
  "mdi:close":
    "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41Z",
});

function hydrateHistoryFallbackHaIcons(root) {
  if (!root || (typeof customElements !== "undefined" && customElements.get("ha-icon"))) {
    return;
  }
  const ns = "http://www.w3.org/2000/svg";
  for (const el of root.querySelectorAll("ha-icon[icon]")) {
    const iconName = String(el.getAttribute("icon") || "").trim();
    const d = HISTORY_MDI_PATHS[iconName];
    if (!d || el.querySelector("svg")) continue;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText =
      "width:var(--mdc-icon-size,18px);height:var(--mdc-icon-size,18px);fill:currentColor;display:block;flex-shrink:0;";
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
    el.appendChild(svg);
  }
}

class AisleFlowHistoryCard extends HTMLElement {
  static generateCardId() {
    return `${CARD_PREFIX}_${Math.random().toString(36).slice(2, 9)}`;
  }

  static getStubConfig() {
    return {
      ...deepClone(DEFAULT_CONFIG),
      card_id: this.generateCardId(),
    };
  }

  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._rawLovelaceConfig = {};
    this._cardSettingsMap = {};
    this._globalSettings = null;
    this._hass = null;
    this._isPanel = false;
    this._editPreview = false;
    this._pickerPreviewMode = false;
    this._domBuilt = false;
    this._drawerOpen = false;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
    this._pendingHaptics = new Map();
    this._stateData = { lists: [], history: [] };
    this._backendStatus = "idle";
    this._backendHydrated = false;
    this._cacheHydratedForUser = null;
    this._subscribedConnection = null;
    this._unsubBackend = null;
    this._broadcastChannel = null;
    this._instanceId = generateEntityId("afh");
    this._userPinkify = false;
    this._userShowLp = false;
    this._loadedPrefsForUser = null;
    this._activeRange = DEFAULT_CONFIG.default_range;
    this._activeChartMode = DEFAULT_CONFIG.default_chart_mode;
    this._rangeUserTouched = false;
    this._chartModeUserTouched = false;
    this._selectedStoreId = "all";
    this._selectedShopperKey = "all";
    this._storeSelectSig = "";
    this._shopperSelectSig = "";
    this._filterSelectInteracting = false;
    this._filterSelectInteractTimer = null;
    this._pendingFilterSelectSync = false;
    this._householdUsersMap = new Map();
    this._householdUsersFetchedForConn = null;
    this._customStartStr = toLocalDateInputValue(Date.now() - 29 * DAY_MS);
    this._customEndStr = toLocalDateInputValue(Date.now());
    this._hiddenItemKeys = new Set();
    this._activeBarDetail = "";
    this._resizeObserver = null;
    this._lastGraphWidth = 0;
    this._saveDebounceTimer = null;
    this._pendingCardSettingsSeq = 0;
    this._ackedCardSettingsSeq = 0;
    this._postLayoutTimer = null;
    this._boundResize = () => this._syncViewportSizing();
    this._boundKeyDown = (ev) => {
      if (ev.key === "Escape" && this._drawerOpen) {
        this._toggleDrawer(false);
      }
    };
    this._resolveAssetUrl = (rel) => resolveAssetUrl(rel, this._hass);
  }

  set preview(val) {
    this._editPreview = Boolean(val);
    if (this.isConnected && !this._pickerPreviewMode) {
      this._syncViewportSizing();
    }
  }

  get preview() {
    return this._editPreview;
  }

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        const el = path.find(
          (n) =>
            (n instanceof HTMLElement || n instanceof SVGElement) &&
            (n.dataset?.haptic || n.getAttribute?.("data-haptic"))
        );
        const type = el?.dataset?.haptic || el?.getAttribute?.("data-haptic");
        if (!el || !type || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(type);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    return dispatchCompanionHaptic(this, type);
  }

  _expectHapticConfirmation(key, ttlMs = HAPTIC_PENDING_DEFAULT_TTL_MS) {
    if (!key) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this._pendingHaptics.set(key, now + Math.max(250, Number(ttlMs) || HAPTIC_PENDING_DEFAULT_TTL_MS));
  }

  _confirmPendingHaptic(key, type = "success") {
    if (!key || !this._pendingHaptics.has(key)) return false;
    const expiresAt = this._pendingHaptics.get(key);
    this._pendingHaptics.delete(key);
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now > expiresAt) return false;
    return this._haptic(type);
  }

  _clearPendingHaptic(key) {
    if (key) {
      this._pendingHaptics.delete(key);
    }
  }

  _hasPendingCardSettingsSave() {
    return (
      Boolean(this._saveDebounceTimer) ||
      this._ackedCardSettingsSeq < this._pendingCardSettingsSeq
    );
  }

  _isCardSettingsLocked() {
    if (!this._hass || this._hass.user?.is_admin) return false;
    if (!this._globalSettings || typeof this._globalSettings !== "object") {
      return false;
    }
    return Boolean(
      this._globalSettings.admin_control_only &&
        this._globalSettings.admin_lock_card_settings !== false
    );
  }

  _applyServerCardSettingsOverlay() {
    const cardId = this._config?.card_id || "default";
    const slotKey = `${CARD_TAG}:${cardId}`;
    const framingOverlay = mergeHistoryCardSettings(
      this._rawLovelaceConfig,
      this._cardSettingsMap?.[slotKey]
    );
    const prevDefaultRange = this._config.default_range;
    const prevDefaultMode = this._config.default_chart_mode;
    this._config = sanitizeCardConfig({
      ...deepClone(DEFAULT_CONFIG),
      ...deepClone(this._rawLovelaceConfig),
      ...framingOverlay,
      card_id: cardId,
    });
    if (!this._rangeUserTouched && this._config.default_range !== prevDefaultRange) {
      this._activeRange = this._config.default_range;
    } else if (!this._rangeUserTouched) {
      this._activeRange = this._config.default_range;
    }
    if (!this._chartModeUserTouched && this._config.default_chart_mode !== prevDefaultMode) {
      this._activeChartMode = this._config.default_chart_mode;
    } else if (!this._chartModeUserTouched) {
      this._activeChartMode = this._config.default_chart_mode;
    }
  }

  set isPanel(val) {
    this._isPanel = Boolean(val);
    if (this.isConnected && !this._pickerPreviewMode) {
      this._syncViewportSizing();
    }
  }

  get isPanel() {
    return this._isPanel;
  }

  getCardSize() {
    return Math.max(4, Math.round((Number(this._config.card_height) || 540) / 50));
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: 8,
      min_rows: 5,
    };
  }

  setConfig(config) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error(`${CARD_TITLE}: Invalid configuration provided.`);
    }
    const cloned = deepClone(config);
    this._rawLovelaceConfig = deepClone(cloned);
    const cardId = cloned.card_id || this._config?.card_id || "default";
    const slotKey = `${CARD_TAG}:${cardId}`;
    const serverOverlay = mergeHistoryCardSettings(
      this._rawLovelaceConfig,
      this._cardSettingsMap?.[slotKey]
    );
    const useLocal = !this._backendHydrated || this._backendStatus !== "connected";
    const localOverrides = useLocal ? readLocalConfigOverride(cardId) || {} : {};
    const merged = sanitizeCardConfig({
      ...deepClone(DEFAULT_CONFIG),
      ...cloned,
      ...serverOverlay,
      ...localOverrides,
      card_id: cardId,
    });
    this._config = merged;
    if (!this._rangeUserTouched) {
      this._activeRange = merged.default_range;
    }
    if (!this._chartModeUserTouched) {
      this._activeChartMode = merged.default_chart_mode;
    }

    if (this.isConnected && !this._pickerPreviewMode && this._domBuilt) {
      this._applyConfigToView();
    }
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor && typeof liveEditor.setConfig === "function") {
      const nextConfigSig = JSON.stringify(this._config);
      if (liveEditor._lastSyncedConfigSig !== nextConfigSig) {
        liveEditor._lastSyncedConfigSig = nextConfigSig;
        liveEditor.setConfig(this._config);
      }
    }
  }

  set hass(hass) {
    const prevHass = this._hass;
    const prevUid = prevHass?.user?.id ? String(prevHass.user.id) : null;
    const prevUserName = String(prevHass?.user?.name || "");
    const prevIsAdmin = Boolean(prevHass?.user?.is_admin);
    const prevLocaleLang = String(prevHass?.locale?.language || "");
    const prevTheme = prevHass?.selectedTheme ?? null;
    const wasConnected = prevHass?.connected !== false;
    this._hass = hass;

    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor) {
      liveEditor.hass = hass;
    }

    if (!this.isConnected || this._pickerPreviewMode) {
      return;
    }

    const uid = this._getCurrentUserId();
    const nextUserName = String(hass?.user?.name || "");
    const isAdmin = Boolean(hass?.user?.is_admin);
    const nextLocaleLang = String(hass?.locale?.language || "");
    const nextTheme = hass?.selectedTheme ?? null;
    const nowConnected = hass?.connected !== false;
    const connChanged = prevHass?.connection !== hass?.connection;
    const userChanged =
      (prevUid !== null && uid !== prevUid) || nextUserName !== prevUserName;

    if (uid && this._loadedPrefsForUser !== uid) {
      this._loadUserPrefs(uid);
    }

    let hydratedFromCacheNow = false;
    if (!this._backendHydrated && this._cacheHydratedForUser !== uid) {
      this._cacheHydratedForUser = uid;
      const cached = readCachedUserState(uid !== "local_user" ? uid : readSessionLastUserId());
      if (cached?.storeData) {
        if (cached.globalSettings) {
          this._globalSettings = deepClone(cached.globalSettings);
        }
        if (cached.cardSettings) {
          this._cardSettingsMap = deepClone(cached.cardSettings);
          this._applyServerCardSettingsOverlay();
        }
        this._stateData = normalizeHistoryState(cached.storeData);
        hydratedFromCacheNow = true;
        this._applyConfigToView();
      }
    }

    if (this._drawerOpen && (isAdmin !== prevIsAdmin || userChanged)) {
      this._mountDrawerContents();
    }

    if (connChanged || (!wasConnected && nowConnected) || this._backendStatus === "idle") {
      this._ensureBackendSubscription();
      this._fetchHouseholdUsers();
    }

    if (!hydratedFromCacheNow && prevHass && nextLocaleLang !== prevLocaleLang && this._domBuilt) {
      this._renderView();
    }

    if (
      this._domBuilt &&
      (String(this._isFullHeightActive()) !== this.dataset.fullscreen || nextTheme !== prevTheme)
    ) {
      this._syncViewportSizing();
    }
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._pickerPreviewMode = this._isInsideCardPicker();
    if (!this._domBuilt) {
      this._buildDom();
    }
    this.dataset.pickerPreview = String(this._pickerPreviewMode);
    if (this._pickerPreviewMode) {
      return;
    }

    this._setupBroadcastChannel();
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._boundResize);
      window.addEventListener("keydown", this._boundKeyDown);
    }
    if (!this._resizeObserver && typeof ResizeObserver === "function") {
      const graphMount = this.shadowRoot?.querySelector('[data-role="graph-mount"]');
      if (graphMount) {
        this._resizeObserver = new ResizeObserver((entries) => {
          const w = Math.round(entries[0]?.contentRect?.width || 0);
          if (w > 40 && Math.abs(w - this._lastGraphWidth) >= 6) {
            this._lastGraphWidth = w;
            requestAnimationFrame(() => {
              if (this.isConnected && !this._pickerPreviewMode) {
                this._renderView();
              }
            });
          }
        });
        this._resizeObserver.observe(graphMount);
      }
    }

    const uid = this._getCurrentUserId();
    if (uid) {
      this._loadUserPrefs(uid);
    }
    if (!this._backendHydrated && this._cacheHydratedForUser !== uid) {
      this._cacheHydratedForUser = uid;
      const cached = readCachedUserState(uid !== "local_user" ? uid : readSessionLastUserId());
      if (cached?.storeData) {
        if (cached.globalSettings) {
          this._globalSettings = deepClone(cached.globalSettings);
        }
        if (cached.cardSettings) {
          this._cardSettingsMap = deepClone(cached.cardSettings);
          this._applyServerCardSettingsOverlay();
        }
        this._stateData = normalizeHistoryState(cached.storeData);
      }
    }
    this._applyConfigToView();
    this._ensureBackendSubscription();
    this._fetchHouseholdUsers();

    requestAnimationFrame(() => {
      if (this.isConnected && !this._pickerPreviewMode) {
        this._syncViewportSizing();
      }
    });
    clearTimeout(this._postLayoutTimer);
    this._postLayoutTimer = setTimeout(() => {
      if (this.isConnected && !this._pickerPreviewMode) {
        this._syncViewportSizing();
      }
    }, 180);
  }

  disconnectedCallback() {
    this._pendingHaptics.clear();
    clearTimeout(this._postLayoutTimer);
    if (this._filterSelectInteractTimer) {
      clearTimeout(this._filterSelectInteractTimer);
      this._filterSelectInteractTimer = null;
    }
    this._filterSelectInteracting = false;
    if (this._saveDebounceTimer) {
      clearTimeout(this._saveDebounceTimer);
      this._saveDebounceTimer = null;
      this._persistCardSettingsToBackend();
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._boundResize);
      window.removeEventListener("keydown", this._boundKeyDown);
    }
    if (this._broadcastChannel) {
      try {
        this._broadcastChannel.close();
      } catch (_) {}
      this._broadcastChannel = null;
    }
    this._teardownBackendSubscription();
  }

  _isInsideCardPicker() {
    let node = this;
    while (node) {
      const tag = String(node.tagName || "").toUpperCase();
      if (tag === "HUI-CARD-PICKER" || tag.endsWith("-CARD-PICKER")) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      node = node.parentElement || (root && root !== document ? root.host : null);
    }
    return false;
  }

  _isInsideEditDialog() {
    let node = this;
    while (node) {
      const tag = String(node.tagName || "").toUpperCase();
      if (
        tag === "HUI-DIALOG-EDIT-CARD" ||
        tag === "HA-DIALOG" ||
        tag === "HUI-CARD-PREVIEW"
      ) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      node = node.parentElement || (root && root !== document ? root.host : null);
    }
    return false;
  }

  _isFullHeightActive() {
    if (this._editPreview || this._isInsideEditDialog()) return false;
    const mode = this._config.height_mode || "auto";
    if (mode === "fixed") return false;
    if (mode === "fullscreen") return true;
    if (this._isPanel || this.hasAttribute("ispanel")) return true;

    let node = this;
    while (node) {
      const tag = String(node.tagName || "").toUpperCase();
      if (
        tag === "HUI-PANEL-VIEW" ||
        tag === "HC-LOVELACE" ||
        tag === "HC-MAIN" ||
        node.isPanel === true
      ) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      node = node.parentElement || (root && root !== document ? root.host : null);
    }

    if (
      typeof document !== "undefined" &&
      document.querySelector("hc-main, hc-lovelace")
    ) {
      return true;
    }
    if (
      typeof navigator !== "undefined" &&
      /(?:CrKey|Fuchsia)/i.test(navigator.userAgent || "")
    ) {
      return true;
    }
    return false;
  }

  _syncViewportSizing() {
    if (!this._domBuilt || this._pickerPreviewMode) return;
    if (this.shadowRoot?.querySelector('.settings-drawer[data-open="true"]:focus-within')) {
      return;
    }
    const full = this._isFullHeightActive();
    this.dataset.fullscreen = String(full);
    const viewport = this.shadowRoot?.querySelector('[data-role="viewport"]');
    if (!viewport) return;
    this.style.setProperty("--afh-card-height", `${this._config.card_height || 540}px`);
    if (full && typeof window !== "undefined") {
      const rect = this.getBoundingClientRect();
      if (rect.top >= 0 && rect.top <= 160 && window.innerHeight > 220) {
        viewport.style.height = `${Math.max(260, Math.round(window.innerHeight - rect.top))}px`;
        return;
      }
    }
    viewport.style.height = "";
  }

  _getCurrentUserId() {
    if (this._hass?.user?.id) {
      return String(this._hass.user.id);
    }
    return "local_user";
  }

  _getCurrentUserName() {
    if (this._hass?.user?.name) {
      return String(this._hass.user.name);
    }
    return "Your Account";
  }

  async _loadUserPrefs(userId) {
    this._loadedPrefsForUser = userId;
    const localPrefs = readLocalUserPrefs(userId);
    if (localPrefs && typeof localPrefs === "object") {
      if (typeof localPrefs.pinkify_theme === "boolean") {
        this._userPinkify = Boolean(localPrefs.pinkify_theme);
      }
      if (typeof localPrefs.show_last_purchased_on_list === "boolean") {
        this._userShowLp = Boolean(localPrefs.show_last_purchased_on_list);
      }
    }
    this._applyPinkifyState();

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        const res = await this._hass.callWS({
          type: "frontend/get_user_data",
          key: USER_PREFS_KEY,
        });
        if (res?.value && typeof res.value === "object") {
          if (typeof res.value.pinkify_theme === "boolean") {
            this._userPinkify = Boolean(res.value.pinkify_theme);
          }
          if (typeof res.value.show_last_purchased_on_list === "boolean") {
            this._userShowLp = Boolean(res.value.show_last_purchased_on_list);
          }
          writeLocalUserPrefs(userId, {
            pinkify_theme: this._userPinkify,
            show_last_purchased_on_list: this._userShowLp,
          });
          this._applyPinkifyState();
        }
      } catch (_) {}
    }
  }

  async _saveUserPinkify(enabled) {
    const userId = this._getCurrentUserId();
    this._userPinkify = Boolean(enabled);
    const payload = {
      pinkify_theme: this._userPinkify,
      show_last_purchased_on_list: Boolean(this._userShowLp),
    };
    writeLocalUserPrefs(userId, payload);
    this._applyPinkifyState();

    if (this._broadcastChannel) {
      try {
        this._broadcastChannel.postMessage({
          type: "user_prefs",
          sender: this._instanceId,
          user_id: userId,
          prefs: payload,
        });
      } catch (_) {}
    }

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        await this._hass.callWS({
          type: "frontend/set_user_data",
          key: USER_PREFS_KEY,
          value: payload,
        });
      } catch (err) {
        console.debug(`[${CARD_TAG}] Per-user prefs WS fallback:`, err?.message || err);
      }
    }
  }

  _applyPinkifyState() {
    const active = Boolean(this._userPinkify);
    this.dataset.pinkify = String(active);
    const editor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (editor) {
      editor.dataset.pinkify = String(active);
    }
    const cb = this.shadowRoot?.querySelector('[data-role="pinkify-checkbox"]');
    if (cb) {
      cb.checked = active;
    }
  }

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
            this._applyPinkifyState();
          }
          if (typeof msg.prefs.show_last_purchased_on_list === "boolean") {
            this._userShowLp = Boolean(msg.prefs.show_last_purchased_on_list);
          }
          return;
        }
        if (
          (msg.type === "user_state_cache" || msg.type === "sandbox_store") &&
          msg.store_data
        ) {
          if (msg.type === "sandbox_store" && this._backendStatus === "connected") {
            return;
          }
          if (msg.global_settings && typeof msg.global_settings === "object") {
            this._globalSettings = deepClone(msg.global_settings);
          }
          if (msg.card_settings && typeof msg.card_settings === "object") {
            const cardId = this._config?.card_id || "default";
            const slotKey = `${CARD_TAG}:${cardId}`;
            const nextCardSettings = deepClone(msg.card_settings);
            if (this._hasPendingCardSettingsSave() && this._cardSettingsMap?.[slotKey]) {
              nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
            }
            this._cardSettingsMap = nextCardSettings;
            this._applyServerCardSettingsOverlay();
          }
          this._stateData = normalizeHistoryState(msg.store_data);
          this._applyConfigToView();
          if (this._drawerOpen) {
            this._mountDrawerContents();
          }
        }
      };
    } catch (_) {
      this._broadcastChannel = null;
    }
  }

  _teardownBackendSubscription() {
    const prevConn = this._subscribedConnection;
    const prevUnsub = this._unsubBackend;
    this._subscribedConnection = null;
    this._unsubBackend = null;
    this._householdUsersFetchedForConn = null;
    if (
      typeof prevUnsub === "function" &&
      prevConn?.connected !== false &&
      this._hass?.connected !== false
    ) {
      try {
        Promise.resolve(prevUnsub()).catch(() => {});
      } catch (_) {}
    }
    if (this._backendStatus === "connected" || this._backendStatus === "connecting") {
      this._backendStatus = "idle";
    }
  }

  async _fetchHouseholdUsers() {
    if (
      this._pickerPreviewMode ||
      !this.isConnected ||
      typeof this._hass?.callWS !== "function"
    ) {
      return;
    }
    const activeConn = this._hass.connection || this._hass;
    if (this._householdUsersFetchedForConn === activeConn) {
      return;
    }
    this._householdUsersFetchedForConn = activeConn;
    try {
      const users = await this._hass.callWS({ type: "aisle_flow/household_users" });
      if (Array.isArray(users)) {
        const nextMap = new Map();
        for (const u of users) {
          if (u && u.id) {
            nextMap.set(String(u.id), String(u.name || u.id));
          }
        }
        this._householdUsersMap = nextMap;
        if (this.isConnected && !this._pickerPreviewMode) {
          this._renderView();
        }
      }
    } catch (_) {
      // Ignore in standalone fallback or before integration loads
    }
  }

  _ensureBackendSubscription() {
    if (this._pickerPreviewMode || !this.isConnected || !this._hass) return;

    if (typeof this._hass?.connection?.subscribeMessage !== "function") {
      if (this._backendStatus === "idle") {
        this._backendStatus = "unavailable";
        this._backendHydrated = true;
        const fallback = readSandboxFallbackStore() || createStarterFallbackState();
        this._stateData = normalizeHistoryState(fallback);
        this._renderView();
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
          (payload) => {
            if (this._subscribedConnection !== activeConn) return;
            this._backendHydrated = true;
            this._backendStatus = "connected";
            if (payload?.global_settings && typeof payload.global_settings === "object") {
              this._globalSettings = deepClone(payload.global_settings);
            }
            const cardId = this._config?.card_id || "default";
            const slotKey = `${CARD_TAG}:${cardId}`;
            if (payload?.card_settings && typeof payload.card_settings === "object") {
              const nextCardSettings = deepClone(payload.card_settings);
              if (this._hasPendingCardSettingsSave() && this._cardSettingsMap?.[slotKey]) {
                nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
              }
              this._cardSettingsMap = nextCardSettings;
            }
            this._applyServerCardSettingsOverlay();
            if (!this._hasPendingCardSettingsSave()) {
              clearLocalConfigOverride(cardId);
            }
            this._stateData = normalizeHistoryState(payload);
            this._applyConfigToView();
            if (this._drawerOpen) {
              this._mountDrawerContents();
            }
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
        })
        .catch((err) => {
          if (this._subscribedConnection !== activeConn) return;
          const code = String(err?.code || "");
          const msg = String(err?.message || "");
          if (code === "unknown_command" || /unknown command/i.test(msg)) {
            this._backendStatus = "unavailable";
            this._backendHydrated = true;
            const fallback = readSandboxFallbackStore() || createStarterFallbackState();
            this._stateData = normalizeHistoryState(fallback);
            this._renderView();
          } else {
            this._subscribedConnection = null;
            this._backendStatus = "idle";
          }
        });
    } catch (_) {
      this._subscribedConnection = null;
      this._backendStatus = "idle";
    }
  }

  _buildDom() {
    this._domBuilt = true;
    this.shadowRoot.innerHTML = `
      <style>${CARD_STYLES}</style>
      <ha-card>
        <div class="picker-preview" data-role="picker-preview" aria-hidden="true">
          <div class="picker-header">
            <span class="picker-title">Aisle Flow History</span>
            <span class="picker-pill">Month \u00b7 Bar Graph</span>
          </div>
          <div class="picker-bars">
            <div class="picker-bar" style="height:92%"></div>
            <div class="picker-bar" style="height:68%"></div>
            <div class="picker-bar" style="height:64%"></div>
            <div class="picker-bar" style="height:48%"></div>
            <div class="picker-bar" style="height:36%"></div>
            <div class="picker-bar" style="height:28%"></div>
          </div>
          <div class="picker-rows">
            <span class="picker-check"><span class="picker-check-box">\u2713</span> Avocados (3\u00d7)</span>
            <span class="picker-check"><span class="picker-check-box">\u2713</span> Oat Milk (2\u00d7)</span>
          </div>
        </div>

        <div class="viewport" data-role="viewport">
          <header class="topbar" data-role="topbar">
            <div class="topbar-left">
              <span class="topbar-icon" aria-hidden="true">
                <ha-icon icon="mdi:chart-bar" aria-hidden="true"></ha-icon>
              </span>
              <span class="topbar-title" data-role="card-title">Purchase History</span>
            </div>
            <div class="topbar-right">
              <div class="mode-toggle" data-role="chart-mode-toggle" role="group" aria-label="Graph View Mode">
                <button type="button" class="mode-btn" data-mode="by_item" data-active="true" data-haptic="light">By Item</button>
                <button type="button" class="mode-btn" data-mode="over_time" data-active="false" data-haptic="light">Over Time</button>
              </div>
              <button
                type="button"
                class="settings-gear-btn"
                data-role="settings-gear"
                data-haptic="light"
                aria-label="Card Settings"
                title="Card Settings"
              >
                <ha-icon icon="mdi:cog" aria-hidden="true"></ha-icon>
              </button>
            </div>
          </header>

          <div class="controls-bar">
            <div class="range-pills" data-role="range-pills" role="group" aria-label="Time Range"></div>
            <div class="filter-selects">
              <select class="store-select" data-role="store-filter" aria-label="Filter by Store"></select>
              <select class="store-select" data-role="shopper-filter" aria-label="Filter by Shopper"></select>
            </div>
          </div>

          <div class="custom-dates-row" data-role="custom-dates-row" hidden>
            <label class="date-field-label">
              From
              <input type="date" class="date-input" data-role="custom-start" />
            </label>
            <label class="date-field-label">
              To
              <input type="date" class="date-input" data-role="custom-end" />
            </label>
          </div>

          <main class="content-scroll" data-role="content-scroll">
            <div class="kpi-strip" data-role="kpi-strip"></div>
            <section class="graph-frame" data-role="graph-frame">
              <div class="graph-scroll-x" data-role="graph-mount"></div>
              <div class="chart-detail-line" data-role="chart-detail"></div>
            </section>
            <section class="items-section">
              <div class="items-header">
                <span class="items-heading" data-role="items-heading">Purchased Items</span>
                <div class="bulk-btns" data-role="bulk-btns">
                  <button type="button" class="mini-link-btn" data-role="check-all-items" data-haptic="light">All On</button>
                  <button type="button" class="mini-link-btn" data-role="uncheck-all-items" data-haptic="light">Hide All</button>
                </div>
              </div>
              <div class="items-list" data-role="history-items-list"></div>
            </section>
          </main>
        </div>

        <div class="drawer-backdrop" data-role="drawer-backdrop" data-open="false"></div>
        <aside class="settings-drawer" data-role="settings-drawer" data-open="false" aria-label="Card Settings Drawer">
          <div class="drawer-header">
            <span class="drawer-title">History Card Settings</span>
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
            <div data-role="user-prefs-mount"></div>
            <div data-role="live-editor-mount"></div>
          </div>
        </aside>
      </ha-card>
    `;
    hydrateHistoryFallbackHaIcons(this.shadowRoot);
    this._initHaptics();

    const rangeWrap = this.shadowRoot.querySelector('[data-role="range-pills"]');
    for (const opt of RANGE_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "range-pill";
      btn.dataset.range = opt.value;
      btn.dataset.haptic = "light";
      btn.textContent = opt.label;
      btn.addEventListener("click", () => {
        this._rangeUserTouched = true;
        this._activeRange = opt.value;
        this._activeBarDetail = "";
        this._renderView();
      });
      rangeWrap.appendChild(btn);
    }

    for (const modeBtn of this.shadowRoot.querySelectorAll('[data-role="chart-mode-toggle"] .mode-btn')) {
      modeBtn.addEventListener("click", () => {
        this._chartModeUserTouched = true;
        this._activeChartMode = modeBtn.dataset.mode === "over_time" ? "over_time" : "by_item";
        this._activeBarDetail = "";
        this._renderView();
      });
    }

    const bindFilterSelectInteractionGuard = (selectEl) => {
      if (!selectEl) return;
      selectEl.addEventListener("pointerdown", () => {
        this._filterSelectInteracting = true;
        if (this._filterSelectInteractTimer) {
          clearTimeout(this._filterSelectInteractTimer);
        }
        this._filterSelectInteractTimer = setTimeout(() => {
          this._filterSelectInteracting = false;
          this._filterSelectInteractTimer = null;
        }, 1500);
      });
      const flushDeferredSelectSync = () => {
        if (this._filterSelectInteractTimer) {
          clearTimeout(this._filterSelectInteractTimer);
          this._filterSelectInteractTimer = null;
        }
        this._filterSelectInteracting = false;
        if (this._pendingFilterSelectSync) {
          this._pendingFilterSelectSync = false;
          this._renderView();
        }
      };
      selectEl.addEventListener("blur", flushDeferredSelectSync);
      selectEl.addEventListener("focusout", flushDeferredSelectSync);
    };

    const storeFilter = this.shadowRoot.querySelector('[data-role="store-filter"]');
    bindFilterSelectInteractionGuard(storeFilter);
    storeFilter.addEventListener("change", () => {
      if (this._filterSelectInteractTimer) {
        clearTimeout(this._filterSelectInteractTimer);
        this._filterSelectInteractTimer = null;
      }
      this._filterSelectInteracting = false;
      this._pendingFilterSelectSync = false;
      this._haptic("selection");
      this._selectedStoreId = storeFilter.value || "all";
      this._activeBarDetail = "";
      this._renderView();
    });

    const shopperFilter = this.shadowRoot.querySelector('[data-role="shopper-filter"]');
    bindFilterSelectInteractionGuard(shopperFilter);
    shopperFilter.addEventListener("change", () => {
      if (this._filterSelectInteractTimer) {
        clearTimeout(this._filterSelectInteractTimer);
        this._filterSelectInteractTimer = null;
      }
      this._filterSelectInteracting = false;
      this._pendingFilterSelectSync = false;
      this._haptic("selection");
      this._selectedShopperKey = shopperFilter.value || "all";
      this._activeBarDetail = "";
      this._renderView();
    });

    const startInput = this.shadowRoot.querySelector('[data-role="custom-start"]');
    const endInput = this.shadowRoot.querySelector('[data-role="custom-end"]');
    startInput.value = this._customStartStr;
    endInput.value = this._customEndStr;
    startInput.addEventListener("change", () => {
      if (startInput.value) {
        this._haptic("selection");
        this._customStartStr = startInput.value;
        this._renderView();
      }
    });
    endInput.addEventListener("change", () => {
      if (endInput.value) {
        this._haptic("selection");
        this._customEndStr = endInput.value;
        this._renderView();
      }
    });

    this.shadowRoot.querySelector('[data-role="check-all-items"]').addEventListener("click", () => {
      this._hiddenItemKeys.clear();
      this._activeBarDetail = "";
      this._renderView();
    });

    this.shadowRoot.querySelector('[data-role="uncheck-all-items"]').addEventListener("click", () => {
      const { itemsInRange } = this._computeFilteredData();
      for (const it of itemsInRange) {
        this._hiddenItemKeys.add(it.key);
      }
      this._activeBarDetail = "";
      this._renderView();
    });

    this.shadowRoot.querySelector('[data-role="settings-gear"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(!this._drawerOpen);
    });
    this.shadowRoot.querySelector('[data-role="settings-close"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(false);
    });
    this.shadowRoot.querySelector('[data-role="drawer-backdrop"]').addEventListener("click", () => {
      this._toggleDrawer(false);
    });
  }

  _toggleDrawer(open) {
    this._drawerOpen = Boolean(open);
    if (this._drawerOpen) {
      this._mountDrawerContents();
    }
    const drawer = this.shadowRoot?.querySelector('[data-role="settings-drawer"]');
    const backdrop = this.shadowRoot?.querySelector('[data-role="drawer-backdrop"]');
    if (drawer) drawer.dataset.open = String(this._drawerOpen);
    if (backdrop) backdrop.dataset.open = String(this._drawerOpen);
  }

  _mountDrawerContents() {
    const prefsMount = this.shadowRoot?.querySelector('[data-role="user-prefs-mount"]');
    if (prefsMount) {
      let card = prefsMount.querySelector('[data-role="pinkify-pref-card"]');
      if (!card) {
        card = document.createElement("label");
        card.className = "pinkify-pref-card";
        card.dataset.role = "pinkify-pref-card";
        const copy = document.createElement("div");
        const title = document.createElement("div");
        title.className = "pinkify-pref-title";
        title.textContent = '"Pink-ify" Theme';
        const sub = document.createElement("div");
        sub.className = "pinkify-pref-sub";
        sub.dataset.role = "pinkify-pref-sub";
        copy.append(title, sub);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "pinkify-checkbox";
        cb.dataset.role = "pinkify-checkbox";
        cb.dataset.haptic = "light";
        cb.addEventListener("change", () => {
          this._saveUserPinkify(cb.checked);
        });
        card.append(copy, cb);
        prefsMount.replaceChildren(card);
      }
      const sub = card.querySelector('[data-role="pinkify-pref-sub"]');
      const nextSubText = `Personal to ${this._getCurrentUserName()} \u00b7 Syncs across Aisle Flow cards`;
      if (sub && sub.textContent !== nextSubText) {
        sub.textContent = nextSubText;
      }
      const cb = card.querySelector('[data-role="pinkify-checkbox"]');
      if (cb && cb.checked !== Boolean(this._userPinkify)) {
        cb.checked = Boolean(this._userPinkify);
      }
    }

    const editorMount = this.shadowRoot?.querySelector('[data-role="live-editor-mount"]');
    if (editorMount) {
      const locked = this._isCardSettingsLocked();
      editorMount.hidden = locked;
      if (!locked) {
        let editor = editorMount.querySelector('[data-role="live-editor"]');
        if (!editor) {
          editor = document.createElement(EDITOR_TAG);
          editor.dataset.role = "live-editor";
          editor.dataset.liveDrawer = "true";
          editor.hass = this._hass;
          editor.addEventListener("config-changed", (ev) => {
            this._handleLiveEditorConfigChanged(ev);
          });
          editorMount.appendChild(editor);
        }
        editor.dataset.liveDrawer = "true";
        editor.dataset.pinkify = String(Boolean(this._userPinkify));
        editor.hass = this._hass;
        const nextConfigSig = JSON.stringify(this._config);
        if (editor._lastSyncedConfigSig !== nextConfigSig) {
          editor._lastSyncedConfigSig = nextConfigSig;
          editor.setConfig(this._config);
        }
      }
    }
  }

  _handleLiveEditorConfigChanged(ev) {
    ev.stopPropagation();
    const incoming = ev.detail?.config;
    if (!incoming || this._isCardSettingsLocked()) return;
    const prevDefaultRange = this._config.default_range;
    const prevDefaultMode = this._config.default_chart_mode;
    const cardId = incoming.card_id || this._config.card_id || "default";
    this._config = sanitizeCardConfig({
      ...incoming,
      card_id: cardId,
    });
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor) {
      liveEditor._lastSyncedConfigSig = JSON.stringify(this._config);
    }
    if (this._config.default_range !== prevDefaultRange) {
      this._rangeUserTouched = false;
      this._activeRange = this._config.default_range;
    }
    if (this._config.default_chart_mode !== prevDefaultMode) {
      this._chartModeUserTouched = false;
      this._activeChartMode = this._config.default_chart_mode;
    }

    if (this._isInsideEditDialog()) {
      const dialogConfig = sanitizeCardConfig({
        ...this._config,
        card_id: cardId,
        config_rev: Date.now(),
      });
      this._config = dialogConfig;
      this._rawLovelaceConfig = deepClone(dialogConfig);
      this._applyConfigToView();
      this.dispatchEvent(
        new CustomEvent("config-changed", {
          detail: { config: deepClone(dialogConfig) },
          bubbles: true,
          composed: true,
        })
      );
      return;
    }

    this._pendingCardSettingsSeq += 1;
    const slotKey = `${CARD_TAG}:${cardId}`;
    this._cardSettingsMap = {
      ...this._cardSettingsMap,
      [slotKey]: {
        card_type: CARD_TAG,
        card_id: cardId,
        updated_at: Date.now(),
        settings: extractHistoryFramingSettings(this._config),
        base_config: extractHistoryBaseConfig(this._rawLovelaceConfig),
      },
    };
    this._applyConfigToView();
    writeLocalConfigOverride(cardId, this._config);

    clearTimeout(this._saveDebounceTimer);
    this._saveDebounceTimer = setTimeout(() => {
      this._saveDebounceTimer = null;
      this._persistCardSettingsToBackend();
    }, SAVE_DEBOUNCE_MS);
  }

  async _persistCardSettingsToBackend() {
    if (this._isCardSettingsLocked()) return;
    const cardId = this._config.card_id || "default";
    const slotKey = `${CARD_TAG}:${cardId}`;
    const seq = this._pendingCardSettingsSeq;
    if (
      this._backendStatus === "unavailable" ||
      typeof this._hass?.callWS !== "function"
    ) {
      if (seq > this._ackedCardSettingsSeq) {
        this._ackedCardSettingsSeq = seq;
      }
      writeLocalConfigOverride(cardId, this._config);
      return;
    }
    try {
      const resp = await this._hass.callWS({
        type: "aisle_flow/mutate",
        action: "update_card_settings",
        payload: {
          card_type: CARD_TAG,
          card_id: cardId,
          settings: extractHistoryFramingSettings(this._config),
          base_config: extractHistoryBaseConfig(this._rawLovelaceConfig),
        },
        op_id: generateEntityId("op"),
      });
      if (seq > this._ackedCardSettingsSeq) {
        this._ackedCardSettingsSeq = seq;
      }
      if (resp?.state?.card_settings && typeof resp.state.card_settings === "object") {
        const nextCardSettings = deepClone(resp.state.card_settings);
        if (this._hasPendingCardSettingsSave() && this._cardSettingsMap?.[slotKey]) {
          nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
        }
        this._cardSettingsMap = nextCardSettings;
      }
      if (!this._hasPendingCardSettingsSave()) {
        clearLocalConfigOverride(cardId);
      }
    } catch (err) {
      if (seq > this._ackedCardSettingsSeq) {
        this._ackedCardSettingsSeq = seq;
      }
      if (["unauthorized", "not_found", "invalid_format"].includes(String(err?.code || ""))) {
        this._haptic("failure");
      }
      console.debug(
        `[${CARD_TAG}] Card settings save fallback (localStorage kept):`,
        err?.message || err
      );
    }
  }

  _applyConfigToView() {
    if (!this._domBuilt || this._pickerPreviewMode) return;
    this.dataset.compact = String(Boolean(this._config.compact_density));
    this._applyPinkifyState();
    this._syncViewportSizing();
    this._renderView();
  }

  _resolveActiveWindow() {
    const now = Date.now();
    if (this._activeRange === "custom") {
      return parseLocalDateInputBounds(this._customStartStr, this._customEndStr);
    }
    const def = RANGE_OPTIONS.find((r) => r.value === this._activeRange) || RANGE_OPTIONS[1];
    const days = def.days || 30;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const startMs = todayStart.getTime() - (days - 1) * DAY_MS;
    return { startMs, endMs: now };
  }

  _computeFilteredData() {
    const { startMs, endMs } = this._resolveActiveWindow();
    const storeFilter = this._selectedStoreId || "all";
    const shopperFilter = this._selectedShopperKey || "all";

    const knownStores = new Map();
    for (const s of this._stateData.lists || []) {
      knownStores.set(s.id, s.name);
    }

    const knownShoppers = new Map();
    for (const [uid, uname] of this._householdUsersMap.entries()) {
      knownShoppers.set(`uid:${uid}`, uname);
    }
    if (this._hass?.user?.id) {
      const selfId = String(this._hass.user.id);
      const selfKey = `uid:${selfId}`;
      if (!knownShoppers.has(selfKey)) {
        knownShoppers.set(selfKey, String(this._hass.user.name || selfId));
      }
    }

    for (const h of this._stateData.history || []) {
      for (const p of h.purchases || []) {
        if (p.store_id && !knownStores.has(p.store_id)) {
          knownStores.set(p.store_id, p.store_name || p.store_id);
        }
        if (p.user_id) {
          const skey = `uid:${p.user_id}`;
          const resolvedName =
            this._householdUsersMap.get(p.user_id) || p.user_name || p.user_id;
          if (!knownShoppers.has(skey)) {
            knownShoppers.set(skey, resolvedName);
          }
        } else if (p.user_name) {
          const skey = `name:${p.user_name}`;
          if (!knownShoppers.has(skey)) {
            knownShoppers.set(skey, p.user_name);
          }
        }
      }
    }

    const effectiveStoreFilter =
      storeFilter !== "all" && !knownStores.has(storeFilter) ? "all" : storeFilter;
    const effectiveShopperFilter =
      shopperFilter !== "all" && !knownShoppers.has(shopperFilter)
        ? "all"
        : shopperFilter;

    const itemsInRange = [];
    for (const entry of this._stateData.history || []) {
      const matchingEvents = (entry.purchases || []).filter((ev) => {
        if (ev.ts < startMs || ev.ts > endMs) return false;
        if (effectiveStoreFilter !== "all" && ev.store_id !== effectiveStoreFilter) {
          return false;
        }
        if (
          effectiveShopperFilter !== "all" &&
          getEventShopperKey(ev) !== effectiveShopperFilter
        ) {
          return false;
        }
        return true;
      });
      if (matchingEvents.length === 0) continue;
      const lastEv = matchingEvents[matchingEvents.length - 1];
      const lastInRange = lastEv.ts;
      const lastPurchasedTs =
        effectiveStoreFilter === "all" &&
        effectiveShopperFilter === "all" &&
        this._activeRange !== "custom"
          ? entry.last_purchased || lastInRange
          : lastInRange;
      const lastShopperName = lastEv.user_id
        ? this._householdUsersMap.get(lastEv.user_id) || lastEv.user_name || ""
        : lastEv.user_name || "";
      itemsInRange.push({
        key: entry.key,
        name: entry.name,
        aisleId: entry.default_aisle_id || "uncategorized",
        aisleName:
          DEFAULT_AISLE_LABELS[entry.default_aisle_id] || "Uncategorized",
        count: matchingEvents.length,
        lastPurchasedTs,
        lastShopperName,
        events: matchingEvents,
        included: !this._hiddenItemKeys.has(entry.key),
      });
    }

    itemsInRange.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.lastPurchasedTs !== a.lastPurchasedTs) return b.lastPurchasedTs - a.lastPurchasedTs;
      return a.name.localeCompare(b.name);
    });

    return {
      startMs,
      endMs,
      knownStores,
      effectiveStoreFilter,
      knownShoppers,
      effectiveShopperFilter,
      itemsInRange,
    };
  }

  _buildTimelineBuckets(startMs, endMs, visibleItems) {
    const spanDays = Math.max(1, Math.ceil((endMs - startMs) / DAY_MS));
    const buckets = [];

    if (spanDays <= 14) {
      const cursor = new Date(startMs);
      cursor.setHours(0, 0, 0, 0);
      while (cursor.getTime() <= endMs) {
        const bStart = cursor.getTime();
        const nextDay = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1, 0, 0, 0, 0);
        const bEnd = nextDay.getTime() - 1;
        buckets.push({
          label: formatShortBucketDate(bStart, "day", this._hass),
          fullLabel: formatPurchaseDate(bStart, this._hass) || "",
          startMs: bStart,
          endMs: bEnd,
          count: 0,
        });
        cursor.setTime(nextDay.getTime());
      }
    } else if (spanDays <= 125) {
      const cursor = new Date(startMs);
      cursor.setHours(0, 0, 0, 0);
      while (cursor.getTime() <= endMs) {
        const bStart = cursor.getTime();
        const nextWeek = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 7, 0, 0, 0, 0);
        const bEnd = Math.min(endMs, nextWeek.getTime() - 1);
        const sLbl = formatShortBucketDate(bStart, "day", this._hass);
        const eLbl = formatShortBucketDate(bEnd, "day", this._hass);
        buckets.push({
          label: sLbl,
          fullLabel: `${sLbl} \u2013 ${eLbl}`,
          startMs: bStart,
          endMs: bEnd,
          count: 0,
        });
        cursor.setTime(nextWeek.getTime());
      }
    } else {
      const startD = new Date(startMs);
      const cursor = new Date(startD.getFullYear(), startD.getMonth(), 1, 0, 0, 0, 0);
      while (cursor.getTime() <= endMs) {
        const bStart = Math.max(startMs, cursor.getTime());
        const nextMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1, 0, 0, 0, 0);
        const bEnd = Math.min(endMs, nextMonth.getTime() - 1);
        const lbl = formatShortBucketDate(cursor.getTime(), "month", this._hass);
        buckets.push({
          label: lbl,
          fullLabel: lbl,
          startMs: bStart,
          endMs: bEnd,
          count: 0,
        });
        cursor.setTime(nextMonth.getTime());
      }
    }

    for (const item of visibleItems) {
      for (const ev of item.events) {
        const b = buckets.find((bk) => ev.ts >= bk.startMs && ev.ts <= bk.endMs);
        if (b) {
          b.count += 1;
        }
      }
    }

    return buckets;
  }

  _renderSvgBarChart(mountEl, bars, emptyMessage) {
    mountEl.innerHTML = "";
    if (!bars || bars.length === 0) {
      const empty = document.createElement("div");
      empty.className = "chart-empty";
      empty.dataset.role = "chart-empty";
      empty.textContent = emptyMessage;
      mountEl.appendChild(empty);
      return;
    }

    const maxCount = Math.max(1, ...bars.map((b) => b.count));
    let ySteps = 4;
    let yMax = maxCount;
    if (maxCount <= 4) {
      yMax = Math.max(2, maxCount);
      ySteps = yMax;
    } else {
      const stepSize = Math.ceil(maxCount / 4);
      ySteps = 4;
      yMax = stepSize * ySteps;
    }

    const padLeft = 30;
    const padRight = 12;
    const padTop = 18;
    const padBottom = 38;
    const chartH = 196;
    const plotH = chartH - padTop - padBottom;
    const measuredW = Math.round(mountEl.clientWidth || this._lastGraphWidth || 440);
    if (measuredW > 40) {
      this._lastGraphWidth = measuredW;
    }
    const minSlotW = bars.length > 10 ? 50 : 58;
    const svgW = Math.max(measuredW, 300, padLeft + padRight + bars.length * minSlotW);
    const plotW = svgW - padLeft - padRight;
    const slotW = plotW / bars.length;
    const barW = Math.min(40, Math.max(14, Math.round(slotW * 0.56)));

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "chart-svg");
    svg.setAttribute("data-role", "history-bar-svg");
    svg.setAttribute("viewBox", `0 0 ${svgW} ${chartH}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.style.width = `${svgW}px`;
    svg.style.minWidth = "100%";

    for (let i = 0; i <= ySteps; i += 1) {
      const val = Math.round((yMax / ySteps) * i);
      const y = padTop + plotH - (val / yMax) * plotH;

      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", String(padLeft));
      line.setAttribute("x2", String(svgW - padRight));
      line.setAttribute("y1", y.toFixed(1));
      line.setAttribute("y2", y.toFixed(1));
      line.setAttribute("stroke", "var(--afh-border)");
      line.setAttribute("stroke-width", "1");
      if (i > 0) {
        line.setAttribute("stroke-dasharray", "3 3");
      }
      svg.appendChild(line);

      const tick = document.createElementNS(ns, "text");
      tick.setAttribute("x", String(padLeft - 6));
      tick.setAttribute("y", (y + 3.5).toFixed(1));
      tick.setAttribute("text-anchor", "end");
      tick.setAttribute("font-size", "10");
      tick.setAttribute("fill", "var(--afh-muted)");
      tick.textContent = String(val);
      svg.appendChild(tick);
    }

    const detailEl = this.shadowRoot?.querySelector('[data-role="chart-detail"]');

    bars.forEach((bar) => {
      const idx = bars.indexOf(bar);
      const centerX = padLeft + idx * slotW + slotW / 2;
      const barH = bar.count > 0 ? Math.max(4, (bar.count / yMax) * plotH) : 0;
      const x = centerX - barW / 2;
      const y = padTop + plotH - barH;

      const group = document.createElementNS(ns, "g");
      group.setAttribute("class", "bar-group");
      group.setAttribute("data-role", "chart-bar");
      group.setAttribute("data-haptic", "light");
      group.setAttribute("data-bar-label", bar.label);
      group.setAttribute("data-bar-count", String(bar.count));

      const titleTag = document.createElementNS(ns, "title");
      titleTag.textContent = bar.tooltip;
      group.appendChild(titleTag);

      const hitRect = document.createElementNS(ns, "rect");
      hitRect.setAttribute("x", (padLeft + idx * slotW).toFixed(1));
      hitRect.setAttribute("y", String(padTop));
      hitRect.setAttribute("width", slotW.toFixed(1));
      hitRect.setAttribute("height", String(plotH + padBottom));
      hitRect.setAttribute("fill", "transparent");
      group.appendChild(hitRect);

      if (barH > 0) {
        const rect = document.createElementNS(ns, "rect");
        rect.setAttribute("class", "bar-rect");
        rect.setAttribute("x", x.toFixed(1));
        rect.setAttribute("y", y.toFixed(1));
        rect.setAttribute("width", String(barW));
        rect.setAttribute("height", barH.toFixed(1));
        rect.setAttribute("rx", "5");
        group.appendChild(rect);

        const valLabel = document.createElementNS(ns, "text");
        valLabel.setAttribute("x", centerX.toFixed(1));
        valLabel.setAttribute("y", Math.max(11, y - 4).toFixed(1));
        valLabel.setAttribute("text-anchor", "middle");
        valLabel.setAttribute("font-size", "10.5");
        valLabel.setAttribute("font-weight", "700");
        valLabel.setAttribute("fill", "var(--afh-text)");
        valLabel.textContent = String(bar.count);
        group.appendChild(valLabel);
      }

      const xLbl = document.createElementNS(ns, "text");
      xLbl.setAttribute("x", centerX.toFixed(1));
      xLbl.setAttribute("y", String(padTop + plotH + 16));
      xLbl.setAttribute("text-anchor", "middle");
      xLbl.setAttribute("font-size", "10");
      xLbl.setAttribute("fill", "var(--afh-muted)");
      const shortText =
        bar.shortLabel.length > 9
          ? `${bar.shortLabel.slice(0, 8)}\u2026`
          : bar.shortLabel;
      xLbl.textContent = shortText;
      group.appendChild(xLbl);

      const showDetail = () => {
        this._activeBarDetail = bar.tooltip;
        if (detailEl) {
          detailEl.textContent = bar.tooltip;
        }
      };
      group.addEventListener("mouseenter", showDetail);
      group.addEventListener("click", showDetail);

      svg.appendChild(group);
    });

    mountEl.appendChild(svg);
  }

  _syncFilterSelectOptions(selectEl, entriesMap, allLabel, selectedVal, sigProp) {
    if (!selectEl) return;
    const entries = [["all", allLabel], ...Array.from(entriesMap.entries())];
    const nextSig = JSON.stringify(entries);
    const isFocusedOrActive =
      this._filterSelectInteracting ||
      this.shadowRoot?.activeElement === selectEl ||
      selectEl.matches?.(":focus-within");
    if (isFocusedOrActive && selectEl.options.length > 0) {
      if (this[sigProp] !== nextSig) {
        this._pendingFilterSelectSync = true;
      }
      return;
    }
    if (this[sigProp] !== nextSig || selectEl.options.length === 0) {
      this[sigProp] = nextSig;
      const frag = document.createDocumentFragment();
      for (const [val, label] of entries) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        if (val === selectedVal) {
          opt.selected = true;
        }
        frag.appendChild(opt);
      }
      selectEl.replaceChildren(frag);
    }
    if (selectEl.value !== selectedVal) {
      selectEl.value = selectedVal;
    }
  }

  _renderView() {
    if (!this._domBuilt || this._pickerPreviewMode) return;

    const titleEl = this.shadowRoot.querySelector('[data-role="card-title"]');
    if (titleEl) {
      titleEl.textContent = this._config.show_header
        ? this._config.title || DEFAULT_CONFIG.title
        : "";
      titleEl.hidden = !this._config.show_header;
    }

    for (const pill of this.shadowRoot.querySelectorAll('[data-role="range-pills"] .range-pill')) {
      pill.dataset.active = String(pill.dataset.range === this._activeRange);
    }
    for (const mBtn of this.shadowRoot.querySelectorAll('[data-role="chart-mode-toggle"] .mode-btn')) {
      mBtn.dataset.active = String(mBtn.dataset.mode === this._activeChartMode);
    }

    const customRow = this.shadowRoot.querySelector('[data-role="custom-dates-row"]');
    if (customRow) {
      customRow.hidden = this._activeRange !== "custom";
    }

    const {
      startMs,
      endMs,
      knownStores,
      effectiveStoreFilter,
      knownShoppers,
      effectiveShopperFilter,
      itemsInRange,
    } = this._computeFilteredData();
    this._selectedStoreId = effectiveStoreFilter;
    this._selectedShopperKey = effectiveShopperFilter;

    const storeSelect = this.shadowRoot.querySelector('[data-role="store-filter"]');
    this._syncFilterSelectOptions(
      storeSelect,
      knownStores,
      "All Stores",
      effectiveStoreFilter,
      "_storeSelectSig"
    );

    const shopperSelect = this.shadowRoot.querySelector('[data-role="shopper-filter"]');
    this._syncFilterSelectOptions(
      shopperSelect,
      knownShoppers,
      "All Shoppers",
      effectiveShopperFilter,
      "_shopperSelectSig"
    );

    const visibleItems = itemsInRange.filter((it) => it.included);
    const totalPurchasesVisible = visibleItems.reduce((acc, it) => acc + it.count, 0);

    const kpiStrip = this.shadowRoot.querySelector('[data-role="kpi-strip"]');
    if (kpiStrip) {
      kpiStrip.innerHTML = "";
      const badges = document.createElement("div");
      badges.className = "kpi-badges";

      const totalBadge = document.createElement("span");
      totalBadge.className = "kpi-badge accent";
      totalBadge.dataset.role = "kpi-total-purchases";
      totalBadge.textContent = `${totalPurchasesVisible} purchase${totalPurchasesVisible === 1 ? "" : "s"}`;

      const itemsBadge = document.createElement("span");
      itemsBadge.className = "kpi-badge";
      itemsBadge.dataset.role = "kpi-visible-items";
      itemsBadge.textContent = `${visibleItems.length} / ${itemsInRange.length} items shown`;

      badges.append(totalBadge, itemsBadge);

      const windowText = document.createElement("span");
      const sFormatted = formatPurchaseDate(startMs, this._hass) || "";
      const eFormatted = formatPurchaseDate(endMs, this._hass) || "";
      windowText.textContent = `${sFormatted} \u2013 ${eFormatted}`;

      kpiStrip.append(badges, windowText);
    }

    const graphMount = this.shadowRoot.querySelector('[data-role="graph-mount"]');
    const detailEl = this.shadowRoot.querySelector('[data-role="chart-detail"]');
    if (graphMount) {
      if (itemsInRange.length === 0) {
        this._renderSvgBarChart(
          graphMount,
          [],
          "No purchased items recorded in this date range yet."
        );
      } else if (visibleItems.length === 0) {
        this._renderSvgBarChart(
          graphMount,
          [],
          "All items below are unchecked \u2014 check an item to display it in the graph."
        );
      } else if (this._activeChartMode === "over_time") {
        const buckets = this._buildTimelineBuckets(startMs, endMs, visibleItems);
        const bars = buckets.map((b) => ({
          label: b.fullLabel,
          shortLabel: b.label,
          count: b.count,
          tooltip: `${b.fullLabel}: ${b.count} purchase${b.count === 1 ? "" : "s"}`,
        }));
        this._renderSvgBarChart(graphMount, bars, "");
      } else {
        const limited = visibleItems.slice(0, this._config.max_bars || 15);
        const bars = limited.map((it) => {
          const lpStr = formatPurchaseDate(it.lastPurchasedTs, this._hass) || "Never";
          const bySuffix = it.lastShopperName ? ` (${it.lastShopperName})` : "";
          return {
            label: it.name,
            shortLabel: it.name,
            count: it.count,
            tooltip: `${it.name} \u00b7 ${it.count}\u00d7 in range \u00b7 Last: ${lpStr}${bySuffix}`,
          };
        });
        this._renderSvgBarChart(graphMount, bars, "");
      }
    }

    if (detailEl) {
      if (this._activeBarDetail) {
        detailEl.textContent = this._activeBarDetail;
      } else if (visibleItems.length > 0) {
        detailEl.textContent =
          this._activeChartMode === "over_time"
            ? "Tap or hover a bar to inspect period totals \u00b7 Uncheck items below to filter"
            : "Tap or hover a bar for item details \u00b7 Uncheck items below to hide from graph";
      } else {
        detailEl.textContent = "";
      }
    }

    const headingEl = this.shadowRoot.querySelector('[data-role="items-heading"]');
    if (headingEl) {
      headingEl.textContent = `Purchased Items (${itemsInRange.length})`;
    }
    const bulkBtns = this.shadowRoot.querySelector('[data-role="bulk-btns"]');
    if (bulkBtns) {
      bulkBtns.hidden = itemsInRange.length === 0;
    }

    const listMount = this.shadowRoot.querySelector('[data-role="history-items-list"]');
    if (listMount) {
      listMount.innerHTML = "";
      if (itemsInRange.length === 0) {
        const emptyRow = document.createElement("div");
        emptyRow.className = "items-empty";
        emptyRow.textContent =
          "Check off items and press Checkout in Aisle Flow to build your purchase history.";
        listMount.appendChild(emptyRow);
      } else {
        for (const item of itemsInRange) {
          const row = document.createElement("div");
          row.className = "history-item-row";
          row.dataset.role = "history-item-row";
          row.dataset.itemKey = item.key;
          row.dataset.included = String(item.included);

          const left = document.createElement("div");
          left.className = "item-left";

          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "item-checkbox";
          cb.dataset.role = "history-item-checkbox";
          cb.dataset.haptic = "light";
          cb.checked = item.included;
          cb.setAttribute("aria-label", `Include ${item.name} in graph`);

          const toggleItemInclusion = () => {
            if (this._hiddenItemKeys.has(item.key)) {
              this._hiddenItemKeys.delete(item.key);
            } else {
              this._hiddenItemKeys.add(item.key);
            }
            this._activeBarDetail = "";
            this._renderView();
          };

          cb.addEventListener("click", (ev) => {
            ev.stopPropagation();
          });
          cb.addEventListener("change", () => {
            toggleItemInclusion();
          });

          const info = document.createElement("div");
          info.className = "item-info";
          const nameLine = document.createElement("div");
          nameLine.className = "item-name-line";
          const nameSpan = document.createElement("span");
          nameSpan.className = "item-name-text";
          nameSpan.textContent = item.name;
          nameLine.appendChild(nameSpan);

          const aisleSpan = document.createElement("span");
          aisleSpan.className = "item-aisle-tag";
          aisleSpan.textContent = item.aisleName;

          info.append(nameLine, aisleSpan);
          left.append(cb, info);

          const right = document.createElement("div");
          right.className = "item-right";

          const countPill = document.createElement("span");
          countPill.className = "count-pill";
          countPill.dataset.role = "history-item-count";
          countPill.textContent = `${item.count}\u00d7`;

          const lastDate = document.createElement("span");
          lastDate.className = "last-date-text";
          lastDate.dataset.role = "history-item-last-date";
          const lpFormatted = formatPurchaseDate(item.lastPurchasedTs, this._hass);
          if (lpFormatted) {
            lastDate.textContent = item.lastShopperName
              ? `Last: ${lpFormatted} \u00b7 ${item.lastShopperName}`
              : `Last: ${lpFormatted}`;
          } else {
            lastDate.textContent = "";
          }

          right.append(countPill, lastDate);
          row.append(left, right);

          row.addEventListener("click", (ev) => {
            if (ev.target === cb) return;
            if (!ev.__forgeHapticHandled) {
              ev.__forgeHapticHandled = true;
              this._haptic("light");
            }
            toggleItemInclusion();
          });

          listMount.appendChild(row);
        }
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Custom Element & Home Assistant Card Picker Registration                   */
/* -------------------------------------------------------------------------- */

if (!customElements.get(EDITOR_TAG)) {
  customElements.define(EDITOR_TAG, AisleFlowHistoryEditor);
}

if (!customElements.get(CARD_TAG)) {
  customElements.define(CARD_TAG, AisleFlowHistoryCard);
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
