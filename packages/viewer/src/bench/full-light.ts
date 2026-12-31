// Das Licht des Prototyps (MeshStandardMaterial mit Umgebungsbild) für den neuen Zeichenweg nachgebaut.
// So zeigt die Testseite, was allein das einfachere Licht bringt.
import * as T from 'three-prototyp';
import { createTexture } from '../engine/gl.ts';
import type { Material } from '../engine/engine.ts';

export function fullLight(environment: { width: number; height: number; data: Uint16Array }): Material {
  let texture: WebGLTexture | null = null;
  return {
    name: 'full',
    prepare(gl, program, engine) {
      texture ??= createTexture(gl, { width: environment.width, height: environment.height, internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, filter: gl.LINEAR, data: environment.data });
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(program.uniform('envMap'), 3); gl.uniformMatrix3fv(program.uniform('uViewRotation'), false, engine.viewRotation);
    },
    fragment: /* glsl */`
in vec3 vNormal; in vec3 vView; in vec4 vColor;
uniform sampler2D envMap; uniform mat3 uViewRotation;
out vec4 outColor;
#define ENVMAP_TYPE_CUBE_UV
#define CUBEUV_TEXEL_WIDTH ${(1 / environment.width).toFixed(10)}
#define CUBEUV_TEXEL_HEIGHT ${(1 / environment.height).toFixed(10)}
#define CUBEUV_MAX_MIP ${(Math.log2(environment.height) - 2).toFixed(1)}
#define texture2D texture
#define saturate(a) clamp(a, 0.0, 1.0)
#define PI 3.141592653589793
${T.ShaderChunk.cube_uv_reflection_fragment}
vec3 schlick(vec3 f0, float d) { float f = exp2((-5.55473 * d - 6.98316) * d); return f0 * (1.0 - f) + f; }
vec2 dfg(float nv, float r) { vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022), c1 = vec4(1.0, 0.0425, 1.04, -0.04), k = r * c0 + c1; float a004 = min(k.x * k.x, exp2(-9.28 * nv)) * k.x + k.y; return vec2(-1.04, 1.04) * a004 + k.zw; }
vec3 aces(vec3 color) {
  const mat3 A = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777)), B = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color = A * (color / 0.6); color = (color * (color + 0.0245786) - 0.000090537) / (color * (0.983729 * color + 0.4329510) + 0.238081);
  return clamp(B * color, 0.0, 1.0);
}
void main() {
  vec3 n = normalize(vNormal), v = normalize(vView), spread = max(abs(dFdx(n)), abs(dFdy(n)));
  float metal = 0.5, rough = min(0.4 + max(max(spread.x, spread.y), spread.z), 1.0), a = rough * rough, a2 = a * a;
  vec3 diffuse = vColor.rgb * (1.0 - metal), f0 = mix(vec3(0.04), vColor.rgb, metal);
  vec3 l = normalize(vec3(-3.0, 6.0, 4.0)), h = normalize(l + v);
  float nl = saturate(dot(n, l)), nv = saturate(dot(n, v)), nh = saturate(dot(n, h)), vh = saturate(dot(v, h));
  float d = nh * nh * (a2 - 1.0) + 1.0, D = a2 / (PI * d * d), V = 0.5 / max(nl * sqrt(a2 + (1.0 - a2) * nv * nv) + nv * sqrt(a2 + (1.0 - a2) * nl * nl), 1e-6);
  vec3 color = nl * 1.6 * (diffuse / PI + schlick(f0, vh) * D * V);
  vec3 irradiance = textureCubeUV(envMap, n, 1.0).rgb * 0.75, radiance = textureCubeUV(envMap, normalize(mix(reflect(-v, n), n, rough * rough)), rough).rgb * 0.75;
  vec2 fab = dfg(nv, rough); vec3 single = f0 * fab.x + fab.y; float ems = 1.0 - (fab.x + fab.y); vec3 fAvg = f0 + (1.0 - f0) * 0.047619, multi = single * fAvg / (1.0 - ems * fAvg) * ems, total = single + multi;
  color += radiance * single + multi * irradiance + diffuse * (1.0 - max(max(total.r, total.g), total.b)) * irradiance;
  color = aces(color);
  outColor = vec4(mix(pow(color, vec3(0.41666)) * 1.055 - 0.055, color * 12.92, vec3(lessThanEqual(color, vec3(0.0031308)))), 1.0);
}`,
  };
}
