/**
 * Real survey viewer: an actual orchard from a public airborne lidar survey, coloured from aerial
 * imagery taken the same year. Every tree point is a real laser return; the ground is the bare earth
 * measured under the trees. Underground: soil layers from the national soil survey for this exact
 * land, and the groundwater depth from the nearest monitored well. Nothing is modelled or generated.
 *
 * Assets (built by tools/farm/*.py): assets/farm/farm.json, farm-trees.bin, farm-ground.bin,
 * farm-photo.webp, farm-ndvi.webp, farm-flow.png, farm-trees.json, farm-under.json
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const BASE = new URL('../assets/farm/', import.meta.url).href;
const SCENE = 7;            // the farm is always this many scene units across
let UNIT = 1 / 100;        // metres -> scene units (set from the survey's size)
let EX = 1.8;              // vertical exaggeration of the surface (set by the survey: 1 = true scale)
const DEPTH = 125;         // metres of ground shown under the farm
const D0 = 2;              // depth scale: shown depth = D0 * ln(1 + d / D0), so thin soil layers stay visible
const showDepth = (d) => D0 * Math.log(1 + d / D0);
const UNDER_K = 0.19, SKIRT_K = 0.035;   // scene units per shown metre, underground view / normal view
const MODES = ['photo', 'height', 'ndvi', 'earth', 'flow', 'under', 'fit'];

// Representative colours for the soil textures the survey reports (moist, sRGB)
const TEXTURE_COLOURS = {
  COSL: [0.47, 0.38, 0.29],     // coarse sandy loam (granite grit)
  SL: [0.45, 0.35, 0.26],       // sandy loam
  SCL: [0.50, 0.33, 0.23],      // sandy clay loam
  'ST-LS': [0.52, 0.45, 0.36],  // stony loamy sand
  'STV-LS': [0.58, 0.51, 0.41], // very stony loamy sand
  'GR-L': [0.40, 0.32, 0.24], SIL: [0.48, 0.40, 0.29], CL: [0.37, 0.27, 0.20], L: [0.42, 0.33, 0.24],
};
const ROCK_TEXTURES = ['WB', 'UWB', 'BR'];
const TEXTURE_NAMES = { COSL: 'coarse sandy loam', SL: 'sandy loam', SCL: 'sandy clay loam', 'ST-LS': 'stony loamy sand', 'STV-LS': 'very stony loamy sand',
  'GR-L': 'gravelly loam', SIL: 'silt loam', CL: 'clay loam', L: 'loam' };

const GLSL_COMMON = /* glsl */`
  uniform vec4 uMode;          // photo, height, ndvi, earth
  uniform vec4 uMode2;         // flow, under, land fit
  uniform float uReveal;       // drone pass position across the farm, -0.1 .. 1.1
  uniform float uTime;
  uniform float uUnit;         // metres -> scene units
  uniform float uCut;          // cut-away: everything east of this scene x is removed
  vec3 heightRamp(float t) {   // deep violet -> blue -> cyan -> lime -> warm white, like lidar canopy maps
    t = clamp(t, 0.0, 1.0);
    vec3 a = vec3(0.22, 0.06, 0.42), b = vec3(0.20, 0.28, 0.86), c = vec3(0.10, 0.78, 0.86), d = vec3(0.62, 0.95, 0.38), e = vec3(1.0, 0.96, 0.72);
    t *= 4.0;
    return t < 1.0 ? mix(a, b, t) : t < 2.0 ? mix(b, c, t - 1.0) : t < 3.0 ? mix(c, d, t - 2.0) : mix(d, e, t - 3.0);
  }
  vec3 vigourRamp(float t) {   // bare / stressed -> vigorous
    t = clamp(t, 0.0, 1.0);
    vec3 a = vec3(0.55, 0.36, 0.22), b = vec3(0.86, 0.74, 0.38), c = vec3(0.58, 0.76, 0.30), d = vec3(0.18, 0.56, 0.22), e = vec3(0.04, 0.34, 0.14);
    t *= 4.0;
    return t < 1.0 ? mix(a, b, t) : t < 2.0 ? mix(b, c, t - 1.0) : t < 3.0 ? mix(c, d, t - 2.0) : mix(d, e, t - 3.0);
  }
  vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
  vec3 grade(vec3 srgb) {      // gentle sunlit grade for the aerial colours
    vec3 c = srgb * 1.06;
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(vec3(l), c, 1.18);
    c *= vec3(1.03, 1.0, 0.95);
    return toLinear(clamp(c, 0.0, 1.0));
  }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
`;

