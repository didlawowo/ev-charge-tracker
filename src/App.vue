<script setup>
import { ref, provide, computed, watch } from 'vue'
import { useGeolocation } from './composables/useGeolocation'
import { useChargers } from './composables/useChargers'
import { useDestination } from './composables/useDestination'
import { useTripPlanner } from './composables/useTripPlanner'
import { useOfflineTrip } from './composables/useOfflineTrip'
import { useStoredSetting } from './composables/useStoredSetting'
import { useAvailability } from './composables/useAvailability'
import { useDrivingMode } from './composables/useDrivingMode'
import { haversineDistance } from './utils'
import MapView from './components/MapView.vue'
import ListView from './components/ListView.vue'
import OptionsMenu from './components/OptionsMenu.vue'
import DrivingView from './components/DrivingView.vue'
import AutonomyEditor from './components/AutonomyEditor.vue'
import DestinationSearch from './components/DestinationSearch.vue'
import PwaInstallPrompt from './components/PwaInstallPrompt.vue'
import AppIcon from './components/AppIcon.js'

// Raccourcis PWA du manifest : /?view=map et /?view=list
const initialView = new URLSearchParams(window.location.search).get('view') === 'list' ? 'list' : 'map'
const activeTab = ref(initialView)
const optionsOpen = ref(false)
const autonomyEditorOpen = ref(false)
const preferredNavigation = useStoredSetting('ev-finder:navigation-app', 'apple', value =>
  ['apple', 'google'].includes(value) ? value : undefined
)
const focusStop = ref(null)

// Clic sur un arrêt ou une borne de la liste : basculer sur la carte et la centrer dessus
const focusOnMap = (charger) => {
  activeTab.value = 'map'
  focusStop.value = { ...charger } // nouvel objet à chaque clic pour re-déclencher le watch
}

const openOptions = () => {
  optionsOpen.value = true
}

const {
  position,
  heading,
  speed,
  error: geoError,
  permissionDenied,
  isTracking,
  signalLost,
  getFreshPosition,
  startTracking
} = useGeolocation()

const {
  destination,
  destinationQuery,
  suggestions,
  isSearching,
  searchDestination,
  selectDestination,
  clearDestination,
  recentDestinations,
  clearRecentDestinations,
  removeRecentDestination
} = useDestination()

const {
  chargers: rawChargers,
  filteredChargers,
  loading,
  error: chargersError,
  searchRadius,
  minPower,
  onlyCCS,
  excludeTesla,
  onlyOnRoute,
  routeGeometry,
  routeInfo,
  alternativeRoutes,
  selectedRouteIndex,
  selectRoute,
  restoreTrip,
  refreshChargers
} = useChargers(position, heading, destination, getFreshPosition)

// Un trajet choisi de nouveau doit repartir du GPS actuel, même si la
// destination est identique à celle qui était déjà sélectionnée.
const selectDestinationAndRefresh = place => {
  const previous = destination.value
  selectDestination(place)
  if (previous && previous.lat === place.lat && previous.lng === place.lng) {
    refreshChargers()
  }
}

const {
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
  plannedStops,
  roundTripAnalysis,
  relevantChargers
} = useTripPlanner(filteredChargers, routeGeometry, routeInfo, position)

const { driving, openDriving, closeDriving } = useDrivingMode(position, speed, computed(() => Boolean(routeInfo.value)))
watch(driving, isDriving => { if (isDriving) activeTab.value = 'map' })
const startDriving = () => {
  optionsOpen.value = false
  openDriving()
}

// Stations dont on suit l'occupation : arrêts, secours, borne ouverte sur la carte,
// et le haut de la liste quand elle est affichée.
const LIST_AVAILABILITY_MAX = 15
const inspectedCharger = ref(null)
const watchedStations = computed(() => {
  const stations = [
    ...plannedStops.value.flatMap(stop => [stop, stop.backup]),
    inspectedCharger.value,
    ...(activeTab.value === 'list' ? relevantChargers.value.slice(0, LIST_AVAILABILITY_MAX) : [])
  ].filter(Boolean)
  return [...new Map(stations.map(station => [station.id, station])).values()]
})
const { availability } = useAvailability(watchedStations)

