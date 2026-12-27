import { test, expect } from '@playwright/test'
import { matchPoints, summarize } from '../../src/composables/useAvailability.js'
import { selectPoints } from '../../netlify/functions/irve.js'
import { availabilityLabel, isFull, priceLabel } from '../../src/utils.js'

// page.route ne voit pas les requêtes qui passent par le service worker
test.use({ serviceWorkers: 'block', viewport: { width: 395, height: 658 } })

const HOUR = 60 * 60 * 1000
const SUMMER = new Date('2026-07-15T12:00:00Z')
const point = (id, lat, lng, extra = {}) => ({
  id_pdc_itinerance: id, nom_enseigne: 'Fastned Aire de Test', nom_operateur: 'Fastned France',
  puissance_nominale: 300, prise_type_combo_ccs: true, tarification: null, gratuit: null,
  consolidated_latitude: lat, consolidated_longitude: lng, ...extra
})

test.describe('Rapprochement avec la base nationale IRVE', () => {
  const charger = { id: 1, name: 'Fastned - Aire de Test', operator: 'Fastned', lat: 47, lng: 6 }

  test('ne garde que les points rapides CCS du même opérateur, au même endroit', () => {
    const rows = [
      point('A', 47, 6),
      point('B', 47, 6, { prise_type_combo_ccs: false }),
      point('C', 47, 6, { puissance_nominale: 22 }),
      point('D', 47, 6, { nom_enseigne: 'IONITY GMBH', nom_operateur: 'IONITY' }),
      point('E', 47.02, 6),
      point('F', 47.002, 6) // même opérateur, aire d'en face à 220 m
    ]
    expect(matchPoints(charger, rows).map(row => row.id_pdc_itinerance)).toEqual(['A'])
  })

  test('compte la ligne la plus récente de chaque point et détecte une station pleine', () => {
    const now = Date.parse('2026-12-27T09:00:00Z')
    const row = (id, occupation, time, etat = 'en_service') => ({
      id_pdc_itinerance: id, occupation_pdc: occupation, etat_pdc: etat, horodatage: `2026-12-27 ${time}+00:00`
    })
    const full = summarize(['A', 'B'], [row('A', 'libre', '07:00:00'), row('A', 'occupe', '08:50:00'), row('B', 'reserve', '08:30:00')], now)
    expect(full).toMatchObject({ total: 2, free: 0, busy: 2, unknown: 0 })
    expect(isFull(full)).toBe(true)
    // Un point sans information interdit d'affirmer que la station est pleine
    expect(isFull(summarize(['A', 'B'], [row('A', 'occupe', '08:50:00')], now))).toBe(false)
    // Station muette depuis plus de 12 h : état inconnu
    expect(summarize(['A'], [row('A', 'libre', '07:00:00')], now + 48 * HOUR)).toMatchObject({ free: 0, unknown: 1 })
  })

  test('extrait du flux national les seuls points demandés', () => {
    const csv = 'id_pdc_itinerance,etat_pdc,occupation_pdc,horodatage,etat_prise_type_2\r\n' +
      'A,en_service,occupe,2026-12-27 10:15:01+00:00,\r\nAB,en_service,libre,2026-12-27 10:00:00+00:00,\r\n'
    expect(selectPoints(csv, ['A'])).toEqual([
      { id_pdc_itinerance: 'A', etat_pdc: 'en_service', occupation_pdc: 'occupe', horodatage: '2026-12-27 10:15:01+00:00' }
    ])
    expect(() => selectPoints('autre,colonnes\n', ['A'])).toThrow()
  })

  test('affiche le nombre de points et le meilleur prix connu', () => {
    expect(availabilityLabel(null, { numberOfPoints: 8 })).toBe('8 points')
    expect(availabilityLabel(null, {})).toBe('')
    expect(priceLabel({ price: '0.69€ / kwh' }, charger)).toBe('0.69€ / kwh')
    expect(priceLabel(null, charger)).toContain('indicatif')
    expect(priceLabel(null, { operator: 'Inconnu' })).toBe('')
  })
})

