import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { assetUrl, decorationNames, loadAssetManifest } from './asset-manifest.js'
import type { DecorationName } from './asset-manifest.js'

export interface FieldAssets {
  decoration(name: DecorationName, height: number): T.Object3D | null
}
function normalize(content: T.Object3D) {
  content.updateMatrixWorld(true)
  const box = new T.Box3().setFromObject(content)
  const size = box.getSize(new T.Vector3())
  if (box.isEmpty() || size.y <= .00001) return null
  const center = box.getCenter(new T.Vector3())
  const wrapper = new T.Group()
  content.position.sub(new T.Vector3(center.x, box.min.y, center.z))
  wrapper.add(content)
  const prototype = new T.Group()
  wrapper.scale.setScalar(1 / size.y)
  prototype.add(wrapper)
  prototype.traverse(child => {
    if (child instanceof T.Mesh) {
      child.castShadow = true
      child.receiveShadow = true
    }
  })
  return prototype
}
let assets: Promise<FieldAssets> | undefined
export function loadFieldAssets() {
  return assets ??= load()
}
async function load(): Promise<FieldAssets> {
  const { models } = await loadAssetManifest()
  const loader = new GLTFLoader()
  const prototypes = new Map<DecorationName, T.Object3D>()
  await Promise.allSettled(decorationNames.map(async name => {
    const url = assetUrl(models?.[name])
    if (!url) return
    const model = normalize((await loader.loadAsync(url)).scene)
    if (model) prototypes.set(name, model)
  }))
  return {
    decoration(name, height) {
      if (!Number.isFinite(height) || height <= 0) return null
      const model = prototypes.get(name)?.clone(true)
      if (!model) return null
      model.scale.setScalar(height)
      return model
    },
  }
}