const {
  isOnline,
  savedTrip,
  restoredAt,
  resumeTrip,
  forgetTrip
} = useOfflineTrip({
  destination,
  destinationQuery,
  chargers: rawChargers,
  alternativeRoutes,
  selectedRouteIndex,
  routeGeometry,
  loading,
  error: chargersError,
  restoreTrip
})

// Trajet rouvert automatiquement : dès le premier point GPS, le recalculer si la
// voiture a avancé, ou l'effacer si elle est arrivée.
if (restoredAt.value && isOnline.value) {
  const stop = watch(position, pos => {
    if (!pos) return
    stop()
    const { lat, lng } = destination.value
    const [startLng, startLat] = routeGeometry.value[0]
    if (haversineDistance(pos.lat, pos.lng, lat, lng) < 1000) clearDestination()
    else if (haversineDistance(pos.lat, pos.lng, startLat, startLng) > 1500) refreshChargers()
  })
}

const gpsState = computed(() => {
  if (signalLost.value) return 'weak'
  return isTracking.value ? 'active' : 'off'
})

const gpsLabel = computed(() => ({
  active: 'Suivi GPS actif',
  weak: 'Signal GPS perdu, dernière position conservée',
  off: 'Suivi GPS inactif'
})[gpsState.value])

const listBadge = computed(() => {
  const n = relevantChargers.value.length
  return n > 99 ? '99+' : String(n)
})

provide('position', position)
provide('heading', heading)
provide('speed', speed)
provide('gpsState', gpsState)
provide('gpsLabel', gpsLabel)
provide('chargers', relevantChargers)
provide('loading', loading)
provide('chargersError', chargersError)
provide('searchRadius', searchRadius)
provide('minPower', minPower)
provide('onlyCCS', onlyCCS)
provide('excludeTesla', excludeTesla)
provide('onlyOnRoute', onlyOnRoute)
provide('routeGeometry', routeGeometry)
provide('destination', destination)
provide('autonomy', autonomy)
provide('maxAutonomy', maxAutonomy)
provide('autonomyEstimated', autonomyEstimated)
provide('progressKm', progressKm)
provide('remainingKm', remainingKm)
provide('totalKm', totalKm)
provide('startPercent', startPercent)
provide('arrivalPercent', arrivalPercent)
provide('availability', availability)
provide('inspectedCharger', inspectedCharger)
provide('driving', driving)
provide('hasTrip', computed(() => Boolean(routeInfo.value)))
provide('plannedStops', plannedStops)
provide('winterMode', winterMode)
provide('winterFactor', winterFactor)
provide('reserveKm', reserveKm)
provide('motorwaySpeed', motorwaySpeed)
provide('roundTripMode', roundTripMode)
provide('maxChargeMinutes', maxChargeMinutes)
provide('preferredNavigation', preferredNavigation)
provide('alternativeRoutes', alternativeRoutes)
provide('selectedRouteIndex', selectedRouteIndex)
provide('refreshChargers', refreshChargers)
provide('focusStop', focusStop)
provide('focusOnMap', focusOnMap)
provide('openOptions', openOptions)
provide('signalLost', signalLost)
provide('isOnline', isOnline)
provide('restoredAt', restoredAt)

startTracking()
</script>

