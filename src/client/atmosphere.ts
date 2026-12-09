import * as T from 'three'

// Sky, lighting and fog live here so the arena only has to call update()/render().
// The gradient dome costs one draw call and the fog is retuned to meet its horizon.

const compact = typeof matchMedia === 'function' ? matchMedia('(max-width: 699px)') : null

const SUN_COLOR = 0xffd7a8
const SKY_TOP = 0x35799b
const SKY_HORIZON = 0xdfa87e
const SKY_GROUND = 0xa89a7e
const FOG_COLOR = 0x82745a
const FOG_DENSITY = .0048
const EXPOSURE = 1.10

const skyVertex = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const skyFragment = /* glsl */`
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSun;
  uniform vec3 uSunDir;
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    float height = clamp(dir.y, 0.0, 1.0);
    vec3 color = mix(uHorizon, uTop, pow(height, 0.50));
    color = mix(color, uGround, smoothstep(0.015, -0.16, dir.y));
    float glow = max(dot(dir, uSunDir), 0.0);
    color += uSun * (pow(glow, 18.0) * 0.34 + pow(glow, 220.0) * 1.35);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`

export function createAtmosphere(scene: T.Scene, renderer: T.WebGLRenderer, camera: T.PerspectiveCamera) {
  const low = Boolean(compact?.matches)
  const shadows = renderer.shadowMap.enabled

  // Warm late-afternoon key from the front-left, so camera-facing faces stay lit.
  const sunlight = new T.DirectionalLight(SUN_COLOR, 3.1)
  sunlight.position.set(-52, 46, 40)
  sunlight.castShadow = shadows
  sunlight.shadow.mapSize.set(low ? 1024 : 2048, low ? 1024 : 2048)
  Object.assign(sunlight.shadow.camera, { left: -100, right: 101, top: 62, bottom: -62, near: 1, far: 200 })
  sunlight.shadow.bias = -.00032
  sunlight.shadow.normalBias = .075
  sunlight.shadow.radius = 2.4
  scene.add(sunlight, sunlight.target)

  // Cool sky fill so shaded faces fall toward blue instead of black.
  const fill = new T.HemisphereLight(0xa9c8dd, 0x615a4c, 1.55)
  scene.add(fill)

  const fog = new T.FogExp2(FOG_COLOR, FOG_DENSITY)
  scene.fog = fog
  scene.background = new T.Color(FOG_COLOR)

  const sunDirection = sunlight.position.clone().normalize()
  const skyGeometry = new T.SphereGeometry(20, 32, 16)
  const skyMaterial = new T.ShaderMaterial({
    uniforms: {
      uTop: { value: new T.Color(SKY_TOP) },
      uHorizon: { value: new T.Color(SKY_HORIZON) },
      uGround: { value: new T.Color(SKY_GROUND) },
      uSun: { value: new T.Color(0xffe2b0) },
      uSunDir: { value: sunDirection },
    },
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: T.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
  })
  const sky = new T.Mesh(skyGeometry, skyMaterial)
  sky.renderOrder = -1000
  sky.frustumCulled = false
  scene.add(sky)

  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = EXPOSURE

  function update(_time: number) {
    sky.position.copy(camera.position)
  }

  function render() {
    renderer.render(scene, camera)
  }

  return {
    update,
    render,
    dispose() {
      scene.remove(sky, sunlight, sunlight.target, fill)
      skyGeometry.dispose()
      skyMaterial.dispose()
      if (scene.fog === fog) scene.fog = null
    },
  }
}
