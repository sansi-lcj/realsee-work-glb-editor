import { Five, Mode, parseWork } from '@realsee/five'
import { GLTFLoader } from '@realsee/five/gltf-loader'
import { Object3DHelperPlugin } from '@realsee/dnalogel'
import type { ObjectHelperControllers } from '@realsee/dnalogel'
import GUI from 'lil-gui'
import * as THREE from 'three'
import workJson from '@realsee/open-works/virtual/81w1MyAQybVcNa97ME/work.json'
import './styles.css'

const MODEL_URL = '/models/OldWardrobe.glb'
const TARGET_MODEL_HEIGHT_METERS = 1.8
const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

type WorkMode = Extract<Mode, 'Floorplan' | 'Model' | 'Panorama' | 'Topview'>

type TransformSnapshot = {
  position: { x: number; y: number; z: number }
  rotationDegrees: { x: number; y: number; z: number }
  scale: number
}

const appRoot = document.querySelector<HTMLElement>('#five-root')
const statusElement = document.querySelector<HTMLElement>('#status')

if (!appRoot || !statusElement) {
  throw new Error('Missing #five-root or #status element.')
}

const setStatus = (message: string) => {
  params.status = message
  statusElement.textContent = message
}

const firstObserverPosition = () => {
  const work = workJson as {
    observers?: Array<{
      position?: number[]
      standing_position?: number[]
    }>
  }
  const observer = work.observers?.[0]
  const point = observer?.standing_position ?? observer?.position ?? [0, 0, 0]
  return new THREE.Vector3(point[0] ?? 0, point[1] ?? 0, point[2] ?? 0)
}

const round = (value: number) => Number(value.toFixed(4))
const toDegrees = (radians: number) => radians * RAD_TO_DEG
const toRadians = (degrees: number) => degrees * DEG_TO_RAD

const five = new Five({
  backgroundColor: 0x000000,
  backgroundAlpha: 0,
  imageOptions: { size: 1024 },
  textureOptions: { size: 512 },
  plugins: [[Object3DHelperPlugin, 'object3DHelperPlugin']],
})

five.appendTo(appRoot)
window.addEventListener('resize', () => five.refresh(), false)

const object3DHelperPlugin = five.plugins.object3DHelperPlugin
let wardrobeGroup: THREE.Group | null = null
let helperControllers: ObjectHelperControllers | undefined
let syncingFromGui = false

const params = {
  status: 'Starting...',
  mode: 'Floorplan' as WorkMode,
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  rotationX: 0,
  rotationY: 0,
  rotationZ: 0,
  scale: 1,
  refresh: () => {
    five.refresh()
    five.needsRender = true
  },
  resetTransform: () => {
    if (!wardrobeGroup) return
    applyInitialTransform(wardrobeGroup)
    syncGuiFromObject()
    five.needsRender = true
    setStatus('Transform reset.')
  },
  addHelper: () => {
    addHelper()
  },
  removeHelper: () => {
    removeHelper()
    setStatus('Helper removed.')
  },
  showHelper: () => {
    void object3DHelperPlugin.show({ userAction: true })
    setStatus('Helper visible.')
  },
  hideHelper: () => {
    void object3DHelperPlugin.hide({ userAction: true })
    setStatus('Helper hidden.')
  },
  enableHelper: () => {
    object3DHelperPlugin.enable({ userAction: true })
    setStatus('Helper enabled.')
  },
  disableHelper: () => {
    object3DHelperPlugin.disable({ userAction: true })
    setStatus('Helper disabled.')
  },
  startMouseMove: () => {
    if (!helperControllers?.moveController) {
      setStatus('Add helper before starting mouse move.')
      return
    }

    helperControllers.moveController.moveByMouse({
      useFaceNormal: {
        enable: true,
        alignmentVector: { y: 1 },
        fixedFaceNormal: () => new THREE.Vector3(0, 1, 0),
      },
    })
    setStatus('Mouse move started on XZ ground plane.')
  },
  copyTransform: () => {
    void copyTransform()
  },
}

