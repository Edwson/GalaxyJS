/*! GalaxyJS 4 — galaxy.js
 *  Space scenes for the web, plus a small set of interface parts.
 *  Galaxy.create(name, target, options) · Galaxy.scrollScene(stage, config)
 *  UMD: works as <script>, CommonJS, and (interop) ES import.
 *  MIT License.
 * ------------------------------------------------------------------ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else if (typeof define === "function" && define.amd) {
    define([], factory);
  } else {
    root.Galaxy = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "4.0.0";
  var hasDOM = typeof document !== "undefined";
  var prefersReduced =
    hasDOM &&
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ============================================================
   * Utilities
   * ========================================================== */
  function resolve(target) {
    if (!target) return null;
    if (typeof target === "string") return document.querySelector(target);
    return target;
  }
  function rand(min, max) { return min + Math.random() * (max - min); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function TAU() { return Math.PI * 2; }

  function hexToRgb(hex) {
    if (typeof hex !== "string") return { r: 124, g: 92, b: 255 };
    hex = hex.replace("#", "").trim();
    if (hex.length === 3) hex = hex.split("").map(function (c) { return c + c; }).join("");
    var n = parseInt(hex, 16);
    if (isNaN(n)) return { r: 124, g: 92, b: 255 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function rgba(c, a) { return "rgba(" + c.r + "," + c.g + "," + c.b + "," + a + ")"; }
  function emit(node, name, detail) {
    try {
      if (typeof CustomEvent === "function") node.dispatchEvent(new CustomEvent(name, { detail: detail }));
    } catch (e) { /* environments without CustomEvent */ }
  }
  function mixRgb(a, b, t) {
    return { r: Math.round(lerp(a.r, b.r, t)), g: Math.round(lerp(a.g, b.g, t)), b: Math.round(lerp(a.b, b.b, t)) };
  }
  function paletteOf(opts, fallback) {
    var src = opts.colors && opts.colors.length ? opts.colors : fallback;
    return src.map(hexToRgb);
  }

  /* ============================================================
   * WebGL2 tier — hand-written GLSL, still zero dependencies.
   *
   * Canvas 2D remains the default renderer and the fallback. A shader
   * animation declares `renderer: "webgl2"` and a fragment shader; the core
   * gives it the same lifecycle every 2D animation gets (DPR-clamped resize,
   * pointer, off-screen pause, reduced-motion still frame). Geometry is a
   * single full-screen triangle generated from gl_VertexID, so there is no
   * vertex buffer to allocate and nothing to leak.
   * ========================================================== */
  var GL_VERT =
    "#version 300 es\n" +
    "void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}";
  var GL_TYPES = ["float", "vec2", "vec3", "vec4"];

  function glArity(v) { return typeof v === "number" ? 1 : v.length; }

  function glCompile(gl, type, src) {
    var sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      // A lost context reports every compile as failed with a null log; that is
      // not a shader error, so do not report it as one.
      if (!gl.isContextLost() && typeof console !== "undefined") {
        console.error("GalaxyJS: shader compile failed\n" + gl.getShaderInfoLog(sh));
      }
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  /* Builds a program for `fragment`, declaring uniforms from the arity of the
   * values in `uniforms` so a shader never has to restate its own signature. */
  function glProgram(gl, fragment, uniforms) {
    var decls = "";
    for (var k in uniforms) {
      if (Object.prototype.hasOwnProperty.call(uniforms, k)) {
        decls += "uniform " + GL_TYPES[glArity(uniforms[k]) - 1] + " " + k + ";\n";
      }
    }
    var src =
      "#version 300 es\nprecision highp float;\n" +
      "uniform vec2 uResolution;\nuniform float uTime;\nuniform vec3 uMouse;\n" +
      decls + "out vec4 fragColor;\n" + fragment;
    var vs = glCompile(gl, gl.VERTEX_SHADER, GL_VERT);
    var fs = glCompile(gl, gl.FRAGMENT_SHADER, src);
    if (!vs || !fs) return null;
    var pr = gl.createProgram();
    gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
      if (!gl.isContextLost() && typeof console !== "undefined") {
        console.error("GalaxyJS: shader link failed\n" + gl.getProgramInfoLog(pr));
      }
      gl.deleteProgram(pr);
      return null;
    }
    return pr;
  }

  function glSetUniform(gl, loc, v) {
    if (loc === null) return;
    if (typeof v === "number") gl.uniform1f(loc, v);
    else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
    else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
    else gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
  }

  /* A still poster — a GPU surface must never degrade to an empty box.
   * Shaders and three.js scenes may supply a richer `fallback`.
   *
   * This runs in two situations, and only one of them has a 2D context:
   *   - the browser gave us no WebGL2 at all, so the canvas is 2D  → paint it;
   *   - the context is alive but the content failed (a shader that would not
   *     compile, three.js that would not load) → the canvas is already a WebGL
   *     canvas and can never hand back a 2D context, so paint the *host*
   *     element with the equivalent CSS gradient instead.
   * Reaching for h.ctx unconditionally is how this used to throw. */
  function glPosterFallback(h) {
    var pal = paletteOf(h.opts, ["#7c5cff", "#22d3ee"]);
    var bg = h.opts.background || "#05060f";
    var painted = false;
    return {
      draw: function () {
        if (h.ctx) {
          var c = h.ctx, w = h.width, hh = h.height;
          c.fillStyle = bg;
          c.fillRect(0, 0, w, hh);
          var g = c.createRadialGradient(w * 0.5, hh * 0.5, 0, w * 0.5, hh * 0.5, Math.max(w, hh) * 0.7);
          g.addColorStop(0, rgba(pal[0], 0.55));
          g.addColorStop(1, rgba(pal[pal.length - 1], 0));
          c.fillStyle = g;
          c.fillRect(0, 0, w, hh);
          return;
        }
        if (painted) return; // a CSS poster is static; set it once
        painted = true;
        h.el.style.background =
          "radial-gradient(60% 60% at 50% 50%, " + rgba(pal[0], 0.55) + " 0%, " +
          rgba(pal[pal.length - 1], 0) + " 100%), " + bg;
        if (h.gl && !h.gl.isContextLost()) {
          var b = hexToRgb(bg);
          h.gl.clearColor(b.r / 255, b.g / 255, b.b / 255, 0);
          h.gl.clear(h.gl.COLOR_BUFFER_BIT);
        }
      },
      destroy: function () {
        if (painted) h.el.style.background = "";
      },
    };
  }

  /* Sugar over registerAnimation for a full-screen fragment shader.
   * `uniforms(opts, host)` returns plain numbers / arrays, re-read every frame,
   * so changing an option never recompiles the program. */
  function registerShader(name, def) {
    registerAnimation(name, {
      renderer: "webgl2",
      defaults: def.defaults || {},
      fallback: def.fallback || null,
      setup: function (h) {
        var gl = h.gl;
        var vals = def.uniforms ? def.uniforms(h.opts, h) : {};
        var prog = glProgram(gl, def.fragment, vals);
        if (!prog) return glPosterFallback(h);
        var locs = {};
        var clock = 0; // integrates `speed`, so changing it never jumps the scene
        function loc(n) {
          if (!(n in locs)) locs[n] = gl.getUniformLocation(prog, n);
          return locs[n];
        }
        gl.useProgram(prog);
        return {
          draw: function (t, dt) {
            if (gl.isContextLost()) return;
            if (def.ownClock) { clock += (dt || 0) * num(h.opts.speed, 1); t = clock; }
            gl.useProgram(prog);
            gl.uniform2f(loc("uResolution"), h.canvas.width, h.canvas.height);
            gl.uniform1f(loc("uTime"), h.reduced && def.staticTime !== undefined ? def.staticTime : t + (def.startAt || 0));
            gl.uniform3f(
              loc("uMouse"),
              h.mouse.x * h.dpr,
              (h.height - h.mouse.y) * h.dpr,
              h.mouse.active ? 1 : 0
            );
            var u = def.uniforms ? def.uniforms(h.opts, h) : {};
            for (var k in u) {
              if (Object.prototype.hasOwnProperty.call(u, k)) glSetUniform(gl, loc(k), u[k]);
            }
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          },
          destroy: function () {
            // Never call WEBGL_lose_context here: a canvas returns the same
            // context object on every getContext, so losing it would poison any
            // later mount on that canvas.
            if (prog && !gl.isContextLost()) gl.deleteProgram(prog);
          },
        };
      },
    });
  }

  /* ============================================================
   * three.js tier — optional, lazy, and never required.
   *
   * The library's contract is zero *required* dependencies, and that does not
   * change here. A scene that wants a real scene graph — meshes, PBR materials,
   * render targets, a post-processing chain — declares `renderer: "three"`.
   * three.js is then fetched once, on demand, the first time such a scene
   * mounts. A page that never uses one downloads nothing extra; a page that
   * cannot reach the CDN at all still paints the 2D poster rather than an empty
   * box, exactly like the WebGL2 tier degrades.
   *
   * To skip the network entirely, hand the library your own copy:
   *   import * as THREE from "three";
   *   Galaxy.useThree(THREE);
   * ...or point one scene somewhere else with `{ threeUrl: "/vendor/three.js" }`.
   * ========================================================== */
  var THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.185.1/build/three.module.min.js";
  var threeMod = null; // the resolved namespace, once we have it
  var threeWait = null; // the in-flight load, shared by every scene on the page

  function loadThree(url) {
    if (threeMod) return Promise.resolve(threeMod);
    if (threeWait) return threeWait;
    // A classic-script dynamic import: no bundler required, and nothing is
    // requested until a three-tier scene is actually mounted.
    threeWait = Promise.resolve()
      .then(function () { return import(/* webpackIgnore: true */ url || THREE_URL); })
      .then(function (m) { threeMod = m; return m; })
      .catch(function (e) { threeWait = null; throw e; });
    return threeWait;
  }

  /* Sugar over registerAnimation for a three.js scene.
   *
   * `scene(THREE, host)` runs only once three.js is available and returns the
   * same little object every animation returns: { draw, resize?, update?,
   * destroy? }. Until then — and forever, if the load fails — the poster draws,
   * so `setup` can still answer synchronously like every other renderer. */
  function registerThree(name, def) {
    registerAnimation(name, {
      renderer: "three",
      defaults: def.defaults || {},
      fallback: def.fallback || null,
      setup: function (h) {
        var poster = (def.fallback || glPosterFallback)(h);
        var live = null;
        var dead = false;
        var built = "", rebuild = 0;
        function baked() {
          return JSON.stringify((def.rebuild || []).map(function (k) { return h.opts[k]; }));
        }
        // The first resize lands before three.js arrives, so remember it.
        var size = { w: h.width, h: h.height };

        loadThree(h.opts.threeUrl)
          .then(function (T) {
            if (dead) return;
            built = baked();
            live = def.scene(T, h);
            // Hand the surface over: drop anything the poster painted first.
            if (poster.destroy) poster.destroy();
            if (live.resize) live.resize(size.w, size.h);
            // Under prefers-reduced-motion the core already drew its one frame
            // (the poster). Now that the real scene exists, draw its still frame.
            if (h.reduced) live.draw(def.staticTime !== undefined ? def.staticTime : 0, 0);
          })
          .catch(function (e) {
            live = null;
            if (typeof console !== "undefined") {
              console.warn('GalaxyJS: "' + name + '" needs three.js; showing the still fallback.', e && e.message ? e.message : e);
            }
          });

        return {
          draw: function (t, dt) {
            if (h.gl && h.gl.isContextLost()) return;
            (live || poster).draw(t, dt);
          },
          resize: function (w, hh) {
            size.w = w; size.h = hh;
            var target = live || poster;
            if (target.resize) target.resize(w, hh);
          },
          update: function (opts) {
            if (!live) return;
            // Options baked into geometry or textures need the scene rebuilt.
            // Wait for the value to settle so a dragged slider rebuilds once.
            if (baked() !== built) {
              clearTimeout(rebuild);
              rebuild = setTimeout(function () {
                if (dead || baked() === built) return;
                if (live.destroy) live.destroy();
                built = baked();
                live = def.scene(threeMod, h);
                if (live.resize) live.resize(size.w, size.h);
                if (h.reduced) live.draw(def.staticTime !== undefined ? def.staticTime : 0, 0);
              }, 140);
            }
            if (live.update) live.update(opts);
          },
          destroy: function () {
            dead = true;
            clearTimeout(rebuild);
            // Never force a context loss — see the note in the WebGL2 tier.
            if (live && live.destroy) live.destroy();
            else if (poster.destroy) poster.destroy();
            live = null;
          },
        };
      },
    });
  }

  /* Every three scene needs the same renderer wiring, and getting the pixel
   * ratio wrong here is what makes a scene look soft. The core already sized
   * the canvas to width*dpr, so setSize must not touch style or recompute it. */
  function threeRenderer(T, h) {
    var r = new T.WebGLRenderer({
      canvas: h.canvas,
      context: h.gl,
      antialias: false,
      alpha: true,
      premultipliedAlpha: true,
    });
    r.setPixelRatio(h.dpr);
    r.setSize(h.width, h.height, false);
    if ("outputColorSpace" in r) r.outputColorSpace = T.SRGBColorSpace;
    r.toneMapping = T.ACESFilmicToneMapping;
    r.toneMappingExposure = 1;
    return r;
  }

  /* Frees GPU memory for a scene graph without touching the context. */
  function threeDispose(root, extra) {
    if (root && root.traverse) {
      root.traverse(function (o) {
        if (o.geometry && o.geometry.dispose) o.geometry.dispose();
        var m = o.material;
        if (!m) return;
        (Array.isArray(m) ? m : [m]).forEach(function (mm) {
          for (var k in mm) {
            if (mm[k] && mm[k].isTexture && mm[k].dispose) mm[k].dispose();
          }
          if (mm.dispose) mm.dispose();
        });
      });
    }
    (extra || []).forEach(function (o) { if (o && o.dispose) o.dispose(); });
  }

  /* ============================================================
   * Shared animation loop (one rAF for the whole page)
   * ========================================================== */
  var Loop = (function () {
    var tickers = [];
    var raf = null;
    function frame(now) {
      for (var i = 0; i < tickers.length; i++) {
        var t = tickers[i];
        if (t.running) { try { t.fn(now); } catch (e) { /* keep loop alive */ } }
      }
      raf = requestAnimationFrame(frame);
    }
    return {
      add: function (t) {
        tickers.push(t);
        if (raf === null && hasDOM) raf = requestAnimationFrame(frame);
      },
      remove: function (t) {
        var i = tickers.indexOf(t);
        if (i >= 0) tickers.splice(i, 1);
        if (!tickers.length && raf !== null) { cancelAnimationFrame(raf); raf = null; }
      },
    };
  })();

  /* ============================================================
   * Animation registry + surface mounting
   * ========================================================== */
  var animations = {};

  function registerAnimation(name, def) {
    animations[name] = {
      setup: def.setup,
      defaults: def.defaults || {},
      renderer: def.renderer || "2d",
      fallback: def.fallback || null,
    };
  }

  function mountAnimation(name, target, options) {
    var el = resolve(target);
    if (!el) throw new Error('GalaxyJS: target not found for "' + name + '"');
    var def = animations[name];
    if (!def) throw new Error('GalaxyJS: unknown scene "' + name + '". Scenes from before 4.0 now live in galaxy.classic.js; load it after galaxy.js.');

    el.classList.add("gx-surface-host");
    var canvas = document.createElement("canvas");
    canvas.className = "gx-canvas";
    el.appendChild(canvas);
    var opts = Object.assign({}, def.defaults, options || {});

    // A shader or three.js animation asks for WebGL2; if the browser cannot
    // give one, the surface silently becomes a 2D poster rather than an empty
    // canvas. (three.js renders into this same context — see threeRenderer.)
    var gl = null, ctx = null, setup = def.setup;
    if (def.renderer === "webgl2" || def.renderer === "three") {
      try {
        gl = canvas.getContext("webgl2", {
          alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "low-power",
        });
      } catch (e) { gl = null; }
      if (!gl) setup = def.fallback || glPosterFallback;
    }
    if (!gl) ctx = canvas.getContext("2d");

    var host = {
      el: el, canvas: canvas, ctx: ctx, gl: gl, opts: opts,
      width: 1, height: 1, dpr: 1,
      mouse: { x: -9999, y: -9999, active: false },
      reduced: prefersReduced,
      t: 0,
    };

    var instance = setup(host);
    // Pixels each tier may draw per frame. A 2D scene keeps its size once set,
    // because resizing clears the trails it is made of.
    var budget = def.renderer === "three" ? 3.7e6 : 2.1e6;
    var scales = !!gl, autoScale = 1, slow = 0, seen = 0;

    function resize() {
      var r = el.getBoundingClientRect();
      host.width = Math.max(1, Math.round(r.width));
      host.height = Math.max(1, Math.round(r.height));
      host.dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Scenes cost by the pixel. Start under a sane budget, then let the
      // frame timer below trade resolution for smoothness.
      var q = typeof opts.quality === "number" ? clamp(opts.quality, 0.2, 1) : autoScale *
        Math.min(1, Math.sqrt(budget / (host.width * host.height * host.dpr * host.dpr)));
      host.dpr *= q;
      canvas.width = Math.round(host.width * host.dpr);
      canvas.height = Math.round(host.height * host.dpr);
      canvas.style.width = host.width + "px";
      canvas.style.height = host.height + "px";
      if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
      else ctx.setTransform(host.dpr, 0, 0, host.dpr, 0, 0);
      if (instance.resize) instance.resize(host.width, host.height);
    }

    // Pointer tracking
    function onMove(e) {
      var r = el.getBoundingClientRect();
      var p = e.touches ? e.touches[0] : e;
      host.mouse.x = p.clientX - r.left;
      host.mouse.y = p.clientY - r.top;
      host.mouse.active = true;
    }
    function onLeave() { host.mouse.active = false; host.mouse.x = -9999; host.mouse.y = -9999; }
    if (opts.interactive) {
      canvas.setAttribute("data-interactive", "true");
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerleave", onLeave);
    }

    resize();

    var last = (typeof performance !== "undefined" ? performance.now() : Date.now());
    var ticker = {
      running: false,
      fn: function (now) {
        var raw = (now - last) / 1000;
        var dt = Math.min(0.05, raw);
        last = now;
        // A covered window is throttled to a few frames a second. That is the
        // browser saving power, not a slow machine, so it does not count.
        if (scales && typeof opts.quality !== "number" && raw < 0.5 &&
            (raw < 0.2 || document.hasFocus()) && ++seen > 8) {
          slow = slow * 0.94 + raw * 0.06;
          if (seen > 45 && slow > 0.026 && autoScale > 0.4) {
            autoScale *= 0.8; seen = 0; slow = 0; resize();
          }
        }
        host.t += dt;
        instance.draw(host.t, dt);
      },
    };

    // Resize + visibility observers
    var ro = null, io = null, paused = false;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(resize);
      ro.observe(el);
    } else if (hasDOM) {
      window.addEventListener("resize", resize);
    }

    function start() {
      if (prefersReduced) { instance.draw(0, 0); return controller; }
      if (ticker.running) return controller;
      ticker.running = true;
      last = (typeof performance !== "undefined" ? performance.now() : Date.now());
      Loop.add(ticker);
      return controller;
    }
    function stop() { ticker.running = false; Loop.remove(ticker); return controller; }

    // Pause when off-screen (battery / perf friendly)
    if (typeof IntersectionObserver !== "undefined" && !prefersReduced) {
      io = new IntersectionObserver(function (entries) {
        var visible = entries[0].isIntersecting;
        if (visible && !paused) start();
        else { paused = false; if (!visible) stop(); }
      }, { threshold: 0.01 });
      io.observe(el);
    }

    var controller = {
      el: el, canvas: canvas, type: name,
      start: start,
      stop: stop,
      pause: function () { stop(); paused = true; return controller; },
      resume: function () { paused = false; start(); return controller; },
      update: function (next) {
        Object.assign(host.opts, next || {});
        if (instance.update) instance.update(host.opts);
        else if (instance.resize) instance.resize(host.width, host.height);
        if (prefersReduced) instance.draw(host.t, 0);
        return controller;
      },
      options: function () { return host.opts; },
      destroy: function () {
        stop();
        if (ro) ro.disconnect();
        if (io) io.disconnect();
        if (opts.interactive) {
          el.removeEventListener("pointermove", onMove);
          el.removeEventListener("pointerleave", onLeave);
        }
        if (instance.destroy) instance.destroy();
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
        el.classList.remove("gx-surface-host");
      },
    };

    if (opts.autoplay !== false) start();
    return controller;
  }

  /* ============================================================
   * Built-in animations
   * ========================================================== */
  /* ============================================================
   * v4 scenes — fragment shaders on a shared GLSL kit.
   *
   * House rules: light in linear space, tone-map once at the end, dither the
   * last bit so dark gradients never band, and size stars by the pixel so they
   * stay sharp at any resolution.
   * ========================================================== */
  var GLSL_KIT = `
#define PI 3.14159265
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 h33(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
float h31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*f*(f*(f*6.-15.)+10.);
return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
const mat3 M3=mat3(0.,.8,.6,-.8,.36,-.48,-.6,-.48,.64);
float fbm(vec3 p,int o){float a=.5,s=0.,w=0.;for(int i=0;i<8;i++){if(i>=o)break;s+=a*n3(p);w+=a;p=M3*p*2.03+3.1;a*=.5;}return s/w;}
float ridge(vec3 p,int o){float a=.5,s=0.,w=0.;for(int i=0;i<8;i++){if(i>=o)break;float n=1.-abs(2.*n3(p)-1.);s+=a*n*n;w+=a;p=M3*p*2.03+3.1;a*=.5;}return s/w;}
vec3 bb(float T){T/=100.;vec3 c;c.r=T<=66.?1.:clamp(1.292936*pow(T-60.,-.1332047),0.,1.);
c.g=T<=66.?clamp(.3900816*log(T)-.6318414,0.,1.):clamp(1.1298909*pow(T-60.,-.0755148),0.,1.);
c.b=T>=66.?1.:(T<=19.?0.:clamp(.5432068*log(T-10.)-1.1962541,0.,1.));return c*c;}
vec3 tone(vec3 c){c=max(c,0.);c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);c=pow(clamp(c,0.,1.),vec3(.4545));
return c+(h21(gl_FragCoord.xy+fract(uTime)*61.)-.5)/255.;}
float unit(){return min(uResolution.y,uResolution.x*1.15);}
vec2 view(){return (gl_FragCoord.xy-.5*uResolution)/unit();}
vec2 ptr(){return uMouse.z>.5?(uMouse.xy-.5*uResolution)/unit():vec2(0.);}
vec3 starLayer(vec3 rd,float S,float dens,float px){S=min(S,.17/px);vec3 p=rd*S,id=floor(p),h=h33(id);if(h.x>dens)return vec3(0.);
vec3 c=id+.5+(h33(id+7.7)-.5)*.5;float L=length(c);if(abs(L-S)>.5)return vec3(0.);
float d=length(rd-c/L)/px;float m=h.y;float f=.012+.10*m*m*m+1.5*pow(m,24.);
return bb(mix(3200.,11000.,h.z*h.z))*f*(exp(-d*d*1.3)+.035*m*m*exp(-d*.55));}
vec3 stars(vec3 rd,float dens){float px=max(1.15/unit(),.0009);return starLayer(rd,30.,.07*dens,px)*2.6+starLayer(rd.zxy,66.,.10*dens,px)*1.2+starLayer(rd.yzx,120.,.16*dens,px)*.55;}
float hg(float c,float g){float k=1.+g*g-2.*g*c;return .0795775*(1.-g*g)/(k*sqrt(k));}
vec2 sph(vec3 o,vec3 d,float r){float b=dot(o,d),c=dot(o,o)-r*r,h=b*b-c;if(h<0.)return vec2(1e9,-1e9);h=sqrt(h);return vec2(-b-h,-b+h);}
vec3 milky(vec3 rd,float px){float b=dot(rd,normalize(vec3(.32,.86,.24)));float w=fbm(rd*3.+4.,4)-.5;b+=w*.16;
float band=exp(-b*b*16.),core=exp(-b*b*60.)*smoothstep(-.6,1.,dot(rd,normalize(vec3(.35,-.25,-1.))));
float cloud=fbm(rd*7.+1.7,6),dust=smoothstep(.36,.72,ridge(rd*3.4+vec3(2.,b*5.,1.),6))*exp(-b*b*46.);
float cc=smoothstep(.30,.78,cloud);vec3 g=vec3(.50,.62,1.)*band*.085*(.12+1.5*cc*cc)+vec3(1.,.66,.36)*core*.24*(.16+1.5*cc);
g*=mix(vec3(1.),vec3(.10,.055,.035),clamp(dust*1.5,0.,1.));
g+=vec3(.9,.16,.2)*pow(smoothstep(.56,.8,fbm(rd*9.+20.,4)),2.)*band*.10;
vec3 s=stars(rd,.6+2.2*band)*(1.-.7*dust);
s+=starLayer(rd.yxz,200.,.6*band,px)*.4*(1.-.85*dust);return g+s;}
`;
  function hexLin(hex) {
    var c = hexToRgb(hex);
    return [Math.pow(c.r / 255, 2.2), Math.pow(c.g / 255, 2.2), Math.pow(c.b / 255, 2.2)];
  }
  function num(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  /* A scene is a name, its options and a main(). Every scene takes `speed`
   * and `exposure`, and drifts with the pointer unless interactive:false. */
  function scene(name, still, defaults, fragment, extra) {
    registerShader(name, {
      defaults: Object.assign({ speed: 1, exposure: 1, interactive: true }, defaults),
      // Open on the composed moment, so the still frame and the first live frame match.
      staticTime: still,
      startAt: still,
      ownClock: true,
      uniforms: function (o) {
        var u = { uExp: num(o.exposure, 1) };
        for (var k in defaults) {
          if (k === "colors") o.colors.forEach(function (c, i) { u["uC" + i] = hexLin(c); });
          else if (typeof defaults[k] === "number") u["u_" + k] = num(o[k], defaults[k]);
        }
        return u;
      },
      fragment: GLSL_KIT + (extra || "") + fragment,
    });
  }

  // starfield — the Milky Way from a dark site: dust lanes, HII regions, real star colours
  scene("starfield", 40, { twinkle: 1 }, `
void main(){float t=uTime;vec2 p=view(),m=ptr();
vec3 rd=normalize(vec3(p*.95,-1.));rd.yz=rot(-.34-m.y*.10)*rd.yz;rd.xz=rot(t*.006+m.x*.14)*rd.xz;rd.xy=rot(.42)*rd.xy;
float px=1.4/unit();vec3 c=milky(rd,px)*1.9;
for(int i=0;i<9;i++){float f=float(i);vec3 h=h33(vec3(f,3.7,9.1));vec3 s=normalize(vec3((h.xy-.5)*vec2(2.4,1.5),-1.));
s.xz=rot(.6)*s.xz;s.yz=rot(-.34)*s.yz;s.xy=rot(.42)*s.xy;vec3 q=s-rd*dot(s,rd);if(dot(s,rd)<0.)continue;
float d=length(q);float tw=1.+u_twinkle*.22*sin(t*(2.+h.z*3.)+f*9.)*sin(t*1.3+f);float I=(.25+.75*h.z*h.z)*tw;
vec2 k=q.xy;float sp=exp(-abs(k.x)*900.)*exp(-abs(k.y)*34.)+exp(-abs(k.y)*900.)*exp(-abs(k.x)*34.);
c+=bb(mix(3600.,12000.,h.y))*I*(2.4*exp(-pow(d/px*.55,2.))+.05*exp(-d*60.)+.22*sp+.00002/(d*d+.0004));}
fragColor=vec4(tone(c*uExp),1.);}`);

  // warp — stars stretched past the ship, blue-shifted ahead and red-shifted astern
  scene("warp", 3, { stretch: 1, density: 1 }, `
float streak(vec2 p,float t,float off){float r=length(p)+1e-4,a=atan(p.y,p.x)/(2.*PI)+.5,s=0.;
for(int i=0;i<14;i++){float f=float(i),N=floor(22.+f*9.);if(h11(f+.5)>u_density*.95)continue;float x=a*N+h11(f*3.1)*N,id=mod(floor(x),N);
vec2 g=vec2(id,f*17.+1.);float h=h21(g),h2=h21(g+31.7),h3=h21(g+77.1);float R=.10+1.25*h2;
float z=R/r+off,z0=fract(h-t*(.10+.09*h3))*9.;float L=(.35+1.5*h3)*u_stretch;float k=(z-z0)/L;if(k<0.||k>1.)continue;
float d=abs(fract(x)-.5-(h3-.5)*.5)/N*2.*PI*r;float w=(.0016+.0022*h*h)/(.35+z0*.5)+.6/unit();
s+=exp(-d*d/(w*w))*pow(1.-k,1.7)*smoothstep(0.,.10,k)*smoothstep(9.,5.,z0)*(.02+2.2*pow(h,7.))*min(1.,1.6/(z0+.3))*smoothstep(.0,.16,r);}return s;}
void main(){float t=uTime;vec2 p=view()-ptr()*.12;p=rot(sin(t*.05)*.1)*p;float r=length(p);
vec3 s=vec3(streak(p,t,.018),streak(p,t,0.),streak(p,t,-.018));
vec3 c=s*mix(vec3(.62,.80,1.25),vec3(1.2,.92,.74),smoothstep(.05,.85,r))*1.7;
c+=vec3(.20,.42,1.)*.055*exp(-r*r*26.)+vec3(.7,.85,1.)*.05*exp(-r*r*500.);
float n=fbm(vec3(normalize(p)*2.2,log(r+.02)*.9+t*.35),4);c+=vec3(.05,.10,.26)*pow(n,3.)*.7*exp(-r*1.4);
c*=1.-.35*smoothstep(.5,1.1,r);fragColor=vec4(tone(c*uExp),1.);}`);

  // aurora — curtains marched through 100–300 km, over a still lake
  scene("aurora", 4, { height: 1, colors: ["#3dffa0", "#c23a6e"] }, `
float curtain(vec2 q,float t){vec2 w=q+3.2*vec2(fbm(vec3(q*.20,t*.05),3),fbm(vec3(q.yx*.20+9.,t*.04),3))-1.6;
float a=n3(vec3(w*vec2(.30,.62),t*.045))*2.-1.;float l=exp(-abs(a)*21.);
float gate=.12+.88*smoothstep(.34,.62,n3(vec3(q*.16+5.,t*.06)));return l*gate;}
vec3 sky(vec3 rd,float t,float d){vec3 c=vec3(.0018,.0035,.0085)+vec3(.004,.014,.017)*exp(-max(rd.y,0.)*7.);
c+=stars(rd,1.)*.75*smoothstep(0.,.18,rd.y);if(rd.y<.015)return c;vec3 A=vec3(0.);
const int N=52;for(int i=0;i<N;i++){float f=(float(i)+d)/float(N);float y=1.+f*f*1.9*u_height;float T=y/(rd.y+.050);if(T>24.)continue;
vec2 q=rd.xz*T;float a=curtain(q,t);if(a<.004)continue;
float ray=.10+2.9*pow(n3(vec3(q*vec2(7.,4.6),t*.20)),3.)+.35*n3(vec3(q*1.7,t*.1));
float v=smoothstep(0.,.03,f)*exp(-f*(1.7+3.2*n3(vec3(q*3.1,4.))));vec3 k=mix(uC0,uC1,smoothstep(.12,.58,f))*(1.+2.2*exp(-f*22.));
A+=k*a*ray*v*exp(-T*.060);}return c+A*.36;}
float hills(float x){return .035+.10*fbm(vec3(x*1.6,3.,0.),5)+.03*fbm(vec3(x*7.,8.,0.),3)-.055;}
void main(){float t=uTime;vec2 p=view();vec2 m=ptr();float d=h21(gl_FragCoord.xy);
float hz=-.30+m.y*.03;float y=p.y-hz;float yaw=m.x*.25+.35;
bool w=y<0.;float yy=abs(y);if(w){float k=1./(yy+.02);yy+=(n3(vec3(p.x*8.*1.,k*2.2,t*.5))-.5)*.022*min(1.,yy*14.);yy=max(yy,0.);}
float H=hills(p.x+yaw);vec3 rd=normalize(vec3(p.x,yy*.80+.004,-1.5));rd.xz=rot(yaw)*rd.xz;
vec3 c;if(yy<H){float f=smoothstep(0.,H,yy);c=mix(vec3(.0016,.0035,.0045),vec3(.0008,.0015,.0026),f);}
else c=sky(rd,t,d);
if(w){c*=mix(.62,.26,smoothstep(0.,.32,-y));c+=vec3(.001,.003,.004);}
c+=vec3(.002,.006,.0065)*exp(-abs(y)*26.);fragColor=vec4(tone(c*2.1*uExp),1.);}`);

  // starSurface — a chromosphere in H-alpha: fibrils, plage, filaments and prominences
  scene("starSurface", 30, { activity: 1, colors: ["#ff4a12", "#ffc27a"] }, `
float flow(vec3 n,float t,out float act){vec3 q=n*2.1;act=smoothstep(.55,.80,fbm(q+vec3(0.,0.,t*.01),3))*u_activity;
vec3 w=vec3(fbm(n*4.+t*.03,3),fbm(n*4.+7.+t*.03,3),fbm(n*4.+13.,3))-.5;
float a=ridge(n*9.+w*5.,5),b=ridge(n*26.+w*11.+t*.05,3);return a*.62+b*.38;}
void main(){float t=uTime;vec2 p=view()-ptr()*.03;float R=.41,r=length(p);vec3 c=vec3(0.);
float ang=atan(p.y,p.x);
if(r<R){vec3 n=vec3(p/R,sqrt(1.-r*r/(R*R)));vec3 s=n;s.xy=rot(.2)*s.xy;s.xz=rot(t*.025)*s.xz;float ac;float f=flow(s,t,ac);
float mu=n.z;float fil=smoothstep(.70,.86,ridge(s*2.7+vec3(4.,1.,t*.008),4))*smoothstep(.42,.6,fbm(s*3.+9.,3));
float I=.10+1.05*pow(f,1.7);I*=mix(1.,2.5,ac)*(1.-.80*fil);I+=ac*ac*pow(f,3.)*2.4;
I*=mix(.55,1.,pow(mu,.45));vec3 k=mix(uC0*.42,uC0*1.15,smoothstep(.05,.55,I));k=mix(k,uC1*1.25,smoothstep(.55,1.9,I));
c=k*I*1.15;c+=uC0*pow(1.-mu,5.)*.9;}
float h=(r-R)/R;if(h>-.004){float edge=smoothstep(-.004,.004,h);vec2 u=p/max(r,1e-4);
float sp=n3(vec3(u*70.,h*20.-t*.35))*.6+n3(vec3(u*140.,h*40.-t*.6))*.4;vec3 o=uC0*1.3*smoothstep(.022*sp+.004,0.,h)*(.5+sp);
vec3 q=vec3(u*2.3,h*2.2);q+=.35*(vec3(n3(q*3.+t*.05),n3(q*3.+5.),n3(q*3.+9.-t*.04))-.5);
float pr=smoothstep(.55,.83,ridge(q*vec3(2.2,2.2,3.)+vec3(0.,0.,-t*.03),5));
float where=smoothstep(.52,.70,n3(vec3(u*1.9+3.,t*.012)));o+=mix(uC0,uC1,.25)*pr*where*exp(-h*10.)*2.6*u_activity*smoothstep(.0,.012,h);
o+=uC0*(.17*exp(-h*7.)+.035*exp(-h*1.9))*(.75+.5*n3(vec3(u*3.5,t*.03)));c=mix(c,o,edge);}
fragColor=vec4(tone(c*1.25*uExp),1.);}`);

  // atmosphere — sunrise over the limb: single scattering integrated along every ray
  scene("atmosphere", 26, { haze: 1, clouds: 1 }, `
const float RP=1.,RA=1.045;const vec3 BR=vec3(5.8,13.5,33.1)*3.1;
vec2 dens(float h){return vec2(exp(-h/.0085),exp(-h/.0026));}
vec3 scatter(vec3 o,vec3 d,float a,float b,vec3 L,float dz,out vec3 T){float ds=(b-a)/18.;vec2 od=vec2(0.);vec3 sR=vec3(0.),sM=vec3(0.);float bm=11.*u_haze;
for(int i=0;i<18;i++){vec3 p=o+d*(a+ds*(float(i)+dz));vec2 r=dens(max(length(p)-RP,0.))*ds;od+=r;
float sh=sph(p,L,RP).x;if(sh>0.&&sh<1e8)continue;float e=sph(p,L,RA).y/6.;vec2 ol=vec2(0.);
for(int j=0;j<6;j++)ol+=dens(max(length(p+L*e*(float(j)+.5))-RP,0.))*e;
vec3 A=exp(-BR*(od.x+ol.x)-bm*1.1*(od.y+ol.y));sR+=A*r.x;sM+=A*r.y;}
T=exp(-BR*od.x-bm*1.1*od.y);float mu=dot(d,L);return sR*BR*.0597*(1.+mu*mu)+sM*bm*hg(mu,.78);}
void main(){float t=uTime;vec2 p=view(),m=ptr();float dz=h21(gl_FragCoord.xy+fract(uTime));
vec3 o=vec3(0.,0.,2.05);vec3 d=normalize(vec3(p*.86+vec2(0.,.70),-1.62));d.xy=rot(-.30)*d.xy;d.x+=m.x*.03;d=normalize(d);
float su=.585+.055*sin(t*.06);vec3 L=normalize(vec3(.30*sin(su),.954*sin(su),-cos(su)));
vec3 c=stars(d,1.)*.6;vec2 g=sph(o,d,RP),a=sph(o,d,RA);vec3 T=vec3(1.);
float sd=length(d-L);
if(g.x<1e8){vec3 n=normalize(o+d*g.x);vec3 s=n;s.yz=rot(-.5)*s.yz;s.xz=rot(t*.008+.6)*s.xz;float nl=dot(n,L),day=smoothstep(-.06,.22,nl);
float ld=fbm(s*2.3+2.9,7),land=smoothstep(.515,.535,ld);vec3 al=mix(vec3(.006,.022,.055),mix(vec3(.05,.075,.03),vec3(.22,.16,.09),smoothstep(.53,.66,fbm(s*5.,4))),land);
vec3 w=s*3.4+.6*vec3(fbm(s*4.+t*.006,3),fbm(s*4.+5.,3),0.);float cl=smoothstep(.50,.74,fbm(w,7))*u_clouds;
float cs=smoothstep(.50,.74,fbm(w+L*.035,5))*u_clouds;al*=1.-.6*cs;al=mix(al,vec3(.82),min(cl,1.));
vec3 warm=mix(vec3(1.2,.42,.14),vec3(1.),smoothstep(0.,.30,nl));c=al*warm*day*max(nl+.05,0.)*3.2;
vec3 hv=normalize(L-d);c+=(1.-land)*(1.-cl)*warm*pow(max(dot(n,hv),0.),220.)*3.*day;
float ct=smoothstep(.52,.80,fbm(s*34.,3))*smoothstep(.42,.70,fbm(s*7.+3.,4))*land;ct*=pow(n3(s*430.),6.)*16.+pow(n3(s*150.),9.)*10.;c+=vec3(1.,.64,.32)*ct*(1.-day)*.30*(1.-.8*cl);a.y=g.x;}
if(a.x<1e8&&a.y>0.){vec3 S=scatter(o,d,max(a.x,0.),a.y,L,dz,T);c=c*T+S*17.;}
if(g.x>1e8){c+=T*vec3(1.,.93,.82)*(60.*smoothstep(.0135,.0115,sd)+1.1*exp(-sd*60.)+.035*exp(-sd*14.)+.004*exp(-sd*3.));}
else c+=vec3(1.,.8,.55)*.02*exp(-sd*9.);
fragColor=vec4(tone(c*uExp),1.);}`);

  // lensing — a galaxy cluster bending a deep field into arcs
  scene("lensing", 12, { mass: 1, density: 1 }, `
vec3 gal(vec2 u,float S,float seed){vec3 c=vec3(0.);vec2 id=floor(u*S);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=id+vec2(x,y);
float h=h21(g+seed);if(h>.62*u_density)continue;float a=h21(g+seed+3.3),b=h21(g+seed+8.1),e=h21(g+seed+5.9);
vec2 q=u*S-(g+.2+.6*vec2(a,b));q=rot(e*6.28)*q;float inc=mix(.22,1.,b);q.y/=inc;float r=length(q);float sz=mix(.05,.17,a*a);
float th=atan(q.y,q.x);float arm=1.+.75*cos(2.*th+7.*log(r/sz+.12)+a*6.)*smoothstep(.3,1.1,r/sz)*step(.45,e);
float I=exp(-r/sz*1.9)*arm+1.6*exp(-r*r/(sz*sz)*24.);vec3 k=e>.45?mix(vec3(.50,.68,1.),vec3(1.,.82,.62),exp(-r/sz*3.)):vec3(1.,.60,.32);
c+=k*I*(.25+1.1*h/.62)*mix(1.,.45,inc);}return c;}
void main(){float t=uTime;vec2 p=view();vec2 m=uMouse.z>.5?ptr():.10*vec2(sin(t*.11),.6*cos(t*.083));
vec2 l[3];l[0]=m;l[1]=m+vec2(.17,.09)*rot(t*.01);l[2]=m+vec2(-.13,-.12)*rot(t*.013);float ms[3];ms[0]=.034;ms[1]=.009;ms[2]=.007;
vec2 b=p;for(int i=0;i<3;i++){vec2 d=p-l[i];b-=d*ms[i]*u_mass/(dot(d,d)+.0022);}
b+=vec2(t*.0022,0.);vec3 c=gal(b,5.,1.)*.95+gal(b+3.3,11.,2.)*.55+gal(b+7.1,24.,3.)*.36;c*=1.15;
vec3 W=vec3(1.,.70,.42);for(int i=0;i<3;i++){vec2 d=rot(float(i)*1.1+.4)*(p-l[i]);d.y*=1.35;float r=length(d);float s=i==0?1.:.38;c+=W*s*(.0011/(r*r+.0009)+.10*exp(-r*7.));}
for(int i=0;i<16;i++){float f=float(i);vec2 h=vec2(h11(f+2.2),h11(f+9.4));vec2 o=m+(.05+.36*h.x*h.x+.05)*vec2(cos(h.y*6.28+f),sin(h.y*6.28+f));vec2 d=rot(h.x*6.)*(p-o);d.y*=1.5;float r=length(d);c+=W*(.00006+.0001*h.y)/(r*r+.00006);}
c+=stars(normalize(vec3(p,-1.4)),.25)*.7+vec3(.004,.005,.009);fragColor=vec4(tone(c*uExp),1.);}`);

  // protoplanetary — a young system in millimetre light: cleared gaps, wakes, a flared rim
  scene("protoplanetary", 18, { tilt: 1.05, colors: ["#ff7a2a", "#ffe2b8"] }, `
float prof(float r){float d=exp(-r*1.15)*smoothstep(.13,.22,r)*smoothstep(1.75,1.15,r);
d*=1.-.93*exp(-pow((r-.40)/.035,2.));d*=1.-.96*exp(-pow((r-.72)/.055,2.));d*=1.-.75*exp(-pow((r-1.02)/.03,2.));
d*=1.+.35*sin(r*62.)*smoothstep(.2,.5,r)+.18*sin(r*147.+1.);return max(d,0.);}
void main(){float t=uTime;vec2 p=view(),m=ptr();vec3 o=vec3(0.,0.,4.6),d=normalize(vec3(p,-1.42));
float ti=u_tilt+m.y*.25;mat2 R=rot(ti),Q=rot(-.38+m.x*.12);d.xy=Q*d.xy;o.yz=R*o.yz;d.yz=R*d.yz;
vec3 c=stars(d.xzy,.7)*.6;float dz=h21(gl_FragCoord.xy+fract(uTime));float Tr=1.;vec3 A=vec3(0.);float zc=-o.z/d.z;float th=.17;
for(int i=0;i<34;i++){float s=zc+((float(i)+dz)/34.-.5)*2.*th/max(abs(d.z),.28);if(s<0.)continue;vec3 q=o+d*s;float r=length(q.xy);if(r>1.8||r<.08)continue;
float H=.009+.026*r*r;float v=exp(-q.z*q.z/(2.*H*H));if(v<.01)continue;float om=.55/pow(r,1.5);
float a=atan(q.y,q.x)-t*om*.35;float n=fbm(vec3(cos(a)*r*3.,sin(a)*r*3.,r*9.),4);
float D=prof(r)*(.25+1.5*n*n*1.6);for(int k=0;k<2;k++){float rp=k==0?.72:1.02;float pa=t*.35*.55/pow(rp,1.5)+float(k)*2.4;float ph=atan(q.y,q.x)-pa;ph=mod(ph+PI,2.*PI)-PI;
float wk=(r-rp)*5.5*sign(r-rp)*0.+ph+ (r-rp)*7.;wk=mod(wk+PI,2.*PI)-PI;D*=1.+1.0*exp(-wk*wk*26.)*exp(-abs(r-rp)*5.);}
float st=D*v*9.*th*2./34.*2.2;float h=r;vec3 em=mix(uC0*vec3(.55,.35,.3),uC0,smoothstep(1.5,.7,h));em=mix(em,uC1,smoothstep(.75,.18,h));em*=.30+.62/(h*h*3.+.25);
em*=.55+2.2*hg(dot(d,normalize(q)),.45)*4.;float a1=1.-exp(-st);A+=Tr*a1*em;Tr*=1.-a1;}
c=c*Tr+A*.62;vec3 z=-o;float b=length(cross(normalize(z),d));c+=vec3(1.,.90,.74)*(.0009/(b*b+.00012)*.35+.16*exp(-b*13.));
for(int k=0;k<2;k++){float rp=k==0?.72:1.02;float pa=t*.35*.55/pow(rp,1.5)+float(k)*2.4;vec3 q=vec3(cos(pa),sin(pa),0.)*rp-o;float e=length(cross(normalize(q),d));c+=vec3(1.,.80,.55)*(.00002/(e*e+.000012)*.45);}
fragColor=vec4(tone(c*1.05*uExp),1.);}`);

  // eclipse — totality: threaded corona, prominences, and the diamond ring at third contact
  scene("eclipse", 9, { corona: 1 }, `
void main(){float t=uTime;vec2 p=view()-ptr()*.02;float R=.205,r=length(p);vec2 u=p/max(r,1e-4);float h=r/R;float cyc=mod(t,34.);
float dia=smoothstep(26.,31.,cyc)*(1.-smoothstep(32.6,34.,cyc));vec2 dd=normalize(vec2(.74,.62));
vec3 c=vec3(0.);float a=atan(p.y,p.x);
if(h>.985){float x=max(h-1.,0.);
vec2 w=u+.10*x*vec2(n3(vec3(u*2.,x))-.5,n3(vec3(u*2.+7.,x))-.5);
float big=.35*pow(.5+.5*cos(2.*(a-.35)),3.)+.9*pow(n3(vec3(w*1.7+2.,t*.008)),2.2)+.10;
float th=fbm(vec3(w*13.,x*.55-t*.012),5);float fine=ridge(vec3(w*30.,x*.8-t*.02),4);
float pol=pow(abs(sin(a-.35)),10.)*pow(n3(vec3(u*34.,1.)),2.)*.8;
float I=.62*exp(-x*7.5)+.34*exp(-x*2.1)*(.35+1.3*big)+.10*exp(-x*.72)*(big*2.+pol);
I*=.42+.95*th*th*1.5+.42*fine*smoothstep(.02,.4,x);I*=smoothstep(.985,1.01,h);
c+=mix(vec3(1.,.95,.90),vec3(.70,.80,1.),smoothstep(0.,1.6,x))*I*1.25*u_corona;
float pq=n3(vec3(u*5.+1.5,3.));float ph=smoothstep(.60,.86,pq)*.17;float pr=smoothstep(ph+.004,ph*.3,x)*smoothstep(.45,.75,ridge(vec3(u*15.,x*9.-t*.05),4))*step(.001,ph);
c+=vec3(1.,.15,.22)*(pr*1.8+.55*smoothstep(.013,0.,x));}
if(h<1.01){float k=smoothstep(1.005,.99,h);vec3 n=vec3(p/R,sqrt(max(0.,1.-h*h)));float s=fbm(n*3.+4.,5);float cr=smoothstep(.5,.6,fbm(n*6.,4));c=mix(c,vec3(.0042,.0050,.0072)*(.35+1.5*s*s+.3*cr),k);}
float b=length(p-dd*R*1.0);float fl=dia*(.9+.1*sin(t*9.));vec2 q=rot(.7)*(p-dd*R);
c+=vec3(1.,.96,.90)*fl*(.0022/(b*b+.00012)+.45*exp(-b*7.)+.5*exp(-abs(q.x)*130.)*exp(-abs(q.y)*4.)+.5*exp(-abs(q.y)*130.)*exp(-abs(q.x)*4.));
c+=vec3(1.,.93,.84)*dia*.8*smoothstep(.022,0.,abs(h-1.004))*smoothstep(.72,1.,dot(u,dd));
c+=stars(normalize(vec3(p,-1.2)),.3)*.45*smoothstep(1.4,3.,h)*(1.-dia)+vec3(.0025,.0035,.007);
fragColor=vec4(tone(c*uExp),1.);}`);

  // supernova — a remnant in three lines: doubly-ionised oxygen inside, sulphur and hydrogen filaments outside
  scene("supernova", 14, { density: 1, colors: ["#ff4a22", "#36c9d6", "#a9c6ff"] }, `
void main(){float t=uTime;vec2 p=view(),m=ptr();vec3 o=vec3(0.,0.,3.1),d=normalize(vec3(p,-1.35));mat2 A=rot(t*.035+m.x*.5),B=rot(.3+m.y*.4);
vec3 bg=stars(d,1.)*.9;o.yz=B*o.yz;d.yz=B*d.yz;o.xz=A*o.xz;d.xz=A*d.xz;float dz=h21(gl_FragCoord.xy+fract(uTime));
vec2 s=sph(o,d,1.32);vec3 c=vec3(0.);float Tr=1.;if(s.x<1e8){float ds=(s.y-s.x)/54.;for(int i=0;i<54;i++){vec3 q=o+d*(s.x+ds*(float(i)+dz));q.y*=1.14;float r=length(q);if(r>1.30)continue;vec3 n=q/max(r,.001);
float lump=(fbm(n*2.2+3.,3)-.5)*.42;float R=.80+lump;float x=r-R;vec3 w=q*2.1+n*.4;
float f=ridge(w+vec3(0.,0.,t*.012),5);float fil=pow(smoothstep(.46,.88,f),1.8);
float shell=exp(-x*x*46.),in1=exp(-pow(r-R*.80,2.)*30.),core=exp(-r*r*7.);
float ha=pow(fil,1.7)*shell*9.5,o3=(fil*1.1+.02*f)*in1*2.9,sy=core*(.25+1.3*fbm(q*4.+t*.03,4))*.42;
c+=Tr*ds*u_density*(uC0*ha+uC1*o3+uC2*sy*.55);Tr*=exp(-ds*u_density*(fil*shell*3.+.12));}}
c+=bg*Tr;vec3 z=normalize(-o);float b=length(cross(z,d));c+=vec3(.75,.88,1.)*.00004/(b*b+.00002)*(.75+.25*sin(t*8.));
fragColor=vec4(tone(c*.95*uExp),1.);}`);

  // pulsar — a neutron star's dipole field and its two lighthouse beams
  scene("pulsar", 3.6, { spin: 1, tilt: 0.62 }, `
void main(){float t=uTime;vec2 p=view(),m=ptr();vec3 o=vec3(0.,.0,4.2),d=normalize(vec3(p,-1.5));mat2 V=rot(.26+m.y*.4),W=rot(m.x*.5);o.yz=V*o.yz;d.yz=V*d.yz;o.xz=W*o.xz;d.xz=W*d.xz;
vec3 bg=stars(d,.8)*.6;float ph=t*.9*u_spin;vec3 ax=vec3(sin(u_tilt)*cos(ph),cos(u_tilt),sin(u_tilt)*sin(ph));
vec3 e1=normalize(cross(ax,vec3(.01,1.,.02))),e2=cross(ax,e1);float dz=h21(gl_FragCoord.xy+fract(uTime));vec3 c=vec3(0.);
vec2 st=sph(o,d,.085);float end=st.x<1e8?st.x:8.2;float a0=.6,ds=(8.2-a0)/110.;
for(int i=0;i<110;i++){float s=a0+ds*(float(i)+dz);if(s>end)break;vec3 q=o+d*s;float r=length(q);float mu=dot(q,ax)/r;float s2=max(1.-mu*mu,1e-4);
float cone=exp(-s2/(.0042+.0009/r))*(1./(.10+r*.75));float kn=.65+.7*n3(vec3(q*3.5-ax*sign(mu)*t*3.2));
c+=ds*cone*kn*mix(vec3(.55,.75,1.),vec3(.25,.38,.95),smoothstep(.2,3.,r))*2.0*exp(-r*.32);
float L=r/s2;if(L<2.7&&r>.09){float az=atan(dot(q,e2),dot(q,e1));float li=0.;for(int k=0;k<4;k++){float L0=.36+float(k)*float(k)*.22+float(k)*.10;float dl=(L-L0)*s2;float n=8.;float da=abs(fract(az/(2.*PI)*n+float(k)*.5)-.5)/n*2.*PI*sqrt(s2)*r;
li+=exp(-(dl*dl+da*da)*1500.)/(1.+float(k)*.5);}
c+=ds*li*vec3(.95,.62,.40)*1.7*exp(-r*.9);c+=ds*.008*exp(-pow(L-1.,2.)*1.4)*vec3(.35,.45,.9)*exp(-r*.9);}}
if(st.x<1e8){vec3 n=normalize(o+d*st.x);float hot=smoothstep(.90,.985,abs(dot(n,ax)));c+=mix(vec3(.55,.70,1.),vec3(1.),hot)*(1.2+3.*hot)*(.4+.6*max(dot(n,-d),0.));}
float b=length(cross(normalize(-o),d));c+=vec3(.55,.72,1.)*(.0009/(b*b+.0016)+.022*exp(-b*6.));
float look=pow(max(abs(dot(normalize(o),ax)),0.),60.);c+=vec3(.8,.9,1.)*look*.8*exp(-b*3.);fragColor=vec4(tone((c+bg)*uExp),1.);}`);

  // comets — one comet, properly: a straight ion tail and a curved dust tail with striae
  scene("comets", 20, { tail: 1, colors: ["#5aa8ff", "#ffd9a6"] }, `
void main(){float t=uTime;vec2 p=view(),m=ptr();vec3 rd=normalize(vec3(p*.7+vec2(t*.003,0.),-1.));vec3 c=stars(rd,1.1)*1.1+vec3(.0035,.0045,.008);
vec2 n=vec2(-.30,-.17)+.02*vec2(sin(t*.09),cos(t*.07))+m*.04;vec2 q=rot(.47)*(p-n);float x=q.x,y=q.y,r=length(q);
float X=max(x,0.);float w=.006+X*.075;float wob=(n3(vec3(X*5.-t*.55,1.,t*.05))-.5)*.05*X*2.;float yi=y-wob;
float ray=0.;for(int i=0;i<7;i++){float f=float(i);float sl=(h11(f+4.)-.5)*.15;float yy=yi-sl*X-(n3(vec3(X*9.-t*.9,f*7.,2.))-.5)*.022*X*3.;ray+=exp(-abs(yy)/(.0018+X*.007))*(.35+h11(f*3.3))*(.45+.9*n3(vec3(X*13.-t*1.3,f*11.,5.)));}
float ion=(ray*.30+.28*exp(-yi*yi/(w*w)))*exp(-X*1.75/u_tail)*smoothstep(-.012,.02,x);c+=uC0*ion*1.35;
float cy=-.52*X*X-.05*X;float dy=y-cy;float dw=.012+X*.20;float up=dy/dw;float du=exp(-X*2.0/u_tail)*smoothstep(-.02,.05,x)*exp(-max(up,0.)*max(up,0.)*7.-min(up,0.)*min(up,0.)*1.5);
float sa=up*2.6+X*5.5;float str=.60+.75*pow(fbm(vec3(sa*2.2,X*.9,3.),4),1.5)*1.5*smoothstep(.05,.5,X);c+=uC1*du*str*.52;
float coma=.0011/(r*r+.0009)+.40*exp(-r*22.)+.045*exp(-r*7.);float jet=1.+.25*sin(atan(q.y,q.x)*3.+t*.7+r*60.)*exp(-r*30.);c+=mix(vec3(.62,1.,.80),vec3(1.),exp(-r*30.))*coma*jet*.85;
c+=vec3(1.)*1.6*exp(-r*r*90000.);fragColor=vec4(tone(c*uExp),1.);}`);

  // wormhole — geodesics through an Ellis throat; the disc in the middle is another sky
  scene("wormhole", 16, { throat: 1 }, `
vec3 skyB(vec3 d,float t){vec3 q=d.zxy;vec3 c=milky(normalize(q+vec3(.2,.1,0.)),1.4/unit()).zyx*vec3(2.9,1.35,.75)*1.7;
float n=fbm(d*1.7+3.,5);c+=vec3(1.,.40,.17)*pow(n,6.)*.9+vec3(.03,.10,.15)*pow(1.-n,3.)*.35;
vec3 s=normalize(vec3(.62,.34,-.60));float b=length(d-s);if(dot(d,s)>0.)c+=vec3(1.,.80,.55)*(7.*smoothstep(.040,.036,b)+.0032/(b*b+.003)+.10*exp(-b*4.));return c;}
void main(){float t=uTime;vec2 p=view(),m=ptr();float ang=t*.05+m.x*.7,el=.16*sin(t*.037)+m.y*.45;
float l=3.1+.35*sin(t*.06),rho=u_throat;vec3 d=normalize(vec3(p*.92,-1.));
vec3 er=vec3(0.,0.,1.);float cr=d.z;vec3 tv=d-er*cr;float sr=length(tv);tv/=max(sr,1e-5);float r0=sqrt(rho*rho+l*l);float b=r0*sr;float L=l,v=cr,ph=0.;
for(int i=0;i<150;i++){float R2=rho*rho+L*L;float h=.045+.05*abs(L);v+=h*b*b*L/(R2*R2);L+=h*v;ph+=h*b/(rho*rho+L*L);if(abs(L)>60.)break;}
float sd=sign(L);float R=sqrt(rho*rho+L*L);vec3 e=er*cos(ph)+tv*sin(ph),et=-er*sin(ph)+tv*cos(ph);vec3 dir=normalize(e*abs(v)+et*b/R);
mat2 Q=rot(ang),E=rot(el);dir.yz=E*dir.yz;dir.xz=Q*dir.xz;vec3 c;if(sd>0.)c=milky(dir,1.4/unit())*1.25;else{dir.x=-dir.x;c=skyB(dir,t);}
float crit=abs(b-rho)/rho;c+=vec3(.75,.85,1.)*.05*exp(-crit*40.);fragColor=vec4(tone(c*uExp),1.);}`);

  // inspiral — two compact masses ringing spacetime, drawn as a surface that carries the wave outward
  scene("inspiral", 11, { amplitude: 1, colors: ["#e9e4d8", "#d8864a"] }, `
float P(float t){float T=mod(t,40.);return 1.25*T+.018*T*T;}
float W(vec2 q,float t){float r=length(q)+.02;float a=atan(q.y,q.x);float td=t-r*1.55;float f=1.25+.036*mod(max(td,0.),40.);
return u_amplitude*.115*cos(2.*a-2.*P(td))*smoothstep(.25,1.1,r)/(.55+.55*r)*(.75+.2*f);}
float H(vec2 q,float t,vec2 m1){float a=dot(q-m1,q-m1),b=dot(q+m1,q+m1);return W(q,t)-.085/sqrt(a+.035)-.085/sqrt(b+.035);}
void main(){float t=uTime+6.;vec2 p=view(),m=ptr();float T=mod(t,40.);float sep=mix(.46,.20,T/40.);float ph=P(t);vec2 m1=sep*vec2(cos(ph),sin(ph));
vec3 o=vec3(0.,1.95+m.y*.8,4.3);float ya=.35+m.x*.5+t*.012;vec3 f=normalize(vec3(0.,-.22,0.)-o),rt=normalize(cross(f,vec3(0.,1.,0.))),up=cross(rt,f);vec3 d=normalize(f*1.55+rt*p.x+up*p.y);o.xz=rot(ya)*o.xz;d.xz=rot(ya)*d.xz;
vec3 c=vec3(.006,.0065,.008);float s=(.25-o.y)/d.y;if(d.y<0.){float hs=s,hit=0.;for(int i=0;i<80;i++){vec3 q=o+d*hs;float g=q.y-H(q.xz,t,m1);if(g<.0015*hs){hit=1.;break;}hs+=g*.62;if(hs>14.)break;}
if(hit>.5){vec3 q=o+d*hs;vec2 e=vec2(.004*hs,0.);float h0=H(q.xz,t,m1);vec3 n=normalize(vec3(h0-H(q.xz+e.xy,t,m1),e.x,h0-H(q.xz+e.yx,t,m1)));float r=length(q.xz);
vec2 gd=q.xz*6.;vec2 fw=fwidth(gd)+1e-4;vec2 g=abs(fract(gd-.5)-.5)/fw;float ln=1.-min(min(g.x,g.y),1.);ln*=smoothstep(.55,.18,max(fw.x,fw.y));
float cr=smoothstep(-.02,.07,W(q.xz,t));vec3 L=normalize(vec3(-.5,.75,-.45));float df=max(dot(n,L),0.),sp=pow(max(dot(reflect(d,n),L),0.),42.);float fr=pow(1.-max(dot(n,-d),0.),4.);
vec3 k=vec3(.010,.0105,.013)+uC0*.050*df*df+uC0*.30*sp+vec3(.10,.12,.16)*fr*.35;k+=mix(uC0*.16,uC1*1.0,cr*exp(-r*.32))*ln*.75;
float w1=length(q.xz-m1),w2=length(q.xz+m1);k+=uC1*(.022/(w1*w1+.05)+.022/(w2*w2+.05))*.32;c=mix(c,k,exp(-pow(r/4.4,4.)));}
for(int i=0;i<2;i++){vec2 mm=i==0?m1:-m1;vec3 C=vec3(mm.x,H(mm,t,m1)+.33,mm.y);vec2 k=sph(o-C,d,.085);if(k.x<hs){vec3 n=normalize(o+d*k.x-C);float fr=pow(1.-max(dot(n,-d),0.),3.);c=vec3(.004)+mix(uC1,uC0,.5)*fr*1.1+vec3(1.)*pow(max(dot(reflect(d,n),normalize(vec3(-.5,.75,-.45))),0.),70.)*1.4;hs=k.x;}
float bb1=length(cross(C-o,d));if(dot(C-o,d)>0.)c+=uC1*.0011/(bb1*bb1+.012)*.6;}}
fragColor=vec4(tone(c*1.35*uExp),1.);}`);

  function fade(host, alpha) {
    var c = host.ctx;
    if (host.opts.trail === false || alpha <= 0) {
      c.clearRect(0, 0, host.width, host.height);
    } else {
      c.fillStyle = rgba(hexToRgb(host.opts.background || "#05060f"), alpha);
      c.fillRect(0, 0, host.width, host.height);
    }
  }

  // Helper: paint an opaque background once per frame
  function clearBG(h) {
    var c = h.ctx;
    c.clearRect(0, 0, h.width, h.height);
    c.fillStyle = rgba(hexToRgb(h.opts.background || "#05060f"), 1);
    c.fillRect(0, 0, h.width, h.height);
  }

  // 58. Oscilloscope — morphing Lissajous curves on a phosphor screen
  registerAnimation("oscilloscope", {
    defaults: { speed: 1, colors: ["#22d3ee", "#7cffb0"], background: "#03060a" },
    setup: function (h) {
      var cx, cy, ax, ay, pal, phase;
      function build() { cx = h.width / 2; cy = h.height / 2; ax = h.width * 0.36; ay = h.height * 0.36; pal = paletteOf(h.opts, ["#22d3ee", "#7cffb0"]); phase = 0; }
      build();
      return {
        resize: build,
        draw: function (t, dt) {
          fade(h, 0.08); var c = h.ctx; c.globalCompositeOperation = "lighter"; phase += dt * 0.2 * h.opts.speed;
          var faN = 2 + Math.sin(t * 0.05) * 1.5, fbN = 3 + Math.cos(t * 0.037) * 1.5, col = mixRgb(pal[0], pal[1] || pal[0], 0.5 + 0.5 * Math.sin(t * 0.3));
          c.strokeStyle = rgba(col, 0.9); c.lineWidth = 1.6; c.beginPath();
          var N = 240;
          for (var i = 0; i <= N; i++) { var th = (i / N) * TAU(), x = cx + Math.sin(faN * th + phase) * ax, y = cy + Math.sin(fbN * th) * ay; if (i === 0) c.moveTo(x, y); else c.lineTo(x, y); }
          c.stroke();
          var hth = (t * 1.5 * h.opts.speed) % TAU(), hx = cx + Math.sin(faN * hth + phase) * ax, hy = cy + Math.sin(fbN * hth) * ay;
          var g = c.createRadialGradient(hx, hy, 0, hx, hy, 10); g.addColorStop(0, rgba(pal[1] || pal[0], 1)); g.addColorStop(1, "rgba(0,0,0,0)");
          c.fillStyle = g; c.beginPath(); c.arc(hx, hy, 10, 0, TAU()); c.fill();
          c.globalCompositeOperation = "source-over";
        },
      };
    },
  });

  /* ============================================================
   * Relativity & gravitation (61–65)
   *
   * Everything in this block is computed rather than stylised: the Einstein
   * ring lands where the lens equation puts it, the bright side of the disk is
   * bright because the Doppler factor says so, and the cluster stays bound
   * because the integrator is symplectic.
   * ========================================================== */

  /* ============================================================
   * WebGL2 tier — volumetric & raymarched depth (66–70)
   *
   * Everything below marches a ray through a participating medium and
   * integrates radiance with Beer–Lambert transmittance. The depth cues are
   * physical rather than painted: occlusion, self-shadowing, phase-function
   * anisotropy and parallax through the volume as the camera drifts.
   * ========================================================== */

  /* Local aliases so a sibling snippet redefining a shared helper cannot
   * change what these five shaders were written against. */
  function bvC3(hex) { var c = hexToRgb(hex); return [c.r / 255, c.g / 255, c.b / 255]; }
  function bvPal(o, i, fb) {
    var cs = o && o.colors && o.colors.length ? o.colors : null;
    return bvC3((cs && cs[i]) || fb);
  }
  function bvNum(v, fb, lo, hi) {
    var n = typeof v === "number" && isFinite(v) ? v : fb;
    return clamp(n, lo, hi);
  }

  /* Shared GLSL: hashes, value noise, FBM, rotation, Henyey–Greenstein,
   * ray/sphere, ACES-ish tonemap, dither and a cheap starfield. */
  var BV_LIB = [
    "float bvH1(vec3 p){",
    "  p = fract(p * 0.1031);",
    "  p += dot(p, p.zyx + 31.32);",
    "  return fract((p.x + p.y) * p.z);",
    "}",
    "vec3 bvH3(vec3 p){",
    "  p = fract(p * vec3(0.1031, 0.1030, 0.0973));",
    "  p += dot(p, p.yxz + 33.33);",
    "  return fract((p.xxy + p.yxx) * p.zyx);",
    "}",
    "float bvN(vec3 x){",
    "  vec3 i = floor(x); vec3 f = fract(x);",
    "  f = f * f * (3.0 - 2.0 * f);",
    "  return mix(mix(mix(bvH1(i), bvH1(i + vec3(1.0, 0.0, 0.0)), f.x),",
    "                 mix(bvH1(i + vec3(0.0, 1.0, 0.0)), bvH1(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),",
    "             mix(mix(bvH1(i + vec3(0.0, 0.0, 1.0)), bvH1(i + vec3(1.0, 0.0, 1.0)), f.x),",
    "                 mix(bvH1(i + vec3(0.0, 1.0, 1.0)), bvH1(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);",
    "}",
    /* GLSL matrices are column-major, so the columns here give the standard
     * counter-clockwise rotation — worth stating, because getting it backwards
     * silently mirrors every camera in the file. */
    "mat2 bvRot(float a){ float s = sin(a); float c = cos(a); return mat2(c, s, -s, c); }",
    "float bvFbm4(vec3 p){",
    "  float a = 0.5; float s = 0.0;",
    "  for (int i = 0; i < 4; i++) {",
    "    s += a * bvN(p);",
    "    p.xy = bvRot(1.09) * p.xy;",
    "    p = p * 2.04 + vec3(1.7, 9.2, 4.3);",
    "    a *= 0.53;",
    "  }",
    "  return s * 1.03;",
    "}",
    "float bvFbm3(vec3 p){",
    "  float s = 0.5 * bvN(p);",
    "  p.xy = bvRot(1.09) * p.xy; p = p * 2.04 + vec3(1.7, 9.2, 4.3);",
    "  s += 0.27 * bvN(p);",
    "  p.xy = bvRot(1.09) * p.xy; p = p * 2.04 + vec3(1.7, 9.2, 4.3);",
    "  s += 0.15 * bvN(p);",
    "  return s * 1.09;",
    "}",
    "float bvFbm2(vec3 p){",
    "  float s = 0.5 * bvN(p);",
    "  p.xy = bvRot(1.09) * p.xy;",
    "  s += 0.28 * bvN(p * 2.04 + vec3(1.7, 9.2, 4.3));",
    "  return s * 1.28;",
    "}",
    /* Normalised Henyey–Greenstein: 1.0 at g = 0, so `anisotropy` reads as a
     * pure forward/back bias instead of also changing overall brightness. */
    "float bvHG(float c, float g){",
    "  float g2 = g * g;",
    "  return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5);",
    "}",
    "vec2 bvSph(vec3 ro, vec3 rd, float ra){",
    "  float b = dot(ro, rd);",
    "  float k = dot(ro, ro) - ra * ra;",
    "  float h = b * b - k;",
    "  if (h < 0.0) return vec2(1.0, -1.0);",
    "  h = sqrt(h);",
    "  return vec2(-b - h, -b + h);",
    "}",
    "vec3 bvTone(vec3 x){",
    "  x = max(x, vec3(0.0));",
    "  x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);",
    "  return pow(clamp(x, 0.0, 1.0), vec3(0.90));",
    "}",
    "float bvDith(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }",
    "vec2 bvUV(){ return (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y) * 2.0; }",
    "vec2 bvMUV(){ return (uMouse.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y) * 2.0; }",
    "float bvStars(vec3 rd, float amt){",
    "  vec3 p = rd * 170.0;",
    "  vec3 i = floor(p); vec3 f = fract(p) - 0.5;",
    "  vec3 o = bvH3(i) - 0.5;",
    "  float d = length(f - o * 0.72);",
    "  float m = bvH1(i + 7.31);",
    "  float br = smoothstep(0.93 - 0.10 * amt, 1.0, m);",
    "  return br * exp(-d * d * 240.0) * (0.35 + 0.65 * m);",
    "}",
  ].join("\n");

  // 66. Volumetric nebula — raymarched emissive/absorptive gas, Beer–Lambert
  //     transmittance, Henyey–Greenstein forward scattering off an embedded star
  registerShader("volumetricNebula", {
    defaults: {
      speed: 1, density: 1, absorption: 1, anisotropy: 0.6, interactive: true,
      colors: ["#ff4f96", "#31c9f5", "#ffe6c2"], background: "#03030c",
    },
    staticTime: 14,
    uniforms: function (o) {
      return {
        uSpeed: bvNum(o.speed, 1, 0, 6),
        uDensity: bvNum(o.density, 1, 0.05, 4),
        uAbsorb: bvNum(o.absorption, 1, 0.05, 5) * 2.9,
        uAniso: bvNum(o.anisotropy, 0.6, -0.9, 0.9),
        uColA: bvPal(o, 0, "#ff4f96"),
        uColB: bvPal(o, 1, "#31c9f5"),
        uLight: bvPal(o, 2, "#ffe6c2"),
        uBg: bvC3(o.background || "#03030c"),
      };
    },
    fragment: [
      BV_LIB,
      /* Cloud envelope: a tilted, squashed ellipsoid so the gas has an outline
       * instead of filling the frame like fog. */
      "float bvShape(vec3 p){",
      "  vec3 q = p;",
      "  q.xz = bvRot(0.62) * q.xz;",
      "  q.xy = bvRot(-0.22) * q.xy;",
      "  float r = length(q * vec3(0.52, 1.12, 0.78));",
      "  return smoothstep(1.55, 0.10, r);",
      "}",
      /* A free sinusoidal domain warp — pulls the FBM into filaments and sheets
       * without paying for a second noise field. */
      "vec3 bvWarp(vec3 p, float t){",
      "  return p + 0.30 * vec3(sin(p.y * 2.05 + t * 0.21),",
      "                         sin(p.z * 1.71 - t * 0.17),",
      "                         sin(p.x * 2.37 + t * 0.13));",
      "}",
      /* pow() on the thresholded field sharpens the density histogram, so the
       * cloud gets dense cores and genuinely empty voids instead of even haze —
       * contrast without paying for a second noise lookup. */
      "float bvCurve(float f, float sh){",
      "  return pow(max(f - 0.505, 0.0) * 4.6, 1.6) * sh;",
      "}",
      "float bvDens(vec3 p, float t){",
      "  return bvCurve(bvFbm4(bvWarp(p, t) * 1.18 + vec3(0.0, -t * 0.035, t * 0.02)), bvShape(p));",
      "}",
      "float bvDensLo(vec3 p, float t){",
      "  return bvCurve(bvFbm2(bvWarp(p, t) * 1.18 + vec3(0.0, -t * 0.035, t * 0.02)), bvShape(p));",
      "}",
      "void main(){",
      "  vec2 uv = bvUV();",
      "  float t = uTime * uSpeed;",
      "  float dth = bvDith(gl_FragCoord.xy);",
      /* Camera orbits the cloud: the parallax between near and far gas is the
       * whole point of marching rather than compositing sprites. */
      "  float ca = t * 0.042;",
      "  vec3 ro = vec3(0.0, 0.12 * sin(t * 0.06), -3.05);",
      "  vec3 rd = normalize(vec3(uv * 0.58, 1.28));",
      "  ro.xz = bvRot(ca) * ro.xz;",
      "  rd.xz = bvRot(ca) * rd.xz;",
      "  float tl = 0.09 * sin(t * 0.05);",
      "  ro.yz = bvRot(tl) * ro.yz;",
      "  rd.yz = bvRot(tl) * rd.yz;",
      "  vec3 L = vec3(0.55 * sin(t * 0.11), 0.24 * sin(t * 0.083), 0.40 * cos(t * 0.11));",
      "  if (uMouse.z > 0.5) {",
      "    vec2 m = bvMUV();",
      "    L = mix(L, vec3(m.x * 1.05, m.y * 0.90, 0.10), 0.85);",
      "  }",
      "  vec3 col = vec3(0.0);",
      "  float T = 1.0;",
      "  vec2 hit = bvSph(ro, rd, 2.05);",
      "  if (hit.y > hit.x && hit.y > 0.0) {",
      "    float t0 = max(hit.x, 0.0);",
      "    float ds = (hit.y - t0) / 40.0;",
      "    float tt = t0 + ds * dth;",
      "    for (int i = 0; i < 40; i++) {",
      "      if (T < 0.010) break;",
      "      vec3 p = ro + rd * tt;",
      "      float d = bvDens(p, t) * uDensity;",
      "      vec3 pl = L - p;",
      "      float dl = max(length(pl), 1e-4);",
      "      if (d > 0.004) {",
      "        vec3 ld = pl / dl;",
      /* Shadow ray: three short taps toward the embedded star. This is what
       * gives lit rims on thin gas and unlit cores behind dense gas. */
      "        vec3 sp = p; float sh = 0.0;",
      "        for (int j = 0; j < 3; j++) { sp += ld * 0.26; sh += bvDensLo(sp, t) * uDensity; }",
      "        float shT = exp(-sh * 0.26 * uAbsorb * 1.5);",
      "        float ph = bvHG(dot(rd, ld), uAniso);",
      "        float fall = 1.9 / (0.16 + dl * dl);",
      /* Thin gas takes the cool line colour, compressed gas the hot one; the
       * hottest cores add their own emission on top. */
      "        vec3 alb = mix(uColB, uColA, smoothstep(0.05, 0.75, d));",
      "        vec3 S = alb * uLight * shT * ph * fall * 2.30",
      "               + uColB * 0.055",
      "               + uColA * 0.30 * smoothstep(0.45, 1.6, d);",
      /* Beer–Lambert: emission is weighted by transmittance accumulated so far,
       * then transmittance decays by exp(-sigma * ds). */
      "        col += T * S * d * ds;",
      "        T *= exp(-d * ds * uAbsorb);",
      "      }",
      "      col += T * uLight * (0.0065 / (0.0022 + dl * dl * dl)) * ds * 1.4;",
      "      tt += ds;",
      "    }",
      "  }",
      "  vec3 bg = uBg;",
      "  bg += vec3(bvStars(rd, 0.6)) * vec3(0.92, 0.95, 1.0) * 1.7;",
      "  bg += vec3(bvStars(rd * 2.4 + 11.0, 0.3)) * vec3(0.7, 0.8, 1.0) * 0.8;",
      "  bg += mix(uColB, uColA, 0.4) * 0.030 * (1.0 - 0.45 * length(uv));",
      "  col += T * bg;",
      "  col = bvTone(col * 1.30);",
      "  col += (dth - 0.5) / 200.0;",
      "  fragColor = vec4(col, 1.0);",
      "}",
    ].join("\n"),
  });

  // 69. Dust lanes — self-shadowing interstellar dust silhouetted against a
  //     glowing star field, with wavelength-dependent extinction (reddening)
  registerShader("dustLanes", {
    defaults: {
      speed: 1, density: 1, shadowSteps: 4, extinction: 1, interactive: true,
      colors: ["#ffd6a5", "#8ec5ff"], background: "#04050e",
    },
    staticTime: 12,
    uniforms: function (o) {
      return {
        uSpeed: bvNum(o.speed, 1, 0, 6),
        uDensity: bvNum(o.density, 1, 0.05, 4),
        uShadow: Math.round(bvNum(o.shadowSteps, 4, 0, 6)),
        uExt: bvNum(o.extinction, 1, 0.1, 4) * 2.45,
        uWarm: bvPal(o, 0, "#ffd6a5"),
        uCool: bvPal(o, 1, "#8ec5ff"),
        uBg: bvC3(o.background || "#04050e"),
      };
    },
    fragment: [
      BV_LIB,
      /* Two components: thresholded clumps for the body of the cloud and a
       * sharpened ridge for the thin filaments that thread through it. Taking
       * the ridge alone would fill the frame, because ridged noise peaks at the
       * *most common* value of the underlying field. */
      "float bvShapeD(vec3 p, float f){",
      "  float body = smoothstep(0.505, 0.700, f);",
      "  float fil = pow(1.0 - abs(f * 2.0 - 1.0), 6.0);",
      "  float y = p.y + 0.62 * sin(p.x * 0.42 + 0.7) + 0.22 * sin(p.z * 0.5);",
      "  float slab = exp(-y * y * 2.6);",
      "  return (body * 1.15 + fil * 0.55) * slab * 2.25;",
      "}",
      "float bvDust(vec3 p, float t){",
      "  vec3 q = p; q.x -= t * 0.17; q.y += t * 0.035;",
      "  return bvShapeD(p, bvFbm4(q * 0.85));",
      "}",
      "float bvDustLo(vec3 p, float t){",
      "  vec3 q = p; q.x -= t * 0.17; q.y += t * 0.035;",
      "  return bvShapeD(p, bvFbm2(q * 0.85));",
      "}",
      /* The luminous field the dust is seen against. Angular coordinates
       * (rd.xy / rd.z) keep the features compact under a narrow field of view
       * while still parallaxing correctly as the camera drifts. */
      "vec3 bvField(vec3 rd){",
      "  vec3 n = normalize(rd);",
      "  vec2 s = n.xy / max(n.z, 0.2);",
      "  vec3 c = uBg;",
      "  float b = (s.y + 0.05 + 0.10 * sin(s.x * 4.2)) * 4.6;",
      "  c += uWarm * exp(-b * b) * 0.55;",
      "  vec2 dc = s - vec2(0.13, -0.02);",
      "  c += uWarm * exp(-dot(dc, dc) * 26.0) * 1.55;",
      "  c += mix(uCool, vec3(1.0), 0.55) * exp(-dot(dc, dc) * 5.0) * 0.20;",
      "  c += vec3(bvStars(n, 0.66)) * 2.4;",
      "  c += vec3(bvStars(n * 2.7 + 9.0, 0.36)) * mix(uCool, vec3(1.0), 0.4) * 1.1;",
      "  return c;",
      "}",
      "void main(){",
      "  vec2 uv = bvUV();",
      "  float t = uTime * uSpeed;",
      "  float dth = bvDith(gl_FragCoord.xy);",
      "  vec3 ro = vec3(0.30 * sin(t * 0.045), 0.08 * sin(t * 0.031), -2.6);",
      "  vec3 rd = normalize(vec3(uv * 0.60, 1.35));",
      "  rd.xz = bvRot(0.16 * sin(t * 0.10)) * rd.xz;",
      "  vec3 L = vec3(-1.05, 0.75, 0.20);",
      "  if (uMouse.z > 0.5) { vec2 m = bvMUV(); L = vec3(m.x * 1.7, m.y * 1.3, 0.15); }",
      /* Dust scatters cool (small grains favour blue) and transmits warm, so the
       * background reddens through a lane exactly as it does across a real
       * molecular cloud. One extinction coefficient per channel is all it takes. */
      "  vec3 extTint = vec3(0.52, 0.82, 1.42);",
      "  vec3 T = vec3(1.0);",
      "  vec3 col = vec3(0.0);",
      "  float ds = 0.115;",
      "  float tt = 0.55 + ds * dth;",
      "  for (int i = 0; i < 42; i++) {",
      "    if (T.r < 0.008) break;",
      "    vec3 p = ro + rd * tt;",
      "    float d = bvDust(p, t) * uDensity;",
      "    if (d > 0.004) {",
      "      vec3 pl = L - p;",
      "      float dl = max(length(pl), 1e-4);",
      "      vec3 ld = pl / dl;",
      /* Self-shadowing: a handful of short steps toward the light. Without this
       * the dust is a flat stencil; with it, it has volume. */
      "      float sh = 0.0;",
      "      vec3 sp = p;",
      "      for (int j = 0; j < 6; j++) {",
      "        if (float(j) >= uShadow) break;",
      "        sp += ld * 0.22;",
      "        sh += bvDustLo(sp, t) * uDensity;",
      "      }",
      "      float shT = exp(-sh * 0.22 * uExt * 0.9);",
      "      float ph = bvHG(dot(rd, ld), 0.42);",
      "      float fall = 2.2 / (0.45 + dl * dl);",
      "      vec3 scat = uCool * shT * ph * fall * 0.52 + uWarm * 0.05;",
      "      col += T * scat * d * ds;",
      "      T *= exp(-d * ds * uExt * extTint);",
      "    }",
      "    tt += ds;",
      "  }",
      "  col += T * bvField(rd);",
      "  col = bvTone(col * 1.32);",
      "  col += (dth - 0.5) / 200.0;",
      "  fragColor = vec4(col, 1.0);",
      "}",
    ].join("\n"),
  });

  /* ============================================================
   * Instruments — real astronomical readouts, made live.
   * Shared chrome helpers are prefixed `ins` so they cannot collide
   * with the core utilities or with any other snippet spliced in.
   * ========================================================== */

  /* ============================================================
   * 76–80 · Pointer-driven & generative — the user shapes what happens.
   *
   * Every animation in this pack is designed idle-first: the pointer starts
   * outside the surface and may never arrive, so each one has to be a finished
   * composition on its own and treat the pointer as an amplifier. The whole
   * pack lives in an IIFE so its private helpers can never collide with a
   * neighbouring pack that happens to pick the same helper name.
   * ========================================================== */
  (function () {
    function vec3of(hex) { var c = hexToRgb(hex); return [c.r / 255, c.g / 255, c.b / 255]; }

    function smoothstep01(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
    /* Frame-rate independent exponential approach. */
    function approach(dt, rate) { return 1 - Math.exp(-dt * rate); }
    var WHITE = { r: 255, g: 255, b: 255 };

    /* ----------------------------------------------------------
     * 79. Star forge — sweep up dust and watch a star system condense
     * -------------------------------------------------------- */
    registerAnimation("starForge", {
      defaults: {
        maxSystems: 4, formation: 1, speed: 1,
        colors: ["#fde68a", "#22d3ee", "#a78bfa", "#fb7185"],
        background: "#03040c", interactive: true,
      },
      setup: function (h) {
        var sys = [], dust = [], bgStars = [], pal, first = true;
        var charge = 0, pmx = 0, pmy = 0, hadP = false, nextSeed = 5, unit = 1;

        var SPEC = [
          { c: { r: 255, g: 142, b: 92 }, s: 0.70 },
          { c: { r: 255, g: 194, b: 116 }, s: 0.86 },
          { c: { r: 255, g: 240, b: 206 }, s: 1.0 },
          { c: { r: 210, g: 228, b: 255 }, s: 1.22 },
          { c: { r: 172, g: 204, b: 255 }, s: 1.42 },
        ];
        function planetCol(f) {
          if (f < 0.30) return mixRgb({ r: 182, g: 140, b: 108 }, { r: 228, g: 176, b: 118 }, Math.random());
          if (f < 0.58) return mixRgb({ r: 104, g: 170, b: 150 }, { r: 118, g: 184, b: 228 }, Math.random());
          return mixRgb({ r: 148, g: 200, b: 234 }, { r: 208, g: 226, b: 248 }, Math.random());
        }

        function mkSystem(x, y, age) {
          var sc = rand(0.60, 1.0) * Math.min(h.width, h.height) * 0.30;
          var s = {
            x: x, y: y, age: age, life: rand(20, 32),
            disk: sc, incl: rand(0.18, 0.60), rot: Math.random() * Math.PI,
            spin: Math.random() < 0.5 ? 1 : -1,
            star: SPEC[(Math.random() * SPEC.length) | 0], motes: [], planets: [],
            vx: rand(-3, 3), vy: rand(-2.2, 2.2),
          };
          var i;
          for (i = 0; i < 78; i++) {
            var rt = sc * rand(0.26, 1.14);
            s.motes.push({
              a: Math.random() * TAU(), r0: sc * rand(1.7, 3.6), rt: rt,
              w: s.spin * (0.95 / Math.pow(rt / sc, 1.5)) * rand(0.85, 1.15),
              br: rand(0.3, 1.05),
            });
          }
          var np = 3 + ((Math.random() * 4) | 0);
          var base = sc * rand(0.26, 0.34);
          for (i = 0; i < np; i++) {
            var pr = base * Math.pow(rand(1.45, 1.72), i);
            if (pr > sc * 1.18) break;
            var f = pr / (sc * 1.18);
            s.planets.push({
              r: pr, a: Math.random() * TAU(),
              w: s.spin * (1.05 / Math.pow(pr / sc, 1.5)) * 0.55,
              sz: (1.0 + Math.random() * 2.0) * (0.5 + f) * unit,
              col: planetCol(f), ring: f > 0.5 && Math.random() < 0.42,
              born: 2.6 + i * 0.46,
            });
          }
          return s;
        }

        function farSpot() {
          var bx = 0, by = 0, best = -1;
          for (var k = 0; k < 14; k++) {
            var x = rand(h.width * 0.15, h.width * 0.85), y = rand(h.height * 0.18, h.height * 0.82);
            var d = 1e9;
            for (var i = 0; i < sys.length; i++) {
              var dx = x - sys[i].x, dy = y - sys[i].y;
              d = Math.min(d, dx * dx + dy * dy);
            }
            if (d > best) { best = d; bx = x; by = y; }
          }
          return { x: bx, y: by };
        }

        function build() {
          pal = paletteOf(h.opts, ["#fde68a", "#22d3ee", "#a78bfa", "#fb7185"]);
          unit = Math.min(h.width, h.height) / 300;
          bgStars = [];
          var ns = Math.round((h.width * h.height) / 3600);
          for (var i = 0; i < ns; i++) {
            bgStars.push({ x: Math.random() * h.width, y: Math.random() * h.height, r: rand(0.25, 1.0), a: rand(0.07, 0.44) });
          }
          dust = [];
          var nd = Math.max(110, Math.round((h.width * h.height) / 1800));
          for (i = 0; i < nd; i++) {
            dust.push({
              x: Math.random() * h.width, y: Math.random() * h.height,
              vx: rand(-5, 5), vy: rand(-4, 4), r: rand(0.35, 1.2),
            });
          }
          // three systems staggered across the lifecycle, so the very first
          // frame shows the whole story: a cloud, a disk and a finished system
          sys = [];
          sys.push(mkSystem(h.width * 0.24, h.height * 0.38, 9.5));
          sys.push(mkSystem(h.width * 0.62, h.height * 0.62, 3.5));
          sys.push(mkSystem(h.width * 0.85, h.height * 0.26, 0.6));
          charge = 0; nextSeed = rand(7, 12); first = true;
        }
        build();

        return {
          resize: build,
          draw: function (t, dt) {
            var c = h.ctx, i, j, s;
            var sdt = Math.min(dt, 0.045) * (h.opts.speed || 1);
            var form = h.opts.formation == null ? 1 : h.opts.formation;
            if (first) { clearBG(h); first = false; } else { fade(h, 0.30); }

            c.globalCompositeOperation = "lighter";
            for (i = 0; i < bgStars.length; i++) {
              var b = bgStars[i];
              c.fillStyle = rgba({ r: 202, g: 218, b: 255 }, b.a * (0.7 + 0.3 * Math.sin(t * 0.7 + i)));
              c.fillRect(b.x, b.y, b.r + 0.5, b.r + 0.5);
            }

            // ambient dust — and the pointer vacuuming it up into a new seed
            var act = h.mouse.active, mx = h.mouse.x, my = h.mouse.y;
            if (act && !hadP) { pmx = mx; pmy = my; }
            var pspd = act ? Math.sqrt((mx - pmx) * (mx - pmx) + (my - pmy) * (my - pmy)) / Math.max(sdt, 0.008) : 0;
            hadP = act;
            c.beginPath();
            for (i = 0; i < dust.length; i++) {
              var d = dust[i];
              if (act) {
                var dx = mx - d.x, dy = my - d.y, dd = Math.sqrt(dx * dx + dy * dy) || 1;
                if (dd < 180) {
                  var pull = (1 - dd / 180) * 520;
                  d.vx += (dx / dd) * pull * sdt + (-dy / dd) * pull * 0.55 * sdt;
                  d.vy += (dy / dd) * pull * sdt + (dx / dd) * pull * 0.55 * sdt;
                  if (dd < 12) {
                    charge += 0.055;
                    d.x = Math.random() * h.width; d.y = Math.random() * h.height;
                    d.vx = rand(-5, 5); d.vy = rand(-4, 4);
                  }
                }
              }
              var damp = 1 - Math.min(0.6, sdt * 1.1);
              d.vx *= damp; d.vy *= damp;
              d.x += d.vx * sdt; d.y += d.vy * sdt;
              if (d.x < -6) d.x += h.width + 12; if (d.x > h.width + 6) d.x -= h.width + 12;
              if (d.y < -6) d.y += h.height + 12; if (d.y > h.height + 6) d.y -= h.height + 12;
              c.moveTo(d.x + d.r, d.y); c.arc(d.x, d.y, d.r, 0, TAU());
            }
            c.fillStyle = rgba({ r: 168, g: 186, b: 230 }, 0.3);
            c.fill();

            if (act) {
              charge += sdt * (0.3 + Math.min(1.5, pspd * 0.004));
              if (charge >= 1 && sys.length < (h.opts.maxSystems || 4)) {
                sys.push(mkSystem(mx, my, 0)); charge = 0;
              }
              var cr = 4 + charge * 24;
              var ng = c.createRadialGradient(mx, my, 0, mx, my, cr);
              ng.addColorStop(0, rgba(pal[0], 0.5 + charge * 0.4));
              ng.addColorStop(0.4, rgba(pal[2] || pal[0], 0.18));
              ng.addColorStop(1, "rgba(0,0,0,0)");
              c.fillStyle = ng;
              c.beginPath(); c.arc(mx, my, cr, 0, TAU()); c.fill();
              c.strokeStyle = rgba(pal[0], 0.2 + charge * 0.45); c.lineWidth = 1;
              c.beginPath(); c.arc(mx, my, cr * 0.55 + 3, -Math.PI / 2, -Math.PI / 2 + TAU() * clamp(charge, 0.02, 1)); c.stroke();
              pmx = mx; pmy = my;
            } else if (charge > 0) { charge = Math.max(0, charge - sdt * 0.5); }

            // keep regenerating on its own, whether or not anyone is here
            nextSeed -= sdt;
            if (nextSeed <= 0) {
              nextSeed = rand(7, 13);
              if (sys.length < (h.opts.maxSystems || 4)) { var f = farSpot(); sys.push(mkSystem(f.x, f.y, 0)); }
            }

            for (i = sys.length - 1; i >= 0; i--) {
              s = sys[i];
              s.age += sdt * form;
              s.x += s.vx * sdt; s.y += s.vy * sdt;
              if (s.age > s.life) { sys.splice(i, 1); continue; }

              var A = smoothstep01(s.age / 0.3) * smoothstep01((s.life - s.age) / 4.5);
              var cr2 = Math.cos(s.rot), sr = Math.sin(s.rot);
              var collapse = smoothstep01(s.age / 1.0);
              var ign = clamp((s.age - 1.0) / 0.32, 0, 1);
              var diskA = A * (s.age < 6 ? smoothstep01(s.age / 1.3) : Math.max(0.1, 1 - (s.age - 6) / 6));

              // the disk itself: a real glowing annulus, drawn in disk space
              if (diskA > 0.01 && s.age > 0.55) {
                c.save();
                c.translate(s.x, s.y); c.rotate(s.rot); c.scale(1, s.incl);
                var dr = s.disk * 1.2;
                var dg = c.createRadialGradient(0, 0, s.disk * 0.14, 0, 0, dr);
                dg.addColorStop(0, rgba(mixRgb(s.star.c, pal[1] || pal[0], 0.45), 0.20 * diskA));
                dg.addColorStop(0.42, rgba(mixRgb(pal[2] || pal[0], s.star.c, 0.35), 0.11 * diskA));
                dg.addColorStop(1, "rgba(0,0,0,0)");
                c.fillStyle = dg;
                c.beginPath(); c.arc(0, 0, dr, 0, TAU()); c.fill();
                c.restore();
              }

              // in-falling / orbiting dust, with gaps carved by new planets
              c.beginPath();
              for (j = 0; j < s.motes.length; j++) {
                var m = s.motes[j];
                m.a += m.w * sdt * (h.opts.speed || 1) * (0.5 + collapse);
                var r = lerp(m.r0, m.rt, collapse);
                var gap = 1;
                for (var g = 0; g < s.planets.length; g++) {
                  var pl = s.planets[g];
                  if (s.age > pl.born) {
                    var gw = s.disk * 0.08 * clamp((s.age - pl.born) / 1.4, 0, 1);
                    var ad = Math.abs(r - pl.r);
                    if (ad < gw) gap = Math.min(gap, ad / gw);
                  }
                }
                if (gap < 0.05) continue;
                var ex = Math.cos(m.a) * r, ey = Math.sin(m.a) * r * s.incl;
                var sx = s.x + ex * cr2 - ey * sr, sy = s.y + ex * sr + ey * cr2;
                var rr = m.br * unit * (0.5 + 0.5 * gap);
                c.moveTo(sx + rr, sy); c.arc(sx, sy, rr, 0, TAU());
              }
              c.fillStyle = rgba(mixRgb(pal[1] || pal[0], s.star.c, 0.45), 0.42 * A * (s.age < 6 ? 1 : Math.max(0.12, 1 - (s.age - 6) / 6)));
              c.fill();

              // collapsing envelope before ignition
              if (s.age < 2.0) {
                var er2 = s.disk * lerp(2.7, 0.95, collapse);
                var eg = c.createRadialGradient(s.x, s.y, 0, s.x, s.y, er2);
                eg.addColorStop(0, rgba(pal[2] || pal[0], 0.19 * A * (0.35 + collapse)));
                eg.addColorStop(0.45, rgba(pal[2] || pal[0], 0.055 * A));
                eg.addColorStop(1, "rgba(0,0,0,0)");
                c.fillStyle = eg;
                c.beginPath(); c.arc(s.x, s.y, er2, 0, TAU()); c.fill();
              }

              // ignition: a flash ring and a brief bipolar outflow up the axis
              if (s.age > 1.0 && s.age < 2.6) {
                var fp = (s.age - 1.0) / 1.6, ifp = 1 - fp;
                var fr = s.disk * (0.18 + fp * 2.3);
                c.strokeStyle = rgba({ r: 255, g: 248, b: 230 }, 0.55 * ifp * ifp * A);
                c.lineWidth = 2.6 * ifp + 0.4;
                c.beginPath(); c.ellipse(s.x, s.y, fr, fr * lerp(1, s.incl, 0.5), s.rot, 0, TAU()); c.stroke();
                var jl = s.disk * 1.7 * Math.sin(Math.PI * clamp(fp * 1.15, 0, 1));
                var jx = -sr, jy = cr2;                     // disk normal, on screen
                var jg = c.createLinearGradient(s.x - jx * jl, s.y - jy * jl, s.x + jx * jl, s.y + jy * jl);
                jg.addColorStop(0, "rgba(0,0,0,0)");
                jg.addColorStop(0.5, rgba(pal[1] || pal[0], 0.4 * A * ifp));
                jg.addColorStop(1, "rgba(0,0,0,0)");
                c.strokeStyle = jg; c.lineWidth = 2.4 * unit * ifp + 0.6;
                c.beginPath();
                c.moveTo(s.x - jx * jl, s.y - jy * jl); c.lineTo(s.x + jx * jl, s.y + jy * jl);
                c.stroke();
              }

              // orbit traces + planets
              for (j = 0; j < s.planets.length; j++) {
                var q = s.planets[j];
                if (s.age < q.born) continue;
                var pa = clamp((s.age - q.born) / 0.9, 0, 1);
                q.a += q.w * sdt * (h.opts.speed || 1);
                c.strokeStyle = rgba(pal[1] || pal[0], 0.055 * A * pa);
                c.lineWidth = 0.7;
                c.beginPath(); c.ellipse(s.x, s.y, q.r, q.r * s.incl, s.rot, 0, TAU()); c.stroke();
                var px2 = Math.cos(q.a) * q.r, py2 = Math.sin(q.a) * q.r * s.incl;
                var qx = s.x + px2 * cr2 - py2 * sr, qy = s.y + px2 * sr + py2 * cr2;
                var qs = q.sz * pa;
                if (q.ring) {
                  c.strokeStyle = rgba(mixRgb(q.col, WHITE, 0.35), 0.45 * A * pa);
                  c.lineWidth = 0.9;
                  c.beginPath(); c.ellipse(qx, qy, qs * 2.2, qs * 0.6, s.rot + 0.4, 0, TAU()); c.stroke();
                }
                // lit toward the star, dark away from it
                var ldx = s.x - qx, ldy = s.y - qy, ld = Math.sqrt(ldx * ldx + ldy * ldy) || 1;
                c.fillStyle = rgba(mixRgb(q.col, { r: 8, g: 10, b: 20 }, 0.55), 0.9 * A * pa);
                c.beginPath(); c.arc(qx, qy, qs, 0, TAU()); c.fill();
                c.fillStyle = rgba(mixRgb(q.col, s.star.c, 0.25), 0.9 * A * pa);
                c.beginPath(); c.arc(qx + (ldx / ld) * qs * 0.32, qy + (ldy / ld) * qs * 0.32, qs * 0.78, 0, TAU()); c.fill();
              }

              // the star
              var starA = A * ign;
              if (starA > 0.002) {
                var sr2 = (1.9 + s.star.s * 3.0) * unit * (0.55 + 0.45 * ign);
                var flare = 1 + 0.7 * Math.exp(-Math.max(0, s.age - 1.0) * 3.4);
                var hr = sr2 * 5.5 * flare;
                var hg = c.createRadialGradient(s.x, s.y, 0, s.x, s.y, hr);
                hg.addColorStop(0, rgba(s.star.c, 0.6 * starA));
                hg.addColorStop(0.22, rgba(s.star.c, 0.14 * starA));
                hg.addColorStop(1, "rgba(0,0,0,0)");
                c.fillStyle = hg;
                c.beginPath(); c.arc(s.x, s.y, hr, 0, TAU()); c.fill();
                c.fillStyle = rgba(mixRgb(s.star.c, WHITE, 0.55), 0.95 * starA);
                c.beginPath(); c.arc(s.x, s.y, sr2 * flare, 0, TAU()); c.fill();
              }
            }
            c.globalCompositeOperation = "source-over";
          },
        };
      },
    });

    /* ----------------------------------------------------------
     * 80. Relativistic jets — twin beams whose brightness follows your pointer
     *
     * The pointer sets the spin axis: its screen angle picks the direction the
     * jets fire, and its distance from centre sets how far the axis tips
     * toward the viewer. Tip it your way and Doppler beaming makes that jet
     * blaze while the counter-jet collapses to a ghost.
     * -------------------------------------------------------- */
    registerShader("relativisticJets", {
      defaults: {
        beta: 0.96, tilt: 0.75, knots: 6, speed: 1,
        colors: ["#dbeafe", "#7c5cff", "#ffb168"],
        background: "#03040d", interactive: true,
      },
      staticTime: 9,
      uniforms: function (o, h) {
        var s = h.__rjets;
        if (!s) { s = h.__rjets = { cx: Math.cos(o.tilt || 0), sy: Math.sin(o.tilt || 0), psi: 0.35, lt: h.t }; }
        var dt = clamp(h.t - s.lt, 0, 0.06); s.lt = h.t;
        var tphi = (o.tilt || 0) + Math.sin(h.t * 0.085) * 0.52;
        var tpsi = 0.6 * Math.sin(h.t * 0.055 + 0.7);
        if (h.mouse.active && h.width > 2) {
          var mx = (h.mouse.x / h.width) * 2 - 1;
          var my = -((h.mouse.y / h.height) * 2 - 1);
          tphi = Math.atan2(my, mx);
          tpsi = (1 - Math.min(1, Math.sqrt(mx * mx + my * my) / 0.92)) * 1.02;
        }
        // smooth the axis as a vector so it never snaps across the ±pi seam
        var k = approach(dt, 5.5);
        s.cx += (Math.cos(tphi) - s.cx) * k;
        s.sy += (Math.sin(tphi) - s.sy) * k;
        var l = Math.sqrt(s.cx * s.cx + s.sy * s.sy) || 1;
        s.cx /= l; s.sy /= l;
        s.psi += (tpsi - s.psi) * approach(dt, 3.4);
        var cp = Math.cos(s.psi);
        var pal = (o.colors && o.colors.length ? o.colors : ["#dbeafe", "#7c5cff", "#ffb168"]);
        var bg = hexToRgb(o.background || "#03040d");
        return {
          uSpeed: o.speed == null ? 1 : o.speed,
          uBeta: clamp(o.beta == null ? 0.96 : o.beta, 0, 0.998),
          uKnots: clamp(o.knots == null ? 6 : o.knots, 1, 8),
          uAxis: [s.cx * cp, s.sy * cp, Math.sin(s.psi)],
          uTint: vec3of(pal[0]),
          uSheath: vec3of(pal[1] || pal[0]),
          uTorus: vec3of(pal[2] || pal[0]),
          uBg: [bg.r / 255, bg.g / 255, bg.b / 255],
        };
      },
      fragment: [
        "float h11(float n){ return fract(sin(n*127.1)*43758.5453123); }",
        "float h21(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123); }",
        "float sq(float x){ return x*x; }",
        "float starfield(vec2 p){",
        "  vec2 g=floor(p*40.0); float r=h21(g);",
        "  vec2 c=(g+vec2(h21(g+1.3),h21(g+7.1)))/40.0;",
        "  return smoothstep(0.0038,0.0,length(p-c))*step(0.955,r)*(0.3+0.7*h21(g+3.7));",
        "}",
        "void main(){",
        "  float mn = min(uResolution.x, uResolution.y);",
        "  vec2 p = (gl_FragCoord.xy - 0.5*uResolution)/mn;",
        "  float t = uTime*uSpeed;",
        "  vec3 n = normalize(uAxis);",
        "  float L = max(length(n.xy), 1e-4);",
        "  vec2 ax = n.xy/L;",
        "  vec2 pr = vec2(-ax.y, ax.x);",
        "  float s = dot(p, ax);",
        "  float q = dot(p, pr);",
        "  float Lc = max(L, 0.16);",
        "  float rr = length(p);",
        // relativistic beaming: delta = 1/(gamma(1 - beta cos th)), I ~ delta^3.4.
        // Normalised so the near jet always reads at full strength and the
        // counter-jet sinks to a ghost — the ratio is the whole point.
        "  float b2 = clamp(uBeta, 0.0, 0.998);",
        "  float gam = 1.0/sqrt(max(1e-4, 1.0-b2*b2));",
        "  float dA = 1.0/max(1e-3, gam*(1.0-b2*n.z));",
        "  float dB = 1.0/max(1e-3, gam*(1.0+b2*n.z));",
        "  float pA = pow(max(dA,1e-3), 3.4);",
        "  float pB = pow(max(dB,1e-3), 3.4);",
        "  float pm = max(pA, pB);",
        "  float bA = max(pA/pm, 0.035);",
        "  float bB = max(pB/pm, 0.035);",
        "  vec3 col = vec3(0.0);",
        "  for (int j = 0; j < 2; j++) {",
        "    float sg = (j==0) ? 1.0 : -1.0;",
        "    float bo = (j==0) ? bA : bB;",
        "    float df = (j==0) ? dA : dB;",
        "    float sd = s*sg;",
        "    float inj = step(0.0008, sd);",
        "    float d3 = max(sd,0.0)/Lc;",                  // undo the foreshortening
        "    float emerge = smoothstep(0.03, 0.22, d3);",  // the base hides in the torus
        "    float w = 0.0085 + d3*0.058;",
        "    float core = exp(-sq(q/w));",
        "    float sheath = exp(-sq(q/(w*2.6)));",
        "    float cocoon = exp(-sq(q/(w*6.5)));",
        "    float reach = smoothstep(1.28, 0.06, d3);",
        "    float atten = 1.0/(0.55 + d3*1.5);",
        "    float base = reach*atten*inj*emerge;",
        // internal shocks: knots ride outward, and time runs fast on the
        // approaching side, so the boosted jet's knots visibly race
        "    float kn = 0.0;",
        "    float rate = min(df, 3.0);",
        "    for (int i = 0; i < 8; i++) {",
        "      float fi = float(i);",
        "      float m = step(fi+0.5, uKnots);",
        "      float ph = fract(t*0.17*rate + fi/max(uKnots,1.0) + sg*0.37 + h11(fi+sg*11.0)*0.22);",
        "      float kp = ph*1.24;",
        "      float kw = 0.022 + kp*0.05;",
        "      kn += m*exp(-sq((d3-kp)/kw))*(1.0-ph*0.72);",
        "    }",
        "    float lobe = exp(-sq((d3-1.1)/0.24))*exp(-sq(q/(w*1.6)))*inj;",
        "    col += uTint*(core*0.6 + kn*core*1.55)*base*bo;",
        "    col += uSheath*(sheath*0.3 + cocoon*0.12)*base*bo*1.4;",
        "    col += uTint*lobe*bo*0.45;",
        "  }",
        // accretion torus: a circle in the plane normal to the spin axis, so it
        // projects to an ellipse squashed along the jet direction
        "  float eu = dot(p, pr)/0.135;",
        "  float ev = dot(p, ax)/(0.135*max(abs(n.z),0.15));",
        "  float er = sqrt(eu*eu + ev*ev);",
        "  float ring = exp(-sq((er-1.0)*2.6));",
        "  float cphi = (er>1e-4) ? eu/er : 0.0;",
        "  float rb = clamp(0.6/max(0.22, 1.0-0.6*cphi*L), 0.32, 2.2);",
        "  float turb = 0.78 + 0.34*sin(atan(ev, eu+1e-5)*5.0 - t*2.0);",
        "  float torus = (ring*rb*turb + exp(-er*er*2.2)*0.16)*smoothstep(0.030,0.056,rr);",
        "  col += uTorus*torus*0.7;",
        "  col += vec3(1.0,0.94,0.84)*exp(-sq((rr-0.060)*46.0))*0.3;",
        "  col += uSheath*exp(-rr*rr*72.0)*0.32;",
        "  col += vec3(0.8,0.87,1.0)*starfield(p)*0.42;",
        "  col += uSheath*0.035*exp(-rr*1.8) + uBg;",
        "  col = vec3(1.0) - exp(-col*1.15);",
        "  fragColor = vec4(col, 1.0);",
        "}",
      ].join("\n"),
    });
  })();

  /* ============================================================
   * three.js scenes (the optional tier) — 81-86
   *
   * Everything below needs a scene graph, real volumetrics, GPU-side state or a
   * post-processing chain, which is exactly what the 2D and fragment-shader
   * tiers cannot give. Nothing here loads until one of them is mounted.
   * ========================================================== */

  /* 81. eventHorizon — a Schwarzschild black hole, ray-traced in curved spacetime.
   *
   * The 2D `blackHole` and `lensing` scenes paint what lensing looks like. This
   * one solves for it. Each pixel's photon is integrated through the Schwarzschild
   * metric in the orbit-plane form
   *
   *     d²u/dφ² = -u + (3/2)·rs·u²        where u = 1/r
   *
   * so the photon ring, the Einstein ring of the starfield behind the hole, and
   * the way the far side of the disk is bent up over the top all fall out of the
   * integration instead of being drawn on. The disk carries relativistic Doppler
   * shift and beaming (I ∝ δ⁴), which is why one side is bright blue-white and
   * the other is dim and red — the asymmetry is the physics, not a gradient.
   */
  registerThree("eventHorizon", {
    rebuild: ["colors", "steps"],
    defaults: {
      spin: 1,             // how fast the disk material orbits
      tilt: 0.42,          // camera inclination above the disk plane, radians
      diskInner: 2.6,      // inner disk radius in units of rs (ISCO ≈ 3)
      diskOuter: 9,
      steps: 220,          // integration steps per photon
      exposure: 0.85,
      colors: ["#fff4e2", "#ffb46b", "#7c5cff"],
      background: "#03040a",
      interactive: true,
    },
    scene: function (T, h) {
      var renderer = threeRenderer(T, h);
      renderer.toneMapping = T.NoToneMapping; // the shader tonemaps itself
      var scene = new T.Scene();
      var cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      var pal = paletteOf(h.opts, ["#fff4e2", "#ffb46b", "#7c5cff"]);
      // hexToRgb returns {r,g,b} — indexing it like an array yields NaN uniforms,
      // and a NaN colour turns the whole frame white with no compile error.
      var v3 = function (c) {
        var f = function (x) { return Math.pow(x / 255, 2.2); };
        return new T.Vector3(f(c.r), f(c.g), f(c.b));
      };

      var uni = {
        uRes: { value: new T.Vector2(1, 1) },
        uTime: { value: 0 },
        uTilt: { value: h.opts.tilt },
        uInner: { value: h.opts.diskInner },
        uOuter: { value: h.opts.diskOuter },
        uSpin: { value: h.opts.spin },
        uSteps: { value: h.opts.steps },
        uExposure: { value: h.opts.exposure },
        uHot: { value: v3(pal[0]) },
        uWarm: { value: v3(pal[1 % pal.length]) },
        uCool: { value: v3(pal[2 % pal.length]) },
        uBg: { value: v3(hexToRgb(h.opts.background || "#03040a")) },
      };

      var mat = new T.ShaderMaterial({
        uniforms: uni,
        vertexShader:
          "void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }",
        fragmentShader: [
          "precision highp float;",
          "uniform vec2 uRes; uniform float uTime, uTilt, uInner, uOuter, uSpin, uSteps, uExposure;",
          "uniform vec3 uHot, uWarm, uCool, uBg;",
          "out vec4 fragColor;",

          "float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }",
          "float noise(vec3 p){",
          "  vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);",
          "  float a = mix(mix(mix(hash(i), hash(i+vec3(1,0,0)), f.x), mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)), f.x), f.y),",
          "                mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)), f.x), mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)), f.x), f.y), f.z);",
          "  return a;",
          "}",
          "float fbm(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*noise(p); p*=2.03; a*=0.5; } return s; }",

          /* The starfield the hole lenses. Sampled by direction, so a bent ray
           * genuinely looks somewhere else in the sky. */
          /* Stars as actual points on a spherical grid, not lit grid cells.
           * Hashing floor(direction*k) paints cube-shaped cells, and because a
           * lensed ray sweeps slowly along some loci it draws them as dotted
           * straight lines across the sky. Placing one star at a random offset
           * inside each cell with a smooth radial falloff removes the artifact
           * and gives round stars that survive magnification near the ring. */
          "vec3 sky(vec3 d){",
          "  vec3 c = uBg;",
          "  float lon = atan(d.z, d.x);",
          "  float lat = asin(clamp(d.y, -1.0, 1.0));",
          "  vec2 sc = vec2(lon * 0.1591549, lat * 0.3183099) * 150.0;",   // lon/2pi, lat/pi
          "  vec2 cell = floor(sc), frc = fract(sc);",
          "  for (int oy = -1; oy <= 1; oy++) {",
          "    for (int ox = -1; ox <= 1; ox++) {",
          "      vec2 o = vec2(float(ox), float(oy));",
          "      vec2 id = cell + o;",
          "      float r1 = hash(vec3(id, 1.0));",
          "      if (r1 < 0.90) continue;",                              // ~10% of cells hold a star
          "      vec2 pos = o + vec2(hash(vec3(id, 7.0)), hash(vec3(id, 13.0)));",
          "      float dist = length(frc - pos);",
          "      float mag = (r1 - 0.90) * 10.0;",                       // 0..1 brightness draw
          "      float tw = 0.72 + 0.28 * sin(uTime * 1.9 + r1 * 90.0);",
          "      vec3 tint = mix(vec3(0.62, 0.74, 1.0), vec3(1.0, 0.82, 0.62), hash(vec3(id, 21.0)));",
          "      c += tint * pow(mag, 3.0) * tw * exp(-dist * dist * 190.0);",
          "    }",
          "  }",
          // a faint galactic band, so lensing has large-scale structure to bend
          "  float dy = d.y * 7.0;",
          "  float band = exp(-dy * dy) * (0.012 + 0.05 * fbm(d * 7.0));",
          "  c += uCool * band * 0.35;",
          "  return c;",
          "}",

          /* Disk emission: temperature rises inward (T ∝ r^-3/4), turbulence in
           * the orbiting frame, and a sharp inner cut. */
          "vec3 disk(float r, float phi){",
          "  float x = clamp((r - uInner) / max(0.001, uOuter - uInner), 0.0, 1.0);",
          "  float temp = pow(uInner / r, 0.75);",
          "  float orbit = uTime * uSpin * 34.0 / pow(r, 1.5);",   // Keplerian shear
          "  float turb = fbm(vec3(cos(phi + orbit) * r, sin(phi + orbit) * r, r * 0.4) * 0.9);",
          "  float dens = smoothstep(0.0, 0.09, x) * (1.0 - smoothstep(0.30, 0.95, x));",
          "  dens *= 0.30 + 1.05 * turb * turb;",
          "  vec3 col = mix(uWarm, uHot, clamp(temp * 1.25, 0.0, 1.0));",
          "  return col * dens * (0.85 * temp * temp);",
          "}",

          "void main(){",
          "  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;",
          // camera: looking at the hole from above the disk plane
          "  float ct = cos(uTilt), st = sin(uTilt);",
          "  vec3 eye = vec3(0.0, st, -ct) * 22.0;",
          "  vec3 fwd = normalize(-eye);",
          "  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));",
          "  vec3 up = cross(fwd, right);",
          "  vec3 dir = normalize(fwd * 2.4 + right * uv.x + up * uv.y);",

          /* Integrate in the plane spanned by (eye, dir). Everything below is
           * 2D in that plane, which is what makes a real geodesic affordable. */
          "  vec3 nrm = normalize(cross(eye, dir));",   // orbital plane normal
          "  vec3 e1 = normalize(eye);",
          "  vec3 e2 = normalize(cross(nrm, e1));",
          "  float r = length(eye);",
          "  float u = 1.0 / r;",
          // du/dphi from the projection of the ray direction onto the plane basis
          "  float dr = dot(dir, e1);",
          "  float rdphi = dot(dir, e2);",
          "  float du = -u * dr / max(1e-4, rdphi);",   // u' = -(1/r²)(dr/dphi)
          "  float phi0 = 0.0;",
          "  float dphi = 3.2 / uSteps;",              // sweep up to ~pi
          "  vec3 acc = vec3(0.0);",
          "  bool captured = false;",
          "  float prevY = dot(eye, vec3(0.0, 1.0, 0.0));",
          "  vec3 pos = eye;",

          "  for (int i = 0; i < 512; i++) {",
          "    if (float(i) >= uSteps) break;",
          // RK2 on u'' = -u + 1.5*rs*u², rs = 1
          "    float k1 = -u + 1.5 * u * u;",
          "    float uMid = u + 0.5 * dphi * du;",
          "    float duMid = du + 0.5 * dphi * k1;",
          "    float k2 = -uMid + 1.5 * uMid * uMid;",
          "    u += dphi * duMid;",
          "    du += dphi * k2;",
          "    phi0 += dphi;",
          "    if (u <= 0.0) break;",                 // escaped to infinity
          "    if (u > 1.0) { captured = true; break; }", // crossed the horizon r < rs
          "    float rr = 1.0 / u;",
          "    vec3 next = (e1 * cos(phi0) + e2 * sin(phi0)) * rr;",
          "    float y = next.y;",
          // disk crossing: sign change of y between steps, interpolated
          "    if (prevY * y < 0.0) {",
          "      float f = prevY / (prevY - y);",
          "      vec3 hit = mix(pos, next, f);",
          "      float hr = length(hit.xz);",
          "      if (hr > uInner && hr < uOuter) {",
          "        float ph = atan(hit.z, hit.x);",
          // Doppler: orbital velocity of the material, projected on the line of sight
          "        vec3 vdir = normalize(vec3(-hit.z, 0.0, hit.x));",
          "        float beta = min(0.78, 1.02 / sqrt(max(1.2, hr)));",
          "        vec3 look = normalize(hit - eye);",
          "        float mu = dot(vdir, -look);",
          "        float g = 1.0 / sqrt(1.0 - beta * beta);",
          "        float delta = 1.0 / (g * (1.0 - beta * mu));",   // Doppler factor
          "        float beam = pow(delta, 4.0);",                  // relativistic beaming
          "        vec3 em = disk(hr, ph) * beam;",
          // blueshift the approaching side, redden the receding side
          "        em *= mix(vec3(1.0, 0.72, 0.5), vec3(0.72, 0.86, 1.0), clamp(delta * 0.5, 0.0, 1.0));",
          "        acc += em;",
          "      }",
          "    }",
          "    prevY = y; pos = next;",
          "  }",

          "  vec3 col = acc;",
          "  if (!captured) {",
          /* The outgoing direction is the full geodesic tangent:
           *     d/dphi [ r(phi) * rhat ] = r' * rhat + r * phihat,   r' = -u'/u^2
           * Using only the phihat term (the obvious mistake) leaves the far
           * field a non-identity map, which smears background stars into long
           * straight streaks right across the frame. */
          "    vec3 rhat = e1 * cos(phi0) + e2 * sin(phi0);",
          "    vec3 phat = -e1 * sin(phi0) + e2 * cos(phi0);",
          "    vec3 tangent = normalize(rhat * (-du / max(1e-6, u)) + phat);",
          "    col += sky(tangent);",
          "  }",
          "  col *= uExposure;",
          "  col = col / (1.0 + col);",                       // Reinhard
          "  col = pow(col, vec3(1.0 / 2.2));",
          "  fragColor = vec4(col, 1.0);",
          "}",
        ].join("\n"),
        glslVersion: T.GLSL3,
      });

      var quad = new T.Mesh(new T.PlaneGeometry(2, 2), mat);
      quad.frustumCulled = false;
      scene.add(quad);

      return {
        resize: function (w, hh) {
          renderer.setPixelRatio(h.dpr);
          renderer.setSize(w, hh, false);
          uni.uRes.value.set(h.canvas.width, h.canvas.height);
        },
        update: function (o) {
          uni.uTilt.value = o.tilt;
          uni.uInner.value = o.diskInner;
          uni.uOuter.value = o.diskOuter;
          uni.uSpin.value = o.spin;
          uni.uExposure.value = o.exposure;
        },
        draw: function (t) {
          uni.uTime.value = t;
          // the pointer leans the camera, so the lensing asymmetry is explorable
          if (h.mouse.active) {
            var ny = (h.mouse.y / Math.max(1, h.height)) - 0.5;
            uni.uTilt.value += (h.opts.tilt - ny * 0.9 - uni.uTilt.value) * 0.06;
          } else {
            uni.uTilt.value += (h.opts.tilt - uni.uTilt.value) * 0.04;
          }
          renderer.render(scene, cam);
        },
        destroy: function () { threeDispose(scene, [mat, renderer]); },
      };
    },
  });

  /* molecularCloud — a real single-scattering volume raymarch.
   *
   * A 128^3 R8 Data3DTexture is filled on the CPU with curl-warped multiplicative
   * ridged noise plus two dense cores, then marched inside a box in the box's own
   * local space: entry/exit come from a slab intersection of the unit AABB, every
   * sample takes a 6-step shadow march toward the embedded protostar, and the result
   * composites with Beer-Lambert extinction and a Henyey-Greenstein phase function.
   * Because the march happens in the mesh's local space, rotating the mesh rotates
   * the volume *and* its star field: near filaments genuinely slide in front of far
   * ones. No 2D fragment shader can produce that parallax.
   */
  registerThree("molecularCloud", {
    rebuild: ["colors", "res"],
    defaults: {
      colors: ["#ffb37a", "#78aaff", "#c58cff"],
      background: "#04060e",
      res: 128,           // 3D texture edge (128^3 = 2.1M voxels)
      steps: 64,          // primary march samples
      density: 9.0,       // extinction coefficient
      shadow: 2.60,       // absorption along the light march
      emission: 1.35,     // scatter gain
      forward: 0.62,      // Henyey-Greenstein g
      spin: 0.13,         // rad/s of volume rotation
      churn: 0.30,        // amplitude of the internal shear
      distance: 2.02,
    },

    scene: function (T, h) {
      var renderer = threeRenderer(T, h);
      var o = h.opts;
      var pal = paletteOf(o, ["#ffb37a", "#78aaff", "#c58cff"]);
      function lin(c) { // sRGB byte -> linear float triple
        return [Math.pow(c.r / 255, 2.2), Math.pow(c.g / 255, 2.2), Math.pow(c.b / 255, 2.2)];
      }
      function v3(a) { return new T.Vector3(a[0], a[1], a[2]); }
      var bg = lin(hexToRgb(o.background || "#04060e"));

      /* ---- CPU volume -------------------------------------------------- */
      var N = Math.max(48, Math.min(128, o.res | 0));
      var G = 64, GM = G - 1, GS = 6;               // tiling value-noise lattice
      var lat = new Float32Array(G * G * G), sd = 1337;
      for (var i = 0; i < lat.length; i++) {
        sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0;
        lat[i] = sd / 4294967296;
      }
      // Lattice fetch wrapped to period m+1 then shifted, so every octave tiles
      // exactly over the volume and no octave shows a seam at the box faces.
      function gv(x, y, z, m, s) {
        return lat[((((x & m) + s) & GM) << (GS * 2)) | ((((y & m) + s * 3) & GM) << GS) | (((z & m) + s * 7) & GM)];
      }
      function vn(x, y, z, m, s) {                   // trilinear value noise, period m+1
        var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
        var fx = x - xi, fy = y - yi, fz = z - zi;
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
        var a = gv(xi, yi, zi, m, s), b = gv(xi + 1, yi, zi, m, s);
        var c = gv(xi, yi + 1, zi, m, s), d = gv(xi + 1, yi + 1, zi, m, s);
        var e = gv(xi, yi, zi + 1, m, s), f = gv(xi + 1, yi, zi + 1, m, s);
        var g = gv(xi, yi + 1, zi + 1, m, s), k = gv(xi + 1, yi + 1, zi + 1, m, s);
        var x0 = a + (b - a) * fx, x1 = c + (d - c) * fx;
        var x2 = e + (f - e) * fx, x3 = g + (k - g) * fx;
        var l0 = x0 + (x1 - x0) * fy, l1 = x2 + (x3 - x2) * fy;
        return l0 + (l1 - l0) * fz;
      }
      // curl of a low-frequency vector potential, on a coarse grid we interpolate
      var C = 24, curl = new Float32Array(C * C * C * 3), eps = 0.30;
      function pot(x, y, z, s) { return vn(x, y, z, 3, s * 5 + 2); }
      for (var cz = 0; cz < C; cz++) for (var cy = 0; cy < C; cy++) for (var cx = 0; cx < C; cx++) {
        var gx = (cx / C) * 4, gy = (cy / C) * 4, gz = (cz / C) * 4;
        var dP3y = pot(gx, gy + eps, gz, 3) - pot(gx, gy - eps, gz, 3);
        var dP2z = pot(gx, gy, gz + eps, 2) - pot(gx, gy, gz - eps, 2);
        var dP1z = pot(gx, gy, gz + eps, 1) - pot(gx, gy, gz - eps, 1);
        var dP3x = pot(gx + eps, gy, gz, 3) - pot(gx - eps, gy, gz, 3);
        var dP2x = pot(gx + eps, gy, gz, 2) - pot(gx - eps, gy, gz, 2);
        var dP1y = pot(gx, gy + eps, gz, 1) - pot(gx, gy - eps, gz, 1), ci = (cz * C * C + cy * C + cx) * 3;
        curl[ci] = (dP3y - dP2z) / eps; curl[ci + 1] = (dP1z - dP3x) / eps; curl[ci + 2] = (dP2x - dP1y) / eps;
      }
      function curlAt(u, v, w, comp) {              // nearest-ish coarse fetch, cheap
        var ix = ((u * C) | 0) % C, iy = ((v * C) | 0) % C, iz = ((w * C) | 0) % C;
        return curl[((iz * C * C + iy * C + ix) * 3) + comp];
      }
      var cores = [[0.12, -0.04, 0.05, 0.17, 0.85], [-0.36, 0.24, -0.30, 0.12, 0.55]];
      var data = new Uint8Array(N * N * N);
      var warpAmp = 0.55, ptr = 0;
      for (var z = 0; z < N; z++) for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
        var u = x / N, v = y / N, w = z / N;
        var qx = u + curlAt(u, v, w, 0) * warpAmp;
        var qy = v + curlAt(u, v, w, 1) * warpAmp;
        var qz = w + curlAt(u, v, w, 2) * warpAmp;
        // Multiplicative ridges: a voxel is only dense where every octave's ridge
        // agrees, which is what leaves thin branching filaments and empty voids.
        var fil = 1;
        for (var oc = 0; oc < 5; oc++) {            // periods 4/8/16/32/64 (powers of two: the wrap is a mask)
          var per = 4 << oc;
          var wt = 0.30 + 0.14 * oc;                // fine octaves only modulate, so
          var n = vn(qx * per, qy * per, qz * per, per - 1, oc * 5 + 1);
          fil *= wt + (1 - wt) * (1 - Math.abs(n * 2 - 1));  // the big shapes survive
        }
        // hard-ish transfer function: sharp filament boundaries read as structure,
        // a smooth ramp just reads as haze
        fil = (fil - 0.42) / 0.20; if (fil < 0) fil = 0; if (fil > 1) fil = 1;
        fil = fil * fil * (3 - 2 * fil);
        var env = vn(u * 4, v * 4, w * 4, 3, 19);   // big clouds and voids
        env = (env - 0.30) * 2.3; if (env < 0) env = 0; if (env > 1) env = 1;
        var dv = fil * (0.10 + 1.15 * env);
        var px = u * 2 - 1, py = v * 2 - 1, pz = w * 2 - 1;
        // irregular envelope, so the silhouette is not a smooth ellipsoid
        var rr = Math.sqrt(px * px + py * py * 1.80 + pz * pz);
        var lowN = vn(u * 4 + 0.5, v * 4 + 0.5, w * 4 + 0.5, 3, 41) * 0.68
                 + vn(u * 8 + 0.5, v * 8 + 0.5, w * 8 + 0.5, 7, 53) * 0.32;
        var sh = (1.00 - rr + 0.52 * (lowN - 0.5)) / 0.42;
        if (sh < 0) sh = 0; if (sh > 1) sh = 1;
        dv *= sh * sh * (3 - 2 * sh);
        for (var ci2 = 0; ci2 < cores.length; ci2++) {
          var cc = cores[ci2];
          var ddx = px - cc[0], ddy = py - cc[1], ddz = pz - cc[2];
          dv += cc[4] * Math.exp(-(ddx * ddx + ddy * ddy + ddz * ddz) / (cc[3] * cc[3]));
        }
        data[ptr++] = dv > 1 ? 255 : (dv * 255) | 0;
      }
      var vol = new T.Data3DTexture(data, N, N, N);
      vol.format = T.RedFormat; vol.type = T.UnsignedByteType;
      vol.minFilter = T.LinearFilter; vol.magFilter = T.LinearFilter;
      vol.wrapS = vol.wrapT = vol.wrapR = T.RepeatWrapping;
      vol.unpackAlignment = 1; vol.needsUpdate = true;

      /* ---- shader ------------------------------------------------------ */
      var VERT = ["out vec3 vLocal;",
        "void main(){ vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }"].join("\n");

      var FRAG = [
        "precision highp float;", "precision highp sampler3D;",
        "uniform sampler3D uVol;",
        "uniform vec3 uCam, uStar, uBg, uWarm, uCool, uRim;",
        "uniform float uDens, uShadow, uEmit, uG, uSteps, uTwist;",
        "in vec3 vLocal;", "out vec4 outColor;",
        "float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }",
        "float h31(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }",
        "float dens(vec3 p){",
        "  float r = length(p * vec3(1.0,1.34,1.0));",
        "  if (r > 1.04) return 0.0;",              // cheap early-out; the envelope is baked in
        "  float a = uTwist * (1.0 - r*0.55);",     // differential shear: the cloud churns
        "  vec3 q = vec3(p.x - a*p.z, p.y, p.z + a*p.x);",
        "  return texture(uVol, q*0.5 + 0.5).r * smoothstep(1.04, 0.96, r);",
        "}",
        "float hg(float c, float g){ float d = 1.0 + g*g - 2.0*g*c; return (1.0-g*g)/(12.566371*pow(max(d,1e-4),1.5)); }",
        "vec3 sky(vec3 d){",
        "  vec3 c = uBg * (0.60 + 0.85*(d.y*0.5+0.5)) + uCool*0.0085 + uRim*0.0035;",
        "  for (int L=0; L<2; L++){",
        "    float sc = L==0 ? 27.0 : 47.0;",
        "    vec3 g = d*sc; vec3 cel = floor(g); vec3 f = g - cel;",
        "    float br = h31(cel + float(L)*3.7);",
        "    if (br > 0.60){",
        "      vec3 off = clamp(vec3(h31(cel+11.7), h31(cel+23.3), h31(cel+31.9)), 0.10, 0.90);",
        "      float dd = length(f - off);",
        "      float s = exp(-dd*dd*220.0) * (br-0.60)*2.6 / sc * 32.0;",
        "      c += s * mix(vec3(0.62,0.74,1.0), vec3(1.0,0.86,0.66), h31(cel+7.3));",
        "    }",
        "  }",
        "  return c;",
        "}",
        "void main(){",
        "  vec3 ro = uCam;",
        "  vec3 rd = normalize(vLocal - uCam);",
        "  vec3 iv = 1.0/rd;",
        "  vec3 t0 = (vec3(-1.0)-ro)*iv, t1 = (vec3(1.0)-ro)*iv;",
        "  vec3 tn = min(t0,t1), tf = max(t0,t1);",
        "  float tE = max(max(tn.x,tn.y),tn.z), tX = min(min(tf.x,tf.y),tf.z);",
        "  vec3 col = sky(rd);",
        "  tE = max(tE, 0.0);",
        "  if (tX > tE){",
        "    int NS = int(uSteps);",
        "    float dt = (tX-tE)/float(NS);",
        "    float t = tE + dt*h21(gl_FragCoord.xy);",
        "    float tr = 1.0; vec3 acc = vec3(0.0);",
        "    for (int i=0; i<96; i++){",
        "      if (i>=NS || tr<0.012) break;",
        "      vec3 p = ro + rd*t;",
        "      float d = dens(p);",
        "      if (d > 0.004){",
        "        vec3 tos = uStar - p; float sdist = length(tos);",
        "        vec3 ld = tos/max(sdist,1e-3);",
        "        float ls = min(sdist, 0.60)/6.0; float tau = 0.0;",
        "        for (int j=0; j<6; j++) tau += dens(p + ld*(ls*(float(j)+0.5)));",
        "        float sh = exp(-tau*ls*uShadow*uDens);",
        "        float ph = hg(dot(rd, ld), uG);",
        "        float fall = min(1.0/(0.10 + sdist*sdist*2.6), 5.0);",
        "        vec3 tint = mix(uWarm, mix(uRim, uCool, 0.62)*0.52, clamp((sdist-0.06)*0.92, 0.0, 1.0));",
        "        tint *= mix(vec3(1.0), vec3(1.30,0.84,0.58), (1.0-sh)*exp(-sdist*1.6));",   // dust reddens what gets through
        "        vec3 amb = (uCool*0.80 + uRim*0.20) * exp(-d*3.2) * 0.017;",
        "        vec3 rad = tint*sh*fall*(0.30 + 9.0*ph) + amb;",
        "        float a = 1.0 - exp(-d*uDens*dt);",
        "        acc += tr * a * rad * uEmit;",
        "        tr *= 1.0 - a;",
        "      }",
        "      vec3 sv = p - uStar; float r2 = dot(sv,sv);",
        "      acc += tr * uWarm * (44.0/(1.0 + r2*r2*300000.0)) * dt;",
        "      t += dt;",
        "    }",
        "    col = col*tr + acc;",
        "  }",
        "  col = (col*(2.10*col + 0.06)) / (col*(2.10*col + 0.90) + 0.16);",
        "  outColor = vec4(pow(max(col, 0.0), vec3(1.0/2.2)), 1.0);",
        "}"].join("\n");

      var U = {
        uVol: { value: vol },
        uCam: { value: new T.Vector3() },
        uStar: { value: new T.Vector3(0.10, -0.05, 0.06) },
        uBg: { value: v3(bg) },
        uWarm: { value: v3(lin(pal[0])) },
        uCool: { value: v3(lin(pal[1 % pal.length])) },
        uRim: { value: v3(lin(pal[2 % pal.length])) },
        uDens: { value: o.density }, uShadow: { value: o.shadow },
        uEmit: { value: o.emission }, uG: { value: o.forward },
        uSteps: { value: Math.max(16, Math.min(96, o.steps | 0)) },
        uTwist: { value: 0 },
      };
      var mat = new T.ShaderMaterial({
        glslVersion: T.GLSL3, uniforms: U, vertexShader: VERT, fragmentShader: FRAG,
        side: T.BackSide, depthWrite: false, depthTest: false,
      });
      var scene = new T.Scene();
      var box = new T.Mesh(new T.BoxGeometry(18, 18, 18), mat);
      box.frustumCulled = false;
      scene.add(box);

      var cam = new T.PerspectiveCamera(46, h.width / Math.max(1, h.height), 0.05, 200);
      var camLocal = new T.Vector3(), origin = new T.Vector3();
      var dist = o.distance, az = 0, el = 0;

      function place(t) {
        var mx = h.mouse.active ? (h.mouse.x / Math.max(1, h.width)) * 2 - 1 : 0;
        var my = h.mouse.active ? (h.mouse.y / Math.max(1, h.height)) * 2 - 1 : 0;
        az += (mx * 0.55 - az) * 0.06; el += (-my * 0.38 - el) * 0.06;
        cam.position.set(
          Math.sin(az) * Math.cos(el) * dist,
          Math.sin(el) * dist,
          Math.cos(az) * Math.cos(el) * dist
        );
        cam.lookAt(origin);
        box.rotation.set(0.22 + t * o.spin * 0.31, 0.60 + t * o.spin, t * o.spin * 0.14);
        box.updateMatrixWorld(true);
        camLocal.copy(cam.position); box.worldToLocal(camLocal);
        U.uCam.value.copy(camLocal);
        U.uTwist.value = o.churn * Math.sin(t * 0.23) + o.churn * 0.5 * Math.sin(t * 0.41 + 1.0);
      }
      place(0);

      return {
        resize: function (w, hh) {
          renderer.setPixelRatio(h.dpr); renderer.setSize(w, hh, false);
          cam.aspect = w / Math.max(1, hh); cam.updateProjectionMatrix();
        },
        update: function (n) {
          if (n.density != null) U.uDens.value = n.density;
          if (n.emission != null) U.uEmit.value = n.emission;
          if (n.forward != null) U.uG.value = n.forward;
          if (n.shadow != null) U.uShadow.value = n.shadow;
          if (n.distance != null) dist = n.distance;
          if (n.spin != null) o.spin = n.spin;
        },
        draw: function (t) { place(h.reduced ? 0 : t); renderer.render(scene, cam); },
        destroy: function () { threeDispose(scene, [vol, mat, renderer]); },
      };
    },
  });

  /* ============================================================
   * spiralForge — a 340,000-star spiral galaxy in one draw call.
   *
   * WHY THIS NEEDS THREE.JS: it is a single T.Points over a BufferGeometry of
   * ~340k real stars, each an independent body with its own orbital radius,
   * phase, scale height, mass and photospheric temperature. A fullscreen
   * fragment shader can fake a smear of arms; it cannot give you a third of a
   * million individually-coloured, individually-orbiting point masses seen
   * through a perspective camera with correct 1/w foreshortening.
   *
   * NO CPU WORK PER FRAME. The per-star attributes are baked exactly once in
   * scene(). draw() touches four uniforms and the camera transform — there is
   * no JavaScript loop over stars anywhere in the animation loop. Each star's
   * orbital angle is integrated entirely in the VERTEX SHADER as
   *     angle = phase + uTime * omega(r),  omega(r) = v0 / (r + rc)
   * which is a real flat rotation curve: v(r) = v0 * r/(r+rc) is constant
   * outside the core, so omega falls as 1/r. Consequence, and it is the correct
   * one: the logarithmic-spiral arms baked into the phase distribution are a
   * density-wave *pattern the stars drift through*, not a rigid structure.
   * Because omega varies with radius the pattern shears and winds up over
   * time. That is visible, and it is physics, not a bug.
   * ========================================================== */
  registerThree("spiralForge", {
    rebuild: ["colors", "arms", "pitch", "stars", "bulge", "thickness"],
    defaults: {
      stars: 340000,        // individual point masses (clamped to 60k..500k)
      arms: 2,              // density-wave arms (2 = grand design)
      pitch: 0.50,          // log-spiral pitch, radians
      spin: 1,              // time scale on the rotation curve
      bulge: 0.26,           // fraction of stars in the spheroidal old bulge
      thickness: 1,         // thin-disk scale-height multiplier
      tilt: 36,             // camera elevation above the disk plane, degrees
      size: 1,
      tint: 0.34,           // how far the palette pulls the blackbody colours
      colors: ["#ffc98a", "#fff4e6", "#a8c8ff"],
      background: "#03040c",
    },
    scene: function (T, h) {
      var renderer = threeRenderer(T, h);
      var o = h.opts;
      var pal = paletteOf(o, ["#ffc98a", "#fff4e6", "#a8c8ff"]);
      function pc(i) { var c = pal[i % pal.length]; return new T.Vector3(c.r / 255, c.g / 255, c.b / 255); }

      var scene = new T.Scene();
      var FOV = 40;
      var cam = new T.PerspectiveCamera(FOV, Math.max(0.2, h.width / h.height), 0.05, 60);
      renderer.setClearColor(new T.Color(o.background || "#03040c"), 1);

      /* ---- one-time CPU bake of the stellar population ------------------ */
      var N = Math.max(60000, Math.min(500000, Math.round(o.stars || 340000)));
      var ARMS = Math.max(1, Math.round(o.arms || 2));
      var TANP = Math.tan(Math.max(0.08, Math.min(0.9, o.pitch || 0.5)));
      var HR = 0.95, RMAX = 3.0, RB = 0.085;
      var THK = Math.max(0.15, o.thickness || 1);
      var BF = Math.max(0, Math.min(0.6, o.bulge === undefined ? 0.26 : o.bulge));
      var SZ = Math.max(0.2, o.size || 1);

      var seed = 0x51ea2f1;
      function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed >>> 8) / 16777216; }
      function ln() { return -Math.log(1e-7 + rnd()); }
      function sat(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

      var pos = new Float32Array(N * 3);   // packed (radius, height, phase)
      var st = new Float32Array(N * 3);    // packed (worldSize, temp01, intensity)
      var i, r, y, ph, temp, dim, u;
      for (i = 0; i < N; i++) {
        if (rnd() < 0.07) {
          // Metal-poor stellar halo: a sparse spheroid well outside the disk,
          // old and red, on strongly inclined orbits.
          r = 1.1 + 3.4 * Math.pow(rnd(), 1.7);
          y = 0.75 * r * (rnd() + rnd() + rnd() - 1.5) * 1.2;
          temp = 0.04 + 0.26 * Math.pow(rnd(), 1.6);
          dim = 0.75;
          ph = rnd() * Math.PI * 2;
        } else if (rnd() < BF) {
          // Spheroidal bulge: 3D exponential density, rho ~ exp(-r/RB), so the
          // radius is Gamma(3) distributed. Flattened slightly onto the disk.
          r = RB * (ln() + ln() + ln());
          if (r > 1.3) r = 1.3 * rnd();
          // The innermost few percent are the nuclear star cluster — a real
          // component, and it keeps the projected centre from thinning out.
          if (rnd() < 0.10) r *= 0.35;
          y = 0.42 * r * (rnd() * 2 - 1);
          // Age/metallicity gradient: the packed centre is whiter, the outer
          // spheroid is the classic red old population.
          temp = 0.12 + 0.32 * Math.pow(rnd(), 1.3) + 0.22 * sat(1.0 - r / 0.35);
          dim = 0.72;
          ph = rnd() * Math.PI * 2;
        } else {
          // Exponential thin disk: surface density Sigma ~ exp(-r/HR) means the
          // radial PDF is r*exp(-r/HR), i.e. Gamma(2) — sampled exactly.
          r = HR * (ln() + ln());
          while (r > RMAX) r = HR * (ln() + ln());   // rejection, keeps the profile exact
          var hz = (0.028 + 0.014 * r) * THK;          // gentle outward flare
          y = hz * (rnd() + rnd() + rnd() - 1.5) * 1.7;
          // Density-wave arms: pile the initial phase up on a logarithmic
          // spiral theta = ln(r/r0)/tan(pitch), with a scatter that widens
          // outward. Arms fade out inside the bar region and past the disk edge.
          var af = sat((r - 0.3) / 0.45) * sat((RMAX + 0.5 - r) / 1.1);
          var ridge = Math.log(Math.max(r, 0.1) / 0.26) / TANP;
          var sep = (Math.PI * 2) / ARMS;
          var w = 0.34 + 0.46 * (r / RMAX);
          if (rnd() < 0.44 * af) {
            var g = (rnd() + rnd() + rnd() - 1.5) * 1.15 * w;
            ph = ridge + sep * Math.floor(rnd() * ARMS) + g;
            // Young population: arms are where gas collapses, so this is where
            // the rare, short-lived, hot O/B stars live.
            u = rnd();
            if (u < 0.05) temp = 0.82 + 0.18 * rnd();
            else if (u < 0.21) temp = 0.60 + 0.20 * rnd();
            else temp = 0.18 + 0.40 * rnd();
            dim = 0.88;
          } else {
            ph = rnd() * Math.PI * 2;
            temp = 0.14 + 0.44 * Math.pow(rnd(), 1.15);
            dim = 0.68;
          }
          // Dust lanes. Signed angular offset from the nearest arm ridge, in
          // units of the arm width; a narrow band on the concave side of each
          // arm is where the molecular gas and dust sit, so stars behind it are
          // extinguished. This is the dark thread that makes an arm read as an
          // arm rather than a stripe.
          var dd = ph - ridge;
          dd -= Math.round(dd / sep) * sep;
          var e = dd / w;
          if (e > 0.32 && e < 0.80) dim *= 1.0 - 0.55 * af;
          // Smooth outer truncation so the disk fades away instead of ending.
          var tap = sat((RMAX - r) / 1.0);
          dim *= 0.25 + 0.75 * tap * tap;
        }
        // Mass-temperature relation for the main sequence, then the
        // mass-luminosity relation L ~ M^3.5. The dynamic range is 10^7, so it
        // is compressed by fractional powers — apparent radius ~ L^0.10 and
        // surface brightness ~ L^0.17 — which still leaves the hot blue giants
        // several times bigger and brighter than the red dwarfs around them.
        var mass = 0.18 * Math.pow(10, 2.05 * temp);
        var lum = Math.pow(mass, 3.5);
        pos[i * 3] = r; pos[i * 3 + 1] = y; pos[i * 3 + 2] = ph;
        st[i * 3] = 0.0112 * SZ * (0.85 + 1.95 * Math.pow(lum, 0.10));
        st[i * 3 + 1] = temp;
        st[i * 3 + 2] = dim * (0.020 + 0.115 * Math.pow(lum, 0.17));
      }

      var geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(pos, 3));
      geo.setAttribute("aStar", new T.BufferAttribute(st, 3));
      geo.boundingSphere = new T.Sphere(new T.Vector3(0, 0, 0), 6.0);

      var mat = new T.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uSpin: { value: 0.1 * (o.spin === undefined ? 1 : o.spin) },
          uCore: { value: 0.4 },
          uPx: { value: 500 },
          uTint: { value: Math.max(0, Math.min(1, o.tint === undefined ? 0.34 : o.tint)) },
          uCool: { value: pc(0) }, uWarm: { value: pc(1) }, uHot: { value: pc(2) },
        },
        vertexShader: [
          "attribute vec3 aStar;",
          "uniform float uTime, uSpin, uCore, uPx, uTint;",
          "uniform vec3 uCool, uWarm, uHot;",
          "varying vec3 vCol; varying float vI;",
          // Blackbody locus, ~2500 K red -> 5800 K white -> 20000 K blue.
          "vec3 bb(float t){",
          "  vec3 a=vec3(1.00,0.36,0.09), b=vec3(1.00,0.64,0.33), c=vec3(1.00,0.93,0.86);",
          "  vec3 d=vec3(0.80,0.86,1.00), e=vec3(0.60,0.71,1.00);",
          "  if(t<0.30) return mix(a,b,t/0.30);",
          "  if(t<0.58) return mix(b,c,(t-0.30)/0.28);",
          "  if(t<0.82) return mix(c,d,(t-0.58)/0.24);",
          "  return mix(d,e,(t-0.82)/0.18);",
          "}",
          "void main(){",
          "  float r = position.x, hgt = position.y, ph = position.z;",
          // Flat rotation curve: v(r)=v0*r/(r+rc) -> omega=v/r=v0/(r+rc).
          "  float ang = ph + uTime * (uSpin / (r + uCore));",
          "  vec3 p = vec3(cos(ang)*r, hgt, sin(ang)*r);",
          "  vec4 mv = modelViewMatrix * vec4(p, 1.0);",
          "  gl_Position = projectionMatrix * mv;",
          "  float w = max(gl_Position.w, 0.02);",
          "  float px = aStar.x * uPx / w;",           // perspective 1/w scaling
          "  gl_PointSize = clamp(px, 1.0, 16.0);",
          "  float sub = min(px, 1.0);",               // sub-pixel stars dim, not shrink
          "  vec3 t = bb(aStar.y);",
          "  vec3 q = aStar.y < 0.5 ? mix(uCool, uWarm, aStar.y*2.0)",
          "                        : mix(uWarm, uHot, (aStar.y-0.5)*2.0);",
          "  vCol = mix(t, t*0.35 + q*0.8, uTint);",
          "  vI = aStar.z * sub * sub;",
          "}",
        ].join("\n"),
        fragmentShader: [
          "precision mediump float;",
          "varying vec3 vCol; varying float vI;",
          "void main(){",
          "  vec2 q = gl_PointCoord - 0.5;",
          "  float d2 = dot(q, q);",
          "  if (d2 > 0.25) discard;",                 // round stars, never square
          "  float a = 1.0 - d2 * 4.0;",
          "  a = a * a * (0.35 + 0.65 * a);",          // soft airy-ish core
          "  gl_FragColor = vec4(vCol * vI, a * vI);",
          "}",
        ].join("\n"),
        blending: T.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      });

      var stars = new T.Points(geo, mat);
      stars.frustumCulled = false;
      scene.add(stars);

      var az = 0.65;
      var el = (Math.max(6, Math.min(80, o.tilt || 36)) * Math.PI) / 180;
      var elT = el;
      function place() {
        var R = 3.9;
        cam.position.set(R * Math.cos(el) * Math.cos(az), R * Math.sin(el), R * Math.cos(el) * Math.sin(az));
        cam.lookAt(0, -0.16, 0);
      }
      place();

      return {
        resize: function (w, hh) {
          renderer.setPixelRatio(h.dpr);
          renderer.setSize(w, hh, false);
          cam.aspect = Math.max(0.2, w / hh);
          cam.updateProjectionMatrix();
          // gl_PointSize is in framebuffer pixels, so DPR belongs in here.
          mat.uniforms.uPx.value = 0.5 * hh * h.dpr / Math.tan((FOV * 0.5 * Math.PI) / 180);
        },
        update: function (op) {
          if (op.spin !== undefined) mat.uniforms.uSpin.value = 0.1 * op.spin;
          if (op.tint !== undefined) mat.uniforms.uTint.value = op.tint;
          if (op.background) renderer.setClearColor(new T.Color(op.background), 1);
          if (op.tilt !== undefined) elT = (op.tilt * Math.PI) / 180;
        },
        draw: function (t, dt) {
          mat.uniforms.uTime.value = t;
          az = 0.65 + t * 0.035;                       // slow azimuthal drift
          if (h.mouse && h.mouse.active) {
            // Mouse height sweeps the view from near face-on to near edge-on.
            var my = Math.max(0, Math.min(1, h.mouse.y / Math.max(1, h.height)));
            elT = 1.18 + (0.06 - 1.18) * my;
          }
          var k = Math.min(1, (dt || 0.016) * 2.5);
          el += (elT - el) * k;
          place();
          renderer.render(scene, cam);
        },
        destroy: function () { threeDispose(scene, [mat, geo, renderer]); },
      };
    },
  });

  /* ringedWorld — a ringed gas giant with real single-scattering optics. Four
   * systems on one scene graph: a 1024x512 DataTexture of domain-warped tiling
   * noise banded by latitude (zonal belts, not a marble); a Rayleigh shell marched
   * 16 view samples deep with a 5-step solar march and chromatic Beer-Lambert
   * extinction, so the limb is blue and the terminator reddens because the light
   * reaching it took the longest path through the air; an annulus with radial
   * optical depth, ringlets and a Cassini-style gap; and — the point of the scene —
   * MUTUAL SHADOWING computed analytically in both directions (the blocks marked
   * SHADOW), the rings darkening the planet and the planet darkening the rings out
   * of one shared ringTau(), so the shadow carries the gap structure with it.
   * Everything renders into a half-float target, tonemapped once at the end so the
   * additive atmosphere composites in linear light.
   */
  registerThree("ringedWorld", {
    rebuild: ["colors", "bands", "ringInner", "ringOuter"],
    defaults: {
      colors: ["#f7e7c8", "#d59a5c", "#7a4f34", "#cfe0ff"],
      background: "#03040a",
      bands: 9.0,          // zonal band count
      ringInner: 1.34,
      ringOuter: 2.44,
      ringTau: 0.74,       // vertical optical depth of the densest ringlets
      spin: 0.055,         // planet rotation, texture widths per second
      sunElev: 15.5,       // degrees above the ring plane
      haze: 0.34,          // overlying-haze extinction -> limb darkening
      sun: 4.0,
      exposure: 1.05,
      distance: 4.55,
    },

    scene: function (T, h) {
      var renderer = threeRenderer(T, h);
      var o = h.opts;
      var pal = paletteOf(o, ["#f7e7c8", "#d59a5c", "#7a4f34", "#cfe0ff"]);
      function lin(c) { return new T.Vector3(Math.pow(c.r / 255, 2.2), Math.pow(c.g / 255, 2.2), Math.pow(c.b / 255, 2.2)); }
      function P(i) { return lin(pal[i % pal.length]); }
      var bg = lin(hexToRgb(o.background || "#03040a"));

      /* ---- CPU cloud deck: tiling value noise, banded by latitude ---------- */
      var TW = 1024, TH = 512, G = 256, GM = 255;
      var lat0 = new Float32Array(G * G), sd = 20240719;
      for (var i = 0; i < lat0.length; i++) { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; lat0[i] = sd / 4294967296; }
      function gv(x, y, m, s) { return lat0[((((x & m) + s) & GM) << 8) | ((y + s * 7) & GM)]; }
      function vn(x, y, m, s) {           // bilinear value noise, period (m+1) in x
        var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
        var a = gv(xi, yi, m, s) * (1 - fx) + gv(xi + 1, yi, m, s) * fx;
        var b = gv(xi, yi + 1, m, s) * (1 - fx) + gv(xi + 1, yi + 1, m, s) * fx;
        return a + (b - a) * fy;
      }
      // sy < 1 makes each octave vary fast in longitude and slowly in latitude,
      // which is what stretches every eddy into a belt-parallel streak. `per` must
      // be a power of two or the wrap in u grows a seam down the terminator.
      function fbm(u, v, per, sy, s, oct) {
        var amp = 0.5, t = 0, nrm = 0, p = per;
        for (var k = 0; k < oct; k++) { t += amp * vn(u * p, v * p * sy, p - 1, s + k * 13); nrm += amp; amp *= 0.5; p *= 2; }
        return t / nrm;
      }
      var data = new Uint8Array(TW * TH * 4), ptr = 0, nb = Math.max(3, o.bands);
      var SU = [0.28, 0.72, 0.06], SV = [0.36, 0.60, 0.66], SR = [0.075, 0.045, 0.032];
      for (var j = 0; j < TH; j++) {
        var v = (j + 0.5) / TH, phi = (v - 0.5) * Math.PI;
        for (var ii = 0; ii < TW; ii++) {
          var u = (ii + 0.5) / TW;
          // shear the latitude coordinate: belt boundaries buckle and braid along
          // their own length, the way a shear instability rolls up in a jet stream
          var y = phi + (fbm(u, v, 8, 0.30, 1, 4) - 0.5) * 0.105 + (fbm(u, v, 32, 0.30, 2, 3) - 0.5) * 0.038;
          var q = 0.5 + 0.5 * (0.60 * Math.sin(y * nb) + 0.30 * Math.sin(y * nb * 1.9 + 1.3) + 0.34 * Math.sin(y * nb * 0.44 - 0.6));
          q += (fbm(u, v, 32, 0.22, 3, 4) - 0.5) * 0.26;
          var pole = Math.max(0, (Math.abs(phi) / 1.5708 - 0.62) / 0.38);
          q = q * (1 - pole * pole) + 0.30 * pole * pole;   // darker polar hoods
          var st = 0;                                       // anticyclonic ovals
          for (var k2 = 0; k2 < 3; k2++) {
            var du = u - SU[k2]; if (du > 0.5) du -= 1; if (du < -0.5) du += 1;
            var dv = (v - SV[k2]) * 2.1, rr = Math.sqrt(du * du + dv * dv) / SR[k2];
            if (rr < 1.7) {                                 // swirl the fine noise
              var m = (1 - rr / 1.7) * (1 - rr / 1.7), ang = Math.atan2(dv, du) + rr * 1.9;
              st = Math.max(st, m);
              q += m * (0.30 + 0.34 * (vn(Math.cos(ang) * 9 + 40, Math.sin(ang) * 9 + rr * 5, 255, 7) - 0.5));
            }
          }
          q = q < 0 ? 0 : q > 1 ? 1 : q;
          data[ptr++] = (q * 255) | 0;                      // R: band / cloud albedo
          data[ptr++] = (fbm(u, v, 64, 0.18, 5, 3) * 255) | 0;   // G: micro-contrast
          data[ptr++] = (st * 255) | 0; data[ptr++] = 255;       // B: storm mask
        }
      }
      var map = new T.DataTexture(data, TW, TH, T.RGBAFormat);
      map.wrapS = T.RepeatWrapping; map.wrapT = T.ClampToEdgeWrapping;
      map.minFilter = T.LinearMipmapLinearFilter; map.magFilter = T.LinearFilter;
      map.generateMipmaps = true; map.needsUpdate = true;

      /* ---- shared uniforms + the one density function both shadows use ----- */
      var uL = { value: new T.Vector3(1, 0, 0) }, uCam = { value: new T.Vector3() };
      var uRi = { value: o.ringInner }, uRo = { value: o.ringOuter }, uTauK = { value: o.ringTau };
      var uSpin = { value: 0 }, uSun = { value: o.sun }, uIce = { value: P(3) };
      var VERT = "out vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }";

      // Radial optical depth of the sheet. The ring material AND the planet's
      // shadow term both call this, so the shadow inherits every gap.
      var RINGD = [
        "uniform float uRi, uRo, uTauK;",
        "float h11(float x){ return fract(sin(x*127.1)*43758.5453); }",
        "float vn1(float x){ float i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f); return mix(h11(i),h11(i+1.0),f); }",
        "float ringTau(float r){",
        "  if (r < uRi || r > uRo) return 0.0;    float x = (r - uRi)/(uRo - uRi);",
        // Band-limit the fine octaves to the screen footprint of one radial step.
        // Both have a mean of 1, so fading them where they cannot be resolved kills
        // the moire without shifting the sheet's average density.
        "  float fw = fwidth(x)*1.7;",
        "  float d = 0.58 + 0.42*sin(x*7.5 - 0.8);",                                       // A/B plateaus
        "  d *= mix(1.0, 0.72 + 0.58*vn1(x*27.0 + 3.1), 1.0 - smoothstep(0.0, 0.075, fw));",  // ringlets
        "  d *= mix(1.0, 0.66 + 0.68*vn1(x*104.0),      1.0 - smoothstep(0.0, 0.034, fw));",  // grain
        "  d *= smoothstep(0.022, 0.070, abs(x - 0.47));",                                 // Cassini gap
        "  float g = (x - 0.80)/0.013; d *= 1.0 - 0.85*exp(-g*g);",                        // Encke gap
        "  return max(d*smoothstep(0.0,0.05,x)*smoothstep(1.0,0.93,x), 0.0) * uTauK;",
        "}"].join("\n");

      var scene = new T.Scene();
      var cam = new T.PerspectiveCamera(38, h.width / Math.max(1, h.height), 0.05, 300);

      /* ---- planet --------------------------------------------------------- */
      var pu = {
        uMap: { value: map }, uL: uL, uCam: uCam, uSpin: uSpin, uSun: uSun,
        uRi: uRi, uRo: uRo, uTauK: uTauK, uIce: uIce, uHaze: { value: o.haze },
        uC0: { value: P(0) }, uC1: { value: P(1) }, uC2: { value: P(2) },
        // storm tint: the belt colour pushed brighter and redder, still palette-derived
        uHot: { value: P(1).clone().multiply(new T.Vector3(1.75, 1.05, 0.72)) },
      };
      var planetMat = new T.ShaderMaterial({
        glslVersion: T.GLSL3, uniforms: pu,
        vertexShader: "out vec2 vUv; out vec3 vP;\nvoid main(){ vUv=uv; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
        fragmentShader: ["precision highp float;", "uniform sampler2D uMap;",
          "uniform vec3 uL,uCam,uC0,uC1,uC2,uHot,uIce; uniform float uSpin,uSun,uHaze;",
          "in vec2 vUv; in vec3 vP; out vec4 outColor;", RINGD,
          /* SHADOW #1 — THE RINGS ONTO THE PLANET.
             Walk from the surface point toward the sun. The ring plane is y = 0, so
             the crossing is at s = -p.y/L.y; if that lands inside the annulus the
             sheet is between this point and the sun. The slant path through a sheet
             of vertical depth tau is tau/sin(elevation) = tau/|L.y|, which is why a
             low sun throws a much blacker ring shadow than a high one. */
          "float ringShadow(vec3 p){",
          "  if (abs(uL.y) < 1e-4) return 1.0;   float s = -p.y/uL.y;",
          "  if (s <= 0.0) return 1.0;",                     // plane is anti-sunward
          "  return exp(-ringTau(length((p + uL*s).xz))/max(abs(uL.y), 0.05));",
          "}",
          "void main(){",
          "  vec3 n = normalize(vP);   vec4 tx = texture(uMap, vec2(vUv.x + uSpin, vUv.y));",
          "  vec3 alb = mix(mix(uC2, uC1, smoothstep(0.0,0.54,tx.r)), uC0, smoothstep(0.46,1.0,tx.r));",
          "  alb = mix(alb, uHot, tx.b*0.80) * (0.84 + 0.30*tx.g);   float nl = dot(n, uL);",
          // wrapped diffuse: a deep scattering atmosphere carries light past the
          // geometric terminator, so the day/night edge is soft, never a hard step
          "  float wrap = clamp((nl + 0.14)/1.14, 0.0, 1.0), li = wrap*wrap;",
          // limb darkening as Beer-Lambert extinction of the overlying haze along
          // the slant view path — 1/mu air masses, so the limb goes dark smoothly
          "  float mu = clamp(dot(n, normalize(uCam - vP)), 0.0, 1.0);",
          "  float ld = exp(-uHaze*(1.0/max(mu,0.09) - 1.0));",
          "  vec3 c = alb*(li*ld*ringShadow(vP)*uSun + 0.010);",
          "  outColor = vec4(c + alb*uIce*0.055*smoothstep(-0.55,0.25,-nl), 1.0);",   // + ringshine
          "}"].join("\n"),
      });
      scene.add(new T.Mesh(new T.SphereGeometry(1, 128, 80), planetMat));

      /* ---- Rayleigh shell -------------------------------------------------- */
      var RA = 1.105, au = {
        uL: uL, uCam: uCam, uBeta: { value: new T.Vector3(2.60, 6.10, 15.5) },
        uSky: { value: P(3) }, uRa: { value: RA }, uHs: { value: 0.030 }, uSunI: { value: 5.6 },
      };
      var airMat = new T.ShaderMaterial({
        glslVersion: T.GLSL3, uniforms: au, transparent: true, blending: T.AdditiveBlending,
        side: T.BackSide, depthTest: false, depthWrite: false, vertexShader: VERT,
        fragmentShader: ["precision highp float;",
          "uniform vec3 uL,uCam,uBeta,uSky; uniform float uRa,uHs,uSunI;",
          "in vec3 vP; out vec4 outColor;",
          "vec2 sph(vec3 ro, vec3 rd, float r){ float b=dot(ro,rd), c=dot(ro,ro)-r*r, d=b*b-c;",
          "  if (d < 0.0) return vec2(1.0,-1.0); d=sqrt(d); return vec2(-b-d,-b+d); }",
          "float dns(vec3 p){ return exp(-(length(p)-1.0)/uHs); }",
          // solar optical depth from a sample: 5 steps out to the shell, plus the
          // planet's own shadow as a soft cylinder (a hard test bands the terminator)
          "float odSun(vec3 p){",
          "  float sc = -dot(p, uL), od = 0.0, f = sph(p, uL, uRa).y/5.0;",
          "  float occ = sc > 0.0 ? smoothstep(0.985, 1.030, length(p + uL*sc)) : 1.0;",
          "  for (int i=0;i<5;i++) od += dns(p + uL*(f*(float(i)+0.5)));",
          "  return od*f + (1.0 - occ)*40.0;",
          "}",
          "void main(){",
          "  vec3 ro = uCam, rd = normalize(vP - uCam);   vec2 a = sph(ro, rd, uRa);",
          "  if (a.y <= a.x) discard;",
          "  float t0 = max(a.x, 0.0), t1 = a.y;   vec2 s = sph(ro, rd, 1.0);",
          "  if (s.y > 0.0 && s.x > t0) t1 = min(t1, s.x);",       // stop at the cloud deck
          "  float mu = dot(rd, uL), ds = (t1-t0)/16.0, odV = 0.0;",
          "  vec3 acc = vec3(0.0), beta = uBeta*normalize(uSky+0.35)*1.7;",
          "  for (int i=0;i<16;i++){",
          "    vec3 p = ro + rd*(t0 + ds*(float(i)+0.5));   float d = dns(p)*ds; odV += d;",
          // chromatic extinction over solar path + view path: blue is scrubbed
          // first, so the long grazing paths leave the warm reddened terminator band
          "    acc += d*exp(-beta*(odSun(p) + odV));",
          "  }",
          "  outColor = vec4(acc*beta*(0.0596831*(1.0+mu*mu))*uSunI, 1.0);",   // 3/16pi phase
          "}"].join("\n"),
      });
      var air = new T.Mesh(new T.SphereGeometry(RA, 72, 48), airMat);
      air.renderOrder = 2; scene.add(air);

      /* ---- rings: a flat annulus built directly in the equatorial plane ---- */
      var SEG = 320, pos = [], idx = [];
      for (var ri = 0; ri < 2; ri++) for (var si = 0; si <= SEG; si++) {
        // distinct names: `ang`/`rr` are already var-declared in the cloud-texture
        // block above, and var is function-scoped.
        var rAng = si / SEG * Math.PI * 2, rRad = ri ? o.ringOuter : o.ringInner;
        pos.push(Math.cos(rAng) * rRad, 0, Math.sin(rAng) * rRad);
      }
      for (var s2 = 0; s2 < SEG; s2++) idx.push(s2, SEG + 1 + s2, s2 + 1, s2 + 1, SEG + 1 + s2, SEG + 2 + s2);
      var rg = new T.BufferGeometry();
      rg.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      rg.setIndex(idx);
      var ru = { uL: uL, uCam: uCam, uRi: uRi, uRo: uRo, uTauK: uTauK, uIce: uIce, uSun: uSun, uWarm: { value: P(0) } };
      var ringMat = new T.ShaderMaterial({
        glslVersion: T.GLSL3, uniforms: ru, transparent: true, side: T.DoubleSide,
        depthWrite: false, vertexShader: VERT,
        fragmentShader: ["precision highp float;",
          "uniform vec3 uL,uCam,uIce,uWarm; uniform float uSun;",
          "in vec3 vP; out vec4 outColor;", RINGD,
          "void main(){",
          "  float tau = ringTau(length(vP.xz));   if (tau <= 0.0005) discard;",
          "  vec3 rd = normalize(vP - uCam);",
          /* SHADOW #2 — THE PLANET ONTO THE RINGS.
             The planet's shadow is a cylinder of radius 1 pointing down -uL. The
             closest approach of the ray vP + s*uL to the planet centre is at
             s = -dot(vP,uL); if that is sunward and the perpendicular miss distance
             is under one radius, this ring point sits in the umbra. The smoothstep
             is the penumbra the star's finite angular size would cast. */
          "  float sc = -dot(vP, uL);   vec3 icy = mix(uIce, uWarm, 0.30);",
          "  float shp = sc > 0.0 ? smoothstep(0.985, 1.075, length(vP + uL*sc)) : 1.0;",
          "  float el = max(abs(uL.y), 0.02);",          // sin of the solar elevation
          "  float alpha = 1.0 - exp(-tau/max(abs(rd.y), 0.42));",  // slant depth to the eye
          "  float trans = exp(-tau/el);",               // sunlight surviving the sheet
          "  float unlit = step(uL.y*(-rd.y), 0.0);",    // eye and sun on opposite faces
          // diffuse off the lit face, plus the forward/diffracted light that reaches
          // the shaded face — bright gaps, dark plateaus, the Cassini negative look
          "  vec3 c = icy*shp*(0.10 + 0.85*el)*uSun*0.30*(1.0 - 0.78*unlit);",
          "  c += icy*shp*trans*unlit*uSun*0.30 + icy*0.010;",
          "  outColor = vec4(c, alpha);",
          "}"].join("\n"),
      });
      var rings = new T.Mesh(rg, ringMat);
      rings.renderOrder = 3; scene.add(rings);

      /* ---- star field ----------------------------------------------------- */
      var su = { uBg: { value: bg }, uCool: { value: P(3) } };
      var skyMat = new T.ShaderMaterial({
        glslVersion: T.GLSL3, uniforms: su, side: T.BackSide, depthWrite: false,
        depthTest: false, vertexShader: VERT,
        fragmentShader: ["precision highp float;", "uniform vec3 uBg,uCool;",
          "in vec3 vP; out vec4 outColor;",
          "float h31(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }",
          "void main(){",
          "  vec3 d = normalize(vP), c = uBg*(0.75+0.5*(d.y*0.5+0.5)) + uCool*0.004;",
          "  for (int L=0;L<3;L++){",
          "    float sc = L==0 ? 34.0 : (L==1 ? 58.0 : 92.0);",
          "    vec3 g = d*sc, cel = floor(g), f = g - cel;   float br = h31(cel + float(L)*4.1);",
          "    if (br > 0.70){",     // one jittered point per cell, so never a grid
          "      vec3 of = clamp(vec3(h31(cel+11.7), h31(cel+23.3), h31(cel+31.9)), 0.12, 0.88);",
          "      float dd = length(f - of);",
          "      c += exp(-dd*dd*300.0)*(br-0.70)*3.4*mix(vec3(0.65,0.76,1.0), vec3(1.0,0.87,0.7), h31(cel+7.3));",
          "    } }",
          "  outColor = vec4(c, 1.0);",
          "}"].join("\n"),
      });
      var sky = new T.Mesh(new T.SphereGeometry(150, 32, 24), skyMat);
      sky.renderOrder = -1; scene.add(sky);

      /* ---- half-float target, one tonemap at the end ---------------------- */
      var rt = new T.WebGLRenderTarget(Math.max(2, h.width * h.dpr), Math.max(2, h.height * h.dpr), {
        type: T.HalfFloatType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: true,
      });
      var qu = { uTex: { value: rt.texture }, uExp: { value: o.exposure } };
      var quadMat = new T.ShaderMaterial({
        glslVersion: T.GLSL3, uniforms: qu, depthTest: false, depthWrite: false,
        vertexShader: "out vec2 vU; void main(){ vU=uv; gl_Position=vec4(position.xy,0.0,1.0); }",
        fragmentShader: ["precision highp float;", "uniform sampler2D uTex; uniform float uExp;",
          "in vec2 vU; out vec4 outColor;",
          "void main(){",
          "  vec3 c = texture(uTex, vU).rgb * uExp * (1.0 - 0.30*dot(vU-0.5, vU-0.5));",
          "  c = (c*(2.30*c+0.05))/(c*(2.30*c+0.95)+0.16);",    // filmic, then sRGB
          "  outColor = vec4(pow(max(c, 0.0), vec3(1.0/2.2)), 1.0);",
          "}"].join("\n"),
      });
      var quadScene = new T.Scene();
      quadScene.add(new T.Mesh(new T.PlaneGeometry(2, 2), quadMat));
      var quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);

      /* ---- animation ------------------------------------------------------ */
      var az = 0.9, el = -0.245, origin = new T.Vector3();
      function place(t) {
        var my = h.mouse.active ? h.mouse.y / Math.max(1, h.height) : 0.52;
        // The eye rides just BELOW the ring plane while the sun is above it, so we
        // face the shadowed hemisphere and look at the rings' unlit side.
        el += (-0.055 - (1 - my) * 0.40 - el) * 0.05;        // mouse -> inclination
        var A = az + t * 0.048, d = o.distance;              // slow orbital drift
        cam.position.set(Math.cos(A) * Math.cos(el) * d, Math.sin(el) * d, Math.sin(A) * Math.cos(el) * d);
        cam.lookAt(origin);
        uCam.value.copy(cam.position);
        // The star holds a moderate phase angle to the eye so the lit hemisphere
        // stays presented; librating both angles walks the ring shadow across the
        // disk instead of parking it on the far side.
        var se = o.sunElev * Math.PI / 180 + 0.085 * Math.sin(t * 0.085);
        var sa = A + 0.86 + 0.22 * Math.sin(t * 0.062);
        uL.value.set(Math.cos(sa) * Math.cos(se), Math.sin(se), Math.sin(sa) * Math.cos(se)).normalize();
        uSpin.value = t * o.spin;
      }
      place(0);

      return {
        resize: function (w, hh) {
          renderer.setPixelRatio(h.dpr); renderer.setSize(w, hh, false);
          rt.setSize(Math.max(2, w * h.dpr), Math.max(2, hh * h.dpr));
          cam.aspect = w / Math.max(1, hh); cam.updateProjectionMatrix();
        },
        update: function (n) {
          if (n.exposure != null) qu.uExp.value = n.exposure;
          if (n.ringTau != null) uTauK.value = n.ringTau;
          if (n.sun != null) uSun.value = n.sun;
          if (n.haze != null) pu.uHaze.value = n.haze;
          if (n.sunElev != null) o.sunElev = n.sunElev;
          if (n.distance != null) o.distance = n.distance;
          if (n.spin != null) o.spin = n.spin;
        },
        draw: function (t) {
          place(h.reduced ? 0 : t);
          renderer.setRenderTarget(rt); renderer.render(scene, cam);
          renderer.setRenderTarget(null); renderer.render(quadScene, quadCam);
        },
        destroy: function () {
          threeDispose(quadScene, []);
          threeDispose(scene, [map, planetMat, airMat, ringMat, skyMat, quadMat, rt, renderer]);
        },
      };
    },
  });

  /* gravitySim — a real GPGPU gravitational integrator, not a fragment trick.
   * Particle state (position + velocity) lives in floating-point render targets;
   * once the initial conditions are seeded the CPU never touches a particle again.
   * Two Plummer-softened masses ride a genuine *eccentric* Kepler orbit (Newton
   * iteration on M = E - e sin E each step), so the pair plunges through pericentre
   * once a period and raises fresh tidal bridges and tails; a diffuse Plummer halo
   * at the barycentre keeps stripped material weakly bound; the pointer is a
   * movable third mass. Integration is SYMPLECTIC — kick then drift (v += a(x)dt
   * in one pass, then x += v dt in the next, reading the freshly written velocity).
   * That ordering is the whole ballgame: explicit Euler with the same step pumps in
   * energy every revolution and the disks unwind into numerical junk within
   * seconds, while the symplectic map conserves a shadow Hamiltonian and the orbits
   * stay closed for as long as the tab is open. dt is clamped so a stalled frame
   * cannot blow the integrator up. Light accumulates in a half-float buffer and is
   * tone-mapped in a resolve pass — that is what keeps a huge density range legible
   * instead of clipping every core to a white blob. */
  var GS_QV = "varying vec2 vUv;\nvoid main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
  // Plummer softening: |a| = GM r / (r^2+eps^2)^1.5, bounded as r -> 0, so a
  // particle threading a centre is slung out instead of reaching infinity.
  var GS_FORCE =
    "uniform sampler2D tPos;uniform sampler2D tVel;uniform vec4 uAtt[3];" +
    "uniform float uEps2,uDt,uHalo,uHaloEps2;varying vec2 vUv;void main(){" +
    "vec3 x=texture2D(tPos,vUv).xyz;vec3 v=texture2D(tVel,vUv).xyz;vec3 a=vec3(0.0);" +
    "for(int i=0;i<3;i++){vec3 d=uAtt[i].xyz-x;float rr=dot(d,d)+uEps2;" +
    "a+=d*(uAtt[i].w/(rr*sqrt(rr)));}float hr=dot(x,x)+uHaloEps2;" +
    "a-=x*(uHalo/(hr*sqrt(hr)));gl_FragColor=vec4(v+a*uDt,1.0);}";
  var GS_DRIFT =
    "uniform sampler2D tPos;\nuniform sampler2D tVel;\nuniform float uDt;\nvarying vec2 vUv;\n" +
    "void main(){ gl_FragColor = vec4(texture2D(tPos, vUv).xyz + texture2D(tVel, vUv).xyz * uDt, 1.0); }";
  // Each vertex reads its own texel of the current position/velocity textures.
  // Fast particles are the crowded ones, so shrinking them keeps cores from
  // flattening into featureless discs and lets the faint outer streams read.
  var GS_PTV =
    "uniform sampler2D tPos;uniform sampler2D tVel;uniform float uSize,uVMax,uUseTex,uDpr;" +
    "attribute vec2 aRef;attribute float aSpd;varying float vS;void main(){" +
    "vec3 p=position;float sp=aSpd;" +
    "if(uUseTex>0.5){p=texture2D(tPos,aRef).xyz;sp=length(texture2D(tVel,aRef).xyz);}" +
    "vS=clamp(sp/uVMax,0.0,1.0);vec4 mv=modelViewMatrix*vec4(p,1.0);gl_Position=projectionMatrix*mv;" +
    "gl_PointSize=clamp(uSize*uDpr*(190.0/max(1.0,-mv.z))*(1.2-0.35*vS),1.0,4.5);}";
  var GS_PTF =
    "uniform vec3 uC0,uC1,uC2,uC3;uniform float uGlow,uEnc;varying float vS;void main(){" +
    "vec2 q=gl_PointCoord-0.5;float d=dot(q,q);if(d>0.25)discard;" +
    "float m=exp(-d*13.0)*(1.0-d*4.0);vec3 c=mix(uC0,uC1,smoothstep(0.0,0.34,vS));" +
    "c=mix(c,uC2,smoothstep(0.3,0.68,vS));c=mix(c,uC3,smoothstep(0.62,1.0,vS));" +
    "c*=(0.02+2.4*vS*vS*vS)*uGlow*m;" +
    "if(uEnc>0.5)c=pow(max(c,0.0),vec3(0.4545));gl_FragColor=vec4(c,1.0);}";
  var GS_BG =
    "uniform vec3 uBg,uHalo;uniform float uAsp,uEnc;varying vec2 vUv;void main(){" +
    "vec2 p=vUv-0.5;p.x*=uAsp;float r=length(p);" +
    "vec3 c=uBg+uHalo*(0.0030*exp(-r*r*2.2)+0.0022*exp(-r*4.5));" +
    "if(uEnc>0.5)c=pow(max(c,0.0),vec3(0.4545));gl_FragColor=vec4(c,1.0);}";
  // Quarter-res 25-tap gather: the downsample does most of the blurring, so one
  // pass buys a convincing core glow for almost nothing on software GL.
  var GS_BLOOM =
    "uniform sampler2D tSrc;uniform vec2 uTexel;varying vec2 vUv;void main(){" +
    "vec3 s=vec3(0.0);float wsum=0.0;for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){" +
    "vec2 d=vec2(float(x),float(y));float w=exp(-dot(d,d)*0.32);" +
    "s+=max(texture2D(tSrc,vUv+d*uTexel).rgb,0.0)*w;wsum+=w;}gl_FragColor=vec4(s/wsum,1.0);}";
  // Luminance-weighted Reinhard: compresses the range without bleaching a bright
  // core to pure white the way per-channel clipping does, then encodes sRGB.
  var GS_RESOLVE =
    "uniform sampler2D tSrc;uniform sampler2D tBloom;uniform float uExp,uBloom;varying vec2 vUv;" +
    "void main(){vec3 c=(max(texture2D(tSrc,vUv).rgb,0.0)+texture2D(tBloom,vUv).rgb*uBloom)*uExp;" +
    "float L=dot(c,vec3(0.2126,0.7152,0.0722));c*=(L/(1.0+L))/max(L,1e-5);" +
    "gl_FragColor=vec4(pow(min(c,vec3(1.0)),vec3(0.4545)),1.0);}";
  var GS_STARV = "varying vec3 vN;void main(){vN=normalize(normalMatrix*normal);" +
    "gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}";
  var GS_STARF = "uniform vec3 uC;uniform float uEnc;varying vec3 vN;void main(){" +
    "vec3 c=uC*(0.3+2.2*pow(max(0.0,vN.z),1.5));" +
    "if(uEnc>0.5)c=pow(c,vec3(0.4545));gl_FragColor=vec4(c,1.0);}";

  registerThree("gravitySim", {
    rebuild: ["colors", "mass", "separation", "eccentricity", "softening", "grid"],
    defaults: {
      grid: 160, speed: 1, mass: 9000, separation: 40, eccentricity: 0.45,
      softening: 2.2, pointSize: 1.0, glow: 1, exposure: 1.6, bloom: 0.45, interactive: true,
      colors: ["#2f4bff", "#22d3ee", "#ffd08a", "#fff3df"], background: "#03040a",
    },
    scene: function (T, h) {
      var renderer = threeRenderer(T, h);
      var gl = renderer.getContext();
      // Float colour attachments are not universal. Probe before committing to the
      // GPGPU path — without them every FBO reads back black and the scene dies.
      var gpu = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("WEBGL_color_buffer_float"));
      var o = h.opts, pal = paletteOf(o, ["#2f4bff", "#22d3ee", "#ffd08a", "#fff3df"]);
      var N = gpu ? Math.max(32, Math.min(160, Math.round(o.grid || 160))) : 44, COUNT = N * N;
      // sRGB hex -> linear light, or a #03040a background becomes a blue wash
      function lin(i) {
        var c = pal[Math.round((i / 3) * (pal.length - 1))];
        return new T.Vector3(Math.pow(c.r / 255, 2.2), Math.pow(c.g / 255, 2.2), Math.pow(c.b / 255, 2.2));
      }
      var bc = hexToRgb(o.background || "#03040a");
      var bgv = new T.Vector3(Math.pow(bc.r / 255, 2.2), Math.pow(bc.g / 255, 2.2), Math.pow(bc.b / 255, 2.2));
      var MASS = o.mass || 9000, A = o.separation || 40, EPS = o.softening || 2.2;
      var ECC = Math.max(0, Math.min(0.7, o.eccentricity === undefined ? 0.45 : o.eccentricity));
      var OM = Math.sqrt(2 * MASS / (A * A * A));          // Kepler mean motion
      var HALO = 1.1 * MASS, HEPS = 30, VMAX = Math.sqrt(MASS / (EPS * 1.2)) + 10;
      var RMIN = 1.5, RMAX = A * 0.30, TILT = 0.22, enc = gpu ? 0 : 1;

      // ---- the binary: true Kepler two-body solution, phased to start at apo ----
      var hp = new T.Vector3(), hv = new T.Vector3(), t2 = new T.Vector3();
      function hostAt(tt, out) {
        var Ma = Math.PI + tt * OM, E = Ma, q;
        for (q = 0; q < 5; q++) E -= (E - ECC * Math.sin(E) - Ma) / (1 - ECC * Math.cos(E));
        var r = A * (1 - ECC * Math.cos(E)) * 0.5;
        var nu = Math.atan2(Math.sqrt(1 - ECC * ECC) * Math.sin(E), Math.cos(E) - ECC);
        return out.set(Math.cos(nu) * r, 0, Math.sin(nu) * r);
      }
      hostAt(0, hp); hostAt(0.02, hv); hostAt(-0.02, t2);
      hv.sub(t2).multiplyScalar(25);   // central difference -> host velocity

      // ---- initial conditions: two inclined, near-circular co-moving disks -----
      var P = new Float32Array(COUNT * 4), V = new Float32Array(COUNT * 4);
      var i, k, ct, st;
      for (i = 0; i < COUNT; i++) {
        var sg = (i % 2) === 0 ? 1 : -1;
        var r = RMIN + (RMAX - RMIN) * Math.pow(Math.random(), 0.75);
        var an = Math.random() * Math.PI * 2, zz = (Math.random() + Math.random() - 1) * 0.06 * r;
        // exact circular speed for the softened potential, +-3% scatter
        var vc = Math.sqrt(MASS * r * r / Math.pow(r * r + EPS * EPS, 1.5)) * (0.97 + Math.random() * 0.06);
        var lx = r * Math.cos(an), lz = r * Math.sin(an);
        var wx = -Math.sin(an) * vc, wz = Math.cos(an) * vc;
        ct = Math.cos(TILT * sg); st = Math.sin(TILT * sg); k = i * 4;
        P[k] = lx + sg * hp.x; P[k + 1] = zz * ct - lz * st; P[k + 2] = zz * st + lz * ct + sg * hp.z;
        V[k] = wx + sg * hv.x; V[k + 1] = -wz * st; V[k + 2] = wz * ct + sg * hv.z;
      }

      // ---- GPGPU plumbing -----------------------------------------------------
      var fsScene = new T.Scene(), fsCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      var quadGeo = new T.PlaneGeometry(2, 2), quad = new T.Mesh(quadGeo);
      quad.frustumCulled = false; fsScene.add(quad);
      function mkrt(w, hh, ty) {
        return new T.WebGLRenderTarget(w, hh, { minFilter: T.NearestFilter, magFilter: T.NearestFilter,
          format: T.RGBAFormat, type: ty, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
      }
      function pass(frag, u) {
        return new T.ShaderMaterial({ vertexShader: GS_QV, fragmentShader: frag,
          depthTest: false, depthWrite: false, uniforms: u });
      }
      function dtex(a) {
        var t = new T.DataTexture(a, N, N, T.RGBAFormat, T.FloatType);
        t.minFilter = t.magFilter = T.NearestFilter; t.needsUpdate = true; return t;
      }
      function soft(t) { t.texture.minFilter = t.texture.magFilter = T.LinearFilter; return t; }
      var rtP = null, rtV = null, texP = null, texV = null, forceMat = null, driftMat = null;
      var rtHDR = null, rtBloom = null, resMat = null, bloomMat = null, curP = null, curV = null, wi = 0;
      var att = [new T.Vector4(), new T.Vector4(), new T.Vector4(0, 0, 0, 0)];
      if (gpu) {
        rtP = [mkrt(N, N, T.FloatType), mkrt(N, N, T.FloatType)];
        rtV = [mkrt(N, N, T.FloatType), mkrt(N, N, T.FloatType)];
        texP = dtex(P); texV = dtex(V); curP = texP; curV = texV;
        rtHDR = soft(mkrt(2, 2, T.HalfFloatType)); rtBloom = soft(mkrt(2, 2, T.HalfFloatType));
        forceMat = pass(GS_FORCE, { tPos: { value: null }, tVel: { value: null }, uAtt: { value: att },
          uEps2: { value: EPS * EPS }, uDt: { value: 0 }, uHalo: { value: HALO }, uHaloEps2: { value: HEPS * HEPS } });
        driftMat = pass(GS_DRIFT, { tPos: { value: null }, tVel: { value: null }, uDt: { value: 0 } });
        bloomMat = pass(GS_BLOOM, { tSrc: { value: rtHDR.texture }, uTexel: { value: new T.Vector2(0.01, 0.01) } });
        resMat = pass(GS_RESOLVE, { tSrc: { value: rtHDR.texture }, tBloom: { value: rtBloom.texture },
          uExp: { value: o.exposure || 1.6 }, uBloom: { value: o.bloom === undefined ? 0.45 : o.bloom } });
      }
      var bgMat = pass(GS_BG, { uBg: { value: bgv }, uAsp: { value: 1 },
        uEnc: { value: enc }, uHalo: { value: lin(1).lerp(lin(0), 0.55) } });

      // ---- the visible scene graph -------------------------------------------
      var scene = new T.Scene(), geo = new T.BufferGeometry();
      var cam = new T.PerspectiveCamera(45, 1.7, 1, 900);
      var ref = new Float32Array(COUNT * 2), spd = new Float32Array(COUNT), pos = new Float32Array(COUNT * 3);
      for (i = 0; i < COUNT; i++) {
        ref[i * 2] = ((i % N) + 0.5) / N; ref[i * 2 + 1] = (Math.floor(i / N) + 0.5) / N;
        pos[i * 3] = P[i * 4]; pos[i * 3 + 1] = P[i * 4 + 1]; pos[i * 3 + 2] = P[i * 4 + 2];
      }
      geo.setAttribute("position", new T.BufferAttribute(pos, 3));
      geo.setAttribute("aRef", new T.BufferAttribute(ref, 2));
      geo.setAttribute("aSpd", new T.BufferAttribute(spd, 1));
      var ptMat = new T.ShaderMaterial({
        vertexShader: GS_PTV, fragmentShader: GS_PTF, transparent: true,
        blending: T.AdditiveBlending, depthTest: false, depthWrite: false,
        uniforms: { tPos: { value: null }, tVel: { value: null }, uUseTex: { value: gpu ? 1 : 0 },
          uSize: { value: o.pointSize || 1 }, uVMax: { value: VMAX }, uDpr: { value: h.dpr },
          uGlow: { value: o.glow === undefined ? 1 : o.glow }, uEnc: { value: enc },
          uC0: { value: lin(0) }, uC1: { value: lin(1) }, uC2: { value: lin(2) }, uC3: { value: lin(3) } },
      });
      var pts = new T.Points(geo, ptMat);
      pts.frustumCulled = false; scene.add(pts);
      var starGeo = new T.SphereGeometry(0.8, 14, 10);
      var starMat = new T.ShaderMaterial({ vertexShader: GS_STARV, fragmentShader: GS_STARF,
        blending: T.AdditiveBlending, transparent: true, depthWrite: false,
        uniforms: { uC: { value: lin(3) }, uEnc: { value: enc } } });
      var stars = [new T.Mesh(starGeo, starMat), new T.Mesh(starGeo, starMat)];
      scene.add(stars[0], stars[1]);

      // ---- stepping -----------------------------------------------------------
      var simT = 0, mm = 0, mp = new T.Vector3(), ray = new T.Vector3();
      function attractors() {
        hostAt(simT, hp); att[0].set(hp.x, 0, hp.z, MASS); att[1].set(-hp.x, 0, -hp.z, MASS);
        att[2].set(mp.x, mp.y, mp.z, mm * MASS * 0.85);
        stars[0].position.set(hp.x, 0, hp.z); stars[1].position.set(-hp.x, 0, -hp.z);
      }
      function step(dt) {
        simT += dt; attractors();
        if (!gpu) { cpuStep(dt); return; }
        forceMat.uniforms.tPos.value = curP; forceMat.uniforms.tVel.value = curV;
        forceMat.uniforms.uDt.value = dt; quad.material = forceMat;
        renderer.setRenderTarget(rtV[wi]); renderer.render(fsScene, fsCam);
        driftMat.uniforms.tPos.value = curP; driftMat.uniforms.tVel.value = rtV[wi].texture;
        driftMat.uniforms.uDt.value = dt; quad.material = driftMat;
        renderer.setRenderTarget(rtP[wi]); renderer.render(fsScene, fsCam);
        curV = rtV[wi].texture; curP = rtP[wi].texture; wi = 1 - wi;
        renderer.setRenderTarget(null);
      }
      function cpuStep(dt) {          // identical symplectic map, fallback only
        for (var j = 0; j < COUNT; j++) {
          var q = j * 4, ax = 0, ay = 0, az = 0, m, rr, f, in3;
          for (m = 0; m < 4; m++) {           // 3 masses plus the halo at the origin
            in3 = m < 3;
            var dx = (in3 ? att[m].x : 0) - P[q], dy = (in3 ? att[m].y : 0) - P[q + 1];
            var dz = (in3 ? att[m].z : 0) - P[q + 2];
            rr = dx * dx + dy * dy + dz * dz + (in3 ? EPS * EPS : HEPS * HEPS);
            f = (in3 ? att[m].w : HALO) / (rr * Math.sqrt(rr));
            ax += dx * f; ay += dy * f; az += dz * f;
          }
          V[q] += ax * dt; V[q + 1] += ay * dt; V[q + 2] += az * dt;
          P[q] += V[q] * dt; P[q + 1] += V[q + 1] * dt; P[q + 2] += V[q + 2] * dt;
          pos[j * 3] = P[q]; pos[j * 3 + 1] = P[q + 1]; pos[j * 3 + 2] = P[q + 2];
          spd[j] = Math.sqrt(V[q] * V[q] + V[q + 1] * V[q + 1] + V[q + 2] * V[q + 2]);
        }
        geo.attributes.position.needsUpdate = true; geo.attributes.aSpd.needsUpdate = true;
      }
      // Warm-up runs here, not in draw: reduced motion gets exactly one frame and
      // it has to already show a post-pericentre bridge, not two pristine disks.
      var warm = gpu ? 580 : 110;
      for (i = 0; i < warm; i++) step(1 / 68);

      function aim(t) {
        var a = 1.12 + t * 0.05;
        cam.position.set(Math.sin(a) * 76, 33 + Math.sin(t * 0.09) * 6, Math.cos(a) * 76);
        cam.lookAt(0, 0, 0);
      }
      aim(0);
      return {
        resize: function (w, hh) {
          renderer.setPixelRatio(h.dpr); renderer.setSize(w, hh, false);
          cam.aspect = w / Math.max(1, hh); cam.updateProjectionMatrix();
          bgMat.uniforms.uAsp.value = cam.aspect; ptMat.uniforms.uDpr.value = h.dpr;
          if (rtHDR) {
            var pw = Math.max(2, Math.round(w * h.dpr)), ph = Math.max(2, Math.round(hh * h.dpr));
            var bw = Math.max(2, pw >> 2), bh = Math.max(2, ph >> 2);
            rtHDR.setSize(pw, ph); rtBloom.setSize(bw, bh);
            bloomMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
          }
        },
        update: function (n) {
          if (n.glow !== undefined) ptMat.uniforms.uGlow.value = n.glow;
          if (n.pointSize !== undefined) ptMat.uniforms.uSize.value = n.pointSize;
          if (resMat && n.exposure !== undefined) resMat.uniforms.uExp.value = n.exposure;
          if (resMat && n.bloom !== undefined) resMat.uniforms.uBloom.value = n.bloom;
        },
        draw: function (t, dt) {
          var sdt = Math.min(dt || 1 / 60, 1 / 30) * (o.speed === undefined ? 1 : o.speed);
          // the pointer becomes a third mass; ramping it keeps streams from snapping
          var want = (o.interactive !== false && h.mouse && h.mouse.active) ? 1 : 0;
          if (want) {
            ray.set((h.mouse.x / Math.max(1, h.width)) * 2 - 1, 1 - (h.mouse.y / Math.max(1, h.height)) * 2, 0.5);
            ray.unproject(cam).sub(cam.position).normalize();
            var kk = ray.y < -0.03 ? -cam.position.y / ray.y : 90;
            mp.copy(cam.position).addScaledVector(ray, Math.max(6, Math.min(240, kk)));
          }
          mm += (want - mm) * 0.06;
          if (!h.reduced) { step(sdt * 0.5); step(sdt * 0.5); } else attractors();
          aim(t);
          ptMat.uniforms.tPos.value = curP; ptMat.uniforms.tVel.value = curV;
          renderer.setRenderTarget(gpu ? rtHDR : null);
          quad.material = bgMat; renderer.autoClear = true; renderer.render(fsScene, fsCam);
          renderer.autoClear = false; renderer.render(scene, cam); renderer.autoClear = true;
          if (gpu) {
            quad.material = bloomMat; renderer.setRenderTarget(rtBloom); renderer.render(fsScene, fsCam);
            renderer.setRenderTarget(null);
            quad.material = resMat; renderer.render(fsScene, fsCam);
          }
        },
        destroy: function () {
          var ex = [bgMat, ptMat, starMat, starGeo, quadGeo, renderer];
          if (gpu) ex = ex.concat([rtP[0], rtP[1], rtV[0], rtV[1], rtHDR, rtBloom, texP, texV,
            forceMat, driftMat, bloomMat, resMat]);
          threeDispose(scene, ex);
        },
      };
    },
  });

  var KIT = {
    registerAnimation: registerAnimation,
    registerShader: registerShader,
    registerThree: registerThree,
    threeRenderer: threeRenderer,
    threeDispose: threeDispose,
    paletteOf: paletteOf,
    hexToRgb: hexToRgb,
    rgba: rgba,
    mixRgb: mixRgb,
    rand: rand,
    lerp: lerp,
    clamp: clamp,
    TAU: TAU,
    glsl: GLSL_KIT,
  };

  /* ============================================================
   * UI Components
   * ========================================================== */
  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  // --- Toast ---
  var toastRegions = {};
  function toast(message, options) {
    options = options || {};
    var pos = options.position || "top-right";
    var region = toastRegions[pos];
    if (!region) {
      region = el("div", "gx-toast-region");
      region.setAttribute("data-pos", pos);
      document.body.appendChild(region);
      toastRegions[pos] = region;
    }
    var t = el("div", "gx-toast" + (options.type ? " gx-toast--" + options.type : ""));
    t.innerHTML = (options.icon ? '<span class="gx-toast__icon">' + options.icon + "</span>" : "") +
      '<span class="gx-toast__msg">' + message + "</span>";
    region.appendChild(t);
    requestAnimationFrame(function () { t.classList.add("is-open"); });
    var dur = options.duration == null ? 3200 : options.duration;
    var timer;
    function close() {
      t.classList.remove("is-open");
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 320);
    }
    if (dur > 0) timer = setTimeout(close, dur);
    t.addEventListener("click", function () { clearTimeout(timer); close(); });
    return { close: close };
  }

  // --- Modal ---
  function modal(options) {
    options = options || {};
    var backdrop = el("div", "gx-modal-backdrop");
    var box = el("div", "gx-modal");
    var closable = options.closable !== false;
    var inner = "";
    if (closable) inner += '<button class="gx-btn gx-btn--subtle gx-btn--icon gx-modal__close" aria-label="Close">✕</button>';
    if (options.title) inner += '<h3 class="gx-modal__title">' + options.title + "</h3>";
    inner += '<div class="gx-modal__body">' + (options.html || options.body || "") + "</div>";
    box.innerHTML = inner;
    if (options.actions && options.actions.length) {
      var footer = el("div", "gx-modal__footer");
      options.actions.forEach(function (a) {
        var b = el("button", "gx-btn " + (a.variant ? "gx-btn--" + a.variant : "gx-btn--ghost"), a.label);
        b.addEventListener("click", function () {
          if (a.onClick) a.onClick();
          if (a.close !== false) close();
        });
        footer.appendChild(b);
      });
      box.appendChild(footer);
    }
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    requestAnimationFrame(function () { backdrop.classList.add("is-open"); });

    function close() {
      backdrop.classList.remove("is-open");
      document.removeEventListener("keydown", onKey);
      setTimeout(function () { if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop); }, 320);
      if (options.onClose) options.onClose();
    }
    function onKey(e) { if (e.key === "Escape" && closable) close(); }
    if (closable) {
      document.addEventListener("keydown", onKey);
      backdrop.addEventListener("click", function (e) { if (e.target === backdrop) close(); });
      var x = box.querySelector(".gx-modal__close");
      if (x) x.addEventListener("click", close);
    }
    return { close: close, el: box };
  }

  function confirm(message, options) {
    options = options || {};
    return new Promise(function (res) {
      modal({
        title: options.title || "Confirm",
        body: message,
        closable: true,
        onClose: function () { res(false); },
        actions: [
          { label: options.cancelLabel || "Cancel", variant: "ghost", onClick: function () { res(false); } },
          { label: options.okLabel || "OK", variant: "primary", onClick: function () { res(true); } },
        ],
      });
    });
  }

  // --- Tooltip ---
  var activeTip = null;
  function bindTooltip(node) {
    function show() {
      hideTip();
      var tip = el("div", "gx-tooltip", node.getAttribute("data-gx-tooltip"));
      document.body.appendChild(tip);
      var r = node.getBoundingClientRect();
      var tr = tip.getBoundingClientRect();
      var pos = node.getAttribute("data-gx-tooltip-pos") || "top";
      var x = r.left + r.width / 2 - tr.width / 2, y = r.top - tr.height - 8;
      if (pos === "bottom") y = r.bottom + 8;
      if (pos === "left") { x = r.left - tr.width - 8; y = r.top + r.height / 2 - tr.height / 2; }
      if (pos === "right") { x = r.right + 8; y = r.top + r.height / 2 - tr.height / 2; }
      tip.style.left = clamp(x, 4, window.innerWidth - tr.width - 4) + "px";
      tip.style.top = Math.max(4, y) + "px";
      requestAnimationFrame(function () { tip.classList.add("is-open"); });
      activeTip = tip;
    }
    node.addEventListener("mouseenter", show);
    node.addEventListener("focus", show);
    node.addEventListener("mouseleave", hideTip);
    node.addEventListener("blur", hideTip);
  }
  function hideTip() {
    if (activeTip) { var t = activeTip; activeTip = null; t.classList.remove("is-open"); setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 180); }
  }

  // --- Tabs ---
  function bindTabs(root) {
    var list = root.querySelector(".gx-tabs__list");
    if (!list) return;
    var tabs = [].slice.call(root.querySelectorAll(".gx-tab"));
    var panels = [].slice.call(root.querySelectorAll(".gx-tab-panel"));
    var indicator = list.querySelector(".gx-tabs__indicator") || el("div", "gx-tabs__indicator");
    if (!indicator.parentNode) list.appendChild(indicator);
    function select(i) {
      tabs.forEach(function (tb, j) {
        tb.setAttribute("aria-selected", j === i ? "true" : "false");
        if (panels[j]) panels[j].hidden = j !== i;
      });
      var tb = tabs[i];
      indicator.style.width = tb.offsetWidth + "px";
      indicator.style.transform = "translateX(" + tb.offsetLeft + "px)";
    }
    tabs.forEach(function (tb, i) { tb.addEventListener("click", function () { select(i); }); });
    var init = tabs.findIndex(function (tb) { return tb.getAttribute("aria-selected") === "true"; });
    select(init < 0 ? 0 : init);
  }

  // --- Accordion ---
  function bindAccordion(root) {
    var single = root.getAttribute("data-gx-accordion") !== "multi";
    var items = [].slice.call(root.querySelectorAll(".gx-accordion__item"));
    items.forEach(function (item) {
      var header = item.querySelector(".gx-accordion__header");
      var panel = item.querySelector(".gx-accordion__panel");
      if (!header || !panel) return;
      header.addEventListener("click", function () {
        var open = item.classList.contains("is-open");
        if (single) items.forEach(function (it) { it.classList.remove("is-open"); var p = it.querySelector(".gx-accordion__panel"); if (p) p.style.maxHeight = null; });
        if (!open) { item.classList.add("is-open"); panel.style.maxHeight = panel.scrollHeight + "px"; }
        else { item.classList.remove("is-open"); panel.style.maxHeight = null; }
      });
    });
  }

  // --- Dropdown ---
  function bindDropdown(root) {
    var trigger = root.querySelector("[data-gx-dropdown-trigger]") || root.querySelector(".gx-btn");
    if (!trigger) return;
    trigger.addEventListener("click", function (e) {
      e.stopPropagation();
      root.classList.toggle("is-open");
    });
    document.addEventListener("click", function () { root.classList.remove("is-open"); });
  }

  // --- Ripple ---
  function bindRipple(node) {
    node.addEventListener("click", function (e) {
      var r = node.getBoundingClientRect();
      var size = Math.max(r.width, r.height);
      var ink = el("span", "gx-ripple");
      ink.style.width = ink.style.height = size + "px";
      ink.style.left = (e.clientX - r.left - size / 2) + "px";
      ink.style.top = (e.clientY - r.top - size / 2) + "px";
      node.appendChild(ink);
      setTimeout(function () { if (ink.parentNode) ink.parentNode.removeChild(ink); }, 650);
    });
  }

  // --- Spotlight cards ---
  function bindSpotlight(node) {
    node.addEventListener("pointermove", function (e) {
      var r = node.getBoundingClientRect();
      node.style.setProperty("--gx-mx", (e.clientX - r.left) + "px");
      node.style.setProperty("--gx-my", (e.clientY - r.top) + "px");
    });
  }

  // --- Scroll reveal ---
  function bindReveal(nodes) {
    if (typeof IntersectionObserver === "undefined") {
      nodes.forEach(function (n) { n.classList.add("is-visible"); });
      return;
    }
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          var delay = en.target.getAttribute("data-gx-reveal-delay");
          if (delay) en.target.style.transitionDelay = delay + "ms";
          en.target.classList.add("is-visible");
          obs.unobserve(en.target);
        }
      });
    }, { threshold: 0.12 });
    nodes.forEach(function (n) { obs.observe(n); });
  }

  // --- Segmented control ---
  function bindSegmented(root) {
    var opts = [].slice.call(root.querySelectorAll(".gx-segmented__option"));
    function select(i) {
      opts.forEach(function (o, j) {
        o.setAttribute("aria-checked", j === i ? "true" : "false");
        var panelSel = o.getAttribute("data-gx-target");
        if (panelSel) { var panel = document.querySelector(panelSel); if (panel) panel.hidden = j !== i; }
      });
      emit(root, "gx:change", { index: i, value: opts[i].textContent });
    }
    opts.forEach(function (o, i) { o.addEventListener("click", function () { select(i); }); });
    var init = opts.findIndex(function (o) { return o.getAttribute("aria-checked") === "true"; });
    if (opts.length) select(init < 0 ? 0 : init);
  }

  // --- Popover (click toggle) ---
  function bindPopover(node) {
    var sel = node.getAttribute("data-gx-popover-target");
    var pop = sel ? document.querySelector(sel) : node.nextElementSibling;
    if (!pop || !pop.classList.contains("gx-popover")) return;
    var host = node.parentNode;
    if (window.getComputedStyle(host).position === "static") host.style.position = "relative";
    node.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = pop.classList.toggle("is-open");
      if (open) {
        var others = document.querySelectorAll(".gx-popover.is-open");
        [].forEach.call(others, function (p) { if (p !== pop) p.classList.remove("is-open"); });
      }
    });
    document.addEventListener("click", function (e) { if (!pop.contains(e.target) && e.target !== node) pop.classList.remove("is-open"); });
  }

  // --- Rating (interactive stars) ---
  function bindRating(root) {
    var max = parseInt(root.getAttribute("data-gx-rating") || "5", 10);
    var value = parseInt(root.getAttribute("data-gx-value") || "0", 10);
    var stars = [];
    root.innerHTML = "";
    for (var i = 1; i <= max; i++) {
      var s = el("span", "gx-rating__star", "★");
      s.dataset.v = i; root.appendChild(s); stars.push(s);
    }
    function paint(v) { stars.forEach(function (s, i) { s.classList.toggle("is-active", i < v); }); }
    paint(value);
    root.addEventListener("mousemove", function (e) { if (e.target.dataset.v) paint(+e.target.dataset.v); });
    root.addEventListener("mouseleave", function () { paint(value); });
    root.addEventListener("click", function (e) {
      if (e.target.dataset.v) { value = +e.target.dataset.v; paint(value); root.setAttribute("data-gx-value", value); emit(root, "gx:change", { value: value }); }
    });
  }

  // --- Copy to clipboard ---
  function bindCopy(node) {
    node.addEventListener("click", function () {
      var text = node.getAttribute("data-gx-copy");
      if (!text) { var sel = node.getAttribute("data-gx-copy-target"); var t = sel && document.querySelector(sel); text = t ? (t.value != null ? t.value : t.textContent) : ""; }
      if (navigator.clipboard) navigator.clipboard.writeText(text);
      toast(node.getAttribute("data-gx-copy-msg") || "Copied to clipboard", { type: "success", duration: 1600 });
    });
  }

  // --- Chip remove (event delegation, bound once) ---
  var chipDelegated = false;
  function bindChipRemoval() {
    if (chipDelegated || !hasDOM) return; chipDelegated = true;
    document.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest(".gx-chip__close");
      if (btn) { var chip = btn.closest(".gx-chip"); if (chip) chip.parentNode && chip.parentNode.removeChild(chip); }
    });
  }

  // --- Drawer ---
  function drawer(options) {
    options = options || {};
    var side = options.side || "right";
    var backdrop = el("div", "gx-drawer-backdrop");
    var panel = el("div", "gx-drawer gx-drawer--" + side);
    var inner = "";
    if (options.title) inner += '<h3 class="gx-modal__title" style="margin:0">' + options.title + "</h3>";
    inner += '<div class="gx-drawer__body" style="flex:1;overflow:auto;color:var(--gx-text-soft)">' + (options.html || options.body || "") + "</div>";
    panel.innerHTML = inner;
    if (options.actions && options.actions.length) {
      var footer = el("div", "gx-row");
      options.actions.forEach(function (a) {
        var b = el("button", "gx-btn " + (a.variant ? "gx-btn--" + a.variant : "gx-btn--ghost"), a.label);
        b.addEventListener("click", function () { if (a.onClick) a.onClick(); if (a.close !== false) close(); });
        footer.appendChild(b);
      });
      panel.appendChild(footer);
    }
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    requestAnimationFrame(function () { backdrop.classList.add("is-open"); });
    function close() {
      backdrop.classList.remove("is-open");
      document.removeEventListener("keydown", onKey);
      setTimeout(function () { if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop); }, 320);
      if (options.onClose) options.onClose();
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    document.addEventListener("keydown", onKey);
    backdrop.addEventListener("click", function (e) { if (e.target === backdrop) close(); });
    return { close: close, el: panel };
  }

  /* ============================================================
   * Theming
   * ========================================================== */
  function theme(value) {
    if (!hasDOM) return;
    if (typeof value === "string") {
      document.documentElement.setAttribute("data-galaxy-theme", value);
    } else if (value && typeof value === "object") {
      var root = document.documentElement;
      Object.keys(value).forEach(function (k) {
        var name = k.indexOf("--") === 0 ? k : "--gx-" + k.replace(/[A-Z]/g, function (m) { return "-" + m.toLowerCase(); });
        root.style.setProperty(name, value[k]);
      });
    }
  }
  function toggleTheme() {
    var cur = document.documentElement.getAttribute("data-galaxy-theme") || "dark";
    theme(cur === "dark" ? "light" : "dark");
    return document.documentElement.getAttribute("data-galaxy-theme");
  }

  /* ============================================================
   * Auto-init (declarative usage via data-attributes)
   * ========================================================== */
  function parseValue(v) {
    if (v === "true") return true;
    if (v === "false") return false;
    if (v !== "" && !isNaN(Number(v))) return Number(v);
    if (v.indexOf(",") >= 0) return v.split(",").map(function (s) { return s.trim(); });
    return v;
  }
  function dataOptions(node, prefix) {
    var opts = {};
    [].forEach.call(node.attributes, function (attr) {
      if (attr.name.indexOf(prefix) === 0 && attr.name !== prefix) {
        var key = attr.name.slice(prefix.length + 1).replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); });
        opts[key] = parseValue(attr.value);
      }
    });
    return opts;
  }

  var mounted = [];
  function autoInit(scope) {
    if (!hasDOM) return;
    scope = scope || document;
    // Animations: <div data-galaxy="nebula" data-galaxy-speed="1.5">
    [].forEach.call(scope.querySelectorAll("[data-galaxy]"), function (node) {
      if (node.__gxMounted) return;
      var type = node.getAttribute("data-galaxy");
      if (!animations[type]) return;
      node.__gxMounted = true;
      mounted.push(mountAnimation(type, node, dataOptions(node, "data-galaxy")));
    });
    // Components
    [].forEach.call(scope.querySelectorAll("[data-gx-tooltip]"), bindTooltip);
    [].forEach.call(scope.querySelectorAll("[data-gx-tabs]"), bindTabs);
    [].forEach.call(scope.querySelectorAll("[data-gx-accordion]"), bindAccordion);
    [].forEach.call(scope.querySelectorAll("[data-gx-dropdown]"), bindDropdown);
    [].forEach.call(scope.querySelectorAll("[data-gx-ripple], .gx-btn"), bindRipple);
    [].forEach.call(scope.querySelectorAll(".gx-card--spotlight"), bindSpotlight);
    [].forEach.call(scope.querySelectorAll("[data-gx-segmented]"), bindSegmented);
    [].forEach.call(scope.querySelectorAll("[data-gx-popover]"), bindPopover);
    [].forEach.call(scope.querySelectorAll("[data-gx-rating]"), bindRating);
    [].forEach.call(scope.querySelectorAll("[data-gx-copy], [data-gx-copy-target]"), bindCopy);
    bindChipRemoval();
    var reveals = [].slice.call(scope.querySelectorAll(".gx-reveal, [data-gx-reveal]"));
    if (reveals.length) bindReveal(reveals);
    // Modal triggers: <button data-gx-modal-target="#tpl">
    [].forEach.call(scope.querySelectorAll("[data-gx-modal-target]"), function (node) {
      if (node.__gxBound) return; node.__gxBound = true;
      node.addEventListener("click", function () {
        var tpl = document.querySelector(node.getAttribute("data-gx-modal-target"));
        modal({ title: node.getAttribute("data-gx-modal-title") || "", html: tpl ? tpl.innerHTML : "" });
      });
    });
    // Drawer triggers: <button data-gx-drawer-target="#tpl" data-gx-drawer-side="right">
    [].forEach.call(scope.querySelectorAll("[data-gx-drawer-target]"), function (node) {
      if (node.__gxBound) return; node.__gxBound = true;
      node.addEventListener("click", function () {
        var tpl = document.querySelector(node.getAttribute("data-gx-drawer-target"));
        drawer({ title: node.getAttribute("data-gx-drawer-title") || "", side: node.getAttribute("data-gx-drawer-side") || "right", html: tpl ? tpl.innerHTML : "" });
      });
    });
  }

  if (hasDOM) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () { autoInit(document); });
    } else {
      autoInit(document);
    }
  }

  /* ============================================================
   * scrollScene — bind scroll progress to a crossfading sequence of scenes.
   * The GalaxyJS answer to scroll-driven timelines, at the SCENE level.
   *
   * Galaxy.scrollScene(stickyStage, {
   *   scenes: ['galaxyMerge', { type: 'quasar', options: {...} }, ...],
   *   track: '#hero',          // tall element whose scroll drives progress (default: stage.parentNode)
   *   onProgress: (p, i, s) => {},
   *   reducedScene: 0          // which scene to show as a static frame under prefers-reduced-motion
   * })
   *
   * Only the (at most two) crossfading scenes are display:block at a time, so the
   * engine's own IntersectionObserver runs exactly those and pauses the rest — no
   * extra rAF, battery-friendly. Reduced-motion: one static representative frame.
   * ========================================================== */
  function scrollScene(target, config) {
    var stage = resolve(target);
    if (!stage) throw new Error("GalaxyJS: scrollScene target not found");
    config = config || {};
    var list = (config.scenes || []).map(function (s) { return typeof s === "string" ? { type: s } : s; });
    if (!list.length) throw new Error("GalaxyJS: scrollScene needs at least one scene");

    var track = config.track ? resolve(config.track) : (stage.parentNode || stage);
    stage.classList.add("gx-scrollscene");

    var layers = list.map(function (s, i) {
      var layer = document.createElement("div");
      layer.className = "gx-scrollscene__layer";
      layer.style.cssText = "position:absolute;inset:0;opacity:" + (i === 0 ? 1 : 0) +
        ";transition:opacity .2s linear;display:" + (i < 2 ? "block" : "none") + ";";
      stage.appendChild(layer);
      var ctrl = mountAnimation(s.type, layer, Object.assign({ autoplay: false }, s.options || {}));
      return { layer: layer, ctrl: ctrl, type: s.type };
    });

    var n = list.length;
    var lastP = -1, scheduled = false, dead = false;

    function progress() {
      if (!hasDOM) return 0;
      var r = track.getBoundingClientRect();
      var vh = window.innerHeight || document.documentElement.clientHeight || 1;
      var scrollable = r.height - vh;
      if (scrollable <= 0) return 0;
      return Math.max(0, Math.min(1, (-r.top) / scrollable));
    }

    function apply(p) {
      var pos = p * (n - 1);
      var idx = Math.min(n - 1, Math.floor(pos));
      var frac = pos - idx;
      for (var i = 0; i < n; i++) {
        var op = 0, vis = false;
        if (i === idx) { op = idx < n - 1 ? 1 - frac : 1; vis = true; }
        else if (i === idx + 1) { op = frac; vis = true; }
        var L = layers[i].layer;
        L.style.display = vis ? "block" : "none"; // engine IO runs only the visible (crossfading) pair
        L.style.opacity = op;
      }
      if (typeof config.onProgress === "function") {
        var active = (frac >= 0.5 && idx < n - 1) ? idx + 1 : idx;
        config.onProgress(p, active, list[active]);
      }
    }

    // Reduced-motion: show one representative static frame, no scroll binding.
    if (prefersReduced) {
      var rIdx = Math.min(n - 1, config.reducedScene != null ? config.reducedScene : 0);
      layers.forEach(function (l, i) { l.layer.style.display = i === rIdx ? "block" : "none"; l.layer.style.opacity = i === rIdx ? 1 : 0; });
      try { layers[rIdx].ctrl.start(); } catch (e) {}
      if (typeof config.onProgress === "function") config.onProgress(0, rIdx, list[rIdx]);
      return { el: stage, layers: layers, progress: function () { return 0; }, destroy: destroy };
    }

    function tick() { scheduled = false; if (dead) return; var p = progress(); if (Math.abs(p - lastP) < 0.0008) return; lastP = p; apply(p); }
    function schedule() { if (!scheduled && hasDOM) { scheduled = true; requestAnimationFrame(tick); } }
    if (hasDOM) {
      window.addEventListener("scroll", schedule, { passive: true });
      window.addEventListener("resize", schedule, { passive: true });
    }
    apply(progress());

    function destroy() {
      dead = true;
      if (hasDOM) { window.removeEventListener("scroll", schedule); window.removeEventListener("resize", schedule); }
      layers.forEach(function (l) { try { l.ctrl.destroy(); } catch (e) {} if (l.layer.parentNode) l.layer.parentNode.removeChild(l.layer); });
      stage.classList.remove("gx-scrollscene");
    }

    return { el: stage, layers: layers, progress: progress, destroy: destroy };
  }

  /* ============================================================
   * Public API
   * ========================================================== */
  var Galaxy = {
    version: VERSION,
    create: function (type, target, options) { return mountAnimation(type, target, options); },
    scrollScene: scrollScene,
    register: function (name, def) { registerAnimation(name, def); return Galaxy; },
    /* Write your own scenes with the same helpers the built-in ones use. */
    extend: function (fn) { fn(KIT); return Galaxy; },
    list: function () { return Object.keys(animations); },
    defaults: function (name) { return animations[name] ? Object.assign({}, animations[name].defaults) : null; },
    /* Which tier draws this one: "2d" | "webgl2" | "three". */
    rendererOf: function (name) { return animations[name] ? animations[name].renderer : null; },
    /* Hand in your own three.js so the optional scenes never touch the network. */
    useThree: function (T) { threeMod = T; return Galaxy; },
    autoInit: autoInit,
    // components
    toast: toast,
    modal: modal,
    confirm: confirm,
    drawer: drawer,
    tooltip: bindTooltip,
    tabs: bindTabs,
    accordion: bindAccordion,
    dropdown: bindDropdown,
    segmented: bindSegmented,
    popover: bindPopover,
    rating: bindRating,
    copy: bindCopy,
    ripple: bindRipple,
    reveal: function (nodes) { bindReveal([].slice.call(typeof nodes === "string" ? document.querySelectorAll(nodes) : nodes)); },
    // theming
    theme: theme,
    toggleTheme: toggleTheme,
    // lifecycle
    destroyAll: function () { mounted.forEach(function (m) { try { m.destroy(); } catch (e) {} }); mounted = []; },
    prefersReducedMotion: prefersReduced,
  };

  return Galaxy;
});
