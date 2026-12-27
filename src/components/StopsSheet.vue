<script setup>
import { ref, computed, inject } from 'vue'
import AppIcon from './AppIcon.js'
import TripTimeline from './TripTimeline.vue'
import { navigationUrl, navigationLabel, maxCcsPower, availabilityLabel, isFull, priceLabel } from '../utils'

const props = defineProps({
  stops: { type: Array, required: true }
})

const emit = defineEmits(['focus'])

const preferredNavigation = inject('preferredNavigation', ref('apple'))
const availability = inject('availability')
const progressKm = inject('progressKm')
const totalKm = inject('totalKm')
const startPercent = inject('startPercent')
const arrivalPercent = inject('arrivalPercent')

// Replié par défaut : la carte d'abord
const expanded = ref(false)

const nextStop = computed(() => props.stops[0])
const nextFull = computed(() => isFull(availability.value[nextStop.value?.id]))
const summary = computed(() => props.stops.map(stop => stop.town || stop.name).join(', '))

// Glisser la poignée vers le haut ouvre le panneau, vers le bas le replie ; un simple appui bascule.
const SWIPE_PX = 24
let startY = null
let swiped = false
const onPointerDown = (e) => {
  startY = e.clientY
  swiped = false
  // Garder le geste même si le doigt sort de la poignée
  e.currentTarget.setPointerCapture(e.pointerId)
}
const onPointerUp = (e) => {
  if (startY === null) return
  const delta = e.clientY - startY
  startY = null
  if (Math.abs(delta) < SWIPE_PX) return
  swiped = true
  expanded.value = delta < 0
}
// Replier avant de montrer la borne : le panneau ouvert cacherait sa bulle
const onFocus = (stop) => {
  expanded.value = false
  emit('focus', stop)
}
const onToggle = () => {
  // Le navigateur peut émettre un clic à la fin du glissement : ne pas l'annuler
  if (!swiped) expanded.value = !expanded.value
  swiped = false
}
</script>

<template>
  <section class="stops-sheet" aria-label="Arrêts de recharge recommandés">
    <div class="sheet-head">
      <button
        type="button"
        class="sheet-handle"
        :aria-expanded="expanded"
        @pointerdown="onPointerDown"
        @pointerup="onPointerUp"
        @pointercancel="startY = null"
        @click="onToggle"
      >
        <span class="grabber" aria-hidden="true" />
        <AppIcon name="bolt" :size="16" class="sheet-bolt" />
        <span class="sheet-title">
          {{ stops.length }} arrêt{{ stops.length > 1 ? 's' : '' }}<span v-if="!expanded && nextFull" class="sheet-full"> · Complet : {{ nextStop.town || nextStop.name }}</span><span v-else-if="!expanded" class="sheet-summary"> · {{ summary }}</span>
        </span>
        <AppIcon :name="expanded ? 'chevronDown' : 'chevronUp'" :size="20" class="sheet-chevron" />
      </button>
      <a
        v-if="!expanded && nextStop"
        class="next-nav"
        :href="navigationUrl(preferredNavigation, nextStop)"
        target="_blank"
        rel="noopener"
        :aria-label="`Y aller : itinéraire ${navigationLabel(preferredNavigation)} vers ${nextStop.name}`"
      >
        <AppIcon name="navigation" :size="16" />
        Y aller
      </a>
    </div>

    <TripTimeline
      v-show="expanded"
      :stops="stops"
      :start-percent="startPercent"
      :arrival-percent="arrivalPercent"
      :start-km="progressKm"
      :total-km="totalKm"
    />

    <ol v-show="expanded" class="stops-list">
      <li
        v-for="stop in stops"
        :key="stop.id"
        class="stop-item"
        :class="{ unreachable: stop.unreachable }"
      >
        <button
          type="button"
          class="stop-main"
          :aria-label="`Voir ${stop.name} sur la carte`"
          @click="onFocus(stop)"
        >
          <span class="stop-number">{{ stop.stopNumber }}</span>
          <span class="stop-info">
            <strong>{{ stop.name }}</strong>
            <span class="stop-details">
              Km {{ Math.round(stop.distanceFromStart) }}<template v-if="maxCcsPower(stop)"> · {{ maxCcsPower(stop) }} kW</template> · {{ stop.operator }}<template v-if="!stop.unreachable && stop.chargeMinutes"> · ≈ {{ stop.chargeMinutes }} min</template>
            </span>
            <span class="stop-status" :class="{ full: isFull(availability[stop.id]) }">
              {{ [availabilityLabel(availability[stop.id], stop), priceLabel(availability[stop.id], stop)].filter(Boolean).join(' · ') || 'Disponibilité et prix inconnus' }}
            </span>
            <span v-if="stop.unreachable" class="stop-warning">Trajet non réalisable avec cette limite de recharge</span>
          </span>
        </button>
        <a
          class="stop-nav"
          :href="navigationUrl(preferredNavigation, stop)"
          target="_blank"
          rel="noopener"
          :aria-label="`Itinéraire ${navigationLabel(preferredNavigation)} vers ${stop.name}`"
        >
          <AppIcon name="navigation" :size="20" />
        </a>
        <a
          v-if="stop.backup"
          class="stop-backup"
          :href="navigationUrl(preferredNavigation, stop.backup)"
          target="_blank"
          rel="noopener"
          :aria-label="`Borne de secours : itinéraire ${navigationLabel(preferredNavigation)} vers ${stop.backup.name}`"
        >
          <strong>Secours</strong>
          <span>km {{ Math.round(stop.backup.distanceFromStart) }} · {{ stop.backup.name }}</span>
          <span class="backup-status">{{ availabilityLabel(availability[stop.backup.id], stop.backup) }}</span>
        </a>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.stops-sheet {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-bottom: none;
  border-radius: 18px 18px 0 0;
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.35);
}

