// Occupation en direct des points de recharge, filtrée pour le téléphone.
// Le flux national pèse environ 10 Mo : cette fonction le lit et ne renvoie que les points
// demandés. L'API tabulaire de data.gouv.fr ne convient pas : c'est une copie faite la nuit.
const FEED = 'https://proxy.transport.data.gouv.fr/resource/consolidation-nationale-irve-dynamique'
const CACHE_MS = 60 * 1000
const MAX_IDS = 200
const COLUMNS = ['id_pdc_itinerance', 'etat_pdc', 'occupation_pdc', 'horodatage']

let cache = null // { at, text } : réutilisé tant que l'instance reste active

const readFeed = async () => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.text
  const response = await fetch(FEED, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`Flux IRVE : ${response.status}`)
  cache = { at: Date.now(), text: await response.text() }
  return cache.text
}

/** Lignes du CSV correspondant aux identifiants demandés. */
export function selectPoints(csv, ids) {
  const lines = csv.split('\n')
  const header = lines[0].trim().split(',')
  const indexes = COLUMNS.map(column => header.indexOf(column))
  if (indexes.includes(-1)) throw new Error('Colonnes IRVE inattendues')
  const wanted = new Set(ids)
  const rows = []
  for (const line of lines.slice(1)) {
    // L'identifiant est la première colonne : éviter de découper les 140 000 lignes
    if (indexes[0] === 0 && !wanted.has(line.slice(0, line.indexOf(',')))) continue
    const cells = line.trim().split(',')
    if (!wanted.has(cells[indexes[0]])) continue
    rows.push(Object.fromEntries(COLUMNS.map((column, i) => [column, cells[indexes[i]]])))
  }
  return rows
}

export default async (request) => {
  const ids = (new URL(request.url).searchParams.get('ids') || '').split(',').filter(Boolean)
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every(id => /^[A-Za-z0-9*_-]{1,64}$/.test(id))) {
    return Response.json({ error: 'Identifiants invalides' }, { status: 400 })
  }
  try {
    return Response.json({ data: selectPoints(await readFeed(), ids) }, {
      headers: { 'cache-control': 'public, max-age=30' }
    })
  } catch (error) {
    console.error(error)
    return Response.json({ error: 'Flux IRVE indisponible' }, { status: 502 })
  }
}
