import { watch } from 'vue'
import { useStoredSetting } from './useStoredSetting'
import { haversineDistance } from '../utils'

const ANCHOR_KEY = 'ev-finder:autonomy-anchor'
const MIN_STEP_M = 100 // en dessous : bruit du GPS
const MAX_ACCURACY_M = 150
const MIN_SPEED_MS = 2 // plus lent : à pied
const MAX_SPEED_MS = 70 // plus rapide : saut du GPS
const GAP_M = 2000
const GAP_FACTOR = 1.25 // app en arrière-plan : la route est plus longue que la ligne droite
const MAX_GAP_MS = 6 * 60 * 60 * 1000

const numberBetween = (min, max) => value => {
  const number = Number(value)
  return Number.isFinite(number) && number >= min && number <= max ? number : undefined
}

const readAnchor = () => {
  try {
    const anchor = JSON.parse(localStorage.getItem(ANCHOR_KEY) || 'null')
    return Number.isFinite(anchor?.lat) && Number.isFinite(anchor?.lng) && Number.isFinite(anchor?.time) ? anchor : null
  } catch {
    return null
  }
}

/**
 * Autonomie restante, conservée entre deux ouvertures et diminuée des km parcourus.
 * C'est une ESTIMATION dès que la voiture a roulé : `estimated` permet de l'afficher.
 * @param {import('vue').Ref} position - dernier point GPS { lat, lng, timestamp, accuracy }
 * @param {import('vue').Ref<number>} winterFactor - en hiver, 1 km de route coûte plus d'1 km affiché
 */
export function useAutonomy(position, winterFactor) {
  const autonomy = useStoredSetting('ev-finder:autonomy', 100, numberBetween(0, 999))
  const maxAutonomy = useStoredSetting('ev-finder:max-autonomy', 470, numberBetween(100, 470))
  const estimated = useStoredSetting('ev-finder:autonomy-estimated', false, value => value === 'true')

  let anchor = readAnchor() // dernier point compté, avec les mètres pas encore déduits

  const moveAnchor = (pos, pendingMeters) => {
    anchor = { lat: pos.lat, lng: pos.lng, time: pos.timestamp, pendingMeters }
    try {
      localStorage.setItem(ANCHOR_KEY, JSON.stringify(anchor))
    } catch {
      // Sans stockage, l'estimation reste valable pour la session.
    }
  }

  watch(position, pos => {
    if (!pos || pos.accuracy > MAX_ACCURACY_M) return
    if (!anchor) return moveAnchor(pos, 0)

    const meters = haversineDistance(anchor.lat, anchor.lng, pos.lat, pos.lng)
    const elapsed = pos.timestamp - anchor.time
    let pendingMeters = anchor.pendingMeters || 0
    if (meters < MIN_STEP_M) {
      anchor.time = pos.timestamp
      return
    }
    if (elapsed > MAX_GAP_MS) {
      // Trop ancien : recharge ou autre voiture possible, on ne devine pas
      estimated.value = true
      return moveAnchor(pos, 0)
    }
    const speed = meters / (elapsed / 1000)
    if (elapsed <= 0 || speed > MAX_SPEED_MS) return
    if (meters >= GAP_M) pendingMeters += meters * GAP_FACTOR
    else if (speed >= MIN_SPEED_MS) pendingMeters += meters

    const used = Math.floor(pendingMeters / 1000 / winterFactor.value)
    if (used >= 1) {
      autonomy.value = Math.max(0, autonomy.value - used)
      estimated.value = true
      pendingMeters -= used * 1000 * winterFactor.value
    }
    moveAnchor(pos, pendingMeters)
  }, { immediate: true })

  /** Valeur lue sur le tableau de bord : elle remplace l'estimation. */
  const setAutonomy = (km) => {
    autonomy.value = km
    estimated.value = false
    if (position.value) moveAnchor(position.value, 0)
  }

  return { autonomy, maxAutonomy, estimated, setAutonomy }
}