const TREE_VERT = /* glsl */`
  ${GLSL_COMMON}
  // position: quantised x, y(north), z (0..1)
  attribute float aHag;        // height above ground (0..1 = 0..25.5 m)
  uniform sampler2D uPhoto, uNdvi;   // aerial colour and vegetation index, looked up at the point's position
  uniform vec3 uScale;         // size, zRange, zLo
  uniform float uSize, uPx, uExag, uZmid, uHMax;
  uniform vec3 uPick;          // selected tree: x, y (m from SW corner), radius (m); radius 0 = none
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float S = uScale.x;
    vec3 aQ = position;
    vec3 p = vec3((aQ.x - 0.5) * S, ((aQ.z * uScale.y + uScale.z) - uZmid) * uExag, -(aQ.y - 0.5) * S) * uUnit;
    if (p.x > uCut) { gl_PointSize = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float hag = aHag * 25.5;
    float nd = texture2D(uNdvi, aQ.xy).r * 2.0 - 1.0;
    vec3 photo = grade(texture2D(uPhoto, aQ.xy).rgb);
    vec3 hc = toLinear(heightRamp((hag - 0.5) / uHMax)) * 1.1;
    vec3 vc = toLinear(vigourRamp(nd / 0.55));
    vColor = photo * uMode.x + hc * uMode.y + vc * uMode.z + photo * 0.4 * uMode.w + photo * 0.1 * uMode2.x;
    vColor *= 0.62 + 0.5 * clamp(hag / (uHMax * 0.6), 0.0, 1.0);   // lower points darker so crowns read as volumes
    // the selected tree glows
    float dp = length(aQ.xy * S - uPick.xy);
    vColor = mix(vColor, vec3(0.78, 0.95, 0.42), step(0.01, uPick.z) * (1.0 - smoothstep(uPick.z * 0.9, uPick.z * 1.05, dp)) * 0.75);
    // the drone pass: points appear as the scan line crosses them
    float u = aQ.x * 0.82 + (1.0 - aQ.y) * 0.18;
    float seen = smoothstep(uReveal - 0.04, uReveal, u);
    float edge = exp(-pow((u - uReveal) * 60.0, 2.0));
    vColor = mix(vColor, vec3(0.78, 0.95, 0.42), edge * 0.8);
    vFade = (1.0 - seen) * clamp(1.0 - uMode.w * 0.96 - uMode2.y - uMode2.z, 0.0, 1.0) * (1.0 - 0.8 * uMode2.x);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = vFade < 0.06 ? 0.0 : clamp(uSize * uPx / -mv.z, 1.0, 13.0) * vFade;
    if (vFade < 0.06) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const TREE_FRAG = /* glsl */`
  varying vec3 vColor;
  varying float vFade;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r = dot(c, c);
    if (r > 1.0 || vFade < 0.02) discard;
    gl_FragColor = vec4(vColor * (1.0 - 0.25 * r), 1.0);
    #include <colorspace_fragment>
  }`;

const GROUND_VERT = /* glsl */`
  attribute float aH;
  uniform float uExag, uZmid, uZr, uZlo, uUnit;
  varying vec2 vUv;
  varying float vZ;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    float z = aH * uZr + uZlo;
    vZ = z;
    vec3 p = position;
    p.y = (z - uZmid) * uExag * uUnit;
    vec4 w = modelMatrix * vec4(p, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const GROUND_FRAG = /* glsl */`
  ${GLSL_COMMON}
  uniform sampler2D uPhoto, uNdvi, uFlow;
  uniform float uZlo, uRelief, uCont, uSlopeOn, uExag;
  uniform float uSoilD[4];   // soil depth of each soil-survey unit, m
  varying vec2 vUv;
  varying float vZ;
  varying vec3 vWorld;
  void main() {
    if (vWorld.x > uCut) discard;
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    vec3 L = normalize(vec3(-0.5, 0.75, 0.35));
    float shade = 0.5 + 0.7 * max(dot(n, L), 0.0);
    vec3 photo = grade(texture2D(uPhoto, vUv).rgb);
    float nd = texture2D(uNdvi, vUv).r * 2.0 - 1.0;
    vec3 F = texture2D(uFlow, vUv).rgb;
    vec3 c = photo * (0.78 + 0.32 * shade) * uMode.x;
    c += toLinear(vec3(0.07, 0.075, 0.09)) * (0.6 + 0.6 * shade) * uMode.y;   // dark ground so tree heights stand out
    c += toLinear(vigourRamp(nd / 0.55)) * (0.7 + 0.3 * shade) * uMode.z;
    // Bare earth: hillshade with contours measured from the lidar ground returns
    float zc = vZ / uCont;
    float line = 1.0 - smoothstep(0.0, fwidth(zc) * 1.2, 0.5 - abs(fract(zc) - 0.5));
    float major = 1.0 - smoothstep(0.0, fwidth(zc / 5.0) * 1.2, 0.5 - abs(fract(zc / 5.0) - 0.5));
    float et = clamp((vZ - uZlo) / uRelief, 0.0, 1.0);
    vec3 earth = mix(vec3(0.16, 0.24, 0.26), vec3(0.62, 0.55, 0.42), et) * (0.35 + 0.95 * shade);
    // slope classes, from the measured ground (true slope, whatever the vertical exaggeration)
    float sl = degrees(atan(tan(acos(clamp(abs(n.y), 0.001, 1.0))) / uExag));
    vec3 sc = sl < 8.0 ? vec3(0.36, 0.66, 0.40) : sl < 15.0 ? vec3(0.80, 0.80, 0.36) : sl < 25.0 ? vec3(0.90, 0.56, 0.24) : vec3(0.80, 0.27, 0.20);
    earth = mix(earth, sc * (0.5 + 0.7 * shade), uSlopeOn * 0.88);
    earth = mix(earth, vec3(0.78, 0.95, 0.42), line * 0.35 + major * 0.5);
    c += toLinear(earth) * uMode.w;
    // Water flow: runoff traced downhill over the measured ground, pulses moving downstream
    float chan = smoothstep(0.55, 0.8, F.r);   // drains carrying more than ~250 m² of slope
    float pulse = fract(F.g * 255.0 / 32.0 - uTime * 0.8);
    pulse = pow(pulse, 3.0);
    vec3 wc = mix(vec3(0.10, 0.45, 0.85), vec3(0.65, 0.92, 1.0), pulse);
    vec3 fl = photo * 0.2 * (0.6 + 0.5 * shade) + toLinear(wc) * chan * (0.8 + 2.0 * pulse);
    c += fl * uMode2.x;
    // Underground: surface dimmed, soil-unit boundaries from the soil survey drawn on top
    float unit = F.b * 255.0 / 60.0;
    float bnd = clamp(fwidth(unit) * 3.0, 0.0, 1.0);
    vec3 un = photo * 0.45 * (0.6 + 0.5 * shade);
    un = mix(un, toLinear(vec3(1.0, 0.85, 0.5)), bnd * 0.8);
    c += un * uMode2.y;
    // Land fit: what each spot suits, from the measured slope and the soil depth (a simplified guide)
    int fu = int(floor(F.b * 255.0 / 60.0 + 0.5)) - 1;
    float sd = fu == 0 ? uSoilD[0] : fu == 1 ? uSoilD[1] : fu == 2 ? uSoilD[2] : fu == 3 ? uSoilD[3] : 0.0;
    vec3 fitC = (sl < 8.0 && sd >= 0.5) ? vec3(0.42, 0.78, 0.30) : sl < 15.0 ? vec3(0.80, 0.86, 0.36) : sl < 25.0 ? vec3(0.90, 0.60, 0.22) : vec3(0.52, 0.47, 0.44);
    vec3 fit = mix(toLinear(fitC) * (0.55 + 0.6 * shade), photo * 0.5, 0.18);
    c += fit * uMode2.z;
    // The drone pass reveals the ground too
    float u = vUv.x * 0.82 + (1.0 - vUv.y) * 0.18;
    float seen = smoothstep(uReveal - 0.04, uReveal, u);
    float edge = exp(-pow((u - uReveal) * 60.0, 2.0));
    c = mix(c, photo * 0.22, seen);
    c += vec3(0.5, 0.8, 0.2) * edge * 0.35;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }`;

// Sides of the block: soil horizons from the soil survey, the rock they formed from, and groundwater,
// by real depth below the surface. Depth is drawn on a stretched scale (shown = D0 ln(1 + d/D0)) so a
// 25 cm soil and water 100 m down fit in one view; the labels give the real depths.
const BLOCK_VERT = /* glsl */`
  attribute float aTop;        // surface height at this edge point (scene units)
  attribute float aT;          // 0 at the surface .. 1 at the base
  attribute vec2 aUv;          // where on the farm (for the soil unit)
  uniform float uBase, uK, uMetres;   // lowest surface height; scene units per shown metre; survey width, m
  varying float vDepth;        // real metres below the surface
  varying vec2 vUvF;
  varying vec3 vWorld;
  varying float vAlong;
  void main() {
    float yb = uBase - ${showDepth(DEPTH).toFixed(3)} * uK;
    float y = mix(aTop, yb, aT);
    float shown = (aTop - y) / uK;
    vDepth = ${D0.toFixed(1)} * (exp(shown / ${D0.toFixed(1)}) - 1.0);
    vUvF = aUv;
    vAlong = (aUv.x + aUv.y) * uMetres;
    vec4 w = modelMatrix * vec4(position.x, y, position.z, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const BLOCK_FRAG = /* glsl */`
  ${GLSL_COMMON}
  uniform sampler2D uFlow;
  uniform vec3 uH1[4], uH2[4];   // horizon colours per soil unit
  uniform float uH1b[4], uHb[4], uRk[4];   // base of the first horizon, base of the soil (m); 1 if the soil sits on weathered rock
  uniform float uSap, uWater, uWaterOn;
  varying float vDepth;
  varying vec2 vUvF;
  varying vec3 vWorld;
  varying float vAlong;
  void main() {
    if (vWorld.x > uCut + 0.0005) discard;
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    float face = 0.72 + 0.28 * abs(dot(n, normalize(vec3(0.6, 0.2, 0.8))));
    float d = vDepth;
    int u = int(floor(texture2D(uFlow, vUvF).b * 255.0 / 60.0 + 0.5)) - 1;
    u = u < 0 ? 0 : u > 3 ? 3 : u;
    vec3 h1 = u == 0 ? uH1[0] : u == 1 ? uH1[1] : u == 2 ? uH1[2] : uH1[3];
    vec3 h2 = u == 0 ? uH2[0] : u == 1 ? uH2[1] : u == 2 ? uH2[2] : uH2[3];
    float h1b = u == 0 ? uH1b[0] : u == 1 ? uH1b[1] : u == 2 ? uH1b[2] : uH1b[3];
    float hb = u == 0 ? uHb[0] : u == 1 ? uHb[1] : u == 2 ? uHb[2] : uHb[3];
    float rk = u == 0 ? uRk[0] : u == 1 ? uRk[1] : u == 2 ? uRk[2] : uRk[3];
    float ld = log(1.0 + d / 2.0);             // shown depth, so textures keep a steady size on screen
    vec2 q = vec2(vAlong, ld * 40.0);
    float grain = 0.86 + 0.22 * noise(q * vec2(0.6, 1.0)) + 0.1 * noise(q * 3.0);
    // weathered granite (saprolite): pale, crumbly, with rounded core stones that grow with depth
    float sapT = clamp(d / uSap, 0.0, 1.0);
    vec3 sap = mix(vec3(0.66, 0.56, 0.42), vec3(0.60, 0.55, 0.48), sapT) * (0.9 + 0.18 * noise(vec2(vAlong * 0.08, ld * 9.0)));
    float cs = noise(vec2(vAlong * 0.07, ld * 7.0)) * 0.65 + noise(vec2(vAlong * 0.16, ld * 15.0)) * 0.35;
    float core = smoothstep(0.78 - 0.25 * sapT, 0.82 - 0.25 * sapT, cs);
    sap = mix(sap, vec3(0.55, 0.53, 0.50) * (0.85 + 0.25 * noise(vec2(vAlong, ld * 60.0))), core * (0.3 + 0.7 * sapT));
    sap *= 1.0 - 0.25 * smoothstep(0.012, 0.0, abs(cs - 0.8 + 0.25 * sapT));
    // fresh granite: speckled quartz, feldspar and dark mica, cut by dipping fractures
    vec2 g2 = vec2(vAlong * 0.22, ld * 26.0);
    float sp = noise(g2), sp2 = noise(g2 * 2.7 + 7.0);
    vec3 gran = vec3(0.56, 0.54, 0.52);
    gran = mix(gran, vec3(0.70, 0.60, 0.55), smoothstep(0.55, 0.7, sp) * 0.7);   // pink feldspar
    gran = mix(gran, vec3(0.86, 0.85, 0.82), smoothstep(0.7, 0.82, sp2) * 0.6);  // quartz
    gran = mix(gran, vec3(0.10, 0.10, 0.11), smoothstep(0.78, 0.9, sp) * 0.8);   // mica
    // fractures, spaced in shown depth so they keep a steady spacing on screen
    float fa = ld * 1.6 + vAlong * 0.0022 + noise(vec2(vAlong * 0.004, ld)) * 0.8;
    float frac = 1.0 - smoothstep(0.0, 0.03 + fwidth(fa) * 1.2, abs(fract(fa) - 0.5));
    float fb = ld * 1.1 - vAlong * 0.003 + 0.3;
    float frac2 = 1.0 - smoothstep(0.0, 0.025 + fwidth(fb) * 1.2, abs(fract(fb) - 0.5));
    float cracks = max(frac, frac2 * step(0.55, noise(vec2(vAlong * 0.006, ld * 2.0))));
    gran = mix(gran, vec3(0.16, 0.14, 0.12), cracks * 0.85);
    vec3 col;
    if (d < h1b) col = h1 * (0.88 + 0.24 * noise(q * 0.8)) * (0.85 + 0.15 * smoothstep(0.0, 0.1, d));
    else if (d < hb) col = rk > 0.5 ? mix(h2, sap, 0.6) : h2 * (0.9 + 0.2 * noise(q * vec2(0.4, 1.5)));
    else col = mix(sap, gran, smoothstep(uSap * 0.8, uSap * 1.2, d + noise(vec2(vAlong * 0.02, 1.0)) * 6.0));
    col *= grain;
    col *= 1.0 - 0.22 * smoothstep(0.0, 0.6, d) * (1.0 - smoothstep(0.6, 3.0, d));   // shade just under the soil
    if (d > uWater && uWaterOn > 0.5) {
      // below the water table: wet, darker rock, water glinting along the fractures
      float sh = 0.8 + 0.2 * noise(vec2(vAlong * 0.01 + uTime * 0.3, ld * 3.0));
      float glint = cracks * smoothstep(0.4, 1.0, sin(vAlong * 0.02 - uTime * 1.5 + ld * 3.0));
      col = col * vec3(0.40, 0.47, 0.55) * sh + vec3(0.02, 0.05, 0.08) + glint * vec3(0.2, 0.45, 0.6);
    }
    float hzLine = 1.0 - smoothstep(0.0, fwidth(ld) * 1.5, abs(ld - log(1.0 + hb / 2.0)));
    float wl = log(1.0 + uWater / 2.0);
    float wLine = 1.0 - smoothstep(0.0, fwidth(ld) * 2.5, abs(ld - wl));
    float shimmer = 0.75 + 0.25 * sin(vAlong * 0.08 - uTime * 2.0);
    col = mix(col, vec3(0.08, 0.07, 0.06), hzLine * 0.55);
    col = mix(col, vec3(0.55, 0.9, 1.0) * shimmer, wLine * uWaterOn);
    vec3 under = toLinear(col) * face;
    vec3 plain = toLinear(mix(vec3(0.02, 0.022, 0.024), vec3(0.11, 0.09, 0.075), clamp(1.0 - ld / 2.5, 0.0, 1.0)));
    gl_FragColor = vec4(mix(plain, under, uMode2.y), 1.0);
    #include <colorspace_fragment>
  }`;

const SHARED = { points: null };   // one copy of the survey points per page, shared by every view

async function fetchJSON(u) { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); }
function loadTex(u) { return new Promise((res, rej) => new THREE.TextureLoader().load(u, res, undefined, rej)); }
const lin = (c) => new THREE.Vector3(...c);

export function initFarm(canvas, { onStats, onProgress, onReady, onCut, onGroundClick, labels, tip, low = false, trees: withTrees = true, layer: startLayer = null, rotate = true, drone: withDrone = false, pins: pinRoot = null, hud = false } = {}) {
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DPR = devicePixelRatio || 1;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: DPR < 1.5 && !low, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);   // transparent until the survey draws, so the still behind shows through
  renderer.setPixelRatio(Math.min(DPR, low ? 1.25 : 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  camera.position.set(6.6, 4.4, 7.4);
  const controls = new OrbitControls(camera, canvas);
  const TARGET = new THREE.Vector3(0, -0.3, 0.3), TARGET_UNDER = new THREE.Vector3(0, -0.95, 0.3);
  controls.target.copy(TARGET);
  controls.enableDamping = true; controls.dampingFactor = 0.07;
  controls.minDistance = 3; controls.maxDistance = 20;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.autoRotate = !REDUCED && rotate; controls.autoRotateSpeed = 0.35;
  controls.enablePan = false;
  controls.enableZoom = false;   // page scroll stays page scroll; zoom with the buttons
  canvas.style.touchAction = 'pan-y';   // touch: one finger scrolls the page unless "Rotate" is on

  const uniforms = {
    uMode: { value: new THREE.Vector4(1, 0, 0, 0) },
    uMode2: { value: new THREE.Vector4(0, 0, 0, 0) },
    uReveal: { value: -0.1 },
    uTime: { value: 0 },
    uUnit: { value: UNIT },
    uCut: { value: 1000 },
    uSlopeOn: { value: 0 },
    uWaterOn: { value: 1 },
  };
  const target = new THREE.Vector4(1, 0, 0, 0), target2 = new THREE.Vector4();
  let meta = null, trees = null, ground = null, block = null, under = null, treeList = null;
  let cutMesh = null, cutWant = null, flowPx = null, aHgt = null, zrange = 1, line = null, drone = null, sweep = false;
  const pinEls = [];
  let revealTo = -0.1, ready = false, snapNext = false, mode = 'photo', zmid = 0, fixedTarget = null;
  const pick = new THREE.Vector3();   // selected tree
  let frameGoal = null, framing = 0;  // camera easing toward a view's preset framing
  const sph = new THREE.Spherical();
  const markers = [];                 // underground labels: { el, depth, side }

  const api = {
    setLayer(name) {
      mode = name;
      const i = MODES.indexOf(name);
      const w = MODES.map((_, k) => (k === i ? 1 : 0));
      target.set(w[0], w[1], w[2], w[3]); target2.set(w[4], w[5], w[6], 0);
      clearPick();   // a reading belongs to the view it was taken in
      frameGoal = name === 'under' ? { elev: 0.2, dist: 14.5 } : { elev: 0.4, dist: 13.5 };
      framing = 1;
    },
    setStage() {},
    zoom(f) { const d = camera.position.distanceTo(controls.target) * f; const dir = camera.position.clone().sub(controls.target).setLength(Math.max(controls.minDistance, Math.min(controls.maxDistance, d))); camera.position.copy(controls.target).add(dir); },
    setInteractive(on) { canvas.style.touchAction = on ? 'none' : 'pan-y'; },
    replay() { uniforms.uReveal.value = -0.1; revealTo = 1.12; },
    snap() { snapNext = true; },
    /** Cut-away: f = 0 (west edge) .. 1 (east edge); null removes it. Reports what the cut passes through. */
    setCut(f) { cutWant = f; if (ground) applyCut(); },
    setWater(on) { uniforms.uWaterOn.value = on ? 1 : 0; markers.forEach((m) => { if (m.water) m.off = !on; }); },
    setSlope(on) { uniforms.uSlopeOn.value = on ? 1 : 0; },
    /** Lay a line on the ground between two points (metres from the SW corner); returns its measured profile. */
    setLine(a, b) { return ground ? drawLine(a, b) : null; },
    clearLine() { if (line) { scene.remove(line); line = null; } },
    /** The current view (layer, camera, target), rounded, for a share link. */
    getView() {
      const r = (v) => Math.round(v * 100) / 100;
      return { layer: mode, cam: camera.position.toArray().map(r), target: controls.target.toArray().map(r) };
    },
    /** Move the cut-away slowly back and forth across the farm. */
    sweepCut(on) { sweep = on; if (!on) api.setCut(null); },
    /** Markers pinned to the ground: [{ k, label, mx, my }] (metres from the SW corner); null clears them. */
    setPins(list) {
      pinEls.splice(0).forEach((p) => p.el.remove());
      if (!pinRoot || !list) return;
      for (const q of list) {
        const el = document.createElement('span');
        el.className = 'pin'; el.dataset.k = q.k;
        el.innerHTML = `<i></i><b><span>${q.label}</span></b>`;
        pinRoot.append(el); pinEls.push({ el, ...q });
      }
    },
    view(x, y, z, tx, ty, tz) { camera.position.set(x, y, z); if (tx !== undefined) fixedTarget = new THREE.Vector3(tx, ty, tz); controls.autoRotate = false; framing = 0; frameGoal = null; },
  };

  if (startLayer) { api.setLayer(startLayer); uniforms.uMode.value.copy(target); uniforms.uMode2.value.copy(target2); }
  else { frameGoal = { elev: 0.4, dist: 13.5 }; framing = 1; }

  let stream = null;
  if (withTrees && !SHARED.points) {
    let done;
    SHARED.points = new Promise((r) => { done = r; });
    stream = { req: fetch(BASE + 'farm-trees.bin'), done };
  }

  (async () => {
    meta = await fetchJSON(BASE + 'farm.json');
    UNIT = SCENE / meta.size; EX = meta.exag ?? 1.8;
    uniforms.uUnit.value = UNIT;
    zmid = meta.zlo + (meta.zhi - meta.zlo) * 0.12;
    const zr = meta.zhi - meta.zlo;
    onStats?.(meta.stats, meta);

    const [photo, ndvi, flow, gbuf, und] = await Promise.all([
      loadTex(BASE + 'farm-photo.webp'), loadTex(BASE + 'farm-ndvi.webp'), loadTex(BASE + 'farm-flow.png'),
      fetch(BASE + 'farm-ground.bin').then((r) => r.arrayBuffer()), fetchJSON(BASE + 'farm-under.json'),
    ]);
    under = und;
    for (const t of [photo, ndvi, flow]) t.colorSpace = THREE.NoColorSpace;
    photo.anisotropy = 8;

    // Ground: bare earth from ground returns, draped with the aerial photograph
    const GR = meta.ground, S = meta.size * UNIT;
    const g = new THREE.PlaneGeometry(S, S, GR - 1, GR - 1).rotateX(-Math.PI / 2);
    const h = new Uint16Array(gbuf), aH = new Float32Array(h.length);
    for (let i = 0; i < h.length; i++) aH[i] = h[i] / 65535;
    g.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, (aH[i] * zr + meta.zlo - zmid) * EX * UNIT);
    g.computeBoundingBox();
    ground = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uPhoto: { value: photo }, uNdvi: { value: ndvi }, uFlow: { value: flow }, uExag: { value: EX }, uZmid: { value: zmid }, uZr: { value: zr }, uZlo: { value: meta.zlo }, uRelief: { value: meta.relief || 30 }, uCont: { value: meta.contour || 1 }, uSoilD: { value: [0, 1, 2, 3].map((k) => { const u = und.units[Math.min(k, und.units.length - 1)]; const soil = u.horizons.filter((h) => !ROCK_TEXTURES.includes(h.texture)); return soil.at(-1).bottom_cm / 100; }) } },
      vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, extensions: { derivatives: true },
    }));
    scene.add(ground);
    // frame the middle of the terrain, whatever its relief
    const midY = (g.boundingBox.min.y + g.boundingBox.max.y) / 2;
    TARGET.y = midY - 0.15; TARGET_UNDER.y = g.boundingBox.min.y - 0.55;

    // Block sides: thin dark skirt normally, the real ground profile in the underground view
    const U = under.units, pickU = (k) => U[Math.min(k, U.length - 1)];
    const soil = (u) => u.horizons.filter((h) => !ROCK_TEXTURES.includes(h.texture));
    const colour = (h) => lin(TEXTURE_COLOURS[h?.texture] || TEXTURE_COLOURS.SL);
    block = buildBlock(g, GR, S, {
      uFlow: { value: flow },
      uH1: { value: [0, 1, 2, 3].map((k) => colour(soil(pickU(k))[0])) },
      uH2: { value: [0, 1, 2, 3].map((k) => colour(soil(pickU(k)).at(-1))) },
      uH1b: { value: [0, 1, 2, 3].map((k) => soil(pickU(k))[0].bottom_cm / 100) },
      uHb: { value: [0, 1, 2, 3].map((k) => pickU(k).horizons.at(-1).bottom_cm / 100) },
      uRk: { value: [0, 1, 2, 3].map((k) => (ROCK_TEXTURES.includes(pickU(k).horizons.at(-1).texture) ? 1 : 0)) },
      uSap: { value: 18 },
      uWater: { value: under.groundwater.depth_m },
      uBase: { value: g.boundingBox.min.y },
      uK: { value: SKIRT_K },
      uMetres: { value: meta.size },
    }, uniforms);
    scene.add(block);
    aHgt = aH; zrange = zr;
    cutMesh = new THREE.Mesh(cutGeometry(GR), block.material);
    cutMesh.frustumCulled = false; cutMesh.visible = false;
    scene.add(cutMesh);
    flowPx = flow.image;
    if (withDrone) { drone = buildDrone(UNIT); scene.add(drone); }
    if (labels) buildLabels(labels, under);
    if (cutWant !== null) applyCut();
    if (!withTrees) {
      resize(); ready = true; uniforms.uReveal.value = 1.12; revealTo = 1.12;
      canvas.dispatchEvent(new CustomEvent('twin:ready', { bubbles: true }));
      onReady?.(api); onProgress?.(1);
      return;
    }

    // Trees: real laser returns, streamed so the scan can start before the file finishes
    const total = meta.points, STRIDE = 7;
    const want = low ? Math.min(total, 200000) : total;
    const geo = new THREE.BufferGeometry();
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), S);
    geo.setDrawRange(0, 0);
    trees = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uPhoto: { value: photo }, uNdvi: { value: ndvi }, uScale: { value: new THREE.Vector3(meta.size, zr, meta.zlo) }, uSize: { value: 1.6 * UNIT }, uPx: { value: 600 }, uExag: { value: EX }, uZmid: { value: zmid }, uPick: { value: pick }, uHMax: { value: Math.max(5, Math.round((meta.stats.height || 3) * 1.6)) } },
      vertexShader: TREE_VERT, fragmentShader: TREE_FRAG,
    }));
    trees.frustumCulled = false;
    scene.add(trees);
    resize();
    ready = true;
    revealTo = 1.12;
    canvas.dispatchEvent(new CustomEvent('twin:ready', { bubbles: true }));
    onReady?.(api);
    fetchJSON(BASE + 'farm-trees.json').then((t) => { treeList = indexTrees(t.trees); }).catch(() => {});

    if (!stream) {
      // another view on this page is already loading the points: use the same copy
      const P = await SHARED.points;
      if (!P) throw new Error('survey points unavailable');
      geo.setAttribute('position', new THREE.BufferAttribute(P.aQ, 3, true));
      geo.setAttribute('aHag', new THREE.BufferAttribute(P.aH, 1, true));
      geo.setDrawRange(0, Math.min(P.n, want));
      onProgress?.(1);
      return;
    }
    const aQ = new Uint16Array(want * 3), aPH = new Uint8Array(want);
    geo.setAttribute('position', new THREE.BufferAttribute(aQ, 3, true));
    geo.setAttribute('aHag', new THREE.BufferAttribute(aPH, 1, true));
    let n = 0;
    try {
      const res = await stream.req;
      const reader = res.body.getReader();
      let carry = new Uint8Array(0), last = 0, sent = 0;
      // send only the newly arrived points to the GPU, never the whole buffer again
      const flush = () => {
        if (n <= sent) return;
        const pa = geo.attributes.position, ha = geo.attributes.aHag;
        pa.addUpdateRange(sent * 3, (n - sent) * 3); pa.needsUpdate = true;
        ha.addUpdateRange(sent, n - sent); ha.needsUpdate = true;
        sent = n;
        geo.setDrawRange(0, n);
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = new Uint8Array(carry.length + value.length); buf.set(carry); buf.set(value, carry.length);
        const dv = new DataView(buf.buffer);
        const cnt = Math.min(Math.floor(buf.length / STRIDE), want - n);
        for (let k = 0; k < cnt; k++) {
          const o = k * STRIDE, i = n + k;
          aQ[i * 3] = dv.getUint16(o, true); aQ[i * 3 + 1] = dv.getUint16(o + 2, true); aQ[i * 3 + 2] = dv.getUint16(o + 4, true);
          aPH[i] = buf[o + 6];
        }
        carry = buf.slice(cnt * STRIDE);
        n += cnt;
        // upload only what arrived, a few times a second rather than on every chunk
        const now = performance.now();
        if (now - last > 250 || n >= want) {
          last = now;
          flush();
          onProgress?.(n / want);
        }
        if (n >= want) { reader.cancel().catch(() => {}); break; }
      }
      flush();
    } finally {
      stream.done(n ? { aQ, aH: aPH, n } : null);
    }
    onProgress?.(1);
  })().catch((err) => { console.error('Farm survey failed to load', err); canvas.closest('.is-loading')?.classList.add('is-failed'); });

  /* ---------- Ground helpers ---------- */
  function bilinear(get, c, r) {
    const GR = meta.ground;
    c = Math.max(0, Math.min(GR - 1.001, c)); r = Math.max(0, Math.min(GR - 1.001, r));
    const c0 = Math.floor(c), r0 = Math.floor(r), fc = c - c0, fr = r - r0;
    const v = (cc, rr) => get(rr * GR + cc);
    return (v(c0, r0) * (1 - fc) + v(c0 + 1, r0) * fc) * (1 - fr) + (v(c0, r0 + 1) * (1 - fc) + v(c0 + 1, r0 + 1) * fc) * fr;
  }
  const sceneY = (c, r) => bilinear((i) => ground.geometry.attributes.position.getY(i), c, r);
  const metresZ = (c, r) => bilinear((i) => aHgt[i], c, r) * zrange + meta.zlo;
  const toGrid = (mx, my) => [(mx / meta.size) * (meta.ground - 1), ((meta.size - my) / meta.size) * (meta.ground - 1)];

  function cutGeometry(GR) {
    const ROWS = 48, P = new Float32Array(GR * ROWS * 3), TOP = new Float32Array(GR * ROWS), T = new Float32Array(GR * ROWS), UV = new Float32Array(GR * ROWS * 2), IDX = [];
    for (let j = 0; j < GR; j++) for (let r = 0; r < ROWS; r++) T[j * ROWS + r] = Math.pow(r / (ROWS - 1), 1.7);
    for (let j = 0; j < GR - 1; j++) for (let r = 0; r < ROWS - 1; r++) { const p0 = j * ROWS + r, p1 = p0 + ROWS; IDX.push(p0, p1, p0 + 1, p1, p1 + 1, p0 + 1); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('aTop', new THREE.BufferAttribute(TOP, 1));
    geo.setAttribute('aT', new THREE.BufferAttribute(T, 1));
    geo.setAttribute('aUv', new THREE.BufferAttribute(UV, 2));
    geo.setIndex(IDX);
    geo.userData.rows = ROWS;
    return geo;
  }
  function applyCut() {
    const S = meta.size * UNIT, GR = meta.ground;
    if (cutWant === null || cutWant >= 1) { uniforms.uCut.value = 1000; cutMesh.visible = false; onCut?.(null); return; }
    const f = Math.max(0.04, cutWant), x = -S / 2 + f * S, c = f * (GR - 1);
    uniforms.uCut.value = x;
    const geo = cutMesh.geometry, ROWS = geo.userData.rows;
    const P = geo.attributes.position.array, TOP = geo.attributes.aTop.array, UV = geo.attributes.aUv.array;
    let zmin = 1e9, zmax = -1e9;
    for (let j = 0; j < GR; j++) {
      const z = -S / 2 + (j / (GR - 1)) * S, top = sceneY(c, j), m = metresZ(c, j);
      zmin = Math.min(zmin, m); zmax = Math.max(zmax, m);
      for (let r = 0; r < ROWS; r++) {
        const k = j * ROWS + r;
        P[k * 3] = x; P[k * 3 + 1] = 0; P[k * 3 + 2] = z; TOP[k] = top;
        UV[k * 2] = c / (GR - 1); UV[k * 2 + 1] = 1 - j / (GR - 1);
      }
    }
    for (const a of ['position', 'aTop', 'aUv']) geo.attributes[a].needsUpdate = true;
    cutMesh.visible = true;
    // soil units along the cut, read from the soil survey layer
    let shares = null;
    try {
      if (!(flowPx instanceof HTMLCanvasElement)) {
        const cv = document.createElement('canvas'); cv.width = flowPx.width; cv.height = flowPx.height;
        const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(flowPx, 0, 0); flowPx = cv;
      }
      const W = flowPx.width, H = flowPx.height, col = Math.min(W - 1, Math.round(f * (W - 1)));
      const data = flowPx.getContext('2d').getImageData(col, 0, 1, H).data;
      shares = under.units.map(() => 0);
      for (let r = 0; r < H; r++) { const u = Math.round(data[r * 4 + 2] / 60) - 1; if (u >= 0 && u < shares.length) shares[u]++; }
      shares = shares.map((v) => v / H);
    } catch { /* image not readable: skip the soil breakdown */ }
    onCut?.({ x_m: f * meta.size, zmin, zmax, shares, units: under.units, groundwater: under.groundwater });
  }

  function drawLine(a, b) {
    api.clearLine();
    const S = meta.size * UNIT, N = 180, lift = 1.5 * UNIT * EX, hw = 3.2 * UNIT;
    const pts = [], prof = [];
    for (let k = 0; k < N; k++) {
      const t = k / (N - 1), mx = a[0] + (b[0] - a[0]) * t, my = a[1] + (b[1] - a[1]) * t;
      const [c, r] = toGrid(mx, my);
      pts.push(new THREE.Vector3(mx * UNIT - S / 2, sceneY(c, r) + lift, S / 2 - my * UNIT));
      prof.push(metresZ(c, r));
    }
    const P = [], IDX = [];
    for (let k = 0; k < N; k++) {
      const d = pts[Math.min(N - 1, k + 1)].clone().sub(pts[Math.max(0, k - 1)]); d.y = 0; d.normalize();
      const nx = -d.z * hw, nz = d.x * hw;
      P.push(pts[k].x + nx, pts[k].y, pts[k].z + nz, pts[k].x - nx, pts[k].y, pts[k].z - nz);
      if (k < N - 1) { const i = k * 2; IDX.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(IDX);
    const mat = new THREE.MeshBasicMaterial({ color: 0xc6f36b, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
    line = new THREE.Group();
    line.add(new THREE.Mesh(g, mat));
    for (const [p, col] of [[pts[0], 0xffffff], [pts[N - 1], 0x7cc4f2]]) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(7 * UNIT, 16, 12), new THREE.MeshBasicMaterial({ color: col }));
      m.position.copy(p); line.add(m);
    }
    scene.add(line);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), drop = prof[0] - prof[N - 1];
    let steep = 0; const step = len / (N - 1), w = Math.max(1, Math.round(10 / step));
    for (let k = 0; k + w < N; k++) steep = Math.max(steep, Math.abs(prof[k + w] - prof[k]) / (w * step));
    return { len, zA: prof[0], zB: prof[N - 1], drop, bar: Math.abs(drop) * 0.0981, slope: Math.abs(drop) / len, steep, high: Math.max(...prof), low: Math.min(...prof) };
  }

  /* ---------- Readings at a spot on the ground ---------- */
  function soilAt(mx, my) {
    try {
      if (!(flowPx instanceof HTMLCanvasElement)) {
        const cv = document.createElement('canvas'); cv.width = flowPx.width; cv.height = flowPx.height;
        cv.getContext('2d', { willReadFrequently: true }).drawImage(flowPx, 0, 0); flowPx = cv;
      }
      const W = flowPx.width, H = flowPx.height;
      const px = Math.min(W - 1, Math.max(0, Math.round((mx / meta.size) * (W - 1))));
      const py = Math.min(H - 1, Math.max(0, Math.round((1 - my / meta.size) * (H - 1))));
      const u = Math.round(flowPx.getContext('2d').getImageData(px, py, 1, 1).data[2] / 60) - 1;
      return under.units[u] || null;
    } catch { return null; }
  }
  function soilText(u) {
    if (!u) return '';
    const soil = u.horizons.filter((h) => !ROCK_TEXTURES.includes(h.texture)), base = soil.at(-1).bottom_cm;
    const name = TEXTURE_NAMES[soil[0].texture] || soil[0].texture.toLowerCase();
    const onRock = u.horizons.length > soil.length;
    return `${name[0].toUpperCase() + name.slice(1)}, ${base} cm${onRock ? ', on weathered granite' : ' deep'}`;
  }
  function showGround(pt, e, r) {
    if (!tip) return;
    const mx = pt.x / UNIT + meta.size / 2, my = -pt.z / UNIT + meta.size / 2;
    const [c, rr] = toGrid(mx, my), d = 3, k = (meta.ground - 1) / meta.size;
    const z = metresZ(c, rr);
    const gx = (metresZ(c + d * k, rr) - metresZ(c - d * k, rr)) / (2 * d), gy = (metresZ(c, rr - d * k) - metresZ(c, rr + d * k)) / (2 * d);
    const slope = Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI;
    const soil = soilText(soilAt(mx, my));
    tip.hidden = false;
    tip.innerHTML = `<b>The ground here</b><span>${Math.round(z)} m above sea level · slope ${Math.round(slope)}°</span>${soil ? `<span>${soil}</span>` : ''}`;
    placeTip(e, r);
  }
  /** Put the reading beside the tap, always inside the frame. */
  function placeTip(e, r) {
    const x = e.clientX - r.left, y = e.clientY - r.top;
    tip.dataset.side = 'free';
    const w = tip.offsetWidth, h = tip.offsetHeight, pad = 8;
    let left = x > r.width / 2 ? x - w - 14 : x + 14;
    left = Math.max(pad, Math.min(r.width - w - pad, left));
    let top = y - h / 2;
    if (w > r.width * 0.6) top = y + h + 20 < r.height ? y + 18 : y - h - 18;   // narrow screens: above or below the tap instead
    top = Math.max(pad, Math.min(r.height - h - pad, top));
    tip.style.setProperty('--x', `${left}px`);
    tip.style.setProperty('--y', `${top}px`);
  }

  /* ---------- Compass and scale bar ---------- */
  let compass = null, scaleBar = null;
  if (hud && canvas.parentElement) {
    compass = document.createElement('div');
    compass.className = 'fv-compass'; compass.setAttribute('aria-hidden', 'true');
    compass.innerHTML = '<i></i><b>N</b>';
    scaleBar = document.createElement('div');
    scaleBar.className = 'fv-scale'; scaleBar.setAttribute('aria-hidden', 'true');
    scaleBar.innerHTML = '<i></i><span></span>';
    canvas.parentElement.append(compass, scaleBar);
  }
  const hA = new THREE.Vector3(), hB = new THREE.Vector3(), right = new THREE.Vector3();
  let hudLast = '';
  function placeHud() {
    if (!compass || !meta) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    hA.copy(controls.target).project(camera);
    hB.copy(controls.target).add(new THREE.Vector3(0, 0, -1)).project(camera);   // north is -z
    const ang = Math.atan2((hB.x - hA.x) * w, (hB.y - hA.y) * h);
    // metres per pixel at the middle of the farm, along the screen's horizontal
    right.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
    hB.copy(controls.target).addScaledVector(right, 100 * UNIT).project(camera);
    const pxPer100 = Math.hypot((hB.x - hA.x) * w / 2, (hB.y - hA.y) * h / 2);
    const L = [50, 100, 200, 250, 500].find((m) => (m / 100) * pxPer100 >= 56) || 500;
    const px = Math.round((L / 100) * pxPer100);
    const key = `${ang.toFixed(2)}|${px}`;
    if (key === hudLast) return;
    hudLast = key;
    compass.style.setProperty('--a', `${ang}rad`);
    scaleBar.style.setProperty('--w', `${px}px`);
    scaleBar.lastChild.textContent = `${L} m`;
  }

  /* ---------- The survey drone: flies the scan lines, then patrols ---------- */
  const dPos = new THREE.Vector3(), dGoal = new THREE.Vector3();
  let dHeading = 0, dInit = false;
  function flyDrone(t, dt) {
    const S = meta.size * UNIT, GR = meta.ground, rv = uniforms.uReveal.value;
    const scanning = ready && rv < 1.1 && rv > -0.05;
    let x01, y01, alt;
    if (scanning) {
      // back and forth along the scan front, like survey flight lines
      const ph = (t * 0.22) % 2, tri = ph < 1 ? ph : 2 - ph;
      y01 = 0.04 + 0.92 * tri;
      x01 = Math.max(0.02, Math.min(0.98, (rv - (1 - y01) * 0.18) / 0.82));
      alt = 120;
    } else {
      const a = t * 0.12;
      x01 = 0.5 + 0.33 * Math.cos(a); y01 = 0.5 + 0.33 * Math.sin(a);
      alt = 150;
    }
    const gy = sceneY(x01 * (GR - 1), (1 - y01) * (GR - 1));
    dGoal.set((x01 - 0.5) * S, gy + alt * UNIT * EX, -(y01 - 0.5) * S);
    if (!dInit) { dPos.copy(dGoal); dInit = true; }
    const prev = dPos.clone();
    dPos.lerp(dGoal, 1 - Math.exp(-dt * 4));
    const v = dPos.clone().sub(prev);
    if (v.lengthSq() > 1e-10) { const d = Math.atan2(v.x, v.z) - dHeading; dHeading += Math.atan2(Math.sin(d), Math.cos(d)) * Math.min(1, dt * 6); }
    drone.position.copy(dPos);
    drone.rotation.set(0, 0, 0);
    drone.rotateY(dHeading);
    drone.rotateX(Math.min(0.25, v.length() / Math.max(dt, 1e-3) * 0.05));
    drone.userData.rotors.forEach((r, i) => { r.rotation.y += dt * (i % 2 ? 40 : -40); });
    // laser fan down to the ground while scanning
    const fan = drone.userData.fan;
    fan.material.opacity += ((scanning ? 0.22 : 0) - fan.material.opacity) * Math.min(1, dt * 4);
    fan.scale.y = (dPos.y - gy) / (drone.userData.size);
    fan.visible = fan.material.opacity > 0.01;
    drone.visible = mode !== 'under' && dPos.x <= uniforms.uCut.value;
  }

  function placePins() {
    if (!pinEls.length || !ground) return;
    const w = canvas.clientWidth, h = canvas.clientHeight, S = meta.size * UNIT;
    for (const q of pinEls) {
      const [c, r] = toGrid(q.mx, q.my);
      tmp.set(q.mx * UNIT - S / 2, sceneY(c, r) + 18 * UNIT * EX, S / 2 - q.my * UNIT).project(camera);
      const x = ((tmp.x + 1) / 2) * w, y = ((1 - tmp.y) / 2) * h;
      const vis = tmp.z < 1 && x > -20 && x < w + 20 && y > -20 && y < h + 20;
      q.el.style.left = `${x}px`; q.el.style.top = `${y}px`;
      q.el.style.opacity = vis ? 1 : 0;
      q.el.classList.toggle('pin--left', x > w * 0.7);
    }
  }

  /* ---------- Underground labels, on whichever face points at the camera ---------- */
  function buildLabels(root, und) {
    const u = und.units[und.main ?? 0], gw = und.groundwater;
    const soilHz = u.horizons.filter((h) => !ROCK_TEXTURES.includes(h.texture));
    const onRock = u.horizons.length > soilHz.length;
    const base = soilHz.at(-1).bottom_cm;
    const tex = (h) => TEXTURE_NAMES[h.texture] || h.texture.toLowerCase();
    const rockName = /granite|granodiorite|diorite/i.test(u.material || '') ? 'granite' : 'rock';
    const rows = [
      { depth: base / 200, text: `Soil · ${tex(soilHz[0])} · ${base} cm${onRock ? `, then weathered ${rockName}` : ''}` },
      { depth: 7, text: `Weathered ${rockName} · drawn, not sampled` },
      { depth: 40, text: `Solid ${rockName}, cracked · drawn` },
      { depth: gw.depth_m, text: `Groundwater · ${Math.round(gw.depth_m)} m down · well ${gw.well_km} km away, ${gw.date.slice(0, 4)}`, water: true },
    ];
    for (const r of rows) {
      const el = document.createElement('span');
      el.className = 'fv-tag' + (r.water ? ' is-water' : '');
      el.textContent = r.text;
      root.append(el);
      markers.push({ el, depth: r.depth, water: !!r.water });
    }
  }
  const tmp = new THREE.Vector3();
  function placeLabels() {
    if (!markers.length || !ground) return;
    const on = uniforms.uMode2.value.y;
    const S = meta.size * UNIT, pos = ground.geometry.attributes.position, GR = meta.ground;
    const K = block.material.uniforms.uK.value;
    const w = canvas.clientWidth, hgt = canvas.clientHeight;
    const cam = camera.position.clone().sub(controls.target).normalize();
    // four faces: outward normal and the surface vertex at the middle of that edge
    const mid = Math.floor(GR / 2);
    const face = (n, i, fx, fz) => ({ n, top: pos.getY(i), fx, fz });
    const cutX = uniforms.uCut.value, cutOn = cutX < S / 2;
    const faces = [
      face([0, 1], GR * (GR - 1) + mid, cutOn ? (cutX - S / 2) / 2 : pos.getX(GR * (GR - 1) + mid), S / 2),
      cutOn ? { n: [1, 0], top: sceneY((cutX + S / 2) / S * (GR - 1), mid), fx: cutX, fz: 0 } : face([1, 0], mid * GR + GR - 1, S / 2, pos.getZ(mid * GR + GR - 1)),
      face([0, -1], mid, cutOn ? (cutX - S / 2) / 2 : pos.getX(mid), -S / 2),
      face([-1, 0], mid * GR, -S / 2, pos.getZ(mid * GR)),
    ];
    const f = faces.reduce((a, b) => (b.n[0] * cam.x + b.n[1] * cam.z > a.n[0] * cam.x + a.n[1] * cam.z ? b : a));
    const top = f.top, fx = f.fx, fz = f.fz;
    let prevY = -1e9;
    for (const m of markers) {
      tmp.set(fx, top - showDepth(m.depth) * K, fz).project(camera);
      const half = (m.el.offsetWidth || 220) / 2 + 10;
      const x = Math.max(half, Math.min(w - half, ((tmp.x + 1) / 2) * w));
      let y = ((1 - tmp.y) / 2) * hgt;
      y = Math.max(y, prevY + 26); prevY = y;
      const vis = on > 0.6 && tmp.z < 1 && !m.off;
      m.el.style.opacity = vis ? Math.min(1, (on - 0.6) * 2.5) : 0;
      m.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    }
  }

  /* ---------- Tap a tree to measure it ---------- */
  function indexTrees(list) {
    const cell = 8, grid = new Map();
    for (const t of list) {
      const k = `${Math.floor(t[0] / cell)},${Math.floor(t[1] / cell)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(t);
    }
    return { cell, grid };
  }
  function nearestTree(mx, my, maxR = 4) {
    if (!treeList) return null;
    const { cell, grid } = treeList; let best = null, bd = maxR;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const t of grid.get(`${Math.floor(mx / cell) + dx},${Math.floor(my / cell) + dy}`) || []) {
        const d = Math.hypot(t[0] - mx, t[1] - my);
        if (d < Math.max(bd, 0) && d < Math.max(1.2, t[3] / 10)) { bd = d; best = t; }
      }
    }
    return best;
  }
  function clearPick() { pick.set(0, 0, 0); if (tip) tip.hidden = true; }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || !ground) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(ground).find((h) => h.point.x <= uniforms.uCut.value);
    if (onGroundClick) {
      if (hit) onGroundClick({ mx: hit.point.x / UNIT + meta.size / 2, my: -hit.point.z / UNIT + meta.size / 2 });
      controls.autoRotate = false;
      return;
    }
    if (!hit) return clearPick();
    if (!trees || mode === 'under' || mode === 'earth') { pick.set(0, 0, 0); showGround(hit.point, e, r); controls.autoRotate = false; return; }
    // walk the ray towards the ground hit and stop at the first tree crown it passes through
    const S = meta.size, from = ray.ray.origin, to = hit.point;
    let found = null;
    for (let s = 0; s <= 1.0001 && !found; s += 1 / 120) {
      const p = from.clone().lerp(to, s);
      const mx = p.x / UNIT + S / 2, my = -p.z / UNIT + S / 2;
      if (mx < 0 || my < 0 || mx > S || my > S) continue;
      const t = nearestTree(mx, my, 3.5);
      if (!t) continue;
      const groundY = to.y;   // close enough at this scale
      if (p.y <= groundY + (t[2] / 10) * EX * UNIT * 1.1) found = t;
    }
    if (!found) { const mx = to.x / UNIT + S / 2, my = -to.z / UNIT + S / 2; found = nearestTree(mx, my, 3); }
    if (!found) { pick.set(0, 0, 0); showGround(to, e, r); controls.autoRotate = false; return; }
    pick.set(found[0], found[1], Math.max(1.5, found[3] / 10));
    if (tip) {
      tip.hidden = false;
      tip.innerHTML = `<b>One tree, measured</b><span>${(found[2] / 10).toFixed(1)} m tall · crown about ${(found[3] / 5).toFixed(1)} m across</span>`;
      placeTip(e, r);
    }
    controls.autoRotate = false;
  });

  /* ---------- Render loop (only while on screen) ---------- */
  let visible = true, raf = 0, last = performance.now();
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w / h < 0.9 ? 42 : 30;
    camera.updateProjectionMatrix();
    if (trees) trees.material.uniforms.uPx.value = h * renderer.getPixelRatio() / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  };
  new ResizeObserver(resize).observe(canvas);
  const goal = new THREE.Vector3();
  const frame = (now) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const k = 1 - Math.exp(-dt * 5);
    uniforms.uMode.value.lerp(target, k);
    uniforms.uMode2.value.lerp(target2, k);
    uniforms.uTime.value = now / 1000;
    if (ready) uniforms.uReveal.value = REDUCED ? 1.12 : Math.min(revealTo, Math.max(uniforms.uReveal.value, uniforms.uReveal.value + dt * (drone ? 0.17 : 0.42)));
    if (snapNext) { uniforms.uMode.value.copy(target); uniforms.uMode2.value.copy(target2); uniforms.uReveal.value = 1.12; }
    const un = uniforms.uMode2.value.y;
    if (block) block.material.uniforms.uK.value = SKIRT_K + (UNDER_K - SKIRT_K) * un;
    // in the underground view, look a little lower so the whole profile is in frame
    const half = meta ? (meta.size * UNIT) / 2 : 3.5, cutOn = uniforms.uCut.value < half;
    if (fixedTarget) goal.copy(fixedTarget);
    else { goal.copy(TARGET).lerp(TARGET_UNDER, un); if (cutOn) goal.x = (uniforms.uCut.value - half) / 2; }   // centre on what the cut leaves
    controls.target.lerp(goal, snapNext ? 1 : k);
    if (frameGoal && framing > 0) {
      const off = camera.position.clone().sub(controls.target);
      sph.setFromVector3(off);
      const kk = snapNext ? 1 : k * 0.8;
      sph.phi += (Math.PI / 2 - frameGoal.elev - sph.phi) * kk;
      const fit = Math.max(1, 1.3 / camera.aspect);   // narrow screens: step back so the whole farm stays in view as it turns
      sph.radius += (frameGoal.dist * fit * (cutOn ? 0.78 : 1) - sph.radius) * kk;
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
      framing = Math.max(0, framing - dt * 0.7);
    }
    if (sweep && ground) { cutWant = 0.55 + 0.27 * Math.sin(now / 1000 * 0.32); applyCut(); }
    if (drone && ground) flyDrone(now / 1000, dt);
    controls.update();
    renderer.render(scene, camera);
    placeLabels();
    placePins();
    placeHud();
    loop();
  };
  const loop = () => { if (visible && !raf && !document.hidden) raf = requestAnimationFrame(frame); };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; loop(); }, { rootMargin: '120px' }).observe(canvas);
  document.addEventListener('visibilitychange', loop);
  resize();
  loop();
  return api;
}

