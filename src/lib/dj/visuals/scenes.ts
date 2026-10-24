/**
 * Fragment shaders, one program per scene. Each defines `vec3 scene(vec2 p)`
 * in linear light; the shared `main` adds energy, flash, vignette, tone
 * mapping and dither. GLSL ES 1.00 so WebGL1 and WebGL2 both run them.
 */
export const header = `precision highp float;
uniform vec2 uRes;
uniform float uTime, uPulse, uBass, uMid, uHigh, uBar, uTravel, uFlash, uEnergy, uMix;
uniform vec3 uPal[4];
uniform sampler2D uSpec;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
// Palette gradient: shadow -> body -> accent -> highlight.
vec3 grad(float t) {
  t = clamp(t, 0., 1.) * 3.;
  vec3 c = mix(uPal[0], uPal[1], clamp(t, 0., 1.));
  c = mix(c, uPal[2], clamp(t - 1., 0., 1.));
  return mix(c, uPal[3], clamp(t - 2., 0., 1.));
}
// Ping-pong through the gradient so wrapping values never jump.
vec3 cyc(float t) { return grad(abs(fract(t) * 2. - 1.)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`

const main = `
void main() {
  vec2 p = (2. * gl_FragCoord.xy - uRes) / uRes.y;
  vec3 c = scene(p) * (0.4 + 0.45 * uEnergy);
  c += (uPal[2] * 0.5 + uPal[3] * 0.3) * uFlash;
  c *= 1. - 0.28 * dot(p * 0.5, p * 0.5);
  // Tone map on luminance so bright frames stay saturated instead of white.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= (1. + l / 4.) / (1. + l);
  c = max(mix(vec3(l * (1. + l / 4.) / (1. + l)), c, 1.35), 0.);
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  c += (hash(gl_FragCoord.xy + fract(uTime * 7.)) - 0.5) / 128.;
  // Dissolve in from the centre in soft organic waves; uMix is 1 when solo.
  float wave = 0.5 + 0.5 * sin(p.x * 3. + uTime) * sin(p.y * 3. - uTime * 0.7);
  float edge = uMix * 1.8 - 0.35 - length(p) * 0.35 - wave * 0.2;
  gl_FragColor = vec4(c, smoothstep(0., 0.45, edge));
}
`

const tunnel = `
vec3 scene(vec2 p) {
  p *= rot(uBar * 0.5 + uTime * 0.04);
  float r = length(p), a = atan(p.y, p.x);
  float z = 0.4 / max(r, 0.001) + uTravel;
  float rings = 0.5 + 0.5 * sin(z * 6.2831);
  float spokes = 0.5 + 0.5 * cos(a * 6. + z * 0.8);
  float wall = smoothstep(0., 1., rings * 0.6 + spokes * 0.4);
  vec3 c = grad(0.12 + 0.6 * wall) * (0.3 + 0.7 * wall);
  c += uPal[3] * pow(rings, 14.) * (0.3 + 1.2 * uPulse);
  c += uPal[2] * pow(spokes, 24.) * (0.2 + 0.8 * uHigh);
  c = mix(uPal[0] * 0.3, c, smoothstep(0., 0.9, r));
  c += uPal[2] * 0.04 / (r + 0.07) * (0.3 + uPulse) * (0.4 + uBass);
  return c;
}
`

const liquid = `
vec3 scene(vec2 p) {
  p *= 1.3;
  float t = uTime * 0.22;
  for (int i = 1; i < 7; i++) {
    float f = float(i);
    p.x += 0.6 / f * sin(f * p.y + t + 0.3 * f + uBass * 1.1);
    p.y += 0.6 / f * cos(f * p.x + t * 1.1 + 0.5 * f);
  }
  float v = 0.5 + 0.5 * sin(p.x + p.y + uMid * 0.8);
  float w = 0.5 + 0.5 * sin(p.x * 0.7 - p.y * 1.3 + t);
  vec3 c = grad(0.08 + v * 0.8);
  c = mix(c, uPal[3], pow(w * v, 5.) * (0.4 + 0.9 * uPulse));
  return c * (0.55 + 0.45 * v + 0.45 * uPulse);
}
`

const kaleido = `
vec3 scene(vec2 p) {
  float r = length(p), a = atan(p.y, p.x) + uTime * 0.06 + uBar * 0.25;
  float n = 8.;
  a = abs(mod(a, 6.2831 / n) - 3.14159 / n);
  p = r * vec2(cos(a), sin(a)) * (1.3 - 0.35 * uPulse);
  vec3 c = vec3(0.);
  for (int i = 0; i < 7; i++) {
    p = abs(p) / dot(p, p) - vec2(0.86 + 0.05 * sin(uTime * 0.17), 0.62 + 0.16 * uBass);
    float l = length(p);
    c += cyc(float(i) * 0.11 + l * 0.08 + uTime * 0.02) * exp(-l * 1.6) * 0.26;
  }
  // Square for contrast: deep shadows between bright filaments.
  c *= c * 2.2;
  return c * (0.6 + 1.2 * uPulse) * smoothstep(1.9, 0.1, r) + uPal[0] * 0.35;
}
`

const ring = `
vec3 scene(vec2 p) {
  p *= rot(uTime * 0.04);
  float r = length(p), a = atan(p.y, p.x), u = abs(a) / 3.14159;
  float bins = 64.;
  float s = texture2D(uSpec, vec2((floor(u * bins) + 0.5) / bins, 0.5)).r;
  float base = 0.32 + 0.05 * uPulse, len = 0.02 + s * 0.48;
  float bar = step(fract(u * bins), 0.62)
    * smoothstep(base - 0.004, base, r) * smoothstep(base + len + 0.005, base + len, r);
  vec3 c = grad(0.35 + 1.3 * (r - base)) * bar * 1.4;
  c += uPal[3] * 0.004 / (abs(r - base) + 0.004) * (0.4 + 1.6 * uPulse);
  c += uPal[1] * smoothstep(base, 0., r) * 0.7 * uBass;
  float ripple = smoothstep(0.035, 0., abs(fract(r * 2.2 - uTravel * 0.35) - 0.5));
  c += uPal[2] * 0.14 * ripple * smoothstep(1.8, 0.4, r) * (0.3 + uEnergy);
  return c + uPal[0] * 0.6;
}
`

