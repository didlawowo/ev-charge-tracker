// Tarifs publics SANS abonnement, en €/kWh, affichés seulement quand ni la base
// nationale IRVE ni OpenChargeMap ne donnent de prix. Relevé de décembre 2026 :
// https://www.meilleurecharge.fr/blog/prix-recharge-voiture-electrique
// https://www.meilleurecharge.fr/ (ENGIE Vianeo)
// Ces prix varient selon la station et l'heure : toujours les présenter comme indicatifs.
export const INDICATIVE_PRICES = [
  { match: 'fastned', price: '0,61' },
  { match: 'ionity', price: '0,55 à 0,62' },
  { match: 'electra', price: '0,64' },
  { match: 'atlante', price: '0,36 à 0,54' },
  { match: 'engie', price: '0,60 à 0,69' },
  { match: 'vianeo', price: '0,60 à 0,69' },
  { match: 'totalenergies', price: '0,40 à 0,69' }
]
