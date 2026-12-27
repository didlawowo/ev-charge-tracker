<script setup>
import { computed, inject } from 'vue'
import AppIcon from './AppIcon.js'
import { navigationUrl, availabilityLabel, isFull, priceLabel } from '../utils'

const emit = defineEmits(['close', 'edit-autonomy'])

const plannedStops = inject('plannedStops')
const progressKm = inject('progressKm')
const remainingKm = inject('remainingKm')
const arrivalPercent = inject('arrivalPercent')
const autonomy = inject('autonomy')
const autonomyEstimated = inject('autonomyEstimated')
const availability = inject('availability')
const destination = inject('destination')
const preferredNavigation = inject('preferredNavigation')

const stop = computed(() => plannedStops.value[0] || null)
const target = computed(() => stop.value || destination.value)
const kmLeft = computed(() => stop.value
  ? Math.max(0, stop.value.distanceFromStart - progressKm.value)
  : remainingKm.value)
const kmText = computed(() => kmLeft.value < 10 ? kmLeft.value.toFixed(1).replace('.', ',') : Math.round(kmLeft.value))
const percent = computed(() => stop.value ? stop.value.arrivalPercent : arrivalPercent.value)
const status = computed(() => stop.value ? availability.value[stop.value.id] : null)
const full = computed(() => isFull(status.value))
const atStop = computed(() => stop.value && kmLeft.value < 0.5)

const backup = computed(() => stop.value?.backup || null)
const backupKm = computed(() => Math.round(Math.max(0, backup.value.distanceFromStart - progressKm.value)))
</script>

<template>
  <section class="driving" aria-label="Mode conduite">
    <div class="driving-top">
      <button type="button" class="driving-range" @click="emit('edit-autonomy')">
        <AppIcon name="battery" :size="20" />
        {{ autonomyEstimated ? '≈ ' : '' }}{{ autonomy }} km
      </button>
      <button type="button" class="driving-close" aria-label="Quitter le mode conduite" @click="emit('close')">
        <AppIcon name="x" :size="24" />
      </button>
    </div>

    <div class="driving-main">
      <p class="driving-label">{{ stop ? 'Prochain arrêt' : 'Destination' }}</p>
      <h2 class="driving-name">{{ target?.name }}</h2>
      <p class="driving-figures">
        <strong>{{ kmText }} km</strong>
        <span v-if="stop?.unreachable" class="warn">Hors de portée</span>
        <span v-else-if="percent !== null">≈ {{ percent }} % à l'arrivée</span>
      </p>
      <p v-if="stop" class="driving-status">
        <span :class="{ warn: full }">{{ availabilityLabel(status, stop) || 'Disponibilité inconnue' }}</span>
        <span v-if="priceLabel(status, stop)"> · {{ priceLabel(status, stop) }}</span>
      </p>
    </div>

    <div class="driving-actions">
      <button v-if="atStop" type="button" class="driving-go" @click="emit('edit-autonomy')">
        Recharge faite : mettre à jour
      </button>
      <a
        v-else-if="target"
        class="driving-go"
        :class="{ secondary: full && backup }"
        :href="navigationUrl(preferredNavigation, target)"
        target="_blank"
        rel="noopener"
      >
        <AppIcon name="navigation" :size="24" />
        Y aller
      </a>
      <a
        v-if="backup"
        class="driving-backup"
        :class="{ highlighted: full }"
        :href="navigationUrl(preferredNavigation, backup)"
        target="_blank"
        rel="noopener"
      >
        <strong>Secours à {{ backupKm }} km</strong>
        <span>{{ backup.name }}</span>
        <span>{{ availabilityLabel(availability[backup.id], backup) || 'Disponibilité inconnue' }}</span>
      </a>
    </div>
  </section>
</template>

<style scoped>
.driving {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 16px calc(16px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--border);
  background: var(--bg-card);
}

.driving-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.driving-range,
.driving-close {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 52px;
  min-height: 52px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--bg);
  color: var(--text);
  font-size: 1.1rem;
  font-weight: 700;
  cursor: pointer;
}

.driving-range {
  padding: 0 16px;
}

.driving-label {
  color: var(--text-muted);
  font-size: 0.9rem;
}

.driving-name {
  overflow: hidden;
  font-size: 1.25rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.driving-figures {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 14px;
  font-size: 1.2rem;
  font-weight: 600;
}

.driving-figures strong {
  font-size: 2.6rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
}

.driving-status {
  font-size: 1.05rem;
  font-weight: 600;
}

.warn {
  color: var(--warning);
}

.driving-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.driving-go {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 68px;
  border: 1px solid var(--primary);
  border-radius: 18px;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 1.35rem;
  font-weight: 800;
  text-decoration: none;
  cursor: pointer;
}

.driving-backup {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 68px;
  padding: 8px 16px;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: var(--bg-elevated);
  color: var(--text);
  text-decoration: none;
}

.driving-backup span {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 0.9rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Arrêt complet : l'action mise en avant devient la borne de secours */
.driving-go.secondary {
  background: var(--bg-elevated);
  border-color: var(--border);
  color: var(--text);
}

.driving-backup.highlighted {
  border-color: var(--primary);
  background: var(--primary-soft);
}
</style>
