#!/usr/bin/env node
/* Generates galaxy.manifest.json from the live library (single source of truth).
 * Run: npm run manifest  (or: node mcp/build-manifest.cjs)
 * The runtime's Galaxy.list() / Galaxy.defaults() are the authority for names
 * and option defaults; this script only adds one-line descriptions. */
const fs = require("fs");
const path = require("path");
const Galaxy = require("../galaxy.js");

const ANIM_DESC = {
  starfield: "Drifting parallax stars with twinkle",
  warp: "Hyperspace streaks from the center",
  blackHole: "Accretion disk with gravitational-lensing glow",
  nebula: "Drifting layered gas clouds",
  spiral: "Rotating logarithmic galaxy arms",
  meteors: "Diagonal shooting stars",
  constellation: "Connected node network, reacts to the pointer",
  particles: "Cursor repel / attract particle field",
  aurora: "Flowing ribbons of light",
  wormhole: "Receding tunnel of rings",
  orbits: "Planets circling a star",
  pulsar: "Rhythmic expanding rings",
  gradient: "Animated mesh-gradient backdrop",
  fireflies: "Wandering glow that breathes (interactive)",
  matrix: "Falling digital rain",
  plasma: "Smooth flowing color field",
  fireworks: "Launching shells that burst",
  snow: "Drifting snowfall with wind",
  waves: "Layered ocean of sine waves",
  dna: "Rotating double helix",
  lightning: "Branching bolts that flash",
  ripples: "Expanding concentric rings (interactive)",
  comets: "Glowing comets with trailing tails",
  confetti: "Celebratory falling paper",
  bubbles: "Gentle rising bubbles",
  fog: "Drifting layered mist",
  grid: "Synthwave perspective floor",
  rain: "Angled rainfall",
  vortex: "Particles spiralling into the core",
  sparkle: "Twinkling glints",
  tunnel: "Neon polygon tunnel",
  swarm: "Flocking boids, reacts to the pointer",
  ribbons: "Flowing silk ribbons",
  flowfield: "Particles following a flow field",
  globe: "Rotating dotted sphere",
  heartbeat: "ECG monitor sweep",
  equalizer: "Audio frequency bars",
  clock: "Luminous analog clock (real time)",
  rays: "Rotating volumetric light rays",
  radar: "Sweeping radar with blips",
  embers: "Rising fire sparks",
  typewriter: "Typing text effect (set `text`)",
  spirograph: "Evolving hypotrochoid curves",
  supernova: "A star charges, collapses, then erupts in a shockwave",
  quasar: "Black-hole core with edge-on accretion disk + twin jets",
  starcluster: "A dense globular cluster rotating in 3D with depth",
  cosmicWeb: "Large-scale filaments linking glowing nodes",
  eclipse: "Dark disk ringed by a living corona + diamond-ring flash",
  corona: "A roiling star with granulation and arcing prominences",
  galaxyMerge: "Two galactic cores orbiting with tidal star streams",
  lattice: "A rotating crystalline icosahedron, glowing edges",
  moire: "Two drifting ring sets interfering into shimmer",
  starburst: "A breathing lens flare with chromatic spikes",
  pillars: "Towering nebular gas columns with embedded glints",
  ionstorm: "Electric plasma arcs leaping from a core to the rim",
  stardust: "Ultra-fine luminous dust on a parallax current",
  orrery: "Tilted concentric rings turning like an armillary",
  oscilloscope: "Morphing Lissajous curves on a phosphor screen",
  bokeh: "Defocused additive light discs drifting through depth",
  magnetosphere: "Dipole field lines with pole-to-pole particle streams",

  /* v3.3 "Deep Field" — relativistic & gravitational */
  lensing: "Schwarzschild lensing of a background starfield, with the Einstein ring",
  accretionDisk: "Accretion disk with relativistic Doppler beaming and gravitational redshift",
  nBody: "Gravitational n-body integration with real orbital trails",
  tidalStream: "A satellite torn into leading and trailing tidal tails past the Roche limit",
  inspiral: "Binary inspiral shedding orbital energy as gravitational waves",

  /* v3.3 — volumetric & raymarched (WebGL2) */
  volumetricNebula: "Raymarched gas with Beer-Lambert absorption and Henyey-Greenstein scattering",
  starSurface: "A photosphere with convective granulation, limb darkening, spots and prominences",
  atmosphere: "A planetary limb with Rayleigh and Mie scattering through a decaying shell",
  dustLanes: "Interstellar dust with self-shadowing, silhouetted against a luminous field",
  protoplanetary: "A flared young-star disk with planet-carved gaps and scattering asymmetry",

  /* v3.3 — instruments */
  spectrograph: "A stellar absorption spectrum with named lines, scannable by pointer",
  transitCurve: "An exoplanet transit light curve with limb-darkened ingress and egress",
  waterfall: "A radio-telescope spectrogram scrolling in time",
  hrDiagram: "A Hertzsprung-Russell diagram with a synthetic stellar population",
  pulsarTiming: "A folded pulse profile building up, with timing residuals below",

  /* v3.3 — pointer-driven & generative */
  gravityWell: "Drag a mass and watch particles fall into real inverse-square orbits",
  nebulaPaint: "Paint a nebula into an advecting, diffusing fluid field",
  solarWind: "Solar wind deflected around a magnetosphere, with bow shock and polar cusps",
  starForge: "Seed star systems that condense out of collapsing clouds",
  relativisticJets: "Twin relativistic jets from a spinning black hole and its torus",
  // three.js tier (optional dependency, lazily loaded)
  eventHorizon: "Schwarzschild black hole ray-traced in curved spacetime, with Doppler beaming",
  molecularCloud: "Raymarched 3D volume lit from within by an embedded protostar",
  spiralForge: "340,000 GPU-instanced stars on differential-rotation orbits",
  ringedWorld: "Gas giant with Rayleigh atmosphere and mutual ring/planet shadowing",
  gravitySim: "GPGPU leapfrog N-body: two interacting disks with tidal tails",
  starGlare: "Hand-rolled HDR bloom, anamorphic streak and lens aberration chain",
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

const manifest = {
  name: "galaxyjs",
  version: Galaxy.version,
  title: "GalaxyJS",
  description: "Cosmic animation & UI component library with one unified API. Zero required dependencies; six optional three.js scenes.",
  homepage: "https://github.com/Edwson/GalaxyJS",
  author: { name: "Ed Chen", url: "https://www.edwson.com" },
  license: "MIT",
  cdn: {
    js: "https://cdn.jsdelivr.net/gh/Edwson/GalaxyJS@v3.4.0/galaxy.min.js",
    css: "https://cdn.jsdelivr.net/gh/Edwson/GalaxyJS@v3.4.0/galaxy.min.css",
  },
  install: {
    script: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/Edwson/GalaxyJS@v3.4.0/galaxy.min.css">\n<script src="https://cdn.jsdelivr.net/gh/Edwson/GalaxyJS@v3.4.0/galaxy.min.js"></script>',
    npm: 'npm install github:Edwson/GalaxyJS   //  import Galaxy from "galaxyjs"; import "galaxyjs/galaxy.css";',
  },
  api: {
    create: "Galaxy.create(type, target, options) -> instance{ start, stop, pause, resume, update, destroy }",
    scrollScene: "Galaxy.scrollScene(stickyStage, { scenes:[type|{type,options}], track?, onProgress?, reducedScene? }) -> { progress, layers, destroy } — bind scroll progress to a crossfading cinematic sequence of scenes; runs only the visible pair (battery-friendly), reduced-motion shows one static frame",
    register: "Galaxy.register(name, { defaults, setup })",
    rendererOf: 'Galaxy.rendererOf(name) -> "2d" | "webgl2" | "three"',
    useThree: "Galaxy.useThree(THREE) — supply your own three.js so the optional scenes never touch the network",
    theme: 'Galaxy.theme("dark"|"light"|{ accent, bg, ... })',
    toggleTheme: "Galaxy.toggleTheme()",
    autoInit: "Galaxy.autoInit(scope?) — runs automatically; also wires data-* components",
    declarative: '<div data-galaxy="nebula" data-galaxy-speed="1.5"></div>',
  },
  oneLiner: "Galaxy.create('nebula', '#hero')",
  notes: [
    "Every option also accepts: speed (number), colors (hex[]), background (hex), autoplay (bool).",
    "interactive:true makes constellation/particles/fireflies/swarm/ripples follow the pointer.",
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
  components: COMPONENTS,
};

const out = path.join(__dirname, "..", "galaxy.manifest.json");
fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
console.log("Wrote " + out + " (" + animations.length + " animations " + JSON.stringify(tierCount) + ", " + COMPONENTS.length + " components)");
