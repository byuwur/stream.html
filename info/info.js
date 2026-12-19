/*
 * File: info/info.js
 * Desc: Defines the info overlay settings and renders updates in the OBS browser source.
 * Deps: byStream, byFont.
 * Copyright (c) 2026 Andrés Trujillo [Mateus] @byUwUr
 */

// Info Board: validated URL settings and an native renderer with shared URL setup.
document.addEventListener("DOMContentLoaded", async () => {
  await byStream.assetsReady;
  // ===== RESOURCE DEFINITION =====

  // Defaults, URL constraints, and the field metadata consumed by the optional editor.
  const resource = {
    version: "1.4",
    title: "Info Board",
    description: "Stream rules, game settings, and commands.",
    preview: [960, 540],
    urlRequired: ["entries"],
    presets: true,
    sectionOrder: ["General", "Info board", "Appearance"],
    elements: {
      overlay: { label: "Appearance", selector: "#overlay .panel" },
      title: { label: "Title", selector: "#overlay .eyebrow", fields: ["title"] },
      board: { label: "Info board", motionItem: "card", selector: "#overlay .info-board", gap: true, fields: ["entries", "layout", "columns", "spacing"] },
      card: { label: "Info card", selector: "#overlay .info-card", parent: "board" },
      cardHeading: { label: "Heading", selector: "#overlay .info-heading", parent: "card" },
      cardText: { label: "Body text", selector: "#overlay .info-card .primary", parent: "card" }
    },
    fields: {
      entries: {
        type: "entries",
        default: {
          "THE PLAN": "Good games. No rush.",
          "THE VIBE": "Be kind. Stay curious.",
          "FIND ME": "!socials · !schedule"
        },
        label: "Information",
        section: "Content & behavior",
        validate: parseEntries,
        maxlength: 8000,
        entries: {
          textFields: [
            ["heading", "Heading"],
            ["text", "Information"]
          ],
          newEntry: ["", ""],
          limit: 40
        },
        addLabel: "Add entry"
      },
      title: {
        type: "text",
        default: "MAKE YOURSELF AT HOME",
        label: "Board title",
        section: "Content & behavior",
        maxlength: 160
      },
      fontFamily: {
        type: "font",
        default: "Courier New",
        label: "Font family",
        section: "Appearance",
        description: "Google or installed fonts; offline uses a system fallback.",
        maxlength: 100
      },
      fontSize: {
        type: "number",
        default: 16,
        label: "Base text size (px)",
        section: "Appearance",
        min: 10,
        max: 200,
        step: "any"
      },
      fontWeight: {
        type: "select",
        default: "400",
        label: "Font weight",
        section: "Appearance",
        options: { 300: "300", 400: "400", 500: "500", 600: "600", 700: "700", 800: "800", 900: "900" }
      },
      textColor: {
        type: "color",
        default: "#EEEEEE",
        label: "Base text color",
        section: "Appearance",
        maxlength: 80
      },
      accentColor: {
        type: "color",
        default: "#990000",
        label: "Accent color",
        section: "Appearance",
        maxlength: 80
      },
      backgroundColor: {
        type: "color",
        default: "#11111199",
        label: "Panel background",
        section: "Appearance",
        maxlength: 80
      },
      opacity: {
        type: "number",
        default: 100,
        label: "Opacity (%)",
        section: "Appearance",
        min: 0,
        max: 100,
        step: "any"
      },
      radius: {
        type: "number",
        default: 8,
        label: "Corner radius (px)",
        section: "Appearance",
        min: 0,
        max: 100,
        step: "any"
      },
      width: {
        type: "number",
        default: 0,
        label: "Maximum width (px)",
        description: "0 removes the limit.",
        section: "Size & placement",
        min: 0,
        max: 3840,
        step: "any"
      },
      horizontalPlacement: {
        type: "select",
        default: "center",
        label: "Horizontal placement",
        section: "Size & placement",
        options: { "flex-start": "Left", center: "Center", "flex-end": "Right" },
        styleSelector: "#overlay",
        styleProperty: "justify-content"
      },
      position: {
        type: "select",
        default: "top",
        label: "Vertical placement",
        section: "Size & placement",
        options: { top: "top", center: "center", bottom: "bottom" }
      },
      align: {
        type: "select",
        default: "left",
        label: "Text alignment",
        section: "Size & placement",
        options: { left: "left", center: "center", right: "right" }
      },
      padding: {
        type: "number",
        default: 8,
        label: "Padding (px)",
        section: "Size & placement",
        min: 0,
        max: 100,
        step: "any"
      },
      edgePadding: { type: "number", default: 16, optional: true, label: "Viewport edge padding (px)", section: "Size & placement", min: 0, max: 1000, step: "any", styleSelector: "#overlay", styleProperty: "padding", styleUnit: "px" },
      boardHeight: {
        type: "number",
        default: 0,
        optional: true,
        label: "Maximum board height (px)",
        description: "0 removes the limit.",
        section: "Size & placement",
        min: 0,
        max: 10000,
        step: "any",
        styleSelector: "#overlay .info-board",
        styleProperty: "max-height",
        styleUnit: "px"
      },
      ...byStream.placementFields("#overlay .panel"),
      layout: {
        type: "select",
        default: "grid",
        label: "Layout",
        section: "Composition",
        options: { grid: "grid", list: "list" }
      },
      columns: {
        type: "number",
        default: 0,
        label: "Grid columns",
        description: "0 fits columns to the cards and available width.",
        section: "Composition",
        when: ["layout", "grid"],
        min: 0,
        max: 4,
        step: 1
      },
      spacing: {
        type: "number",
        default: 16,
        label: "Card spacing (px)",
        section: "Composition",
        min: 0,
        max: 60,
        step: "any"
      },
      ...byStream.layoutFields("#overlay .panel", { heading: ["Title", "#overlay .eyebrow"], board: ["Cards", "#overlay .info-board"] }),
      ...byStream.layoutFields("#overlay .info-card", { cardHeading: ["Card heading", "#overlay .info-heading"], cardText: ["Card text", "#overlay .info-card .primary"] }, "card"),
      ...byStream.textFields({
        title: ["Title", "#overlay .eyebrow"],
        cardHeading: ["Card heading", "#overlay .info-heading"],
        cardText: ["Card text", "#overlay .info-card .primary"]
      }),
      ...byStream.surfaceFields({ panel: ["Panel", "#overlay .panel", ["border", "shadow"]] }),
      ...byStream.surfaceFields({ card: ["Info card", "#overlay .info-card"] }),
      ...byStream.filterFields("panelFilter", "Panel", "#overlay .panel"),
      ...byStream.filterFields("backdropFilter", "Panel backdrop", "#overlay .panel", true)
    }
  };

  // ===== FIELD DEFAULTS =====
  const FIELD_DEFAULTS = {
    cardHeadingFontSize: 16,
    titleFontSize: 16,
    panelBorderWidth: 1,
    panelBorderStyle: "solid",
    panelBorderColor: "#EEEEEE11",
    backdropFilterMode: "none",
    backdropFilterBlur: 12,
    titleTracking: 1.92,
    titleLineHeight: 18,
    cardHeadingTracking: 0.7,
    cardHeadingLineHeight: 18,
    cardTextFontSize: 16,
    cardTextLineHeight: 19.2,
    cardPadding: 18,
    cardRadius: 6
  };
  for (const [name, value] of Object.entries(FIELD_DEFAULTS)) {
    const field = resource.fields[name];
    field.default = value;
    delete field.styleDefault;
  }
  for (const name of ["titleTracking", "cardHeadingTracking", "cardPadding", "cardRadius"]) resource.fields[name].zeroIsDefault = true;

  /**
   * Accept only this resource's declared content shape and limits; invalid input returns null.
   * @param {string} value Serialized content in this resource's declared format.
   * @returns {Array<unknown>|Object|null}
   */
  function parseEntries(value) {
    if (value.length > 8000) return null;
    try {
      const entries = JSON.parse(value);
      return entries && typeof entries === "object" && !Array.isArray(entries) && Object.keys(entries).length <= 40 && Object.entries(entries).every(([key, text]) => key.length <= 160 && typeof text === "string" && text.length <= 160)
        ? entries
        : null;
    } catch {
      return null;
    }
  }

  // ===== OVERLAY INITIALIZATION =====
  const settings = await byStream.initResource(resource);
  if (!byStreamOverlay) return;
  const root = document.getElementById("overlay");
  const panel = root.querySelector(".panel");
  root.style.fontFamily = byFont.family(settings.fontFamily, '"Courier New", Courier, monospace');
  root.style.fontWeight = settings.fontWeight;
  root.style.textAlign = settings.align;
  root.style.alignItems = { top: "flex-start", center: "center", bottom: "flex-end" }[settings.position];
  root.style.opacity = settings.opacity / 100;
  for (const [name, value] of Object.entries({
    text: settings.textColor,
    accent: settings.accentColor,
    background: settings.backgroundColor,
    radius: `${settings.radius}px`,
    padding: `${settings.padding}px`,
    "font-size": `${settings.fontSize}px`
  }))
    root.style.setProperty(`--${name}`, value);
  panel.style.maxWidth = settings.width === 0 ? "none" : `${settings.width}px`;
  /**
   * Create an element, assign its classes and text, and append it to the resource-owned parent.
   * @param {string} tag HTML tag to create.
   * @param {string} className CSS classes assigned to the created element.
   * @param {string|number} [content] Content to validate or display.
   * @param {HTMLElement} [parent=panel] Element that receives the created content.
   * @returns {HTMLElement} The created element, already appended to its parent.
   */
  function element(tag, className, content, parent = panel) {
    const node = document.createElement(tag);
    node.className = className;
    if (content !== undefined) node.textContent = content;
    parent.append(node);
    return node;
  }

  element("h1", "eyebrow", settings.title);
  const board = element("div", "info-board");
  if (settings.layout === "grid" && settings.columns === 0) board.style.gridTemplateColumns = "repeat(auto-fit, minmax(min(100%, 240px), 1fr))";
  else board.style.setProperty("--columns", settings.layout === "list" ? 1 : settings.columns);
  board.classList.toggle("content-grid", settings.widthMode === "content" && settings.columns === 0 && settings.layout === "grid");
  board.style.gap = `${settings.spacing}px`;
  for (const [heading, text] of Object.entries(settings.entries)) {
    const card = element("section", "info-card", undefined, board);
    element("h2", "info-heading", heading, card);
    element("p", "primary", text, card);
  }
});