const synthGrid = `
vec3 scene(vec2 p) {
  vec3 c = grad(clamp(0.5 + p.y * 0.45, 0., 1.)) * 0.3;
  vec2 sp = p - vec2(0., 0.2);
  float sr = length(sp), sunR = 0.42 + 0.03 * uPulse;
  // Sun with scrolling bands cut into its lower half.
  float bands = max(step(0.5, fract(sp.y * 14. - uTime * 0.4)), step(0.05, sp.y));
  float sun = smoothstep(sunR, sunR - 0.01, sr) * bands;
  c = mix(c, grad(0.62 + sp.y * 0.7), sun);
  c += uPal[2] * 0.12 * exp(-max(sr - sunR, 0.) * 5.) * (0.5 + uBass);
  float horizon = -0.08;
  if (p.y < horizon) {
    float z = 0.5 / (horizon - p.y);
    vec2 f = abs(fract(vec2(p.x * z, z + uTravel * 2.5)) - 0.5);
    float line = smoothstep(0.03 + 0.012 * z, 0., min(f.x, f.y));
    c = uPal[0] * 0.5 + grad(0.75) * line * exp(-z * 0.12) * (0.5 + 1.3 * uPulse);
  }
  c += uPal[2] * 0.3 * exp(-abs(p.y - horizon) * 14.) * (0.6 + uBass);
  return c;
}
`

const aurora = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.6 + grad(0.25) * 0.12 * (1. - p.y);
  for (int i = 0; i < 4; i++) {
    float f = float(i);
    float y = 0.22 * sin(p.x * (1.2 + f * 0.4) + uTime * (0.22 + f * 0.06) + f * 1.7)
      + 0.12 * sin(p.x * 3.1 - uTime * 0.35 + f) + 0.12 * f - 0.25 + uMid * 0.08;
    float d = p.y - y;
    float curtain = exp(-max(d, 0.) * (2.5 + f)) * smoothstep(-0.02, 0.03, d);
    float rays = 0.55 + 0.45 * sin(p.x * 38. + f * 3. + uTime * (0.4 + f * 0.2));
    c += grad(0.4 + f * 0.17) * curtain * rays * (0.3 + 0.55 * uBass + 0.35 * uPulse);
  }
  float star = step(0.996, hash(floor((p + 3.) * 110.)));
  return c + uPal[3] * star * (0.3 + 0.7 * uHigh);
}
`

const crystal = `
vec2 hash2(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}
vec3 scene(vec2 p) {
  p = p * (3.2 - 0.4 * uPulse) + vec2(uTime * 0.05, uTravel * 0.08);
  vec2 n = floor(p), f = fract(p), id = n;
  float d1 = 8., d2 = 8.;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = 0.5 + 0.4 * sin(uTime * 0.6 + 6.2831 * hash2(n + g));
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; id = n + g; }
      else if (d < d2) d2 = d;
    }
  float h = hash(id);
  vec3 c = grad(0.12 + 0.55 * h) * (0.3 + 0.7 * smoothstep(0., 0.7, d1));
  // A different handful of cells lights up on every beat.
  float lit = smoothstep(0.8, 1., fract(h * 7. + floor(uBar * 4.) * 0.37));
  c += uPal[3] * lit * uPulse * 0.9;
  c += uPal[2] * smoothstep(0.07, 0., d2 - d1) * (0.35 + 1.1 * uHigh);
  return c;
}
`

const hyperspace = `
vec3 scene(vec2 p) {
  float r = length(p), a = atan(p.y, p.x) / 6.2831 + 0.5;
  vec3 c = uPal[0] * 0.4;
  for (int i = 0; i < 3; i++) {
    float f = float(i), seg = 90. + f * 40.;
    float h = hash(vec2(floor(a * seg), f));
    float z = fract(h * 13.1 + uTravel * (0.6 + h) * 0.35);
    float pos = z * z * 1.8, len = 0.05 + 0.35 * z * (0.4 + uBass);
    float streak = smoothstep(0.5, 0.1, abs(fract(a * seg) - 0.5))
      * smoothstep(pos - len, pos, r) * smoothstep(pos + 0.01, pos, r);
    c += grad(0.45 + 0.5 * h) * streak * z * 1.7;
  }
  return c + uPal[2] * 0.06 / (r + 0.1) * (0.4 + uPulse);
}
`

const ridges = `
vec3 scene(vec2 p) {
  float x = p.x * 0.5 * uRes.y / uRes.x + 0.5, y = p.y * 0.5 + 0.5;
  vec3 c = uPal[0] * 0.5;
  float s = texture2D(uSpec, vec2(abs(x - 0.5) * 1.8, 0.5)).r;
  float body = exp(-pow((x - 0.5) * 3.2, 2.));
  // Back to front: each ridge hides the glow of those behind it.
  for (int i = 0; i < 14; i++) {
    float f = float(i);
    float wobble = 0.5 + 0.5 * sin(x * 22. + f * 1.3 + uTime * 0.8);
    float h = 0.86 - f * 0.058
      + body * (0.05 + 0.3 * s * (0.4 + 0.6 * wobble)) * (0.6 + 0.4 * sin(f + uTime * 0.3));
    if (y < h) c = uPal[0] * 0.5;
    c += grad(0.3 + f * 0.04 + s * 0.3) * smoothstep(0.006, 0., abs(y - h)) * (0.7 + 0.8 * uPulse);
  }
  return c;
}
`

const lava = `
vec3 scene(vec2 p) {
  float v = 0.;
  for (int i = 0; i < 7; i++) {
    float f = float(i);
    vec2 o = vec2(sin(uTime * (0.21 + f * 0.05) + f * 2.1) * 0.9,
      cos(uTime * (0.17 + f * 0.04) + f * 1.3) * 0.6);
    float rad = 0.11 + 0.05 * sin(f * 3.) + 0.06 * uBass;
    v += rad * rad / dot(p - o, p - o);
  }
  float blob = smoothstep(0.9, 1.1, v), rim = smoothstep(0.55, 1., v) * (1. - blob);
  vec3 c = uPal[0] * 0.6 + grad(0.2) * 0.2 * (1. - length(p) * 0.4);
  c = mix(c, grad(clamp(0.35 + v * 0.1, 0., 1.)), blob);
  return c + uPal[3] * rim * (0.4 + 1.2 * uPulse);
}
`

const hex = `
vec3 scene(vec2 p) {
  p = rot(uTime * 0.02) * p * 6.;
  vec2 r = vec2(1., 1.732), h = r * 0.5;
  vec2 a = mod(p, r) - h, b = mod(p - h, r) - h;
  vec2 g = dot(a, a) < dot(b, b) ? a : b, id = p - g;
  float edge = 0.5 - max(dot(abs(g), normalize(r)), abs(g.x));
  // Rings of cells ripple outward with the music.
  float d = length(id) / 6.;
  float lit = smoothstep(0.55, 1., sin(d * 8. - uTravel * 2.)) * (0.35 + uPulse);
  vec3 c = uPal[0] * 0.5 + grad(0.2 + 0.6 * fract(hash(id) * 0.3 + d * 0.2)) * lit;
  return c + uPal[2] * smoothstep(0.05, 0., edge) * (0.25 + 0.8 * uHigh);
}
`

const laser = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.25 + uPal[1] * 0.05 * (1. + p.y);
  // Eight beams fan up from the floor, eight cross down from the top corners.
  for (int i = 0; i < 16; i++) {
    float f = float(i);
    bool top = i >= 8;
    float k = top ? f - 8. : f;
    vec2 o = top ? vec2(k < 4. ? -1.7 : 1.7, 1.05) : vec2(0., -1.05);
    float base = top ? (k < 4. ? 2.4 : -2.4) + (mod(k, 4.) - 1.5) * 0.16 : (k - 3.5) * 0.17;
    float ang = base + 0.4 * sin(uTime * 0.7 + uBar * 3.1416 + f * 0.4) * (0.4 + uMid);
    vec2 d = top ? vec2(sin(ang), -cos(ang)) : vec2(sin(ang), cos(ang));
    vec2 q = p - o;
    float along = dot(q, d), dist = abs(q.x * d.y - q.y * d.x), ahead = step(0., along);
    float beam = smoothstep(0.01 + 0.006 * along, 0., dist) * ahead;
    float glow = 0.003 / (dist + 0.003) * ahead;
    // Beam groups switch on and off every beat.
    float on = step(0.45, fract(f * 0.37 + floor(uBar * 4.) * 0.25 + (top ? 0.5 : 0.)));
    c += cyc(f * 0.07 + uTime * 0.04) * (beam * 1.3 + glow * 0.12) * (0.35 + 0.65 * on)
      * (0.5 + 1.3 * uPulse) * exp(-along * 0.45);
  }
  return c;
}
`

