#!/usr/bin/env node
/* Generates galaxy.manifest.json from the live library (single source of truth).
 * Run: npm run manifest  (or: node mcp/build-manifest.cjs)
 * The runtime's Galaxy.list() / Galaxy.defaults() are the authority for names
 * and option defaults; this script only adds one-line descriptions. */
const fs = require("fs");
const path = require("path");
const Galaxy = require("../galaxy.js");

const ANIM_DESC = {
  starfield: "The Milky Way edge on, with dust lanes, red hydrogen regions and stars in true blackbody colours",
  warp: "Stars stretched past the window, bluer ahead and redder behind",
  aurora: "Aurora curtains marched through altitude, green low down and red higher up, reflected in a lake",
  starSurface: "A star in hydrogen light: fibrils, dark filaments, bright active regions and prominences",
  atmosphere: "Orbital sunrise with Rayleigh and Mie scattering, clouds and city lights",
  lensing: "A galaxy cluster bending the galaxies behind it into arcs; the pointer carries the cluster",
  protoplanetary: "A flared disk around a young star, with gaps and wakes where planets are forming",
  eclipse: "Totality with a threaded corona, prominences and a diamond ring",
  supernova: "A supernova remnant: hydrogen filaments outside, ionised oxygen inside",
  pulsar: "A neutron star with dipole field lines and two sweeping beams",
  comets: "One comet with a straight gas tail and a curved dust tail",
  wormhole: "Light traced through a wormhole throat to another sky",
  inspiral: "Two compact masses spiralling in, with gravitational waves drawn on a surface",
  volumetricNebula: "Raymarched gas with Beer-Lambert absorption and Henyey-Greenstein scattering",
  dustLanes: "Interstellar dust with self-shadowing, silhouetted against a luminous field",
  relativisticJets: "Twin relativistic jets from a spinning black hole and its torus",
  starForge: "Seed star systems that condense out of collapsing clouds",
  oscilloscope: "Slowly changing Lissajous curves on a phosphor screen",
  eventHorizon: "Schwarzschild black hole ray-traced in curved spacetime, with Doppler beaming",
  molecularCloud: "Raymarched 3D volume lit from within by an embedded protostar",
  spiralForge: "340,000 GPU-instanced stars on differential-rotation orbits",
  ringedWorld: "Gas giant with Rayleigh atmosphere and mutual ring/planet shadowing",
  gravitySim: "GPGPU leapfrog N-body: two interacting disks with tidal tails",
};

const COMPONENTS = [
  { name: "toast", kind: "js", usage: "Galaxy.toast(message, { type, duration, position })", desc: "Transient notification. type: success|warning|danger|info." },
  { name: "modal", kind: "js", usage: "Galaxy.modal({ title, body, actions })", desc: "Dialog with optional action buttons. Returns { close }." },
  { name: "confirm", kind: "js", usage: "await Galaxy.confirm(message, { okLabel, cancelLabel })", desc: "Confirm dialog. Resolves to a boolean." },
  { name: "drawer", kind: "js", usage: "Galaxy.drawer({ title, html, side, actions })", desc: "Slide-in panel. side: right|left|top|bottom." },
  { name: "tooltip", kind: "attr", usage: '<button data-gx-tooltip="text" data-gx-tooltip-pos="top">', desc: "Hover/focus tooltip." },
  { name: "tabs", kind: "attr", usage: '<div data-gx-tabs>… .gx-tab / .gx-tab-panel …</div>', desc: "Animated tab group." },
  { name: "accordion", kind: "attr", usage: '<div class="gx-accordion" data-gx-accordion>…</div>', desc: "Collapsible panels. Add =\"multi\" to allow many open." },
  { name: "dropdown", kind: "attr", usage: '<div class="gx-dropdown" data-gx-dropdown>…</div>', desc: "Menu with outside-click close." },
  { name: "segmented", kind: "attr", usage: '<div data-gx-segmented>… .gx-segmented__option …</div>', desc: "Segmented control. Fires gx:change." },
  { name: "popover", kind: "attr", usage: '<button data-gx-popover data-gx-popover-target="#pop">', desc: "Click-triggered rich popover (.gx-popover)." },
  { name: "rating", kind: "attr", usage: '<span class="gx-rating" data-gx-rating="5" data-gx-value="3"></span>', desc: "Interactive star rating. Fires gx:change." },
  { name: "copy", kind: "attr", usage: '<button data-gx-copy="text to copy">Copy</button>', desc: "Copy text (or data-gx-copy-target) to the clipboard." },
  { name: "reveal", kind: "attr", usage: '<div class="gx-reveal" data-gx-reveal-delay="120">', desc: "Fade/slide in on scroll." },
];

