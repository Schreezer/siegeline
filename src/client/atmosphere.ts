import * as T from 'three'

// Sky, lighting, fog and floating motes live here so the arena only has to call
// update()/render(). Two extra draw calls: the gradient dome and the motes.

const compact = typeof matchMedia === 'function' ? matchMedia('(max-width: 699px)') : null
const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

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

const moteVertex = /* glsl */`
  uniform float uTime;
  uniform float uScale;
  uniform float uPixelRatio;
  attribute float aSeed;
  attribute float aSize;
  varying float vAlpha;
  void main() {
    float t = uTime;
    vec3 p = position;
    p.x += sin(t * 0.31 + aSeed * 11.0) * 0.85 + sin(t * 0.11 + aSeed * 3.0) * 1.55;
    p.z += cos(t * 0.23 + aSeed * 7.0) * 0.80;
    p.y += sin(t * 0.45 + aSeed * 17.0) * 0.35;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float size = aSize * uScale / max(-mv.z, 1.0);
    gl_PointSize = clamp(size * uPixelRatio, 1.0, 7.0 * uPixelRatio);
    vAlpha = 0.34 + 0.30 * sin(t * 0.7 + aSeed * 23.0);
  }
`

const moteFragment = /* glsl */`
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.06, d);
    gl_FragColor = vec4(uColor, soft * vAlpha * uOpacity);
  }
`

export function createAtmosphere(scene: T.Scene, renderer: T.WebGLRenderer, camera: T.PerspectiveCamera) {
  const low = Boolean(compact?.matches)
  const still = Boolean(reducedMotion?.matches)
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

  // Dust motes catching the light above the lane. Oscillation only: no wrap pops, no drift.
  const moteCount = low ? 80 : 300
  const motePositions = new Float32Array(moteCount * 3)
  const moteSeeds = new Float32Array(moteCount)
  const moteSizes = new Float32Array(moteCount)
  for (let i = 0; i < moteCount; i++) {
    const spread = i / moteCount
    motePositions[i * 3] = (spread * 2 - 1) * 84 + (Math.sin(i * 12.9898) * .5) * 3
    motePositions[i * 3 + 1] = .5 + ((i * 0.6180339887) % 1) * 8.5
    motePositions[i * 3 + 2] = (Math.sin(i * 78.233) * .5) * 38 - 2
    moteSeeds[i] = (i * 0.7548776662) % 1
    moteSizes[i] = .05 + ((i * 0.5698402909) % 1) * .13
  }
  const moteGeometry = new T.BufferGeometry()
  moteGeometry.setAttribute('position', new T.BufferAttribute(motePositions, 3))
  moteGeometry.setAttribute('aSeed', new T.BufferAttribute(moteSeeds, 1))
  moteGeometry.setAttribute('aSize', new T.BufferAttribute(moteSizes, 1))
  const moteUniforms = {
    uTime: { value: 0 },
    uScale: { value: 300 },
    uPixelRatio: { value: 1 },
    uColor: { value: new T.Color(0xffe7c6) },
    uOpacity: { value: still ? .20 : .36 },
  }
  const moteMaterial = new T.ShaderMaterial({
    uniforms: moteUniforms,
    vertexShader: moteVertex,
    fragmentShader: moteFragment,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
  const motes = new T.Points(moteGeometry, moteMaterial)
  motes.frustumCulled = false
  motes.renderOrder = 4
  scene.add(motes)

  const bufferSize = new T.Vector2()
  renderer.getDrawingBufferSize(bufferSize)

  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = EXPOSURE

  function update(time: number) {
    sky.position.copy(camera.position)
    moteUniforms.uTime.value = time * .001 * (still ? .16 : 1)
  }

  function render() {
    renderer.getDrawingBufferSize(bufferSize)
    const width = Math.max(1, bufferSize.x)
    const height = Math.max(1, bufferSize.y)
    // Keep mote size in step with the drawing buffer and vertical field of view.
    moteUniforms.uScale.value = height / (2 * Math.tan((camera.fov * Math.PI) / 360))
    moteUniforms.uPixelRatio.value = renderer.getPixelRatio()
    renderer.render(scene, camera)
  }

  return {
    update,
    render,
    dispose() {
      scene.remove(sky, motes, sunlight, sunlight.target, fill)
      skyGeometry.dispose()
      skyMaterial.dispose()
      moteGeometry.dispose()
      moteMaterial.dispose()
      if (scene.fog === fog) scene.fog = null
    },
  }
}