const shapes = `
float poly(vec2 p, float n, float r) {
  float a = atan(p.x, p.y) + 3.14159, s = 6.2831 / n;
  return cos(floor(0.5 + a / s) * s - a) * length(p) - r;
}
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.3;
  // Triangles, squares and pentagons fly at the camera, spinning both ways.
  for (int i = 0; i < 12; i++) {
    float f = float(i);
    float z = fract(f / 12. - uTravel * 0.1), r = 0.05 / (1.04 - z);
    vec2 q = rot(uTime * 0.35 * (mod(f, 2.) * 2. - 1.) + f * 0.7 + uBar * 1.5708) * p;
    float d = abs(poly(q, mod(f, 3.) + 3., r)), w = 0.004 + 0.012 * z;
    float line = smoothstep(w, 0., d) + 0.005 / (d + 0.005) * 0.35;
    c += cyc(f * 0.11 + uTime * 0.03) * line * smoothstep(0., 0.25, z) * smoothstep(1., 0.8, z)
      * (0.6 + 1.5 * uPulse);
  }
  return c + uPal[2] * 0.05 / (length(p) + 0.15) * uBass;
}
`

const cubes = `
float box(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.);
}
float size() { return 0.3 + 0.07 * uBass; }
float map(vec3 p) { return box(mod(p + 1., 2.) - 1., vec3(size())); }
vec3 scene(vec2 p) {
  // Raymarch an endless grid of cubes; the camera flies down the gaps.
  vec3 ro = vec3(1., 1., uTravel * 2.), rd = normalize(vec3(p, 1.5));
  rd.xy = rot(uTime * 0.12 + uBar * 0.4) * rd.xy;
  float t = 0., glow = 0.;
  for (int i = 0; i < 70; i++) {
    float d = map(ro + rd * t);
    glow += 0.015 / (0.04 + abs(d));
    if (d < 0.001 || t > 28.) break;
    t += d * 0.9;
  }
  vec3 c = uPal[0] * 0.25;
  if (t < 28.) {
    vec3 pos = ro + rd * t, dq = size() - abs(mod(pos + 1., 2.) - 1.);
    // Edges are where two faces meet: the middle of the three distances is ~0.
    float middle = dq.x + dq.y + dq.z - max(dq.x, max(dq.y, dq.z)) - min(dq.x, min(dq.y, dq.z));
    vec3 cell = floor((pos + 1.) / 2.), col = cyc(hash(cell.xy + cell.z * 7.) * 0.8 + uTime * 0.02);
    float lit = step(0.8, fract(hash(cell.xz) + floor(uBar * 4.) * 0.31)) * uPulse;
    c = mix(c, col * (0.12 + lit * 0.6) + col * smoothstep(0.035, 0., middle) * (1.1 + 2.2 * uPulse), exp(-t * 0.11));
  }
  return c + uPal[2] * glow * 0.003 * (0.5 + uBass);
}
`

const glitch = `
vec3 rings(vec2 p) {
  float r = length(p), a = atan(p.y, p.x);
  float w = sin(r * 20. - uTravel * 5. + sin(a * 3. + uTime) * 1.6 * (0.3 + uMid));
  return mix(uPal[0] * 0.5, cyc(r * 0.35 + uTime * 0.05), smoothstep(-0.12, 0.12, w));
}
vec3 scene(vec2 p) {
  // Random rows jump sideways more often on the kick; RGB splits wider on drops.
  float row = floor(p.y * 18.), tick = floor(uTime * 12.);
  float jump = step(0.82 - 0.25 * uPulse, hash(vec2(row, tick)));
  vec2 off = vec2(jump * 0.12 * (hash(vec2(row, tick + 1.)) - 0.5), 0.);
  float split = 0.006 + 0.035 * uPulse + 0.05 * uFlash;
  vec3 c = vec3(rings(p + off + vec2(split, 0.)).r, rings(p + off).g, rings(p + off - vec2(split, 0.)).b);
  c *= 0.82 + 0.18 * sin(gl_FragCoord.y * 1.6);
  return c * (0.75 + 0.7 * uPulse);
}
`