const CSS_CLASSES = [
  "gx-btn (--primary --accent --ghost --subtle --danger --sm --lg --block --icon; is-loading; gx-btn-group)",
  "gx-card (--interactive --glow --spotlight)",
  "gx-alert (--success --warning --danger --info)", "gx-banner",
  "gx-badge", "gx-chip (gx-chip__close)", "gx-avatar (--status --busy --offline)", "gx-avatar-group",
  "gx-table (--striped)", "gx-steps", "gx-pagination", "gx-breadcrumb", "gx-kbd", "gx-divider",
  "gx-progress", "gx-ring (set --gx-value)", "gx-spinner", "gx-skeleton",
  "gx-input", "gx-textarea", "gx-select", "gx-input-group", "gx-switch", "gx-check", "gx-radio-c", "gx-range",
];

const animations = Galaxy.list().map(function (name) {
  /* `renderer` records which tier draws it: "2d" | "webgl2" | "three". Consumers
   * (and the test suite) can then tell the optional-dependency scenes apart from
   * the ones that need nothing at all. */
  return {
    name: name,
    desc: ANIM_DESC[name] || "",
    renderer: Galaxy.rendererOf(name),
    options: Galaxy.defaults(name),
  };
});

const tierCount = animations.reduce(function (acc, a) {
  acc[a.renderer] = (acc[a.renderer] || 0) + 1;
  return acc;
}, {});

// Counted last, so installing them does not touch the main list above.
const classicNames = (function () {
  const before = Galaxy.list();
  require("../galaxy.classic.js")(Galaxy);
  return Galaxy.list().filter(function (n) { return before.indexOf(n) < 0; });
})();

const manifest = {
  name: "galaxyjs",
  version: Galaxy.version,
  title: "GalaxyJS",
  description: "Space scenes for the web and a small set of interface parts. Zero required dependencies; five scenes use three.js, loaded on demand.",
  homepage: "https://github.com/Edwson/GalaxyJS",
  author: { name: "Ed Chen", url: "https://www.edwson.com" },
  license: "MIT",
  cdn: {
    js: "https://edwson.github.io/GalaxyJS/galaxy.min.js",
    css: "https://edwson.github.io/GalaxyJS/galaxy.min.css",
  },
  install: {
    script: '<link rel="stylesheet" href="https://edwson.github.io/GalaxyJS/galaxy.min.css">\n<script src="https://edwson.github.io/GalaxyJS/galaxy.min.js"></script>',
    npm: 'npm install github:Edwson/GalaxyJS   //  import Galaxy from "galaxyjs"; import "galaxyjs/galaxy.css";',
  },
  api: {
    create: "Galaxy.create(type, target, options) -> instance{ start, stop, pause, resume, update, destroy }",
    scrollScene: "Galaxy.scrollScene(stickyStage, { scenes:[type|{type,options}], track?, onProgress?, reducedScene? }) -> { progress, layers, destroy } — bind scroll progress to a crossfading cinematic sequence of scenes; runs only the visible pair (battery-friendly), reduced-motion shows one static frame",
    extend: "Galaxy.extend(kit => …) — kit.registerShader, kit.registerThree, kit.glsl (noise, stars, blackbody, tone mapping) and helpers for writing your own scenes",
    register: "Galaxy.register(name, { defaults, setup })",
    rendererOf: 'Galaxy.rendererOf(name) -> "2d" | "webgl2" | "three"',
    useThree: "Galaxy.useThree(THREE) — supply your own three.js so the optional scenes never touch the network",
    theme: 'Galaxy.theme("dark"|"light"|{ accent, bg, ... })',
    toggleTheme: "Galaxy.toggleTheme()",
    autoInit: "Galaxy.autoInit(scope?) — runs automatically; also wires data-* components",
    declarative: '<div data-galaxy="aurora" data-galaxy-speed="1.5"></div>',
  },
  oneLiner: "Galaxy.create('eventHorizon', '#hero')",
  notes: [
    "Every scene accepts speed (number) and autoplay (bool); shader scenes also accept quality (0.2-1, or omit for automatic) and most accept exposure and colors (hex[]).",
    "Most scenes respond to the pointer. Pass interactive:false to stop that.",
    "Respects prefers-reduced-motion (renders one static frame). One shared rAF loop; auto-pauses off-screen.",
  ],
  cssClasses: CSS_CLASSES,
  tiers: tierCount,
  optionalDependency: {
    name: "three",
    version: "0.185.1",
    usedBy: animations.filter(function (a) { return a.renderer === "three"; }).map(function (a) { return a.name; }),
    how: "Loaded on demand by dynamic import the first time one of these scenes mounts; nothing is requested otherwise. Pass { threeUrl } to point elsewhere, or call Galaxy.useThree(THREE) to skip the network. If it cannot load, the scene paints a still poster instead of an empty box.",
  },
  animations: animations,
  classic: {
    file: "galaxy.classic.js",
    how: "Scenes from before 4.0 that were not redrawn. Load after galaxy.js, or call require('galaxyjs/classic')(Galaxy).",
    names: classicNames,
  },
  components: COMPONENTS,
};

const out = path.join(__dirname, "..", "galaxy.manifest.json");
fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
console.log("Wrote " + out + " (" + animations.length + " animations " + JSON.stringify(tierCount) + ", " + COMPONENTS.length + " components)");
