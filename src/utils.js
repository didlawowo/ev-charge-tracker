import { INDICATIVE_PRICES } from './data/indicativePrices.js'

/**
 * Calcule la distance entre deux points GPS en mètres (formule de Haversine)
 */
export function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 6371000 // Rayon de la Terre en mètres
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2)

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))

  return R * c
}

function toRad(deg) {
  return deg * (Math.PI / 180)
}

/**
 * Vérifie si une connexion est de type CCS (Type 1 ou Type 2)
 * CCS Type 2 = ID 33, CCS Type 1 = ID 32
 */
export function isCCSConnection(conn) {
  if (conn.typeId === 33 || conn.typeId === 32) {
    return true
  }
  if (conn.ConnectionTypeID === 33 || conn.ConnectionTypeID === 32) {
    return true
  }
  const type = conn.type || conn.ConnectionType?.Title || ''
  return type.toLowerCase().includes('ccs')
}

/**
 * Puissance max (kW) parmi les connecteurs CCS d'une borne, ou null si inconnue.
 * @param {{connections:Array<{power?:number}>}} charger
 */
export function maxCcsPower(charger) {
  const powers = (charger.connections || [])
    .filter(isCCSConnection)
    .map(c => c.power)
    .filter(p => p)
  return powers.length > 0 ? Math.max(...powers) : null
}

/**
 * Formate une distance en mètres pour l'affichage (« 850 m », « 12,4 km », « 108 km »).
 * @param {number} meters
 */
export function formatDistance(meters) {
  if (!Number.isFinite(meters)) return ''
  if (meters < 1000) return `${Math.round(meters)} m`
  const km = meters / 1000
  return km < 100 ? `${km.toFixed(1).replace('.', ',')} km` : `${Math.round(km)} km`
}

/**
 * Date/heure courte d'un enregistrement (« 11/09 14:32 »).
 * @param {number} timestamp - millisecondes
 */
export function formatSavedAt(timestamp) {
  return new Date(timestamp).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

/**
 * Échappe une chaîne pour l'insérer dans du HTML construit à la main
 * (bulles Leaflet). Les données OpenChargeMap sont saisies par des tiers.
 * @param {unknown} value
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * URL publique de la fiche d'une borne. L'ancienne URL
 * openchargemap.org/site/poi/details/<id> renvoie désormais une 404 puis la page de connexion.
 * @param {number} id
 */
export function openChargeMapUrl(id) {
  return `https://map.openchargemap.io/#/poi/${id}`
}

/**
 * Détermine si une borne est un site Tesla (Supercharger).
 * @param {{operator?:string}} charger
 */
export function isTeslaCharger(charger) {
  const operator = (charger.operator || '').toLowerCase()
  return operator.includes('tesla') || operator.includes('supercharger')
}

/**
 * Ouvre la borne choisie comme DESTINATION, pas comme waypoint d'un trajet.
 * Sans origin figée : Plans / Google Maps récupèrent la position GPS actuelle
 * dans leur propre application. Cela évite de guider vers un départ ancien.
 */
export function googleMapsUrl(charger) {
  const point = encodeURIComponent(`${charger.lat},${charger.lng}`)
  return `https://www.google.com/maps/dir/?api=1&destination=${point}&travelmode=driving&dir_action=navigate`
}

export function appleMapsUrl(charger) {
  return `https://maps.apple.com/?daddr=${charger.lat},${charger.lng}&dirflg=d`
}

export function navigationUrl(provider, charger) {
  return provider === 'google' ? googleMapsUrl(charger) : appleMapsUrl(charger)
}

export function navigationLabel(provider) {
  return provider === 'google' ? 'Google Maps' : 'Plans'
}

/** Tous les points connus d'une station sont pris (aucun libre, aucun état inconnu). */
export function isFull(status) {
  return Boolean(status && status.busy > 0 && status.free === 0 && status.unknown === 0)
}

const formatTime = (timestamp) =>
  new Date(timestamp).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

/**
 * Occupation d'une station, ou à défaut son nombre de points, ou une chaîne vide.
 * @param {object} [status] - voir useAvailability
 * @param {{numberOfPoints?:number}} charger
 */
export function availabilityLabel(status, charger) {
  const total = status?.total || charger.numberOfPoints || 0
  if (!total) return ''
  const points = `${total} point${total > 1 ? 's' : ''}`
  if (!status?.updatedAt) return points
  const time = formatTime(status.updatedAt)
  if (status.free > 0) return `${status.free} libre${status.free > 1 ? 's' : ''} sur ${total} à ${time}`
  if (isFull(status)) return `Complet, ${points} à ${time}`
  if (status.down === total) return `Hors service à ${time}`
  return `Aucun point libre connu sur ${total}`
}

/** Prix IRVE, sinon OpenChargeMap, sinon tarif public indicatif du réseau. */
export function priceLabel(status, charger) {
  if (status?.price) return status.price
  if (charger.usageCost) return charger.usageCost
  const operator = `${charger.operator || ''} ${charger.name || ''}`.toLowerCase()
  const known = INDICATIVE_PRICES.find(({ match }) => operator.includes(match))
  return known ? `≈ ${known.price} €/kWh (indicatif)` : ''
}