const galaxy = `
vec3 scene(vec2 p) {
  p = rot(uTime * 0.07) * p;
  float r = length(p), a = atan(p.y, p.x);
  vec3 c = uPal[0] * 0.3;
  // Three log-spiral arms that swell with the bass.
  float arm = sin(a * 3. + log(r + 0.001) * 5.5 - uTime * 0.6);
  float density = smoothstep(0.1, 1., arm) * exp(-r * 1.3) * (1. + 0.6 * uBass);
  c += grad(0.3 + 0.5 * density + 0.2 * (1. - r)) * density * 1.3;
  vec2 g = p * 26., id = floor(g), f = fract(g) - 0.5;
  float h = hash(id);
  vec2 jitter = vec2(hash(id + 1.3), hash(id + 7.1)) - 0.5;
  float star = smoothstep(0.09 + 0.07 * uPulse, 0., length(f - jitter * 0.6)) * step(0.6, h) * (0.25 + density * 3.);
  c += cyc(h + uTime * 0.02) * star * (0.7 + uHigh);
  return c + uPal[3] * 0.05 / (r + 0.05) * (0.6 + uPulse);
}
`

const chrome = `
float blob(vec3 p) {
  p.xz = rot(uTime * 0.3) * p.xz;
  p.xy = rot(uTime * 0.17) * p.xy;
  float n = sin(p.x * 4. + uTime * 1.3) * sin(p.y * 4.3 - uTime) * sin(p.z * 3.7 + uTime * 0.7);
  return length(p) - 0.85 + n * (0.1 + 0.25 * uBass) - 0.06 * uPulse;
}
vec3 scene(vec2 p) {
  // A raymarched liquid-metal sphere; bass deepens the ripples.
  vec3 ro = vec3(0., 0., 3.), rd = normalize(vec3(p, -1.8));
  float t = 0.;
  for (int i = 0; i < 64; i++) {
    float d = blob(ro + rd * t) * 0.6;
    if (d < 0.001 || t > 8.) break;
    t += d;
  }
  vec3 c = uPal[0] * 0.4 + uPal[1] * 0.12 * (1. - length(p) * 0.5);
  if (t < 8.) {
    vec3 pos = ro + rd * t;
    vec2 e = vec2(0.002, 0.);
    vec3 n = normalize(vec3(blob(pos + e.xyy) - blob(pos - e.xyy), blob(pos + e.yxy) - blob(pos - e.yxy),
      blob(pos + e.yyx) - blob(pos - e.yyx)));
    vec3 r = reflect(rd, n);
    float fresnel = pow(1. - max(dot(-rd, n), 0.), 3.);
    float spec = pow(max(dot(r, normalize(vec3(0.5, 0.8, 0.6))), 0.), 24.);
    c = grad(0.45 + 0.5 * r.y) * 0.55 + cyc(r.x * 0.3 + r.z * 0.2 + uTime * 0.05) * fresnel * 1.3
      + uPal[3] * spec * (1. + uPulse);
    c *= 0.75 + 0.5 * uPulse;
  }
  return c + uPal[2] * 0.2 * exp(-abs(length(p) - 1.05) * 10.) * uPulse;
}
`

const city = `
vec3 scene(vec2 p) {
  vec3 c = grad(0.12 + 0.25 * (p.y * 0.5 + 0.5)) * 0.35;
  float horizon = 0.3;
  if (p.y < horizon) {
    float z = 0.4 / (horizon - p.y + 0.05);
    vec2 g = abs(fract(vec2(p.x * z * 0.5, z - uTravel)) - 0.5);
    c += uPal[2] * smoothstep(0.04, 0., min(g.x, g.y)) * 0.12 * exp(-z * 0.15);
  }
  // Eight rows of spectrum bars, far to near; bass sits in the middle columns.
  for (int k = 0; k < 8; k++) {
    float f = float(7 - k), scale = 1. / (1. + f * 0.55), base = horizon - 0.95 * scale;
    float x = p.x / scale, id = floor(x / 0.2), u = fract(x / 0.2);
    float s = texture2D(uSpec, vec2(clamp(abs(id + 0.5) / 18., 0., 1.) * 0.85 + 0.02 + f * 0.008, 0.5)).r;
    float h = 0.08 + s * 1.7 * (1. - f * 0.05), top = base + h * scale, fog = 1. - f / 9.;
    float column = step(0.12, u) * step(u, 0.88);
    float inside = column * step(base, p.y) * step(p.y, top);
    vec3 bar = grad(0.25 + s * 0.75) * (0.25 + 0.75 * fog) * (0.6 + 0.4 * (p.y - base) / max(h * scale, 0.001));
    c = mix(c, bar, inside);
    c += uPal[3] * smoothstep(0.018 * scale, 0., abs(p.y - top)) * column * fog * (0.6 + uPulse);
  }
  return c;
}
`

const rays = `
vec3 scene(vec2 p) {
  vec2 q = p - vec2(0., 0.05 * sin(uTime * 0.4));
  float r = length(q), a = atan(q.y, q.x);
  // Light pours through the gaps of a rotating gate, like beams in haze.
  float g1 = 0.5 + 0.5 * sin(a * 14. + uTime * 0.6 + uBar * 1.5708), g2 = 0.5 + 0.5 * sin(a * 23. - uTime * 0.9);
  float gaps = smoothstep(0.55, 0.95, g1 * 0.6 + g2 * 0.4) * step(0.3, r);
  vec3 c = uPal[0] * 0.3 + cyc(a * 0.159 + uTime * 0.03 + r * 0.2) * gaps * exp(-r * 1.05) * (0.6 + 1.7 * uPulse) * 1.5;
  c += uPal[3] * 0.06 / (r + 0.04) * (0.5 + uBass);
  float ring = 0.28 + 0.04 * uPulse;
  c += grad(0.85) * smoothstep(0.012, 0., abs(r - ring)) * 0.9;
  return c + grad(0.6) * smoothstep(0.006, 0., abs(r - ring * 0.62)) * 0.5 * (0.5 + uHigh);
}
`

const led = `
vec3 scene(vec2 p) {
  vec2 g = p * 13., id = floor(g) + 0.5, f = fract(g) - 0.5;
  // Four LED-panel patterns, changing about every two bars.
  float pattern = mod(floor(uTime * 0.267), 4.);
  float wave = 0.5 + 0.5 * sin(id.x * 0.45 + uTravel * 3.) * sin(id.y * 0.35 - uTime * 1.3);
  float ripple = 0.5 + 0.5 * sin(length(id) * 0.7 - uTravel * 4.);
  float s = texture2D(uSpec, vec2(clamp(abs(id.x) / 24., 0., 1.) * 0.85 + 0.02, 0.5)).r;
  float bars = step((id.y + 13.) / 26., s * 1.1);
  float checker = step(0.5, fract((floor(id.x / 3.) + floor(id.y / 3.)) * 0.5 + floor(uBar * 4.) * 0.5));
  float b = pattern < 0.5 ? wave : pattern < 1.5 ? ripple : pattern < 2.5 ? bars : checker;
  b = pow(b, 2.) * (0.6 + 0.8 * uPulse) + 0.06;
  vec3 col = cyc(id.x * 0.02 + id.y * 0.03 + uTime * 0.05);
  return uPal[0] * 0.15 + col * b * smoothstep(0.45, 0.3, length(f)) * 1.5 + col * b * 0.06;
}
`

