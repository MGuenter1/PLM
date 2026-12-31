// Alle Grafikprogramme des Viewers. Schalter wie CUTS oder GHOST setzt der Aufrufer, jede Mischung wird einmal übersetzt.

/** Ecke aus der Textur holen, Teil verschieben, Richtung drehen. Ohne "flat": Auf Macs müsste der Browser sonst jeden Zeichenbefehl umschreiben. */
export const PART_VERTEX = /* glsl */`
layout(location = 0) in uvec2 aInstance;   // Teil, erste Ecke in der Textur
uniform usampler2D uVertices;
uniform sampler2D uParts;
uniform sampler2D uState;
uniform mat4 uViewProjection;
uniform vec3 uEye;
uniform float uExplode;
#ifdef COLOR
out vec3 vNormal;
out vec3 vView;
#endif
#if defined(COLOR) || defined(EDGE)
out vec4 vColor;                           // a = Leuchten gewählter Teile
#endif
#ifdef EDGE
uniform float uPull;                       // rückt Kanten eine Spur nach vorn, damit die Fläche sie nicht verdeckt
#endif
#ifdef CUTS
out vec3 vWorld;
#endif
#ifdef PART_ID
out highp vec3 vId;
#endif
vec3 decodeNormal(uint w) {
  vec2 f = vec2(float(w & 255u), float(w >> 8)) / 127.5 - 1.0;
  vec3 n = vec3(f, 1.0 - abs(f.x) - abs(f.y));
  float t = max(-n.z, 0.0);
  n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t);
  return n;
}
void main() {
  uint address = aInstance.y + uint(gl_VertexID);
  uvec4 q = texelFetch(uVertices, ivec2(int(address & 4095u), int(address >> 12)), 0);
  int part = int(aInstance.x);
  ivec2 at = ivec2((part & 1023) << 2, part >> 10);
  vec4 r0 = texelFetch(uParts, at, 0), r1 = texelFetch(uParts, at + ivec2(1, 0), 0), r2 = texelFetch(uParts, at + ivec2(2, 0), 0);
  vec4 local = vec4(vec3(q.xyz), 1.0);
  vec3 world = vec3(dot(r0, local), dot(r1, local), dot(r2, local));
  if (uExplode != 0.0) world += texelFetch(uParts, at + ivec2(3, 0), 0).xyz * uExplode;
#ifdef CUTS
  vWorld = world;
#endif
#ifdef COLOR
  vec3 c0 = vec3(r0.x, r1.x, r2.x), c1 = vec3(r0.y, r1.y, r2.y), c2 = vec3(r0.z, r1.z, r2.z);
  vec3 n = decodeNormal(q.w);
  vNormal = normalize(cross(c1, c2) * n.x + cross(c2, c0) * n.y + cross(c0, c1) * n.z) * (dot(cross(c0, c1), c2) < 0.0 ? -1.0 : 1.0);
  vView = uEye - world;
#endif
#if defined(COLOR) || defined(EDGE)
  vec4 state = texelFetch(uState, ivec2(part & 1023, part >> 10), 0);
  vColor = vec4(state.rgb * state.rgb * (0.305306 * state.rgb + 0.682171) + 0.012523 * state.rgb, 1.0 - state.a);   // sRGB nach linear
#endif
#ifdef EDGE
  world += (uEye - world) * uPull;
#endif
  gl_Position = uViewProjection * vec4(world, 1.0);
#ifdef PART_ID
  vId = vec3(float(part & 255), float((part >> 8) & 255), float(part >> 16));
#endif
}`;

/** Was abgeschnitten ist, verschwindet. Eine Ebene ist Normale und Abstand, sichtbar bleibt Normale · Punkt <= Abstand. */
const CUT = /* glsl */`
#ifdef CUTS
in vec3 vWorld;
uniform vec4 uCuts[CUTS];
void cut() { for (int i = 0; i < CUTS; i++) if (dot(uCuts[i].xyz, vWorld) > uCuts[i].w) discard; }
#endif`;
const SCREEN = /* glsl */`
vec3 toScreen(vec3 c) { c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14); return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }`;

