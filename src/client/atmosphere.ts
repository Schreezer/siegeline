import * as T from 'three'

// Sky, lighting, fog, floating motes and the final screen grade live here so the
// arena only has to call update()/render(). One extra draw call per feature:
// sky dome, motes, and (desktop only) a single fullscreen composite pass.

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

const postVertex = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const postFragment = /* glsl */`
  uniform sampler2D tScene;
  uniform vec2 uTexel;
  uniform float uExposure;
  uniform float uGlow;
  uniform float uSaturation;
  uniform float uVignette;
  uniform float uAspect;
  varying vec2 vUv;

  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

  // Same curve three uses for ACESFilmicToneMapping, applied once for the whole frame.
  vec3 acesFilm(vec3 color) {
    const mat3 inputMat = mat3(
      vec3(0.59719, 0.07600, 0.02840),
      vec3(0.35458, 0.90834, 0.13383),
      vec3(0.04823, 0.01566, 0.83777)
    );
    const mat3 outputMat = mat3(
      vec3( 1.60475, -0.10208, -0.00327),
      vec3(-0.53108,  1.10813, -0.07276),
      vec3(-0.07367, -0.00605,  1.07602)
    );
    color *= uExposure / 0.6;
    color = inputMat * color;
    vec3 a = color * (color + 0.0245786) - 0.000090537;
    vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
    color = a / b;
    color = outputMat * color;
    return clamp(color, 0.0, 1.0);
  }

  void main() {
    vec3 color = texture2D(tScene, vUv).rgb;

    // Bloom-lite: eight wide taps weighted hard toward the brightest pixels.
    vec3 glow = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float angle = float(i) * 0.785398 + 0.35;
      float radius = (i < 4) ? 2.0 : 4.6;
      vec2 offset = vec2(cos(angle), sin(angle)) * radius * uTexel;
      vec3 sampleColor = texture2D(tScene, vUv + offset).rgb;
      float weight = pow(min(max(max(sampleColor.r, sampleColor.g), sampleColor.b) * 0.34, 1.0), 2.7);
      glow += sampleColor * weight;
    }
    color += glow * (uGlow / 8.0);

    color = acesFilm(color);

    float lightness = luma(color);
    color = mix(vec3(lightness), color, uSaturation);
    color += vec3(0.032, 0.014, -0.017) * smoothstep(0.46, 1.0, lightness);
    color += vec3(-0.005, 0.004, 0.017) * (1.0 - smoothstep(0.06, 0.52, lightness));

    vec2 q = vUv - 0.5;
    q.x *= uAspect;
    float edge = smoothstep(0.34, 0.82, length(q));
    color *= 1.0 - edge * uVignette;

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
    #include <colorspace_fragment>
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

  // One composite pass: grade + vignette + cheap bright-spot bloom.
  let target: T.WebGLRenderTarget | null = null
  let postScene: T.Scene | null = null
  let postCamera: T.Camera | null = null
  let postMaterial: T.ShaderMaterial | null = null
  let postGeometry: T.PlaneGeometry | null = null
  if (!low) {
    target = new T.WebGLRenderTarget(Math.max(1, bufferSize.x), Math.max(1, bufferSize.y), {
      type: T.HalfFloatType,
      samples: 4,
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      generateMipmaps: false,
    })
    postMaterial = new T.ShaderMaterial({
      uniforms: {
        tScene: { value: target.texture },
        uTexel: { value: new T.Vector2(1 / bufferSize.x, 1 / bufferSize.y) },
        uExposure: { value: EXPOSURE },
        uGlow: { value: .12 },
        uSaturation: { value: 1.16 },
        uVignette: { value: .2 },
        uAspect: { value: bufferSize.x / bufferSize.y },
      },
      vertexShader: postVertex,
      fragmentShader: postFragment,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    postGeometry = new T.PlaneGeometry(2, 2)
    const quad = new T.Mesh(postGeometry, postMaterial)
    quad.frustumCulled = false
    postScene = new T.Scene()
    postScene.add(quad)
    postCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  }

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
    if (!target || !postScene || !postCamera || !postMaterial) {
      renderer.render(scene, camera)
      return
    }
    if (target.width !== width || target.height !== height) {
      target.setSize(width, height)
      postMaterial.uniforms.uTexel.value.set(1 / width, 1 / height)
      postMaterial.uniforms.uAspect.value = width / height
    }
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.render(postScene, postCamera)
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
      postGeometry?.dispose()
      postMaterial?.dispose()
      target?.dispose()
      if (scene.fog === fog) scene.fog = null
    },
  }
}