const globe = `
vec3 dots(vec3 n) {
  n.xz = rot(uTime * 0.4) * n.xz;
  n.yz = rot(0.45) * n.yz;
  float lat = asin(clamp(n.y, -1., 1.)), lon = atan(n.z, n.x), rows = 18., cols = 40.;
  vec2 g = vec2(lon / 6.2831 * cols, lat / 3.1416 * rows), f = fract(g) - 0.5, id = floor(g);
  // Each dot grows with its band of the spectrum.
  float s = texture2D(uSpec, vec2(fract(abs(id.x) / cols * 2.) * 0.8 + 0.02, 0.5)).r;
  float size = 0.1 + 0.28 * s * (0.6 + 0.4 * cos(lat * 2.));
  float d = smoothstep(size, size * 0.35, length(f * vec2(max(cos(lat), 0.2), 1.)));
  return cyc(id.y / rows + uTime * 0.03 + s * 0.3) * d * (0.4 + 1.4 * s);
}
vec3 scene(vec2 p) {
  float R = 0.78 + 0.06 * uPulse + 0.04 * uBass, r2 = dot(p, p);
  vec3 c = uPal[0] * 0.3;
  if (r2 < R * R) {
    float z = sqrt(R * R - r2);
    c += dots(vec3(p, -z) / R) * 0.3 + dots(vec3(p, z) / R) * (1. + 0.6 * uPulse);
  }
  return c + uPal[2] * 0.025 / (abs(sqrt(r2) - R) + 0.03) * (0.3 + uBass);
}
`

const scope = `
vec2 curve(float t) {
  float a = 3. + floor(mod(uTime * 0.13, 3.));
  return vec2(sin(a * t + uTime * 0.5), sin(2. * t + uTravel)) * vec2(1.25, 0.72) * (0.8 + 0.22 * uBass)
    + vec2(0., 0.05 * sin(t * 40.) * uHigh);
}
vec3 scene(vec2 p) {
  // Distance to a Lissajous figure sampled as 140 segments.
  vec3 c = uPal[0] * 0.25;
  float d = 1e3, best = 0.;
  vec2 prev = curve(0.);
  for (int i = 1; i <= 140; i++) {
    float t = float(i) / 140. * 6.2831;
    vec2 cur = curve(t), pa = p - prev, ba = cur - prev;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.), dd = length(pa - ba * h);
    if (dd < d) { d = dd; best = t; }
    prev = cur;
  }
  // Exponential glow stays near the line; 1/d lit the whole screen in facets.
  float line = smoothstep(0.012, 0., d) + exp(-d * 45.) * 0.35;
  c += cyc(best / 6.2831 + uTime * 0.05) * line * (0.7 + 1.4 * uPulse);
  vec2 g = abs(fract(p * 4.) - 0.5);
  return c + uPal[1] * smoothstep(0.02, 0., min(g.x, g.y)) * 0.07;
}
`

// Smooth value noise for the organic scenes below.
const valueNoise = `
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}
`

const vinyl = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.25;
  float r = length(p), a = atan(p.y, p.x), spin = uTime * 3.49, R = 0.88; // 33⅓ rpm
  if (r < R) {
    float groove = 0.5 + 0.5 * sin(r * 260.);
    float sheen = pow(abs(sin(a + 0.8)), 40.) * 0.3 + pow(abs(sin(a + 2.4)), 60.) * 0.18;
    // Each ring of grooves lights with its band of the spectrum.
    float bin = clamp((r - 0.3) / (R - 0.3), 0., 1.);
    float s = texture2D(uSpec, vec2(bin * 0.9 + 0.02, 0.5)).r;
    c = vec3(0.02 + groove * 0.015) + uPal[1] * sheen * (0.6 + uPulse)
      + grad(0.3 + bin * 0.6) * s * s * smoothstep(0.28, 0.32, r) * (0.6 + 0.9 * uPulse);
    if (r < 0.28) {
      vec2 q = rot(spin) * p;
      float la = atan(q.y, q.x);
      c = grad(0.5 + 0.25 * sin(la * 2.)) * (0.7 + 0.4 * uPulse) + uPal[3] * 0.15 * step(0.5, fract(la / 6.2831 * 2.));
      c *= smoothstep(0.018, 0.026, r);
    }
  }
  return c + uPal[2] * 0.006 / (abs(r - R) + 0.01) * (0.3 + uBass);
}
`

const tubes = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.2;
  float n = 12., x = (p.x * 0.5 * uRes.y / uRes.x + 0.5) * n, id = floor(x), fx = fract(x) - 0.5, y = p.y * 0.5 + 0.5;
  float cap = step(0.06, y) * step(y, 0.94);
  float tube = smoothstep(0.12, 0.04, abs(fx)) * cap, glow = 0.02 / (abs(fx) + 0.02) * 0.15 * cap;
  // Chase, bounce and spectrum fill, switching about every two bars.
  float pattern = mod(floor(uTime * 0.267), 3.);
  float chase = step(0.5, fract(y * 4. - uTravel * 0.8 + id * 0.15));
  float bounce = smoothstep(0.15, 0., abs(y - (0.5 + 0.42 * sin(uTime * 2. + id * 0.5))));
  float s = texture2D(uSpec, vec2(clamp(abs(id - n / 2. + 0.5) / n * 1.8, 0., 1.) * 0.9 + 0.02, 0.5)).r;
  float on = pattern < 0.5 ? chase : pattern < 1.5 ? bounce : step(y, s * 1.05);
  on = max(on * (0.5 + 0.8 * uPulse), 0.07);
  vec3 col = cyc(id / n + uTime * 0.05);
  c += col * (tube * on * 1.5 + glow * on);
  float floorGlow = step(y, 0.06) * exp(-(0.06 - y) * 30.);
  return c + col * floorGlow * on * smoothstep(0.3, 0., abs(fx)) * 0.4;
}
`