/** Licht aus der vorberechneten Tabelle. Helles, wenig buntes gilt als Metall. "glow" lässt gewählte Teile leuchten. */
const STUDIO = /* glsl */`
vec3 studio(vec3 base, vec3 n, vec3 v, float glow) {
  vec3 x = normalize(vec3(v.z, 0.0, -v.x)), y = cross(v, x);
  vec4 light = texture(uStudio, vec2(dot(x, n), dot(y, n)) * 0.49 + 0.5);
  float high = max(max(base.r, base.g), base.b), low = min(min(base.r, base.g), base.b);
  float metal = 0.75 * smoothstep(0.35, 0.0, high - low) * smoothstep(0.05, 0.35, high);
  vec3 color = base * (1.0 - 0.6 * metal) * light.r * 2.0 + mix(vec3(0.05), base, metal) * light.g * 2.4 + light.b * 0.25;
  return mix(color, base * (0.75 + 0.75 * light.r), glow);
}`;

/** Einfaches Licht: ein Studio aus einer vorberechneten Tabelle, ein Lesezugriff je Bildpunkt. */
export const SIMPLE_FRAGMENT = /* glsl */`
in vec3 vNormal; in vec3 vView; in vec4 vColor;
uniform sampler2D uStudio;
uniform mat3 uViewRotation;
#ifdef GHOST
uniform vec2 uAlpha;                       // Deckkraft von vorn und am Rand gesehen
#endif
out vec4 outColor;
${CUT}
${SCREEN}
${STUDIO}
void main() {
#ifdef CUTS
  cut();
#endif
  vec3 v = normalize(uViewRotation * vView), n = normalize(uViewRotation * vNormal);
#ifdef OPEN
  if (dot(n, v) < 0.0) n = -n;
#endif
  vec3 color = studio(vColor.rgb, n, v, vColor.a);
#ifdef GHOST
  float rim = 1.0 - abs(dot(n, v)), alpha = mix(mix(uAlpha.x, uAlpha.y, rim * rim), 0.6, vColor.a);
  outColor = vec4(toScreen(color) * alpha, alpha);
#else
  outColor = vec4(toScreen(color), 1.0);
#endif
}`;

export const EDGE_FRAGMENT = /* glsl */`
in vec4 vColor;
uniform vec4 uEdge;
out vec4 outColor;
${CUT}
${SCREEN}
void main() {
#ifdef CUTS
  cut();
#endif
  outColor = vec4(mix(uEdge.rgb, toScreen(vColor.rgb * 0.25), vColor.a) * uEdge.a, uEdge.a);
}`;

/** Eine Farbe für alles, zum Beispiel gewählte Teile, die hinter anderen liegen. */
export const FLAT_FRAGMENT = /* glsl */`
uniform vec4 uColor;
out vec4 outColor;
${CUT}
void main() {
#ifdef CUTS
  cut();
#endif
  outColor = vec4(uColor.rgb * uColor.a, uColor.a);
}`;

export const ID_FRAGMENT = /* glsl */`
in highp vec3 vId;
out vec4 outColor;
void main() { outColor = vec4((floor(vId + 0.5)) / 255.0, 1.0); }`;

/**
 * Wo steckt die Schnittebene in einem Körper? Ein Sehstrahl, der an der Ebene in einem geschlossenen Körper beginnt, verlässt ihn einmal
 * öfter, als er ihn betritt. Jede Rückseite zählt deshalb die Nummer ihres Teils dazu, jede Vorderseite zieht sie ab: Übrig bleibt genau das
 * angeschnittene Teil. Kleine Ziffern halten die Summen auch mit halber Genauigkeit fehlerfrei.
 */
export const COUNT_FRAGMENT = /* glsl */`
in highp vec3 vId;
in vec3 vWorld;
uniform vec3 uEye;
uniform vec4 uCuts[CUTS];
out vec4 outColor;
void main() {
  for (int i = 0; i < CUTS; i++) if (dot(uCuts[i].xyz, uEye) > uCuts[i].w && dot(uCuts[i].xyz, vWorld) > uCuts[i].w) discard;
  vec3 b = floor(vId + 0.5); float part = b.x + b.y * 256.0 + b.z * 65536.0;
  outColor = vec4(mod(part, 64.0), mod(floor(part / 64.0), 64.0), floor(part / 4096.0), 1.0) * (gl_FrontFacing ? -1.0 : 1.0);
}`;