.sheet-head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-right: 12px;
}

.sheet-handle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 60px;
  padding: 14px 0 6px 16px;
  /* Le glissement vertical pilote le panneau, pas le défilement de la page */
  touch-action: none;
  background: none;
  border: none;
  color: var(--text);
  cursor: pointer;
}

.grabber {
  position: absolute;
  top: 6px;
  left: 50%;
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: var(--border);
  transform: translateX(-50%);
}

.sheet-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.95rem;
  font-weight: 600;
  text-align: left;
}

.sheet-summary {
  color: var(--text-muted);
  font-weight: 500;
}

.sheet-bolt {
  flex-shrink: 0;
  color: var(--primary);
}

.next-nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  margin-top: 8px;
  padding: 0 14px;
  border-radius: 12px;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 0.85rem;
  font-weight: 700;
  text-decoration: none;
}

.sheet-chevron {
  flex-shrink: 0;
  color: var(--text-muted);
}

.stops-list {
  list-style: none;
  max-height: min(240px, 30vh);
  overflow-y: auto;
  padding: 0 8px 8px;
}

.stop-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 4px;
}

.stop-item + .stop-item {
  border-top: 1px solid var(--border);
}

.stop-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 60px;
  padding: 8px;
  background: none;
  border: none;
  border-radius: 12px;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.stop-main:active {
  background: var(--bg-elevated);
}

.stop-number {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: var(--info);
  color: #fff;
  font-size: 0.85rem;
  font-weight: 700;
}

.unreachable .stop-number {
  background: var(--warning);
  color: var(--bg-card);
}

.stop-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stop-info strong {
  font-size: 0.9rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stop-details,
.stop-status {
  font-size: 0.78rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stop-status {
  white-space: normal;
}

.stop-status.full,
.sheet-full {
  color: var(--warning);
}

.stop-backup {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  padding: 0 8px 4px 50px;
  color: var(--text-muted);
  font-size: 0.78rem;
  text-decoration: none;
  white-space: nowrap;
}

.stop-backup strong {
  color: var(--primary);
}

.stop-backup span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.stop-backup .backup-status {
  flex-shrink: 0;
  margin-left: auto;
}

.stop-warning {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--warning);
}

.stop-nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--primary-soft);
  color: var(--primary);
}
</style>