/** A generic four-rotor survey drone (no particular make), drawn larger than life so it reads at farm scale. */
function buildDrone(UNIT) {
  const k = 5.2 * UNIT;   // one drone unit, in scene units (drawn about 60 m across so it reads at farm scale)
  const g = new THREE.Group();
  const mat = (c, o = {}) => new THREE.MeshBasicMaterial({ color: c, ...o });
  const shell = mat(0xdfe4e7), dark = mat(0x22272b), light = mat(0xf4f6f7);
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 4.2), shell); g.add(body);
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.35, 3.2), light); top.position.y = 0.6; g.add(top);
  const pod = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 12), dark); pod.position.set(0, -0.75, 1.3); g.add(pod);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), mat(0xc6f36b)); led.position.set(0, 0.2, 2.15); g.add(led);
  const rotors = [];
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.35, 5.4), dark);
    arm.position.set(sx * 1.9, 0.1, sz * 1.9); arm.rotation.y = Math.atan2(sx, sz); g.add(arm);
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.7, 14), shell);
    motor.position.set(sx * 3.7, 0.35, sz * 3.7); g.add(motor);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(2.3, 28), mat(0xd6dde2, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }));
    disc.rotation.x = -Math.PI / 2; disc.position.set(sx * 3.7, 0.78, sz * 3.7);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.06, 0.32), mat(0x9aa4aa, { transparent: true, opacity: 0.6 }));
    const hub = new THREE.Group(); hub.position.set(sx * 3.7, 0.8, sz * 3.7); hub.add(blade);
    g.add(disc, hub); rotors.push(hub);
  }
  // laser fan: a thin sheet from the sensor down to the ground, across the flight line
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -5, -1, 0, 5, -1, 0], 3));
  const fan = new THREE.Mesh(fg, mat(0xc6f36b, { transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  fan.position.set(0, -0.9, 1.3);
  g.add(fan);
  g.scale.setScalar(k);
  g.userData = { rotors, fan, size: k };
  g.traverse((o) => { o.frustumCulled = false; });
  return g;
}

/** The four sides of the block, as vertical strips from the surface down to a flat base. */
function buildBlock(g, GR, S, extra, shared) {
  const pos = g.attributes.position, uv = g.attributes.uv;
  const ROWS = 48;
  const P = [], TOP = [], T = [], UV = [], IDX = [];
  const sides = [
    [...Array(GR).keys()],                                          // north edge
    [...Array(GR).keys()].map((i) => (i + 1) * GR - 1),             // east edge
    [...Array(GR).keys()].map((i) => GR * (GR - 1) + (GR - 1 - i)), // south edge
    [...Array(GR).keys()].map((i) => (GR - 1 - i) * GR),            // west edge
  ];
  let base = 0;
  for (const edge of sides) {
    for (const i of edge) for (let r = 0; r < ROWS; r++) {
      const t = Math.pow(r / (ROWS - 1), 1.7);   // denser near the surface where the soil layers are thin
      P.push(pos.getX(i), 0, pos.getZ(i)); TOP.push(pos.getY(i)); T.push(t); UV.push(uv.getX(i), uv.getY(i));
    }
    for (let a = 0; a < edge.length - 1; a++) for (let r = 0; r < ROWS - 1; r++) {
      const p0 = base + a * ROWS + r, p1 = p0 + ROWS;
      IDX.push(p0, p1, p0 + 1, p1, p1 + 1, p0 + 1);
    }
    base += edge.length * ROWS;
  }
  // flat base
  const b0 = base;
  for (const [x, z] of [[-S / 2, -S / 2], [S / 2, -S / 2], [S / 2, S / 2], [-S / 2, S / 2]]) { P.push(x, 0, z); TOP.push(0); T.push(1); UV.push(0.5, 0.5); }
  IDX.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('aTop', new THREE.Float32BufferAttribute(TOP, 1));
  geo.setAttribute('aT', new THREE.Float32BufferAttribute(T, 1));
  geo.setAttribute('aUv', new THREE.Float32BufferAttribute(UV, 2));
  geo.setIndex(IDX);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), S);
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...shared, ...extra },
    vertexShader: BLOCK_VERT, fragmentShader: BLOCK_FRAG, extensions: { derivatives: true },
  }));
  mesh.frustumCulled = false;
  return mesh;
}
