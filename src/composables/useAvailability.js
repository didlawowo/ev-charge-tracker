import { ref, watch, onUnmounted } from 'vue'
import { haversineDistance } from '../utils'

// Base nationale IRVE : https://www.data.gouv.fr/datasets/685965d0ab901919e14a4a1b
// Caractéristiques des points : API tabulaire, copie de la nuit (suffisant, elles changent peu).
const STATIC_API = 'https://tabular-api.data.gouv.fr/api/resources/4ca78c71-4ea4-475d-bd3a-d4aef88f7bf8/data/'
// Occupation : flux en direct, filtré par notre fonction (netlify/functions/irve.js).
const LIVE_API = '/.netlify/functions/irve'
const PAGE_SIZE = 50 // maximum accepté par l'API
const IDS_PER_REQUEST = 200
const MATCH_RADIUS_M = 500
const SAME_STATION_M = 80
const MIN_POWER_KW = 50
const REFRESH_MS = 2 * 60 * 1000
const MAX_AGE_MS = 12 * 60 * 60 * 1000
const MAX_PARALLEL = 4

// Mots trop courants pour prouver que deux fiches décrivent le même opérateur
const COMMON_WORDS = new Set([
  'aire', 'autoroute', 'borne', 'bornes', 'charge', 'charging', 'electric', 'electrique', 'france',
  'inconnu', 'nord', 'operateur', 'parking', 'recharge', 'sans', 'service', 'services', 'station', 'super'
])

const words = (text) => new Set(
  String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter(word => word.length >= 4 && !COMMON_WORDS.has(word))
)

/**
 * Points de recharge rapides CCS de la base IRVE qui correspondent à une borne OpenChargeMap.
 * Les deux bases n'ont pas d'identifiant commun : on compare la position et l'opérateur.
 * Sans opérateur commun, on ne renvoie rien plutôt que l'état d'une station voisine.
 */
export function matchPoints(charger, rows) {
  const names = words(`${charger.operator} ${charger.name}`)
  const distance = (from, row) => haversineDistance(from.lat, from.lng, row.consolidated_latitude, row.consolidated_longitude)
  const candidates = rows.filter(row =>
    row.prise_type_combo_ccs === true &&
    Number(row.puissance_nominale) >= MIN_POWER_KW &&
    distance(charger, row) <= MATCH_RADIUS_M &&
    [...words(`${row.nom_enseigne} ${row.nom_operateur}`)].some(word => names.has(word))
  )
  if (candidates.length === 0) return []
  // Autoroute : le même opérateur équipe souvent l'aire d'en face, inaccessible dans notre
  // sens. Ne compter que la station la plus proche de la borne.
  const nearest = candidates.reduce((best, row) => distance(charger, row) < distance(charger, best) ? row : best)
  const station = { lat: nearest.consolidated_latitude, lng: nearest.consolidated_longitude }
  return candidates.filter(row => distance(station, row) <= SAME_STATION_M)
}

/** Compte les points libres, occupés et inconnus d'une station. */
export function summarize(ids, rows, now = Date.now()) {
  const latest = new Map()
  for (const row of rows) {
    const time = Date.parse(String(row.horodatage).replace(' ', 'T'))
    if (!Number.isFinite(time)) continue
    const known = latest.get(row.id_pdc_itinerance)
    if (!known || time > known.time) latest.set(row.id_pdc_itinerance, { time, row })
  }
  const result = { total: ids.length, free: 0, busy: 0, down: 0, unknown: 0, updatedAt: null }
  const updatedAt = Math.max(0, ...ids.map(id => latest.get(id)?.time ?? 0))
  // Un point peut rester libre longtemps sans nouveau message ; mais si toute la
  // station est muette depuis 12 h, son état n'est plus fiable.
  if (now - updatedAt > MAX_AGE_MS) return { ...result, unknown: ids.length }
  result.updatedAt = updatedAt
  for (const id of ids) {
    const row = latest.get(id)?.row
    if (row?.etat_pdc === 'hors_service') result.down++
    else if (row?.occupation_pdc === 'libre') result.free++
    else if (row?.occupation_pdc === 'occupe' || row?.occupation_pdc === 'reserve') result.busy++
    else result.unknown++
  }
  return result
}

const query = async (url, params) => {
  const response = await fetch(`${url}?${new URLSearchParams(params)}`)
  if (!response.ok) throw new Error('Base IRVE indisponible')
  return (await response.json()).data || []
}

/**
 * Nombre de points, occupation et tarif des bornes demandées.
 * Service facultatif : en cas d'échec, l'app garde les données OpenChargeMap.
 * @param {import('vue').Ref<Array>} stations - bornes à suivre
 */
export function useAvailability(stations) {
  const availability = ref({}) // id OpenChargeMap → { total, free, busy, down, unknown, updatedAt, price }
  const matches = new Map() // id OpenChargeMap → { ids, price } ; ne change pas pendant la session

  const findPoints = async (charger) => {
    if (matches.has(charger.id)) return
    const rows = await query(STATIC_API, {
      page_size: PAGE_SIZE,
      consolidated_latitude__greater: (charger.lat - 0.005).toFixed(5),
      consolidated_latitude__less: (charger.lat + 0.005).toFixed(5),
      consolidated_longitude__greater: (charger.lng - 0.007).toFixed(5),
      consolidated_longitude__less: (charger.lng + 0.007).toFixed(5),
      puissance_nominale__greater: MIN_POWER_KW
    })
    const points = matchPoints(charger, rows)
    const priced = points.find(point => point.tarification)
    matches.set(charger.id, {
      ids: [...new Set(points.map(point => point.id_pdc_itinerance))],
      price: points.some(point => point.gratuit === true) ? 'Gratuit' : priced?.tarification || null
    })
  }

  let running = false
  let pending = false
  const refresh = async () => {
    if (running) {
      pending = true
      return
    }
    if (!navigator.onLine || document.hidden || stations.value.length === 0) return
    running = true
    const wanted = [...stations.value]
    try {
      const queue = wanted.filter(charger => !matches.has(charger.id))
      await Promise.all(Array.from({ length: MAX_PARALLEL }, async () => {
        while (queue.length) await findPoints(queue.shift()).catch(() => {})
      }))

      const ids = [...new Set(wanted.flatMap(charger => matches.get(charger.id)?.ids || []))]
      const chunks = []
      for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) chunks.push(ids.slice(i, i + IDS_PER_REQUEST))
      const answers = await Promise.allSettled(
        chunks.map(chunk => query(LIVE_API, { ids: chunk.join(',') }))
      )
      const rows = answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : [])

      const next = { ...availability.value }
      for (const charger of wanted) {
        const match = matches.get(charger.id)
        if (match?.ids.length) next[charger.id] = { ...summarize(match.ids, rows), price: match.price }
      }
      availability.value = next
    } finally {
      running = false
      if (pending) {
        pending = false
        refresh()
      }
    }
  }

  // Ne relancer que si la liste des stations change, pas à chaque recalcul du trajet
  watch(() => stations.value.map(charger => charger.id).join(','), refresh, { immediate: true })
  const timer = window.setInterval(refresh, REFRESH_MS)
  document.addEventListener('visibilitychange', refresh)
  onUnmounted(() => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', refresh)
  })

  return { availability }
}