const gui = new GUI({ title: 'OldWardrobe Editor' })
gui.domElement.style.zIndex = '20'

const transformControllers: Array<{ updateDisplay: () => void }> = []
const debugControllers: Array<{ updateDisplay: () => void }> = []

const workFolder = gui.addFolder('Work')
workFolder
  .add(params, 'mode', ['Floorplan', 'Model', 'Panorama', 'Topview'])
  .name('mode')
  .onChange((mode: WorkMode) => {
    five.setState({ mode })
    five.needsRender = true
    setStatus(`Mode set to ${mode}.`)
  })
workFolder.add(params, 'refresh').name('refresh')

const transformFolder = gui.addFolder('Wardrobe Transform')
transformControllers.push(
  transformFolder
    .add(params, 'positionX', -20, 20, 0.01)
    .name('position x')
    .onChange(() => applyGuiTransform()),
  transformFolder
    .add(params, 'positionY', -5, 5, 0.01)
    .name('position y')
    .onChange(() => applyGuiTransform()),
  transformFolder
    .add(params, 'positionZ', -20, 20, 0.01)
    .name('position z')
    .onChange(() => applyGuiTransform()),
  transformFolder
    .add(params, 'rotationX', -180, 180, 0.1)
    .name('rotation x deg')
    .onChange(() => applyGuiTransform()),
  transformFolder
    .add(params, 'rotationY', -180, 180, 0.1)
    .name('rotation y deg')
    .onChange(() => applyGuiTransform()),
  transformFolder
    .add(params, 'rotationZ', -180, 180, 0.1)
    .name('rotation z deg')
    .onChange(() => applyGuiTransform()),
  transformFolder
    .add(params, 'scale', 0.1, 4, 0.01)
    .name('uniform scale')
    .onChange(() => applyGuiTransform()),
)
transformFolder.add(params, 'resetTransform').name('reset transform')

const helperFolder = gui.addFolder('Helper')
helperFolder.add(params, 'addHelper').name('add helper')
helperFolder.add(params, 'removeHelper').name('remove helper')
helperFolder.add(params, 'showHelper').name('show')
helperFolder.add(params, 'hideHelper').name('hide')
helperFolder.add(params, 'enableHelper').name('enable')
helperFolder.add(params, 'disableHelper').name('disable')
helperFolder.add(params, 'startMouseMove').name('start mouse move')

const debugFolder = gui.addFolder('Debug')
debugControllers.push(debugFolder.add(params, 'status').name('load status').listen())
debugFolder.add(params, 'copyTransform').name('copy transform JSON')

function applyInitialTransform(group: THREE.Group) {
  const anchor = firstObserverPosition()
  group.position.set(anchor.x + 1.4, anchor.y, anchor.z - 1.4)
  group.rotation.set(0, 0, 0)
  group.scale.setScalar(1)
}

function applyGuiTransform() {
  if (!wardrobeGroup || syncingFromGui) return

  wardrobeGroup.position.set(params.positionX, params.positionY, params.positionZ)
  wardrobeGroup.rotation.set(
    toRadians(params.rotationX),
    toRadians(params.rotationY),
    toRadians(params.rotationZ),
  )
  wardrobeGroup.scale.setScalar(params.scale)
  five.needsRender = true
}

function syncGuiFromObject() {
  if (!wardrobeGroup) return

  syncingFromGui = true
  params.positionX = round(wardrobeGroup.position.x)
  params.positionY = round(wardrobeGroup.position.y)
  params.positionZ = round(wardrobeGroup.position.z)
  params.rotationX = round(toDegrees(wardrobeGroup.rotation.x))
  params.rotationY = round(toDegrees(wardrobeGroup.rotation.y))
  params.rotationZ = round(toDegrees(wardrobeGroup.rotation.z))
  params.scale = round(wardrobeGroup.scale.x)
  transformControllers.forEach((controller) => controller.updateDisplay())
  debugControllers.forEach((controller) => controller.updateDisplay())
  syncingFromGui = false
}

