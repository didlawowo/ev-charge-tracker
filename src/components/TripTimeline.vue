<script setup>
import { computed } from 'vue'

const props = defineProps({
  stops: { type: Array, required: true },
  startPercent: { type: Number, required: true },
  arrivalPercent: { type: Number, default: null },
  startKm: { type: Number, default: 0 },
  totalKm: { type: Number, required: true }
})

// Chaque étape : la distance depuis la précédente règle la longueur du trait
const steps = computed(() => {
  let previous = props.startKm
  const leg = (km) => {
    const length = Math.max(0, Math.round(km - previous))
    previous = km
    return length
  }
  return [
    { key: 'start', name: 'Départ', battery: `${props.startPercent} %`, leg: null },
    ...props.stops.map(stop => ({
      key: stop.id,
      number: stop.stopNumber,
      name: stop.town || stop.name,
      battery: stop.unreachable ? 'Hors de portée' : `${stop.arrivalPercent} → ${stop.departurePercent} %`,
      warn: stop.unreachable,
      leg: leg(stop.distanceFromStart)
    })),
    {
      key: 'end',
      name: 'Arrivée',
      battery: props.arrivalPercent === null ? '?' : `${props.arrivalPercent} %`,
      warn: props.arrivalPercent === null,
      leg: leg(props.totalKm)
    }
  ]
})
</script>

<template>
  <ol class="timeline" aria-label="Batterie estimée à chaque étape">
    <template v-for="step in steps" :key="step.key">
      <li v-if="step.leg !== null" class="leg" :style="{ flexGrow: Math.max(step.leg, 1) }">
        <span>{{ step.leg }} km</span>
      </li>
      <li class="step" :class="{ warn: step.warn }">
        <span class="step-name">{{ step.name }}</span>
        <span class="step-dot">{{ step.number }}</span>
        <span class="step-battery">{{ step.battery }}</span>
      </li>
    </template>
  </ol>
</template>

<style scoped>
.timeline {
  display: flex;
  align-items: center;
  padding: 4px 16px 10px;
  overflow-x: auto;
  list-style: none;
  scrollbar-width: none;
}

.step {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  font-size: 0.72rem;
}

.step-name {
  max-width: 84px;
  overflow: hidden;
  color: var(--text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.step-dot {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--info);
  color: #fff;
  font-size: 0.7rem;
  font-weight: 700;
}

.step-battery {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.step.warn .step-dot {
  background: var(--warning);
}

.step.warn .step-battery {
  color: var(--warning);
}

.leg {
  position: relative;
  min-width: 44px;
  height: 3px;
  margin: 0 3px;
  border-radius: 2px;
  background: var(--info);
}

.leg span {
  position: absolute;
  bottom: 5px;
  left: 0;
  right: 0;
  color: var(--text-muted);
  font-size: 0.68rem;
  text-align: center;
  white-space: nowrap;
}
</style>