const fire =
  valueNoise +
  `
float fbm(vec2 p) {
  float v = 0., a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * vn(p); p *= 2.02; a *= 0.5; }
  return v;
}
vec3 scene(vec2 p) {
  vec2 q = p + vec2(0., 1.);
  float n = fbm(vec2(q.x * 2.5, q.y * 2. - uTime * 1.9));
  // Bass makes the flames taller.
  float height = 1.1 + 0.5 * uBass + 0.25 * uPulse;
  float flame = pow(clamp(1. - q.y / height * 1.1 + (n - 0.5) * 1.4 - abs(p.x) * 0.35, 0., 1.), 1.6);
  vec3 c = grad(flame) * flame * 1.7;
  vec2 g = vec2(p.x * 12., p.y * 12. - uTime * 3.);
  c += uPal[3] * step(0.97, hash(floor(g))) * smoothstep(0.25, 0., length(fract(g) - 0.5)) * (0.5 + uHigh);
  return c + uPal[0] * 0.2;
}
`

const rain = `
vec3 scene(vec2 p) {
  float cols = 48., x = (p.x + 2.) * cols / 4., id = floor(x), speed = 0.6 + hash(vec2(id, 1.)) * 1.2;
  float y = p.y * 0.5 + 0.5, head = fract(hash(vec2(id, 3.)) - uTime * speed * 0.25 - uTravel * 0.04);
  float d = y - head;
  if (d < 0.) d += 1.;
  float trail = exp(-d * 6.), rows = cols * 0.55, row = floor(y * rows);
  vec2 cell = vec2(fract(x), fract(y * rows));
  // A 3×4 block pattern per cell stands in for glyphs, re-rolled now and then.
  vec2 sub = floor(cell * vec2(3., 4.));
  float glyph = step(0.42, hash(sub + vec2(id, row) * 7.13 + floor(uTime * 5. * (0.5 + hash(vec2(id, row)))) * 0.37));
  float shape = step(0.12, cell.x) * step(cell.x, 0.88) * step(0.1, cell.y) * step(cell.y, 0.9);
  vec3 c = uPal[0] * 0.25 + grad(0.3 + 0.6 * trail) * trail * glyph * shape * (0.7 + 0.8 * uPulse);
  return c + uPal[3] * smoothstep(0.025, 0., d) * glyph * shape * 1.3;
}
`

const caustics = `
vec2 hash2(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}
// Bright, thin edges of drifting cells: light focused by a moving water surface.
float cells(vec2 q, float t) {
  q += 0.25 * vec2(sin(q.y * 1.7 + t * 0.6), cos(q.x * 1.5 - t * 0.5));
  vec2 n = floor(q), f = fract(q);
  float d1 = 8., d2 = 8.;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      float d = length(g + 0.5 + 0.45 * sin(t * 0.7 + 6.2831 * hash2(n + g)) - f);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) d2 = d;
    }
  return pow(exp(-(d2 - d1) * 9.), 2.5);
}
vec3 scene(vec2 p) {
  float light = (cells(p * 3.2, uTime) + 0.5 * cells(p * 5.1 + 7., uTime * 1.3)) * (0.8 + 0.7 * uBass);
  vec3 c = grad(0.15 + 0.25 * (p.y * 0.5 + 0.5)) * 0.6;
  return c + grad(0.65 + 0.3 * min(light, 1.)) * light * 1.3 + uPal[3] * light * uPulse * 0.3;
}
`

const lightning = `
float n1(float x, float s) {
  float i = floor(x), f = fract(x);
  return mix(hash(vec2(i, s)), hash(vec2(i + 1., s)), f) - 0.5;
}
float bolt(vec2 p, float s, float ang, float len) {
  p = rot(-ang) * p;
  if (p.x < 0. || p.x > len) return 0.;
  float y = (n1(p.x * 6., s) * 0.25 + n1(p.x * 18., s + 1.) * 0.08 + n1(p.x * 50., s + 2.) * 0.025) * smoothstep(0., 0.15, p.x);
  float d = abs(p.y - y);
  return (0.004 / (d + 0.004) + smoothstep(0.012, 0., d)) * smoothstep(len, len * 0.7, p.x);
}
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.25;
  // Six bolts re-strike four times a second; the kick makes them reach further.
  for (int i = 0; i < 6; i++) {
    float f = float(i), s = hash(vec2(f, floor(uTime * 4.))) * 100.;
    float ang = f * 1.047 + hash(vec2(f, s)) * 0.6 + uTime * 0.2;
    float len = 0.5 + 0.9 * (0.3 + uPulse) * hash(vec2(s, f));
    c += cyc(f * 0.13 + uTime * 0.05) * bolt(p, s, ang, len) * (0.25 + 1.1 * uPulse);
  }
  return c + uPal[3] * 0.08 / (length(p) + 0.05) * (0.4 + uPulse);
}
`

const mandala = `
vec3 scene(vec2 p) {
  float r = length(p), a = atan(p.y, p.x);
  vec3 c = uPal[0] * 0.3;
  // Five rings of petals turning in alternate directions.
  for (int i = 0; i < 5; i++) {
    float f = float(i), n = 6. + f * 2., spin = uTime * 0.15 * (mod(f, 2.) * 2. - 1.) + uBar * 0.5;
    float petal = abs(cos((a + spin) * n * 0.5));
    float rr = (0.18 + f * 0.15) * (1. + 0.08 * uPulse) * (0.75 + 0.25 * petal);
    float edge = smoothstep(0.012, 0., abs(r - rr));
    float fill = smoothstep(rr, rr - 0.03, r) * smoothstep(rr - 0.14, rr - 0.05, r);
    c += cyc(f * 0.15 + uTime * 0.03) * (edge * 1.2 + fill * 0.25);
  }
  return c + uPal[3] * 0.05 / (r + 0.05) * (0.5 + uBass);
}
`

