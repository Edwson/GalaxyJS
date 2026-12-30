(function () {
  'use strict';
  // [name, title, sentence, group, plate width, sliders{option:[label,min,max]}]
  var S = [
    ['eventHorizon', 'Event horizon', 'Light bent around a black hole. Every pixel follows one photon through curved space.', 'Gravity', 'w12', { tilt: ['Tilt', 0.05, 1.2], spin: ['Disk speed', 0, 3], exposure: ['Exposure', 0.3, 1.8] }],
    ['relativisticJets', 'Relativistic jets', 'Two beams at 96% of light speed. The one aimed at you looks far brighter.', 'Gravity', 'w8', { beta: ['Jet speed', 0.5, 0.99], tilt: ['Tilt', 0, 1.5], knots: ['Knots', 1, 10, 1] }],
    ['wormhole', 'Wormhole', 'The disc in the middle is another sky, seen through the throat.', 'Gravity', '', { throat: ['Throat', 0.4, 1.8], speed: ['Speed', 0, 4], exposure: ['Exposure', 0.4, 2] }],
    ['inspiral', 'Inspiral', 'Two compact masses ring the space around them as they close in.', 'Gravity', '', { amplitude: ['Wave height', 0.2, 2], speed: ['Speed', 0, 2.5] }],
    ['lensing', 'Lensing', 'A cluster of galaxies bends the light of everything behind it into arcs. Move the pointer to carry the cluster.', 'Gravity', 'w8', { mass: ['Mass', 0, 2.5], density: ['Galaxies', 0.3, 1.5], exposure: ['Exposure', 0.4, 2] }],

    ['starSurface', 'Star surface', 'A star in hydrogen light, with fibrils, dark filaments and flares off the edge.', 'Stars', 'w6', { activity: ['Activity', 0, 1.8], speed: ['Speed', 0, 5], exposure: ['Exposure', 0.4, 2] }],
    ['eclipse', 'Eclipse', 'Totality. Wait for the diamond ring when the sun comes back.', 'Stars', 'w6', { corona: ['Corona', 0.3, 2], speed: ['Speed', 0, 3] }],
    ['supernova', 'Supernova', 'What is left of a star. Red is hydrogen, blue-green is oxygen.', 'Stars', '', { density: ['Density', 0.3, 2], speed: ['Turn', 0, 6], exposure: ['Exposure', 0.4, 2] }],
    ['pulsar', 'Pulsar', 'A neutron star sweeping two beams around its magnetic field.', 'Stars', '', { speed: ['Speed', 0, 4], tilt: ['Beam angle', 0, 1.4], exposure: ['Exposure', 0.4, 2] }],
    ['starForge', 'Star forge', 'Drag to sweep up dust. Leave it alone and it collapses into a star with planets.', 'Stars', '', { maxSystems: ['Systems', 1, 6, 1], formation: ['Formation', 0.4, 2.5], speed: ['Speed', 0.2, 3] }],

    ['molecularCloud', 'Molecular cloud', 'A cloud lit from inside by a star that has only just formed.', 'Gas and dust', 'w8', { density: ['Density', 3, 16], emission: ['Star light', 0.3, 3], spin: ['Turn', 0, 0.6] }],
    ['volumetricNebula', 'Nebula', 'Glowing gas you can see into. The pointer moves the light.', 'Gas and dust', '', { density: ['Density', 0.4, 2], absorption: ['Absorption', 0.2, 3], anisotropy: ['Scatter', 0, 0.85] }],
    ['dustLanes', 'Dust lanes', 'Dust in front of a bright field, reddening what passes through.', 'Gas and dust', '', { density: ['Density', 0.2, 2.5], extinction: ['Extinction', 0.3, 2.5], speed: ['Speed', 0, 5] }],
    ['protoplanetary', 'Young system', 'A disk around a new star. The dark rings are where planets are clearing a path.', 'Gas and dust', 'w8', { tilt: ['Tilt', 0, 1.4], speed: ['Speed', 0, 5], exposure: ['Exposure', 0.4, 2] }],

    ['ringedWorld', 'Ringed world', 'The rings shade the planet, and the planet shades the rings.', 'Planets', 'w12', { sunElev: ['Sun height', 3, 40], haze: ['Haze', 0, 1], spin: ['Spin', 0, 0.4] }],
    ['atmosphere', 'Atmosphere', 'Sunrise from orbit, with city lights still on below.', 'Planets', 'w6', { haze: ['Haze', 0, 3], speed: ['Speed', 0, 5], exposure: ['Exposure', 0.4, 2] }],
    ['aurora', 'Aurora', 'Curtains of light, green low down and red higher up, over a still lake.', 'Planets', 'w6', { height: ['Height', 0.4, 2], speed: ['Speed', 0, 4], exposure: ['Exposure', 0.4, 2] }],

    ['spiralForge', 'Spiral galaxy', '340,000 stars, each on its own orbit.', 'Deep sky', 'w8', { arms: ['Arms', 2, 5, 1], pitch: ['Arm pitch', 0.2, 0.9], tilt: ['Tilt', 5, 80] }],
    ['gravitySim', 'Colliding galaxies', 'Two disks pull each other apart. The pointer is a third mass.', 'Deep sky', '', { mass: ['Mass', 3000, 16000], glow: ['Glow', 0.3, 2], speed: ['Speed', 0.2, 2.5] }],
    ['starfield', 'Milky Way', 'Our own galaxy from a dark site, edge on.', 'Deep sky', 'w8', { twinkle: ['Twinkle', 0, 3], speed: ['Drift', 0, 12], exposure: ['Exposure', 0.4, 2] }],
    ['comets', 'Comet', 'The blue tail is gas and points away from the sun. The pale one is dust and lags behind.', 'Deep sky', '', { tail: ['Tail', 0.4, 2], speed: ['Speed', 0, 4], exposure: ['Exposure', 0.4, 2] }],
    ['warp', 'Warp', 'Stars stretched past the window, bluer ahead and redder behind.', 'Deep sky', 'w8', { stretch: ['Stretch', 0.1, 2.5], density: ['Stars', 0.2, 1], speed: ['Speed', 0.1, 4] }],
    ['oscilloscope', 'Oscilloscope', 'Not space, but the instrument on the bench: slowly changing curves on phosphor.', 'Deep sky', '', { speed: ['Speed', 0.1, 3] }]
  ];
  var $ = function (s) { return document.querySelector(s); };
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var stage = $('#stage'), strip = $('#strip'), tune = $('#tune'), snippet = $('#snippet');
  var cur = -1, inst = null, layer = null, set = {}, how = 'cdn';
  var V = Galaxy.version;

  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function lit(v) { return Array.isArray(v) ? '[' + v.map(function (c) { return "'" + c + "'"; }).join(', ') + ']' : String(v); }
  function code() {
    var n = S[cur][0], keys = Object.keys(set), three = Galaxy.rendererOf(n) === 'three';
    var o = keys.length ? ', { ' + keys.map(function (k) { return k + ': ' + lit(set[k]); }).join(', ') + ' }' : '';
    var call = "Galaxy.create('" + n + "', '#sky'" + o + ')';
    var base = 'https://edwson.github.io/GalaxyJS/';
    var tags = '<link rel="stylesheet"\n  href="' + base + 'galaxy.min.css">\n<script\n  src="' + base + 'galaxy.min.js"></' + 'script>\n\n';
    if (how === 'npm') return 'npm install github:Edwson/GalaxyJS\n\nimport Galaxy from "galaxyjs"\nimport "galaxyjs/galaxy.css"\n\n' + call;
    if (how === 'html') return tags + '<div data-galaxy="' + n + '"' + keys.map(function (k) {
      return '\n  data-galaxy-' + k.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }) + '="' + (Array.isArray(set[k]) ? set[k].join(',') : set[k]) + '"';
    }).join('') + '\n  style="height: 100vh"></div>';
    return tags + '<div id="sky" style="height: 100vh"></div>\n\n<script>\n  ' + call + (three ? '  // also loads three.js' : '') + '\n</' + 'script>';
  }
  function sync() { snippet.innerHTML = esc(code()); }

  function controls(i) {
    var d = Galaxy.defaults(S[i][0]), h = '';
    Object.keys(S[i][5]).forEach(function (k) {
      var r = S[i][5][k], st = r[3] || (r[2] - r[1]) / 100;
      h += '<label><span>' + r[0] + '</span><input type="range" name="' + k + '" min="' + r[1] + '" max="' + r[2] + '" step="' + st + '" value="' + d[k] + '"></label>';
    });
    if (d.colors) h += '<div class="crow"><label><span>Colours</span><span class="cols">' + d.colors.slice(0, 4).map(function (c, j) {
      return '<input type="color" data-i="' + j + '" value="' + c + '" aria-label="Colour ' + (j + 1) + '">';
    }).join('') + '</span></label></div>';
    var small = matchMedia('(max-width:600px)').matches;
    tune.innerHTML = small ? '<details><summary>Adjust</summary>' + h + '</details>' : h;
  }

  var token = 0;
  function show(i, push) {
    i = (i + S.length) % S.length;
    if (i === cur) return;
    cur = i; set = {};
    var s = S[i], my = ++token;
    $('#title').textContent = s[1]; $('#note').textContent = s[2];
    [].forEach.call(strip.children, function (b, j) { b.setAttribute('aria-selected', j === i); });
    var b = strip.children[i];
    strip.scrollTo({ left: b.offsetLeft - strip.clientWidth / 2 + b.offsetWidth / 2, behavior: still ? 'auto' : 'smooth' });
    controls(i); sync();
    var old = layer, oldInst = inst;
    stage.style.backgroundImage = 'url(site/shots/' + s[0] + '.webp)';
    if (old) { old.classList.remove('on'); }
    setTimeout(function () { if (oldInst) oldInst.destroy(); if (old) old.remove(); }, old ? 900 : 0);
    layer = document.createElement('div'); layer.className = 'layer'; stage.appendChild(layer);
    inst = Galaxy.create(s[0], layer, {});
    var l = layer, t3 = Galaxy.rendererOf(s[0]) === 'three', n = 0;
    // three.js arrives late, so keep the still up until it is really drawing
    (function wait() {
      if (my !== token) return;
      if (++n < (t3 ? 90 : 12)) return requestAnimationFrame(wait);
      l.classList.add('on');
    })();
    if (push) history.replaceState(null, '', '#' + s[0]);
  }

  tune.addEventListener('submit', function (e) { e.preventDefault(); });
  tune.addEventListener('input', function (e) {
    var el = e.target, o = {};
    if (el.type === 'color') {
      var c = Galaxy.defaults(S[cur][0]).colors.slice();
      [].forEach.call(tune.querySelectorAll('[type=color]'), function (x) { c[+x.dataset.i] = x.value; });
      o.colors = c;
    } else o[el.name] = +(+el.value).toFixed(3);
    Object.assign(set, o); inst.update(o); sync();
  });

  S.forEach(function (s, i) {
    var b = document.createElement('button');
    b.type = 'button'; b.tabIndex = -1; b.setAttribute('role', 'option'); b.setAttribute('aria-label', s[1]); b.title = s[1];
    b.style.backgroundImage = 'url(site/shots/s/' + s[0] + '.webp)';
    b.onclick = function () { show(i, true); };
    strip.appendChild(b);
  });
  strip.addEventListener('keydown', function (e) {
    var d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d) { e.preventDefault(); show(cur + d, true); }
  });

  var box = $('#plates'), group = '', grid;
  S.forEach(function (s, i) {
    if (s[3] !== group) {
      group = s[3]; grid = document.createElement('div'); grid.className = 'plates';
      grid.innerHTML = '<h3>' + group + '</h3>'; box.appendChild(grid);
    }
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'plate ' + s[4];
    b.innerHTML = '<img src="site/shots/' + s[0] + '.webp" width="1280" height="800" loading="lazy" alt=""><b>' + s[1] + '</b><span>' + s[2] + '</span>';
    b.onclick = function () { show(i, true); $('#view').scrollIntoView(); strip.focus({ preventScroll: true }); };
    grid.appendChild(b);
  });

  $('#how').addEventListener('click', function (e) { var v = e.target.dataset.v; if (v) { how = v; sync(); } });
  $('#copy').onclick = function () {
    var b = this;
    navigator.clipboard.writeText(code()).then(function () { b.textContent = 'Copied'; }, function () { b.textContent = 'Could not copy. Select the code instead.'; })
      .then(function () { setTimeout(function () { b.textContent = 'Copy code'; }, 1800); });
  };
  [].forEach.call(document.querySelectorAll('[data-count]'), function (n) { n.textContent = Galaxy.list().length; });
  $('#ver').textContent = V;

  /* ---- write your own ---- */
  var START = [
    'void main() {',
    '  vec2 p = view();                       // -0.5 to 0.5, square pixels',
    '  float t = uTime;',
    '',
    '  // a planet, lit from the upper left',
    '  float r = length(p) / 0.32;',
    '  vec3 col = stars(normalize(vec3(p, -1.0)), 1.0);',
    '',
    '  if (r < 1.0) {',
    '    vec3 n = vec3(p / 0.32, sqrt(1.0 - r * r));',
    '    vec3 q = n;',
    '    q.xz *= rot(t * 0.12);               // spin it',
    '    float land = fbm(q * 2.6, 7);',
    '    vec3 c = mix(vec3(0.02, 0.05, 0.11), vec3(0.55, 0.30, 0.16),',
    '                 smoothstep(0.46, 0.56, land));',
    '    float light = max(dot(n, normalize(vec3(-0.6, 0.5, 0.45))), 0.0);',
    '    col = c * light * 1.1;',
    '    col += vec3(0.25, 0.5, 1.0) * pow(1.0 - n.z, 3.0) * light;',
    '  }',
    '  fragColor = vec4(tone(col), 1.0);',
    '}'
  ].join('\n');
  var src = $('#src'), err = $('#err'), lab = null, K, gl, timer;
  Galaxy.extend(function (k) { K = k; });
  src.value = START;
  var PRE = '#version 300 es\nprecision highp float;\nuniform vec2 uResolution;\nuniform float uTime;\nuniform vec3 uMouse;\nout vec4 fragColor;\n';
  function check(body) {
    gl = gl || document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'This browser has no WebGL 2, so the preview cannot run here.';
    var head = PRE + K.glsl + '\n', sh = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(sh, head + body); gl.compileShader(sh);
    var ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS), log = gl.getShaderInfoLog(sh) || '';
    gl.deleteShader(sh);
    if (ok) return /void\s+main/.test(body) ? '' : 'It needs a main() function.';
    var skip = head.split('\n').length - 1, m = /ERROR:\s*\d+:(\d+):\s*(.*)/.exec(log);
    return m ? 'Line ' + Math.max(1, m[1] - skip) + ': ' + m[2] : 'That does not compile.';
  }
  function run() {
    var e = check(src.value); err.textContent = e;
    if (e) return;
    var body = src.value;
    K.registerShader('__lab', { defaults: { interactive: true }, staticTime: 6, startAt: 6, fragment: K.glsl + '\n' + body });
    if (lab) lab.destroy();
    lab = Galaxy.create('__lab', '#labstage');
  }
  src.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 350); });
  src.addEventListener('keydown', function (e) {
    // Tab indents; Escape then Tab leaves the editor
    if (e.key === 'Escape') { src.dataset.out = 1; return; }
    if (e.key === 'Tab' && !e.shiftKey && !src.dataset.out) { e.preventDefault(); src.setRangeText('  ', src.selectionStart, src.selectionEnd, 'end'); }
    else delete src.dataset.out;
  });
  $('#reset').onclick = function () { src.value = START; run(); };
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (e) { if (e[0].isIntersecting) { io.disconnect(); run(); } }, { rootMargin: '300px' });
    io.observe($('#labstage'));
  } else run();

  /* ---- parts ---- */
  var panel = $('#panel');
  $('#theme').onchange = function () { panel.dataset.galaxyTheme = this.checked ? 'light' : 'dark'; };
  $('#p1').onclick = function () { Galaxy.toast('Run started. First frame in 40 seconds.', { type: 'success' }); };
  $('#p2').onclick = function () { Galaxy.confirm('The run stops and unsaved frames are lost.', { title: 'Close the dome?', okLabel: 'Close dome', cancelLabel: 'Keep going' }); };
  $('#p3').onclick = function () { Galaxy.drawer({ title: 'Last three nights', html: '<table class="gx-table"><tbody><tr><td>Tuesday</td><td>6 h 20 m</td></tr><tr><td>Monday</td><td>Clouded out</td></tr><tr><td>Sunday</td><td>4 h 05 m</td></tr></tbody></table>' }); };

  var start = S.findIndex(function (s) { return '#' + s[0] === location.hash; });
  show(start < 0 ? 0 : start, false);
  window.__scenes = S.map(function (s) { return s[0]; });
})();