function removeHelper() {
  if (!wardrobeGroup) return
  object3DHelperPlugin.removeObject3DHelper(wardrobeGroup)
  helperControllers = undefined
  five.needsRender = true
}

function addHelper() {
  if (!wardrobeGroup) {
    setStatus('Model is not loaded yet.')
    return
  }

  removeHelper()
  helperControllers = object3DHelperPlugin.addObject3DHelper(wardrobeGroup, {
    positionFrom: 'boundingBox',
    moveHelper: {
      enable: true,
      xArrowEnable: true,
      yArrowEnable: true,
      zArrowEnable: true,
    },
    rotateHelper: {
      enable: true,
      yzCircleEnable: true,
      xzCircleEnable: true,
      xyCircleEnable: true,
      angleTipsEnable: true,
    },
    scaleHelper: true,
    boundingBoxHelper: true,
  })
  object3DHelperPlugin.enable({ userAction: true })
  void object3DHelperPlugin.show({ userAction: true })
  five.needsRender = true
  setStatus('Helper added.')
}

function normalizeModel(model: THREE.Object3D) {
  const sourceBox = new THREE.Box3().setFromObject(model)
  const sourceSize = sourceBox.getSize(new THREE.Vector3())
  const sourceHeight = sourceSize.y || 1
  const scale = TARGET_MODEL_HEIGHT_METERS / sourceHeight

  model.scale.multiplyScalar(scale)
  model.updateMatrixWorld(true)

  const normalizedBox = new THREE.Box3().setFromObject(model)
  const center = normalizedBox.getCenter(new THREE.Vector3())
  model.position.sub(new THREE.Vector3(center.x, normalizedBox.min.y, center.z))
  model.updateMatrixWorld(true)
}

function snapshotTransform(): TransformSnapshot | null {
  if (!wardrobeGroup) return null

  return {
    position: {
      x: round(wardrobeGroup.position.x),
      y: round(wardrobeGroup.position.y),
      z: round(wardrobeGroup.position.z),
    },
    rotationDegrees: {
      x: round(toDegrees(wardrobeGroup.rotation.x)),
      y: round(toDegrees(wardrobeGroup.rotation.y)),
      z: round(toDegrees(wardrobeGroup.rotation.z)),
    },
    scale: round(wardrobeGroup.scale.x),
  }
}

async function copyTransform() {
  const snapshot = snapshotTransform()
  if (!snapshot) {
    setStatus('Model is not loaded yet.')
    return
  }

  const text = JSON.stringify(snapshot, null, 2)
  try {
    await navigator.clipboard.writeText(text)
    setStatus('Transform JSON copied.')
  } catch {
    console.info(text)
    setStatus('Clipboard unavailable. Transform JSON was written to console.')
  }
}

async function loadWork() {
  setStatus('Loading Work scene...')
  await five.load(parseWork(workJson))
  five.setState({ mode: Five.Mode.Floorplan })
  five.needsRender = true
  setStatus('Work scene loaded.')
}

async function loadWardrobe() {
  setStatus('Loading OldWardrobe.glb...')
  const loader = new GLTFLoader()

  await new Promise<void>((resolve, reject) => {
    loader.load(
      MODEL_URL,
      (gltf) => {
        const model = gltf.scene
        normalizeModel(model)

        const group = new THREE.Group()
        group.name = 'OldWardrobe'
        group.add(model)
        applyInitialTransform(group)

        five.scene.add(group)
        wardrobeGroup = group
        syncGuiFromObject()
        addHelper()
        five.needsRender = true
        setStatus('OldWardrobe.glb loaded.')
        resolve()
      },
      undefined,
      (event) => {
        reject(event)
      },
    )
  })
}

async function start() {
  try {
    await loadWork()
    await loadWardrobe()
  } catch (error) {
    console.error(error)
    setStatus(error instanceof Error ? error.message : 'Failed to load editor.')
  }
}

setInterval(syncGuiFromObject, 250)
void start()