const ribbons = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.3;
  // Seven satin bands, painted back to front.
  for (int i = 0; i < 7; i++) {
    float f = float(i);
    float y = 0.35 * sin(p.x * (1.1 + f * 0.13) + uTime * (0.4 + f * 0.05) + f)
      + 0.15 * sin(p.x * 2.7 - uTime * 0.6 + f * 2.) * (0.5 + uMid) + (f - 3.) * 0.12;
    float d = p.y - y, w = 0.04 + 0.03 * sin(p.x * 2. + f + uTime) + 0.03 * uBass;
    float band = smoothstep(w, 0., abs(d)), sheen = pow(1. - abs(d) / max(w, 0.001), 3.) * band;
    c = mix(c, grad(0.3 + f * 0.09) * (0.5 + 0.8 * sheen), band * 0.85);
    c += uPal[3] * sheen * 0.3 * uPulse;
  }
  return c;
}
`

const waves = `
vec3 scene(vec2 p) {
  float horizon = 0.1;
  vec3 c = mix(grad(0.35), uPal[0] * 0.6, clamp((p.y - horizon) * 1.4, 0., 1.));
  float md = length(p - vec2(0.55, 0.55));
  c += grad(1.) * smoothstep(0.16, 0.15, md) * (0.8 + 0.3 * uPulse) + uPal[3] * 0.015 / (md + 0.02);
  if (p.y < horizon) {
    float z = 0.25 / (horizon - p.y + 0.02), w = 0.;
    for (int i = 0; i < 4; i++) {
      float f = float(i);
      w += sin(p.x * z * (1.5 + f * 1.1) + uTime * (0.8 + f * 0.4) + z * f * 0.7) * (0.5 / (f + 1.));
    }
    float crest = smoothstep(0.55, 0.95, 0.5 + 0.5 * w);
    vec3 sea = mix(uPal[0] * 0.5, grad(0.3), 0.3 + 0.3 * sin(z * 2. + uTime));
    // The moon's path shimmers on the beat.
    float path = exp(-abs(p.x - 0.55) * (3. + z * 0.3)) * (0.5 + 0.5 * w);
    c = sea + grad(0.95) * crest * 0.25 / (z * 0.3 + 0.3) * (0.6 + uBass) + grad(1.) * path * 0.5 * (0.6 + 0.6 * uPulse);
  }
  return c;
}
`

const plankton =
  valueNoise +
  `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.35;
  vec2 q = p * 1.5;
  float t = uTime * 0.15;
  vec2 w = vec2(vn(q * 1.3 + t), vn(q * 1.3 - t + 5.)) - 0.5;
  q += w * 1.2;
  // Glowing specks drift on the current; the brightest flare on the kick.
  vec2 g = q * 14., id = floor(g), f = fract(g) - 0.5;
  float h = hash(id), d = length(f - (vec2(hash(id + 1.7), hash(id + 3.1)) - 0.5) * 0.6);
  float twinkle = 0.5 + 0.5 * sin(uTime * 3. * h + h * 30.);
  float glow = step(0.55, h) * (0.02 / (d * d + 0.02)) * 0.08 * (0.4 + twinkle) * (0.5 + 1.2 * uPulse * step(0.8, h) + uBass * 0.5);
  c += cyc(h * 0.5 + uTime * 0.03) * glow;
  return c + grad(0.8) * smoothstep(0.03, 0., abs(p.y + 0.2 + 0.15 * sin(p.x * 2. + uTime) + w.x * 0.3)) * 0.4 * (0.4 + uMid);
}
`

const nebula =
  valueNoise +
  `
float fbm(vec2 p) {
  float v = 0., a = 0.5;
  for (int i = 0; i < 6; i++) { v += a * vn(p); p *= 2.03; a *= 0.5; }
  return v;
}
vec3 scene(vec2 p) {
  p = rot(uTime * 0.02) * p * (1. - 0.05 * uPulse);
  float t = uTime * 0.05;
  vec2 q = vec2(fbm(p * 1.5 + t), fbm(p * 1.5 - t + 3.));
  float n = fbm(p * 2. + q * 1.8 + vec2(t * 2., 0.));
  vec3 c = uPal[0] * 0.3 + grad(n * n * 1.6) * n * 1.4 * (0.8 + 0.4 * uBass) + cyc(q.x + t) * q.y * 0.3;
  vec2 g = p * 30.;
  float h = hash(floor(g));
  return c + vec3(1.) * step(0.97, h) * smoothstep(0.08, 0., length(fract(g) - 0.5)) * (0.5 + 0.5 * sin(uTime * 3. + h * 40.)) * (0.6 + uHigh);
}
`

const planet = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.25;
  vec2 g = p * 28.;
  c += vec3(0.7) * step(0.98, hash(floor(g))) * smoothstep(0.1, 0., length(fract(g) - 0.5));
  vec2 q = rot(-0.25) * p;
  float R = 0.42 * (1. + 0.04 * uPulse), rr = length(vec2(q.x, q.y / 0.32));
  // The rings glow with the spectrum, inner to outer.
  float ring = smoothstep(0.62, 0.66, rr) * smoothstep(0.98, 0.94, rr), bands = 0.6 + 0.4 * sin(rr * 90.);
  float s = texture2D(uSpec, vec2(clamp((rr - 0.62) / 0.36, 0., 1.) * 0.9 + 0.02, 0.5)).r;
  vec3 ringC = grad(0.5 + 0.4 * (rr - 0.62)) * ring * bands * (0.5 + 0.9 * s);
  float d = length(q), inside = smoothstep(R, R - 0.006, d);
  vec3 body = vec3(0.);
  if (d < R) {
    vec3 n = vec3(q, sqrt(R * R - d * d)) / R;
    float lit = clamp(dot(n, normalize(vec3(-0.6, 0.5, 0.6))), 0., 1.);
    float stripes = 0.5 + 0.5 * sin(n.y * 18. + sin(n.x * 4. + uTime * 0.3) * 1.5);
    body = grad(0.25 + 0.45 * stripes) * (0.12 + lit * 1.1);
  }
  // Back half of the rings, then the planet, then the front half.
  float behind = step(0., q.y);
  c += ringC * behind * (1. - inside);
  c = mix(c, body, inside);
  c += ringC * (1. - behind);
  return c + uPal[2] * 0.004 / (abs(d - R) + 0.01) * (0.3 + uBass);
}
`

const blackhole = `
vec3 scene(vec2 p) {
  float r = length(p);
  vec3 c = uPal[0] * 0.15;
  // Stars behind bend around the hole.
  vec2 g = p * (1. + 0.08 / (r * r + 0.02)) * 25.;
  c += vec3(0.8) * step(0.975, hash(floor(g))) * smoothstep(0.1, 0., length(fract(g) - 0.5));
  vec2 dq = vec2(p.x, p.y / 0.28);
  float dr = length(dq), da = atan(dq.y, dq.x);
  float disk = smoothstep(0.32, 0.4, dr) * smoothstep(1.3, 0.6, dr);
  float swirl = 0.5 + 0.5 * sin(da * 3. - log(dr) * 8. + uTime * 2.5 + uTravel);
  vec3 dc = grad(0.4 + 0.6 * swirl * (1.2 - dr * 0.6)) * disk * (0.6 + 0.8 * swirl) * (0.8 + 0.6 * uBass) * (0.7 + 0.5 * (-p.x));
  float halo = smoothstep(0.05, 0., abs(r - 0.36 - 0.02 * uPulse));
  c += dc + grad(0.9) * halo * (0.6 + 1.4 * uPulse);
  return c * (1. - smoothstep(0.3, 0.29, r) * 0.97);
}
`

