import { ref, watch, onMounted, onUnmounted } from 'vue'

const START_MS = 10 / 3.6 // 10 km/h
const STOP_MS = 5 / 3.6
const STOP_DELAY_MS = 2 * 60 * 1000 // un feu rouge ne quitte pas le mode

/**
 * Écran simplifié pendant la conduite : s'ouvre seul dès que la voiture roule avec
 * un trajet, se ferme après 2 min d'arrêt. Garde l'écran allumé tant qu'il est ouvert.
 */
export function useDrivingMode(position, speed, hasTrip) {
  const driving = ref(false)
  let automatic = false
  let dismissed = false // fermé à la main : ne pas revenir avant le prochain arrêt
  let fastFixes = 0
  let slowSince = null

  watch(position, () => {
    if (speed.value >= START_MS) fastFixes++
    if (speed.value >= STOP_MS) {
      slowSince = null
    } else {
      fastFixes = 0
      slowSince ??= Date.now()
      if (Date.now() - slowSince > STOP_DELAY_MS) {
        dismissed = false
        if (automatic) driving.value = false
      }
    }
    // Deux points rapides de suite : un seul peut être une erreur du GPS
    if (fastFixes >= 2 && hasTrip.value && !driving.value && !dismissed) {
      automatic = true
      driving.value = true
    }
  })

  watch(hasTrip, trip => { if (!trip) driving.value = false })

  const openDriving = () => {
    automatic = false
    driving.value = true
  }
  const closeDriving = () => {
    dismissed = true
    driving.value = false
  }

  // Écran allumé : iOS 18.4 minimum dans une app installée. Le système libère le
  // verrou quand l'app passe en arrière-plan, il faut le redemander au retour.
  let lock = null
  const syncWakeLock = async () => {
    if (!driving.value) {
      const current = lock
      lock = null
      await current?.release().catch(() => {})
      return
    }
    if (document.hidden || !navigator.wakeLock || (lock && !lock.released)) return
    try {
      lock = await navigator.wakeLock.request('screen')
      if (!driving.value) syncWakeLock() // fermé pendant la demande
    } catch {
      // Refusé (batterie faible, ancien iOS) : l'écran suit le réglage du téléphone
    }
  }
  watch(driving, syncWakeLock)
  onMounted(() => document.addEventListener('visibilitychange', syncWakeLock))
  onUnmounted(() => {
    document.removeEventListener('visibilitychange', syncWakeLock)
    lock?.release().catch(() => {})
  })

  return { driving, openDriving, closeDriving }
}