test.describe('En route', () => {
  // Trajet plein nord de 322 km, un point GPS tous les 1,1 km
  const seed = async (page, autonomy, now = SUMMER) => {
    await page.clock.setFixedTime(now)
    await page.route(/tabular-api\.data\.gouv\.fr|netlify\/functions\/irve/, async route => {
      const url = new URL(route.request().url())
      const ids = url.searchParams.get('ids')
      const lat = Number(url.searchParams.get('consolidated_latitude__greater')) + 0.005
      // Borne A : pleine. Borne de secours : un point libre sur deux.
      const data = ids
        ? ids.split(',').map(id => ({
          id_pdc_itinerance: id, etat_pdc: 'en_service',
          occupation_pdc: id === 'S2' ? 'libre' : 'occupe', horodatage: '2026-07-15 11:55:00+00:00'
        }))
        : (lat > 46.8 ? ['A1', 'A2'] : ['S1', 'S2']).map(id => point(id, lat, 2.3522))
      await route.fulfill({ json: { data }, headers: { 'access-control-allow-origin': '*' } })
    })
    await page.addInitScript(([now, km]) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      const charger = (id, name, lat) => ({
        id, name, operator: 'Fastned', roadAccess: 'routable', lat, lng: 2.3522, distance: 0,
        isOperational: true, numberOfPoints: 2, connections: [{ type: 'CCS', typeId: 33, power: 300 }]
      })
      localStorage.setItem('ev-finder:autonomy', String(km))
      localStorage.setItem('ev-finder:last-trip', JSON.stringify({
        version: 1, savedAt: now, selectedRouteIndex: 0,
        destination: { lat: 48.9, lng: 2.3522, name: 'Arrivée' }, destinationQuery: 'Arrivée',
        routes: [{ id: 0, distance: 322000, duration: 14400, coordinates: Array.from({ length: 291 }, (_, i) => [2.3522, 46 + i * 0.01]) }],
        chargers: [charger(1, 'Fastned Aire Secours', 46.7), charger(2, 'Fastned Aire A', 46.85), charger(3, 'Fastned Aire C', 48.2)]
      }))
    }, [now.getTime(), autonomy])
    // GPS simulé : Playwright ne sait pas fournir de vitesse
    await page.addInitScript(() => {
      let send
      window.gps = (latitude, seconds, speed = null) => send({
        coords: { latitude, longitude: 2.3522, accuracy: 5, speed, heading: null }, timestamp: Date.now() + seconds * 1000
      })
      navigator.geolocation.watchPosition = ok => {
        send = ok
        setTimeout(() => window.gps(46, 0), 50)
        return 1
      }
    })
    await page.goto('/')
    await expect(page.locator('.route-summary')).toBeVisible()
  }

  // Un point à la fois, comme un vrai GPS
  const drive = async (page, fixes) => {
    for (const fix of fixes) await page.evaluate(args => window.gps(...args), fix)
  }

  test("déduit les km parcourus de l'autonomie et la garde après fermeture", async ({ page }) => {
    await seed(page, 120)
    // 11,1 km en 6 min 40, un point par km
    await drive(page, Array.from({ length: 10 }, (_, i) => [46 + (i + 1) * 0.01, (i + 1) * 40, 28]))
    await expect(page.locator('.driving-range')).toContainText('≈ 109 km')

    await page.reload()
    await expect(page.locator('.autonomy-number')).toHaveText('109')
  })

  test("ignore la marche et les sauts du GPS", async ({ page }) => {
    await seed(page, 120)
    await drive(page, [[46.5, 5]]) // 55 km en 5 s
    await drive(page, Array.from({ length: 10 }, (_, i) => [46 + (i + 1) * 0.0015, (i + 1) * 160, 1])) // 1,7 km à 1 m/s
    await expect(page.locator('.autonomy-number')).toHaveText('120')
    await expect(page.locator('.autonomy-field')).not.toContainText('≈')
  })

  test('ouvre le mode conduite en roulant et propose la borne de secours si la station est pleine', async ({ page }) => {
    await seed(page, 120)
    await expect(page.locator('.sheet-full')).toContainText('Complet : Fastned Aire A')
    await drive(page, [[46.01, 40, 28], [46.02, 80, 28]])

    const driving = page.locator('.driving')
    await expect(driving).toBeVisible()
    await expect(page.locator('.header')).toBeHidden()
    await expect(driving.locator('.driving-name')).toHaveText('Fastned Aire A')
    await expect(driving.locator('.driving-status')).toContainText('Complet, 2 points')
    await expect(driving.locator('.driving-backup.highlighted')).toContainText('1 libre sur 2')

    // Fermé à la main : il ne se rouvre pas tant que la voiture roule
    await page.getByRole('button', { name: 'Quitter le mode conduite' }).click()
    await drive(page, [[46.03, 120, 28], [46.04, 160, 28]])
    await expect(driving).toHaveCount(0)
    await expect(page.locator('.header')).toBeVisible()
  })

  test('montre la batterie à chaque étape et les points de chaque arrêt', async ({ page }) => {
    await seed(page, 120)
    await page.locator('.sheet-handle').click()
    await expect(page.locator('.timeline')).toContainText('Départ')
    await expect(page.locator('.timeline')).toContainText('Arrivée')
    await expect(page.locator('.stop-item').first()).toContainText('Complet, 2 points')
    await expect(page.locator('.stop-backup').first()).toContainText('Fastned Aire Secours')
  })

  test('trouve une destination quand Photon est indisponible', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 47, longitude: 5 })
    await page.route('**/photon.komoot.io/**', route => route.abort())
    await page.route('**/data.geopf.fr/**', route => route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { features: [
        { properties: { id: '01252', label: 'Mogneneins', context: '01, Ain, Auvergne-Rhône-Alpes' }, geometry: { coordinates: [4.81, 46.14] } },
        { properties: { name: ['Gare de Lyon'], city: ['Paris'], _type: 'poi' }, geometry: { coordinates: [2.37, 48.84] } }
      ] }
    }))
    await page.goto('/')
    await page.locator('.search-input').fill('Mogneneins')
    await expect(page.locator('.suggestion-item')).toHaveCount(2)
    await expect(page.locator('.suggestion-item').first()).toContainText('Ain')
  })

  test('cherche les bornes autour de soi même si le GPS envoie un point par seconde', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.geolocation.watchPosition = ok => {
        const send = () => ok({ coords: { latitude: 47, longitude: 5, accuracy: 5, speed: null, heading: null }, timestamp: Date.now() })
        send()
        return setInterval(send, 500)
      }
    })
    await page.goto('/')
    // Avec ou sans clé API, la recherche doit aboutir : bornes, aucune borne ou erreur
    await expect(page.locator('.map-container')).toBeVisible()
    await expect(page.locator('.map-status')).not.toContainText('Recherche des bornes', { timeout: 6000 })
  })

  test("ne propose pas de recharge en hiver si les km affichés par la voiture suffisent", async ({ page }) => {
    // 350 km affichés, 322 km de route : 28 km de marge, au-dessus de la réserve de 20 km
    await seed(page, 350, new Date('2026-12-27T12:00:00Z'))
    await expect(page.locator('.trip-badge')).toHaveText('Sans recharge, 28 km de marge')
    await expect(page.locator('.stops-sheet')).toHaveCount(0)
    await expect(page.locator('.map-status')).not.toContainText('Aucune borne')

    // La réserve compte : à 30 km, un arrêt devient nécessaire
    await page.getByRole('button', { name: 'Options' }).click()
    await page.getByRole('combobox', { name: "Réserve à l'arrivée" }).selectOption('30')
    await page.getByRole('button', { name: 'Fermer' }).click()
    await expect(page.locator('.stops-sheet')).toBeVisible()
  })

  test("la vitesse réduit l'autonomie après recharge, pas celle affichée par la voiture", async ({ page }) => {
    await seed(page, 120)
    await page.locator('.sheet-handle').click()
    const minutes = async () => Number((await page.locator('.charge-time-hint').textContent()).match(/≈ (\d+) min/)[1])
    const at110 = await minutes()
    await page.getByRole('button', { name: 'Options' }).click()
    await page.getByRole('combobox', { name: 'Vitesse sur autoroute' }).selectOption('130')
    await page.getByRole('button', { name: 'Fermer' }).click()
    expect(await minutes()).toBeGreaterThan(at110)
    await expect(page.locator('.autonomy-number')).toHaveText('120')
  })

  test('mémorise les filtres', async ({ page }) => {
    await seed(page, 120)
    await page.getByRole('button', { name: 'Options' }).click()
    await page.locator('.filters select').first().selectOption('150')
    await page.reload()
    await page.getByRole('button', { name: 'Options' }).click()
    await expect(page.locator('.filters select').first()).toHaveValue('150')
  })
})
