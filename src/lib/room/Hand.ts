import * as THREE from 'three'
import { bakedMaterial } from './shaders'

export type HandPose = 'press' | 'grab'
export interface Gesture {
  pose: HandPose
  /** Where the hand touches, asked on every frame because doors move. */
  contact: () => THREE.Vector3
  /** Turn around the vertical axis added to the visitor's own direction. */
  turn?: () => number
  /** Radians the hand points down. A function when the arm has to follow something that moves. */
  tilt: number | (() => number)
  /** Radians around the arm; a quarter turn takes a horizontal bar. */
  roll?: number
  /** Runs once, on contact. */
  act: () => void
  /** The hand holds on until this says so. */
  release: (seconds: number) => boolean
  /** Runs once the hand has let go. */
  after?: () => void
}

const REACH_SECONDS = .42
const RETURN_SECONDS = .38
/** Below the right edge of the view, in camera space. */
const REST = new THREE.Vector3(.34, -.62, -.12)

/** Bake-lit first-person hand, shared by every model of the glove. */
export function litHand(model: THREE.Object3D) {
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    const source = object.material as THREE.MeshStandardMaterial
    if (source.map) object.material = bakedMaterial(source.map, 'none', false)
    object.frustumCulled = false
    source.dispose()
  })
  return model
}

/** The visitor's right hand doing things in the room: it reaches, touches, holds and leaves. */
export class Hand {
  private models = new Map<HandPose, THREE.Object3D>()
  private gesture: Gesture | null = null
  private stage: 'reach' | 'hold' | 'return' = 'reach'
  private time = 0
  private scene: THREE.Scene
  private left = new THREE.Vector3()
  private leftTurn = new THREE.Quaternion()

  constructor(scene: THREE.Scene) { this.scene = scene }

  add(pose: HandPose, model: THREE.Object3D) {
    const holder = new THREE.Group()
    holder.add(litHand(model))
    holder.visible = false
    this.models.set(pose, holder)
    this.scene.add(holder)
  }

  has(pose: HandPose) { return this.models.has(pose) }
  /** The visitor can move again once the hand is halfway back. */
  get active() { return !!this.gesture && (this.stage !== 'return' || this.time < RETURN_SECONDS * .5) }

  start(gesture: Gesture) {
    this.hide()
    this.gesture = gesture
    this.stage = 'reach'
    this.time = 0
  }

  hide() {
    for (const model of this.models.values()) model.visible = false
    this.gesture = null
  }

  update(dt: number, camera: THREE.Camera) {
    const { gesture } = this
    const model = gesture && this.models.get(gesture.pose)
    if (!gesture || !model) return
    this.time += dt
    camera.updateMatrixWorld()
    const rest = camera.localToWorld(REST.clone())
    const contact = gesture.contact()
    const eye = camera.getWorldPosition(new THREE.Vector3())
    const yaw = Math.atan2(eye.x - contact.x, eye.z - contact.z) + (gesture.turn?.() ?? 0)
    const tilt = typeof gesture.tilt === 'function' ? gesture.tilt() : gesture.tilt
    const touching = new THREE.Quaternion().setFromEuler(new THREE.Euler(-tilt, yaw, gesture.roll ?? 0, 'YXZ'))
    const relaxed = new THREE.Quaternion().setFromEuler(new THREE.Euler(-tilt - .35, yaw - .35, (gesture.roll ?? 0) * .6 - .25, 'YXZ'))

    if (this.stage === 'reach') {
      const t = Math.min(this.time / REACH_SECONDS, 1)
      const ease = 1 - (1 - t) ** 3
      model.position.lerpVectors(rest, contact, ease)
      model.position.y += Math.sin(t * Math.PI) * .035 // Comes from slightly above
      model.quaternion.slerpQuaternions(relaxed, touching, ease)
      if (t === 1) {
        this.stage = 'hold'
        this.time = 0
        gesture.act()
      }
    } else if (this.stage === 'hold') {
      model.position.copy(contact)
      model.quaternion.copy(touching)
      if (gesture.pose === 'press') {
        const push = Math.sin(Math.min(this.time / .16, 1) * Math.PI) * .010
        model.translateZ(-push)
      }
      if (gesture.release(this.time)) {
        this.stage = 'return'
        this.time = 0
        this.left.copy(model.position)
        this.leftTurn.copy(model.quaternion)
        gesture.after?.()
      }
    } else {
      const t = Math.min(this.time / RETURN_SECONDS, 1)
      const ease = t * t * (3 - 2 * t)
      model.position.lerpVectors(this.left, rest, ease)
      model.quaternion.slerpQuaternions(this.leftTurn, relaxed, ease)
      if (t === 1) { this.hide(); return }
    }
    model.visible = true
  }
}