/** Zeichnet die Deckflächen genau in der Schnittebene: Farbe des Teils, Schraffur und eine Kontur, wo ein anderes Teil oder Luft beginnt. */
export const CAP_FRAGMENT = /* glsl */`
in vec2 vUv;
uniform sampler2D uCount;
uniform sampler2D uState;
uniform sampler2D uStudio;
uniform mat3 uViewRotation;
uniform vec3 uEye;
uniform vec4 uCuts[CUTS];
uniform vec4 uLens;                        // halbe Bildbreite und -höhe in 1 mm Entfernung, Versatz der Aufnahme
uniform vec4 uDepth;                       // Tiefenumrechnung, dann die benutzte Bildgröße
uniform vec4 uEdge;
out vec4 outColor;
${SCREEN}
${STUDIO}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 sum = texelFetch(uCount, at, 0);
  if (sum.a < 0.5) discard;
  vec3 look = vec3((gl_FragCoord.xy / uDepth.zw * 2.0 - 1.0) * uLens.xy + uLens.zw, -1.0), ray = look * uViewRotation, axis = vec3(0.0);
  // Der Sehstrahl betritt den sichtbaren Bereich an der letzten Ebene, die ihm zugewandt ist, und verlässt ihn an der ersten abgewandten.
  float enter = 0.0, before = 0.0, leave = 1e30;
  for (int i = 0; i < CUTS; i++) {
    float e = dot(uCuts[i].xyz, uEye) - uCuts[i].w, d = dot(uCuts[i].xyz, ray), t = -e / d;
    if (e > 0.0) { if (d >= 0.0) discard; if (t > enter) { before = enter; enter = t; axis = uCuts[i].xyz; } else before = max(before, t); }
    else if (d > 0.0) leave = min(leave, t);
  }
  float corner = min(enter - before, leave - enter), soft = fwidth(corner);
  if (enter <= 0.0 || leave < enter) discard;
  gl_FragDepth = 0.5 * (uDepth.y / enter - uDepth.x) + 0.5;
  bool alone = sum.a < 1.5;                // sonst durchdringen sich dort mehrere Teile
  int part = int(sum.x + 0.5) + int(sum.y + 0.5) * 64 + int(sum.z + 0.5) * 4096;
  vec4 state = alone ? texelFetch(uState, ivec2(part & 1023, part >> 10), 0) : vec4(0.3, 0.32, 0.35, 1.0);
  vec3 base = state.rgb * state.rgb * (0.305306 * state.rgb + 0.682171) + 0.012523 * state.rgb;
  vec3 q = uEye + ray * enter, side = normalize(abs(axis.z) > 0.9 ? cross(axis, vec3(0.0, 1.0, 0.0)) : cross(axis, vec3(0.0, 0.0, 1.0))), over = cross(axis, side);
  // Schraffur mit gleichem Abstand auf dem Bildschirm: Wird es enger, blendet jede zweite Linie aus. Benachbarte Teile bekommen andere Richtungen.
  float dense = 1.0 + 0.25 * float((part >> 1) % 3), turn = (part & 1) == 0 ? 1.0 : -1.0;
  vec2 on = vec2(dot(q, side), dot(q, over)), dx = dFdx(on), dy = dFdy(on);
  float fine = max((abs(dx.x + turn * dx.y) + abs(dy.x + turn * dy.y)) * dense, 1e-6), zoom = log2(fine * 11.0), gap = exp2(ceil(zoom)), line = (on.x + turn * on.y) * dense / gap;
  float far = abs(fract(line + 0.5) - 0.5) * gap / fine, mid = abs(fract(line) - 0.5) * gap / fine, fade = smoothstep(0.55, 1.0, ceil(zoom) - zoom);
  vec3 color = toScreen(studio(base, normalize(uViewRotation * axis), normalize(-look), 0.55));
  color = mix(color, color * 0.62, max(1.0 - smoothstep(0.5, 1.3, far), (1.0 - smoothstep(0.5, 1.3, mid)) * fade));
  bool rim = corner < soft;
  for (int k = 0; k < 4; k++) { ivec2 o = at + ivec2(k == 0 ? 1 : k == 1 ? -1 : 0, k == 2 ? 1 : k == 3 ? -1 : 0); if (all(greaterThanEqual(o, ivec2(0))) && all(lessThan(o, ivec2(uDepth.zw))) && any(greaterThan(abs(texelFetch(uCount, o, 0) - sum), vec4(0.25)))) rim = true; }
  if (rim) color = mix(color, uEdge.rgb, min(1.0, uEdge.a * 1.7));
  outColor = vec4(color, 0.0);             // a = 0 schaltet die Schattierung in Ecken ab
}`;

