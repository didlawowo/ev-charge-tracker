import { ref, computed } from 'vue'
import { haversineDistance, maxCcsPower } from '../utils'
import { useStoredSetting } from './useStoredSetting'
import { useAutonomy } from './useAutonomy'
import { useSeasonalWinterMode } from './useSeasonalWinterMode'

export function useTripPlanner(filteredChargers, routeGeometry, routeInfo, position) {
  const { winterMode } = useSeasonalWinterMode() // Novembre à mars par défaut, ajustable dans Options
  const roundTripMode = ref(false) // Mode aller-retour
  // Durée maximum autorisée par arrêt, conservée entre les ouvertures de la PWA.
  const maxChargeMinutes = useStoredSetting('ev-finder:max-charge-minutes', 25, value => {
    const minutes = Number(value)
    return [10, 15, 20, 25, 30, 40, 45, 60].includes(minutes) ? minutes : undefined
  })
  const chargeTarget = 0.80 // On recharge jusqu'à 80% (optimal sur borne rapide)
  // Km gardés à chaque arrivée, borne ou destination
  const reserveKm = useStoredSetting('ev-finder:reserve-km', 20, value => {
    const km = Number(value)
    return [10, 20, 30, 40, 50].includes(km) ? km : undefined
  })
  const showChargersThreshold = 0.70 // Afficher les bornes à partir de 70% d'autonomie utilisée (30% restant)

  // Consommation en kWh/100km
  const normalConsumption = 19
  const winterConsumption = 25

  // Facteur de réduction d'autonomie en hiver (19/25 = 0.76, soit -24%)
  const winterFactor = computed(() => {
    return winterMode.value ? normalConsumption / winterConsumption : 1
  })

  // Vitesse sur autoroute. Référence 110 km/h ; Ioniq 5 mesurée à 20,4 kWh/100 km à 110
  // et 27,0 à 130 (automobile-propre.com, Supertest). 120 km/h : interpolation.
  const SPEED_CONSUMPTION = { 110: 20.4, 120: 23.7, 130: 27 }
  const motorwaySpeed = useStoredSetting('ev-finder:motorway-speed', 110, value =>
    SPEED_CONSUMPTION[value] ? Number(value) : undefined
  )
  const speedFactor = computed(() => SPEED_CONSUMPTION[110] / SPEED_CONSUMPTION[motorwaySpeed.value])

  // autonomy : km RESTANTS affichés par la voiture. Ils tiennent déjà compte du froid et de
  // la conduite récente : ne leur appliquer ni l'hiver ni la vitesse.
  const { autonomy, maxAutonomy, estimated: autonomyEstimated, setAutonomy } = useAutonomy(position)

  // Km réels batterie pleine, dans les conditions du trajet
  const fullKm = computed(() => maxAutonomy.value * winterFactor.value * speedFactor.value)

  // Distance utilisable avec l'autonomie restante actuelle, réserve déduite
  const currentUsableRange = computed(() => Math.max(0, autonomy.value - reserveKm.value))

  // Distance utilisable après une recharge à 80%, réserve déduite
  const rangeAfterCharge = computed(() => Math.max(0, fullKm.value * chargeTarget - reserveKm.value))

  // Approximation prudente de la vitesse de recharge utilisable :
  // la puissance annoncée (pic de la borne) n'est pas la puissance moyenne réelle.
  // La courbe de charge, la température et le SoC réels restent inconnus.
  // Plafond véhicule conservateur de 150 kW, moyenne à 65 % du pic.
  const chargingKmPerMinute = charger => {
    const peakKw = maxCcsPower(charger)
    if (!peakKw || !Number.isFinite(peakKw)) return 0
    const averageKw = Math.min(peakKw, 150) * 0.65
    const consumption = normalConsumption / (winterFactor.value * speedFactor.value)
    return averageKw * 100 / (60 * consumption)
  }

  // Distance (m) depuis le départ à chaque point du tracé, calculée une fois par itinéraire
  const cumulativeMeters = computed(() => {
    const coords = routeGeometry.value || []
    const distances = [0]
    for (let i = 1; i < coords.length; i++) {
      const [lng1, lat1] = coords[i - 1]
      const [lng2, lat2] = coords[i]
      distances.push(distances[i - 1] + haversineDistance(lat1, lng1, lat2, lng2))
    }
    return distances
  })

  // Projette un point sur le tracé : km depuis le départ, et écart en mètres
  const locateOnRoute = (lat, lng) => {
    let offRouteMeters = Infinity
    let closestIndex = 0
    routeGeometry.value.forEach(([routeLng, routeLat], i) => {
      const distance = haversineDistance(lat, lng, routeLat, routeLng)
      if (distance < offRouteMeters) {
        offRouteMeters = distance
        closestIndex = i
      }
    })
    return { km: cumulativeMeters.value[closestIndex] / 1000, offRouteMeters }
  }

  const totalKm = computed(() => (routeInfo.value?.distance || 0) / 1000)

  // Km déjà parcourus sur ce tracé : il n'est recalculé que tous les 1,5 km, et jamais
  // hors ligne. Au dixième de km près pour ne pas tout replanifier à chaque point GPS.
  const progressKm = computed(() => {
    if (!position.value || !routeGeometry.value?.length) return 0
    const { km, offRouteMeters } = locateOnRoute(position.value.lat, position.value.lng)
    return offRouteMeters < 2000 ? Math.round(km * 10) / 10 : 0
  })
  const remainingKm = computed(() => Math.max(0, totalKm.value - progressKm.value))

  // Bornes filtrées, triées par distance le long du trajet
  const chargersOnRoute = computed(() => {
    if (!routeGeometry.value?.length) return []
    return filteredChargers.value
      .map(c => ({ ...c, distanceFromStart: locateOnRoute(c.lat, c.lng).km }))
      .sort((a, b) => a.distanceFromStart - b.distanceFromStart)
  })

  // OpenChargeMap contient des doublons : même opérateur au même endroit = même station
  const sameSite = (a, b) => a.id === b.id ||
    (a.operator === b.operator && haversineDistance(a.lat, a.lng, b.lat, b.lng) < 300)

  // Borne de secours : la plus proche APRÈS l'arrêt (sans demi-tour), à défaut juste avant,
  // toujours à portée depuis l'étape précédente.
  const findBackup = (stop, candidates, from, reach) => {
    const others = candidates.filter(c => !sameSite(c, stop) && c.isOperational !== false &&
      c.distanceFromStart > from && c.distanceFromStart <= reach)
    return others.find(c => c.distanceFromStart >= stop.distanceFromStart) || others.at(-1) || null
  }

  const toPercent = km => Math.round(Math.min(1, km / fullKm.value) * 100)

  // Planifie les arrêts de charge optimaux
  const plannedStops = computed(() => {
    if (!routeInfo?.value || !routeGeometry?.value || !filteredChargers?.value) {
      return []
    }

    const totalDistance = totalKm.value
    const currentRange = currentUsableRange.value // autonomie restante actuelle
    const maxRange = rangeAfterCharge.value // autonomie après recharge à 80%

    // Si on peut faire le trajet avec l'autonomie restante
    if (remainingKm.value <= currentRange) {
      return []
    }

    // Ne planifier QUE les bornes dont l'accès routier dans notre sens a été
    // vérifié. Les bornes 'unknown' restent visibles mais ne sont pas utilisées.
    const chargersWithDistance = chargersOnRoute.value.filter(c =>
      c.roadAccess === 'routable' && c.distanceFromStart > 0
    )

    // Chaque arrêt est plafonné en minutes, et NON supposé atteindre 80 %
    // automatiquement. On choisit la borne atteignable qui donne la meilleure
    // portée après recharge (sa distance et sa puissance entrent en jeu).
    const stops = []
    // On garde 1 km derrière nous : la borne où l'on se gare ne doit pas disparaître
    let currentPosition = progressKm.value - 1 // km depuis le départ
    let drivenFrom = progressKm.value
    let batteryKm = autonomy.value // km affichés par la voiture, réserve comprise
    let availableRange = currentRange // km utilisables depuis drivenFrom

    while (drivenFrom + availableRange < totalDistance && stops.length < chargersWithDistance.length) {
      const currentReach = drivenFrom + availableRange

      const candidates = chargersWithDistance
        .filter(c => c.isOperational !== false &&
          c.distanceFromStart > currentPosition &&
          c.distanceFromStart <= currentReach)
        .map(charger => {
          const kmPerMinute = chargingKmPerMinute(charger)
          const rangeAtArrival = Math.max(0, availableRange - Math.max(0, charger.distanceFromStart - drivenFrom))
          const limitAt80Pct = Math.max(maxRange, rangeAtArrival)
          const rangeAfterCharge = Math.min(
            limitAt80Pct,
            rangeAtArrival + kmPerMinute * maxChargeMinutes.value
          )
          return {
            charger,
            kmPerMinute,
            rangeAtArrival,
            potentialReach: charger.distanceFromStart + rangeAfterCharge
          }
        })
        .filter(c => c.kmPerMinute > 0 && c.potentialReach > currentReach + 0.01)
        .sort((a, b) => b.potentialReach - a.potentialReach ||
          b.charger.distanceFromStart - a.charger.distanceFromStart)

      const best = candidates[0]
      if (!best) {
        // Aucune solution faisable avec le temps de charge choisi : NE PAS
        // promettre un trajet en supposant une recharge illimitée.
        const nextCharger = chargersWithDistance.find(c =>
          c.isOperational !== false && c.distanceFromStart > currentReach
        )
        if (nextCharger) {
          stops.push({
            ...nextCharger,
            stopNumber: stops.length + 1,
            distanceFromPrevious: nextCharger.distanceFromStart - drivenFrom,
            remainingDistance: totalDistance - nextCharger.distanceFromStart,
            unreachable: true
          })
        } else if (stops.length > 0) {
          stops[stops.length - 1].unreachable = true
        }
        break
      }

      const { charger, kmPerMinute, rangeAtArrival, potentialReach } = best
      const limitAt80Pct = Math.max(maxRange, rangeAtArrival)
      // Dernier arrêt : seulement le temps nécessaire pour finir le trajet.
      // Autres arrêts : on autorise le maximum pour garder une marge en aval.
      const requiredGain = potentialReach >= totalDistance
        ? Math.max(0, totalDistance - charger.distanceFromStart - rangeAtArrival)
        : Math.max(0, limitAt80Pct - rangeAtArrival)
      const chargeMinutes = Math.min(maxChargeMinutes.value, Math.ceil(requiredGain / kmPerMinute))
      const rangeAfterCharge = Math.min(
        limitAt80Pct,
        rangeAtArrival + chargeMinutes * kmPerMinute
      )

      // Km restants à l'arrivée puis au départ de la borne, réserve comprise
      const arrivalKm = Math.max(0, batteryKm - Math.max(0, charger.distanceFromStart - drivenFrom))
      const gainKm = rangeAfterCharge - rangeAtArrival
      const departureKm = Math.max(arrivalKm, Math.min(fullKm.value * chargeTarget, arrivalKm + gainKm))

      stops.push({
        ...charger,
        arrivalPercent: toPercent(arrivalKm),
        departurePercent: toPercent(departureKm),
        departureKm,
        backup: findBackup(charger, chargersWithDistance, currentPosition, currentReach),
        stopNumber: stops.length + 1,
        distanceFromPrevious: charger.distanceFromStart - drivenFrom,
        remainingDistance: totalDistance - charger.distanceFromStart,
        chargeMinutes,
        rangeAfterCharge
      })

      currentPosition = charger.distanceFromStart
      drivenFrom = charger.distanceFromStart
      batteryKm = departureKm
      availableRange = rangeAfterCharge
    }

    return stops
  })

  // Nombre d'arrêts nécessaires
  const stopsNeeded = computed(() => plannedStops.value.length)
  const totalChargingMinutes = computed(() => plannedStops.value.reduce(
    (total, stop) => total + (stop.unreachable ? 0 : (stop.chargeMinutes || 0)), 0
  ))

  // Est-ce que le trajet est faisable?
  const isTripFeasible = computed(() => {
    if (!routeInfo?.value) return true

    const totalDistance = totalKm.value
    if (remainingKm.value <= currentUsableRange.value) return true

    const stops = plannedStops.value
    if (stops.length === 0 || stops.some(stop => stop.unreachable)) return false
    const last = stops[stops.length - 1]
    return last.distanceFromStart + last.rangeAfterCharge >= totalDistance - 0.01
  })

  const startPercent = computed(() => toPercent(autonomy.value))
  // Batterie à destination, null si le trajet n'est pas couvert
  const arrivalPercent = computed(() => {
    if (!routeInfo.value || !isTripFeasible.value) return null
    const last = plannedStops.value.at(-1)
    const km = last
      ? last.departureKm - (totalKm.value - last.distanceFromStart)
      : autonomy.value - remainingKm.value
    return toPercent(Math.max(0, km))
  })

  // Analyse du trajet aller-retour
  const roundTripAnalysis = computed(() => {
    if (!routeInfo?.value || !roundTripMode.value) {
      return null
    }

    const oneWayDistance = routeInfo.value.distance / 1000 // km
    const totalRoundTrip = oneWayDistance * 2
    const currentRange = currentUsableRange.value
    const maxRange = rangeAfterCharge.value

    // Cas 1: Aller-retour possible sans recharge
    if (totalRoundTrip <= currentRange) {
      return {
        feasible: true,
        needsCharge: false,
        message: 'Aller-retour possible sans recharge',
        remainingAfterTrip: Math.round(currentRange - totalRoundTrip)
      }
    }

    // Cas 2: Aller possible, mais besoin de recharger à destination pour le retour
    if (oneWayDistance <= currentRange) {
      const remainingAtDestination = currentRange - oneWayDistance
      const neededForReturn = oneWayDistance

      // Après recharge à 80% à destination, peut-on rentrer?
      if (neededForReturn <= maxRange) {
        const minChargeNeeded = Math.max(0, neededForReturn - remainingAtDestination)
        return {
          feasible: true,
          needsCharge: true,
          chargeLocation: 'destination',
          message: `Recharge nécessaire à destination`,
          minChargeNeeded: Math.round(minChargeNeeded),
          remainingAtDestination: Math.round(remainingAtDestination)
        }
      }
    }

    // Cas 3: Trajet trop long même avec recharges
    if (oneWayDistance > maxRange) {
      return {
        feasible: false,
        needsCharge: true,
        chargeLocation: 'route',
        message: 'Arrêts de recharge nécessaires (voir planification)',
        stopsNeeded: plannedStops.value.length
      }
    }

    // Cas 4: Aller impossible avec autonomie actuelle
    return {
      feasible: false,
      needsCharge: true,
      chargeLocation: 'before',
      message: `Autonomie insuffisante pour l'aller`,
      currentRange: Math.round(currentRange),
      needed: Math.round(oneWayDistance)
    }
  })

  // Bornes pertinentes : seulement celles au-delà de 70% d'autonomie utilisée
  // Quand on est à 30% restant, on commence à voir les bornes
  const relevantChargers = computed(() => {
    // Sans itinéraire, on affiche toutes les bornes filtrées
    if (!routeInfo?.value || !routeGeometry?.value || !filteredChargers?.value) {
      return filteredChargers?.value || []
    }

    // Distance à partir de laquelle on affiche les bornes (70% de l'autonomie actuelle)
    const showFromKm = progressKm.value +
      Math.max(1, autonomy.value * showChargersThreshold)
    // Un arrêt ou une borne de secours conseillés restent visibles, même plus tôt sur le trajet
    const recommended = new Set(plannedStops.value.flatMap(stop => [stop.id, stop.backup?.id]))

    return chargersOnRoute.value.filter(c =>
      c.distanceFromStart >= showFromKm || recommended.has(c.id)
    )
  })

  return {
    autonomy,
    maxAutonomy,
    autonomyEstimated,
    setAutonomy,
    progressKm,
    remainingKm,
    totalKm,
    startPercent,
    arrivalPercent,
    winterMode,
    roundTripMode,
    maxChargeMinutes,
    totalChargingMinutes,
    winterFactor,
    reserveKm,
    motorwaySpeed,
    fullKm,
    currentUsableRange,
    rangeAfterCharge,
    plannedStops,
    stopsNeeded,
    isTripFeasible,
    roundTripAnalysis,
    relevantChargers
  }
}