const disco = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.3;
  // Light specks sweep the room as the ball turns.
  vec2 g = rot(uTime * 0.3) * p * 9., id = floor(g), f = fract(g) - 0.5;
  float h = hash(id);
  c += cyc(h + uTime * 0.05) * step(0.55, h) * smoothstep(0.18, 0.05, length(f * vec2(1., 1.6))) * (0.5 + uPulse) * 0.8;
  vec2 bp = p - vec2(0., 0.2);
  float R = 0.42, d = length(bp);
  if (d < R) {
    vec3 n = vec3(bp, sqrt(R * R - d * d)) / R;
    vec2 tile = vec2((atan(n.z, n.x) + uTime * 0.6) * 10., asin(n.y) * 9.), tf = fract(tile);
    float th = hash(floor(tile)), edges = step(0.08, tf.x) * step(0.08, tf.y);
    float shade = 0.25 + 0.75 * clamp(dot(n, normalize(vec3(-0.4, 0.6, 0.7))), 0., 1.);
    c = grad(0.35 + 0.4 * th) * shade * edges * 0.9 + uPal[3] * pow(th, 12.) * (0.5 + 2. * uPulse) * edges * 1.5 + vec3(0.02) * (1. - edges);
  }
  return c + uPal[3] * 0.25 * smoothstep(0.004, 0., abs(p.x)) * step(0.62, p.y);
}
`

const hifi = `
vec3 scene(vec2 p) {
  vec3 c = uPal[0] * 0.25;
  float x = p.x * 0.5 * uRes.y / uRes.x + 0.5, y = p.y * 0.5 + 0.5, bands = 20., id = floor(x * bands), fx = fract(x * bands);
  float s = texture2D(uSpec, vec2((id + 0.5) / bands * 0.9 + 0.02, 0.5)).r;
  float segs = 16., seg = floor(y * segs * 1.25 - 2.), sy = fract(y * segs * 1.25);
  float lit = step(seg + 0.5, s * segs);
  float peak = step(abs(seg - floor(s * segs + 1. + 1.5 * (0.5 + 0.5 * sin(uTime + id)))), 0.5);
  float box = step(0.12, fx) * step(fx, 0.88) * step(0.15, sy) * step(sy, 0.85) * step(0., seg) * step(seg, segs - 1.);
  // Classic hi-fi meter: palette at the bottom, amber then red at the top.
  vec3 col = seg > segs * 0.8 ? vec3(1., 0.22, 0.12) : seg > segs * 0.6 ? vec3(1., 0.75, 0.15) : grad(0.65);
  c += col * box * (lit * (0.9 + 0.4 * uPulse) + 0.07) + col * box * peak * (1. - lit) * 0.8;
  return c + uPal[3] * smoothstep(0.004, 0., abs(y - 0.1)) * 0.2;
}
`

export type SceneMood = "calm" | "driving" | "intense"

export const scenes = [
  { id: "tunnel", name: "Warp tunnel", mood: "driving", glsl: tunnel },
  { id: "liquid", name: "Liquid gradient", mood: "calm", glsl: liquid },
  { id: "kaleido", name: "Kaleido fractal", mood: "intense", glsl: kaleido },
  { id: "ring", name: "Spectrum ring", mood: "driving", glsl: ring },
  { id: "synth", name: "Synth grid", mood: "driving", glsl: synthGrid },
  { id: "aurora", name: "Aurora", mood: "calm", glsl: aurora },
  { id: "crystal", name: "Crystal cells", mood: "intense", glsl: crystal },
  { id: "hyperspace", name: "Hyperspace", mood: "intense", glsl: hyperspace },
  { id: "ridges", name: "Ridgelines", mood: "driving", glsl: ridges },
  { id: "lava", name: "Lava lamp", mood: "calm", glsl: lava },
  { id: "hex", name: "Hex pulse", mood: "intense", glsl: hex },
  { id: "laser", name: "Laser show", mood: "intense", glsl: laser },
  { id: "shapes", name: "Neon shapes", mood: "driving", glsl: shapes },
  { id: "cubes", name: "Cube corridor", mood: "driving", glsl: cubes },
  { id: "glitch", name: "Glitch op-art", mood: "intense", glsl: glitch },
  { id: "galaxy", name: "Galaxy", mood: "calm", glsl: galaxy },
  { id: "chrome", name: "Chrome blob", mood: "calm", glsl: chrome },
  { id: "city", name: "Spectrum city", mood: "driving", glsl: city },
  { id: "rays", name: "Light rays", mood: "intense", glsl: rays },
  { id: "led", name: "LED wall", mood: "intense", glsl: led },
  { id: "globe", name: "Dot globe", mood: "driving", glsl: globe },
  { id: "scope", name: "Oscilloscope", mood: "calm", glsl: scope },
  { id: "vinyl", name: "Vinyl", mood: "driving", glsl: vinyl },
  { id: "tubes", name: "Light tubes", mood: "intense", glsl: tubes },
  { id: "fire", name: "Fire", mood: "intense", glsl: fire },
  { id: "rain", name: "Digital rain", mood: "driving", glsl: rain },
  { id: "caustics", name: "Caustics", mood: "calm", glsl: caustics },
  { id: "lightning", name: "Lightning", mood: "intense", glsl: lightning },
  { id: "mandala", name: "Mandala", mood: "calm", glsl: mandala },
  { id: "ribbons", name: "Silk ribbons", mood: "calm", glsl: ribbons },
  { id: "waves", name: "Moonlit waves", mood: "calm", glsl: waves },
  { id: "plankton", name: "Bioluminescence", mood: "calm", glsl: plankton },
  { id: "nebula", name: "Nebula", mood: "calm", glsl: nebula },
  { id: "planet", name: "Ringed planet", mood: "driving", glsl: planet },
  { id: "blackhole", name: "Black hole", mood: "intense", glsl: blackhole },
  { id: "disco", name: "Disco ball", mood: "driving", glsl: disco },
  { id: "hifi", name: "Hi-fi EQ", mood: "driving", glsl: hifi },
].map((scene) => ({ ...scene, source: header + scene.glsl + main })) as {
  id: string
  name: string
  mood: SceneMood
  source: string
}[]
