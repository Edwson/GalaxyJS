# GalaxyJS 4 API reference

Everything starts from `Galaxy.create()`. Works as a plain `<script>`, through
CommonJS, and in bundlers.

- [Installation](#installation)
- [Quick start](#quick-start)
- [Animations](#animations)
  - [`Galaxy.create()`](#galaxycreatetype-target-options)
  - [The instance controller](#the-instance-controller)
  - [Built-in animations & options](#built-in-animations--options)
  - [Declarative (data attributes)](#declarative-data-attributes)
  - [Custom animations](#custom-animations)
- [UI components](#ui-components)
- [Theming](#theming)
- [Accessibility & performance](#accessibility--performance)

---

## Installation

**Browser (no build step):**

```html
<link rel="stylesheet" href="galaxy.css" />
<script src="galaxy.js"></script>
```

**CDN:**

```html
<link rel="stylesheet" href="https://edwson.github.io/GalaxyJS/galaxy.css" />
<script src="https://edwson.github.io/GalaxyJS/galaxy.js"></script>
```

**npm:**

```bash
npm install github:Edwson/GalaxyJS
```

```js
import Galaxy from "galaxyjs";
import "galaxyjs/galaxy.css";
```

---

## Quick start

```js
const bg = Galaxy.create("supernova", "#hero", {
  speed: 1.2,
  colors: ["#ff4a22", "#36c9d6", "#a9c6ff"],
});

// later
bg.update({ speed: 0.5 });
bg.pause();
bg.destroy();
```

---

## Animations

### `Galaxy.create(type, target, options)`

| Argument  | Type                       | Description                                       |
| --------- | -------------------------- | ------------------------------------------------- |
| `type`    | `string`                   | One of the [built-in animations](#built-in-animations--options) or a registered custom one. |
| `target`  | `string \| HTMLElement`    | A CSS selector or an element. A `<canvas>` is injected inside it. |
| `options` | `object`                   | Animation options (see each animation below).     |

Returns an [instance controller](#the-instance-controller). The target element
is sized automatically; the canvas tracks it via `ResizeObserver`.

### The instance controller

| Method               | Returns     | Description                                            |
| -------------------- | ----------- | ------------------------------------------------------ |
| `.start()`           | instance    | Start the render loop.                                  |
| `.stop()`            | instance    | Stop rendering and leave the loop.                      |
| `.pause()`           | instance    | Stop, and stay paused even when scrolled into view.     |
| `.resume()`          | instance    | Resume after a `pause()`.                               |
| `.update(options)`   | instance    | Merge new options and rebuild.                          |
| `.options()`         | object      | The current resolved options.                           |
| `.destroy()`         | `void`      | Stop, remove the canvas, disconnect observers.          |
| `.el` / `.canvas`    | element     | The host element and injected canvas.                   |

### Built-in animations & options

Every scene accepts `speed` (default `1`). Shader scenes also accept `quality`: a
fixed render scale from `0.2` to `1`, or leave it out and the scene adapts to the
machine. Most accept `exposure`, `colors` and `interactive` (default `true`).

| Scene | What it draws | Its own options |
| --- | --- | --- |
| `starfield` | The Milky Way edge on, with dust lanes, red hydrogen regions and stars in true blackbody colours | `twinkle` (1) |
| `warp` | Stars stretched past the window, bluer ahead and redder behind | `stretch` (1), `density` (1) |
| `aurora` | Aurora curtains marched through altitude, green low down and red higher up, reflected in a lake | `height` (1) |
| `starSurface` | A star in hydrogen light: fibrils, dark filaments, bright active regions and prominences | `activity` (1) |
| `atmosphere` | Orbital sunrise with Rayleigh and Mie scattering, clouds and city lights | `haze` (1), `clouds` (1) |
| `lensing` | A galaxy cluster bending the galaxies behind it into arcs; the pointer carries the cluster | `mass` (1), `density` (1) |
| `protoplanetary` | A flared disk around a young star, with gaps and wakes where planets are forming | `tilt` (1.05) |
| `eclipse` | Totality with a threaded corona, prominences and a diamond ring | `corona` (1) |
| `supernova` | A supernova remnant: hydrogen filaments outside, ionised oxygen inside | `density` (1) |
| `pulsar` | A neutron star with dipole field lines and two sweeping beams | `spin` (1), `tilt` (0.62) |
| `comets` | One comet with a straight gas tail and a curved dust tail | `tail` (1) |
| `wormhole` | Light traced through a wormhole throat to another sky | `throat` (1) |
| `inspiral` | Two compact masses spiralling in, with gravitational waves drawn on a surface | `amplitude` (1) |
| `oscilloscope` | Slowly changing Lissajous curves on a phosphor screen | none of its own |
| `volumetricNebula` | Raymarched gas with Beer-Lambert absorption and Henyey-Greenstein scattering | `density` (1), `absorption` (1), `anisotropy` (0.6) |
| `dustLanes` | Interstellar dust with self-shadowing, silhouetted against a luminous field | `density` (1), `shadowSteps` (4), `extinction` (1) |
| `starForge` | Seed star systems that condense out of collapsing clouds | `maxSystems` (4), `formation` (1) |
| `relativisticJets` | Twin relativistic jets from a spinning black hole and its torus | `beta` (0.96), `tilt` (0.75), `knots` (6) |
| `eventHorizon` | Schwarzschild black hole ray-traced in curved spacetime, with Doppler beaming | `spin` (1), `tilt` (0.42), `diskInner` (2.6), `diskOuter` (9), `steps` (220) |
| `molecularCloud` | Raymarched 3D volume lit from within by an embedded protostar | `res` (128), `steps` (64), `density` (9), `shadow` (2.6), `emission` (1.35), `forward` (0.62), `spin` (0.13), `churn` (0.3), `distance` (2.02) |
| `spiralForge` | 340,000 GPU-instanced stars on differential-rotation orbits | `stars` (340000), `arms` (2), `pitch` (0.5), `spin` (1), `bulge` (0.26), `thickness` (1), `tilt` (36), `size` (1), `tint` (0.34) |
| `ringedWorld` | Gas giant with Rayleigh atmosphere and mutual ring/planet shadowing | `bands` (9), `ringInner` (1.34), `ringOuter` (2.44), `ringTau` (0.74), `spin` (0.055), `sunElev` (15.5), `haze` (0.34), `sun` (4), `distance` (4.55) |
| `gravitySim` | GPGPU leapfrog N-body: two interacting disks with tidal tails | `grid` (160), `mass` (9000), `separation` (40), `eccentricity` (0.45), `softening` (2.2), `pointSize` (1), `glow` (1), `bloom` (0.45) |

Another 63 scenes from before 4.0 are in `galaxy.classic.js`. Load it after
`galaxy.js`, or call `require("galaxyjs/classic")(Galaxy)`:
`blackHole`, `nebula`, `spiral`, `meteors`, `constellation`, `particles`, `orbits`, `gradient`, `fireflies`, `matrix`, `plasma`, `fireworks`, `snow`, `waves`, `dna`, `lightning`, `ripples`, `confetti`, `bubbles`, `fog`, `grid`, `rain`, `vortex`, `sparkle`, `tunnel`, `swarm`, `ribbons`, `flowfield`, `globe`, `heartbeat`, `equalizer`, `clock`, `rays`, `radar`, `embers`, `typewriter`, `spirograph`, `quasar`, `starcluster`, `cosmicWeb`, `corona`, `galaxyMerge`, `lattice`, `moire`, `starburst`, `pillars`, `ionstorm`, `stardust`, `orrery`, `bokeh`, `magnetosphere`, `accretionDisk`, `nBody`, `tidalStream`, `spectrograph`, `transitCurve`, `waterfall`, `hrDiagram`, `pulsarTiming`, `gravityWell`, `nebulaPaint`, `solarWind`, `starGlare`.

```js
Galaxy.list();            // -> ["starfield", "warp", ...]
Galaxy.defaults("aurora"); // -> { speed: 1, exposure: 1, height: 1, colors: [...], ... }
```

### Declarative (data attributes)

No JavaScript required — `Galaxy.autoInit()` runs automatically on
`DOMContentLoaded`. Any `kebab-case` `data-galaxy-*` attribute becomes a
camelCase option (numbers, booleans, and comma lists are parsed automatically).

```html
<div data-galaxy="warp" data-galaxy-speed="1.5" data-galaxy-count="300"></div>
```

For content injected later, call `Galaxy.autoInit(container)` yourself.

### Custom animations

```js
Galaxy.register("rain", {
  defaults: { count: 200, speed: 1, colors: ["#9bd0ff"] },
  setup(host) {
    let drops = [];
    const build = () => {
      drops = Array.from({ length: host.opts.count }, () => ({
        x: Math.random() * host.width,
        y: Math.random() * host.height,
      }));
    };
    build();
    return {
      resize: build,
      draw(t, dt) {
        const c = host.ctx;
        c.clearRect(0, 0, host.width, host.height);
        c.strokeStyle = "#9bd0ff";
        for (const d of drops) {
          d.y += 300 * host.opts.speed * dt;
          if (d.y > host.height) d.y = 0;
          c.beginPath();
          c.moveTo(d.x, d.y);
          c.lineTo(d.x, d.y + 12);
          c.stroke();
        }
      },
    };
  },
});

Galaxy.create("rain", "#sky");
```

The `host` object exposes `ctx`, `width`, `height`, `dpr`, `opts`, `mouse`
(`{x, y, active}`), `reduced` and `t`. Return `{ draw, resize?, update?, destroy? }`.

---

## Renderer tiers

Every animation is drawn by one of three tiers. `Galaxy.rendererOf(name)` tells you
which: `"2d"`, `"webgl2"` or `"three"`.

| Tier | Count | Needs | If unavailable |
|---|---|---|---|
| `2d` | 2 | nothing | — |
| `webgl2` | 16 | a WebGL2 context | paints a still 2D poster |
| `three` | 5 | three.js, **loaded on demand** | paints a still poster |

Canvas 2D is the default and the fallback. **The library has zero *required*
dependencies** — nothing is fetched unless you mount one of the five three.js scenes.

### The optional three.js tier

`eventHorizon`, `molecularCloud`, `spiralForge`, `ringedWorld` and
`gravitySim` need a scene graph, a real 3D volume, GPU-resident simulation state or a
multi-pass post-processing chain. They declare `renderer: "three"`, and three.js is
fetched by dynamic `import()` the first time one of them mounts — **once per page,
shared by all five**. If it cannot load, the surface paints a still poster instead of
an empty box, exactly as the WebGL2 tier degrades.

```js
Galaxy.create("eventHorizon", "#hero", { tilt: 0.42 });   // fetches three.js now
```

Three ways to control where it comes from:

```js
// 1. Bring your own — nothing is ever fetched.
import * as THREE from "three";
Galaxy.useThree(THREE);

// 2. Self-host or pin a different build, per scene.
Galaxy.create("spiralForge", "#hero", { threeUrl: "/vendor/three.module.js" });

// 3. Check before mounting, e.g. to avoid the download on a metered connection.
if (Galaxy.rendererOf(name) !== "three") Galaxy.create(name, "#hero");
```

### Writing a scene with the kit

`Galaxy.extend(fn)` hands you the helpers the built-in scenes use:

```js
Galaxy.extend((kit) => {
  kit.registerShader("dawn", {
    defaults: { glow: 1 },
    uniforms: (o) => ({ uGlow: o.glow }),   // read every frame
    staticTime: 6,                          // the frame shown under reduced motion
    fragment: kit.glsl + `void main() {
      vec2 p = view();
      vec3 col = stars(normalize(vec3(p, -1.0)), 1.0);
      col += bb(4200.0) * uGlow * 0.02 / (dot(p, p) + 0.02);
      fragColor = vec4(tone(col), 1.0);
    }`,
  });

  kit.registerThree("mine", {
    rebuild: ["colors"],                    // options that need the scene rebuilt
    scene(THREE, host) {
      const renderer = kit.threeRenderer(THREE, host);
      return { draw(t, dt) {}, resize(w, h) {}, update(opts) {}, destroy() {} };
    },
  });
});
```

In `kit.glsl`: `view()` screen position, `ptr()` pointer, `stars(dir, density)`,
`milky(dir, px)`, `n3` noise, `fbm(p, octaves)`, `ridge(p, octaves)`,
`bb(kelvin)` blackbody colour, `hg(cos, g)` scattering, `sph(origin, dir, r)`
ray and sphere, `rot(angle)`, and `tone(col)` tone mapping with dither.

Never call `forceContextLoss()` in `destroy()`: a canvas hands back the same context
object forever, so losing it poisons every later mount on that canvas.

---

## UI components

Components are styled by `galaxy.css` (classes are prefixed `gx-`) and wired by
`Galaxy.autoInit()`. The interactive ones also have an imperative API.

### Toast

```js
Galaxy.toast("Star saved", { type: "success", duration: 3000, position: "top-right" });
```

`type`: `success | warning | danger | info`. `position`: `top-right`,
`top-left`, `bottom-right`, `bottom-left`, `top-center`. Returns `{ close() }`.

### Modal & confirm

```js
const m = Galaxy.modal({
  title: "Welcome",
  body: "Created with one call.",
  actions: [
    { label: "Cancel", variant: "ghost" },
    { label: "Launch", variant: "primary", onClick: () => {} },
  ],
});
m.close();

const ok = await Galaxy.confirm("Eject the pod?", { okLabel: "Eject" });
```

### Tooltip / Tabs / Accordion / Dropdown

Declarative — add the markup and `autoInit` wires it:

```html
<button data-gx-tooltip="Hello" data-gx-tooltip-pos="top">Hover me</button>

<div data-gx-tabs>
  <div class="gx-tabs__list">
    <button class="gx-tab" aria-selected="true">One</button>
    <button class="gx-tab">Two</button>
  </div>
  <div class="gx-tab-panel">First panel</div>
  <div class="gx-tab-panel" hidden>Second panel</div>
</div>

<div class="gx-accordion" data-gx-accordion>
  <div class="gx-accordion__item">
    <button class="gx-accordion__header">Question <span class="gx-accordion__icon">⌄</span></button>
    <div class="gx-accordion__panel"><div class="gx-accordion__panel-inner">Answer.</div></div>
  </div>
</div>
```

Use `data-gx-accordion="multi"` to allow several panels open at once.

### Drawer (slide-in panel)

```js
const d = Galaxy.drawer({
  title: "Settings",
  side: "right", // right | left | top | bottom
  html: "<p>Panel content</p>",
  actions: [{ label: "Done", variant: "primary" }],
});
```

Declarative trigger: `<button data-gx-drawer-target="#tpl" data-gx-drawer-side="left">`.

### Segmented control

```html
<div data-gx-segmented>
  <button class="gx-segmented__option" aria-checked="true" data-gx-target="#a">Day</button>
  <button class="gx-segmented__option" data-gx-target="#b">Week</button>
</div>
```

Fires a `gx:change` event with `{ index, value }`. `data-gx-target` optionally
toggles a panel.

### Popover (click-triggered rich content)

```html
<span style="position:relative">
  <button data-gx-popover data-gx-popover-target="#pop">Details ▾</button>
  <div class="gx-popover" id="pop">Rich content here</div>
</span>
```

### Rating

```html
<span class="gx-rating" data-gx-rating="5" data-gx-value="3"></span>
```

Interactive; fires `gx:change` with `{ value }`.

### Copy to clipboard

```html
<button data-gx-copy="npm install github:Edwson/GalaxyJS">Copy</button>
<!-- or copy another element's value/text -->
<button data-gx-copy-target="#field" data-gx-copy-msg="Copied!">Copy field</button>
```

### Buttons, cards, and the rest (CSS only)

- **Buttons** — `gx-btn` (+ `--primary --accent --ghost --subtle --danger --sm --lg --block --icon`); add `is-loading` for a spinner, wrap in `gx-btn-group` to join.
- **Cards** — `gx-card` (+ `--interactive --glow --spotlight`).
- **Data display** — `gx-badge`, `gx-chip` (+ `gx-chip__close`, auto-removed), `gx-avatar` (+ `--status --busy --offline`), `gx-avatar-group`, `gx-table` (+ `--striped`), `gx-kbd`.
- **Feedback** — `gx-alert` (+ `--success --warning --danger --info`), `gx-banner`, `gx-progress`, `gx-ring` (radial, set `--gx-value`), `gx-spinner`, `gx-skeleton`.
- **Forms** — `gx-input` / `gx-textarea` / `gx-select` (+ `--invalid`), `gx-input-group` (+ `__addon`), `gx-field__help` / `gx-field__error`, `gx-switch`, `gx-check`, `gx-radio-c`, `gx-range`.
- **Navigation** — `gx-pagination` (+ `gx-page.is-active`), `gx-breadcrumb`, `gx-steps` (+ `gx-step.is-active/.is-done`), `gx-divider`.

All `.gx-btn`s get a click ripple from `autoInit`.

### Scroll reveal

```html
<div class="gx-reveal" data-gx-reveal-delay="120">Fades in on scroll</div>
```

---

## Theming

All visuals are driven by CSS custom properties (`--gx-*`). Two built-in themes:

```js
Galaxy.theme("light");      // or "dark"
Galaxy.toggleTheme();        // returns the new theme name
```

Override any token at runtime:

```js
Galaxy.theme({ accent: "#ff5d8f", accent2: "#ffd166", radius: "20px" });
```

Or in CSS:

```css
:root { --gx-accent: #ff5d8f; }
[data-galaxy-theme="light"] { --gx-bg: #fafafa; }
```

---

## Accessibility & performance

- **Reduced motion:** when `prefers-reduced-motion: reduce` is set, animations
  render a single static frame and never loop. `Galaxy.prefersReducedMotion`
  exposes the current value.
- **One render loop:** every animation shares a single `requestAnimationFrame`
  loop, so ten surfaces cost one rAF callback, not ten.
- **Auto-pause:** surfaces pause via `IntersectionObserver` when scrolled
  off-screen, and resume when visible again.
- **HiDPI:** canvases scale to `devicePixelRatio` (capped at 2) for crisp edges.
- **Cleanup:** `.destroy()` (or `Galaxy.destroyAll()`) removes canvases and
  disconnects every observer and listener.
