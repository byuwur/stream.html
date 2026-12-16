/**
 * File: configurator.js
 * Desc: Optional editor, preview, help, theme, saved preferences, and tool catalog.
 * Deps: resource.js, jQuery 4, Bootstrap 5, Select2, Pickr, and SPA.js helpers.
 * Copyright (c) 2026 Andrés Trujillo [Mateus] byUwUr
 *
 * @file Optional editor, preview, help, theme, saved preferences, and tool catalog.
 * Native settings, field factories, validation, and overlay startup belong to resource.js.
 * Removing this script leaves resource rendering functional.
 *
 * File map: preferences and the query preparation hook;
 * field icons and catalog; generated form and JSON editor; URL/preview updates and widgets;
 * help/navigation; conditional validation and editor startup.
 */
(function (global) {
  global.byConfigurator = global.byConfigurator || {};
  const byConfigurator = global.byConfigurator;
  if (byConfigurator.initialized) return;
  byConfigurator.VERSION = "11.2"; // 2026-11-25
  const root = new URL(document.currentScript.dataset.root || ".", document.currentScript.src || location.href);

  const byStream = global.byStream;
  const { readURLParameters, settingsURL, fieldEnabled, colorDigits, parseLocale, parseZone } = byStream;
  let parameterError = "";
  let compressedFields = new Set();
  // ===== SAVED PREFERENCES =====

  function savedEditorTheme() {
    try {
      if (localStorage.getItem("stream.html.theme") === "light") return "light";
    } catch {
      // Storage can be unavailable for local files.
    }
    return "dark";
  }

  const preferencePath = new URL(".", location.href).pathname;
  // Portable distributions share a folder; source pages retain their existing preference keys.
  const preferenceResource = document.currentScript.dataset.preferenceResource;
  const preferenceKey = `stream.html.settings.${encodeURIComponent(preferencePath)}${preferenceResource ? `.${preferenceResource}` : ""}`;
  let savedPreferences = { query: "", advanced: null, collapsed: [] };

  /**
   * Read this resource's editor preferences, validating stored UI state against its fields.
   * Local storage takes precedence over cookies because it also holds oversized/file:// saves.
   * Values remain encoded in query until initResource() passes them through URL validation.
   * @param {ResourceFields} fields Declared resource fields and their validation metadata.
   * @returns {{query: string, advanced: {enabled: boolean, scope: string, fields: Array<string>}|null, collapsed: Array<string>}} Accepted editor preferences, or empty preferences when neither storage location is valid.
   */
  function readPreferences(fields) {
    const candidates = [];
    try {
      candidates.push(localStorage.getItem(preferenceKey));
    } catch {}
    if (location.protocol !== "file:") {
      try {
        candidates.push(decodeURIComponent(global.get_cookie(preferenceKey) || "null"));
      } catch {}
    }
    for (const value of candidates) {
      try {
        const saved = JSON.parse(value);
        if (!saved || typeof saved.query !== "string") continue;
        // Drop saved UI references to fields that this resource no longer declares.
        const advanced = saved.advanced;
        return {
          query: saved.query,
          advanced:
            advanced && typeof advanced.enabled === "boolean" && ["all", "selected"].includes(advanced.scope) && Array.isArray(advanced.fields)
              ? { enabled: advanced.enabled, scope: advanced.scope, fields: advanced.fields.filter((name) => typeof name === "string" && Object.hasOwn(fields, name)) }
              : null,
          collapsed: Array.isArray(saved.collapsed) ? saved.collapsed.filter((section) => typeof section === "string") : []
        };
      } catch {
        // Ignore invalid saved data and try the other storage location.
      }
    }
    return { query: "", advanced: null, collapsed: [] };
  }

  /**
   * Supply saved editor settings before native URL validation without changing the runtime initializer.
   * @param {ResourceDefinition} resource Resource whose fields constrain saved preferences.
   * @returns {string} Explicit query, or the saved query for a bare editor URL.
   */
  byStream.prepareResource = function (resource) {
    savedPreferences = readPreferences(resource.fields);
    return location.search || savedPreferences.query;
  };

  const landing = document.documentElement.classList.contains("stream-home");
  let $ = global.jQuery;
  if (!landing && typeof $ !== "function") {
    console.error("Unable to load configurator dependencies: jQuery is unavailable.");
    document.body.textContent = "Unable to load the configurator. Check your internet connection, then reload.";
    return;
  }

  // ===== EDITOR LAYOUT AND VISIBILITY =====
  /**
   * Measure changed containers together, interpolate their heights, then restore natural sizing.
   * Bootstrap retains height ownership during collapse transitions; newer measurements supersede old ones.
   * @param {Map<HTMLElement, number>} containers Open containers mapped to their heights before content changes.
   * @returns {void}
   */
  function resizeContainers(containers) {
    const targets = [...containers].map(([element, previousHeight]) => ({ container: $(element), previousHeight })).filter(({ container }) => container.is(":visible") && !container.closest(".collapsing").length);
    targets.forEach(({ container }) => container.removeData("heightEffect").removeClass("motion-resize").css("height", ""));
    const changed = targets.map((target) => ({ ...target, height: target.container[0].getBoundingClientRect().height })).filter(({ height, previousHeight }) => Math.abs(height - previousHeight) >= 0.5);
    if (!changed.length) return;
    changed.forEach(({ container, previousHeight }) => container.css("height", `${previousHeight.toFixed(2)}px`));
    void changed[0].container[0].offsetHeight;
    changed.forEach(({ container, height }) => container.addClass("motion-resize").css("height", `${height.toFixed(2)}px`));
    changed.forEach(({ container }) => {
      const animations = container[0].getAnimations().filter((item) => item.transitionProperty === "height");
      const effect = Promise.allSettled(animations.map((item) => item.finished)).then(() => {
        if (container.data("heightEffect") !== effect) return;
        container.removeData("heightEffect").removeClass("motion-resize").css("height", "");
      });
      container.data("heightEffect", effect);
    });
  }

  /**
   * Slide and fade one surface through the same batch path used for conditional fields.
   * @param {HTMLElement|jQuery} element One panel, menu, or conditional field wrapper.
   * @param {boolean} visible Requested final visibility.
   * @returns {Promise<boolean>} Whether this request completed rather than being superseded.
   */
  function setVisible(element, visible) {
    return setVisibility([[element, visible]]);
  }

  /**
   * Separate reads from writes so sibling fields share one container resize and animation start.
   * Departing content becomes inert immediately; each surface retains its own latest-request cleanup.
   * @param {Array<[HTMLElement|jQuery, boolean]>} changes Surfaces paired with their requested visibility.
   * @returns {Promise<boolean>} Whether every request completed without being superseded.
   */
  function setVisibility(changes) {
    const targets = [];
    const pending = [];
    const containers = new Map();
    for (const [element, visible] of changes) {
      const target = $(element);
      if (!target.length) {
        pending.push(Promise.resolve(false));
        continue;
      }
      const showing = !target.prop("hidden") && !target.hasClass("animate__fadeOut");
      if (showing === visible) {
        const effect = target.data("visibilityEffect");
        if (effect) pending.push(effect);
        continue;
      }
      const container = target.parent().closest(".subsection-collapse.show, .accordion-collapse.show, .modal-content, .entry-list")[0];
      if (visible && container && !containers.has(container)) containers.set(container, container.getBoundingClientRect().height);
      targets.push({
        target,
        visible,
        container,
        finished: false,
        height: visible ? 0 : target[0].getBoundingClientRect().height
      });
    }
    if (!targets.length) return Promise.all(pending).then((results) => results.every(Boolean));
    targets.forEach(({ target, visible, height }) => {
      target.css("block-size", visible ? "" : `${height.toFixed(2)}px`);
      target.off(".fieldReveal").removeClass("motion-enter animate__animated animate__fadeIn animate__fadeOut").toggleClass("motion-enter", visible).prop({ hidden: false, inert: !visible });
    });
    void targets[0].target[0].offsetWidth;
    targets.forEach(({ target, visible }) => target.addClass(`animate__animated animate__${visible ? "fadeIn" : "fadeOut"}`));
    resizeContainers(containers);
    const animations = targets.flatMap(({ target, visible }) => target[0].getAnimations().filter((item) => item.animationName === (visible ? "fadeIn" : "fadeOut")));
    const finished = Promise.allSettled(animations.map((item) => item.finished)).then(() => {
      const current = targets.filter((item) => item.target.data("visibilityEffect") === item.effect);
      const heights = new Map();
      current.forEach(({ visible, container }) => {
        if (!visible && container && !heights.has(container)) heights.set(container, container.getBoundingClientRect().height);
      });
      current.forEach((item) => {
        item.target.prop("hidden", !item.visible).css("block-size", "").removeClass("motion-enter animate__animated animate__fadeIn animate__fadeOut").removeData("visibilityEffect");
        item.finished = true;
      });
      resizeContainers(heights);
    });
    targets.forEach((item) => {
      item.effect = finished.then(() => item.finished);
      item.target.data("visibilityEffect", item.effect);
      pending.push(item.effect);
    });
    return Promise.all(pending).then((results) => results.every(Boolean));
  }

  /**
   * Keep feedback text visible until its exit finishes; a newer message cancels that exit.
   * @param {HTMLElement|jQuery|string} element Feedback element or selector.
   * @param {string} message Text to display; empty text hides the feedback.
   * @returns {void}
   */
  function setMessage(element, message) {
    const target = $(element);
    if (message) target.text(message);
    setVisible(target, !!message).then((finished) => {
      if (finished && target.prop("hidden")) target.text("");
    });
  }

  /**
   * Animate Select2's reused dropdown before opening or detaching it.
   * Native selection and positioning remain owned by Select2; one pending exit is allowed per control.
   * @param {HTMLSelectElement|jQuery} select An initialized Select2 control.
   * @returns {void} Binds once; destroyed/replaced widgets cannot complete an old exit.
   */
  byConfigurator.initSelect2Motion = function (select) {
    const jqSelect = $(select);
    if (!jqSelect.data("select2") || jqSelect.data("select2Motion")) return;
    jqSelect.data("select2Motion", true);
    let finishClosing = false;
    jqSelect
      .on("select2:open.streamMotion", () => {
        const dropdown = jqSelect.data("select2").dropdown.$dropdown;
        // Select2 reuses a detached node; replay entry after it has positioned the dropdown.
        dropdown.prop("hidden", true);
        setVisible(dropdown, true);
      })
      .on("select2:closing.streamMotion", (event) => {
        if (finishClosing) return;
        event.preventDefault();
        const widget = jqSelect.data("select2");
        const dropdown = widget.dropdown.$dropdown;
        if (dropdown.prop("inert")) return;
        setVisible(dropdown, false).then((finished) => {
          if (!finished || jqSelect.data("select2") !== widget) return;
          finishClosing = true;
          jqSelect.select2("close");
          finishClosing = false;
          dropdown.prop({ hidden: false, inert: false });
        });
      });
  };

  // ===== FIELD ICONS =====
  /**
   * Explicit resource icons take priority; shared controls use their property or purpose.
   * @param {string} name Field or item identifier.
   * @param {Partial<ResourceField>} [field={}] Metadata whose icon, type, and label guide the fallback.
   * @returns {string} Font Awesome icon class selected from explicit metadata or the shared field rules.
   */
  function fieldIcon(name, field = {}) {
    if (field.icon) return field.icon;
    const PROPERTIES = {
      "font-size": "fa-text-height",
      "font-family": "fa-font",
      "font-weight": "fa-bold",
      "font-style": "fa-italic",
      "text-transform": "fa-font",
      "letter-spacing": "fa-text-width",
      "line-height": "fa-arrows-up-down",
      opacity: "fa-circle-half-stroke",
      "background-color": "fa-fill-drip",
      "border-width": "fa-border-all",
      "border-style": "fa-border-all",
      "border-color": "fa-palette",
      "border-radius": "fa-square",
      padding: "fa-compress",
      "padding-inline": "fa-compress",
      gap: "fa-arrows-left-right-to-line",
      order: "fa-arrow-down-short-wide",
      width: "fa-arrows-left-right",
      "max-width": "fa-arrows-left-right",
      height: "fa-arrows-up-down",
      "max-height": "fa-arrows-up-down",
      left: "fa-arrow-left",
      right: "fa-arrow-right",
      top: "fa-arrow-up",
      bottom: "fa-arrow-down",
      "margin-inline": "fa-arrows-left-right",
      rotate: "fa-rotate",
      scale: "fa-expand",
      "transform-origin": "fa-bullseye",
      "flex-direction": "fa-up-down-left-right",
      "flex-wrap": "fa-layer-group",
      "justify-content": "fa-align-center",
      "align-items": "fa-align-center",
      "animation-duration": "fa-clock",
      "animation-delay": "fa-hourglass-half",
      "animation-iteration-count": "fa-repeat"
    };
    if (PROPERTIES[field.styleProperty]) return PROPERTIES[field.styleProperty];
    const TYPES = {
      keybinding: "fa-keyboard",
      color: "fa-palette",
      font: "fa-font",
      datetime: "fa-calendar-days",
      timezone: "fa-earth-americas",
      timezones: "fa-earth-americas",
      locale: "fa-language",
      entries: "fa-list",
      mapping: "fa-gamepad"
    };
    if (TYPES[field.type]) return TYPES[field.type];
    const key = name.toLowerCase();
    for (const [words, icon] of [
      [["url", "image", "logo"], "fa-image"],
      [["icon", "symbol", "separator"], "fa-icons"],
      [["heading", "title"], "fa-heading"],
      [["account", "handle", "platform"], "fa-at"],
      [["keyboard", "keys", "shortcut"], "fa-keyboard"],
      [["button"], "fa-hand-pointer"],
      [["date", "weekday", "schedule"], "fa-calendar-days"],
      [["time", "duration", "pause", "delay", "interval", "hour", "seconds", "quiet"], "fa-clock"],
      [["color", "gradient", "hue", "tint"], "fa-palette"],
      [["opacity", "strength"], "fa-circle-half-stroke"],
      [["shadow", "glow", "blur"], "fa-cloud"],
      [["font", "weight", "text", "label", "message", "content", "closing"], "fa-font"],
      [["width", "horizontal", "offsetx", "left", "right"], "fa-arrows-left-right"],
      [["height", "vertical", "offsety", "top", "bottom"], "fa-arrows-up-down"],
      [["position", "offset", "placement", "anchor"], "fa-up-down-left-right"],
      [["size", "radius", "padding", "margin", "distance", "length"], "fa-ruler"],
      [["angle", "rotate", "tilt"], "fa-rotate"],
      [["scale", "zoom"], "fa-expand"],
      [["speed", "curve", "ease"], "fa-gauge-high"],
      [["animation", "motion", "pulse", "effect", "transition"], "fa-wand-magic-sparkles"],
      [["loop", "repeat", "cycle"], "fa-repeat"],
      [["layout", "composition", "align", "style", "mode", "shape"], "fa-layer-group"],
      [["excluded"], "fa-eye-slash"],
      [["show", "display", "visible"], "fa-eye"],
      [["count", "number", "seed", "round", "density"], "fa-hashtag"],
      [["name", "player"], "fa-user"]
    ])
      if (words.some((word) => key.includes(word))) return icon;
    return (
      {
        switch: "fa-toggle-on",
        select: "fa-list",
        number: "fa-sliders",
        text: "fa-font",
        textarea: "fa-align-left"
      }[field.type] || "fa-sliders"
    );
  }

  // ===== SHARED TOOL CATALOG =====

  // Shared card, navigation, and release status metadata; only ready: true tools are published.
  byConfigurator.catalog = {
    // Resolve from this script so links also work in downloaded folders and nested deployments.
    root,
    categories: [
      {
        id: "scenes",
        name: "Scenes & cameras",
        icon: "fa-clapperboard"
      },
      {
        id: "interaction",
        name: "Input & interaction",
        icon: "fa-gamepad"
      },
      {
        id: "time",
        name: "Time & planning",
        icon: "fa-clock"
      },
      {
        id: "branding",
        name: "Branding & socials",
        icon: "fa-tags"
      },
      {
        id: "information",
        name: "Text & information",
        icon: "fa-align-left"
      }
    ],
    tools: [
      {
        id: "controller",
        name: "Controller",
        description: "Gamepad or keyboard input with 32 controller models.",
        icon: "fa-gamepad",
        category: "interaction",
        status: "Beta",
        ready: true
      },
      {
        id: "keyboard",
        name: "Keyboard & Mouse",
        description: "Live keyboard, mouse, and optional ephemeral Input History.",
        icon: "fa-keyboard",
        category: "interaction",
        status: "Alpha",
        ready: true
      },
      {
        id: "now-playing",
        name: "Now Playing",
        description: "Display cover art, track details, and progress from an editable demo. Windows media integration is TBD.",
        icon: "fa-record-vinyl",
        category: "information",
        status: "TBD",
        ready: true
      },
      {
        id: "chat",
        name: "Chat",
        description: "Style a four-platform chat demo. Platform connections are TBD.",
        icon: "fa-comments",
        category: "interaction",
        status: "TBD",
        ready: true
      },
      {
        id: "clock",
        name: "Clock",
        description: "Digital, analog, split-flap, and minimal clocks.",
        icon: "fa-clock",
        category: "time",
        status: "Alpha",
        ready: true
      },
      {
        id: "counter",
        name: "Counter",
        description: "Count focused key presses with configurable steps and bounds. Native OBS input is TBD.",
        icon: "fa-hashtag",
        category: "interaction",
        status: "TBD",
        ready: true
      },
      {
        id: "popup",
        name: "Social Popups",
        description: "Animated social accounts from 90+ platforms.",
        icon: "fa-comment",
        category: "branding",
        status: "Beta",
        ready: true
      },
      {
        id: "main",
        name: "Main Scenes",
        description: "Starting, BRB, ending, and intermission scenes.",
        icon: "fa-clapperboard",
        category: "scenes",
        status: "Beta",
        ready: true
      },
      {
        id: "timer",
        name: "Timer / Countdown",
        description: "Countdown or elapsed timer with an optional fixed start.",
        icon: "fa-hourglass-half",
        category: "time",
        status: "Alpha",
        ready: true
      },
      {
        id: "webcam",
        name: "Webcam Frame",
        description: "A transparent frame for your camera.",
        icon: "fa-video",
        category: "scenes",
        status: "Alpha",
        ready: true
      },
      {
        id: "ticker",
        name: "Ticker",
        description: "Scrolling news, commands, and reminders.",
        icon: "fa-align-left",
        category: "information",
        status: "Alpha",
        ready: true
      },
      {
        id: "watermark",
        name: "Watermark",
        description: "Text, monogram, or logo branding.",
        icon: "fa-stamp",
        category: "branding",
        status: "Alpha",
        ready: true
      },
      {
        id: "lower-thirds",
        name: "Lower Thirds",
        description: "Broadcast cards for guests, games, and moments.",
        icon: "fa-id-card",
        category: "branding",
        status: "Alpha",
        ready: true
      },
      {
        id: "panels",
        name: "Stream Panels",
        description: "Design matching channel panels and download named PNG or JPEG images.",
        icon: "fa-table-cells-large",
        category: "branding",
        status: "Beta",
        ready: true
      },
      {
        id: "qr",
        name: "QR / Link Card",
        description: "Locally generated QR codes and link cards.",
        icon: "fa-qrcode",
        category: "information",
        status: "Alpha",
        ready: true
      },
      {
        id: "reminder",
        name: "Periodic Reminder",
        description: "Automatic reminders at set intervals.",
        icon: "fa-bell",
        category: "information",
        status: "Alpha",
        ready: true
      },
      {
        id: "badge",
        name: "Stream Badge",
        description: "Live, AFK, recording, and custom status labels.",
        icon: "fa-tag",
        category: "branding",
        status: "Alpha",
        ready: true
      },
      {
        id: "credits",
        name: "Credits Roll",
        description: "Scrolling credits for your community.",
        icon: "fa-scroll",
        category: "information",
        status: "Alpha",
        ready: true
      },
      {
        id: "schedule",
        name: "Schedule",
        description: "Dated activities with current-segment highlighting.",
        icon: "fa-calendar-days",
        category: "time",
        status: "Alpha",
        ready: true
      },
      {
        id: "sponsors",
        name: "Sponsor Carousel",
        description: "Rotating sponsor logos and messages.",
        icon: "fa-handshake",
        category: "branding",
        status: "Alpha",
        ready: true
      },
      {
        id: "info",
        name: "Info Board",
        description: "Stream rules, game settings, and commands.",
        icon: "fa-circle-info",
        category: "information",
        status: "Alpha",
        ready: true
      },
      {
        id: "effects",
        name: "Screen Effects",
        description: "Rain, snow, confetti, and floating symbols.",
        icon: "fa-wand-magic-sparkles",
        category: "scenes",
        status: "Alpha",
        ready: true
      },
      {
        id: "hud",
        name: "Camera HUD",
        description: "Camera overlay with a recording indicator and timecode.",
        icon: "fa-camera",
        category: "scenes",
        status: "Alpha",
        ready: true
      },
      {
        id: "timeline",
        name: "Progress Timeline",
        description: "Progress between a start and end time.",
        icon: "fa-bars-progress",
        category: "time",
        status: "Alpha",
        ready: true
      },
      {
        id: "randomizer",
        name: "Randomizer",
        description: "Repeatable seeded draws for games, challenges, and choices.",
        icon: "fa-shuffle",
        category: "interaction",
        status: "Alpha",
        ready: true
      },
      {
        id: "quotes",
        name: "Quote Display",
        description: "Rotating quotes, tips, and trivia.",
        icon: "fa-quote-left",
        category: "information",
        status: "Alpha",
        ready: true
      },
      {
        id: "shortcuts",
        name: "Keyboard Shortcut Sheet",
        description: "An editable shortcut guide without keyboard monitoring.",
        icon: "fa-keyboard",
        category: "interaction",
        status: "Alpha",
        ready: true
      }
    ],
    get availableTools() {
      return this.tools.filter(({ ready = false }) => ready);
    }
  };

  // ===== RESOURCE EDITOR LIFECYCLE =====

  /**
   * Build the active resource editor once after initResource() publishes validated settings.
   * The DOM controls own pending form edits; settings holds the last accepted resource values.
   * JSON and URL drafts temporarily take precedence for actions. Landing/overlay pages never build this form.
   * @returns {void}
   */
  byConfigurator.init = function () {
    const resource = window.byStreamResource;
    const jqHost = $("#configurator");
    if (!jqHost.length || !resource || window.byStreamOverlay || jqHost.find("form[data-configurator]").length) return;
    // Switch styles before measuring widgets; renderer styles must not affect the editor shell.
    $("html").addClass("bywr-configurator configure");
    $("body").attr("class", "bg-body text-body m-0");
    $("[data-editor-style]").attr("media", "all").prop("disabled", false);
    $("[data-renderer-style]").prop("disabled", true);
    buildConfigurator(resource, jqHost);
    const jqForm = jqHost.find("form[data-configurator]");
    if (!jqForm.length) return;
    const form = jqForm[0];
    // A label's default click activates the hidden native picker underneath Select2.
    jqHost.on("click", "label", function (event) {
      const select = $(this.control);
      if (!select.hasClass("select2-hidden-accessible") || $(event.target).closest("a, button, input, select, textarea, .select2-container").length) return;
      event.preventDefault();
      if (select.prop("disabled")) return;
      const widget = select.data("select2");
      const focusTarget = widget.$selection.find(".select2-search__field")[0] || widget.$selection[0];
      focusTarget.focus();
    });
    // The local editor previews the controls. Portable editors and overlay frames skip them.
    const localEditor = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
    const siteEditor = !preferenceResource && window.top === window && (localEditor || (location.protocol === "https:" && ["stream.byuwur.co", "controller.byuwur.co"].includes(location.host)));
    if (siteEditor) {
      const END_SCRIPT = "</" + "script>";
      document.body.insertAdjacentHTML(
        "beforeend",
        /* HTML */ `
          <template id="site-analytics-frame">
            <meta name="referrer" content="no-referrer" />
            ${`<script>
            window.dataLayer = [];
            function gtag() { window.dataLayer.push(arguments); }
          ${END_SCRIPT}`}
          </template>
        `
      );
      initSiteAnalytics();
    }
    const fields = jqForm.find("[name]").get();
    // Servers resolve directory URLs to the landing page; downloaded files need its filename.
    const homeURL = new URL(location.protocol === "file:" ? "index.html" : ".", byConfigurator.catalog.root).href;
    const { settings, fields: parameterRules } = resource;
    // One revision invalidates queued edits and in-flight compression or URL decoding.
    let urlGeneration = 0;
    let acceptedGeneration = -1;
    let syncAppearancePreset;
    // Batch canonical field changes until a valid URL is accepted. Imports and presets are one operation.
    const edits = new Map();
    let operation;
    function groupEdit(action, field) {
      edits.clear();
      operation = {
        finish: global.bySiteAnalytics?.begin(action, field),
        previous: savedPreferences.query,
        action
      };
    }
    let preparedJSON = { overrides: "{}", all: "{}" };
    // Keep typed URL drafts authoritative for Copy, Open, and F2.
    let urlEdited = false;
    let jsonEdited = false;
    let previewURL = "";
    const jsonInput = $("#settings-json")[0];
    const imageInputs = new Map();
    const imageOptions = { base64MaxBytes: 16384, providers: [], ...byConfigurator.imageOptions };
    const IMAGE_UPLOAD_ENDPOINT = "https://stream.byuwur.co/upload_image.php";

    // ===== GENERATED FORM =====

    /**
     * Build the shell and native controls directly from resource.fields insertion order.
     * Sections/subsections group their first appearance; resource declarations keep related fields contiguous.
     * Widgets enhance these same controls afterward. Conditional list wrappers include the whole editor.
     * @param {ResourceDefinition} resource Resource metadata, field definitions, defaults, and current settings.
     * @param {jQuery} jqHost jQuery wrapper for the configurator host.
     * @returns {void}
     */
    function buildConfigurator(resource, jqHost) {
      jqHost.html(/* HTML */ `
        <main id="setup" class="animate__animated animate__fadeIn d-flex flex-column vh-100 overflow-hidden">
          <!-- URL toolbar and tool navigation. -->
          <header class="url-toolbar has-overlay light-links d-flex flex-column gap-2 p-2 bg-primary border-bottom sticky-top flex-shrink-0">
            <div class="overlay-vertical-inverted pe-none" aria-hidden="true"></div>
            <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
              <div class="d-flex align-items-center gap-2">
                <a class="home-link flex-shrink-0" href="./" aria-label="stream.HTML home">
                  <!-- <img src="https://byuwur.github.io/stream.html/stream.html.png" alt="" /> -->
                  <img src="${new URL("stream.html.png", root).href}" alt="" />
                </a>
                <div class="tool-switcher position-relative flex-shrink-0 me-2" data-tool="template">
                  <select id="tool-picker" class="form-select rounded-0" aria-label="Choose a tool..." aria-keyshortcuts="Alt+Shift+M"></select>
                </div>
              </div>
              <p class="config-credit d-none d-md-block m-0 ms-auto text-end small text-white">
                © ${new Date().getFullYear()}, Made with
                <i class="fa-solid fa-heart text-danger align-middle" role="img" aria-label="love"></i>
                by
                <a href="https://byuwur.co" target="_blank" rel="noopener" class="text-white link-body-emphasis">BONYUR @byUwUr</a>
              </p>
              <nav class="config-menu d-flex align-items-center gap-2 flex-shrink-0 ms-auto ms-lg-0" aria-label="Configurator menu">
                <a class="btn btn-sm btn-outline-light text-nowrap" href="https://github.com/byuwur/stream.html" target="_blank" rel="noopener" title="Source code">
                  <i class="fa-brands fa-github me-1" aria-hidden="true"></i>
                  GitHub
                </a>
                <a class="portfolio-link d-inline-flex align-items-center" href="https://byuwur.co" target="_blank" rel="noopener" aria-label="Visit BONYUR's portfolio" title="BONYUR @byUwUr">
                  <img src="https://byuwur.github.io/img/logo.png" alt="" />
                </a>
              </nav>
            </div>
            <div class="d-flex align-items-center gap-2">
              <label class="url-field flex-grow-1 overflow-hidden text-body form-label d-flex flex-column gap-1 w-100 m-0" for="overlay-url">
                <span class="visually-hidden">Overlay URL</span>
                <input
                  id="overlay-url"
                  type="url"
                  spellcheck="false"
                  autocomplete="off"
                  class="form-control rounded-0 bg-body-secondary border-secondary-subtle font-monospace small"
                  aria-keyshortcuts="Alt+Shift+U"
                  aria-describedby="copy-status"
                  title="URL edits apply after typing pauses. Press Enter or leave the field to apply immediately." />
              </label>
              <button id="copy-url" class="btn btn-sm btn-light flex-shrink-0 text-nowrap" type="button" aria-keyshortcuts="Alt+Shift+C">
                <i class="fa-solid fa-copy me-2" aria-hidden="true"></i>
                <span class="copy-label">Copy URL</span>
              </button>
              <button class="btn btn-sm btn-outline-light flex-shrink-0 text-nowrap" type="reset" form="overlay-form">
                <i class="fa-solid fa-arrow-rotate-left me-2" aria-hidden="true"></i>
                Reset
              </button>
              <button
                id="advanced-options"
                class="btn btn-sm btn-outline-light flex-shrink-0"
                type="button"
                data-section="advanced"
                data-bs-toggle="tooltip"
                data-bs-placement="bottom"
                data-bs-fallback-placements='["bottom"]'
                title="Advanced options"
                aria-label="Advanced options"
                aria-keyshortcuts="Alt+Shift+A"
                aria-controls="config-help"
                aria-haspopup="dialog">
                <i class="fa-solid fa-gear" aria-hidden="true"></i>
              </button>
            </div>
          </header>
          <div class="setup-layout row g-0 flex-grow-1 flex-column flex-md-row flex-nowrap overflow-auto">
            <!-- Editable settings. -->
            <aside class="settings-panel d-flex flex-column position-relative h-100 flex-shrink-0 col-12 col-md-4 bg-body-tertiary overflow-y-auto border-end" aria-label="Overlay parameters">
              <div class="settings-toolbar flex-shrink-0 sticky-top bg-body-tertiary border-bottom p-3">
                <div class="d-flex align-items-center justify-content-between gap-2">
                  <div class="btn-group btn-group-sm" role="group" aria-label="Settings editor">
                    <button class="btn btn-outline-primary active" type="button" data-settings-view="form" aria-pressed="true" aria-controls="overlay-form">Form</button>
                    <button class="btn btn-outline-secondary" type="button" data-settings-view="json" aria-pressed="false" aria-controls="settings-json-panel">JSON</button>
                  </div>
                  <div class="d-grid">
                    <div id="form-actions" class="motion-layer d-flex gap-2">
                      <button class="btn btn-sm btn-outline-secondary" type="button" data-expand-sections="true" data-bs-toggle="tooltip" title="Expand All" aria-label="Expand All">
                        <i class="fa-solid fa-angles-down" aria-hidden="true"></i>
                      </button>
                      <button class="btn btn-sm btn-outline-secondary" type="button" data-expand-sections="false" data-bs-toggle="tooltip" title="Collapse All" aria-label="Collapse All">
                        <i class="fa-solid fa-angles-up" aria-hidden="true"></i>
                      </button>
                    </div>
                    <button id="copy-json" class="motion-layer btn btn-sm btn-outline-secondary" type="button" hidden>
                      <i class="fa-solid fa-copy me-2" aria-hidden="true"></i>
                      Copy
                    </button>
                  </div>
                </div>
                <label id="json-options" class="form-switch d-flex align-items-center justify-content-between gap-3 ps-0 mt-3 mb-0" hidden>
                  <span>
                    <i class="fa-solid fa-list-check text-primary me-2" aria-hidden="true"></i>
                    Show all fields
                  </span>
                  <input id="json-all-fields" class="form-check-input fs-4 m-0 flex-shrink-0" type="checkbox" role="switch" />
                </label>
              </div>
              <div class="settings-content d-flex flex-column flex-grow-1 p-3">
                <h1 class="h4 flex-shrink-0 mb-1">
                  <i class="fa-solid fa-sliders me-2" aria-hidden="true"></i>
                  This is the form.
                </h1>
                <p class="setup-intro flex-shrink-0 text-body-secondary">Your next overlay starts here. Edit a field and watch the demo preview change.</p>
                <div class="settings-editors d-grid flex-grow-1 position-relative">
                  <form id="overlay-form" data-configurator="" class="settings-editor accordion"></form>
                  <div id="settings-json-panel" class="settings-editor" hidden>
                    <label class="visually-hidden" for="settings-json">Overlay settings JSON</label>
                    <textarea id="settings-json" class="form-control rounded-0 bg-body-secondary font-monospace" rows="20" maxlength="1048576" spellcheck="false" wrap="off" aria-describedby="json-error json-status"></textarea>
                    <p id="json-error" class="small text-danger mt-2 mb-0" role="status" hidden></p>
                    <p id="json-status" class="small text-body-secondary mt-2 mb-0" role="status" hidden></p>
                  </div>
                </div>
              </div>
              <div class="flex-shrink-0 mt-auto">
                <div class="d-flex border-top">
                  <button
                    id="theme-toggle"
                    class="d-inline-flex align-items-center flex-shrink-0 rounded-0 border-0 border-end bg-transparent"
                    type="button"
                    disabled
                    title="Loading theme controls"
                    aria-labelledby="theme-toggle-label"
                    aria-pressed="true">
                    <span id="theme-toggle-label" class="visually-hidden">Dark theme</span>
                    <span class="theme-light" aria-hidden="true">☀︎</span>
                    <span class="theme-dark" aria-hidden="true">☾︎</span>
                  </button>
                  <button type="button" class="accordion-button collapsed px-3 py-2" data-by-submenu="flyout" data-bs-toggle="collapse" data-bs-target="#config-navigation" aria-expanded="false" aria-controls="config-navigation">
                    <i class="fa-solid fa-circle-question me-2" aria-hidden="true"></i>
                    Help &amp; navigation
                  </button>
                </div>
                <nav id="config-navigation" class="footer-links accordion-collapse collapse" aria-label="Page navigation"></nav>
              </div>
              <footer class="project-links flex-shrink-0 border-top px-3 py-2">
                <span>
                  © ${new Date().getFullYear()} ·
                  <a class="link-body-emphasis" href="https://byuwur.co" target="_blank" rel="noopener noreferrer">BONYUR @byUwUr</a>
                </span>
                <ul class="list-unstyled d-flex flex-wrap column-gap-3 mb-0" aria-label="Project information">
                  <li><a class="link-body-emphasis" href="https://byuwur.co/privacy/stream.html" target="_blank" rel="noopener noreferrer">Privacy</a></li>
                  <li><a class="link-body-emphasis" href="https://byuwur.co/cookies/stream.html" target="_blank" rel="noopener noreferrer">Cookies</a></li>
                  <li><a class="link-body-emphasis" href="https://github.com/byuwur/stream.html/blob/main/LICENSE.md" target="_blank" rel="noopener noreferrer">MIT</a></li>
                  <li>
                    <a class="link-body-emphasis" href="https://github.com/byuwur/stream.html" target="_blank" rel="noopener noreferrer">
                      Source
                      <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
                    </a>
                  </li>
                </ul>
                <ul class="list-unstyled d-flex flex-wrap column-gap-3 mb-0 mt-1 pt-1 border-top" aria-label="Support">
                  <li>
                    <a class="link-body-emphasis" href="https://streamlabs.com/byuwur" target="_blank" rel="noopener noreferrer">
                      Tip
                      <i class="fa-solid fa-hand-holding-heart" aria-hidden="true"></i>
                    </a>
                  </li>
                  <li>
                    <a class="link-body-emphasis" href="https://github.com/sponsors/byuwur" target="_blank" rel="noopener noreferrer">
                      Sponsor
                      <i class="fa-brands fa-github" aria-hidden="true"></i>
                    </a>
                  </li>
                  <li>
                    <a class="link-body-emphasis" href="https://twitch.tv/byuwur" target="_blank" rel="noopener noreferrer">
                      Subscribe
                      <i class="fa-brands fa-twitch" aria-hidden="true"></i>
                    </a>
                  </li>
                  <li>
                    <a class="link-body-emphasis" href="https://paypal.me/byuwur" target="_blank" rel="noopener noreferrer">
                      Donate
                      <i class="fa-brands fa-paypal" aria-hidden="true"></i>
                    </a>
                  </li>
                  <li>
                    <a class="link-body-emphasis" href="https://ko-fi.com/byuwur" target="_blank" rel="noopener noreferrer">
                      Buy me a pandebono
                      <i class="fa-solid fa-mug-hot" aria-hidden="true"></i>
                    </a>
                  </li>
                </ul>
                <small class="config-info me-5 me-md-0" data-sidebar-version>app: v${byConfigurator.VERSION} · spa: ${byStream.SPA_VERSION} · resource: v${resource.version}</small>
              </footer>
            </aside>
            <!-- Scaled view of the actual overlay. -->
            <section class="preview-panel h-100 order-first order-md-last col-12 col-md bg-body p-3 d-flex flex-column gap-2" aria-label="Overlay preview">
              <header class="preview-toolbar d-flex justify-content-between align-items-center small">
                <strong>
                  <i class="fa-solid fa-eye me-2" aria-hidden="true"></i>
                  Live preview
                </strong>
                <button id="preview-visibility" type="button" class="btn btn-sm btn-outline-secondary" aria-controls="overlay-preview">Hide overlay</button>
                <a id="preview-url" target="_blank" rel="noopener" class="link-body-emphasis" aria-keyshortcuts="Alt+Shift+O">
                  <i class="fa-solid fa-arrow-up-right-from-square me-2" aria-hidden="true"></i>
                  Open overlay
                </a>
              </header>
              <div id="preview-stage" class="ratio ratio-16x9 flex-grow-1 overflow-hidden border rounded-0 bg-body-secondary">
                <svg id="preview-viewport" viewBox="0 0 1280 720" role="group" aria-label="Scaled overlay preview">
                  <foreignObject width="100%" height="100%">
                    <iframe id="overlay-preview" class="border-0 w-100 h-100 bg-transparent" title="Demo preview"></iframe>
                  </foreignObject>
                </svg>
              </div>
              <!-- Preview update status and reset guidance. -->
              <footer class="preview-footer d-flex flex-wrap justify-content-between gap-2 small text-body-secondary">
                <span id="preview-status">Change a parameter to update the preview.</span>
                <span id="copy-status" role="status" hidden></span>
                <p class="setup-help m-0 ms-auto text-end">Reset restores the settings loaded when you opened this page.</p>
              </footer>
            </section>
          </div>
          <div id="bywr-accessibility" class="uncolor-links bottom-0 flex-column-reverse">
            <a href="#" id="accessibility-toggle" role="button" aria-expanded="false" data-bs-toggle="tooltip" title="Accessibility tools" aria-label="Accessibility tools" aria-controls="bywr-accessibility-buttons">
              <i class="fa-solid fa-universal-access" aria-hidden="true"></i>
            </a>
            <div id="bywr-accessibility-buttons" hidden>
              <a href="javascript:byCommon.accessibilityText('plus');" role="button" data-bs-toggle="tooltip" title="Increase text" aria-label="Increase text">
                <i class="fa-solid fa-magnifying-glass-plus" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityText();" role="button" data-bs-toggle="tooltip" title="Reset text" aria-label="Reset text">
                <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityText('minus');" role="button" data-bs-toggle="tooltip" title="Decrease text" aria-label="Decrease text">
                <i class="fa-solid fa-magnifying-glass-minus" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityMotion();" role="button" data-bs-toggle="tooltip" title="Reduce motion" aria-label="Reduce motion">
                <i class="fa-solid fa-wind" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityDyslexia();" role="button" data-bs-toggle="tooltip" title="Dyslexia font" aria-label="Dyslexia font">
                <i class="fa-solid fa-font" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityWordSpacing();" role="button" data-bs-toggle="tooltip" title="Word spacing" aria-label="Word spacing">
                <i class="fa-solid fa-text-width" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityHighlightLinks();" role="button" data-bs-toggle="tooltip" title="Highlight links" aria-label="Highlight links">
                <i class="fa-solid fa-link" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityHighContrast();" role="button" data-bs-toggle="tooltip" title="High contrast" aria-label="High contrast">
                <i class="fa-solid fa-circle-half-stroke" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityHighContrast('invertchropia');" role="button" data-bs-toggle="tooltip" title="Invert colors" aria-label="Invert colors">
                <i class="fa-solid fa-droplet" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityHighContrast('monochropia');" role="button" data-bs-toggle="tooltip" title="Grayscale" aria-label="Grayscale">
                <i class="fa-solid fa-droplet-slash" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityHighContrast('protanopia');" role="button" data-bs-toggle="tooltip" title="Protanopia filter" aria-label="Protanopia filter">
                <i class="fa-solid fa-eye" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityHighContrast('deuteranopia');" role="button" data-bs-toggle="tooltip" title="Deuteranopia filter" aria-label="Deuteranopia filter">
                <i class="fa-solid fa-eye-slash" aria-hidden="true"></i>
              </a>
              <a href="javascript:byCommon.accessibilityHighContrast('tritanopia');" role="button" data-bs-toggle="tooltip" title="Tritanopia filter" aria-label="Tritanopia filter">
                <i class="fa-solid fa-eye-low-vision" aria-hidden="true"></i>
              </a>
            </div>
          </div>
          <!-- Help navigation. -->
          <footer class="config-footer d-flex flex-column flex-lg-row align-items-center gap-2 border-top p-2 text-body-secondary flex-shrink-0">
            <small class="config-info text-nowrap">configurator v${byConfigurator.VERSION} · resource v${resource.version}</small>
          </footer>
        </main>
      `);
      const toolID = $("html").attr("data-tool");
      const tool = byConfigurator.catalog.tools.find((tool) => tool.id === toolID);
      jqHost.find(".tool-switcher").attr("data-tool", toolID || "template");
      jqHost
        .find("h1")
        .empty()
        .append(
          $(/* HTML */ `
            <i></i>
          `)
            .addClass(`fa-solid ${tool?.icon || "fa-sliders"} me-2`)
            .attr("aria-hidden", "true"),
          $(/* HTML */ `
            <span></span>
          `).text(resource.title)
        );
      if (tool?.status)
        jqHost.find("h1").append(
          $(/* HTML */ `
            <span class="resource-status badge rounded-pill border fw-normal align-middle ms-2"></span>
          `).text(tool.status)
        );
      jqHost.find(".setup-intro").text(resource.description);
      jqHost.find("#preview-viewport").attr("viewBox", `0 0 ${resource.preview.join(" ")}`);
      jqHost.find("#overlay-preview").attr({ title: `${resource.title} preview`, allow: resource.previewAllow || "" });
      const visibility = jqHost.find("#preview-visibility");
      const preview = jqHost.find("#overlay-preview")[0];
      let visible = true;
      visibility.on("click", () => {
        visible = !visible;
        preview.contentWindow.postMessage({ type: "stream-preview-visibility", visible }, location.protocol === "file:" ? "*" : location.origin);
        visibility.text(visible ? "Hide overlay" : "Show overlay");
      });
      $(preview).on("load", () => {
        visible = true;
        visibility.text("Hide overlay");
      });
      // Honor resource section order while keeping controls and their nested groups in declaration order.
      const groups = new Map();
      const subsections = new Map();
      const jqForm = jqHost.find("form");
      const ordered = Object.entries(resource.fields);
      if (resource.sectionOrder)
        ordered.sort(([, a], [, b]) => resource.sectionOrder.indexOf(a.section) - resource.sectionOrder.indexOf(b.section) || a.subsection.length - b.subsection.length || Number(!!b.controlsElement) - Number(!!a.controlsElement));
      for (const [name, field] of ordered) {
        const section = field.section || "Settings";
        if (!groups.has(section)) {
          const id = `section-${groups.size}`;
          const collapsed = savedPreferences.collapsed.includes(section);
          const icon = section === "Appearance" && tool ? tool.icon : fieldIcon(section);
          const group = $(/* HTML */ `
            <section class="accordion-item mb-3 border border-secondary-subtle bg-body"></section>
          `)
            .attr("aria-labelledby", `${id}-toggle`)
            .appendTo(jqForm);
          const heading = $(/* HTML */ `
            <button class="accordion-button p-3 fs-6 fw-semibold text-primary bg-transparent" type="button" data-bs-toggle="collapse" aria-expanded="true"></button>
          `)
            .attr({ id: `${id}-toggle`, "data-bs-target": `#${id}`, "aria-controls": id, "aria-expanded": String(!collapsed) })
            .toggleClass("collapsed", collapsed)
            .text(section);
          heading.prepend(
            $(/* HTML */ `
              <i></i>
            `)
              .addClass(`${resource.sectionIcons?.[section] || `fa-solid ${icon}`} me-2`)
              .attr("aria-hidden", "true")
          );
          $(/* HTML */ `
            <h2 class="accordion-header fs-6 m-0"></h2>
          `)
            .append(heading)
            .appendTo(group);
          const content = $(/* HTML */ `
            <div class="accordion-collapse collapse show"></div>
          `)
            .attr({ id, "aria-labelledby": `${id}-toggle`, "data-config-section": section })
            .toggleClass("show", !collapsed)
            .appendTo(group);
          // Padding belongs inside the collapsing element so its closed height can reach zero.
          groups.set(
            section,
            $(/* HTML */ `
              <div class="accordion-body p-3"></div>
            `).appendTo(content)
          );
        }
        let container = groups.get(section);
        const path = [section];
        for (const title of [field.subsection || []].flat()) {
          path.push(title);
          const key = JSON.stringify(path);
          if (!subsections.has(key)) {
            const id = `subsection-${subsections.size}`;
            const subsection = $(/* HTML */ `
              <section class="field-subsection my-3"></section>
            `)
              .attr("aria-labelledby", `${id}-toggle`)
              .appendTo(container);
            const heading = $(/* HTML */ `
              <button class="accordion-button collapsed px-3 py-2 fs-6 fw-semibold text-primary bg-transparent" type="button" data-bs-toggle="collapse" aria-expanded="false"></button>
            `)
              .attr({ id: `${id}-toggle`, "data-bs-target": `#${id}`, "aria-controls": id })
              .text(title)
              .prepend(
                $(/* HTML */ `
                  <i></i>
                `)
                  .addClass(`fa-solid ${fieldIcon(title)} fa-fw me-2`)
                  .attr("aria-hidden", "true")
              );
            $("<h" + Math.min(6, path.length + 1) + ">")
              .addClass("accordion-header fs-6 m-0")
              .append(heading)
              .appendTo(subsection);
            const content = $(/* HTML */ `
              <div class="subsection-collapse collapse"></div>
            `)
              .attr({ id, "aria-labelledby": `${id}-toggle`, "data-config-subsection": title })
              .appendTo(subsection);
            subsections.set(
              key,
              $(/* HTML */ `
                <div class="px-3 pt-3 pb-1"></div>
              `).appendTo(content)
            );
          }
          container = subsections.get(key);
        }
        if (field.compact) {
          let grid = container.children(".spacing-grid");
          if (!grid.length)
            grid = $(/* HTML */ `
              <div class="spacing-grid"></div>
            `).appendTo(container);
          container = grid;
        }
        const widget = !["switch", "select", "entries", "mapping"].includes(field.type) || (field.type === "select" && (field.choiceButtons || Object.keys(field.options).length <= 3));
        const label = $(
          field.image || widget
            ? /* HTML */ `
                <div class="config-field form-label d-flex flex-column gap-1 w-100 mb-3"></div>
              `
            : /* HTML */ `
                <label class="config-field form-label d-flex flex-column gap-1 w-100 mb-3"></label>
              `
        ).appendTo(container);
        const caption = $(
          field.image || widget
            ? /* HTML */ `
                <label class="field-caption small"></label>
              `
            : /* HTML */ `
                <span class="field-caption small"></span>
              `
        )
          .text(field.label || name)
          .appendTo(label);
        caption.prepend(
          $(/* HTML */ `
            <i></i>
          `)
            .addClass(`fa-solid ${fieldIcon(name, field)} fa-fw text-primary me-2`)
            .attr("aria-hidden", "true")
        );
        let control;
        if (field.type === "select") {
          control = $(/* HTML */ `
            <select class="form-select"></select>
          `);
          for (const [value, title] of Object.entries(field.options)) control[0].add(new Option(title, value));
        } else if (["textarea", "timezones"].includes(field.type)) {
          control = $(/* HTML */ `
            <textarea class="form-control"></textarea>
          `).attr("rows", field.rows || 3);
        } else {
          control = $(`<input class="form-control" />`).attr("type", field.type === "number" ? "number" : field.type === "switch" ? "checkbox" : ["entries", "mapping"].includes(field.type) ? "hidden" : "text");
          if (field.type === "number") control.attr("step", field.step || "any");
          if (field.type === "switch") {
            label.addClass("form-switch ps-0");
            control
              .removeClass("form-control")
              .addClass("form-check-input fs-4 m-0 flex-shrink-0")
              .attr({ role: "switch", value: field.checkedValue ?? 1, "data-unchecked-value": field.uncheckedValue ?? 0 });
          }
        }
        if (field.type !== "switch") control.addClass("rounded-0 bg-body-secondary border-secondary-subtle");
        // These named controls remain the serialization source even when widgets replace their UI.
        control.attr({
          name,
          "data-parameter": field.parameter || name,
          id: field.id || `field-${name}`,
          "data-title": field.label,
          "data-description": field.description || ""
        });
        for (const key of ["min", "max", "maxlength", "placeholder"]) if (field[key] !== undefined && field[key] !== Infinity) control.attr(key, field[key]);
        if (field.optional && !field.placeholder) control.attr("placeholder", field.default === "" ? "Off" : String(field.default));
        if (field.image || widget) caption.attr("for", control.attr("id"));
        control.appendTo(label);
        if (field.type === "switch")
          caption.add(control).wrapAll(/* HTML */ `
            <span class="d-flex align-items-center justify-content-between gap-3"></span>
          `);
        if (field.description)
          $(/* HTML */ `
            <small class="text-body-secondary"></small>
          `)
            .text(field.description)
            .appendTo(label);
        if (field.type === "entries") {
          const editor = $(/* HTML */ `
            <div class="config-field entry-editor mb-3"></div>
          `).appendTo(container);
          label.removeClass("config-field").appendTo(editor);
          $(/* HTML */ `
            <div class="entry-list"></div>
          `).appendTo(editor);
          $(/* HTML */ `
            <button type="button" class="add-entry btn btn-sm btn-outline-primary w-100"></button>
          `)
            .text(field.addLabel || "Add entry")
            .prepend(/* HTML */ `
              <i class="fa-solid fa-plus me-2" aria-hidden="true"></i>
            `)
            .appendTo(editor);
        }
        if (field.type === "mapping")
          $(/* HTML */ `
            <a href="#remap"></a>
          `)
            .text("Configure input mapping")
            .appendTo(label);
        if (field.when)
          (field.type === "entries" ? label.closest(".entry-editor") : label).wrap(/* HTML */ `
            <div class="conditional-field"></div>
          `);
      }
    }

    // ===== URL GENERATION AND PREVIEW =====
    /**
     * Validate the active form/JSON input and update its overlay URL and preview.
     * Commit accepted values to settings, build a sparse readable URL, then optionally compress it.
     * Publish/save only the latest generation; slower async work must not replace newer edits or drafts.
     * @param {boolean} [keepURLDraft=false] Preserve the URL text during automatic application.
     * @returns {Promise<boolean>} Whether the latest URL was generated from valid fields.
     */
    async function generateURL(keepURLDraft = false) {
      // JSON is another input surface for the same controls, never a separate settings store.
      let jsonValid = true;
      if (jsonEdited) {
        const values = readJSONParameters();
        jsonValid = values !== null;
        if (jsonValid) loadSettings(values);
      }
      // Restoring a value can emit change events; capture the revision after those handlers finish.
      fields.forEach(restoreEmptyField);
      const generation = ++urlGeneration;
      // Event handlers can pass a jQuery event; only explicit true preserves the draft.
      urlEdited = keepURLDraft === true;
      $("#overlay-url")[0].setCustomValidity("");
      syncFieldVisibility();
      // Check every field so all invalid sections are revealed, rather than stopping at the first.
      const valid = fields.map(validField).every(Boolean) && jsonValid;
      if (!valid) {
        $("#overlay-url").val("");
        $("#preview-url").removeAttr("href");
        $("#copy-url").prop("disabled", true);
        $("#url-summary").text("Fix the highlighted parameter to generate a URL.");
        updateOverlayPreview(null);
        return false;
      }
      const values = new URLSearchParams();
      for (const input of fields) {
        const value = input.type === "checkbox" ? (input.checked ? input.value : input.dataset.uncheckedValue) : input.value;
        values.set(input.name, value);
      }
      byStream.applyParameters(parameterRules, settings, values);
      // Always derive compression from the same sparse readable URL used by ordinary links.
      const readableURL = settingsURL(resource, settings);
      syncAppearancePreset?.(readableURL.searchParams);
      let url = readableURL;
      let summary = `${url.href.length.toLocaleString()} characters. Parameters remain readable.`;
      const scope = $('input[name="compression-scope"]:checked').val();
      const selected = $("[data-compress-field]:checked")
        .map((_, input) => parameterRules[input.value].parameter || input.value)
        .get()
        .filter((name) => readableURL.searchParams.has(name));
      if ($("#short-url").prop("checked") && scope === "selected" && !selected.length) {
        summary = `${url.href.length.toLocaleString()} characters. Select a field included in the URL to compress.`;
      } else if ($("#short-url").prop("checked")) {
        $("#copy-url").prop("disabled", true);
        $("#url-summary").text("Generating a shorter URL...");
        try {
          const shorterURL = new URL(readableURL);
          if (scope === "selected") {
            for (const name of selected) {
              const value = readableURL.searchParams.get(name);
              const text = value.startsWith("raw:") ? value.slice(4) : value;
              shorterURL.searchParams.set(name, `dr:${await global.compress_url_data(text)}`);
            }
          } else {
            const compressed = await global.compress_url_data(readableURL.search.slice(1));
            shorterURL.search = new URLSearchParams({ data: compressed }).toString();
          }
          // Restore the literal colon in dr: and raw: value prefixes after URLSearchParams encodes it.
          shorterURL.search = shorterURL.search.replaceAll("=dr%3A", "=dr:").replaceAll("=raw%3A", "=raw:");
          if (shorterURL.href.length < readableURL.href.length) {
            url = shorterURL;
            const saving = Math.round((1 - url.href.length / readableURL.href.length) * 100);
            summary = `${url.href.length.toLocaleString()} characters · ${saving}% shorter.`;
            summary += scope === "selected" ? ` ${selected.length} ${selected.length === 1 ? "field" : "fields"} compressed; other parameters stay readable.` : " Required fields and overrides are included.";
          } else summary = `${url.href.length.toLocaleString()} characters. The readable URL is already shorter.`;
        } catch (error) {
          console.warn("Unable to shorten the overlay URL:", error);
          summary = `Shorter URLs are unavailable. Using the readable URL (${url.href.length.toLocaleString()} characters).`;
        }
      }
      // Compression can finish out of order; only the latest edit may publish or save its URL.
      if (generation !== urlGeneration) return false;
      // Save switch states beside retained drafts so legacy URL inference cannot enable them on reopening.
      const preferenceValues = new URLSearchParams(url.search);
      for (const [name, field] of Object.entries(parameterRules)) {
        if (field.type !== "switch" && (!field.retainInactive || fieldEnabled(parameterRules, settings, name))) continue;
        let value = typeof settings[name] === "object" ? JSON.stringify(settings[name]) : String(settings[name]);
        if (field.type === "color") value = colorDigits(value);
        if (value.startsWith("dr:") || value.startsWith("raw:")) value = `raw:${value}`;
        preferenceValues.set(field.parameter || name, value);
      }
      const query = preferenceValues.toString();
      if (operation) {
        if (operation.previous !== query || operation.action === "resource_loaded") operation.finish?.();
      } else {
        for (const [name, edit] of edits) {
          if (edit.previous !== JSON.stringify(settings[name])) edit.finish();
        }
      }
      edits.clear();
      operation = null;
      savePreferences(query);
      if (!urlEdited) $("#overlay-url").val(url.href);
      $("#url-summary").text(summary);
      $("#preview-url").attr("href", url.href);
      $("#copy-url .copy-label").text("Copy URL");
      setMessage("#copy-status", "");
      $("#copy-url").prop("disabled", false);
      prepareJSON();
      acceptedGeneration = generation;
      // Changing share-link compression alone should not reload the live overlay.
      updateOverlayPreview(readableURL.href);
      syncJSON();
      return true;
    }

    // ===== JSON EDITOR =====
    /**
     * Validate the complete JSON draft before changing any controls or accepted settings.
     * Use resource field IDs and native values; missing keys reset to resource defaults when loaded.
     * @returns {URLSearchParams|null} Validated field values, or null with an error beside the editor.
     */
    function readJSONParameters() {
      let error = "";
      let values;
      try {
        if (jsonInput.value.length > jsonInput.maxLength) throw new Error("Keep settings JSON under 1 MiB.");
        const data = JSON.parse(jsonInput.value);
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Enter a JSON object with setting IDs as keys.");
        values = new URLSearchParams();
        const published = new Map(Object.entries(parameterRules).map(([name, field]) => [field.parameter || name, name]));
        for (const [name, field] of Object.entries(parameterRules)) if (field.legacyParameter) published.set(field.legacyParameter, name);
        for (const [key, value] of Object.entries(data)) {
          const name = published.get(key) || key;
          const rule = Object.hasOwn(parameterRules, name) ? parameterRules[name] : null;
          if (!rule && !resource.legacyFields?.includes(name)) throw new Error(`Unknown setting: ${name}.`);
          if (value === null || (rule && typeof value === "object" && typeof rule.default !== "object")) throw new Error(`Invalid value for ${rule?.label || name} (${name}).`);
          // Older full exports included defaults for the container alongside the user's item settings.
          if (key === name && rule?.legacyParameter && Object.hasOwn(data, rule.legacyParameter) && String(value) === String(rule.default)) continue;
          values.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
        }
        values = byStream.internalParameters(parameterRules, values);
        resource.normalizeParameters?.(values);
        for (const [name, value] of values) {
          if (!Object.hasOwn(parameterRules, name)) continue;
          const rule = parameterRules[name];
          let text = value;
          if (rule.type === "number" && text.trim() && Number.isFinite(Number(text))) text = String(Math.max(rule.min ?? -Infinity, Math.min(rule.max ?? Infinity, Number(text))));
          if (!byStream.validParameter(parameterRules, name, text)) {
            throw new Error(`Invalid value for ${rule.label || name} (${name}).`);
          }
          values.set(name, text);
        }
      } catch (failure) {
        error = failure.message;
      }
      jsonInput.setCustomValidity(error);
      $(jsonInput).toggleClass("is-invalid", !!error).attr("aria-invalid", String(!!error));
      setMessage("#json-error", error);
      return error ? null : values;
    }

    /**
     * Prepare both JSON views with each accepted URL; switching views never serializes settings.
     * Required overlay fields stay in both views, preserving native values and list order.
     * @returns {void}
     */
    function prepareJSON() {
      const included = settingsURL(resource, settings).searchParams;
      const entries = Object.entries(parameterRules).map(([name, rule]) => [rule.parameter || name, settings[name]]);
      preparedJSON = {
        overrides: JSON.stringify(Object.fromEntries(entries.filter(([name]) => included.has(name))), null, 2),
        all: JSON.stringify(Object.fromEntries(entries), null, 2)
      };
    }

    /**
     * Display prepared JSON without overwriting an active draft or its caret.
     * @returns {void}
     */
    function syncJSON() {
      if (jsonEdited) return;
      jsonInput.value = preparedJSON[$("#json-all-fields").prop("checked") ? "all" : "overrides"];
      jsonInput.setCustomValidity("");
      $(jsonInput).removeClass("is-invalid").attr("aria-invalid", "false");
      setMessage("#json-error", "");
    }

    function reportEditorValidity() {
      if (jsonEdited && !jsonInput.checkValidity()) jsonInput.reportValidity();
      else form.reportValidity();
    }

    // Editing is debounced before URL generation; keep the last valid preview on invalid input.
    function updateOverlayPreview(url) {
      $("#preview-status").text(url ? "Changes update automatically." : "Fix the highlighted parameter to update the preview.");
      if (url && previewURL !== url) {
        // Preview refreshes must not add steps to browser Back/Forward navigation.
        $("#overlay-preview")[0].contentWindow.location.replace(url);
        previewURL = url;
      }
    }

    /**
     * Validate the URL draft and allowed protocol; sameResourceURL() decides whether to import it here.
     * @returns {URL|null} Accepted URL, or null after marking the URL input invalid.
     */
    function readEditorURL() {
      const input = $("#overlay-url")[0];
      input.setCustomValidity("");
      try {
        const url = new URL(input.value);
        if (!byStream.safeImage(url.href)) throw new Error("Invalid overlay URL");
        return url;
      } catch {
        input.setCustomValidity("Enter a complete HTTP(S) overlay URL, or a local file URL when using downloaded tools.");
        return null;
      }
    }

    /**
     * Hosted folder and index.html links share an editor; file URLs retain their exact paths.
     * @param {URL} url Parsed overlay URL.
     * @returns {boolean} Whether the URL resolves to this resource on the current origin.
     */
    function sameResourceURL(url) {
      const pathname = (path) => (location.protocol !== "file:" && path.endsWith("/index.html") ? path.slice(0, -"index.html".length) : path);
      return url.origin === location.origin && pathname(url.pathname) === pathname(location.pathname);
    }

    /**
     * Apply same-tool URLs in place; opening another tool requires Enter or a field change.
     * Rebuild from resource defaults so omitted fields reset, while preserving this page's opening Reset baseline.
     * @param {boolean} [automatic=false] Suppress partial-input errors and preserve the focused draft.
     * @returns {Promise<boolean|undefined>} The resulting asynchronous value.
     */
    async function applyEditedURL(automatic = false) {
      if (!urlEdited) return;
      const url = readEditorURL();
      if (!url) {
        if (!automatic) $("#overlay-url")[0].reportValidity();
        return;
      }
      if (!sameResourceURL(url)) {
        if (automatic) {
          setMessage("#copy-status", "Press Enter or leave the field to open another tool.");
          return;
        }
        url.hash = "configure";
        location.assign(url.href);
        return;
      }
      const generation = ++urlGeneration;
      const parameters = await readURLParameters(parameterRules, url.search, resource.legacyFields);
      if (generation !== urlGeneration) return;
      // Omitted parameters reset to defaults instead of inheriting values from the previous form.
      jsonEdited = false;
      loadSettings(parameters.values);
      loadCompressionOptions(url.search, url.search ? parameters.compressedFields : new Set());
      $("#url-load-error").text(parameters.error).prop("hidden", !parameters.error);
      if (parameters.error) operation = null;
      return generateURL(automatic);
    }

    /**
     * Resolve action targets from the typed URL, or regenerate from the form when no draft is active.
     * @returns {Promise<URL|null>} The resulting asynchronous value.
     */
    async function currentOverlayURL() {
      // Copy/Open must honor a typed URL draft instead of silently regenerating the old form URL.
      if (urlEdited) {
        const draft = readEditorURL();
        if (draft && sameResourceURL(draft) && !(await applyEditedURL())) return null;
      } else if (urlGeneration !== acceptedGeneration && !(await generateURL())) {
        reportEditorValidity();
        return null;
      }
      const url = readEditorURL();
      if (!url) {
        $("#overlay-url")[0].reportValidity();
        return null;
      }
      url.hash = "";
      return url;
    }

    /**
     * Resolve drafts/validation before copying; select the URL for manual copy if clipboard access fails.
     * @returns {Promise<void>}
     */
    async function copyURL() {
      const copied = global.bySiteAnalytics?.begin("resource_copied");
      const url = await currentOverlayURL();
      if (!url) return;
      const jqOutput = $("#overlay-url");
      jqOutput.val(url.href);
      try {
        await navigator.clipboard.writeText(url.href);
        copied?.();
        $("#copy-url .copy-label").text("Copied!");
        setMessage("#copy-status", "Copied!");
      } catch {
        jqOutput.trigger("focus").trigger("select");
        setMessage("#copy-status", "Press Ctrl+C (or Command+C) to copy the selected URL.");
      }
    }

    // ===== SELECT2 CONTROLS =====

    /** Pair the canonical number box with an unnamed slider whose travel has practical bounds. */
    function initNumberRange(input, rule) {
      // Slider travel stays practical; the canonical number box retains the resource's full limits.
      const label = String(rule.label).toLowerCase();
      const seconds = label.includes("seconds") || label.includes("(s)");
      const degrees = label.includes("degree") || label.includes("(deg)") || rule.styleUnit === "deg";
      const min = Math.max(rule.min ?? -Infinity, rule.sliderMin ?? (degrees ? 0 : -100));
      const max = Math.min(rule.max ?? Infinity, rule.sliderMax ?? (seconds ? 60 : degrees ? 360 : Math.max(100, Math.abs(Number(rule.default) || 0) * 2)));
      const jqInput = $(input);
      const row = $(/* HTML */ `
        <div class="number-range d-flex align-items-center gap-2"></div>
      `).insertBefore(jqInput);
      const slider = $(`<input type="range" class="form-range m-0 flex-grow-1" />`)
        .attr({ min, max: Math.max(min, max), step: rule.step === "any" ? 1 : rule.step || 1, "aria-label": `${rule.label} slider`, "aria-controls": input.id, "data-number-field": input.name })
        .appendTo(row);
      jqInput.addClass("range-value flex-shrink-0").appendTo(row);
      /** Reflect accepted source values/availability without replacing an incomplete numeric draft. */
      function sync() {
        const value = Number(input.value);
        if (input.value !== "" && Number.isFinite(value) && value >= (rule.min ?? -Infinity) && value <= (rule.max ?? Infinity)) slider.val(value);
        slider.prop("disabled", input.disabled);
      }
      slider.on("input change", function (event) {
        event.stopPropagation();
        jqInput.val(this.value).trigger(event.type);
      });
      if (input.step === "any")
        jqInput.on("keydown", (event) => {
          if (!["ArrowUp", "ArrowDown"].includes(event.key) || !Number.isFinite(input.valueAsNumber)) return;
          event.preventDefault();
          // Use the typed decimal as the native step base for this one-unit increment.
          const stepper = document.createElement("input");
          stepper.type = "number";
          stepper.defaultValue = input.value;
          if (event.key === "ArrowUp") stepper.stepUp();
          else stepper.stepDown();
          input.valueAsNumber = Math.min(rule.max ?? Infinity, Math.max(rule.min ?? -Infinity, stepper.valueAsNumber));
          jqInput.trigger("input").trigger("change");
        });
      jqInput.on("input change sync.controls", sync);
      sync();
    }

    /** Add a field-local reset to its declared resource default without changing the opening Reset baseline. */
    function initFieldRestore(input, rule) {
      if (["switch", "select", "entries", "mapping"].includes(rule.type)) return;
      const jqInput = $(input);
      let row = jqInput.closest(".number-range");
      if (!row.length) {
        row = $(/* HTML */ `
          <div class="field-value d-flex align-items-start gap-2"></div>
        `);
        const component = jqInput.closest(".image-input, .input-group");
        const timestamp = jqInput.siblings(".timestamp-picker");
        if (component.length) row.insertBefore(component).append(component);
        else if (timestamp.length) row.insertBefore(timestamp).append(timestamp.add(jqInput));
        else {
          const regional = jqInput.siblings("[data-regional-picker]");
          const picker = regional.length ? regional : jqInput;
          const enhanced = picker.next(".select2-container");
          row.insertBefore(jqInput).append(jqInput.add(regional).add(enhanced));
        }
      }
      const button = $(/* HTML */ `
        <button type="button" class="field-restore btn btn-outline-secondary rounded-0 flex-shrink-0"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i></button>
      `)
        .attr({ "data-restore-field": input.name, "aria-label": `Restore ${rule.label} to default`, title: "Restore resource default" })
        .appendTo(row);
      button.on("click", () => {
        if (input.disabled) return;
        imageInputs.get(input)?.cancel();
        const value = String(rule.default);
        if (input.tagName === "SELECT" && ![...input.options].some((option) => option.value === value)) input.add(new Option(value, value));
        jqInput.val(value).trigger("input").trigger("change");
      });
      jqInput.on("sync.controls", () => button.prop("disabled", input.disabled));
      button.prop("disabled", input.disabled);
    }

    /** Record a chord on its first key release. The text field still owns typing, restore, and URL edits. */
    function initKeyBinding(input, rule) {
      const jqInput = $(input).wrap(/* HTML */ `
        <div class="input-group"></div>
      `);
      const button = $(/* HTML */ `
        <button type="button" class="btn btn-outline-secondary"></button>
      `).insertAfter(jqInput);
      const keys = new Set();
      let recording = false;
      function setRecording(active) {
        recording = active;
        keys.clear();
        button.text(active ? "Press keys…" : "Capture").attr("aria-label", `${active ? "Cancel capture for" : "Capture"} ${rule.label}`);
      }
      setRecording(false);
      button
        .on("click", () => {
          button[0].focus();
          setRecording(!recording);
        })
        .on("blur", () => setRecording(false));
      button.on("keydown keyup", (event) => {
        if (!recording) return;
        event.preventDefault();
        event.stopPropagation();
        const key = event.originalEvent;
        if (key.repeat || key.isComposing) return;
        if (key.code === "Escape") return setRecording(false);
        if (key.type === "keydown") {
          for (const code of byStream.keyBinding.keys([key.code], key)) keys.add(code);
          const value = byStream.keyBinding.parse([...keys].join("+"));
          if (!value) return setRecording(false);
          button.text(value);
        } else if (keys.size) {
          const value = byStream.keyBinding.parse([...keys].join("+"));
          setRecording(false);
          jqInput.val(value).trigger("change");
        }
      });
      jqInput.on("sync.controls", () => button.prop("disabled", input.disabled));
    }

    /** Enhance a small native select with keyboard-accessible segmented buttons; the select stays authoritative. */
    function initChoiceButtons(select, rule) {
      if ((!rule.choiceButtons && select.options.length > 3) || !select.options.length) return;
      const jqSelect = $(select).addClass("visually-hidden").attr({ tabindex: -1, "aria-hidden": "true", "data-choice-buttons": "" });
      const group = $(/* HTML */ `
        <div class="choice-buttons btn-group w-100" role="group"></div>
      `)
        .attr("aria-label", rule.label)
        .insertAfter(jqSelect);
      for (const option of select.options)
        $(/* HTML */ `
          <button type="button" class="btn btn-outline-primary"></button>
        `)
          .text(option.text)
          .attr("data-value", option.value)
          .appendTo(group);
      /** Reflect imports, Reset, and conditional availability from the original select. */
      function sync() {
        group.find("button").each(function () {
          const active = this.dataset.value === select.value;
          $(this)
            .toggleClass("active", active)
            .attr({ "aria-pressed": String(active), tabindex: active ? 0 : -1 })
            .prop("disabled", select.disabled);
        });
      }
      group.on("click", "button", function () {
        jqSelect.val(this.dataset.value).trigger("change");
      });
      group.on("keydown", "button", function (event) {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = group.find("button:not(:disabled)").get();
        const index = buttons.indexOf(this);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
        buttons[next]?.click();
      });
      jqSelect.on("change sync.controls", sync);
      sync();
    }

    /**
     * Enhance existing controls; retain Select2's automatic above/below positioning.
     * @param {HTMLSelectElement|jQuery} select Native control or its jQuery wrapper; its value and events are preserved.
     * @param {Object} [options] Select2 templates and control-specific options.
     * @returns {void} Enhances the existing control in place; repeated initialization is ignored.
     */
    function initSelect2(select, options = {}) {
      const jqSelect = $(select);
      if (!$.fn.select2 || jqSelect.data("select2") || jqSelect.is("[data-choice-buttons]")) return;
      const jqParent = jqSelect.closest(".modal, dialog");
      jqSelect.select2({
        width: "100%",
        dropdownParent: jqParent.length ? jqParent : $("body"),
        selectionCssClass: "bg-body-secondary border border-secondary-subtle rounded-0 h-auto",
        dropdownCssClass: "stream-select2-dropdown bg-body-secondary text-body border border-secondary-subtle rounded-0",
        ...options
      });
      byConfigurator.initSelect2Motion(jqSelect);
      // Keep the enclosing label from moving focus back to the hidden native select.
      jqSelect
        .next(".select2-container")
        .addClass("stream-select2")
        .on("click", ".select2-selection--single", (event) => event.preventDefault());
      jqSelect.off("select2:open.streamSelect2").on("select2:open.streamSelect2", () => {
        const widget = jqSelect.data("select2");
        /**
         * Keep the open Select2 dropdown within the visible viewport.
         * @returns {void}
         */
        const fitDropdown = () => {
          const bounds = widget.$container[0].getBoundingClientRect();
          if (bounds.bottom <= 0 || bounds.top >= innerHeight) {
            jqSelect.select2("close");
            return;
          }
          const space = Math.max(bounds.top, innerHeight - bounds.bottom);
          const searchHeight = widget.dropdown.$dropdown.outerHeight() - widget.$results.outerHeight();
          widget.$results.css("max-height", Math.max(0, Math.min(416, space - searchHeight - 12)));
          // Reuse the pinned Select2 adapter so its direction and modal offsets stay in sync.
          widget.dropdown._positionDropdown();
        };
        $(window).on("resize", fitDropdown);
        jqSelect.one("select2:closing.streamSelect2", () => $(window).off("resize", fitDropdown));
        fitDropdown();
      });
    }

    /**
     * Connect declared font fields to the shared picker; the form remains authoritative.
     * @returns {void}
     */
    function initFontPickers() {
      if (!window.byFont || typeof window.byFont.picker !== "function") return;
      fields.forEach((field, index) => {
        if (parameterRules[field.name]?.type !== "font") return;
        // The picker may replace the original node; later validation must use the replacement control.
        fields[index] = byFont.picker(field, {
          initSelect2,
          fallback: '"Courier New", Courier, monospace',
          emptyFont: parameterRules[field.name].default,
          weight: form.elements.fontWeight || 700,
          previewText: "Stream preview · Aa Bb 0123456789"
        });
        const empty = [...fields[index].options].find((option) => option.value === "");
        if (empty) {
          if (parameterRules[field.name].default === "") empty.text = "Off";
          else empty.remove();
          $(fields[index]).trigger("change.select2");
        }
      });
    }

    // ===== SHARED IMAGE INPUTS =====

    /** Enforce the separate 16 KiB embedding limit without restricting manual remote paths. */
    function imageValueAllowed(value) {
      if (String(value).slice(0, 5).toLowerCase() !== "data:") return true;
      const encoded = value.slice(value.indexOf(",") + 1);
      const bytes = (encoded.length * 3) / 4 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
      return byStream.safeImage(value) && bytes <= imageOptions.base64MaxBytes;
    }

    /**
     * Replace one field's feedback and timer together; inactive feedback occupies no space.
     * @param {jQuery} status Field-local live region.
     * @param {string} state loading, success, error, or empty to dismiss.
     * @param {string} [message=""] Plain feedback text, never server HTML.
     * @returns {void}
     */
    function setImageStatus(status, state, message = "") {
      clearTimeout(status.data("dismissTimer"));
      status.removeData("dismissTimer").empty().prop("hidden", !state).removeClass("text-success text-danger text-body-secondary");
      status.attr({
        role: state === "error" ? "alert" : "status",
        "aria-live": state === "error" ? "assertive" : "polite"
      });
      if (!state) return;
      const icon = state === "loading" ? "fa-spinner fa-spin" : state === "success" ? "fa-check" : "fa-triangle-exclamation";
      status.addClass(state === "error" ? "text-danger" : state === "success" ? "text-success" : "text-body-secondary");
      status.append(
        $(/* HTML */ `
          <i aria-hidden="true"></i>
        `).addClass(`fa-solid ${icon} me-1`),
        document.createTextNode(message)
      );
      if (state !== "loading")
        status.data(
          "dismissTimer",
          setTimeout(() => setImageStatus(status, ""), state === "success" ? 5000 : 10000)
        );
    }

    /** Invalidate every field before Reset, import, or page disposal. */
    function cancelImageInputs() {
      imageInputs.forEach((widget) => widget.cancel());
    }

    /**
     * Enhance the original image value with providers, native browsing, drop handling, and feedback.
     * Each field owns one abortable operation; only its latest completion may write native events.
     * @param {HTMLInputElement} input Original named control or entry-row data field.
     * @param {function(): boolean} [enabled] Whether the current media configuration accepts images.
     * @returns {void}
     */
    function initImageInput(input, enabled = () => true) {
      if (imageInputs.has(input)) return;
      const jqInput = $(input);
      jqInput
        .removeClass("rounded-0")
        .addClass("image-url")
        .wrap(/* HTML */ `
          <div class="image-input" role="group"></div>
        `);
      const component = jqInput.parent();
      const title = $(input).attr("aria-label") || input.dataset.title || "Image";
      component.attr("aria-label", title);
      const actions = $(/* HTML */ `
        <div class="image-actions d-flex"></div>
      `).appendTo(component);
      const provider = $(/* HTML */ `
        <select class="image-provider form-select bg-body-secondary border-secondary-subtle"></select>
      `)
        .attr("aria-label", `${title} provider`)
        .appendTo(actions);
      for (const [value, text] of [["manual", "Manual"], ...imageOptions.providers.map((host) => [host.id, host.name]), ["base64", "Base64"]]) provider.append(new Option(text, value));
      const browse = $(/* HTML */ `
        <button type="button" class="image-browse btn bg-body-secondary text-body border border-secondary-subtle">
          <i class="fa-solid fa-folder-open me-1" aria-hidden="true"></i>
          Browse...
        </button>
      `)
        .attr("aria-label", `Browse ${title}`)
        .appendTo(actions);
      const picker = $(`<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden />`).appendTo(component);
      const status = $(/* HTML */ `
        <small class="image-status" role="status" aria-live="polite" aria-atomic="true" hidden></small>
      `).appendTo(component);
      let revision = 0;
      let controller;
      let requestTimer;
      let applying = false;
      let destroyed = false;
      let dropzone;
      const available = () => !destroyed && input.isConnected && !input.disabled && enabled();
      /** Invalidate completions before aborting this field's reader or request. */
      function cancel() {
        revision++;
        clearTimeout(requestTimer);
        controller?.abort();
        controller = null;
        component.removeAttr("aria-busy").removeClass("dz-drag-hover");
        setImageStatus(status, "");
      }
      /** Keep upload actions aligned with the original field's availability. */
      function sync() {
        const active = available();
        actions.prop("hidden", !active);
        provider.add(browse).prop("disabled", !active);
        if (!active) cancel();
      }
      /** Dispose a removed entry's upload lifecycle and listeners. */
      function destroy() {
        cancel();
        destroyed = true;
        imageInputs.delete(input);
        jqInput.off(".imageInput");
        dropzone?.destroy();
        component.off(".imageInput");
      }
      imageInputs.set(input, { cancel, sync, destroy });

      // Adapters receive the original file and share cancellation, validation, and application.
      const adapters = {
        /** Upload original bytes once through the fixed, credential-free PHP endpoint. */
        async upload(file, signal, selected) {
          const body = new FormData();
          body.append("provider", selected);
          body.append("fileToUpload", file);
          const response = await fetch(IMAGE_UPLOAD_ENDPOINT, {
            method: "POST",
            body,
            signal,
            credentials: "omit"
          });
          const responseText = await response.text();
          const value = responseText.trim();
          if (!response.ok || !value.toLowerCase().startsWith("https://") || !byStream.safeImage(value)) {
            const reason = response.ok ? `Upload endpoint returned an invalid image URL (HTTP ${response.status})` : `Upload endpoint returned HTTP ${response.status}`;
            const error = new Error(`${reason}: ${value.slice(0, 500) || "Empty response."}`);
            error.upload = {
              provider: selected,
              endpoint: IMAGE_UPLOAD_ENDPOINT,
              status: response.status,
              statusText: response.statusText,
              diagnostic: response.headers.get("X-Upload-Diagnostic"),
              response: responseText
            };
            throw error;
          }
          return value;
        },
        /** Read a deliberately selected small image locally; cancellation aborts the reader. */
        base64(file, signal) {
          return new Promise((resolve, reject) => {
            if (signal.aborted) return reject(new DOMException("Canceled", "AbortError"));
            const reader = new FileReader();
            const abort = () => reader.abort();
            signal.addEventListener("abort", abort, { once: true });
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error("Unable to read the image."));
            reader.onabort = () => reject(new DOMException("Canceled", "AbortError"));
            reader.onloadend = () => signal.removeEventListener("abort", abort);
            reader.readAsDataURL(file);
          });
        }
      };

      // Displayability needs no cross-origin pixel access; ordinary images may omit CORS headers.
      /** Decode one image, cleaning up handlers on load, failure, or cancellation. */
      function checkImage(value, signal) {
        return new Promise((resolve, reject) => {
          const image = new Image();
          const finish = (error) => {
            image.onload = image.onerror = null;
            signal.removeEventListener("abort", abort);
            image.removeAttribute("src");
            error ? reject(error) : resolve();
          };
          const abort = () => finish(new DOMException("Canceled", "AbortError"));
          image.onload = () => finish(image.naturalWidth * image.naturalHeight > 16000000 ? new Error("Image dimensions exceed 16 megapixels.") : null);
          image.onerror = () => finish(new Error("The image could not be loaded. Check the file or network access."));
          image.referrerPolicy = "no-referrer";
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) return abort();
          image.src = value;
        });
      }

      /** Validate browse/drop identically; only this field's current operation may apply a value. */
      async function processFile(file) {
        if (!file || !available()) return;
        cancel();
        if (provider.val() === "manual") provider.val("base64");
        const selected = provider.val();
        const operation = revision;
        const current = () => operation === revision && available();
        controller = new AbortController();
        const operationController = controller;
        const { signal } = operationController;
        const timeout = (requestTimer = setTimeout(() => operationController.abort(), 60000));
        setImageStatus(status, "loading", selected === "base64" ? "Converting image to Base64..." : `Uploading to ${provider.find(":selected").text()}...`);
        component.attr("aria-busy", "true");
        try {
          if (!file.size) throw new Error("The image file is empty.");
          if (selected === "base64" && file.size > imageOptions.base64MaxBytes) throw new Error("Image is too large to embed. Use a smaller image or a manual URL.");
          if (selected !== "base64" && file.size > 8388608) throw new Error("Image exceeds the 8 MiB upload limit.");
          const mime = byStream.imageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
          if (!current()) return;
          if (!mime || (file.type && file.type !== mime)) throw new Error("Unsupported image format. Use PNG, JPEG, WebP, or GIF.");
          // A missing MIME type is safe after signature detection; wrapping leaves every byte intact.
          const imageFile = file.type ? file : new File([file], file.name, { type: mime });
          const localURL = URL.createObjectURL(imageFile);
          try {
            await checkImage(localURL, signal);
          } finally {
            URL.revokeObjectURL(localURL);
          }
          if (!current()) return;
          const value = selected === "base64" ? await adapters.base64(imageFile, signal) : await adapters.upload(imageFile, signal, selected);
          if (!current()) return;
          if (!byStream.safeImage(value) || !imageValueAllowed(value) || (input.maxLength >= 0 && value.length > input.maxLength)) throw new Error("Invalid or oversized image value.");
          await checkImage(value, signal);
          if (!current()) return;
          applying = true;
          try {
            input.value = value;
            provider.val(selected);
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
          } finally {
            applying = false;
          }
          if (current()) setImageStatus(status, "success", selected === "base64" ? "Image embedded as Base64." : "Image uploaded. URL applied.");
        } catch (error) {
          if (current()) {
            console.error(
              `Image ${selected === "base64" ? "conversion" : "upload"} failed:`,
              error,
              error.upload || {
                provider: selected,
                endpoint: selected === "base64" ? undefined : IMAGE_UPLOAD_ENDPOINT
              }
            );
            setImageStatus(status, "error", `${selected === "base64" ? "Conversion" : "Upload"} failed: ${signal.aborted ? "Request timed out. No automatic retry was made." : uploadError(error)}`);
          }
        } finally {
          clearTimeout(timeout);
          if (current()) {
            controller = null;
            component.removeAttr("aria-busy");
          }
        }
      }
      /** Translate transport failures into safe field-local feedback. */
      function uploadError(error) {
        if (error instanceof TypeError) return "Network request failed. Check connectivity or browser CORS restrictions.";
        if (error instanceof SyntaxError || !error.message) return "Invalid server response.";
        return error.message;
      }
      jqInput.on("input.imageInput change.imageInput", () => {
        if (applying) return;
        cancel();
        provider.val("manual");
      });
      provider.on("input change", (event) => {
        event.stopPropagation();
        cancel();
      });
      browse.on("click", () => {
        picker.val("");
        picker[0].click();
      });
      picker.on("input change", (event) => {
        event.stopPropagation();
        if (event.type === "change") processFile(picker[0].files[0]);
      });
      if (global.Dropzone) {
        dropzone = new global.Dropzone(component[0], {
          url: IMAGE_UPLOAD_ENDPOINT,
          clickable: false,
          autoQueue: false,
          autoProcessQueue: false,
          disablePreviews: true,
          createImageThumbnails: false,
          maxFilesize: Infinity,
          // Each image field consumes the first dropped file through its selected provider.
          addedfiles(files) {
            processFile(files[0]);
          },
          accept(file, done) {
            done();
            this.removeFile(file);
          }
        });
      } else {
        // Portable editors can embed jQuery without the optional SPA Dropzone asset.
        component.on("dragover.imageInput", false).on("drop.imageInput", (event) => {
          event.preventDefault();
          event.stopPropagation();
          processFile(event.originalEvent.dataTransfer?.files[0]);
        });
      }
      sync();
    }

    // ===== ORDERED LIST AND MAP EDITORS =====

    const platformIcons = new Map();
    /**
     * Build a platform icon, falling back to a globe when its Font Awesome glyph is unavailable.
     * @param {string} platform Supported social platform identifier.
     * @returns {jQuery} jQuery wrapper for the affected elements.
     */
    function platformIcon(platform) {
      if (platformIcons.has(platform)) return platformIcons.get(platform);
      const jqIcon = $(/* HTML */ `
        <i></i>
      `)
        .addClass(Object.hasOwn(byStream.platforms, platform) ? `fa-brands fa-${platform}` : "fa-solid fa-globe")
        .prop("hidden", true)
        .appendTo(form);
      // Probe the loaded Font Awesome CSS; known platforms may lack a glyph in that version.
      const style = getComputedStyle(jqIcon[0], "::before");
      const supported = style.getPropertyValue("--fa") || !["none", "normal", "", '""'].includes(style.content);
      const classes = supported ? jqIcon.attr("class") : "fa-solid fa-globe";
      jqIcon.remove();
      platformIcons.set(platform, classes);
      return classes;
    }

    function platformOption(option) {
      if (!option.id) return option.text;
      const jqLabel = $(/* HTML */ `
        <span class="platform-option"></span>
      `);
      $(
        /* HTML */ `
          <i></i>
        `,
        { class: `${platformIcon(option.id)} fa-fw me-2`, "aria-hidden": "true" }
      ).appendTo(jqLabel);
      jqLabel.append(
        $(/* HTML */ `
          <span></span>
        `).text(option.text)
      );
      return jqLabel;
    }

    /**
     * Edit rows while preserving the resource's declared JSON shape in one hidden field.
     * Initial data selects map versus array; newEntry selects string versus object rows for arrays.
     * Maps require unique keys, and visible row order becomes serialized data order.
     * The resource validates the final value; this widget owns editing and serialization only.
     * @param {string} name Hidden form field holding the serialized list.
     * @param {Object|Array<Object|string>} entries Initial map or array, restored on Reset.
     * @param {Object} options Optional choices/key, text field key/label/type triples, defaults, and row limit.
     * @param {Object<string, string>} options.choices Stored choice IDs mapped to their displayed labels.
     * @param {string} options.choiceKey Entry property that stores the chosen ID.
     * @param {string} [options.choiceLabel] Accessible name for the choice control.
     * @param {Array<Array<string>>} options.textFields Entry property names paired with their labels.
     * @param {string[]} [options.keyChoices] Available keys for each shortcut row's ordered key selectors.
     * @param {Object} options.newEntry Initial value for a newly added entry.
     * @param {number} [options.limit=100] Maximum number of accepted entries.
     * @returns {void}
     */
    function initEntryEditor(name, entries, { choices, choiceKey, choiceLabel = choiceKey === "platform" ? "Platform" : "Day", textFields, keyChoices, newEntry, limit = 100, duplicate = false }) {
      const jqOutput = $(form.elements[name]);
      const jqSection = jqOutput.closest(".entry-editor");
      const jqEditor = jqSection.find(".entry-list");
      const jqAdd = jqSection.find(".add-entry");
      // Keep the opening value separate from editable rows so Reset can rebuild it without mutation.
      const initial = structuredClone(entries);
      const map = !Array.isArray(initial);
      const strings = typeof newEntry === "string";
      jqOutput.prop("defaultValue", JSON.stringify(initial));

      function destroyEntrySelects(container) {
        container.find("select").each(function () {
          if ($(this).data("select2")) $(this).off(".streamMotion").select2("close").select2("destroy");
        });
      }

      function addKeyList(row, keys) {
        const group = $(/* HTML */ `
          <div class="mb-2" role="group" aria-label="Shortcut keys"></div>
        `).appendTo(row);
        const list = $(/* HTML */ `
          <div class="entry-keys"></div>
        `).appendTo(group);
        const add = $(/* HTML */ `
          <button type="button" class="btn btn-sm btn-outline-primary w-100">
            <i class="fa-solid fa-plus me-1" aria-hidden="true"></i>
            Add key
          </button>
        `).appendTo(group);
        const select = $(/* HTML */ `
          <select class="form-select rounded-0 bg-body-secondary border-secondary-subtle"></select>
        `).append(new Option("Choose a key...", ""));
        for (const key of keyChoices) select.append(new Option(key, key));

        function appendKey(value) {
          const item = $(/* HTML */ `
            <div class="entry-key d-flex gap-1 mb-1"></div>
          `).appendTo(list);
          const input = select.clone().appendTo(
            $(/* HTML */ `
              <div class="flex-grow-1 overflow-hidden"></div>
            `).appendTo(item)
          );
          const buttons = $(/* HTML */ `
            <div class="btn-group flex-shrink-0" role="group" aria-label="Key controls"></div>
          `).appendTo(item);
          if (value && !keyChoices.includes(value)) input.append(new Option(value, value));
          input.val(value);
          for (const [action, label, icon] of [
            ["up", "Move key up", "arrow-up"],
            ["down", "Move key down", "arrow-down"],
            ["remove", "Remove key", "xmark"]
          ]) {
            $(/* HTML */ `
              <button type="button" class="btn btn-sm btn-outline-primary"></button>
            `)
              .attr({ "data-key-action": action, "aria-label": label, title: label })
              .append(
                $(/* HTML */ `
                  <i class="fa-solid" aria-hidden="true"></i>
                `).addClass("fa-" + icon)
              )
              .appendTo(buttons);
          }
          return item;
        }
        function refresh() {
          const items = list.children();
          items.each((i, item) => {
            $(item)
              .find("select")
              .attr("aria-label", "Key " + (i + 1));
            $(item)
              .find('[data-key-action="up"]')
              .prop("disabled", i === 0);
            $(item)
              .find('[data-key-action="down"]')
              .prop("disabled", i === items.length - 1);
          });
          add.prop("disabled", items.length >= 160);
        }
        for (const key of keys) appendKey(key);
        refresh();
        add.on("click", () => {
          const item = appendKey("");
          refresh();
          item.find("select").trigger("focus");
        });
        list.on("click", "[data-key-action]", function () {
          const item = $(this).closest(".entry-key");
          const action = this.dataset.keyAction;
          if (action === "up") item.insertBefore(item.prev());
          else if (action === "down") item.insertAfter(item.next());
          else item.remove();
          refresh();
          sync();
          generateURL();
        });
      }

      /**
       * Append one editable entry row and bind its changes to the canonical serialized field.
       * @param {unknown} entry One entry in the declared content format.
       * @returns {jQuery} The appended editor row.
       */
      function addRow(entry) {
        const jqRow = $(/* HTML */ `
          <div class="entry-row p-2 mb-2 border border-secondary-subtle bg-body-tertiary"></div>
        `).html(/* HTML */ `
          <div class="d-flex align-items-center gap-1 mb-1">
            <i class="entry-icon text-primary fa-fw fa-solid fa-calendar-days" aria-hidden="true"></i>
            <select class="form-select rounded-0 bg-body-secondary border-secondary-subtle flex-grow-1" aria-label="${choiceLabel}"></select>
            <div class="btn-group flex-shrink-0" role="group" aria-label="Entry controls">
              <button type="button" class="btn btn-sm btn-outline-primary" data-action="up" aria-label="Move entry up" title="Move up">
                <i class="fa-solid fa-arrow-up" aria-hidden="true"></i>
              </button>
              <button type="button" class="btn btn-sm btn-outline-primary" data-action="down" aria-label="Move entry down" title="Move down">
                <i class="fa-solid fa-arrow-down" aria-hidden="true"></i>
              </button>
              <button type="button" class="btn btn-sm btn-outline-primary" data-action="remove" aria-label="Remove entry" title="Remove">
                <i class="fa-solid fa-xmark" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        `);
        const controls = jqRow.find(".btn-group");
        if (duplicate)
          $(/* HTML */ `
            <button type="button" class="btn btn-sm btn-outline-primary" data-action="duplicate" aria-label="Duplicate panel" title="Duplicate panel"><i class="fa-solid fa-copy" aria-hidden="true"></i></button>
          `).prependTo(controls);
        if (byConfigurator.initImageExport && resource.imageExport?.field === name)
          $(/* HTML */ `
            <button type="button" class="btn btn-sm btn-outline-primary" data-export-row aria-label="Download panel" title="Download panel"><i class="fa-solid fa-download" aria-hidden="true"></i></button>
          `).prependTo(controls);
        const jqSelect = jqRow.find("select");
        if (!choices) jqRow.find("select, .entry-icon").remove();
        if (choiceKey === "platform") jqRow.find(".entry-icon").remove();
        if (strings && choices) jqRow.find(".entry-icon").remove();
        if (choiceKey === "artwork") jqRow.find(".entry-icon").removeClass("fa-calendar-days").addClass("fa-icons");
        Object.entries(choices || {}).forEach(([value, title]) =>
          $(/* HTML */ `
            <option></option>
          `)
            .val(value)
            .text(title)
            .appendTo(jqSelect)
        );
        jqSelect.val(map ? entry[0] : strings ? entry : entry[choiceKey]);
        if (keyChoices) addKeyList(jqRow, entry.keys);
        textFields.forEach(([key, title, type = "text", whenChoice], index) => {
          const value = map ? entry[choices ? 1 : index] : strings ? entry : entry[key];
          const input = $(
            type === "textarea"
              ? /* HTML */ `
                  <textarea></textarea>
                `
              : `<input />`,
            {
              type: type === "textarea" ? undefined : type === "image" ? "text" : type,
              rows: type === "textarea" ? 3 : undefined,
              step: type === "datetime-local" ? "1" : undefined,
              maxlength: type === "image" ? 65536 : 160,
              "data-field": key,
              "aria-label": title,
              placeholder: title,
              class: "form-control rounded-0 bg-body-secondary border-secondary-subtle"
            }
          )
            .val(type === "datetime-local" ? localTimestamp(value) : value)
            .appendTo(jqRow);
          if (whenChoice) {
            const syncChoice = () => {
              const enabled = jqSelect.val() === whenChoice;
              input.prop("disabled", !enabled).parent().prop("hidden", !enabled);
              imageInputs.get(input[0])?.sync();
            };
            jqSelect.on("change", syncChoice);
            input.data("syncChoice", syncChoice);
          }
          if (type === "image") {
            initImageInput(input[0]);
            input.parent().addClass("mb-1");
            return;
          }
          input.wrap(/* HTML */ `
            <span class="input-group mb-1"></span>
          `);
          $(/* HTML */ `
            <span class="input-group-text"></span>
          `)
            .append(
              $(/* HTML */ `
                <i></i>
              `)
                .addClass(`fa-solid ${fieldIcon(key, { type })} fa-fw`)
                .attr("aria-hidden", "true")
            )
            .insertBefore(input);
        });
        jqRow.appendTo(jqEditor);
        jqRow.find("[data-field]").each((_, input) => $(input).data("syncChoice")?.());
        jqRow.find(".image-url").each((_, input) => imageInputs.get(input)?.sync());
        if (choiceKey === "platform") {
          initSelect2(jqSelect, { templateResult: platformOption, templateSelection: platformOption });
        } else if (choices) initSelect2(jqSelect);
        jqRow.prop("hidden", true);
        setVisible(jqRow, true);
        return jqRow;
      }
      /**
       * Serialize editable rows in order, preserving the original map or array shape.
       * @returns {void}
       */
      function sync() {
        const jqRows = jqEditor.children(":not([inert])");
        // Serialize DOM order back into the original map, string-array, or object-array shape.
        const values = jqRows.get().map((row, index) => {
          const jqRow = $(row);
          jqRow.find('[data-action="duplicate"]').prop("disabled", jqRows.length >= limit);
          jqRow.find('[data-action="up"]').prop("disabled", index === 0);
          jqRow.find('[data-action="down"]').prop("disabled", index === jqRows.length - 1);
          if (map)
            return [
              ...(choices ? [jqRow.find("select").val()] : []),
              ...jqRow
                .find("[data-field]")
                .get()
                .map((input) => input.value)
            ];
          if (strings) return jqRow.find(choices ? "select" : "[data-field]").val();
          const entry = choices ? { [choiceKey]: jqRow.find("select").val() } : {};
          if (keyChoices)
            entry.keys = jqRow
              .find(".entry-key select")
              .get()
              .map((select) => select.value)
              .filter(Boolean);
          jqRow.find("[data-field]").each(function () {
            const jqInput = $(this);
            const value = jqInput.val();
            entry[jqInput.data("field")] = jqInput.is('[type="datetime-local"]') && value ? utcTimestamp(value) : value;
          });
          return entry;
        });
        // Repeated platform rows are valid arrays; duplicate map keys would silently erase earlier rows.
        const duplicate = map && new Set(values.map(([key]) => key)).size !== values.length;
        jqOutput.val(duplicate ? "" : JSON.stringify(map ? Object.fromEntries(values) : values));
        jqRows.find("[data-field], select").each(function () {
          this.setCustomValidity(!$(this).hasClass("image-url") || imageValueAllowed(this.value) ? "" : "Image is too large to embed. Use a smaller image or a manual URL.");
        });
        const validationControl = jqRows.find("[data-field]")[0] || jqRows.find("select")[0];
        validationControl?.setCustomValidity(duplicate ? "Use a different key for each row." : byStream.validParameter(parameterRules, name, jqOutput.val()) ? "" : "Invalid list. Check the entries or remove rows.");
        jqAdd.prop("disabled", jqRows.length >= limit);
      }
      // Release row widgets before rebuilding, retaining the opening values for native Reset.
      function reset(entries = initial) {
        const height = jqEditor[0].getBoundingClientRect().height;
        // Bypass the deferred exit during destruction so Select2 releases its positioning listeners.
        destroyEntrySelects(jqEditor);
        jqEditor.find(".image-url").each((_, input) => imageInputs.get(input)?.destroy());
        jqEditor.empty();
        (map ? Object.entries(entries) : entries).forEach(addRow);
        sync();
        resizeContainers(new Map([[jqEditor[0], height]]));
      }
      jqEditor.on("input change", "input, textarea, select", sync).on("click", "[data-action]", function () {
        const jqRow = $(this).closest(".entry-row");
        const action = $(this).data("action");
        if (action === "remove") {
          jqRow.find(".image-url").each((_, input) => imageInputs.get(input)?.destroy());
          jqRow.find("input, textarea, select, button").prop("disabled", true);
          setVisible(jqRow, false).then((finished) => {
            if (!finished) return;
            destroyEntrySelects(jqRow);
            jqRow.remove();
            sync();
          });
        } else if (action === "duplicate") {
          const rows = jqEditor.children(":not([inert])");
          if (rows.length >= limit) return;
          const entry = JSON.parse(jqOutput.val())[rows.index(jqRow)];
          addRow(entry).insertAfter(jqRow).find("[data-field]").first().trigger("focus");
        } else if (action === "up") jqRow.insertBefore(jqRow.prevAll(":not([inert])").first());
        else jqRow.insertAfter(jqRow.nextAll(":not([inert])").first());
        sync();
        generateURL();
      });
      jqAdd.on("click", () => {
        if (jqEditor.children(":not([inert])").length >= limit) return;
        const jqRow = addRow(newEntry);
        jqRow.find(".select2-selection, select:not(.select2-hidden-accessible), input").first().trigger("focus");
        sync();
        generateURL();
      });
      // Native Reset restores controls after its event; rebuild rows on the next task.
      jqForm.on("reset", () => setTimeout(reset, 0));
      jqOutput.on("change", () => reset(settings[name]));
      reset();
    }

    // ===== APPEARANCE, TIMESTAMP, AND REGIONAL WIDGETS =====

    /**
     * Convert the datetime-local editor value to the absolute UTC string stored in settings.
     * @param {string} value Raw form or URL value to validate or format.
     * @returns {string} Absolute ISO timestamp, or an empty string when the local input is invalid.
     */
    function utcTimestamp(value) {
      const date = new Date(value);
      return Number.isFinite(date.getTime()) ? date.toISOString() : "";
    }

    /**
     * Convert an absolute timestamp to this computer's wall time for datetime-local controls.
     * @param {string} value Raw form or URL value to validate or format.
     * @returns {string} Local datetime-local text, or an empty string for an invalid timestamp.
     */
    function localTimestamp(value) {
      const date = new Date(value);
      if (!Number.isFinite(date.getTime())) return "";
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
    }

    /**
     * Presets reuse ordinary field changes, including validation and URL generation.
     * @returns {void}
     */
    function initAppearancePresets() {
      const jqLabel = $(/* HTML */ `
        <label class="config-field form-label d-flex flex-column gap-1 w-100 mb-3"></label>
      `).prependTo(jqForm.find('[data-config-section="Appearance"]').children(".accordion-body"));
      $(/* HTML */ `
        <span class="field-caption small"></span>
      `)
        .text("Appearance preset")
        .prepend(
          $(/* HTML */ `
            <i class="fa-solid fa-palette fa-fw text-primary me-2" aria-hidden="true"></i>
          `)
        )
        .appendTo(jqLabel);
      const jqSelect = $(/* HTML */ `
        <select class="form-select rounded-0 bg-body-secondary border-secondary-subtle"></select>
      `).appendTo(jqLabel);
      for (const [value, title] of [
        ["bonyur", "BONYUR"],
        ["studio", "Studio"],
        ["minimal", "Minimal"],
        ["light", "Light ink"],
        ["", "Custom..."]
      ])
        $(/* HTML */ `
          <option></option>
        `)
          .val(value)
          .text(title)
          .appendTo(jqSelect);
      const defaults = Object.fromEntries(Object.entries(parameterRules).map(([name, rule]) => [name, rule.default]));
      const colors = ["backgroundColor", "textColor", "accentColor"].filter((name) => parameterRules[name]?.type === "color");
      const presets = {
        bonyur: Object.fromEntries(colors.map((name) => [name, defaults[name]])),
        studio: { backgroundColor: "#202020E6", textColor: "#FFFFFF", accentColor: "#D9D9D9" },
        minimal: { backgroundColor: "#00000000", textColor: "#FFFFFF", accentColor: "#D9D9D9" },
        light: { backgroundColor: "#FFFFFFE6", textColor: "#202020", accentColor: "#404040" }
      };
      const defaultParams = settingsURL(resource, defaults).searchParams;
      const colorParams = new Set(colors.map((name) => parameterRules[name].parameter || name));
      const style = document.createElement("span").style;
      function cssColor(value) {
        style.color = value;
        return style.color;
      }
      syncAppearancePreset = (params) => {
        const custom = [...params].some(([name, value]) => !colorParams.has(name) && defaultParams.get(name) !== value);
        const matches = (id) => presets[id] && colors.every((name) => !fieldEnabled(parameterRules, settings, name) || cssColor(settings[name]) === cssColor(presets[id][name]));
        const selected = jqSelect.val();
        const next = custom ? "" : matches(selected) ? selected : Object.keys(presets).find(matches) || "";
        if (next !== selected) jqSelect.val(next).trigger("change.select2");
      };
      jqSelect.on("change", () => {
        if (presets[jqSelect.val()]) groupEdit("resource_selected");
        for (const [name, value] of Object.entries(presets[jqSelect.val()] || {})) {
          const field = form.elements[name];
          if (!field) continue;
          $(field).val(value).trigger("change");
        }
      });
    }

    /**
     * Native pickers use the editor computer's zone and serialize absolute UTC timestamps.
     * @param {Array<string>} names Field names to initialize.
     * @returns {void}
     */
    function initTimestampFields(names) {
      for (const name of names) {
        const jqField = $(form.elements[name]);
        if (!jqField.length) continue;
        const initial = jqField.val();
        const title = jqField.closest(".config-field").find(".field-caption").first().text() || name;
        // The visible picker uses local wall time; the named hidden input keeps absolute UTC for URLs.
        jqField.attr({ type: "hidden", "data-title": title });
        const jqPicker = $(`<input type="datetime-local" step="1" required />`)
          .attr({ class: `${jqField.attr("class")} timestamp-picker`, "aria-label": title })
          .insertBefore(jqField);
        const jqNote = $(/* HTML */ `
          <small class="text-body-secondary"></small>
        `)
          .text("Choose in this computer's time zone. The URL stores an absolute time.")
          .insertAfter(jqPicker);
        const jqNow = $(/* HTML */ `
          <button type="button" class="btn btn-sm btn-outline-primary align-self-start"></button>
        `)
          .text("Use current time")
          .prepend(
            $(/* HTML */ `
              <i class="fa-solid fa-clock me-2" aria-hidden="true"></i>
            `)
          )
          .attr("aria-label", `Use current time for ${title}`)
          .insertAfter(jqNote);
        const sync = () => jqPicker.val(localTimestamp(jqField.val()));
        jqField.on("change", sync);
        jqPicker.on("input", () => jqField.val(utcTimestamp(jqPicker.val())).trigger("input"));
        jqNow.on("click", () => {
          jqField.val(new Date().toISOString());
          sync();
          jqField.trigger("input");
        });
        // Restore hidden defaults before native Reset and the shared URL refresh.
        jqForm.on("reset", () => {
          jqField.val(initial);
          sync();
        });
        sync();
        jqPicker.prop("defaultValue", jqPicker.val());
      }
    }

    const localeCodes = `af-ZA am-ET ar-AE ar-BH ar-DZ ar-EG ar-IQ ar-JO ar-KW ar-LB ar-LY ar-MA ar-OM ar-QA ar-SA ar-SD ar-SY ar-TN ar-YE
      as-IN az-AZ be-BY bg-BG bn-BD bn-IN bo-CN bs-BA ca-ES cs-CZ cy-GB da-DK de-AT de-CH de-DE de-LI de-LU
      el-CY el-GR en-AU en-CA en-GB en-GH en-HK en-IE en-IN en-KE en-NG en-NZ en-PH en-PK en-SG en-US en-ZA
      es-AR es-BO es-CL es-CO es-CR es-CU es-DO es-EC es-ES es-GQ es-GT es-HN es-MX es-NI es-PA es-PE es-PR es-PY es-SV es-US es-UY es-VE
      et-EE eu-ES fa-IR fi-FI fil-PH fo-FO fr-BE fr-CA fr-CH fr-FR fr-LU ga-IE gl-ES gu-IN ha-NG he-IL hi-IN hr-HR hu-HU hy-AM
      id-ID ig-NG is-IS it-CH it-IT ja-JP ka-GE kk-KZ km-KH kn-IN ko-KR ky-KG lo-LA lt-LT lv-LV mk-MK ml-IN mn-MN mr-IN ms-MY mt-MT my-MM
      nb-NO ne-NP nl-BE nl-NL nn-NO or-IN pa-IN pl-PL ps-AF pt-AO pt-BR pt-MZ pt-PT ro-MD ro-RO ru-RU si-LK sk-SK sl-SI so-SO sq-AL
      sr-Cyrl-RS sr-Latn-RS sv-FI sv-SE sw-KE sw-TZ ta-IN ta-LK te-IN th-TH tr-TR uk-UA ur-PK uz-UZ vi-VN yo-NG zh-CN zh-HK zh-SG zh-TW zu-ZA`.split(/\s+/);
    const regionalChoices = new Map();

    /**
     * Keep IANA identifiers and locale tags in URLs; descriptions belong only to the picker.
     * @param {string} value Raw form or URL value to validate or format.
     * @param {string} locale Locale tag, or whether to declare the locale field.
     * @returns {string}
     */
    function regionalLabel(value, locale) {
      if (locale) {
        const description = new Intl.DisplayNames("en", {
          type: "language",
          languageDisplay: "standard"
        })
          .of(new Intl.Locale(value).baseName)
          .replace(/\s\((.*)\)$/, " - $1");
        return `${value} (${description})`;
      }
      const offset = new Intl.DateTimeFormat("en", { timeZone: value, timeZoneName: "longOffset" }).formatToParts().find((part) => part.type === "timeZoneName").value;
      return `${value} (${offset === "GMT" ? "+00:00" : offset.replace("GMT", "")})`;
    }

    /**
     * Enhance a hidden canonical field with a searchable zone, locale, or multi-zone Select2 control.
     * The hidden field owns serialization; labels are display-only and Reset/imports resynchronize the picker.
     * Multi-zone selection preserves the user's selection order and stores it as newline-separated IDs.
     * @param {string} name Field or item identifier.
     * @returns {void}
     */
    function initRegionalField(name) {
      const jqField = $(form.elements[name]);
      if (!jqField.length || jqField.next("[data-regional-picker]").length) return;
      const locale = parameterRules[name].type === "locale";
      const multiple = parameterRules[name].type === "timezones";
      const validate = locale ? parseLocale : parseZone;
      const placeholder = multiple ? "Choose up to three time zones..." : locale ? "Browser locale" : "OBS computer time zone";
      // Build display labels once per picker kind; URLs still contain only the original locale/zone IDs.
      if (!regionalChoices.has(locale)) {
        const codes = locale
          ? [...navigator.languages, ...localeCodes]
          : ["UTC", Intl.DateTimeFormat().resolvedOptions().timeZone, ...(Intl.supportedValuesOf?.("timeZone") || ["America/Bogota", "America/New_York", "Europe/London", "Asia/Tokyo"])];
        regionalChoices.set(
          locale,
          [...new Set(codes)].sort().map((value) => [value, regionalLabel(value, locale)])
        );
      }
      const jqSelect = $(/* HTML */ `
        <select class="form-select rounded-0 bg-body-secondary border-secondary-subtle"></select>
      `)
        .attr({ id: `${jqField.attr("id")}-picker`, "data-regional-picker": name, "aria-label": parameterRules[name].label })
        .prop("multiple", multiple)
        .insertAfter(jqField);
      if (!multiple) jqSelect.append(new Option(placeholder, ""));
      for (const [value, label] of regionalChoices.get(locale)) jqSelect.append(new Option(label, value));
      jqField.prop("hidden", true);

      /**
       * Synchronize the enhanced control with its canonical input value.
       * @returns {void}
       */
      const sync = () => {
        const values = multiple ? jqField.val().split("\n").filter(Boolean) : [jqField.val()];
        for (const value of values) {
          let option = [...jqSelect[0].options].find((option) => option.value === value);
          if (!option) {
            option = new Option(regionalLabel(value, locale), value);
            jqSelect.append(option);
          }
          // DOM order controls the order of Select2's multiple selections.
          if (multiple) jqSelect.append(option);
        }
        jqSelect.val(multiple ? values : values[0]).trigger("change.select2");
      };
      jqField.on("change", sync);
      jqSelect.on("change", (event) => {
        event.stopPropagation();
        let value = jqSelect.val();
        if (multiple) {
          // Keep surviving selections in their prior order, then append newly selected zones.
          const selected = value || [];
          const previous = jqField
            .val()
            .split("\n")
            .filter((zone) => selected.includes(zone));
          value = [...previous, ...selected.filter((zone) => !previous.includes(zone))].join("\n");
        }
        jqField.val(value).trigger("change");
      });
      initSelect2(jqSelect, {
        placeholder,
        allowClear: false,
        maximumSelectionLength: multiple ? 3 : 0,
        tags: true,
        createTag: ({ term }) => {
          const value = validate(term.trim());
          return value ? { id: value, text: regionalLabel(value, locale) } : null;
        }
      });
      jqForm.on("reset", () => setTimeout(sync, 0));
      sync();
    }

    // ===== THEME, ACCESSIBILITY, AND COLORS =====

    /**
     * Persist the editor preference; byCommon applies the theme and button state.
     * @returns {void}
     */
    function initTheme() {
      const theme = savedEditorTheme();
      $("html").attr("data-bs-theme", theme);
      if (!window.byCommon) {
        $("#theme-toggle").attr("title", "Theme controls could not load. Reload when connected.");
        return;
      }
      const button = $("#theme-toggle")[0];
      byCommon.toggleTheme(document.documentElement, { theme, button });
      $(button)
        .prop("disabled", false)
        .on("click", () => {
          const selected = byCommon.toggleTheme(document.documentElement, { button });
          try {
            localStorage.setItem("stream.html.theme", selected);
          } catch {
            // The toggle still works without persistence.
          }
        });
    }

    /**
     * Keep Pickr, editable hex colors, and form Reset in sync without discarding alpha.
     * @returns {void}
     */
    function initColorPickers() {
      for (const input of fields) {
        if (parameterRules[input.name]?.type !== "color") continue;
        const jqInput = $(input);
        const title = `${jqInput.closest(".config-field").find(".field-caption").first().text().trim() || input.name} picker`;
        const jqSwatch = $(/* HTML */ `
          <span class="input-group-text p-1"><span></span></span>
        `);
        jqInput
          .wrap(/* HTML */ `
            <span class="input-group"></span>
          `)
          .before(jqSwatch);
        const optional = parameterRules[input.name].optional;
        jqInput.addClass("font-monospace").attr("placeholder", optional && !parameterRules[input.name].default ? "Off" : parameterRules[input.name].default);
        const picker = Pickr.create({
          el: jqSwatch.children()[0],
          theme: "classic",
          position: "bottom-start",
          default: parameterRules[input.name].default || "#FFFFFF",
          defaultRepresentation: "HEX",
          components: { preview: true, opacity: true, hue: true, interaction: { input: true, save: true, clear: !!optional } }
        });
        $(picker.getRoot().button).attr({ "aria-label": title, title });
        let syncing = false;
        // Pickr can emit change while applying a color or its format.
        /**
         * Reflect the canonical color value in the Pickr widget without creating a separate settings value.
         * @returns {void}
         */
        function syncPicker() {
          const text = jqInput.val();
          const value = optional && !text ? null : `#${colorDigits(text)}`;
          // Programmatic picker updates must not feed back into a new canonical input change.
          syncing = true;
          if (picker.setColor(value, true)) {
            picker.setColorRepresentation("HEX");
            picker.applyColor(true);
          }
          syncing = false;
        }
        picker
          .on("init", syncPicker)
          .on("change", (color) => {
            if (syncing || !color) return;
            jqInput.val(color.toHEXA().toString()).trigger("input");
          })
          .on("save", () => picker.hide())
          .on("clear", () => {
            if (optional) jqInput.val("").trigger("input");
          });
        jqInput.on("input change", syncPicker);
        jqInput.on("click", () => {
          if (!input.disabled) picker.show();
        });
        jqForm.on("reset", () =>
          setTimeout(() => {
            syncPicker();
            picker.hide();
          }, 0)
        );
      }
    }

    // ===== EDITOR PREFERENCES AND COMPRESSION =====

    /**
     * Persist UI state with the last valid generated query unless a new valid query is supplied.
     * @param {string} [query=savedPreferences.query] Query string or query data for this operation.
     * @returns {void}
     */
    function savePreferences(query = savedPreferences.query) {
      // Section/compression edits reuse the last accepted query, never an invalid in-progress form.
      savedPreferences = {
        query,
        advanced: {
          enabled: $("#short-url").prop("checked"),
          scope: $('input[name="compression-scope"]:checked').val(),
          fields: $("[data-compress-field]:checked")
            .map((_, input) => input.value)
            .get()
        },
        collapsed: jqForm
          .find(".accordion-collapse:not(.show)")
          .map((_, section) => section.dataset.configSection)
          .get()
      };
      const value = JSON.stringify(savedPreferences);
      // Scope cookies to the tool folder; a root cookie for every tool would enlarge all requests.
      const cookie = `${preferenceKey}=${encodeURIComponent(value)};max-age=31536000;path=${preferencePath}`;
      try {
        if (location.protocol !== "file:" && cookie.length <= 4000) {
          document.cookie = cookie;
          if (global.get_cookie(preferenceKey) === encodeURIComponent(value)) {
            try {
              // Reads prefer local storage; discard that fallback only after verifying the cookie.
              localStorage.removeItem(preferenceKey);
            } catch {}
            return;
          }
        }
      } catch {
        // Try local storage when cookies are unavailable.
      }
      try {
        localStorage.setItem(preferenceKey, value);
      } catch {}
    }

    /**
     * Show compression controls for the selected mode without changing any resource field values.
     * @returns {void}
     */
    function syncCompressionOptions() {
      setVisible($("#compression-options"), $("#short-url").prop("checked"));
      setVisible($("#compression-selection"), $('input[name="compression-scope"]:checked').val() === "selected");
    }

    /**
     * Restore the link's compression format or saved preferences; capture Reset defaults only at startup.
     * @param {string} search Encoded query string to decode.
     * @param {Set<string>} selected Field names using individual URL compression.
     * @param {boolean} [saveDefaults=false] Also replace the native Reset baseline.
     * @returns {void}
     */
    function loadCompressionOptions(search, selected, saveDefaults = false) {
      const all = new URLSearchParams(search).has("data");
      // A compressed URL declares its own format; otherwise restore this resource's preference.
      const saved = !all && !selected.size ? savedPreferences.advanced : null;
      $("#short-url").prop("checked", !$("#short-url").prop("disabled") && (saved ? saved.enabled : all || selected.size > 0));
      $('input[name="compression-scope"]').each(function () {
        this.checked = this.value === (saved ? saved.scope : all || !selected.size ? "all" : "selected");
      });
      $("[data-compress-field]").each(function () {
        const rule = parameterRules[this.value];
        this.checked = saved ? saved.fields.includes(this.value) : selected.size ? selected.has(this.value) : typeof rule.default === "object" && rule.default !== null;
      });
      if (saveDefaults)
        $('#short-url, input[name="compression-scope"], [data-compress-field]').each(function () {
          this.defaultChecked = this.checked;
        });
      syncCompressionOptions();
    }

    // ===== HELP DIALOG AND PARAMETER REFERENCE =====

    /**
     * Build one help modal, generate parameter documentation, and bind editor shortcuts/hash navigation.
     * Shared panels come from this file; resource integrations may extend the modal through initResourceHelp.
     * @param {function(HTMLElement, Object<string, string>, Function): void} [initResourceHelp] Adds extra help panels and sections.
     * @returns {void}
     */
    function initHelpDialog(initResourceHelp) {
      const jqDialog = $(/* HTML */ `
        <div id="config-help" class="config-help modal fade" tabindex="-1" aria-labelledby="help-title"></div>
      `)
        .html(/* HTML */ `
          <div class="modal-dialog modal-lg modal-dialog-scrollable">
            <div class="modal-content rounded-0">
              <nav class="d-flex flex-wrap align-items-center gap-2 p-3 bg-dark text-white modal-header flex-shrink-0" aria-label="Configurator sections">
                <a href="https://byuwur.github.io/" target="_blank" rel="noopener" aria-label="[Mateus] byUwUr"><img src="https://byuwur.github.io/img/logo.png" alt="" /></a>
                <button class="btn btn-sm btn-outline-light border-0" type="button" data-section="info" aria-keyshortcuts="F1">
                  <i class="fa-solid fa-circle-info me-1" aria-hidden="true"></i>
                  About
                </button>
                <button class="btn btn-sm btn-outline-light border-0" type="button" data-section="obs">
                  <i class="fa-solid fa-desktop me-1" aria-hidden="true"></i>
                  Use with OBS
                </button>
                <button class="btn btn-sm btn-outline-light border-0" type="button" data-section="params" aria-keyshortcuts="Alt+Shift+P">
                  <i class="fa-solid fa-file-lines me-1" aria-hidden="true"></i>
                  Parameters
                </button>
                <button class="btn btn-sm btn-outline-light border-0" type="button" data-section="advanced" aria-keyshortcuts="Alt+Shift+A">
                  <i class="fa-solid fa-gear me-1" aria-hidden="true"></i>
                  Advanced
                </button>
                <button type="button" class="help-close btn btn-sm btn-outline-light border-0 ms-auto fs-4" aria-label="Close dialog">&times;</button>
              </nav>
              <header class="help-heading bg-primary px-3 px-md-4 py-3 text-white flex-shrink-0"><h2 class="h2 m-0" id="help-title"></h2></header>
              <article class="modal-body d-grid align-content-start p-3 p-md-4 overflow-y-auto">
                <section data-panel="info">
                  <p>
                    Made by
                    <a href="https://byuwur.github.io/" target="_blank" rel="noopener">
                      <img class="inline-logo" src="https://byuwur.github.io/img/favicon.png" alt="" />
                      [Mateus] byUwUr
                    </a>
                    . Free. Forever.
                  </p>
                  <p>
                    You can
                    <a href="https://streamlabs.com/byuwur" target="_blank" rel="noopener">
                      <i class="fa-solid fa-hand-holding-heart" aria-hidden="true"></i>
                      tip
                    </a>
                    ,
                    <a href="https://github.com/sponsors/byuwur" target="_blank" rel="noopener">
                      <i class="fa-brands fa-github" aria-hidden="true"></i>
                      sponsor
                    </a>
                    ,
                    <a href="https://twitch.tv/byuwur" target="_blank" rel="noopener">
                      <i class="fa-brands fa-twitch" aria-hidden="true"></i>
                      subscribe
                    </a>
                    ,
                    <a href="https://paypal.me/byuwur" target="_blank" rel="noopener">
                      <i class="fa-brands fa-paypal" aria-hidden="true"></i>
                      donate
                    </a>
                    or
                    <a href="https://ko-fi.com/byuwur" target="_blank" rel="noopener">
                      <i class="fa-brands fa-ko-fi" aria-hidden="true"></i>
                      buy me a pandebono
                    </a>
                    .
                  </p>
                  <p>
                    Download the
                    <a href="https://github.com/byuwur/stream.html" target="_blank" rel="noopener">
                      <i class="fa-brands fa-github" aria-hidden="true"></i>
                      source code
                    </a>
                    to use the overlays locally. Keep each tool's assets together. Libraries and configurator styling load from jsDelivr and require internet access.
                  </p>
                  <section class="mt-4 pt-3 border-top border-secondary-subtle" aria-labelledby="keyboard-shortcuts-title">
                    <h3 id="keyboard-shortcuts-title" class="h5 mb-3">
                      <i class="fa-solid fa-keyboard me-2" aria-hidden="true"></i>
                      Keyboard shortcuts
                    </h3>
                    <div class="table-responsive">
                      <table class="table table-sm align-middle mb-2" aria-labelledby="keyboard-shortcuts-title">
                        <thead>
                          <tr>
                            <th scope="col">Shortcut</th>
                            <th scope="col">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap"><kbd>F1</kbd></th>
                            <td>Open About and this shortcut reference</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap"><kbd>F2</kbd></th>
                            <td>Switch between configurator and overlay mode</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap">
                              <kbd>Alt</kbd>
                              +
                              <kbd>Shift</kbd>
                              +
                              <kbd>P</kbd>
                            </th>
                            <td>Open Parameters</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap">
                              <kbd>Alt</kbd>
                              +
                              <kbd>Shift</kbd>
                              +
                              <kbd>A</kbd>
                            </th>
                            <td>Open Advanced options</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap">
                              <kbd>Alt</kbd>
                              +
                              <kbd>Shift</kbd>
                              +
                              <kbd>O</kbd>
                            </th>
                            <td>Open the current overlay in a new tab</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap">
                              <kbd>Alt</kbd>
                              +
                              <kbd>Shift</kbd>
                              +
                              <kbd>C</kbd>
                            </th>
                            <td>Copy the overlay URL</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap">
                              <kbd>Alt</kbd>
                              +
                              <kbd>Shift</kbd>
                              +
                              <kbd>U</kbd>
                            </th>
                            <td>Focus and select the overlay URL</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap">
                              <kbd>Alt</kbd>
                              +
                              <kbd>Shift</kbd>
                              +
                              <kbd>M</kbd>
                            </th>
                            <td>Open the tool picker</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap"><kbd>Esc</kbd></th>
                            <td>Close the current dialog, popover, or dropdown</td>
                          </tr>
                          <tr>
                            <th scope="row" class="fw-normal text-nowrap">
                              <kbd>Tab</kbd>
                              /
                              <kbd>Shift</kbd>
                              +
                              <kbd>Tab</kbd>
                            </th>
                            <td>Move between controls</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <p class="small text-body-secondary mb-0">Focus the configurator to use its shortcuts.</p>
                  </section>
                </section>
                <section data-panel="obs" hidden>
                  <ol class="ps-4">
                    <li class="mb-3">Adjust the parameters and check the live preview.</li>
                    <li class="mb-3">
                      Click
                      <strong>Copy URL</strong>
                      .
                    </li>
                    <li class="mb-3">
                      In OBS, add a
                      <strong>Browser</strong>
                      source and paste the link into its
                      <strong>URL</strong>
                      field.
                    </li>
                  </ol>
                  <p class="help-dimensions"></p>
                  <p>
                    For a downloaded overlay, paste the complete
                    <code>file:///</code>
                    URL with
                    <strong>Local file</strong>
                    unchecked. Keep the folder at that location.
                  </p>
                  <p>
                    To edit settings later, focus the overlay and press
                    <kbd>F2</kbd>
                    , or append
                    <code>#configure</code>
                    to its URL.
                  </p>
                </section>
                <section data-panel="params" hidden>
                  <p>Settings are stored in the generated URL. Use the documented values below; missing values use the tool's defaults. Use public display information only.</p>
                  <p>
                    Colors use 3, 4, 6, or 8 hex digits without
                    <code>#</code>
                    ; malformed colors are left to the browser.
                  </p>
                  <div class="help-parameters"></div>
                </section>
                <section data-panel="advanced" hidden>
                  <button type="button" class="btn btn-outline-secondary mb-3" data-target="#privacy-controls" data-privacy-settings hidden>Privacy settings</button>
                  <h3 class="h5 mb-3">URL options</h3>
                  <div class="form-check form-switch d-flex align-items-center gap-3 p-0 mb-2">
                    <input id="short-url" class="form-check-input fs-4 float-none m-0 flex-shrink-0" type="checkbox" role="switch" aria-describedby="short-url-help url-summary" />
                    <label class="form-check-label fw-semibold" for="short-url">
                      <i class="fa-solid fa-compress fa-fw me-2" aria-hidden="true"></i>
                      Shorter URL
                    </label>
                  </div>
                  <fieldset id="compression-options" class="border-0 p-0 m-0 mb-4" hidden>
                    <legend class="fs-6 fw-semibold mb-2">
                      What to compress
                      <button
                        id="compression-help"
                        class="btn btn-sm border-0 text-body-secondary p-1 ms-1"
                        type="button"
                        data-bs-toggle="popover"
                        data-bs-placement="bottom"
                        data-bs-title="Compression options"
                        data-bs-content="All settings uses one data parameter. Selected fields keep their parameter names and get a dr: compressed value. Unchecked fields remain directly editable in the URL. Readable parameters added to an all-settings link override its stored settings."
                        aria-label="How compression options work">
                        <i class="fa-solid fa-circle-info" aria-hidden="true"></i>
                      </button>
                    </legend>
                    <div class="d-flex flex-wrap gap-3 mb-3">
                      <label class="d-flex align-items-center gap-2">
                        <input class="form-check-input m-0" type="radio" name="compression-scope" value="all" />
                        <i class="fa-solid fa-compress" aria-hidden="true"></i>
                        All settings
                      </label>
                      <label class="d-flex align-items-center gap-2">
                        <input class="form-check-input m-0" type="radio" name="compression-scope" value="selected" />
                        <i class="fa-solid fa-list-check" aria-hidden="true"></i>
                        Selected fields
                      </label>
                    </div>
                    <div id="compression-selection" hidden>
                      <label class="form-label w-100" for="compression-search">
                        <i class="fa-solid fa-magnifying-glass fa-fw me-2" aria-hidden="true"></i>
                        Find a field
                        <input id="compression-search" type="search" class="form-control mt-1" placeholder="Search by label or parameter" />
                      </label>
                      <div id="compression-field-list" class="compression-fields overflow-auto border p-3"></div>
                      <p id="compression-empty" class="small mt-2 mb-0" hidden>No matching fields.</p>
                    </div>
                  </fieldset>
                  <p id="url-summary" class="fw-semibold mb-3" role="status" aria-live="polite"></p>
                  <aside class="p-3 bg-body-tertiary border-start border-3 border-primary" aria-label="Edit a saved overlay">
                    <p class="fw-semibold mb-1">
                      <i class="fa-solid fa-keyboard me-2" aria-hidden="true"></i>
                      Edit a saved overlay
                    </p>
                    <p class="mb-0">
                      Focus the overlay and press
                      <kbd>F2</kbd>
                      , or append
                      <code>#configure</code>
                      to its URL.
                    </p>
                  </aside>
                  <p id="url-load-error" class="text-danger mt-3 mb-0" role="alert" hidden></p>
                  <div class="border-top mt-4 pt-4">
                    <h3 class="h5 mb-2">Resource defaults</h3>
                    <p>Restore every setting for this resource and clear its saved configuration.</p>
                    <button id="restore-defaults" class="btn btn-outline-danger" type="button">
                      <i class="fa-solid fa-rotate-left me-2" aria-hidden="true"></i>
                      Restore resource defaults
                    </button>
                  </div>
                </section>
              </article>
            </div>
          </div>
        `)
        .appendTo("body");
      const modal = bootstrap.Modal.getOrCreateInstance(jqDialog[0]);
      const helpButton = $("#compression-help");
      const popover =
        typeof global.Popper?.createPopper === "function"
          ? bootstrap.Popover.getOrCreateInstance(helpButton[0], {
              trigger: "focus",
              container: jqDialog[0],
              animation: false
            })
          : null;
      if (!popover) helpButton.removeAttr("data-bs-toggle").attr("title", helpButton.attr("data-bs-content"));
      helpButton.on("keydown", (event) => {
        if (event.key !== "Escape" || !popover || !helpButton.attr("aria-describedby")) return;
        event.stopPropagation();
        popover.hide();
      });
      let helpTrigger;
      let helpOpen = false;
      const groups = new Map();
      // Build compression choices from the same field metadata as the form, preserving its groups.
      Object.entries(parameterRules).forEach(([name, rule], index) => {
        const section = rule.section || "Settings";
        if (!groups.has(section)) {
          const group = $(/* HTML */ `
            <fieldset class="border-0 p-0 m-0 mb-3"></fieldset>
          `).appendTo("#compression-field-list");
          $(/* HTML */ `
            <legend class="fs-6 fw-semibold mb-2"></legend>
          `)
            .text(section)
            .appendTo(group);
          groups.set(section, group);
        }
        const label = $(/* HTML */ `
          <label class="compression-field d-flex align-items-start gap-2 mb-2"></label>
        `).appendTo(groups.get(section));
        $(`<input class="form-check-input float-none m-0 mt-1 flex-shrink-0" type="checkbox" data-compress-field />`)
          .attr({ id: `compress-field-${index}`, value: name })
          .appendTo(label);
        const caption = $(/* HTML */ `
          <span class="text-break"></span>
        `)
          .text(rule.label || name)
          .prepend(
            $(/* HTML */ `
              <i></i>
            `)
              .addClass(`fa-solid ${fieldIcon(name, rule)} fa-fw me-2`)
              .attr("aria-hidden", "true")
          )
          .appendTo(label);
        $(/* HTML */ `
          <code class="d-block small"></code>
        `)
          .text(rule.parameter || name)
          .appendTo(caption);
      });
      jqDialog.on("change", '#short-url, input[name="compression-scope"], [data-compress-field]', (event) => {
        const control = event.target;
        const field = control.id === "short-url" ? "short_url" : control.name === "compression-scope" ? "compression_scope" : "compression_fields";
        const finish = event.originalEvent && global.bySiteAnalytics?.begin("configuration_changed", field);
        syncCompressionOptions();
        savePreferences();
        generateURL().then((valid) => {
          if (valid && finish) finish();
        });
      });
      // Factory reset clears persisted state and reloads; normal form Reset keeps the opening baseline.
      $("#restore-defaults").on("click", () => {
        urlGeneration++;
        try {
          localStorage.removeItem(preferenceKey);
        } catch {}
        try {
          document.cookie = `${preferenceKey}=;max-age=0;path=${preferencePath}`;
        } catch {}
        const url = new URL(location.href);
        url.search = "";
        url.hash = "configure";
        history.replaceState(null, "", url);
        location.reload();
      });
      $("#compression-search").on("input", function () {
        const term = this.value.trim().toLowerCase();
        $(".compression-field").prop("hidden", function () {
          return !$(this).text().toLowerCase().includes(term);
        });
        for (const group of groups.values())
          group.prop(
            "hidden",
            group
              .find(".compression-field")
              .get()
              .every((label) => label.hidden)
          );
        $("#compression-empty").prop(
          "hidden",
          [...groups.values()].some((group) => !group.prop("hidden"))
        );
      });
      if (typeof CompressionStream !== "function" || typeof DecompressionStream !== "function") {
        $("#short-url").prop({ checked: false, disabled: true });
        $("#short-url-help").append(" Shorter URLs are not supported by this browser.");
      }
      loadCompressionOptions(location.search, compressedFields, true);
      if (parameterError) $("#url-load-error").text(parameterError).prop("hidden", false);
      $("#advanced-options").on("click", () => {
        bootstrap.Tooltip.getInstance($("#advanced-options")[0])?.hide();
        showSection("advanced");
      });
      jqHost.find('.settings-toolbar [data-bs-toggle="tooltip"]').attr({ "data-bs-placement": "bottom", "data-bs-fallback-placements": '["bottom"]' });
      jqHost.find('#bywr-accessibility [data-bs-toggle="tooltip"]').attr({ "data-bs-placement": "left", "data-bs-fallback-placements": '["left"]' });
      if (typeof global.Popper?.createPopper === "function") byCommon.initBootstrap({ tooltipsOnly: true, root: jqHost[0] });
      else $("#advanced-options").removeAttr("data-bs-toggle");
      const previewSize = $("#preview-viewport")[0].viewBox.baseVal;
      jqDialog.find(".help-dimensions").text(`The preview uses ${previewSize.width} x ${previewSize.height} pixels. Use those source dimensions as a starting point and adjust them to your layout.`);
      // Generate defaults, constraints, and examples from live rules so help stays aligned with resources.
      const jqParameters = jqDialog.find(".help-parameters");
      function buildParameterReference() {
        if (jqParameters.children().length) return;
        const ACCEPTED_TYPES = {
          keybinding: "Off, a physical key code, or a combination joined by +",
          color: "Hex color: 3, 4, 6, or 8 digits; omit # in URLs",
          url: "URL or relative asset path",
          font: "Font family or CSS font stack",
          datetime: "Absolute ISO 8601 timestamp",
          timezone: "IANA time zone; empty uses the local zone",
          timezones: "Up to three IANA time zones, separated by newlines",
          locale: "BCP 47 locale tag; empty uses the browser locale",
          entries: "JSON matching this field's default structure",
          mapping: "Input mapping JSON array"
        };
        for (const name of Object.keys(parameterRules)) {
          const rule = parameterRules[name] || {};
          const [title, defaultValue, values, example] = [
            rule.label || name,
            rule.type === "color" ? colorDigits(String(rule.default)) : typeof rule.default === "object" ? JSON.stringify(rule.default) : (rule.default ?? "Empty"),
            (rule.options && Object.keys(rule.options).join(", ")) || (rule.min !== undefined ? `${rule.min} to ${rule.max}` : ACCEPTED_TYPES[rule.type] || "Text"),
            rule.type === "color" ? colorDigits(String($(form.elements.namedItem(name)).val())) : ($(form.elements.namedItem(name)).val() ?? "")
          ];
          const jqDefinition = $(/* HTML */ `
            <section class="definition border mb-3 p-3 bg-body-tertiary"></section>
          `).appendTo(jqParameters);
          $(/* HTML */ `
            <h3 class="h5 mb-2 d-flex flex-wrap align-items-center gap-2"></h3>
          `)
            .text(title)
            .prepend(
              $(/* HTML */ `
                <i></i>
              `)
                .addClass(`fa-solid ${fieldIcon(name, rule)} fa-fw`)
                .attr("aria-hidden", "true")
            )
            .append(
              $(/* HTML */ `
                <code class="d-inline-block bg-secondary-subtle text-primary border p-1"></code>
              `).text(`${rule.parameter || name}=`)
            )
            .appendTo(jqDefinition);
          $(/* HTML */ `
            <div class="codeblock bg-black text-white border p-2 mb-3 font-monospace text-break lh-lg"></div>
          `)
            .text(`${location.pathname.split("/").pop() || "index.html"}?${new URLSearchParams({ [rule.parameter || name]: example })}`)
            .appendTo(jqDefinition);
          const jqList = $(/* HTML */ `
            <ul class="list-unstyled mb-0"></ul>
          `).appendTo(jqDefinition);
          for (const [label, value] of [
            ["Default: ", defaultValue],
            ["Accepted: ", values],
            ["", rule.description]
          ]) {
            $(/* HTML */ `
              <li class="mb-2 text-break"></li>
            `)
              .append(
                $(/* HTML */ `
                  <strong></strong>
                `).text(label),
                $(/* HTML */ `
                  <span></span>
                `).text(value)
              )
              .appendTo(jqList);
          }
        }
      }

      const TITLES = {
        info: "About",
        obs: "Use with OBS",
        params: "Parameters",
        advanced: "Advanced options"
      };
      initResourceHelp?.(jqDialog[0], TITLES, closeHelp);
      jqDialog.find('[data-panel="info"]').append(/* HTML */ `
        <section class="small mt-4 pt-3 border-top border-secondary-subtle" aria-labelledby="release-contributions-title">
          <h3 id="release-contributions-title" class="h6 mb-3">
            <i class="fa-brands fa-github me-2" aria-hidden="true"></i>
            Early access &amp; contributions
          </h3>
          <p>
            <i class="fa-solid fa-triangle-exclamation me-1" aria-hidden="true"></i>
            TBD resources include working demos while their live integrations are being defined. Alpha means early testing and Beta means broader testing. Try your setup before going live.
          </p>
          <p class="mb-0">
            Help improve stream.HTML on GitHub:
            <a href="https://github.com/byuwur/stream.html/pulls" target="_blank" rel="noopener">
              <i class="fa-solid fa-code-pull-request me-1" aria-hidden="true"></i>
              contribute a pull request
            </a>
            or
            <a href="https://github.com/byuwur/stream.html/issues" target="_blank" rel="noopener">
              <i class="fa-solid fa-bug me-1" aria-hidden="true"></i>
              report an issue
            </a>
            . Bug reports, ideas, and fixes are welcome.
          </p>
        </section>
      `);
      jqDialog.find("[data-panel]").addClass("motion-layer");
      let helpSectionGeneration = 0;
      /**
       * Open the requested help panel and synchronize the navigation hash.
       * @param {string} section Section identifier or label.
       * @returns {Promise<void>} Resolves after selecting the requested page or a newer request supersedes it.
       */
      async function showSection(section) {
        if (section === "params") buildParameterReference();
        if (jqDialog.hasClass("show") && jqDialog.find('[data-section][aria-current="page"]').data("section") === section) return;
        const generation = ++helpSectionGeneration;
        popover?.hide();
        // Switching tabs in an open dialog must not replace the element that should regain focus.
        if (!jqDialog.hasClass("show")) helpTrigger = document.activeElement;
        jqDialog.find("#help-title").text(TITLES[section]);
        jqDialog.find("[data-section]").removeClass("active").removeAttr("aria-current").filter(`[data-section="${section}"]`).addClass("active").attr("aria-current", "page");
        if (location.hash !== `#${section}`) location.hash = section;
        const panels = jqDialog.find("[data-panel]");
        if (!jqDialog.hasClass("show")) {
          panels.prop({ hidden: true, inert: true }).filter(`[data-panel="${section}"]`).prop({ hidden: false, inert: false });
          modal.show();
          return;
        }
        // Exit before entering so text from different help pages never overlaps.
        await Promise.all(
          panels
            .filter(`[data-panel!="${section}"]`)
            .get()
            .map((panel) => setVisible(panel, false))
        );
        if (generation !== helpSectionGeneration || !jqDialog.hasClass("show")) return;
        jqDialog.find("article").scrollTop(0);
        setVisible(panels.filter(`[data-panel="${section}"]`), true);
      }
      function closeHelp() {
        modal.hide();
      }
      jqDialog.on("click", "[data-section]", function () {
        showSection($(this).data("section"));
      });
      $(document).on("keydown", async (event) => {
        if (event.originalEvent?.repeat || event.originalEvent?.isComposing || event.isDefaultPrevented() || event.ctrlKey || event.metaKey) return;
        if (event.key === "F1" && !event.altKey && !event.shiftKey) {
          event.preventDefault();
          showSection("info");
          return;
        }
        if (event.key === "F2" && !event.altKey && !event.shiftKey) {
          if (global !== global.top) return;
          event.preventDefault();
          const url = await currentOverlayURL();
          if (!url) return;
          if (!url.search) {
            // Overlay mode requires a query; bare tool links otherwise reopen the editor.
            url.search = sameResourceURL(url) && savedPreferences.query ? savedPreferences.query : settingsURL(resource, Object.fromEntries(Object.entries(parameterRules).map(([name, rule]) => [name, rule.default]))).search;
          }
          location.assign(url.href);
          return;
        }
        if (!event.altKey || !event.shiftKey || !["KeyP", "KeyA", "KeyO", "KeyC", "KeyU", "KeyM"].includes(event.code)) return;
        event.preventDefault();
        switch (event.code) {
          case "KeyP":
            showSection("params");
            return;
          case "KeyA":
            showSection("advanced");
            return;
          case "KeyO":
            if ($("#copy-url").prop("disabled")) return urlEdited ? $("#overlay-url")[0].reportValidity() : reportEditorValidity();
            $("#preview-url")[0].click();
            return;
          case "KeyC":
            await copyURL();
            return;
        }
        const focusControl = () => {
          if (event.code === "KeyU") $("#overlay-url").trigger("focus").trigger("select");
          else if ($("#tool-picker").data("select2")) $("#tool-picker").select2("open");
          else $("#tool-picker").trigger("focus");
        };
        if (helpOpen) {
          // Bootstrap ignores hide() during opening; retry after shown, then move focus after hidden.
          jqDialog.one("shown.bs.modal", closeHelp).one("hidden.bs.modal", () => {
            jqDialog.off("shown.bs.modal", closeHelp);
            focusControl();
          });
          closeHelp();
        } else focusControl();
      });
      jqDialog.find(".help-close").on("click", closeHelp);
      jqDialog
        .on("show.bs.modal", () => {
          helpOpen = true;
        })
        .on("hidden.bs.modal", () => {
          helpOpen = false;
          if (helpTrigger?.isConnected) helpTrigger.focus();
        })
        .on("hide.bs.modal", () => {
          popover?.hide();
          // Keep imported URLs in editor mode when help closes and the page is reloaded.
          if (TITLES[location.hash.slice(1)]) history.replaceState(null, "", `${location.pathname + location.search}${location.search.length > 1 ? "#configure" : ""}`);
        })
        .on("shown.bs.modal", () => {
          if (!TITLES[location.hash.slice(1)]) closeHelp();
        });
      function syncHelpHash() {
        const section = location.hash.slice(1);
        if (TITLES[section]) showSection(section);
        else closeHelp();
      }
      $(window).on("hashchange", syncHelpHash);
      syncHelpHash();

      const jqLinks = jqHost.find(".footer-links");
      $("<a>", { href: homeURL, text: "Home", class: "d-block px-3 py-2 link-body-emphasis" }).appendTo(jqLinks);
      jqDialog.find(".modal-header [data-section]").each((_, tab) => {
        const section = tab.dataset.section;
        $("<a>", { href: "#" + section, text: section === "params" ? "Parameter reference" : $(tab).text().trim(), class: "d-block px-3 py-2 link-body-emphasis" }).appendTo(jqLinks);
      });
      $(document).on("click", 'a[href^="#"]', function (event) {
        const section = $(this).attr("href").slice(1);
        if (!TITLES[section]) return;
        event.preventDefault();
        const flyoutTrigger = $(this).closest("#config-navigation").length && jqHost.find('[aria-controls="config-navigation"]')[0];
        $(flyoutTrigger || this).trigger("focus");
        showSection(section);
      });
    }

    // ===== TOOL NAVIGATION =====

    /**
     * Search and navigate the homepage's tool order without adding navigation to overlay settings.
     * @returns {void}
     */
    function initTools() {
      $(".home-link").attr("href", homeURL);
      const jqSelect = $("#tool-picker").empty();
      if (!jqSelect.length) return;
      const placeholder = jqSelect.attr("aria-label");
      $(/* HTML */ `
        <option></option>
      `)
        .val("")
        .text(placeholder)
        .appendTo(jqSelect);
      byConfigurator.catalog.availableTools.forEach((tool) => {
        $(/* HTML */ `
          <option></option>
        `)
          .val(tool.id)
          .text(`${tool.name} (${tool.status})`)
          .attr({ "data-name": tool.name, "data-status": tool.status, "data-icon": tool.icon, "data-category": byConfigurator.catalog.categories.find((category) => category.id === tool.category).name })
          .appendTo(jqSelect);
      });
      const current = jqSelect.closest(".tool-switcher").data("tool");
      jqSelect.val(byConfigurator.catalog.availableTools.some((tool) => tool.id === current) ? current : "");

      function toolOption(option) {
        if (!option.id) return option.text;
        const label = $(/* HTML */ `
          <span></span>
        `);
        const title = $(/* HTML */ `
          <span class="d-inline-flex align-items-center mw-100"></span>
        `).appendTo(label);
        $(
          /* HTML */ `
            <i></i>
          `,
          { class: `fa-solid ${$(option.element).attr("data-icon")} fa-fw flex-shrink-0 me-2`, "aria-hidden": "true" }
        ).appendTo(title);
        title.append(
          $(
            /* HTML */ `
              <span></span>
            `,
            { class: "tool-name text-truncate", text: $(option.element).attr("data-name") }
          ),
          $(/* HTML */ `
            <span class="resource-status badge rounded-pill border fw-normal align-middle flex-shrink-0 ms-2"></span>
          `).text($(option.element).attr("data-status"))
        );
        return label;
      }
      /**
       * Keep categories visible without grouping away the homepage's priority order.
       * @param {Object} option Select2 option data.
       * @returns {jQuery|string}
       */
      function toolResult(option) {
        const label = toolOption(option);
        if (option.id)
          $(
            /* HTML */ `
              <small></small>
            `,
            { class: "tool-category", text: $(option.element).attr("data-category") }
          ).appendTo(label);
        return label;
      }
      initSelect2(jqSelect, {
        placeholder,
        selectionCssClass: "bg-transparent border border-light rounded-0 h-auto",
        templateResult: toolResult,
        templateSelection: toolOption
      });
      jqSelect.on("change", () => {
        const value = jqSelect.val();
        if (value && value !== current) {
          global.bySiteAnalytics?.selectTool(value);
          location.assign(new URL(`${value}/${location.protocol === "file:" ? "index.html" : ""}`, byConfigurator.catalog.root).href);
        }
      });
    }

    // ===== EDITOR MOTION, FIELD VISIBILITY AND VALIDATION =====

    /**
     * Ease newly visible field groups with the optional shared transition helper.
     * @param {HTMLElement|jQuery} container Newly opened group or conditional field wrapper.
     * @returns {void}
     */
    function revealFields(container) {
      const controls = $(container)
        .find(".config-field")
        .addBack(".config-field")
        .filter(function () {
          // A closed group can briefly have dimensions while editor styles are still loading.
          return $(this).is(":visible") && !$(this).parents("[hidden], [inert], .collapse:not(.show)").length;
        });
      const reveal = (fields) => $(fields).removeClass("motion-enter animate__animated animate__fadeIn");
      if (typeof global.byTransition === "function") controls.each((_, field) => global.byTransition(field, reveal));
      else reveal(controls);
    }

    /**
     * Expand or collapse either group type, applying the latest request after an active transition.
     * @param {HTMLElement} element Section or subsection collapse container.
     * @param {boolean} expanded Requested final state.
     * @returns {void}
     */
    function setExpanded(element, expanded) {
      const panel = $(element).off(".settingsExpand");
      const apply = () => panel.off(".settingsExpand").collapse(expanded ? "show" : "hide");
      if (panel.hasClass("collapsing")) panel.one("shown.bs.collapse.settingsExpand hidden.bs.collapse.settingsExpand", apply);
      else apply();
    }

    /**
     * Use the shared when rules to disable and hide inactive fields and their descendants.
     * Controls retain drafts for re-enabling; applyParameters() resets their effective renderer values.
     * @returns {void}
     */
    function syncFieldVisibility() {
      // Availability follows current form drafts; settings still contains the last accepted values.
      const values = Object.fromEntries(fields.map((input) => [input.name, input.type === "checkbox" ? (input.checked ? input.value : input.dataset.uncheckedValue) : input.value]));
      const changes = [];
      for (const input of fields) {
        if (!parameterRules[input.name].when) continue;
        input.disabled = !fieldEnabled(parameterRules, values, input.name);
        $(input).siblings(".timestamp-picker, [data-regional-picker]").prop("disabled", input.disabled);
        const wrapper = $(input).closest(".conditional-field");
        changes.push([wrapper, !input.disabled]);
      }
      for (const input of fields) $(input).triggerHandler("sync.controls");
      imageInputs.forEach((widget) => widget.sync());
      // Hide empty headings too, so disabled descendants do not leave blank groups in the form.
      jqForm.find(".field-subsection, [data-config-section]").each((_, container) => {
        const group = $(container);
        const target = group.is("[data-config-section]") ? group.closest(".accordion-item") : group;
        changes.push([target, group.find("[name]:enabled").length > 0]);
      });
      if (acceptedGeneration < 0) {
        for (const [wrapper, visible] of changes) wrapper.prop({ hidden: !visible, inert: !visible });
      } else setVisibility(changes);
    }

    /**
     * Restore a cleared canonical control from resource defaults, then resynchronize its widgets.
     * Incomplete numeric input (such as a minus sign) is invalid input, not a request to reset.
     * List/mapping editors own their hidden values, including empty sentinels for invalid drafts.
     * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} field Named form control.
     * @returns {void}
     */
    function restoreEmptyField(field) {
      if (field.type === "checkbox" || field.validity.badInput) return;
      const rule = parameterRules[field.name];
      if (["entries", "mapping"].includes(rule.type)) return;
      if (rule.type === "number" && field.value !== "" && Number.isFinite(Number(field.value))) {
        const value = Number(field.value);
        const clamped = Math.max(rule.min ?? -Infinity, Math.min(rule.max ?? Infinity, value));
        if (value !== clamped) $(field).val(clamped).triggerHandler("sync.controls");
      }
      if (["text", "textarea"].includes(rule.type) && !rule.styleProperty && !rule.validate) {
        if (!field.value.trim()) field.value = "";
        return;
      }
      if (field.value !== "" && !(rule.type === "number" && Number(field.value) === 0 && (rule.zeroIsDefault || !byStream.validParameter(parameterRules, field.name, field.value)))) return;
      const value = rule.default;
      const text = typeof value === "object" ? JSON.stringify(value) : String(value);
      if (text === "") return;
      // Imported/custom defaults may not exist in a picker's initial option list.
      if (field.tagName === "SELECT" && ![...field.options].some((option) => option.value === text)) field.add(new Option(text, text));
      $(field).val(text).trigger("change");
    }

    /**
     * Sets a field's validation message using the active renderer's parameter rules.
     * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} field Named form control.
     * @returns {boolean} Whether the control passes custom and native validation.
     */
    function validField(field) {
      if (field.disabled) {
        // A hidden dependent field must not keep an earlier error active or block URL generation.
        field.setCustomValidity("");
        $(field).removeClass("is-invalid").attr("aria-invalid", "false");
        return true;
      }
      const jqField = $(field);
      const rule = parameterRules[field.name];
      let valid = byStream.validParameter(parameterRules, field.name, jqField.val() ?? "");
      if (valid && rule.image) valid = imageValueAllowed(field.value);
      const imageKeys = rule.entries?.textFields.filter(([, , type]) => type === "image").map(([key]) => key);
      if (valid && imageKeys?.length) valid = JSON.parse(field.value).every((entry) => imageKeys.every((key) => imageValueAllowed(entry[key])));
      field.setCustomValidity(valid ? "" : "Enter a valid value for this setting.");
      // Hidden controls are excluded from native validation, including the account JSON.
      const accepted = field.checkValidity() && valid;
      jqField.toggleClass("is-invalid", !accepted).attr("aria-invalid", String(!accepted));
      if (!accepted) {
        jqField.parents(".accordion-collapse, .subsection-collapse").each((_, group) => setExpanded(group, true));
      }
      return accepted;
    }

    /**
     * Update existing controls; URL imports preserve the opening Reset baseline.
     * Only startup passes saveDefaults=true; later imports must not overwrite native defaultValue/defaultChecked.
     * @param {ResourceSettings} values Accepted settings to reflect in the existing form controls.
     * @param {boolean} [saveDefaults=false] Capture initial values as native Reset defaults.
     * @returns {void}
     */
    function setFields(values, saveDefaults = false) {
      $(fields).each(function () {
        const jqField = $(this);
        const value = values[this.name];
        if (jqField.is(":checkbox")) {
          const checked = String(value) === jqField.val();
          jqField.prop("checked", checked);
          if (saveDefaults) jqField.prop("defaultChecked", checked);
        } else {
          if (parameterRules[this.name].type === "font" && jqField.is("select") && ![...this.options].some((option) => option.value === value)) this.add(new Option(value, value));
          jqField.val(typeof value === "object" ? JSON.stringify(value) : value);
          // Imports update current values; only initial setup may change the native Reset baseline.
          if (!saveDefaults) return;
          if (jqField.is("select"))
            jqField.find("option").prop("defaultSelected", function () {
              return this.selected;
            });
          else jqField.prop("defaultValue", jqField.val());
        }
      });
    }

    // ===== EDITOR STARTUP AND EVENT HANDLERS =====

    /**
     * Replace settings from defaults plus an imported URL/JSON object, retaining widget lifetimes and Reset.
     * @param {URLSearchParams} values Validated/imported raw values; runtime rules resolve their effective values.
     * @returns {void}
     */
    function loadSettings(values) {
      cancelImageInputs();
      resource.normalizeParameters?.(values);
      const loaded = {
        ...resource.constants,
        ...Object.fromEntries(Object.entries(parameterRules).map(([name, field]) => [name, structuredClone(field.default)]))
      };
      byStream.applyParameters(parameterRules, loaded, values);
      Object.assign(settings, loaded);
      setFields(settings);
      // Widget handlers observe the replacement without bubbling a generation for every field.
      $(fields).each((_, field) => $(field).triggerHandler("change"));
    }

    // Capture Reset defaults before widgets replace controls, then enhance fields and bind edits once.
    try {
      setFields(settings, true);

      // Resource editor extensions reuse these services instead of creating separate widget/URL lifecycles.
      const editor = {
        generateURL,
        async currentPreview() {
          const url = await currentOverlayURL();
          if (!url || !sameResourceURL(url)) throw new Error("Apply valid settings for this resource before exporting.");
          const frame = jqHost.find("#overlay-preview")[0];
          const target = previewURL;
          const deadline = performance.now() + 12000;
          while (target === previewURL && performance.now() < deadline) {
            const view = frame.contentWindow;
            if (!frame.contentDocument) throw new Error("Open the configurator over HTTP or HTTPS to export its preview.");
            if (view.location.href === target && view.byStreamOverlay && view.document.readyState === "complete") return view;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error("The preview changed or is still loading. Try exporting again.");
        },
        initEntryEditor,
        initAppearancePresets,
        initTimestampFields,
        initTimeZoneField: initRegionalField,
        platforms: byStream.platforms,
        initSelect2
      };
      const configureResource = resource.configureResource || byConfigurator.configureResource;
      const { initResourceHelp } = configureResource?.(resource, editor) || {};
      for (const input of fields) {
        const name = input.name;
        const field = resource.fields[name];
        if (field.type === "number" && !field.compact) initNumberRange(input, field);
        if (field.type === "keybinding") initKeyBinding(input, field);
        if (field.type === "select") initChoiceButtons(input, field);
        if (field.entries)
          initEntryEditor(name, settings[name], {
            ...field.entries,
            choices: field.entries.choices === "platforms" ? byStream.platforms : field.entries.choices
          });
        if (["timezone", "timezones", "locale"].includes(field.type)) initRegionalField(name);
      }
      for (const input of fields) {
        const rule = parameterRules[input.name];
        if (rule.image)
          initImageInput(input, () =>
            typeof rule.image === "function" ? rule.image(Object.fromEntries(fields.map((field) => [field.name, field.type === "checkbox" ? (field.checked ? field.value : field.dataset.uncheckedValue) : field.value]))) : true
          );
      }
      const imageObserver = new MutationObserver(() => {
        imageInputs.forEach((widget, input) => {
          if (!input.isConnected) widget.destroy();
        });
      });
      imageObserver.observe(form, { childList: true, subtree: true });
      $(global)
        .on("pagehide", () => {
          cancelImageInputs();
          imageObserver.disconnect();
        })
        .on("pageshow", (event) => {
          if (event.originalEvent.persisted) imageObserver.observe(form, { childList: true, subtree: true });
        });
      jqForm.on("reset", cancelImageInputs);
      if (resource.presets) initAppearancePresets();
      initTimestampFields(Object.keys(resource.fields).filter((name) => resource.fields[name].type === "datetime"));
      $("#accessibility-toggle").on("click", function (event) {
        event.preventDefault();
        const menu = $("#bywr-accessibility-buttons");
        const visible = menu.prop("hidden") || menu.hasClass("animate__fadeOut");
        setVisible(menu, visible);
        $(this).attr("aria-expanded", String(visible));
      });
      initTheme();
      initTools();
      initFontPickers();
      initHelpDialog(initResourceHelp);
      initColorPickers();
      byConfigurator.initImageExport?.(resource, editor);
      jqForm
        .find("select")
        .not(".image-provider, .entry-key select")
        .each((_, select) => initSelect2(select));
      for (const input of fields) initFieldRestore(input, parameterRules[input.name]);
      // View requests also supersede earlier clicks while asynchronous validation is pending.
      let settingsViewGeneration = 0;
      // All editing surfaces share a revision so queued work cannot overwrite a newer draft.
      const generateURLDebounced = global.debounce((generation) => {
        if (generation === urlGeneration) generateURL();
      });
      const applyURLDebounced = global.debounce((generation) => {
        if (generation === urlGeneration) applyEditedURL(true);
      });
      $("[data-settings-view]").on("click", async function () {
        const generation = ++settingsViewGeneration;
        if ($(this).attr("aria-pressed") === "true") return;
        const valid = await currentOverlayURL();
        if (generation !== settingsViewGeneration) return;
        if (!valid) return reportEditorValidity();
        const json = this.dataset.settingsView === "json";
        jsonEdited = false;
        syncJSON();
        $("[data-settings-view]").removeClass("active btn-outline-primary").addClass("btn-outline-secondary").attr("aria-pressed", "false");
        $(this).removeClass("btn-outline-secondary").addClass("active btn-outline-primary").attr("aria-pressed", "true");
        const outgoing = json ? form : $("#settings-json-panel")[0];
        const incoming = json ? $("#settings-json-panel")[0] : form;
        setVisible(outgoing, false);
        jqHost.find(".settings-panel").toggleClass("json-view", json);
        setVisible($("#form-actions"), !json);
        $("#copy-json, #json-options").each((_, element) => setVisible(element, json));
        setVisible(incoming, true);
        if (!json) revealFields(jqForm);
        setMessage("#json-status", "");
      });
      $("[data-expand-sections]").on("click", function () {
        const expand = this.dataset.expandSections === "true";
        jqForm.find(".accordion-collapse").each((_, group) => {
          const panel = $(group).off(".expandSubsections");
          const applySubsections = () => panel.find(".subsection-collapse").each((_, subsection) => setExpanded(subsection, expand));
          // Expand children after the parent reaches auto height so neither transition clips the other.
          if (expand && !panel.is(".show:not(.collapsing)")) {
            panel.on("shown.bs.collapse.expandSubsections", function (event) {
              if (event.target !== group) return;
              panel.off(".expandSubsections");
              applySubsections();
            });
          } else applySubsections();
          setExpanded(group, expand);
        });
      });
      $("#json-all-fields").on("change", async function () {
        const finish = global.bySiteAnalytics?.begin("configuration_changed", "json_all_fields");
        const checked = this.checked;
        if (!(await currentOverlayURL())) {
          this.checked = !checked;
          return reportEditorValidity();
        }
        jsonEdited = false;
        syncJSON();
        finish?.();
      });
      $(jsonInput)
        .on("input", (event) => {
          cancelImageInputs();
          groupEdit("configuration_changed", "configuration_json");
          jsonEdited = true;
          urlEdited = false;
          setMessage("#json-status", "");
          const generation = ++urlGeneration;
          if (!event.originalEvent?.isComposing) generateURLDebounced(generation);
        })
        .on("compositionstart", () => urlGeneration++)
        .on("compositionend", () => generateURLDebounced(++urlGeneration))
        .on("change", async () => {
          if (!(await generateURL()) || document.activeElement === jsonInput) return;
          // Reformat only after leaving the editor; typing must preserve its draft and caret.
          jsonEdited = false;
          syncJSON();
        });
      $("#copy-json").on("click", async () => {
        const copied = global.bySiteAnalytics?.begin("resource_copied");
        if (!(await currentOverlayURL())) return;
        try {
          await navigator.clipboard.writeText(jsonInput.value);
          copied?.();
          setMessage("#json-status", "Copied!");
        } catch {
          $(jsonInput).trigger("focus").trigger("select");
          setMessage("#json-status", "Press Ctrl+C (or Command+C) to copy the selected JSON.");
        }
      });
      jqForm
        .on("focusout", "[name]", function () {
          if (parameterRules[this.name]) restoreEmptyField(this);
        })
        .on("change", syncFieldVisibility)
        .on("show.bs.collapse hide.bs.collapse", ".accordion-collapse, .subsection-collapse", function (event) {
          if (event.target === this) $(this).removeData("heightEffect").removeClass("motion-resize");
        })
        .on("show.bs.collapse", ".accordion-collapse, .subsection-collapse", function (event) {
          if (event.target !== this) return;
          // Bootstrap makes the content visible after show; begin field feedback before the next paint.
          requestAnimationFrame(() => revealFields(this));
        })
        .on("shown.bs.collapse hidden.bs.collapse", ".accordion-collapse", () => savePreferences())
        .on("input change", (event) => {
          const name = event.target.name;
          if (operation && (jsonEdited || urlEdited) && Object.hasOwn(parameterRules, name)) operation = null;
          if (acceptedGeneration >= 0 && !operation && Object.hasOwn(parameterRules, name) && !edits.has(name)) {
            const finish = global.bySiteAnalytics?.begin("configuration_changed", name);
            if (finish) edits.set(name, { previous: JSON.stringify(settings[name]), finish });
          }
          urlEdited = false;
          jsonEdited = false;
          const generation = ++urlGeneration;
          if (!event.originalEvent?.isComposing) generateURLDebounced(generation);
        })
        .on("compositionstart", () => urlGeneration++)
        .on("compositionend", () => generateURLDebounced(++urlGeneration))
        .on("submit", (event) => {
          event.preventDefault();
          generateURL();
          form.reportValidity();
        })
        .on("reset", () => {
          groupEdit("configuration_changed", "configuration_reset");
          jsonEdited = false;
          urlEdited = false;
          urlGeneration++;
          setTimeout(() => {
            jqForm.find("select").trigger("change.select2");
            $('#short-url, input[name="compression-scope"], [data-compress-field]').each(function () {
              this.checked = this.defaultChecked;
            });
            if ($("#short-url").prop("disabled")) $("#short-url").prop("checked", false);
            $("#compression-search").val("").trigger("input");
            $("#short-url").trigger("change");
          }, 0);
        });
      $("#copy-url")
        .on("click", copyURL)
        .on("mouseleave focusout", () => $("#copy-url .copy-label").text("Copy URL"));
      $("#overlay-url")
        .on("input", function (event) {
          cancelImageInputs();
          groupEdit("resource_loaded");
          urlEdited = true;
          jsonEdited = false;
          urlGeneration++;
          const url = readEditorURL();
          if (url) url.hash = "";
          $("#preview-url").attr("href", url?.href || null);
          $("#copy-url").prop("disabled", !url);
          setMessage("#copy-status", url ? "URL changes apply after typing pauses." : "Enter a complete overlay URL.");
          if (!event.originalEvent?.isComposing) applyURLDebounced(urlGeneration);
        })
        .on("compositionstart", () => urlGeneration++)
        .on("compositionend", () => applyURLDebounced(urlGeneration))
        .on("change", () => applyEditedURL())
        .on("keydown", (event) => {
          if (event.key !== "Enter" || event.originalEvent?.isComposing) return;
          event.preventDefault();
          applyEditedURL();
        });
      $(window)
        .on("pagehide", () => {
          // Invalidate asynchronous work while leaving the document, including before bfcache storage.
          urlGeneration++;
        })
        .on("pageshow", (event) => {
          if (event.originalEvent.persisted && !urlEdited) generateURL();
        });
      byCommon.init();
      generateURL();
      revealFields(jqForm);
    } catch (error) {
      console.error("Error loading configurator:", error);
      $("body").text("Unable to load the tool. Check your internet connection and keep its local files together, then reload.");
    }
  };

  /* Optional analytics for this project's public website. */
  function initSiteAnalytics() {
    "use strict";
    // ===== WEBSITE AND ELIGIBLE ROUTES =====
    const PROJECT = "stream_html";
    const SITE = "stream.HTML";
    const HOSTS = ["stream.byuwur.co", "controller.byuwur.co"];
    const MEASUREMENT = "G-YBLWBPK758";
    const PREFERENCE = "byuwur_analytics";
    const LIFETIME = 180 * 86400;
    const DISABLE_KEY = "ga-disable-" + MEASUREMENT;
    const production = location.protocol === "https:" && HOSTS.includes(location.host);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.protocol === "file:";
    if (window.top !== window || (!production && !local) || window.bySiteAnalytics) return;
    const siteRoot = root;

    const ACTIONS = ["configuration_changed", "resource_selected", "resource_loaded", "content_processed", "resource_exported", "resource_copied"];
    function isTool(id) {
      return window.byConfigurator?.catalog.availableTools.some((tool) => tool.id === id);
    }
    function route(url, referrerOnly = false) {
      const pathname = url.pathname.endsWith("/index.html") ? url.pathname.slice(0, -"index.html".length) : url.pathname;
      const path = (pathname.endsWith("/") ? pathname.slice(0, -1) : pathname) || "/";
      const alias = url.hostname === "controller.byuwur.co";
      if (!alias && path === "/") return { path: "/", surface: "landing", resource: "catalog" };
      const tool = alias && path === "/" ? "controller" : path.slice(1);
      if (!isTool(tool) || (alias && tool !== "controller")) return;
      if (!referrerOnly && (!document.querySelector("form[data-configurator]") || window.byStreamOverlay)) return;
      if (url.search && !url.hash) return;
      return { path: path === "/" ? path : path + "/", surface: "configurator", resource: tool };
    }

    // ===== CONSENT AND REFERRERS =====
    function choice() {
      const values = document.cookie.split("; ").filter((part) => part.startsWith(PREFERENCE + "="));
      if (values.length !== 1) return "";
      const match = /^byuwur_analytics=v1\.(yes|no)\.(\d{10})$/.exec(values[0]);
      const age = Date.now() / 1000 - Number(match?.[2]);
      return match && age >= 0 && age < LIFETIME && !(blockedChoice && match[1] === "yes") ? match[1] : "";
    }

    const PORTFOLIO_PATHS = [
      "/en", "/es", "/ja", "/v1", "/v1/en", "/v1/es", "/v1/ja",
      "/privacy", "/privacy/dotview", "/privacy/stream.html", "/privacy/stream.fgc", "/privacy/files.host",
      "/cookies", "/cookies/dotview", "/cookies/stream.html", "/cookies/stream.fgc", "/cookies/files.host"
    ];
    const STREAM_PATHS = [
      "/main", "/controller", "/keyboard", "/popup", "/clock", "/timer", "/webcam", "/ticker", "/watermark",
      "/lower-thirds", "/qr", "/reminder", "/badge", "/credits", "/schedule", "/sponsors", "/info", "/effects",
      "/hud", "/timeline", "/randomizer", "/quotes", "/shortcuts", "/chat", "/counter", "/now-playing"
    ];

    function safeReferrer(value) {
      try {
        const url = new URL(value);
        if (!["https:", "http:"].includes(url.protocol)) return "";
        if (HOSTS.includes(url.host)) {
          const page = route(url, true);
          if (page) return url.origin + page.path;
        }
        // A browser may supply a same-operator route. Retain only published path names.
        const path = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) || "/" : url.pathname;
        if (["byuwur.co", "www.byuwur.co"].includes(url.host) && PORTFOLIO_PATHS.includes(path)) return url.origin + path;
        if (url.host === "spa.byuwur.co") return "";
        if (url.host === "stream.byuwur.co" && STREAM_PATHS.includes(path)) return url.origin + path + "/";
        return url.origin + "/";
      } catch {
        return "";
      }
    }

    // ===== GOOGLE TAG LIFECYCLE =====
    const DENIED = { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };
    // Own the tag's browsing context so withdrawal can cancel Google's pending batch
    // without navigating away from unsaved work or changing the application's network policy.
    const frameTemplate = document.getElementById("site-analytics-frame");
    const pending = [];
    let frame,
      frameReady = false,
      page,
      controls,
      loadingControls = false,
      configured = false;
    function tag(...args) {
      if (frameReady) frame.contentWindow.gtag(...frame.contentWindow.structuredClone(args));
      else pending.push(args);
    }
    let blockedChoice = false,
      expiryTimer;
    let previous = "",
      referrer = safeReferrer(document.referrer),
      generation = 0;
    if (production) window[DISABLE_KEY] = true;

    function stop(clear) {
      if (!window[DISABLE_KEY]) generation++;
      window[DISABLE_KEY] = true;
      clearTimeout(expiryTimer);
      if (frameReady) {
        frame.contentWindow[DISABLE_KEY] = true;
        const block = frame.contentDocument.createElement("meta");
        block.httpEquiv = "Content-Security-Policy";
        block.content = "default-src 'none'";
        frame.contentDocument.head.append(block);
        tag("consent", "update", { ...DENIED, analytics_storage: "denied" });
      }
      frame?.remove();
      frame = null;
      frameReady = false;
      pending.length = 0;
      configured = false;
      previous = "";
      if (clear && document.cookie.split("; ").some((cookie) => cookie.startsWith("_ga=") || cookie.startsWith("_ga_YBLWBPK758="))) {
        for (const name of ["_ga", "_ga_YBLWBPK758"]) {
          for (const domain of ["", "; Domain=" + location.hostname, "; Domain=byuwur.co"]) document.cookie = name + "=; Max-Age=0; Path=/; Secure; SameSite=Lax" + domain;
        }
      }
    }

    // ===== USAGE COUNTS AND SYNCHRONIZATION =====
    let countedPath = "";
    function countUsage(action, resource = page?.resource) {
      if (!production || !page || (page.surface === "configurator" && !controls)) return;
      if (action !== "page_view" && (blockedChoice || choice() === "no")) return;
      fetch("https://byuwur.co/usage.php", {
        method: "POST",
        body: [action, page.surface, resource].join("|"),
        credentials: "omit",
        referrerPolicy: "no-referrer",
        keepalive: true,
        redirect: "error",
        cache: "no-store"
      }).catch(() => {}); // Measurement must never interrupt the tool.
    }

    function sync() {
      if (page?.surface === "configurator" && !controls) return;
      const saved = production ? choice() : undefined;
      controls?.update(Boolean(page), saved);
      if (!production) return;
      if (!page) countedPath = "";
      else if (page.path !== countedPath) {
        countedPath = page.path;
        countUsage("page_view");
      }
      if (!page || saved !== "yes") {
        stop(saved !== "yes");
        return;
      }
      window[DISABLE_KEY] = false;
      if (!frame) {
        if (!frameTemplate) return;
        frame = document.createElement("iframe");
        frame.hidden = true;
        frame.title = "Google Analytics";
        frame.referrerPolicy = "no-referrer";
        const owner = frame;
        owner.onload = () => {
          if (owner !== frame) return;
          if (choice() !== "yes" || !page) {
            stop(false);
            return;
          }
          owner.onload = null;
          const doc = owner.contentDocument;
          try {
            // GA4 needs an HTTPS document. Drop the parent URL parameters before running the tag.
            doc.open();
            owner.contentWindow.history.replaceState(null, "", "/");
            doc.write(/* HTML */ `
              <!doctype html>
              ${frameTemplate.innerHTML}
            `);
            doc.close();
          } catch {
            stop(false);
            return;
          }
          if (typeof owner.contentWindow.gtag !== "function") {
            stop(false);
            return;
          }
          frameReady = true;
          for (const args of pending.splice(0)) tag(...args);
          const script = owner.contentDocument.createElement("script");
          script.async = true;
          script.referrerPolicy = "origin";
          script.onerror = () => {
            if (frame === owner) stop(false);
          };
          script.src = "https://www.googletagmanager.com/gtag/js?id=" + MEASUREMENT;
          owner.contentDocument.head.append(script);
        };
        owner.srcdoc = /* HTML */ `
          <!doctype html>
        `;
        document.body.append(owner);
      }
      if (frameReady) frame.contentWindow[DISABLE_KEY] = false;
      const locationID = location.origin + page.path;
      if (configured && previous === locationID) {
        scheduleExpiry();
        return;
      }
      const context = {
        project: PROJECT,
        surface: page.surface,
        resource: page.resource,
        page_location: locationID,
        page_title: SITE + " · " + page.surface,
        page_referrer: previous || referrer
      };
      tag("set", {
        ...context,
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false
      });
      if (!configured) {
        tag("consent", "default", { ...DENIED, analytics_storage: "granted" });
        tag("js", new Date());
        tag("config", MEASUREMENT, {
          ...context,
          send_page_view: false,
          cookie_domain: "byuwur.co",
          cookie_path: "/",
          allow_google_signals: false,
          allow_ad_personalization_signals: false
        });
        configured = true;
      }
      tag("event", "page_view", { ...context, send_to: MEASUREMENT });
      previous = locationID;
      scheduleExpiry();
    }
    function scheduleExpiry() {
      // Long timeouts overflow in browsers. Recheck the cookie daily and at its actual expiry.
      clearTimeout(expiryTimer);
      const savedAt = Number(document.cookie.match(/(?:^|; )byuwur_analytics=v1\.yes\.(\d{10})(?:;|$)/)?.[1]);
      expiryTimer = setTimeout(sync, Math.min(86400000, Math.max(100, (savedAt + LIFETIME) * 1000 - Date.now())));
    }

    // ===== TOOL ACTIONS =====
    function begin(action, field) {
      if (!production || !page || !controls || blockedChoice || choice() === "no") return;
      if (!ACTIONS.includes(action) || (field && (action !== "configuration_changed" || !validField(field)))) return;
      const detailed = choice() === "yes" && !window[DISABLE_KEY];
      const start = generation;
      const current = page.path;
      return () => {
        if (start !== generation || page?.path !== current) return;
        countUsage(action);
        if (!detailed) return;
        if (choice() !== "yes") {
          if (frame) sync();
          return;
        }
        if (start !== generation || page?.path !== current || !configured || window[DISABLE_KEY]) return;
        tag("event", "tool_used", {
          send_to: MEASUREMENT,
          project: PROJECT,
          surface: page.surface,
          resource: page.resource,
          action,
          ...(field
            ? {
                field_id: field
                  .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
                  .replaceAll("-", "_")
                  .toLowerCase()
              }
            : {})
        });
      };
    }
    function validField(field) {
      return ["configuration_reset", "configuration_json", "short_url", "compression_scope", "compression_fields", "json_all_fields"].includes(field) || Object.hasOwn(window.byStreamResource?.fields || {}, field);
    }
    function selectTool(tool) {
      if (!isTool(tool)) return;
      countUsage("resource_selected", tool);
      if (choice() !== "yes") {
        if (frame) sync();
        return;
      }
      if (configured && page)
        tag("event", "tool_used", {
          send_to: MEASUREMENT,
          project: PROJECT,
          surface: page.surface,
          resource: tool,
          action: "resource_selected"
        });
    }
    if (production) window.bySiteAnalytics = { begin, settings: () => controls?.open(), selectTool };

    // ===== PRIVACY CONTROLS =====
    function saveChoice(value) {
      blockedChoice = value === "no";
      if (blockedChoice) stop(true);
      document.cookie = PREFERENCE + "=v1." + value + "." + Math.floor(Date.now() / 1000) + "; Max-Age=" + LIFETIME + "; Domain=byuwur.co; Path=/; Secure; SameSite=Lax";
      if (value === "no" && document.cookie.includes(PREFERENCE + "=v1.no.")) blockedChoice = false;
      sync();
    }
    function mount() {
      if (!page || controls || loadingControls) return;
      const initialize = () => {
        loadingControls = false;
        if (!page) return;
        controls = window.byCommon.initPrivacyControls({
          policyURL: "https://byuwur.co/privacy/stream.html",
          cookiesURL: "https://byuwur.co/cookies/stream.html",
          message: "We count page views and selected actions by project and, when available, country, without browser identifiers. Accept adds Google Analytics cookies across the listed sites. Reject keeps only the basic page-view count.",
          dismissalDomain: production ? "byuwur.co" : undefined,
          onChoice: production ? saveChoice : undefined
        });
        const advanced = document.querySelector("[data-privacy-settings]");
        if (advanced) advanced.hidden = false;
        sync();
      };
      if (window.byCommon?.initPrivacyControls) {
        initialize();
        return;
      }
      loadingControls = true;
      const script = document.createElement("script");
      script.referrerPolicy = "no-referrer";
      script.src = "https://cdn.jsdelivr.net/gh/byuwur/spa.js@v20.18/_privacy.min.js";
      script.onload = initialize;
      script.onerror = () => {
        loadingControls = false;
      };
      document.head.append(script);
    }
    // ===== NAVIGATION AND LINK CLICKS =====
    function navigate() {
      const url = new URL(location.href);
      if (!production) {
        const base = siteRoot.pathname.slice(0, -1);
        if (url.pathname === base || url.pathname.startsWith(base + "/")) url.pathname = url.pathname.slice(base.length) || "/";
      }
      const next = route(url);
      if (page?.path !== next?.path) generation++;
      page = next;
      mount();
      const advanced = document.querySelector("[data-privacy-settings]");
      if (advanced) advanced.hidden = !page || !controls;
      sync();
    }

    const LINKS = new Map([
      ["https://stream.byuwur.co/", ["open_project", "project_stream_html"]],
      ["https://github.com/byuwur/stream.html", ["open_github", "github_repository"]]
    ]);
    function click(event) {
      if (!event.isTrusted || (event.type === "auxclick" && event.button !== 1) || !page) return;
      const link = event.target.closest?.("a[href]");
      if (!link || link.closest("[contenteditable], [data-legal-document], #editor, #preview-panel")) return;
      if (link.matches(".home-tool[data-tool]") && page.surface === "landing") {
        selectTool(link.dataset.tool);
        return;
      }
      const target = LINKS.get(link.href);
      if (!target) return;
      countUsage(target[0], target[1]);
      if (choice() !== "yes") {
        if (frame) sync();
        return;
      }
      if (configured)
        tag("event", "resource_clicked", {
          send_to: MEASUREMENT,
          project: PROJECT,
          surface: page.surface,
          action: target[0],
          resource: target[1]
        });
    }
    document.addEventListener("click", click, true);
    document.addEventListener("auxclick", click, true);
    navigate();
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) sync();
    });
    window.cookieStore?.addEventListener("change", (event) => {
      if ([...event.changed, ...event.deleted].some((cookie) => cookie.name === PREFERENCE)) sync();
    });
  }

  // ===== STARTUP =====
  async function startConfigurator() {
    // Resource handlers may still be decoding compressed settings when DOMContentLoaded reaches us.
    await byStream.ready;
    const jqueryURL = $('script[src$="/js/jquery.min.js"]').prop("src");
    if (!global.Dropzone && jqueryURL && global.byLoad) await global.byLoad([{ path: new URL("dropzone.min.js", jqueryURL).href, optional: true }]);
    const parameters = global.byStreamResource?.urlParameters;
    parameterError = parameters?.error || "";
    compressedFields = location.search ? parameters?.compressedFields || new Set() : new Set();
    byConfigurator.init();
  }
  if (landing) {
    // Only the landing page loads its catalog before the deferred jQuery and Select2 scripts.
    document.addEventListener("DOMContentLoaded", () => {
      $ = global.jQuery;
    });
  } else if (document.readyState === "loading") $(document).one("DOMContentLoaded", startConfigurator);
  else startConfigurator();

  if (!preferenceResource && document.getElementById("site-analytics-frame") && !global.byStreamResource) initSiteAnalytics();
  byConfigurator.initialized = true;
})(window);