export const SCREEN_VERTEX = /* glsl */`
uniform vec2 uUsed;
out vec2 vUv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p * uUsed; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

export const PRESENT_FRAGMENT = /* glsl */`
in vec2 vUv;
uniform sampler2D uImage;
uniform vec2 uLimit;
uniform vec4 uGain;                        // Teiler je Aufnahme, Deckkraft
out vec4 outColor;
void main() { outColor = vec4(texture(uImage, min(vUv, uLimit)).rgb * uGain.x, 1.0) * uGain.w; }`;

/**
 * Eine Aufnahme des Standbilds zur Summe legen. Ecken und Fugen werden dabei abgedunkelt: Für jeden Bildpunkt prüft das Programm,
 * wie viel der Umgebung vor ihm liegt. Jede Aufnahme sucht an anderen Stellen, in der Summe wird es weich.
 */
export const GATHER_FRAGMENT = /* glsl */`
in vec2 vUv;
uniform sampler2D uImage;
uniform highp sampler2D uDepth;
uniform vec4 uLens;                        // halbe Bildbreite und -höhe in 1 mm Entfernung, dann die zwei Werte der Tiefenumrechnung
uniform vec4 uShade;                       // Umkreis in mm, Stärke, Nummer der Aufnahme, Bildpunkte je mm in 1 mm Entfernung
out vec4 outColor;
float deep(vec2 uv) { return uLens.w / (texture(uDepth, uv).r * 2.0 - 1.0 + uLens.z); }
vec3 at(vec2 uv) { float d = deep(uv); return vec3((uv * 2.0 - 1.0) * uLens.xy * d, -d); }
void main() {
  vec4 color = texture(uImage, vUv);
  float shade = 1.0;
  if (color.a > 0.0 && uShade.y > 0.0 && texture(uDepth, vUv).r < 1.0) {
    vec2 px = 1.0 / vec2(textureSize(uDepth, 0));
    // Zwei Bildpunkte Abstand und eine kleine Mindestneigung: Sonst werden Rundungen im Tiefenspeicher als Streifen sichtbar.
    vec2 g = 2.0 * px;
    vec3 p = at(vUv), l = p - at(vUv - vec2(g.x, 0.0)), r = at(vUv + vec2(g.x, 0.0)) - p, b = p - at(vUv - vec2(0.0, g.y)), t = at(vUv + vec2(0.0, g.y)) - p;
    vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
    float radius = uShade.x, reach = clamp(radius * uShade.w / -p.z, 3.0, 220.0), noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), sum = 0.0;
    for (int i = 0; i < 8; i++) {
      float k = float(i) + fract(noise + uShade.z * 0.618034), a = noise * 6.2831853 + (uShade.z * 8.0 + float(i)) * 2.399963, s = sqrt(k / 8.0);
      vec3 to = at(vUv + vec2(cos(a), sin(a)) * s * s * reach * px) - p;
      float d2 = dot(to, to);
      sum += max(0.0, dot(n, to) - 0.05 * sqrt(d2) + p.z * 0.00024) / (d2 + radius * radius * 0.02) * radius * max(0.0, 1.0 - d2 / (radius * radius * 1.7));
    }
    shade = 1.0 - uShade.y * (1.0 - exp(-sum * 0.42));
  }
  outColor = vec4(color.rgb * shade, 1.0);
}`;
