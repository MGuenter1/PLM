// Alle Grafikprogramme des Viewers.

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
out vec3 vColor;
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
  gl_Position = uViewProjection * vec4(world, 1.0);
#ifdef COLOR
  vec3 c0 = vec3(r0.x, r1.x, r2.x), c1 = vec3(r0.y, r1.y, r2.y), c2 = vec3(r0.z, r1.z, r2.z);
  vec3 n = decodeNormal(q.w);
  vNormal = normalize(cross(c1, c2) * n.x + cross(c2, c0) * n.y + cross(c0, c1) * n.z);
  vView = uEye - world;
  vec4 state = texelFetch(uState, ivec2(part & 1023, part >> 10), 0);
  vColor = state.rgb * state.rgb * (0.305306 * state.rgb + 0.682171) + 0.012523 * state.rgb;   // sRGB nach linear
#endif
#ifdef PART_ID
  vId = vec3(float(part & 255), float((part >> 8) & 255), float(part >> 16));
#endif
}`;

/** Einfaches Licht: ein Studio aus einer vorberechneten Tabelle, zwei Lesezugriffe je Bildpunkt entfallen auf Licht und Glanz zusammen einer. */
export const SIMPLE_FRAGMENT = /* glsl */`
in vec3 vNormal; in vec3 vView; in vec3 vColor;
uniform sampler2D uStudio;
uniform mat3 uViewRotation;
out vec4 outColor;
vec3 toScreen(vec3 c) { c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14); return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }
void main() {
  vec3 v = normalize(uViewRotation * vView), n = normalize(uViewRotation * vNormal);
  vec3 x = normalize(vec3(v.z, 0.0, -v.x)), y = cross(v, x);
  vec4 light = texture(uStudio, vec2(dot(x, n), dot(y, n)) * 0.49 + 0.5);
  float high = max(max(vColor.r, vColor.g), vColor.b), low = min(min(vColor.r, vColor.g), vColor.b);
  float metal = 0.75 * smoothstep(0.35, 0.0, high - low) * smoothstep(0.05, 0.35, high);
  vec3 color = vColor * (1.0 - 0.6 * metal) * light.r * 2.0 + mix(vec3(0.05), vColor, metal) * light.g * 2.4 + light.b * 0.25;
  outColor = vec4(toScreen(color), 1.0);
}`;

export const ID_FRAGMENT = /* glsl */`
in highp vec3 vId;
out vec4 outColor;
void main() { outColor = vec4((floor(vId + 0.5)) / 255.0, 1.0); }`;

export const SCREEN_VERTEX = /* glsl */`
uniform vec2 uUsed;
out vec2 vUv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p * uUsed; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

export const PRESENT_FRAGMENT = /* glsl */`
in vec2 vUv;
uniform sampler2D uImage;
uniform vec2 uLimit;
out vec4 outColor;
void main() { outColor = vec4(texture(uImage, min(vUv, uLimit)).rgb, 1.0); }`;
