// Dotted Ocean — Occlusion (brighter)
import * as THREE from "https://esm.sh/three@0.160.0";

/* ===== look knobs ===== */
const BG_TOP = 0x04142a, BG_BOT = 0x02060d;

const DOT_COL_NEAR = 0x7ec7ff;
const DOT_COL_FAR  = 0x3aa1ff;

const GRID_X = 220;
const GRID_Z = 320;
const STEP   = 0.12;

// brighter / larger dots
const NEAR_SIZE = 0.060;
const FAR_SIZE  = 0.040;
const NEAR_OP   = 1.0;
const FAR_OP    = 0.65;

const LOOP_SEC = 12;
const OCTAVES  = 6;
const AMP_MIN = 0.04, AMP_MAX = 0.18;
const FREQ_MIN = 0.45, FREQ_MAX = 1.7;

/* renderer / scene / camera */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25; // brighter overall
renderer.setClearColor(new THREE.Color(BG_BOT).lerp(new THREE.Color(BG_TOP), 0.6), 1);
document.body.style.margin = "0";
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 200);
camera.position.set(0.0, 4.6, 8.1);
camera.lookAt(0, 0.45, -6);

/* dot sprite with harder core (helps alphaTest) */
function circleTexture() {
  const s = 128, c = document.createElement("canvas"); c.width=c.height=s;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(s/2, s/2, 0, s/2, s/2, s/2);
  // stronger center, slower falloff
  grd.addColorStop(0.00, "rgba(255,255,255,1.0)");
  grd.addColorStop(0.25, "rgba(255,255,255,0.95)");
  grd.addColorStop(0.55, "rgba(255,255,255,0.55)");
  grd.addColorStop(1.00, "rgba(255,255,255,0.0)");
  g.fillStyle = grd; g.fillRect(0,0,s,s);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
}
const dotTex = circleTexture();

/* grid builder */
function makeWaveLayer({color, size, opacity, depthOffset=0, fogFade=1.0, mode="near"}) {
  const count = GRID_X * GRID_Z;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const base = new Float32Array(count * 2);

  let i = 0, j = 0;
  const halfX = (GRID_X-1) * STEP * 0.5;
  const halfZ = (GRID_Z-1) * STEP * 0.5;

  for (let gz = 0; gz < GRID_Z; gz++) {
    for (let gx = 0; gx < GRID_X; gx++) {
      const x = gx * STEP - halfX;
      const z = -(gz * STEP - halfZ + depthOffset);
      base[j++] = x; base[j++] = z;
      pos[i++] = x; pos[i++] = 0; pos[i++] = z;
    }
  }

  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("base", new THREE.BufferAttribute(base, 2));

  const mat = new THREE.PointsMaterial({
    color,
    map: dotTex,
    size,
    sizeAttenuation: true,
    transparent: true,
    opacity,
    depthTest: true,
    depthWrite: mode === "near",          // near layer writes depth
    alphaTest: mode === "near" ? 0.25 : 0.0, // lower threshold → brighter cores kept
    blending: THREE.AdditiveBlending
  });

  const pts = new THREE.Points(geo, mat);
  pts.userData = { pos, base, mode, fogFade };
  pts.renderOrder = mode === "near" ? 0 : 1;
  scene.add(pts);
  return pts;
}

// far layer: half-step offset for pattern decorrelation
const farLayer = makeWaveLayer({
  color: DOT_COL_FAR, size: FAR_SIZE, opacity: FAR_OP,
  depthOffset: STEP / 2, fogFade: 0.8, mode: "far"
});
farLayer.position.x = STEP / 2;

// near layer
const nearLayer = makeWaveLayer({
  color: DOT_COL_NEAR, size: NEAR_SIZE, opacity: NEAR_OP,
  depthOffset: 0, fogFade: 1.0, mode: "near"
});

/* looped multi-sine (same motion you liked) */
function mulberry32(seed){ return function(){ let t=seed+=0x6D2B79F5; t=Math.imul(t^t>>>15,t|1); t^=t+Math.imul(t^t>>>7,t|61); return ((t^t>>>14)>>>0)/4294967296; } }
const rnd = mulberry32(1337);
const waves = [];
for (let k=0;k<OCTAVES;k++){
  const dir = rnd()*Math.PI*2;
  const freq = THREE.MathUtils.lerp(FREQ_MIN, FREQ_MAX, rnd());
  waves.push({
    kx: Math.cos(dir)*freq,
    kz: Math.sin(dir)*freq,
    amp: THREE.MathUtils.lerp(AMP_MIN, AMP_MAX, rnd()),
    a: (rnd()*2.0 + 0.8),
    b: (rnd()*2.0 + 0.8)
  });
}
const breath = (th)=> 1.0 + 0.08*Math.sin(th*2.0 + 0.3) + 0.04*Math.cos(th*3.0 + 1.1);
function heightAt(x, z, th){
  let y=0.0, br=breath(th);
  for(const w of waves){
    const ph = w.a*Math.sin(th) + w.b*Math.cos(th);
    y += Math.sin(w.kx*x + w.kz*z + ph) * w.amp * br;
  }
  return y;
}

/* update */
function updateLayer(points, th, curvature = 0.0009) {
  const { pos, base, mode } = points.userData;
  for (let idx=0, p=0, b=0; idx<base.length/2; idx++, p+=3, b+=2) {
    const x = base[b], z = base[b+1];
    const y = heightAt(x, z, th);
    const curve = -curvature * (z * z);

    // mild far fade so horizon stays elegant
    let fade = 1.0;
    if (mode === "far") {
      const depthFactor = THREE.MathUtils.clamp(1.0 - (Math.abs(z) / (GRID_Z * STEP * 0.5)), 0.0, 1.0);
      fade = Math.pow(depthFactor, 1.5);
    }

    pos[p]   = x;
    pos[p+1] = (y + curve) * fade;
    pos[p+2] = z;
  }
  points.geometry.attributes.position.needsUpdate = true;
}

/* resize */
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

/* loop */
renderer.setAnimationLoop((ms) => {
  const th = (ms/1000) * (2*Math.PI/LOOP_SEC);
  updateLayer(nearLayer, th);
  updateLayer(farLayer,  th * 0.98);
  renderer.render(scene, camera);
});
