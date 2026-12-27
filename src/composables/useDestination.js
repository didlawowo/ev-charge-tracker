import { ref, onUnmounted } from 'vue'
import { useRecentDestinations } from './useRecentDestinations'

// Photon API - optimisé pour l'autocomplete (basé sur OSM)
const PHOTON_API = 'https://photon.komoot.io/api'
// Géocodage de l'IGN, sans clé
const GEOPLATEFORME_API = 'https://data.geopf.fr/geocodage/search'

export function useDestination() {
  const destination = ref(null)
  const destinationQuery = ref('')
  const suggestions = ref([])
  const isSearching = ref(false)
  const { recentDestinations, rememberDestination, clearRecentDestinations, removeRecentDestination } = useRecentDestinations()

  const formatPlaceName = (props) => {
    const parts = []

    // Nom principal (ville ou lieu)
    if (props.name) {
      parts.push(props.name)
    }

    // Département/région pour différencier les homonymes
    if (props.county) {
      parts.push(props.county)
    } else if (props.state) {
      parts.push(props.state)
    }

    return parts.join(', ')
  }

  const deduplicateSuggestions = (items) => {
    const seen = new Map()

    return items.filter(item => {
      // Clé de déduplication basée sur le nom formaté
      const key = item.name.toLowerCase()

      if (seen.has(key)) {
        return false
      }

      seen.set(key, true)
      return true
    })
  }

  const searchPhoton = async (query, signal) => {
    const params = new URLSearchParams({
      q: query,
      lang: 'fr',
      limit: 10,
      lat: 46.6, // Centre de la France pour biais géographique
      lon: 2.5,
      bbox: '-5.5,41.3,9.6,51.1' // Bounding box France
    })
    const response = await fetch(`${PHOTON_API}?${params}`, { signal })
    if (!response.ok) throw new Error('Erreur de recherche')
    const data = await response.json()

    // Filtrer pour ne garder que les lieux en France et formater
    return data.features
      .filter(f => f.properties.country === 'France')
      .map(f => ({
        id: f.properties.osm_id,
        name: formatPlaceName(f.properties),
        fullName: f.properties.name,
        lat: f.geometry.coordinates[1],
        lng: f.geometry.coordinates[0],
        type: f.properties.osm_value
      }))
  }

  // Secours si Photon est en panne ou refuse le domaine (aperçus Netlify)
  const searchGeoplateforme = async (query, signal) => {
    const params = new URLSearchParams({ q: query, index: 'address,poi', limit: 10 })
    const response = await fetch(`${GEOPLATEFORME_API}?${params}`, { signal })
    if (!response.ok) throw new Error('Erreur de recherche')
    const data = await response.json()
    return data.features.map(({ properties, geometry }) => {
      // Adresse : textes simples. Lieu (poi) : tableaux.
      const name = properties.label || [properties.name].flat()[0]
      const county = properties.context?.split(', ')[1] || [properties.city].flat()[0]
      return {
        id: properties.id || `${geometry.coordinates}`,
        name: formatPlaceName({ name, county }),
        fullName: name,
        lat: geometry.coordinates[1],
        lng: geometry.coordinates[0],
        type: properties.type || properties._type
      }
    })
  }

  let currentController = null

  const searchDestination = async (query) => {
    // Invalider aussi les anciennes réponses lorsque le champ est vidé.
    if (currentController) {
      currentController.abort()
      currentController = null
    }
    if (!query || query.length < 2) {
      suggestions.value = []
      isSearching.value = false
      return
    }

    // Annule la requête précédente pour éviter les race conditions
    currentController = new AbortController()
    const controller = currentController

    isSearching.value = true

    try {
      const frenchPlaces = await searchPhoton(query, controller.signal).catch(error => {
        if (error.name === 'AbortError') throw error
        return searchGeoplateforme(query, controller.signal)
      })

      // Éviter qu'une ancienne recherche écrase une sélection récente.
      if (currentController !== controller) return
      // Dédupliquer et limiter à 5 résultats
      suggestions.value = deduplicateSuggestions(frenchPlaces).slice(0, 5)
    } catch (e) {
      if (e.name === 'AbortError') return
      if (currentController !== controller) return
      console.error('Erreur recherche destination:', e)
      suggestions.value = []
    } finally {
      // N'éteindre le spinner que si cette requête est la dernière
      if (currentController === controller) {
        isSearching.value = false
        currentController = null
      }
    }
  }

  onUnmounted(() => {
    if (currentController) currentController.abort()
  })

  const selectDestination = (place) => {
    if (currentController) {
      currentController.abort()
      currentController = null
    }
    isSearching.value = false
    rememberDestination(place)
    destination.value = {
      lat: place.lat,
      lng: place.lng,
      name: place.name
    }
    destinationQuery.value = place.fullName || place.name.split(',')[0]
    suggestions.value = []
  }

  const clearDestination = () => {
    if (currentController) {
      currentController.abort()
      currentController = null
    }
    isSearching.value = false
    destination.value = null
    destinationQuery.value = ''
    suggestions.value = []
  }

  return {
    destination,
    destinationQuery,
    suggestions,
    isSearching,
    searchDestination,
    selectDestination,
    clearDestination,
    recentDestinations,
    rememberDestination,
    clearRecentDestinations,
    removeRecentDestination
  }
}
