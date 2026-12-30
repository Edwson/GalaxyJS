# GalaxyJS

Space scenes for the web. Load one file, name a scene, and it draws behind your page.

[**Open the live viewer**](https://edwson.github.io/GalaxyJS/)

[![Ringed world](site/shots/ringedWorld.webp)](https://edwson.github.io/GalaxyJS/#ringedWorld)

| Event horizon | Aurora | Star surface |
| --- | --- | --- |
| [![](site/shots/eventHorizon.webp)](https://edwson.github.io/GalaxyJS/#eventHorizon) | [![](site/shots/aurora.webp)](https://edwson.github.io/GalaxyJS/#aurora) | [![](site/shots/starSurface.webp)](https://edwson.github.io/GalaxyJS/#starSurface) |

## Start

```html
<link rel="stylesheet" href="https://edwson.github.io/GalaxyJS/galaxy.min.css" />
<script src="https://edwson.github.io/GalaxyJS/galaxy.min.js"></script>

<div id="sky" style="height: 100vh"></div>
<script>
  Galaxy.create("aurora", "#sky", { speed: 0.8 });
</script>
```

Without any JavaScript of your own:

```html
<div data-galaxy="aurora" data-galaxy-speed="0.8" style="height: 100vh"></div>
```

With npm:

```bash
npm install github:Edwson/GalaxyJS
```

```js
import Galaxy from "galaxyjs";
import "galaxyjs/galaxy.css";
```

`Galaxy.create` returns a controller with `update(options)`, `pause()`, `resume()` and `destroy()`.

That address always serves the newest version. For a live product, download the files or pin a commit.

## The scenes

There are 23. All of them accept `speed`. Most accept `exposure` and `colors`.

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

## What to know before shipping

- **Size.** 44 kB compressed for the script and stylesheet. No required dependencies.
- **three.js.** Five scenes need it: `eventHorizon`, `molecularCloud`, `spiralForge`, `ringedWorld`, `gravitySim`. It loads the first time one of them is mounted and never otherwise. Supply your own copy with `Galaxy.useThree(THREE)`.
- **Slow machines.** Shader scenes time their own frames and lower their resolution until they run smoothly. Pass `quality: 1` (or any value from 0.2) to fix it instead.
- **Off screen.** Scenes stop when they scroll out of view. One animation loop serves the whole page.
- **Reduced motion.** Visitors who ask for less movement get one still frame.
- **No WebGL 2.** The scene becomes a still gradient.

## Write your own scene

The noise, starfield, blackbody and tone-mapping functions behind the built-in scenes are available as `kit.glsl`.

```js
Galaxy.extend((kit) => {
  kit.registerShader("dawn", {
    fragment: kit.glsl + `
      void main() {
        vec2 p = view();
        vec3 col = stars(normalize(vec3(p, -1.0)), 1.0);
        col += bb(4200.0) * 0.02 / (dot(p, p) + 0.02);
        fragColor = vec4(tone(col), 1.0);
      }`,
  });
});

Galaxy.create("dawn", "#sky");
```

You can [try this in the browser](https://edwson.github.io/GalaxyJS/#write).

## Coming from 3.x

Version 4 cut the set from 86 scenes to 23. Ten stayed as they were, thirteen were redrawn under the same name, and the other 63 moved to a separate file. Load it after the main one and existing code keeps working:

```html
<script src="https://edwson.github.io/GalaxyJS/galaxy.classic.min.js"></script>
```

```js
import classic from "galaxyjs/classic";
classic(Galaxy);
```

The thirteen redrawn scenes have different options. If you need the old drawing of one of them, stay on `@v3.4.0`.

## Interface parts

`galaxy.css` includes buttons, tabs, tables, form controls, dialogs, drawers and notifications that stay readable over a moving picture. Set `--gx-accent` to use your own colour, and `data-galaxy-theme="light"` for the light theme. See [docs/API.md](docs/API.md).

## For AI agents

[`galaxy.manifest.json`](galaxy.manifest.json) lists every scene and option, [`llms.txt`](llms.txt) is a short guide, and [`mcp/`](mcp/) is an MCP server:

```json
{
  "mcpServers": {
    "galaxyjs": { "command": "npx", "args": ["-y", "--package=github:Edwson/GalaxyJS", "galaxyjs-mcp"] }
  }
}
```

## Development

```bash
npm install
npm start          # serve the viewer locally
npm run validate   # manifest, lint, build, tests
```

MIT © [Ed Chen](https://edwson.com)
