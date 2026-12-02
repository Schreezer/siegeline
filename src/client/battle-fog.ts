import * as T from 'three'
import type { Vision } from '../game/vision.js'

// A side normally fields fewer than 64 vision sources. Favor the broadest circles if a long hold exceeds it.
const MAX_SOURCES = 64
export function createBattleFog(scene: T.Scene) {
  const uniformSources = Array.from({ length: MAX_SOURCES }, () => new T.Vector3())
  const uniforms = { sight: { value: uniformSources }, count: { value: 0 } }
  const material = new T.ShaderMaterial({
    uniforms, depthWrite: false, transparent: true,
    vertexShader: `varying vec2 field;
      void main() {
        field = (modelMatrix * vec4(position, 1.0)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `varying vec2 field;
      uniform vec3 sight[${MAX_SOURCES}];
      uniform int count;
      void main() {
        float gap = 1000.0;
        for (int i = 0; i < ${MAX_SOURCES}; ++i) {
          if (i >= count) break;
          gap = min(gap, length(field - sight[i].xy) - sight[i].z);
        }
        float opacity = 0.67 * smoothstep(-1.4, 2.2, gap);
        gl_FragColor = vec4(0.053, 0.071, 0.072, opacity);
        #include <colorspace_fragment>
      }`,
  })
  const sheet = new T.Mesh(new T.PlaneGeometry(200, 113), material)
  sheet.rotation.x = -Math.PI / 2
  sheet.position.set(0, .18, -13)
  scene.add(sheet)
  return {
    update(vision: Vision, enable: boolean) {
      sheet.visible = enable
      const sources = vision.sources.length <= MAX_SOURCES ? vision.sources
        : [...vision.sources].sort((a, b) => b.radius - a.radius)
      uniforms.count.value = Math.min(MAX_SOURCES, sources.length)
      for (let index = 0; index < uniforms.count.value; index++) {
        const { x, z, radius } = sources[index]
        uniformSources[index].set(x, z, radius)
      }
    },
    dispose() { material.dispose(); sheet.geometry.dispose(); sheet.removeFromParent() },
  }
}
