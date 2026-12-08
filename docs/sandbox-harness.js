/**
 * forge-ha Static GitHub Pages Home Assistant Sandbox Harness
 *
 * Runs 100% in-memory in any static browser environment (GitHub Pages / local HTTP)
 * with zero external CDN imports:
 *   1. Registers lightweight `<ha-card>` and `<hui-panel-view>` shims + `window.loadCardHelpers()`.
 *   2. Emulates a reference-diffed Home Assistant `hass` object with 5 interactive fake entity
 *      domains (`light`, `weather` + `sun`, `sensor` + `binary_sensor`, `climate`, `media_player`),
 *      localized `formatEntity*` helpers, and `sessionStorage`-backed `frontend/*_user_data`.
 *   3. Emulates Python Custom Integration WebSocket APIs (`<domain>/get_state`, `<domain>/subscribe`,
 *      `<domain>/mutate`, `<domain>/household_users`), custom `<domain>.*` Python services, ACLs, and
 *      authenticated `/api/<domain>/image` uploads & signed URLs in memory.
 */

function deepClone(val) {
  if (val === null || typeof val !== "object") return val;
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(val);
    } catch (_) {}
  }
  return JSON.parse(JSON.stringify(val));
}

function nowIso() {
  return new Date().toISOString();
}

/* -------------------------------------------------------------------------- */
/* 1. Lightweight `<ha-card>`, `<hui-panel-view>` & `loadCardHelpers` Shims   */
/* -------------------------------------------------------------------------- */