<template>
  <div class="app" :class="{ 'is-driving': driving }">
    <header v-show="!driving" class="header">
      <!-- Titre réservé aux lecteurs d'écran : la hauteur est laissée à la carte -->
      <h1 class="sr-only">EV Finder</h1>
      <DestinationSearch
        :destination="destination"
        :destination-query="destinationQuery"
        :suggestions="suggestions"
        :recent-destinations="recentDestinations"
        :access-unverified="Boolean(routeGeometry && relevantChargers.some(c => c.roadAccess === 'unknown'))"
        :is-searching="isSearching"
        :route-info="routeInfo"
        :autonomy="autonomy"
        :max-autonomy="maxAutonomy"
        :autonomy-estimated="autonomyEstimated"
        :remaining-km="remainingKm"
        :usable-range="currentUsableRange"
        :loading="loading"
        :round-trip-mode="roundTripMode"
        :round-trip-analysis="roundTripAnalysis"
        :planned-stops="plannedStops"
        :total-charging-minutes="totalChargingMinutes"
        :max-charge-minutes="maxChargeMinutes"
        :alternative-routes="alternativeRoutes"
        :selected-route-index="selectedRouteIndex"
        :saved-trip="savedTrip"
        @search="searchDestination"
        @select="selectDestinationAndRefresh"
        @clear="clearDestination"
        @clear-history="clearRecentDestinations"
        @remove-history="removeRecentDestination"
        @edit-autonomy="autonomyEditorOpen = true"
        @select-route="selectRoute"
        @resume-trip="resumeTrip"
        @forget-trip="forgetTrip"
      >
        <template #actions>
          <button
            class="icon-btn"
            aria-label="Options"
            :aria-expanded="optionsOpen"
            @click="openOptions"
          >
            <AppIcon name="sliders" />
          </button>
        </template>
      </DestinationSearch>
    </header>

    <main class="content">
      <div v-if="!position && permissionDenied" class="state-panel" role="alert">
        <span class="state-icon"><AppIcon name="pin" :size="28" /></span>
        <h2>Localisation désactivée</h2>
        <p>{{ geoError }}</p>
        <p class="state-hint">
          Autorise la localisation pour ce site dans les réglages du navigateur, puis réessaie.
          Elle sert de point de départ à la recherche et aux itinéraires.
        </p>
        <button class="primary-btn" @click="startTracking">Réessayer</button>
      </div>
      <div v-else-if="!position && geoError" class="state-panel" role="alert" aria-live="assertive">
        <span class="state-icon warn"><AppIcon name="alert" :size="28" /></span>
        <p>{{ geoError }}</p>
        <button class="primary-btn" @click="startTracking">Réessayer</button>
      </div>
      <div v-else-if="!position" class="state-panel" aria-live="polite">
        <div class="spinner" aria-hidden="true" />
        <p>Localisation en cours…</p>
      </div>
      <template v-else>
        <MapView v-show="activeTab === 'map'" />
        <ListView v-show="activeTab === 'list'" />
      </template>
    </main>

    <DrivingView v-if="driving" @close="closeDriving" @edit-autonomy="autonomyEditorOpen = true" />

    <nav v-show="!driving" class="tabs" role="tablist" aria-label="Vue carte ou liste">
      <button
        role="tab"
        :aria-selected="activeTab === 'map'"
        :class="{ active: activeTab === 'map' }"
        @click="activeTab = 'map'"
      >
        <span class="tab-icon"><AppIcon name="map" :size="22" /></span>
        <span>Carte</span>
      </button>
      <button
        role="tab"
        :aria-selected="activeTab === 'list'"
        :class="{ active: activeTab === 'list' }"
        @click="activeTab = 'list'"
      >
        <span class="tab-icon">
          <AppIcon name="list" :size="22" />
          <span v-if="position && relevantChargers.length > 0" class="tab-badge" aria-hidden="true">{{ listBadge }}</span>
        </span>
        <span>Liste</span>
      </button>
    </nav>

    <OptionsMenu v-if="optionsOpen" @close="optionsOpen = false" @drive="startDriving" />

    <AutonomyEditor
      v-if="autonomyEditorOpen"
      :model-value="autonomy"
      :max="maxAutonomy"
      :full="fullKm"
      @update:model-value="setAutonomy"
      @close="autonomyEditorOpen = false"
    />

    <PwaInstallPrompt />
  </div>
</template>

<style>
* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

:root {
  color-scheme: dark;
  /* Vert : réservé aux actions et à la sélection. Bleu (info) : le trajet. */
  --primary: #10b981;
  --primary-dark: #059669;
  --primary-soft: rgba(16, 185, 129, 0.16);
  --on-primary: #03271a;
  --info: #2563eb;
  --info-soft: rgba(59, 130, 246, 0.18);
  --info-text: #9cc2ff;
  --warning: #f59e0b;
  --warning-soft: rgba(245, 158, 11, 0.16);
  --danger: #ef4444;
  --danger-soft: rgba(239, 68, 68, 0.16);
  --danger-text: #fca5a5;
  --bg: #0b1220;
  --bg-card: #131c2e;
  --bg-elevated: #1c273b;
  --text: #f1f5f9;
  --text-muted: #a3b1c6;
  --border: #2a3850;
  --shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
}