if (!customElements.get("ha-card")) {
  class ForgeSandboxHaCard extends HTMLElement {
    static get observedAttributes() {
      return ["header", "outlined"];
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            background: var(--ha-card-background, var(--card-background-color, #ffffff));
            box-shadow: var(--ha-card-box-shadow, 0 2px 6px rgba(0, 0, 0, 0.08));
            box-sizing: border-box;
            border-radius: var(--ha-card-border-radius, 12px);
            color: var(--primary-text-color, #212121);
            display: block;
            transition: all 0.2s ease-out;
            position: relative;
            border-width: var(--ha-card-border-width, 1px);
            border-style: solid;
            border-color: var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.12)));
          }
          .card-header {
            color: var(--ha-card-header-color, var(--primary-text-color, #212121));
            font-family: var(--ha-card-header-font-family, inherit);
            font-size: var(--ha-card-header-font-size, 22px);
            font-weight: 500;
            letter-spacing: -0.012em;
            line-height: 28px;
            padding: 16px 16px 8px;
            display: none;
          }
          :host([header]) .card-header {
            display: block;
          }
        </style>
        <div class="card-header" part="header"></div>
        <slot></slot>
      `;
    }

    connectedCallback() {
      this._syncHeader();
    }

    attributeChangedCallback() {
      this._syncHeader();
    }

    _syncHeader() {
      const el = this.shadowRoot?.querySelector(".card-header");
      if (!el) return;
      const text = this.getAttribute("header") || "";
      el.textContent = text;
      el.style.display = text ? "block" : "none";
    }
  }
  customElements.define("ha-card", ForgeSandboxHaCard);
}

if (!customElements.get("hui-panel-view")) {
  class ForgeSandboxPanelView extends HTMLElement {
    constructor() {
      super();
      this.isPanel = true;
    }
  }
  customElements.define("hui-panel-view", ForgeSandboxPanelView);
}

if (typeof window.loadCardHelpers !== "function") {
  window.loadCardHelpers = async () => ({
    createCardElement(cardConfig) {
      const rawType = String(cardConfig?.type || "");
      const tag = rawType.startsWith("custom:") ? rawType.slice(7) : `hui-${rawType}-card`;
      const el = document.createElement(tag);
      if (typeof el.setConfig === "function") {
        el.setConfig(cardConfig);
      }
      return el;
    },
    showAlertDialog(_el, params) {
      console.info("[sandbox-dialog:alert]", params?.title || "", params?.text || "");
    },
    showConfirmationDialog(_el, params) {
      console.info("[sandbox-dialog:confirm]", params?.title || "", params?.text || "");
      return Promise.resolve(true);
    },
    computeCssColor(color) {
      const known = new Set([
        "primary", "accent", "red", "pink", "purple", "deep-purple", "indigo",
        "blue", "light-blue", "cyan", "teal", "green", "light-green", "lime",
        "yellow", "amber", "orange", "deep-orange", "brown", "grey", "blue-grey",
      ]);
      return known.has(String(color)) ? `var(--${color}-color)` : String(color || "");
    },
    computeCssVariableName(color) {
      return `--${String(color || "primary")}-color`;
    },
  });
}

/* -------------------------------------------------------------------------- */
/* 2. Seed 5 Fake Entity Domains & Registry Context                           */
/* -------------------------------------------------------------------------- */

const USERS = {
  admin: {
    id: "sbx_user_admin_01",
    name: "Alex (Admin)",
    is_owner: true,
    is_admin: true,
    credentials: [{ auth_provider_type: "homeassistant", auth_provider_id: null }],
    mfa_modules: [],
  },
  member: {
    id: "sbx_user_member_02",
    name: "Sam (Household Member)",
    is_owner: false,
    is_admin: false,
    credentials: [{ auth_provider_type: "homeassistant", auth_provider_id: null }],
    mfa_modules: [],
  },
  guest: {
    id: "sbx_user_member_03",
    name: "Taylor (Household Member)",
    is_owner: false,
    is_admin: false,
    credentials: [{ auth_provider_type: "homeassistant", auth_provider_id: null }],
    mfa_modules: [],
  },
};

function buildDefaultFakeStates(extraEntities = {}) {
  const ts = nowIso();
  const makeState = (entity_id, state, attributes) => ({
    entity_id,
    state: String(state),
    attributes: { ...attributes },
    last_changed: ts,
    last_updated: ts,
    context: { id: `sbx_${Math.random().toString(36).slice(2, 10)}`, parent_id: null, user_id: null },
  });

  const base = {
    "light.living_room": makeState("light.living_room", "on", {
      friendly_name: "Living Room Light",
      icon: "mdi:ceiling-light",
      supported_color_modes: ["hs", "brightness"],
      color_mode: "hs",
      brightness: 196,
      hs_color: [199, 78],
      rgb_color: [56, 189, 248],
      supported_features: 32,
    }),
    "weather.home": makeState("weather.home", "partlycloudy", {
      friendly_name: "Home Weather",
      temperature: 21.5,
      temperature_unit: "°C",
      humidity: 54,
      pressure: 1015,
      pressure_unit: "hPa",
      wind_speed: 14.2,
      wind_speed_unit: "km/h",
      wind_bearing: 235,
      visibility: 16,
      visibility_unit: "km",
      supported_features: 3,
    }),
    "sun.sun": makeState("sun.sun", "above_horizon", {
      friendly_name: "Sun",
      elevation: 41.8,
      azimuth: 196.4,
      rising: false,
      next_dawn: new Date(Date.now() + 14 * 3600 * 1000).toISOString(),
      next_setting: new Date(Date.now() + 5 * 3600 * 1000).toISOString(),
    }),
    "sensor.energy_usage": makeState("sensor.energy_usage", "1.84", {
      friendly_name: "Home Power Load",
      unit_of_measurement: "kW",
      device_class: "power",
      state_class: "measurement",
      icon: "mdi:flash",
    }),
    "binary_sensor.motion_occupancy": makeState("binary_sensor.motion_occupancy", "on", {
      friendly_name: "Living Room Occupancy",
      device_class: "occupancy",
      icon: "mdi:motion-sensor",
    }),
    "climate.living_room": makeState("climate.living_room", "heat_cool", {
      friendly_name: "Living Room Thermostat",
      hvac_modes: ["off", "heat", "cool", "heat_cool"],
      hvac_action: "idle",
      current_temperature: 21.4,
      temperature: 22.0,
      target_temp_low: 20.0,
      target_temp_high: 23.5,
      min_temp: 15,
      max_temp: 30,
      target_temp_step: 0.5,
      unit_of_measurement: "°C",
      supported_features: 3,
    }),
    "media_player.lounge_speaker": makeState("media_player.lounge_speaker", "playing", {
      friendly_name: "Lounge Speaker",
      volume_level: 0.48,
      is_volume_muted: false,
      media_content_type: "music",
      media_title: "Solaris Drift",
      media_artist: "Open Home Ensemble",
      media_duration: 248,
      media_position: 84,
      icon: "mdi:speaker-wireless",
      supported_features: 152463,
    }),
  };

  for (const [entityId, rawSpec] of Object.entries(extraEntities || {})) {
    if (!entityId || !entityId.includes(".") || base[entityId]) continue;
    const domain = entityId.split(".")[0];
    if (rawSpec && typeof rawSpec === "object" && rawSpec.state !== undefined) {
      base[entityId] = makeState(entityId, rawSpec.state, {
        friendly_name:
          rawSpec.attributes?.friendly_name ||
          entityId.split(".")[1].replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        ...(rawSpec.attributes || {}),
      });
    } else if (domain === "weather") {
      base[entityId] = makeState(entityId, "sunny", { ...base["weather.home"].attributes, friendly_name: entityId });
    } else if (domain === "light") {
      base[entityId] = makeState(entityId, "on", { ...base["light.living_room"].attributes, friendly_name: entityId });
    } else if (domain === "climate") {
      base[entityId] = makeState(entityId, "heat", { ...base["climate.living_room"].attributes, friendly_name: entityId });
    } else if (domain === "media_player") {
      base[entityId] = makeState(entityId, "paused", { ...base["media_player.lounge_speaker"].attributes, friendly_name: entityId });
    } else if (domain === "binary_sensor" || domain === "switch") {
      base[entityId] = makeState(entityId, "on", { friendly_name: entityId });
    } else {
      base[entityId] = makeState(entityId, "42", { friendly_name: entityId, unit_of_measurement: "%" });
    }
  }

  return base;
}

function buildForecastEntries(weatherStateObj) {
  const baseTemp = Number(weatherStateObj?.attributes?.temperature ?? 21);
  const condCycle = ["sunny", "partlycloudy", "cloudy", "rainy", "partlycloudy", "sunny"];
  const startCond = String(weatherStateObj?.state || "partlycloudy");
  return Array.from({ length: 6 }, (_, idx) => ({
    datetime: new Date(Date.now() + (idx + 1) * 3 * 3600 * 1000).toISOString(),
    condition: idx === 0 ? startCond : condCycle[idx % condCycle.length],
    temperature: Number((baseTemp + Math.sin(idx) * 2.4).toFixed(1)),
    templow: Number((baseTemp - 4.2 + Math.cos(idx) * 1.2).toFixed(1)),
    precipitation_probability: condCycle[idx % condCycle.length].includes("rain") ? 65 : 10,
    wind_speed: Number((Number(weatherStateObj?.attributes?.wind_speed ?? 12) + idx * 1.1).toFixed(1)),
  }));
}

function createPlaceholderImageDataUri(label = "Media") {
  const safe = String(label).replace(/[<>&"]/g, "").slice(0, 22);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180" viewBox="0 0 240 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0284c7"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs><rect width="240" height="180" rx="16" fill="url(#g)"/><circle cx="72" cy="64" r="18" fill="#38bdf8" opacity="0.5"/><path d="M24 148l56-48 42 34 36-26 58 40H24z" fill="#e0f2fe" opacity="0.28"/><text x="120" y="102" text-anchor="middle" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="14" font-weight="700">${safe}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/* -------------------------------------------------------------------------- */
/* 3. Fake Python Custom Integration Store, WS, Service & Media Runtime       */
/* -------------------------------------------------------------------------- */

class FakePythonIntegrationBackend {
  constructor(config, onLog) {
    this.config = config;
    this.domain = config.domain || "";
    this.slug = config.slug || "";
    this.onLog = onLog;
    this.storageSessionKey = `forge_sbx_store_${this.domain || this.slug}`;
    this.mediaMap = new Map();
    this.subscribers = new Set();
    this.processedOps = [];
    this.state = this._loadOrSeedState();
  }

  _normalizeSeedUserIds(node) {
    const knownUserIds = new Set(Object.values(USERS).map((u) => u.id));
    const remap = (val) => {
      if (!val || typeof val !== "object") return val;
      if (Array.isArray(val)) {
        for (const item of val) remap(item);
        return val;
      }
      if (typeof val.owner_id === "string" && val.owner_id && !knownUserIds.has(val.owner_id)) {
        val.owner_id = USERS.admin.id;
        if ("owner_name" in val) val.owner_name = USERS.admin.name;
      }
      if (typeof val.user_id === "string" && val.user_id && !knownUserIds.has(val.user_id)) {
        val.user_id = USERS.admin.id;
        if ("user_name" in val) val.user_name = USERS.admin.name;
      }
      if (Array.isArray(val.shared_user_ids)) {
        val.shared_user_ids = val.shared_user_ids.filter((id) => knownUserIds.has(id));
      }
      for (const child of Object.values(val)) {
        if (child && typeof child === "object") remap(child);
      }
      return val;
    };
    return remap(node);
  }

  _buildDefaultIntegrationSeed() {
    const seeded = deepClone(this.config.initial_integration_state || null);
    if (seeded && typeof seeded === "object") {
      const normalized = this._normalizeSeedUserIds({
        ...seeded,
        revision: Number(seeded.revision || 1),
        global_settings: { admin_control_only: false, ...(seeded.global_settings || {}) },
        card_settings: { ...(seeded.card_settings || {}) },
      });
      return normalized;
    }
    return {
      revision: 1,
      global_settings: { admin_control_only: false },
      card_settings: {},
      records: {
        rec_demo_1: {
          id: "rec_demo_1",
          name: "Sample Household Item",
          title: "Sample Household Item",
          checked: false,
          completed: false,
          quantity: 1,
          category: "General",
          owner_id: USERS.admin.id,
          shared_user_ids: [USERS.member.id, USERS.guest.id],
          updated_at: Date.now(),
        },
      },
    };
  }

  _loadOrSeedState() {
    try {
      const raw = window.sessionStorage.getItem(this.storageSessionKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return this._normalizeSeedUserIds(parsed);
        }
      }
    } catch (_) {}
    return this._buildDefaultIntegrationSeed();
  }

  _persist() {
    try {
      window.sessionStorage.setItem(this.storageSessionKey, JSON.stringify(this.state));
    } catch (_) {}
  }

  reset() {
    try {
      window.sessionStorage.removeItem(this.storageSessionKey);
    } catch (_) {}
    this.mediaMap.clear();
    this.processedOps = [];
    this.state = this._buildDefaultIntegrationSeed();
    this._notifySubscribers();
  }

  resolveSignedMediaUrl(filenameOrUrl) {
    const raw = String(filenameOrUrl || "").split("?")[0];
    const fname = raw.split("/").pop() || "";
    if (!fname) return "";
    if (this.mediaMap.has(fname)) {
      return this.mediaMap.get(fname);
    }
    const placeholder = createPlaceholderImageDataUri(fname.slice(0, 8));
    this.mediaMap.set(fname, placeholder);
    return placeholder;
  }

  _signMediaInSnapshot(snapshot) {
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (typeof node.image_id === "string" && node.image_id) {
        node.image_url = this.resolveSignedMediaUrl(node.image_id);
      } else if (typeof node.image_url === "string" && node.image_url.includes(`/api/${this.domain}/image/`)) {
        node.image_url = this.resolveSignedMediaUrl(node.image_url);
      }
      if (node.image && typeof node.image === "object") {
        const imgId = node.image.image_id || node.image.url;
        if (imgId) {
          node.image.url = this.resolveSignedMediaUrl(imgId);
        }
      }
      for (const child of Object.values(node)) {
        if (child && typeof child === "object") visit(child);
      }
    };
    const out = deepClone(snapshot);
    visit(out);
    return out;
  }

  _userCanAccessEntry(user, entry) {
    if (!entry || typeof entry !== "object") return true;
    if (!entry.owner_id) return true;
    const uid = user?.id || "";
    if (!uid) return true;
    if (entry.owner_id === uid) return true;
    return Array.isArray(entry.shared_user_ids) && entry.shared_user_ids.includes(uid);
  }

  getStateForUser(user) {
    const snapshot = this._signMediaInSnapshot(this.state);
    if (user?.id && Array.isArray(snapshot.lists)) {
      snapshot.lists = snapshot.lists.filter((entry) => this._userCanAccessEntry(user, entry));
    }
    return snapshot;
  }

  subscribe(userGetter, callback) {
    const entry = { userGetter, callback };
    this.subscribers.add(entry);
    try {
      callback(this.getStateForUser(userGetter()));
    } catch (_) {}
    return () => {
      this.subscribers.delete(entry);
    };
  }

  _notifySubscribers() {
    for (const sub of Array.from(this.subscribers)) {
      try {
        sub.callback(this.getStateForUser(sub.userGetter()));
      } catch (_) {}
    }
  }

  async uploadImageFromFormData(formData) {
    const file = formData?.get?.("file");
    const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    const ext = file?.type === "image/jpeg" ? "jpg" : file?.type === "image/webp" ? "webp" : "png";
    const imageId = `${hex}.${ext}`;
    let dataUri = createPlaceholderImageDataUri(file?.name || "Uploaded");
    if (file && typeof FileReader !== "undefined") {
      dataUri = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || dataUri));
        reader.onerror = () => resolve(dataUri);
        reader.readAsDataURL(file);
      });
    }
    this.mediaMap.set(imageId, dataUri);
    this.onLog("HTTP POST", `/api/${this.domain}/image -> ${imageId} (signed data URI)`);
    return { image_id: imageId, url: dataUri };
  }

  _findPrimaryCollectionKey(payload = {}) {
    const excluded = new Set([
      "global_settings",
      "card_settings",
      "processed_ops",
      "schema_version",
      "revision",
      "updated_at",
      "history",
    ]);
    if (typeof payload.collection === "string" && this.state[payload.collection]) {
      return payload.collection;
    }
    if ((payload.store_id || payload.storeId || payload.list_id || payload.listId) && this.state.lists) {
      return "lists";
    }
    // Prefer arrays (e.g. lists, items, tasks) over empty fallback objects
    for (const [k, v] of Object.entries(this.state)) {
      if (excluded.has(k)) continue;
      if (Array.isArray(v)) return k;
    }
    for (const [k, v] of Object.entries(this.state)) {
      if (excluded.has(k)) continue;
      if (v && typeof v === "object" && Object.keys(v).length > 0) return k;
    }
    for (const [k, v] of Object.entries(this.state)) {
      if (excluded.has(k)) continue;
      if (v && typeof v === "object") return k;
    }
    this.state.records = this.state.records || {};
    return "records";
  }

  _cloneDefaultAislesFromSiblings() {
    if (Array.isArray(this.state.lists)) {
      for (const existing of this.state.lists) {
        if (Array.isArray(existing?.visible_aisles) && existing.visible_aisles.length > 0) {
          const defaults = existing.visible_aisles.filter((a) => a && a.is_default !== false);
          if (defaults.length > 0) return deepClone(defaults);
          return deepClone(existing.visible_aisles);
        }
      }
    }
    return [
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
    ];
  }

  _upsertHistoryEntry(storeObj, item, nowTs) {
    if (!Array.isArray(this.state.history)) return null;
    const cleanName = String(item?.name || "").trim();
    if (!cleanName) return null;
    const key = cleanName.toLowerCase().replace(/\s+/g, " ");
    let entry = this.state.history.find((h) => h && h.key === key);
    if (!entry) {
      entry = {
        key,
        name: cleanName,
        default_aisle_id: item.aisle_id || "uncategorized",
        store_aisle_overrides: {},
        last_description: String(item.description || ""),
        last_quantity: String(item.quantity || "1"),
        image: item.image ? deepClone(item.image) : null,
        last_used: nowTs,
        last_purchased: null,
        purchases: [],
      };
      this.state.history.push(entry);
    } else {
      entry.name = cleanName;
      if (item.aisle_id) {
        entry.default_aisle_id = item.aisle_id;
        if (storeObj?.id) {
          entry.store_aisle_overrides = entry.store_aisle_overrides || {};
          entry.store_aisle_overrides[storeObj.id] = item.aisle_id;
        }
      }
      if (item.description !== undefined) entry.last_description = String(item.description || "");
      if (item.quantity !== undefined) entry.last_quantity = String(item.quantity || "1");
      if (item.image !== undefined) entry.image = item.image ? deepClone(item.image) : null;
      entry.last_used = nowTs;
    }
    return entry;
  }

  _checkMutationPermission(user, lowerAct, payload) {
    const isAdmin = Boolean(user?.is_admin);
    if (isAdmin) return;
    const gs = this.state?.global_settings || {};
    const adminLocked = Boolean(gs.admin_control_only);
    const hasGranularLocks =
      "admin_lock_card_settings" in gs ||
      "admin_lock_global_history" in gs ||
      "admin_lock_inlist_history" in gs ||
      "admin_lock_list_creation" in gs;

    const throwUnauth = (msg = "You do not have permission for this action.") => {
      const err = new Error(msg);
      err.code = "unauthorized";
      throw err;
    };

    if (lowerAct === "update_global_settings" || lowerAct === "set_admin_lock") {
      throwUnauth();
    }
    if (!adminLocked) return;

    if (lowerAct === "update_card_settings") {
      if (!hasGranularLocks || gs.admin_lock_card_settings !== false) {
        throwUnauth("Card settings are locked to Home Assistant Administrators.");
      }
      return;
    }
    if (
      lowerAct === "create_store" ||
      lowerAct === "create_list" ||
      lowerAct === "add_store" ||
      lowerAct === "add_list"
    ) {
      if (gs.admin_lock_list_creation === true) {
        throwUnauth("Creating new lists is locked to Home Assistant Administrators.");
      }
      return;
    }
    if (lowerAct === "update_history" || lowerAct === "delete_history") {
      const isInList = String(payload?.source || "") === "inlist";
      if (isInList && gs.admin_lock_inlist_history === true) {
        throwUnauth("Deleting lookup history is locked to Home Assistant Administrators.");
      }
      if (!isInList && gs.admin_lock_global_history !== false) {
        throwUnauth("Managing household history is locked to Home Assistant Administrators.");
      }
    }
  }

  mutate(user, action, payload = {}, opId = null) {
    if (opId && this.processedOps.includes(opId)) {
      return {
        state: this.getStateForUser(user),
        meta: { deduplicated: true, op_id: opId, revision: this.state.revision || 1 },
      };
    }

    const act = String(action || "").trim();
    const lowerAct = act.toLowerCase();
    this._checkMutationPermission(user, lowerAct, payload);

    let extraMeta = {};

    if (lowerAct === "update_global_settings" || lowerAct === "set_admin_lock") {
      this.state.global_settings = {
        ...(this.state.global_settings || {}),
        ...deepClone(payload),
      };
    } else if (lowerAct === "update_card_settings") {
      const cardType = String(payload.card_type || this.slug || "card");
      const cardId = String(payload.card_id || "default");
      const slotKey = `${cardType}:${cardId}`;
      this.state.card_settings = this.state.card_settings || {};
      this.state.card_settings[slotKey] = {
        card_type: cardType,
        card_id: cardId,
        updated_at: Date.now(),
        settings: deepClone(payload.settings || {}),
        base_config: deepClone(payload.base_config || {}),
      };
    } else if (lowerAct === "upsert_record") {
      const id = String(payload.id || `rec_${Date.now().toString(36)}`);
      this.state.records = this.state.records || {};
      this.state.records[id] = { ...(this.state.records[id] || {}), ...deepClone(payload), id };
    } else if (lowerAct === "delete_record") {
      const id = String(payload.id || "");
      if (this.state.records && id) {
        delete this.state.records[id];
      }
    } else {
      extraMeta = this._applyGenericDomainAction(user, lowerAct, payload) || {};
    }

    this.state.revision = Number(this.state.revision || 1) + 1;
    this.state.updated_at = Date.now();
    if (opId) {
      this.processedOps.push(opId);
      if (this.processedOps.length > 256) this.processedOps.shift();
    }
    this._persist();
    const snapshot = this.getStateForUser(user);
    this._notifySubscribers();
    return { state: snapshot, meta: { revision: this.state.revision, ...extraMeta } };
  }

  _applyGenericDomainAction(user, lowerAct, payload) {
    // Intelligent generic reducer for custom integration domain collections (lists, stores, items, aisles, history, records)
    const nowTs = Date.now();
    const listContainer = this.state.lists;
    let targetListId = payload.store_id || payload.storeId || payload.list_id || payload.listId;

    // Support service-style `store` (name or id) lookup when `store_id` is omitted (e.g. `aisle_flow.add_item`)
    if (!targetListId && payload.store && Array.isArray(listContainer)) {
      const needle = String(payload.store).trim().toLowerCase();
      const matched = listContainer.find(
        (l) => l && (String(l.id || "").toLowerCase() === needle || String(l.name || "").toLowerCase().includes(needle))
      );
      if (matched) targetListId = matched.id;
    }

    // 1. Create list / store
    if (
      lowerAct === "create_store" ||
      lowerAct === "add_store" ||
      lowerAct === "create_list" ||
      lowerAct === "add_list" ||
      lowerAct.includes("create_list") ||
      lowerAct.includes("add_list") ||
      lowerAct.includes("create_store") ||
      lowerAct.includes("add_store")
    ) {
      const id = String(payload.id || payload.store_id || payload.list_id || `list_${nowTs.toString(36)}`);
      const newList = {
        id,
        name: String(payload.name || payload.title || "New List").trim() || "New List",
        icon: String(payload.icon || "mdi:cart-outline").trim() || "mdi:cart-outline",
        owner_id: user?.id || USERS.admin.id,
        owner_name: user?.name || USERS.admin.name,
        shared_user_ids: Array.isArray(payload.shared_user_ids) ? deepClone(payload.shared_user_ids) : [],
        visible_aisles: Array.isArray(payload.visible_aisles)
          ? deepClone(payload.visible_aisles)
          : this._cloneDefaultAislesFromSiblings(),
        hidden_aisles: Array.isArray(payload.hidden_aisles) ? deepClone(payload.hidden_aisles) : [],
        items: Array.isArray(payload.items) ? deepClone(payload.items) : [],
      };
      if (Array.isArray(this.state.lists)) {
        const existingIdx = this.state.lists.findIndex((l) => l && l.id === id);
        if (existingIdx >= 0) {
          this.state.lists[existingIdx] = { ...this.state.lists[existingIdx], ...newList };
        } else {
          this.state.lists.push(newList);
        }
      } else {
        this.state.lists = this.state.lists || [];
        if (Array.isArray(this.state.lists)) {
          this.state.lists.push(newList);
        } else {
          this.state.lists[id] = newList;
        }
      }
      return { store_id: id, list_id: id };
    }

    // 2. Global history mutations
    if (lowerAct === "delete_history" && Array.isArray(this.state.history)) {
      const key = String(payload.key || "").trim().toLowerCase();
      if (key) {
        this.state.history = this.state.history.filter((h) => h && h.key !== key);
      }
      return {};
    }
    if (lowerAct === "update_history" && Array.isArray(this.state.history)) {
      const key = String(payload.key || "").trim().toLowerCase();
      const entry = this.state.history.find((h) => h && h.key === key);
      if (entry) {
        if (payload.name !== undefined) {
          entry.name = String(payload.name).trim() || entry.name;
          entry.key = entry.name.toLowerCase().replace(/\s+/g, " ");
        }
        if (payload.default_aisle_id !== undefined) entry.default_aisle_id = String(payload.default_aisle_id);
        if (payload.last_description !== undefined) entry.last_description = String(payload.last_description);
        if (payload.last_quantity !== undefined) entry.last_quantity = String(payload.last_quantity);
        if (payload.image !== undefined) entry.image = payload.image ? deepClone(payload.image) : null;
      }
      return {};
    }

    // 3. Targeted list / store mutations
    if (listContainer && targetListId) {
      const listObj = Array.isArray(listContainer)
        ? listContainer.find((l) => l && l.id === targetListId)
        : listContainer[targetListId];

      if (listObj) {
        listObj.items = Array.isArray(listObj.items) ? listObj.items : [];

        if (
          lowerAct === "delete_store" ||
          lowerAct === "remove_store" ||
          lowerAct.includes("delete_list") ||
          lowerAct.includes("remove_list")
        ) {
          if (Array.isArray(listContainer)) {
            const idx = listContainer.indexOf(listObj);
            if (idx >= 0) listContainer.splice(idx, 1);
          } else {
            delete listContainer[targetListId];
          }
          return {};
        }

        if (lowerAct === "update_store_meta" || lowerAct === "rename_store" || lowerAct === "rename_list") {
          if (payload.name !== undefined) listObj.name = String(payload.name).trim() || listObj.name;
          if (payload.icon !== undefined) listObj.icon = String(payload.icon).trim() || listObj.icon;
          return {};
        }

        if (lowerAct === "set_store_sharing" || lowerAct === "share_list") {
          listObj.shared_user_ids = Array.isArray(listObj.shared_user_ids) ? listObj.shared_user_ids : [];
          if (Array.isArray(payload.shared_user_ids)) {
            listObj.shared_user_ids = Array.from(new Set(payload.shared_user_ids.map(String).filter(Boolean)));
          } else if (payload.target_user_id) {
            const targetUid = String(payload.target_user_id);
            if (payload.shared) {
              if (!listObj.shared_user_ids.includes(targetUid)) listObj.shared_user_ids.push(targetUid);
            } else {
              listObj.shared_user_ids = listObj.shared_user_ids.filter((id) => id !== targetUid);
            }
          }
          return {};
        }

        if (lowerAct === "leave_store" || lowerAct === "leave_list") {
          if (Array.isArray(listObj.shared_user_ids) && user?.id) {
            listObj.shared_user_ids = listObj.shared_user_ids.filter((id) => id !== user.id);
          }
          return {};
        }

        // Aisle management actions
        if (lowerAct === "add_aisle") {
          listObj.visible_aisles = Array.isArray(listObj.visible_aisles) ? listObj.visible_aisles : [];
          const newAisle = {
            id: String(payload.aisle_id || payload.id || `aisle_${nowTs.toString(36)}`),
            name: String(payload.name || "Custom Aisle").trim() || "Custom Aisle",
            is_default: false,
          };
          const uncatIdx = listObj.visible_aisles.findIndex((a) => a && a.id === "uncategorized");
          if (uncatIdx >= 0) {
            listObj.visible_aisles.splice(uncatIdx, 0, newAisle);
          } else {
            listObj.visible_aisles.push(newAisle);
          }
          return {};
        }
        if (lowerAct === "rename_aisle") {
          const aid = String(payload.aisle_id || payload.id || "");
          const target = [...(listObj.visible_aisles || []), ...(listObj.hidden_aisles || [])].find(
            (a) => a && a.id === aid
          );
          if (target && payload.name) target.name = String(payload.name).trim() || target.name;
          return {};
        }
        if (lowerAct === "reorder_aisles" && Array.isArray(payload.order) && Array.isArray(listObj.visible_aisles)) {
          const byId = new Map(listObj.visible_aisles.map((a) => [a.id, a]));
          const reordered = [];
          for (const aid of payload.order) {
            if (byId.has(aid)) {
              reordered.push(byId.get(aid));
              byId.delete(aid);
            }
          }
          for (const rest of byId.values()) reordered.push(rest);
          listObj.visible_aisles = reordered;
          return {};
        }
        if (lowerAct === "hide_aisle" && Array.isArray(listObj.visible_aisles)) {
          const aid = String(payload.aisle_id || "");
          const idx = listObj.visible_aisles.findIndex((a) => a && a.id === aid);
          if (idx >= 0) {
            const [aisle] = listObj.visible_aisles.splice(idx, 1);
            listObj.hidden_aisles = Array.isArray(listObj.hidden_aisles) ? listObj.hidden_aisles : [];
            listObj.hidden_aisles.push(aisle);
            for (const it of listObj.items) {
              if (it.aisle_id === aid) it.aisle_id = "uncategorized";
            }
          }
          return {};
        }
        if (lowerAct === "restore_aisle" && Array.isArray(listObj.hidden_aisles)) {
          const aid = String(payload.aisle_id || "");
          const idx = listObj.hidden_aisles.findIndex((a) => a && a.id === aid);
          if (idx >= 0) {
            const [aisle] = listObj.hidden_aisles.splice(idx, 1);
            listObj.visible_aisles = Array.isArray(listObj.visible_aisles) ? listObj.visible_aisles : [];
            const uncatIdx = listObj.visible_aisles.findIndex((a) => a && a.id === "uncategorized");
            if (uncatIdx >= 0) listObj.visible_aisles.splice(uncatIdx, 0, aisle);
            else listObj.visible_aisles.push(aisle);
          }
          return {};
        }
        if (lowerAct === "delete_aisle" && Array.isArray(listObj.hidden_aisles)) {
          const aid = String(payload.aisle_id || "");
          listObj.hidden_aisles = listObj.hidden_aisles.filter((a) => a && a.id !== aid);
          for (const it of listObj.items) {
            if (it.aisle_id === aid) it.aisle_id = "uncategorized";
          }
          return {};
        }

        // Checkout & Undo
        if (lowerAct.includes("checkout") && !lowerAct.includes("undo")) {
          const requestedIds = Array.isArray(payload.item_ids) ? new Set(payload.item_ids) : null;
          const checked = listObj.items.filter((it) =>
            requestedIds ? requestedIds.has(it.id) : Boolean(it.checked || it.completed)
          );
          const checkoutId = String(payload.checkout_id || `chk_${nowTs.toString(36)}`);
          const purchasedAt = Number(payload.purchased_at) || nowTs;
          this._lastCheckoutBackup = { listId: listObj.id, checkoutId, items: deepClone(checked) };
          const checkedSet = new Set(checked.map((it) => it.id));
          listObj.items = listObj.items.filter((it) => !checkedSet.has(it.id));

          for (const it of checked) {
            const hist = this._upsertHistoryEntry(listObj, it, purchasedAt);
            if (hist) {
              hist.purchases = Array.isArray(hist.purchases) ? hist.purchases : [];
              hist.purchases.push({
                checkout_id: checkoutId,
                ts: purchasedAt,
                store_id: listObj.id,
                store_name: listObj.name,
                quantity: String(it.quantity || "1"),
                user_id: user?.id || USERS.admin.id,
                user_name: user?.name || USERS.admin.name,
              });
              hist.last_purchased = purchasedAt;
            }
          }
          return { checkout_id: checkoutId, checked_out_count: checked.length };
        }

        if (lowerAct.includes("undo")) {
          const restoreItems = Array.isArray(payload.items)
            ? deepClone(payload.items)
            : this._lastCheckoutBackup?.listId === listObj.id
              ? deepClone(this._lastCheckoutBackup.items || [])
              : [];
          const existingIds = new Set(listObj.items.map((it) => it.id));
          for (const it of restoreItems) {
            if (it && !existingIds.has(it.id)) {
              listObj.items.push(it);
            }
          }
          const undoChkId = String(payload.checkout_id || this._lastCheckoutBackup?.checkoutId || "").trim();
          if (undoChkId && Array.isArray(this.state.history)) {
            for (const hist of this.state.history) {
              if (!Array.isArray(hist?.purchases)) continue;
              const nextP = hist.purchases.filter((p) => p && p.checkout_id !== undoChkId);
              if (nextP.length !== hist.purchases.length) {
                hist.purchases = nextP;
                hist.last_purchased = nextP.length > 0 ? nextP[nextP.length - 1].ts : null;
              }
            }
          }
          this._lastCheckoutBackup = null;
          return {};
        }

        // Item actions
        const itemId = payload.item_id || payload.itemId || payload.id;
        if ((lowerAct.includes("delete") || lowerAct.includes("remove")) && itemId) {
          listObj.items = listObj.items.filter((it) => it.id !== itemId);
          return {};
        }
        if ((lowerAct.includes("toggle") || lowerAct.includes("check")) && itemId) {
          const item = listObj.items.find((it) => it.id === itemId);
          if (item) {
            const next = payload.checked !== undefined ? Boolean(payload.checked) : !item.checked;
            item.checked = next;
            item.completed = next;
          }
          return {};
        }
        if (lowerAct === "add_item" || ((lowerAct.includes("add") || lowerAct.includes("create") || lowerAct.includes("upsert")) && !lowerAct.includes("list") && !lowerAct.includes("store"))) {
          const itemName = String(payload.name || payload.item || payload.title || payload.text || "New Item").trim();
          const nameKey = itemName.toLowerCase().replace(/\s+/g, " ");
          const existing =
            (itemId && listObj.items.find((it) => it.id === itemId)) ||
            listObj.items.find((it) => String(it.name || "").trim().toLowerCase().replace(/\s+/g, " ") === nameKey);
          if (existing) {
            existing.checked = false;
            existing.completed = false;
            if (payload.quantity !== undefined) existing.quantity = String(payload.quantity);
            if (payload.description !== undefined) existing.description = String(payload.description);
            if (payload.aisle_id || payload.aisle) existing.aisle_id = String(payload.aisle_id || payload.aisle);
            if (payload.image !== undefined) existing.image = payload.image ? deepClone(payload.image) : null;
            this._upsertHistoryEntry(listObj, existing, nowTs);
          } else {
            const newItem = {
              id: String(itemId || `item_${nowTs.toString(36)}`),
              name: itemName,
              description: String(payload.description || ""),
              quantity: String(payload.quantity ?? "1").trim() || "1",
              aisle_id: String(payload.aisle_id || payload.aisle || payload.dictionary_aisle_id || "uncategorized"),
              image: payload.image ? deepClone(payload.image) : null,
              checked: false,
            };
            listObj.items.push(newItem);
            this._upsertHistoryEntry(listObj, newItem, nowTs);
          }
          return {};
        }
        if (itemId) {
          const item = listObj.items.find((it) => it.id === itemId);
          if (item) {
            if (payload.name !== undefined) item.name = String(payload.name).trim() || item.name;
            if (payload.description !== undefined) item.description = String(payload.description);
            if (payload.quantity !== undefined) item.quantity = String(payload.quantity);
            if (payload.aisle_id !== undefined) item.aisle_id = String(payload.aisle_id);
            if (payload.image !== undefined) item.image = payload.image ? deepClone(payload.image) : null;
            if (payload.checked !== undefined) item.checked = Boolean(payload.checked);
            this._upsertHistoryEntry(listObj, item, nowTs);
            return {};
          }
        }
      }
    }

    // 4. Generic fallback for any other custom integration collection
    const colKey = this._findPrimaryCollectionKey(payload);
    const col = this.state[colKey];
    const recId = String(payload.id || payload.item_id || payload.record_id || `id_${nowTs.toString(36)}`);

    if (Array.isArray(col)) {
      const idx = col.findIndex((entry) => entry && entry.id === recId);
      if (lowerAct.includes("delete") || lowerAct.includes("remove")) {
        if (idx >= 0) col.splice(idx, 1);
      } else if (lowerAct.includes("toggle") && idx >= 0) {
        col[idx].checked = !col[idx].checked;
        col[idx].enabled = !col[idx].enabled;
      } else if (idx >= 0) {
        Object.assign(col[idx], deepClone(payload));
      } else {
        col.push({ id: recId, owner_id: user?.id, ...deepClone(payload) });
      }
    } else if (col && typeof col === "object") {
      if (lowerAct.includes("delete") || lowerAct.includes("remove")) {
        delete col[recId];
      } else if (lowerAct.includes("toggle") && col[recId]) {
        col[recId].checked = !col[recId].checked;
      } else {
        col[recId] = { ...(col[recId] || {}), id: recId, ...deepClone(payload) };
      }
    }
    return {};
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Main Sandbox Controller                                                 */
/* -------------------------------------------------------------------------- */

async function loadJsonConfig() {
  const resp = await fetch("./sandbox-config.json", { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`Failed loading ./sandbox-config.json (HTTP ${resp.status})`);
  }
  return await resp.json();
}

function prioritizeCandidatesForLocation(candidates) {
  const inRepoDocsDir = /\/docs\/(?:index\.html)?$/i.test(window.location.pathname || "");
  return [...candidates].sort((a, b) => {
    const aParent = String(a).startsWith("../");
    const bParent = String(b).startsWith("../");
    if (aParent === bParent) return 0;
    return inRepoDocsDir ? (aParent ? -1 : 1) : (aParent ? 1 : -1);
  });
}

async function importFirstAvailable(candidates) {
  let lastErr = null;
  for (const url of prioritizeCandidatesForLocation(candidates)) {
    try {
      await import(url);
      return url;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Unable to import module from candidates: ${candidates.join(", ")}`);
}

async function bootstrapSandbox() {
  const cfg = await loadJsonConfig();
  const isIntegration = cfg.target_type === "integration";
  const slug = cfg.slug;
  const domain = cfg.domain || slug.replace(/-/g, "_");

  const callLog = [];
  const logListEl = document.getElementById("sbx-log-list");
  const pushLog = (kind, detail) => {
    const entry = { ts: new Date().toLocaleTimeString(), kind, detail };
    callLog.unshift(entry);
    if (callLog.length > 60) callLog.pop();
    if (logListEl) {
      logListEl.innerHTML = callLog
        .slice(0, 30)
        .map(
          (item) =>
            `<div class="sbx-log-item"><strong>[${item.ts}] ${item.kind}:</strong> ${String(item.detail)
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")}</div>`
        )
        .join("");
    }
  };

  document.getElementById("sbx-clear-log-btn")?.addEventListener("click", () => {
    callLog.length = 0;
    if (logListEl) logListEl.innerHTML = "";
  });

  // Update header metadata
  document.title = `${cfg.card_title} — Interactive Home Assistant Sandbox`;
  const titleEl = document.getElementById("sbx-title");
  if (titleEl) titleEl.textContent = cfg.card_title;
  const verEl = document.getElementById("sbx-version-pill");
  if (verEl) verEl.textContent = `v${cfg.version}`;
  const modePill = document.getElementById("sbx-mode-pill");
  if (modePill) {
    modePill.dataset.kind = cfg.target_type;
    modePill.textContent = isIntegration ? `Integration (${domain})` : "Standalone Card";
  }
  const repoLink = document.getElementById("sbx-repo-link");
  if (repoLink && cfg.repo_url) {
    repoLink.href = cfg.repo_url;
  }

  if (isIntegration) {
    const iconBox = document.getElementById("sbx-brand-icon");
    if (iconBox) {
      const inRepoDocsDir = /\/docs\/(?:index\.html)?$/i.test(window.location.pathname || "");
      const primaryIcon = inRepoDocsDir
        ? `../custom_components/${domain}/brand/icon@2x.png`
        : "./brand/icon@2x.png";
      const fallbackIcon = inRepoDocsDir
        ? "./brand/icon@2x.png"
        : `../custom_components/${domain}/brand/icon@2x.png`;
      const img = new Image();
      img.alt = "";
      img.onload = () => {
        iconBox.textContent = "";
        iconBox.appendChild(img);
      };
      img.onerror = () => {
        if (!img.dataset.triedFallback) {
          img.dataset.triedFallback = "1";
          img.src = fallbackIcon;
        }
      };
      img.src = primaryIcon;
    }
    const userWrap = document.getElementById("sbx-user-switcher-wrap");
    if (userWrap) userWrap.hidden = false;
  }

  // Initialize Fake Python Backend if integration
  const pyBackend = isIntegration ? new FakePythonIntegrationBackend(cfg, pushLog) : null;

  // Intercept window.fetch for `/api/<domain>/image` so direct `fetch()` calls in cards work on GH Pages
  if (isIntegration && pyBackend) {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init = {}) => {
      const rawUrl = typeof input === "string" ? input : input?.url || "";
      if (rawUrl.includes(`/api/${domain}/image`)) {
        const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
        if (method === "POST") {
          const uploaded = await pyBackend.uploadImageFromFormData(init?.body);
          return new Response(JSON.stringify(uploaded), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        const resolved = pyBackend.resolveSignedMediaUrl(rawUrl);
        return origFetch(resolved);
      }
      return origFetch(input, init);
    };
  }

  // State machine & reference-diffed `hass` builder
  let activeTheme = "dark";
  let activeUserRole = "admin";
  let activeLayout = "card";
  let activeCardTag = slug;
  let statesMap = buildDefaultFakeStates(cfg.extra_entities || {});
  let autoFluctuateTimer = null;
  let cardEl = null;
  let splitEditorEl = null;

  const getActiveUser = () => USERS[activeUserRole] || USERS.admin;

  const pageBaseDir = new URL("./", window.location.href).href;

  function buildEntityRegistry(states) {
    const reg = {};
    for (const entityId of Object.keys(states)) {
      reg[entityId] = {
        entity_id: entityId,
        name: null,
        icon: states[entityId]?.attributes?.icon || null,
        area_id: "living_room",
        device_id: `dev_${entityId.replace(".", "_")}`,
        platform: domain || "demo",
      };
    }
    return reg;
  }

  const areasRegistry = {
    living_room: { area_id: "living_room", name: "Living Room", floor_id: "ground_floor", icon: "mdi:sofa" },
  };
  const floorsRegistry = {
    ground_floor: { floor_id: "ground_floor", name: "Ground Floor", level: 0 },
  };

  async function handleWsCommand(msg) {
    const wsType = String(msg?.type || "");
    const actionSuffix = wsType === `${domain}/mutate` && msg?.action ? ` (${msg.action})` : "";
    pushLog("WS", `${wsType}${actionSuffix}`);

    if (wsType === "frontend/get_user_data") {
      const key = `forge_sbx_ud_${getActiveUser().id}_${msg.key || "default"}`;
      let val = null;
      try {
        const raw = window.sessionStorage.getItem(key);
        val = raw ? JSON.parse(raw) : null;
      } catch (_) {}
      return { value: val };
    }

    if (wsType === "frontend/set_user_data") {
      const key = `forge_sbx_ud_${getActiveUser().id}_${msg.key || "default"}`;
      try {
        if (msg.value === null || msg.value === undefined) {
          window.sessionStorage.removeItem(key);
        } else {
          window.sessionStorage.setItem(key, JSON.stringify(msg.value));
        }
      } catch (_) {}
      return {};
    }

    if (wsType === "config/area_registry/list") {
      return Object.values(areasRegistry);
    }
    if (wsType === "config/entity_registry/list") {
      return Object.values(buildEntityRegistry(statesMap));
    }
    if (wsType === "lovelace/resources") {
      return [];
    }
    if (wsType === "history/history_during_period" || wsType === "recorder/statistics_during_period") {
      const ids = msg.entity_ids || msg.statistic_ids || ["sensor.energy_usage"];
      const out = {};
      const baseNum = Number(statesMap["sensor.energy_usage"]?.state || 1.8) || 1.8;
      for (const id of ids) {
        out[id] = Array.from({ length: 12 }, (_, idx) => {
          const tsSec = Math.floor((Date.now() - (11 - idx) * 1800 * 1000) / 1000);
          const v = Number((baseNum + Math.sin(idx * 0.7) * 0.65).toFixed(2));
          return { s: String(v), lu: tsSec, mean: v, state: v, start: tsSec * 1000 };
        });
      }
      return out;
    }

    if (isIntegration && pyBackend) {
      if (wsType === `${domain}/get_state`) {
        return pyBackend.getStateForUser(getActiveUser());
      }
      if (wsType === `${domain}/household_users`) {
        return [
          { id: USERS.admin.id, name: USERS.admin.name, is_admin: true },
          { id: USERS.member.id, name: USERS.member.name, is_admin: false },
          { id: USERS.guest.id, name: USERS.guest.name, is_admin: false },
        ];
      }
      if (wsType === `${domain}/mutate`) {
        try {
          const res = pyBackend.mutate(getActiveUser(), msg.action, msg.payload || {}, msg.op_id || null);
          renderBackendInspector();
          pushLog("WS OK", `${msg.action || "mutate"} -> rev ${res?.meta?.revision ?? "?"}`);
          return res;
        } catch (err) {
          pushLog("WS ERROR", `${msg.action || "mutate"}: ${err?.message || err}`);
          throw err;
        }
      }
      if (wsType.startsWith(`${domain}/`)) {
        return pyBackend.getStateForUser(getActiveUser());
      }
    }

    return {};
  }

  async function handleServiceCall(svcDomain, service, serviceData = {}, target = {}) {
    pushLog("Service", `${svcDomain}.${service} ${JSON.stringify(serviceData || {})}`);
    const rawTargetId =
      serviceData?.entity_id ||
      target?.entity_id ||
      (svcDomain === "light"
        ? "light.living_room"
        : svcDomain === "climate"
          ? "climate.living_room"
          : svcDomain === "media_player"
            ? "media_player.lounge_speaker"
            : "");
    const targetIds = Array.isArray(rawTargetId) ? rawTargetId : rawTargetId ? [rawTargetId] : [];

    if (svcDomain === "light") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        const nextState =
          service === "turn_off" ? "off" : service === "toggle" ? (cur.state === "on" ? "off" : "on") : "on";
        const nextAttrs = { ...cur.attributes };
        if (serviceData.brightness !== undefined) nextAttrs.brightness = Number(serviceData.brightness);
        if (serviceData.brightness_pct !== undefined) {
          nextAttrs.brightness = Math.round((Number(serviceData.brightness_pct) / 100) * 255);
        }
        if (Array.isArray(serviceData.rgb_color)) nextAttrs.rgb_color = serviceData.rgb_color;
        if (Array.isArray(serviceData.hs_color)) nextAttrs.hs_color = serviceData.hs_color;
        mutateEntityState(id, nextState, nextAttrs);
      }
      return {};
    }

    if (svcDomain === "climate") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        const nextMode = serviceData.hvac_mode || cur.state;
        const nextAttrs = { ...cur.attributes };
        if (serviceData.temperature !== undefined) nextAttrs.temperature = Number(serviceData.temperature);
        if (serviceData.target_temp_low !== undefined) nextAttrs.target_temp_low = Number(serviceData.target_temp_low);
        if (serviceData.target_temp_high !== undefined) nextAttrs.target_temp_high = Number(serviceData.target_temp_high);
        mutateEntityState(id, nextMode, nextAttrs);
      }
      return {};
    }

    if (svcDomain === "media_player") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        let nextSt = cur.state;
        if (service === "media_play") nextSt = "playing";
        else if (service === "media_pause") nextSt = "paused";
        else if (service === "media_stop") nextSt = "idle";
        else if (service === "media_play_pause") nextSt = cur.state === "playing" ? "paused" : "playing";
        const nextAttrs = { ...cur.attributes };
        if (serviceData.volume_level !== undefined) nextAttrs.volume_level = Number(serviceData.volume_level);
        if (serviceData.is_volume_muted !== undefined) nextAttrs.is_volume_muted = Boolean(serviceData.is_volume_muted);
        mutateEntityState(id, nextSt, nextAttrs);
      }
      return {};
    }

    if (svcDomain === "homeassistant") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        const nextSt =
          service === "turn_off" ? "off" : service === "turn_on" ? "on" : cur.state === "on" ? "off" : "on";
        mutateEntityState(id, nextSt, cur.attributes);
      }
      return {};
    }

    if (svcDomain === "weather" && service === "get_forecasts") {
      const out = {};
      for (const id of targetIds.length ? targetIds : ["weather.home"]) {
        out[id] = { forecast: buildForecastEntries(statesMap[id]) };
      }
      return { response: out };
    }

    if (isIntegration && pyBackend && svcDomain === domain) {
      pyBackend.mutate(getActiveUser(), service, serviceData || {});
      renderBackendInspector();
      return {};
    }

    return {};
  }

  const connectionShim = {
    sendMessagePromise: (msg) => handleWsCommand(msg),
    subscribeMessage: async (callback, subscribeMsg) => {
      const wsType = String(subscribeMsg?.type || "");
      pushLog("WS Subscribe", wsType);
      if (isIntegration && pyBackend && wsType === `${domain}/subscribe`) {
        return pyBackend.subscribe(getActiveUser, callback);
      }
      if (wsType === "weather/subscribe_forecast") {
        const entId = subscribeMsg.entity_id || "weather.home";
        callback({ type: subscribeMsg.forecast_type || "daily", forecast: buildForecastEntries(statesMap[entId]) });
        return () => {};
      }
      return () => {};
    },
    subscribeEvents: async (_cb, eventType) => {
      pushLog("Event Subscribe", eventType || "*");
      return () => {};
    },
  };

  function createHassSnapshot() {
    const darkMode = activeTheme === "dark";
    const devicesRegistry = {};
    for (const entityId of Object.keys(statesMap)) {
      const devId = `dev_${entityId.replace(".", "_")}`;
      devicesRegistry[devId] = {
        id: devId,
        name: statesMap[entityId]?.attributes?.friendly_name || entityId,
        area_id: "living_room",
      };
    }

    return {
      states: statesMap,
      entities: buildEntityRegistry(statesMap),
      devices: devicesRegistry,
      areas: areasRegistry,
      floors: floorsRegistry,
      services: cfg.services || {},
      config: {
        latitude: 37.7749,
        longitude: -122.4194,
        elevation: 12,
        unit_system: {
          length: "km",
          mass: "kg",
          pressure: "hPa",
          temperature: "°C",
          volume: "L",
          wind_speed: "km/h",
        },
        location_name: "Sandbox Home",
        time_zone: "UTC",
        components: ["frontend", "lovelace", "sun", "weather", "light", "climate", "media_player", ...(isIntegration ? [domain] : [])],
        version: "2026.12.0",
        state: "RUNNING",
      },
      user: getActiveUser(),
      themes: {
        default_theme: "default",
        default_dark_theme: null,
        themes: {},
        darkMode,
        theme: "default",
      },
      selectedTheme: { theme: "default", dark: darkMode },
      language: "en",
      selectedLanguage: "en",
      locale: {
        language: "en",
        number_format: "language",
        time_format: "24",
        date_format: "language",
        time_zone: "local",
        first_weekday: "monday",
      },
      panels: {},
      connected: true,
      connection: connectionShim,
      auth: {
        data: {
          hassUrl: pageBaseDir,
          access_token: "sandbox_static_token",
        },
      },
      hassUrl(path = "") {
        const clean = String(path || "");
        if (/^(?:https?:|data:|blob:)/i.test(clean)) return clean;
        return new URL(clean.replace(/^\/+/, ""), pageBaseDir).href;
      },
      callService: handleServiceCall,
      callWS: handleWsCommand,
      callApi: async (method, apiPath, parameters) => {
        pushLog(`API ${method}`, apiPath);
        if (isIntegration && pyBackend && String(apiPath).includes(`${domain}/image`)) {
          if (String(method).toUpperCase() === "POST") {
            return pyBackend.uploadImageFromFormData(parameters);
          }
        }
        return {};
      },
      fetchWithAuth: (path, init) => window.fetch(path, init),
      localize(key) {
        const tail = String(key || "").split(".").pop() || "";
        return tail.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      },
      loadBackendTranslation: async () => (key) => key,
      formatEntityState(stateObj, overrideState) {
        if (!stateObj) return "Unavailable";
        const raw = overrideState !== undefined ? overrideState : stateObj.state;
        const unit = stateObj.attributes?.unit_of_measurement;
        if (unit !== undefined && unit !== "" && !Number.isNaN(Number(raw))) {
          return `${raw} ${unit}`;
        }
        const s = String(raw ?? "");
        return s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Unavailable";
      },
      formatEntityAttributeValue(stateObj, attr, overrideVal) {
        if (!stateObj) return "";
        const val = overrideVal !== undefined ? overrideVal : stateObj.attributes?.[attr];
        if (val === undefined || val === null) return "";
        if (attr.includes("temperature")) {
          return `${val} ${stateObj.attributes?.temperature_unit || stateObj.attributes?.unit_of_measurement || "°C"}`;
        }
        return String(val);
      },
      formatEntityAttributeName(_stateObj, attr) {
        return String(attr || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      },
      formatEntityStateToParts(stateObj, overrideState) {
        const raw = overrideState !== undefined ? overrideState : stateObj?.state ?? "";
        const unit = stateObj?.attributes?.unit_of_measurement;
        const parts = [{ type: "value", value: String(raw) }];
        if (unit) {
          parts.push({ type: "literal", value: " " }, { type: "unit", value: String(unit) });
        }
        return parts;
      },
      formatEntityAttributeValueToParts(stateObj, attr, overrideVal) {
        const val = overrideVal !== undefined ? overrideVal : stateObj?.attributes?.[attr] ?? "";
        return [{ type: "value", value: String(val) }];
      },
      formatEntityName(stateObj, nameSpec, options) {
        if (typeof nameSpec === "string") return nameSpec;
        const friendly = stateObj?.attributes?.friendly_name || stateObj?.entity_id || "";
        if (!nameSpec) return friendly;
        const items = Array.isArray(nameSpec) ? nameSpec : [nameSpec];
        const sep = options?.separator ?? " ";
        const resolved = items
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            if (item.type === "text") return item.text || "";
            if (item.type === "area") return "Living Room";
            if (item.type === "floor") return "Ground Floor";
            return friendly;
          })
          .filter(Boolean);
        return resolved.join(sep) || friendly;
      },
    };
  }

  let currentHass = createHassSnapshot();

  function pushHassToMountedElements() {
    currentHass = createHassSnapshot();
    if (cardEl) {
      cardEl.hass = currentHass;
    }
    if (splitEditorEl) {
      splitEditorEl.hass = currentHass;
    }
    if (window.__FORGE_SANDBOX__) {
      window.__FORGE_SANDBOX__.hass = currentHass;
    }
  }

  function mutateEntityState(entityId, nextState, nextAttributes = null) {
    const prev = statesMap[entityId];
    if (!prev) return;
    const ts = nowIso();
    const updatedObj = {
      ...prev,
      state: String(nextState),
      attributes: nextAttributes ? { ...nextAttributes } : { ...prev.attributes },
      last_changed: String(nextState) !== prev.state ? ts : prev.last_changed,
      last_updated: ts,
    };
    // Reference-diff safe copy: unchanged entities keep their exact object identity!
    statesMap = {
      ...statesMap,
      [entityId]: updatedObj,
    };

    if (entityId === "weather.home" && statesMap["sun.sun"]) {
      const isNight = String(nextState) === "clear-night";
      statesMap = {
        ...statesMap,
        "sun.sun": {
          ...statesMap["sun.sun"],
          state: isNight ? "below_horizon" : "above_horizon",
          attributes: {
            ...statesMap["sun.sun"].attributes,
            elevation: isNight ? -14.2 : 41.8,
          },
          last_updated: ts,
        },
      };
    }

    pushHassToMountedElements();
    renderEntitiesPanel();
  }

  // Import primary and any companion card bundles
  const bundles = Array.isArray(cfg.bundles) && cfg.bundles.length > 0
    ? cfg.bundles
    : [
        {
          tag: slug,
          title: cfg.card_title,
          candidates: isIntegration
            ? [`./frontend/${slug}.js`, `./${domain}_static/${slug}.js`, `../custom_components/${domain}/frontend/${slug}.js`]
            : [`./${slug}.js`, `../${slug}.js`],
        },
      ];

  for (const bundle of bundles) {
    await importFirstAvailable(bundle.candidates);
  }

  if (bundles.length > 1) {
    const switcherWrap = document.getElementById("sbx-card-switcher-wrap");
    const switcher = document.getElementById("sbx-card-switcher");
    if (switcherWrap && switcher) {
      switcherWrap.hidden = false;
      switcher.innerHTML = bundles
        .map((b) => `<option value="${b.tag}">${b.title || b.tag}</option>`)
        .join("");
      switcher.addEventListener("change", () => {
        activeCardTag = switcher.value;
        mountStage();
      });
    }
  }

  const stagePane = document.getElementById("sbx-stage-pane");
  const stageMount = document.getElementById("sbx-stage-mount");
  let activeCardConfigs = {};

  function getCardConfigForTag(tag) {
    if (activeCardConfigs[tag]) return deepClone(activeCardConfigs[tag]);
    const CardCtor = customElements.get(tag);
    let stub = {};
    if (CardCtor && typeof CardCtor.getStubConfig === "function") {
      try {
        stub = CardCtor.getStubConfig(currentHass, Object.keys(statesMap), Object.keys(statesMap)) || {};
      } catch (_) {
        stub = CardCtor.getStubConfig() || {};
      }
    }
    const seeded = {
      type: `custom:${tag}`,
      ...deepClone(stub),
      ...(tag === slug && cfg.initial_card_config ? deepClone(cfg.initial_card_config) : {}),
    };
    if (!seeded.card_id) {
      seeded.card_id = `sandbox_${tag.replace(/-/g, "_")}`;
    }
    activeCardConfigs[tag] = seeded;
    return deepClone(seeded);
  }

  function mountStage() {
    if (!stageMount || !stagePane) return;
    stagePane.dataset.layout = activeLayout;
    stageMount.innerHTML = "";
    splitEditorEl = null;

    let resolvedTag = activeCardTag;
    let CardCtor = customElements.get(resolvedTag);
    if (!CardCtor && Array.isArray(window.customCards) && window.customCards.length > 0) {
      for (const entry of window.customCards) {
        const candTag = String(entry?.type || "").replace(/^custom:/, "");
        if (candTag && customElements.get(candTag)) {
          resolvedTag = candTag;
          activeCardTag = candTag;
          CardCtor = customElements.get(candTag);
          break;
        }
      }
    }
    if (!CardCtor) {
      throw new Error(`Custom element <${activeCardTag}> did not register.`);
    }

    const cardConfig = getCardConfigForTag(resolvedTag);
    const el = document.createElement(resolvedTag);
    el.addEventListener("hass-more-info", (ev) => {
      pushLog("hass-more-info", ev.detail?.entityId || "(none)");
    });

    if (activeLayout === "panel") {
      const panelWrap = document.createElement("hui-panel-view");
      el.isPanel = true;
      el.setConfig(cardConfig);
      panelWrap.appendChild(el);
      stageMount.appendChild(panelWrap);
    } else if (activeLayout === "split-editor") {
      const cardCol = document.createElement("div");
      cardCol.style.minWidth = "0";
      el.setConfig(cardConfig);
      cardCol.appendChild(el);

      const editorCol = document.createElement("div");
      editorCol.className = "sbx-editor-card";
      editorCol.innerHTML = `<h2>Visual Card Editor (&lt;${activeCardTag}-editor&gt;)</h2>`;

      if (typeof CardCtor.getConfigElement === "function") {
        Promise.resolve(CardCtor.getConfigElement()).then((ed) => {
          if (!ed) return;
          splitEditorEl = ed;
          ed.hass = currentHass;
          if (typeof ed.setConfig === "function") {
            ed.setConfig(cardConfig);
          }
          ed.addEventListener("config-changed", (ev) => {
            const nextCfg = ev.detail?.config;
            if (!nextCfg) return;
            activeCardConfigs[activeCardTag] = deepClone(nextCfg);
            pushLog("config-changed", JSON.stringify(nextCfg));
            el.setConfig(deepClone(nextCfg));
            renderBackendInspector();
          });
          editorCol.appendChild(ed);
        });
      }
      stageMount.append(cardCol, editorCol);
    } else {
      el.isPanel = false;
      el.setConfig(cardConfig);
      stageMount.appendChild(el);
    }

    cardEl = el;
    cardEl.hass = currentHass;

    if (window.__FORGE_SANDBOX__) {
      window.__FORGE_SANDBOX__.cardEl = cardEl;
      window.__FORGE_SANDBOX__.activeCardTag = activeCardTag;
    }
    renderBackendInspector();
  }

  /* ------------------------------ UI Controls ---------------------------- */

  function renderEntitiesPanel() {
    const panel = document.getElementById("sbx-entities-panel");
    if (!panel) return;

    const light = statesMap["light.living_room"];
    const weather = statesMap["weather.home"];
    const energy = statesMap["sensor.energy_usage"];
    const motion = statesMap["binary_sensor.motion_occupancy"];
    const climate = statesMap["climate.living_room"];
    const media = statesMap["media_player.lounge_speaker"];

    const weatherConds = ["sunny", "partlycloudy", "cloudy", "rainy", "snowy", "lightning-rainy", "clear-night"];
    const hvacModes = ["off", "heat", "cool", "heat_cool"];
    const lightPresets = [
      { label: "Sky", rgb: [56, 189, 248], hs: [199, 78] },
      { label: "Warm", rgb: [251, 191, 36], hs: [43, 86] },
      { label: "Coral", rgb: [248, 113, 113], hs: [0, 74] },
      { label: "Mint", rgb: [52, 211, 153], hs: [158, 75] },
    ];

    panel.innerHTML = `
      <div class="sbx-entity-box" data-sandbox-entity="light.living_room">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">1. Living Room Light</div>
            <div class="sbx-entity-id">light.living_room</div>
          </div>
          <button type="button" class="sbx-chip" data-act="toggle-light" data-active="${light.state === "on"}">
            ${light.state.toUpperCase()}
          </button>
        </div>
        <div class="sbx-field-row">
          <span>Brightness</span>
          <input type="range" min="0" max="255" step="5" value="${light.attributes.brightness ?? 196}" data-act="light-bri" aria-label="Light Brightness" />
          <span class="sbx-state-badge">${Math.round(((light.attributes.brightness ?? 0) / 255) * 100)}%</span>
        </div>
        <div class="sbx-chip-row">
          ${lightPresets
            .map(
              (p, idx) =>
                `<button type="button" class="sbx-chip" data-act="light-color" data-idx="${idx}">${p.label}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="sbx-entity-box" data-sandbox-entity="weather.home">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">2. Weather &amp; Sun</div>
            <div class="sbx-entity-id">weather.home + sun.sun (${statesMap["sun.sun"]?.state})</div>
          </div>
          <span class="sbx-state-badge">${weather.attributes.temperature}°C</span>
        </div>
        <div class="sbx-field-row">
          <span>Condition</span>
          <select class="sbx-select" data-act="weather-cond" aria-label="Weather Condition">
            ${weatherConds
              .map((c) => `<option value="${c}" ${weather.state === c ? "selected" : ""}>${c}</option>`)
              .join("")}
          </select>
        </div>
        <div class="sbx-field-row">
          <span>Temp</span>
          <input type="range" min="-10" max="42" step="0.5" value="${weather.attributes.temperature}" data-act="weather-temp" aria-label="Outdoor Temperature" />
          <span>Wind ${weather.attributes.wind_speed} km/h</span>
        </div>
      </div>

      <div class="sbx-entity-box" data-sandbox-entity="sensor.energy_usage">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">3. Power Telemetry &amp; Occupancy</div>
            <div class="sbx-entity-id">sensor.energy_usage</div>
          </div>
          <span class="sbx-state-badge">${energy.state === "unavailable" ? "unavailable" : `${energy.state} kW`}</span>
        </div>
        <div class="sbx-field-row">
          <span>Load</span>
          <input type="range" min="0.1" max="9.5" step="0.1" value="${Number(energy.state) || 1.8}" data-act="energy-val" aria-label="Power Load kW" />
        </div>
        <div class="sbx-chip-row">
          <button type="button" class="sbx-chip" data-act="energy-auto" data-active="${Boolean(autoFluctuateTimer)}">Auto-Fluctuate</button>
          <button type="button" class="sbx-chip" data-act="energy-unavail" data-active="${energy.state === "unavailable"}">Unavailable</button>
          <button type="button" class="sbx-chip" data-act="toggle-motion" data-active="${motion.state === "on"}">Occupancy: ${motion.state}</button>
        </div>
      </div>

      <div class="sbx-entity-box" data-sandbox-entity="climate.living_room">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">4. HVAC Thermostat</div>
            <div class="sbx-entity-id">climate.living_room</div>
          </div>
          <span class="sbx-state-badge">${climate.attributes.temperature}°C</span>
        </div>
        <div class="sbx-field-row">
          <span>Mode</span>
          <select class="sbx-select" data-act="climate-mode" aria-label="HVAC Mode">
            ${hvacModes
              .map((m) => `<option value="${m}" ${climate.state === m ? "selected" : ""}>${m}</option>`)
              .join("")}
          </select>
          <input type="range" min="16" max="29" step="0.5" value="${climate.attributes.temperature}" data-act="climate-temp" aria-label="Target Temperature" />
        </div>
      </div>

      <div class="sbx-entity-box" data-sandbox-entity="media_player.lounge_speaker">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">5. Lounge Media Speaker</div>
            <div class="sbx-entity-id">media_player.lounge_speaker</div>
          </div>
          <button type="button" class="sbx-chip" data-act="media-toggle" data-active="${media.state === "playing"}">
            ${media.state}
          </button>
        </div>
        <div class="sbx-field-row">
          <span>${media.attributes.media_title}</span>
          <input type="range" min="0" max="1" step="0.05" value="${media.attributes.volume_level}" data-act="media-vol" aria-label="Speaker Volume" />
        </div>
      </div>
    `;

    panel.querySelector('[data-act="toggle-light"]')?.addEventListener("click", () => {
      handleServiceCall("light", "toggle", { entity_id: "light.living_room" });
    });
    panel.querySelector('[data-act="light-bri"]')?.addEventListener("change", (ev) => {
      handleServiceCall("light", "turn_on", { entity_id: "light.living_room", brightness: Number(ev.target.value) });
    });
    for (const chip of panel.querySelectorAll('[data-act="light-color"]')) {
      chip.addEventListener("click", () => {
        const p = lightPresets[Number(chip.dataset.idx || 0)];
        if (p) {
          handleServiceCall("light", "turn_on", {
            entity_id: "light.living_room",
            rgb_color: p.rgb,
            hs_color: p.hs,
          });
        }
      });
    }
    panel.querySelector('[data-act="weather-cond"]')?.addEventListener("change", (ev) => {
      mutateEntityState("weather.home", ev.target.value);
    });
    panel.querySelector('[data-act="weather-temp"]')?.addEventListener("change", (ev) => {
      mutateEntityState("weather.home", weather.state, {
        ...weather.attributes,
        temperature: Number(ev.target.value),
      });
    });
    panel.querySelector('[data-act="energy-val"]')?.addEventListener("change", (ev) => {
      mutateEntityState("sensor.energy_usage", Number(ev.target.value).toFixed(2));
    });
    panel.querySelector('[data-act="energy-auto"]')?.addEventListener("click", () => {
      if (autoFluctuateTimer) {
        clearInterval(autoFluctuateTimer);
        autoFluctuateTimer = null;
      } else {
        autoFluctuateTimer = setInterval(() => {
          const base = Number(statesMap["sensor.energy_usage"]?.state) || 1.8;
          const next = Math.max(0.2, Math.min(9.2, base + (Math.random() - 0.48) * 0.45));
          mutateEntityState("sensor.energy_usage", next.toFixed(2));
        }, 1600);
      }
      renderEntitiesPanel();
    });
    panel.querySelector('[data-act="energy-unavail"]')?.addEventListener("click", () => {
      mutateEntityState("sensor.energy_usage", energy.state === "unavailable" ? "1.84" : "unavailable");
    });
    panel.querySelector('[data-act="toggle-motion"]')?.addEventListener("click", () => {
      mutateEntityState("binary_sensor.motion_occupancy", motion.state === "on" ? "off" : "on");
    });
    panel.querySelector('[data-act="climate-mode"]')?.addEventListener("change", (ev) => {
      handleServiceCall("climate", "set_hvac_mode", {
        entity_id: "climate.living_room",
        hvac_mode: ev.target.value,
      });
    });
    panel.querySelector('[data-act="climate-temp"]')?.addEventListener("change", (ev) => {
      handleServiceCall("climate", "set_temperature", {
        entity_id: "climate.living_room",
        temperature: Number(ev.target.value),
      });
    });
    panel.querySelector('[data-act="media-toggle"]')?.addEventListener("click", () => {
      handleServiceCall("media_player", "media_play_pause", { entity_id: "media_player.lounge_speaker" });
    });
    panel.querySelector('[data-act="media-vol"]')?.addEventListener("change", (ev) => {
      handleServiceCall("media_player", "volume_set", {
        entity_id: "media_player.lounge_speaker",
        volume_level: Number(ev.target.value),
      });
    });
  }

  function renderBackendInspector() {
    const panel = document.getElementById("sbx-backend-panel");
    if (!panel) return;
    const activeCfg = activeCardConfigs[activeCardTag] || {};

    if (isIntegration && pyBackend) {
      const domainSvcs = Object.keys(cfg.services?.[domain] || {});
      const wsCmds = cfg.ws_commands || [`${domain}/get_state`, `${domain}/subscribe`, `${domain}/mutate`];
      panel.innerHTML = `
        <div class="sbx-entity-box">
          <div class="sbx-entity-head">
            <div class="sbx-entity-name">Simulated Python Integration (\`${domain}\`)</div>
            <span class="sbx-state-badge">rev ${pyBackend.state.revision || 1}</span>
          </div>
          <div class="sbx-entity-id">Active WS: ${wsCmds.join(", ")}</div>
          ${
            domainSvcs.length > 0
              ? `<div class="sbx-chip-row">${domainSvcs
                  .map(
                    (svc) =>
                      `<button type="button" class="sbx-chip" data-run-svc="${svc}">${domain}.${svc}</button>`
                  )
                  .join("")}</div>`
              : ""
          }
          <pre class="sbx-code" data-sandbox-role="integration-store-json">${JSON.stringify(
            pyBackend.state,
            null,
            2
          )}</pre>
        </div>
        <div class="sbx-entity-box">
          <div class="sbx-entity-name">Active Card Config (\`custom:${activeCardTag}\`)</div>
          <pre class="sbx-code">${JSON.stringify(activeCfg, null, 2)}</pre>
        </div>
      `;
      for (const btn of panel.querySelectorAll("[data-run-svc]")) {
        btn.addEventListener("click", () => {
          handleServiceCall(domain, btn.dataset.runSvc, {});
        });
      }
    } else {
      const gridOpts = typeof cardEl?.getGridOptions === "function" ? cardEl.getGridOptions() : null;
      const cardSize = typeof cardEl?.getCardSize === "function" ? cardEl.getCardSize() : null;
      panel.innerHTML = `
        <div class="sbx-entity-box">
          <div class="sbx-entity-head">
            <div class="sbx-entity-name">Card Config (\`custom:${activeCardTag}\`)</div>
            <span class="sbx-state-badge">Size: ${cardSize ?? "?"}</span>
          </div>
          ${
            gridOpts
              ? `<div class="sbx-entity-id">getGridOptions(): ${JSON.stringify(gridOpts)}</div>`
              : ""
          }
          <pre class="sbx-code">${JSON.stringify(activeCfg, null, 2)}</pre>
        </div>
      `;
    }
  }

  // Wire topbar & tab events
  for (const tabBtn of document.querySelectorAll(".sbx-tab")) {
    tabBtn.addEventListener("click", () => {
      const target = tabBtn.dataset.tab;
      for (const b of document.querySelectorAll(".sbx-tab")) {
        b.setAttribute("aria-selected", String(b === tabBtn));
      }
      for (const p of document.querySelectorAll(".sbx-tab-panel")) {
        p.dataset.active = String(p.dataset.panel === target);
      }
    });
  }

  document.getElementById("sbx-theme-btn")?.addEventListener("click", (ev) => {
    activeTheme = activeTheme === "dark" ? "light" : "dark";
    document.documentElement.dataset.haTheme = activeTheme;
    ev.currentTarget.textContent = `Theme: ${activeTheme === "dark" ? "Dark" : "Light"}`;
    pushHassToMountedElements();
  });

  document.getElementById("sbx-sidebar-btn")?.addEventListener("click", () => {
    const ws = document.getElementById("sbx-workspace");
    if (ws) {
      ws.dataset.sidebar = ws.dataset.sidebar === "closed" ? "open" : "closed";
    }
  });

  document.getElementById("sbx-layout-select")?.addEventListener("change", (ev) => {
    activeLayout = ev.target.value;
    mountStage();
  });

  document.getElementById("sbx-grid-cols")?.addEventListener("input", (ev) => {
    const cols = Number(ev.target.value) || 12;
    const px = Math.round((cols / 12) * 620);
    stagePane?.style.setProperty("--sbx-sections-width", `${px}px`);
    const lbl = document.getElementById("sbx-grid-label");
    if (lbl) lbl.textContent = `Sections Grid: ${cols} / 12 columns (${px}px)`;
  });

  document.getElementById("sbx-user-switcher")?.addEventListener("change", (ev) => {
    activeUserRole = ev.target.value;
    pushLog("Auth Switch", `${getActiveUser().name} (is_admin=${getActiveUser().is_admin})`);
    pushHassToMountedElements();
    if (pyBackend) pyBackend._notifySubscribers();
  });

  document.getElementById("sbx-reset-btn")?.addEventListener("click", () => {
    try {
      window.sessionStorage.clear();
      for (const k of Object.keys(window.localStorage)) {
        if (k.includes(slug.replace(/-/g, "_")) || k.includes(slug)) {
          window.localStorage.removeItem(k);
        }
      }
    } catch (_) {}
    statesMap = buildDefaultFakeStates(cfg.extra_entities || {});
    activeCardConfigs = {};
    if (pyBackend) pyBackend.reset();
    pushHassToMountedElements();
    renderEntitiesPanel();
    mountStage();
    pushLog("Reset", "Restored default in-memory entities & card state");
  });

  window.__FORGE_SANDBOX__ = {
    ready: false,
    mode: cfg.target_type,
    slug,
    domain,
    cardEl: null,
    hass: currentHass,
    pyBackend,
    callLog,
    setEntityState: mutateEntityState,
    switchUser(role) {
      activeUserRole = role === "member" ? "member" : "admin";
      const sel = document.getElementById("sbx-user-switcher");
      if (sel) sel.value = activeUserRole;
      pushHassToMountedElements();
      if (pyBackend) pyBackend._notifySubscribers();
    },
    switchTheme(theme) {
      activeTheme = theme === "light" ? "light" : "dark";
      document.documentElement.dataset.haTheme = activeTheme;
      pushHassToMountedElements();
    },
    switchLayout(layout) {
      activeLayout = layout;
      mountStage();
    },
  };

  renderEntitiesPanel();
  mountStage();
  window.__FORGE_SANDBOX__.ready = true;
  document.body.dataset.sandboxReady = "true";
}

bootstrapSandbox().catch((err) => {
  console.error("[forge-ha-sandbox] Failed to initialize sandbox:", err);
  const banner = document.getElementById("sbx-error-banner");
  if (banner) {
    banner.style.display = "block";
    banner.textContent = `Sandbox initialization error: ${err?.message || err}`;
  }
  document.body.dataset.sandboxError = String(err?.message || err);
});