/* Lisible en plein soleil : suit l'apparence choisie dans le téléphone */
@media (prefers-color-scheme: light) {
  :root {
    color-scheme: light;
    --primary: #047857;
    --primary-dark: #065f46;
    --primary-soft: rgba(4, 120, 87, 0.12);
    --on-primary: #ffffff;
    --info: #1d4ed8;
    --info-soft: rgba(29, 78, 216, 0.12);
    --info-text: #1d4ed8;
    --warning: #a14408;
    --warning-soft: rgba(161, 68, 8, 0.12);
    --danger: #b91c1c;
    --danger-soft: rgba(185, 28, 28, 0.1);
    --danger-text: #b91c1c;
    --bg: #f3f6fa;
    --bg-card: #ffffff;
    --bg-elevated: #e9eef5;
    --text: #0f172a;
    --text-muted: #4b5a70;
    --border: #cbd5e1;
    --shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
  }
}

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  overflow: hidden;
  -webkit-tap-highlight-color: transparent;
  -webkit-font-smoothing: antialiased;
}

button,
input,
select {
  font: inherit;
  color: inherit;
}

/* a11y : indicateur de focus clavier visible et cohérent */
:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
  border-radius: 4px;
}

button:focus:not(:focus-visible),
a:focus:not(:focus-visible),
input:focus:not(:focus-visible),
select:focus:not(:focus-visible) {
  outline: none;
}

/* a11y : respect des préférences de mouvement réduit */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}

.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  padding-left: env(safe-area-inset-left);
  padding-right: env(safe-area-inset-right);
}

/* Téléphone en paysage : commandes sur le côté, la carte garde la hauteur */
@media (orientation: landscape) and (max-height: 500px) {
  .app {
    display: grid;
    grid-template: 'header tabs' auto 'content tabs' minmax(0, 1fr) / minmax(0, 1fr) 72px;
  }

  .app.is-driving {
    grid-template: 'content driving' minmax(0, 1fr) / minmax(0, 1fr) 360px;
  }

  .app > .header { grid-area: header; }
  .app > .content { grid-area: content; }
  .app > .driving {
    grid-area: driving;
    justify-content: space-between;
    overflow-y: auto;
    padding-top: calc(12px + env(safe-area-inset-top));
  }

  .app > .tabs {
    grid-area: tabs;
    flex-direction: column;
    border-top: none;
    border-left: 1px solid var(--border);
  }
}

.header {
  padding-top: env(safe-area-inset-top);
  background: var(--bg-card);
}

/* Lu par les lecteurs d'écran, invisible à l'écran */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  background: none;
  border: none;
  border-radius: 12px;
  color: var(--text);
  cursor: pointer;
  transition: background 0.2s;
}

.icon-btn:hover:not(:disabled),
.icon-btn:active:not(:disabled) {
  background: var(--bg-elevated);
}

.icon-btn:disabled {
  color: var(--text-muted);
  cursor: default;
}

.content {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  position: relative;
}

.state-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 12px;
  padding: 24px;
  text-align: center;
}

.state-panel h2 {
  font-size: 1.15rem;
  font-weight: 600;
}

.state-panel p {
  max-width: 340px;
  line-height: 1.5;
}

.state-panel .state-hint {
  color: var(--text-muted);
  font-size: 0.9rem;
}

.state-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--primary-soft);
  color: var(--primary);
}

.state-icon.warn {
  background: var(--warning-soft);
  color: var(--warning);
}

.primary-btn {
  min-height: 48px;
  padding: 0 24px;
  background: var(--primary);
  color: var(--on-primary);
  border: none;
  border-radius: 12px;
  font-weight: 600;
  cursor: pointer;
}

.primary-btn:hover {
  background: var(--primary-dark);
}

.spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--border);
  border-top-color: var(--primary);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.tabs {
  display: flex;
  background: var(--bg-card);
  border-top: 1px solid var(--border);
  padding-bottom: env(safe-area-inset-bottom);
}

.tabs button {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 56px;
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  transition: color 0.2s;
}

.tabs button.active {
  color: var(--primary);
}

.tabs button.active::before {
  content: '';
  position: absolute;
  top: 0;
  left: 32%;
  right: 32%;
  height: 3px;
  border-radius: 0 0 3px 3px;
  background: var(--primary);
}

.tab-icon {
  position: relative;
  display: flex;
}

.tab-badge {
  position: absolute;
  top: -6px;
  left: 15px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--text-muted);
  color: var(--bg-card);
  font-size: 0.68rem;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
}
</style>
