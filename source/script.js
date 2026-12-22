/* global L, turf, fieldProperties, setAnswer, getPluginParameter, getMetaData, setMetaData, goToNextField, setGestureControl */

// =============================================================================
// GEOFENCE FIELD PLUGIN
// =============================================================================

// --- Disable iframeResizer auto-resize as early as possible ---
// (prevents Leaflet's inflated scrollHeight from blowing up the iframe)
if (window.parentIFrame && typeof window.parentIFrame.autoResize === 'function') {
  window.parentIFrame.autoResize(false)
}

// No platform branching: the plug-in behaves identically on web forms, Android
// Collect and iOS Collect. If that ever changes, branch on the host's document
// classes (web-collect / android-collect / ios-collect) rather than the user agent.

// --- Parameter parsing ---

var VALID_MODES = ['strict', 'warning', 'info']

// Leaflet itself has no global zoom bounds; these are the range our tile layers
// actually serve (both declare maxZoom: 19).
var MIN_ZOOM = 0
var MAX_ZOOM = 19

// Match the entire decimal, including optional sign and exponent. Comparisons
// below must not accept a numeric prefix or Number's special values.
var DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
var invalidNumericParam = null

function parseDecimal (raw) {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null
  var text = String(raw).trim()
  if (!DECIMAL_NUMBER.test(text)) return null
  var value = Number(text)
  return isFinite(value) ? value : null
}

function isValidPosition (lat, lon) {
  return typeof lat === 'number' && isFinite(lat) && lat >= -90 && lat <= 90 &&
    typeof lon === 'number' && isFinite(lon) && lon >= -180 && lon <= 180
}

function parseNonNegativeVerdictParam (key, fallback) {
  var raw = getPluginParameter(key)
  if (raw == null || raw === '') return fallback
  var value = parseDecimal(raw)
  if (value == null || value < 0) {
    if (!invalidNumericParam) invalidNumericParam = key
    return fallback
  }
  return value
}

// Map presentation is recoverable. Default malformed values and clamp usable
// numbers while keeping invalid input visible in the designer's console.
function displayParamFallback (key, fallback) {
  console.warn('geofence: invalid ' + key + ' — ' + (fallback == null ? 'using the default.' : 'using ' + fallback + '.'))
  return fallback
}

function parseDisplayNumber (key, raw, min, max, integer, fallback) {
  if (raw == null || raw === '') return fallback
  var value = parseDecimal(raw)
  if (value == null) return displayParamFallback(key, fallback)
  var bounded = Math.max(min, Math.min(max, value))
  if (integer) bounded = Math.floor(bounded)
  if (bounded !== value) console.warn('geofence: ' + key + ' ' + value + ' adjusted to ' + bounded + '.')
  return bounded
}

function parseTimeout (key, fallback) {
  var raw = getPluginParameter(key)
  if (raw == null || raw === '') return fallback
  var value = parseDecimal(raw)
  return value != null && value >= 0 ? value : displayParamFallback(key, fallback)
}

// An unrecognised mode must fail CLOSED. Falling through to 'info' meant a typo
// like 'Strict' silently disabled accuracy gating and looked like it was working.
function parseMode () {
  var raw = getPluginParameter('mode')
  if (raw == null || raw === '') return 'strict'
  if (VALID_MODES.indexOf(raw) >= 0) return raw
  console.warn('geofence: unrecognised mode "' + raw + '" — falling back to strict. ' +
    'Valid values: ' + VALID_MODES.join(', ') + '.')
  return 'strict'
}

// `tile_url` and `zoom_level` are the 1.8.x names and stay as aliases of
// `online_url` and `zoom`. When both are given the newer name wins, and the
// form is told: two values for one setting is a form-design slip worth surfacing.
function aliasParam (newKey, oldKey) {
  var a = getPluginParameter(newKey)
  var b = getPluginParameter(oldKey)
  var hasA = a != null && a !== ''
  var hasB = b != null && b !== ''
  if (hasA && hasB) {
    console.warn('geofence: both ' + newKey + ' and ' + oldKey + ' were given — using ' + newKey + '.')
  }
  return hasA ? a : (hasB ? b : undefined)
}

function parseZoomLevel () {
  var primary = getPluginParameter('zoom')
  var key = primary == null || primary === '' ? 'zoom_level' : 'zoom'
  return parseDisplayNumber(key, aliasParam('zoom', 'zoom_level'), MIN_ZOOM, MAX_ZOOM, true, null)
}

function parseIntegerParam (key, min, max, fallback) {
  return parseDisplayNumber(key, getPluginParameter(key), min, max, true, fallback)
}

// online_opacity: 0 to 1, default 1.
function parseOpacity () {
  return parseDisplayNumber('online_opacity', getPluginParameter('online_opacity'), 0, 1, false, 1)
}

// height: map height in pixels. Absent means the stylesheet's height, which is
// what every 1.8.x form gets.
var MIN_MAP_HEIGHT = 200
var MAX_MAP_HEIGHT = 1400

function parseHeight () {
  return parseIntegerParam('height', MIN_MAP_HEIGHT, MAX_MAP_HEIGHT, null)
}

// basemap: where offline tiles come from. 'none' (the default — geofence ships
// no offline tiles yet), 'media' with an optional slot, a filename bundled in
// the zip (SurveyCTO's own rule for names inside a plug-in zip, so it can never
// address anything outside the bundle), or an http(s) URL.
var MEDIA_BASEMAP = /^media(?::(image|audio|video))?$/
var BUNDLED_FILE_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,99}$/

function parseBasemap () {
  var raw = getPluginParameter('basemap')
  if (raw == null || raw === '' || raw === 'none') return 'none'
  raw = String(raw).trim()
  var media = MEDIA_BASEMAP.exec(raw)
  if (media) return { kind: 'media', slot: media[1] || 'any' }
  if (/^https?:\/\//i.test(raw)) return { kind: 'url', url: raw }
  if (BUNDLED_FILE_NAME.test(raw)) return { kind: 'file', name: raw }
  console.warn('geofence: basemap "' + raw + '" is not none, media, a bundled filename or an ' +
    'http(s) URL — using none.')
  return 'none'
}

// prefer: which basemap to use when both could be. Case-sensitive like mode.
function parsePrefer () {
  var raw = getPluginParameter('prefer')
  if (raw == null || raw === '') return 'online'
  if (raw === 'online' || raw === 'offline') return raw
  console.warn('geofence: unrecognised prefer "' + raw + '" — using online. Valid values: online, offline.')
  return 'online'
}

// base_order: bottom-to-top stacking of the two base layers.
function parseBaseOrder () {
  var raw = getPluginParameter('base_order')
  if (raw == null || raw === '') return ['offline', 'online']
  if (raw === 'offline|online') return ['offline', 'online']
  if (raw === 'online|offline') return ['online', 'offline']
  console.warn('geofence: base_order "' + raw + '" is not offline|online or online|offline — using offline|online.')
  return ['offline', 'online']
}

// The radius centre. `center` is a SurveyCTO geopoint (lat lon) and stays so;
// `lat` + `lng` is accepted as an alternative because a form can pass each half
// as an unquoted ${ref}. When both are given the pair wins, and the form is told.
function resolveCenter () {
  var center = getPluginParameter('center')
  var lat = getPluginParameter('lat')
  var lng = getPluginParameter('lng')
  var hasLat = lat != null && lat !== ''
  var hasLng = lng != null && lng !== ''
  if (!hasLat && !hasLng) return center

  var latN = parseDecimal(lat)
  var lngN = parseDecimal(lng)
  if (!isValidPosition(latN, lngN)) {
    if (!invalidNumericParam) invalidNumericParam = 'lat / lng'
    return null
  }
  if (center) console.warn('geofence: both lat/lng and center were given — using lat/lng.')
  return latN + ' ' + lngN
}

// =============================================================================
// USER-FACING STRINGS
// =============================================================================
// Every piece of text the enumerator can see lives here. Override any subset via
// the `strings` parameter (a JSON object); anything you leave out falls back to
// the English default below. Placeholders in {braces} are substituted at render
// time and every occurrence is replaced.

var DEFAULT_STRINGS = {
  // Status banner
  initializing: 'Initializing...',
  acquiring: 'Acquiring GPS location...',
  inside: '✓ Inside: {polygon}',
  outside: '⚠ Outside all defined boundaries',
  nearest_boundary: 'Nearest boundary: {polygon} — {meters}m away',
  within_buffer: '{meters}m from {polygon} boundary (within {buffer}m buffer)',

  // GPS
  accuracy: 'GPS accuracy: ±{meters}m',
  accuracy_value: '±{meters}m',
  no_accuracy_data: 'no accuracy data',
  location_from_form: 'Location from form ({accuracy})',
  gps_unavailable: 'GPS unavailable',
  gps_unavailable_hint: 'Please enable location services and try again.',
  gps_permission_denied: 'Location permission denied',
  gps_permission_denied_hint: 'Grant location access to SurveyCTO Collect or, in a browser, to this site. Your form designer can also add a native geopoint field earlier in the form.',
  gps_manual_hint: 'Or tap "Place manually" to set your location on the map.',
  gps_weak: 'GPS signal weak. Trying again...',
  gps_error: 'GPS error. Retrying...',
  invalid_geopoint: 'Invalid geopoint value. Use latitude (±90), longitude (±180), and optional altitude and accuracy.',

  // Accuracy gating (mode='strict' + min_accuracy)
  accuracy_low: 'GPS accuracy too low. Move to an open area.',
  accuracy_form_missing: 'The location from the form has no accuracy value. Collect a new geopoint with an accuracy value.',
  accuracy_form_missing_with_options: 'The location from the form has no accuracy value. Collect a new geopoint with an accuracy value, or {options}.',
  accuracy_low_with_options: 'GPS accuracy too low. Move to an open area, or {options}.',
  option_manual: 'place your location manually',
  option_override: 'record an override with a reason',
  option_join: ', or ',

  // Manual placement
  manual_prompt: 'Tap the map to place your location',
  manual_no_point: 'No manual point was placed.',
  readonly_no_answer: 'No location check was recorded for this field.',
  manual_placed: 'Manual point placed',
  manual_adjust: 'Manual placement (tap to adjust)',

  // Override, auto-advance, clearing
  override_applied: '⚠ Override applied: {reason}',
  countdown: 'Moving to next question in {seconds}s...',
  answer_cleared: 'Answer cleared.',
  answer_cleared_acquiring: 'Answer cleared. Acquiring GPS...',

  // Zone naming. NOTE: zone_fallback reaches metadata indices 5 and 7. Translating
  // it translates your data too; the IDs at index 6 stay untranslated.
  zone_fallback: 'Zone {n}',
  radius_zone: 'Radius zone',

  // Offline notice and navigation
  offline_notice: 'Map tiles unavailable offline — boundaries and your position are still shown, and the location check still works.',
  no_basemap: 'No basemap is configured for this field — boundaries and your position are still shown, and the location check still works.',
  offline_unsupported: 'Offline map tiles are not supported by this build of the plug-in — boundaries and your position are still shown, and the location check still works.',
  offline_not_attached: 'No offline map tiles are attached to this field — boundaries and your position are still shown, and the location check still works.',
  offline_failed: 'The offline map tiles could not be read — boundaries and your position are still shown, and the location check still works.',
  offline_unknown_format: 'This basemap file is neither a PMTiles nor an MBTiles archive. The location check still works.',
  offline_vector_mbtiles: 'Vector MBTiles are unsupported. Use raster MBTiles or vector PMTiles. The location check still works.',
  offline_unsupported_tile_format: 'This basemap uses an unsupported tile format. The location check still works.',
  offline_range_required: 'This hosted basemap needs a server that supports byte range requests. The location check still works.',
  offline_zoom_range: 'This basemap starts above the configured maximum tile zoom. The location check still works.',
  offline_webassembly_required: 'This offline map requires WebAssembly. The location check still works.',
  offline_browser_sqlite: 'This browser cannot load the MBTiles reader. Update the browser or WebView, or use PMTiles. The location check still works.',
  offline_archive_large: 'This MBTiles archive is larger than the tested size of 27,561,984 bytes (about 27.56 MB). Larger archives may load slowly or fail on phones with less memory.',
  offline_truncated: 'This offline map archive is truncated. Attach or download the complete file. The location check still works.',
  offline_outside_coverage: 'The offline archive does not cover this map area. The location check still works.',
  offline_gzip_archive: 'This basemap file is gzip compressed. Unzip it before attaching it. The location check still works.',
  offline_pmtiles_v2: 'This basemap uses PMTiles v2. Convert it to PMTiles v3. The location check still works.',
  offline_pmtiles_version: 'This basemap uses an unsupported PMTiles version. Use PMTiles v3. The location check still works.',
  offline_attribution_default: 'Offline map tiles',
  navigate_to: 'Directions to {polygon}',
  navigate_default: 'Directions to the zone centre',

  // Errors
  error_leaflet_unavailable: 'The map library (Leaflet) could not load. The location check could not start.',
  error_turf_unavailable: 'The geometry library (Turf) could not load. The location check could not start.',
  error_numeric_parameter: 'Invalid numeric value for {parameter}. Check form design.',
  error_host_api: 'This version of SurveyCTO does not provide what the field needs to save an answer. The location check could not start.',
  error_metadata_write: 'The field cannot save its result on this device, so no answer was recorded.',
  error_geojson_feature: 'Invalid GeoJSON boundary at feature {n}. Expected a polygon.',
  error_geojson_part: 'Invalid GeoJSON boundary at feature {n}, part {part}. Check the polygon coordinates.',
  error_kml_invalid: 'Invalid KML boundary. Expected a well-formed KML document with polygons.',
  error_kml_placemark: 'Invalid KML boundary at placemark {n}. Expected a polygon.',
  error_kml_polygon: 'Invalid KML boundary at placemark {n}, polygon {part}. Check the polygon coordinates.',
  error_saved_position: 'Saved location coordinates are invalid.',
  error_no_polygons: 'No boundary polygons configured. Check form design.',
  error_invalid_boundary: 'Invalid boundary data. Accepts GeoJSON, KML or SurveyCTO geoshape format.',
  error_no_polygons_found: 'No polygons found in boundary data.',
  error_no_polygons_loaded: 'No polygons loaded',
  error_radius_no_center: "radius_meters was set without a center. Add center='lat lon'.",
  error_center_no_radius: 'center was set without a positive radius_meters.',
  error_invalid_center: 'Invalid center value. Use latitude (±90), longitude (±180), and optional altitude and accuracy.',
  error_boundary_file_name: 'polygons_file must be a bundled .js filename (letters, digits, . - _).',
  error_boundary_file_missing: 'Could not load {file} from the plug-in bundle.',
  error_boundary_file_empty: '{file} did not set window.GEOFENCE_POLYGONS.',
  error_not_single_geoshape: 'Boundary data is not a single geoshape (found "{found}")',
  error_geoshape_points: 'Boundary data needs at least 3 distinct points.',
  error_geoshape_range: 'Boundary data has a latitude outside ±90 or a longitude outside ±180 ({point}).',
  // List of named areas (name:colour:geostring|…). {n} is the 1-based record number.
  error_record_geostring: 'Boundary record {n}: {detail}',
  error_record_empty: 'Boundary record {n} is empty.',
  error_record_name_empty: 'Boundary record {n} has an empty name.',
  error_record_parts: 'Boundary record {n} has too many ":" parts — expected name:colour:geostring.',
  error_record_colour: 'Boundary record {n} ("{name}") has colour "{colour}" — expected #RRGGBB.',
  error_record_duplicate: 'Boundary record {n} ("{name}") duplicates record {m} ("{other}").',
  loading_boundaries: 'Loading boundaries...',

  // Controls
  btn_recheck: 'Re-check',
  btn_manual: 'Place manually',
  btn_use_gps: 'Use GPS',
  btn_continue: 'Continue anyway',
  btn_override: 'Override with reason',
  btn_center_title: 'Center on GPS location',
  btn_dismiss: 'Dismiss',
  dialog_title: 'Override Reason',
  dialog_prompt: 'Please provide a reason for overriding the geofence check:',
  dialog_placeholder: 'Enter reason...',
  btn_cancel: 'Cancel',
  btn_confirm_override: 'Confirm Override',

  // Map layer names
  layer_streets: 'Streets',
  layer_satellite: 'Satellite',
  layer_custom: 'Custom'
}

function parseStringOverrides () {
  var raw = getPluginParameter('strings')
  if (raw == null || raw === '') return {}

  var parsed = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch (e) {
      console.warn('geofence: strings is not valid JSON — ignoring it.', e)
      return {}
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.warn('geofence: strings must be a JSON object of key/text pairs — ignoring it.')
    return {}
  }

  // A typo in a key would otherwise translate nothing and say nothing.
  var key
  for (key in parsed) {
    if (Object.prototype.hasOwnProperty.call(parsed, key) &&
        !Object.prototype.hasOwnProperty.call(DEFAULT_STRINGS, key)) {
      console.warn('geofence: unknown strings key "' + key + '" — ignored.')
    }
  }

  return parsed
}

function buildStrings () {
  var merged = {}
  var key

  for (key in DEFAULT_STRINGS) {
    if (Object.prototype.hasOwnProperty.call(DEFAULT_STRINGS, key)) {
      merged[key] = DEFAULT_STRINGS[key]
    }
  }

  var overrides = parseStringOverrides()
  for (key in overrides) {
    if (Object.prototype.hasOwnProperty.call(overrides, key) &&
        Object.prototype.hasOwnProperty.call(DEFAULT_STRINGS, key)) {
      merged[key] = String(overrides[key])
    }
  }

  // The dedicated label parameters are more specific than `strings`, so they win.
  var insideLabel = getPluginParameter('inside_label')
  var outsideLabel = getPluginParameter('outside_label')
  if (insideLabel) merged.inside = String(insideLabel)
  if (outsideLabel) merged.outside = String(outsideLabel)

  return merged
}

// The four field API functions the plug-in cannot work without. Checked once,
// before anything calls them: a missing one would otherwise stop the script
// part-way through with an answer already sent or a check never started.
var HOST_READY = typeof getPluginParameter === 'function' && typeof getMetaData === 'function' &&
  typeof setMetaData === 'function' && typeof setAnswer === 'function'

var STRINGS = HOST_READY ? buildStrings() : {}

// Replaces EVERY occurrence of each {placeholder}. The old inside_label handling
// used String.replace with a plain string, which substitutes only the first.
function interpolate (template, vars) {
  var out = String(template)
  if (!vars) return out

  var key
  for (key in vars) {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      out = out.split('{' + key + '}').join(vars[key] == null ? '' : String(vars[key]))
    }
  }
  return out
}

function t (key, vars) {
  var template = STRINGS[key]
  if (template == null) template = DEFAULT_STRINGS[key]
  if (template == null) return key
  return interpolate(template, vars)
}

// --- Configuration ---
var config

function readConfiguration () {
  return {
    mode: parseMode(),
    bufferMeters: parseNonNegativeVerdictParam('buffer_meters', 0),
    polygonsFile: getPluginParameter('polygons_file') || null,
    points: getPluginParameter('points') || null,
    center: resolveCenter(),
    radiusMeters: parseNonNegativeVerdictParam('radius_meters', null),
    centerLabel: getPluginParameter('center_label') || null,
    allowManualPoint: getPluginParameter('allow_manual_point') === 'true' || getPluginParameter('allow_manual_point') === true,
    allowOverride: getPluginParameter('allow_override') === 'true' || getPluginParameter('allow_override') === true,
    minAccuracy: parseNonNegativeVerdictParam('min_accuracy', null),
    // How long to wait for the first fix before showing the unavailable state.
    // watchPosition can simply never call back on older Collect WebViews, and
    // the browser's own `timeout` option does not cover it. The watch is
    // left running, so a late fix still recomputes. 0 disables it.
    gpsTimeoutSeconds: parseTimeout('gps_timeout_seconds', 25),
    // Map-layer parameters.
    basemap: parseBasemap(),
    prefer: parsePrefer(),
    onlineUrl: aliasParam('online_url', 'tile_url') || null,
    onlineMaxzoom: parseIntegerParam('online_maxzoom', 1, 22, 19),
    onlineOpacity: parseOpacity(),
    onlineAttribution: getPluginParameter('online_attribution') || null,
    offlineAttribution: String(getPluginParameter('offline_attribution') || '').trim(),
    onlineTimeout: parseTimeout('online_timeout', 3000),
    baseOrder: parseBaseOrder(),
    maxzoom: parseIntegerParam('maxzoom', 0, 22, null),
    height: parseHeight(),
    // A stray capital or surrounding whitespace must not enable tile requests.
    defaultLayer: String(getPluginParameter('default_layer') || 'streets').trim().toLowerCase(),
    zoomLevel: parseZoomLevel(),
    showDistance: getPluginParameter('show_distance') !== 'false',
    showNavigate: getPluginParameter('show_navigate') === 'true' || getPluginParameter('show_navigate') === true,
    autoAdvance: getPluginParameter('auto_advance') === 'true' || getPluginParameter('auto_advance') === true,
    outsideLabel: getPluginParameter('outside_label') || null,
    insideLabel: getPluginParameter('inside_label') || null,
    geopoint: getPluginParameter('geopoint')
  }
}

// Separator for the multi-match label/id fields (5 and 6). It has to be a
// character that can never occur inside an item, so both delimiters are stripped
// from item text below. ', ' was unsafe: a single label containing ", " split
// into two on restore.
var ITEM_SEPARATOR = ';'

// Sentinel feature_index for a radius-zone match. Real polygons are indexed from 0
// into state.polygons.features; the radius zone is not one of them.
var RADIUS_INDEX = -1

// Per-feature { line, buffered }, parallel to state.polygons.features. Built once
// by precomputeGeometry(); never rebuilt, because the polygon set is fixed at load.
var geometryCache = []

// NOTE: there is deliberately no movement throttle here. Skipping a check requires
// proving the point cannot have crossed a boundary, and that proof cannot be built
// on a distance measurement: turf.booleanPointInPolygon classifies in COORDINATE
// space (a polygon edge is a straight line in lon/lat) while turf.nearestPointOnLine
// measures great-circle distance. Those are different surfaces and they diverge as
// an edge lengthens — measured at 2.4 m of "margin" for a boundary only 0.56 m away
// on a two-degree-wide rectangle, with no failure to detect. Every fix is evaluated.

// Offline map handling. A basemap-less map fires one tileerror per tile in view,
// so the handler is debounced into a single "tiles are unavailable" conclusion.
var TILE_ERROR_DEBOUNCE_MS = 800
var tileErrorTimer = null
var tilesUnavailable = false
var offlineNoticeDismissed = false
var offlineSizeDismissed = false
var offlineSizeAdvisory = false
var offlineNoticeReason = null
var offlineRefitDone = false
var boundaryBounds = null        // L.latLngBounds covering the polygons and radius

// Archives load once per field render when preferred or when online tiles fail.
var offlineState = 'idle'        // idle | loading | ready | failed
var offlineFailureReason = null
var onlineTileLoaded = false     // any online tile rendered this session

// --- State ---
var state = {
  polygons: null,
  radius: null,
  gps: null,
  result: null,
  override: { applied: false, reason: null, timestamp: null },
  isManualMode: false,
  gpsVerifying: false,
  // Set while "GPS unavailable" is on screen, so a late error callback cannot
  // replace that guidance with a retry message.
  gpsUnavailableShown: false,
  // Whether state.gps is a position THIS session established, rather than one
  // restored from saved metadata. Clearing a stale verdict is not enough on its
  // own: the coordinates outlive it, and any classification entry point would
  // happily re-derive the same `true` from them.
  positionVerified: false,
  watchId: null,
  watchGeneration: 0,
  fatalError: false,
  boundariesPending: false
}

// --- DOM Elements ---
var statusBanner = document.getElementById('status-banner')
var statusText = document.getElementById('status-text')
var gpsAccuracyEl = document.getElementById('gps-accuracy')
var distanceInfo = document.getElementById('distance-info')
var mapContainer = document.getElementById('map-container')
var legendEl = document.getElementById('legend')
var recheckBtn = document.getElementById('recheck-btn')
var manualBtn = document.getElementById('manual-btn')
var useGpsBtn = document.getElementById('use-gps-btn')
var continueBtn = document.getElementById('continue-btn')
var overrideBtn = document.getElementById('override-btn')
var overrideDialog = document.getElementById('override-dialog')
var overrideReasonInput = document.getElementById('override-reason')
var overrideCancelBtn = document.getElementById('override-cancel')
var overrideConfirmBtn = document.getElementById('override-confirm')
var gpsBtn = document.getElementById('gps-btn')
var offlineBanner = document.getElementById('offline-banner')
var offlineText = document.getElementById('offline-text')
var offlineDismissBtn = document.getElementById('offline-dismiss')
var navigateRow = document.getElementById('navigate-row')
var navigateLink = document.getElementById('navigate-link')

// --- Leaflet Variables ---
var map = null
var offlineViewInteracted = false
var polygonLayers = []
var radiusLayer = null
var pointMarkers = []
var gpsMarker = null
var gpsAccuracyCircle = null
var manualMarker = null

// Latched once a fatal boundary error has cleared the field's answer, so a
// second showError() in the same session does not re-write empty metadata.
var answerInvalidated = false
var accuracyGateClearedAnswer = false

// Fires if watchPosition never calls back at all. See startGpsWatchdog().
var gpsWatchdogTimer = null
var autoAdvanceTimer = null

// --- Default Color Palette ---
var defaultColors = [
  '#3388ff', '#ff6b6b', '#51cf66', '#ffd43b', '#845ef7',
  '#ff922b', '#22b8cf', '#e64980', '#82c91e', '#fd7e14'
]

// =============================================================================
// INITIALIZATION
// =============================================================================

// Buttons and dialog text live in template.html, which Mustache renders before
// the plug-in runs, so their labels are applied here rather than inline.
function applyStrings() {
  var text = [
    ['recheck-btn', 'btn_recheck'],
    ['manual-btn', 'btn_manual'],
    ['use-gps-btn', 'btn_use_gps'],
    ['continue-btn', 'btn_continue'],
    ['override-btn', 'btn_override'],
    ['override-title', 'dialog_title'],
    ['override-prompt', 'dialog_prompt'],
    ['override-cancel', 'btn_cancel'],
    ['override-confirm', 'btn_confirm_override'],
    ['offline-text', 'offline_notice']
  ]

  text.forEach(function (pair) {
    var el = document.getElementById(pair[0])
    if (el) el.textContent = t(pair[1])
  })

  if (overrideReasonInput) overrideReasonInput.setAttribute('placeholder', t('dialog_placeholder'))
  if (gpsBtn) gpsBtn.setAttribute('title', t('btn_center_title'))
  if (offlineDismissBtn) offlineDismissBtn.setAttribute('aria-label', t('btn_dismiss'))
}

function initialize() {
  // Immediately disable iframeResizer auto-resize before Leaflet inflates the DOM
  if (window.parentIFrame && typeof window.parentIFrame.autoResize === 'function') {
    window.parentIFrame.autoResize(false)
  }

  applyStrings()
  updateStatus('loading', t('initializing'))

  if (!HOST_READY) {
    updateStatus('error', t('error_host_api'))
    recheckBtn.style.display = 'none'
    gpsBtn.style.display = 'none'
    if (mapContainer) mapContainer.style.display = 'none'
    initResizeWatcher()
    return
  }

  // Try to restore state from pipe-delimited metadata
  var invalidSavedPosition = false
  var savedMetadata = getMetaData()
  if (savedMetadata) {
    try {
      var parts = savedMetadata.split('|')
      if (parts.length >= 13) {
        var latitude = parseDecimal(parts[1])
        var longitude = parseDecimal(parts[2])
        var hasSavedResult = parts[0] === 'true' || parts[0] === 'false'
        if (isValidPosition(latitude, longitude)) {
          var accuracy = parseDecimal(parts[3])
          state.gps = {
            latitude: latitude,
            longitude: longitude,
            accuracy_m: accuracy > 0 ? accuracy : 0,
            source: parts[4] || 'unknown',
            timestamp: null
          }
        }
        // Only restore a result if a geofence check actually ran (parts[0]
        // will be 'true' or 'false').  An empty parts[0] means saveState()
        // ran before the first GPS fix — there is no real result yet.
        if (state.gps && hasSavedResult) {
          var matchLabels = parts[5] ? parts[5].split(ITEM_SEPARATOR) : []
          var matchIds = parts[6] ? parts[6].split(ITEM_SEPARATOR) : []
          var matchedPolygons = matchLabels.map(function (label, i) {
            return {
              id: matchIds[i] || '',
              label: label,
              via_buffer: parts[9] === 'true',
              distance_m: parts[8] ? parseInt(parts[8]) : 0
            }
          })
          var centroidLat = parseDecimal(parts[13])
          var centroidLon = parseDecimal(parts[14])
          state.result = {
            inside: parts[0] === 'true',
            matched_polygons: matchedPolygons,
            nearest_boundary: {
              polygon_label: parts[7] || '',
              distance_m: parts[8] ? parseInt(parts[8]) : 0
            },
            // Absent in metadata written before 1.5.0 — the link just stays hidden.
            centroid: isValidPosition(centroidLat, centroidLon)
              ? { lat: centroidLat, lon: centroidLon }
              : null
          }
        }
        invalidSavedPosition = !state.gps && !!(parts[1] || parts[2] || hasSavedResult)
        if (!invalidSavedPosition) {
          state.override = {
            applied: parts[10] === 'true',
            reason: parts[11] || null,
            timestamp: null,
            // Position 15: the boundary the override was recorded against.
            boundary: parts[15] || null,
            restored: parts[10] === 'true',
            // The coordinates exactly as saved, for comparison with a supplied point.
            savedLat: parts[1],
            savedLon: parts[2]
          }
          state.isManualMode = parts[12] === 'true'
        }
      }
    } catch (e) {
      console.warn('Failed to parse metadata:', e)
    }
  }

  config = readConfiguration()
  if (invalidNumericParam) {
    showError(t('error_numeric_parameter', { parameter: invalidNumericParam }))
    if (fieldProperties.READONLY) renderReadOnlyState()
    initResizeWatcher()
    return
  }

  if (invalidSavedPosition) clearUnverifiedVerdict()

  if (typeof L === 'undefined' || typeof turf === 'undefined') {
    showError(t(typeof L === 'undefined' ? 'error_leaflet_unavailable' : 'error_turf_unavailable'))
    mapContainer.style.display = 'none'
    initResizeWatcher()
    return
  }

  initializeAttachedMedia()
  initializeMap()

  // Wired before the read-only early return: the offline notice is informational
  // and appears in read-only fields too, so it must always be dismissable.
  setupOfflineBanner()

  // Always load polygons from the parameter
  loadBoundaries()

  // Read-only mode: only display saved state, no GPS or interaction
  if (fieldProperties.READONLY) {
    if (state.gps) restoreGpsMarker(state.gps)
    renderReadOnlyState()
    if (invalidSavedPosition && !state.fatalError) updateStatus('error', t('error_saved_position'))
    // Still needed here: this branch returns before initResizeWatcher() below,
    // so without it a read-only field never connects to iframeResizer.
    initResizeWatcher()
    return
  }

  // A draft cannot widen what the form permits today. With manual placement now
  // off, the saved manual decision goes, and the field checks the supplied point
  // or starts a fresh watch below.
  if (state.isManualMode && !config.allowManualPoint) {
    state.isManualMode = false
    if (state.gps && state.gps.source === 'manual') state.gps = null
    discardRestoredDecision()
  }

  // Manual mode exempts only a point the enumerator tapped. Coordinates saved in
  // manual mode from any other source are a rejected fix left over from before
  // the tap, so they are dropped and the field waits for a tap.
  if (state.isManualMode && state.gps && state.gps.source !== 'manual') {
    state.gps = null
    discardRestoredDecision()
  }

  // A saved manual point is a position the enumerator placed deliberately, so it
  // stays trusted across a revisit. A saved device_gps position does not: it
  // describes where the device was, and startGpsWatch() below will re-acquire.
  state.positionVerified = !!(state.gps && state.isManualMode)

  // Restore saved state if returning to this field
  if (state.gps) {
    restoreGpsMarker(state.gps)
  }
  if (state.result && !metadataWriteFailed) {
    displayResult(state.result)
  }
  if (state.override && state.override.applied) {
    displayOverride(state.override.reason)
  }

  // Setup event listeners
  setupEventListeners()

  // Start GPS acquisition (unless we have a saved manual point, or the boundary
  // configuration is broken and no check can ever run)
  if (state.fatalError || (metadataWriteFailed && !state.isManualMode)) {
    // leave the error banner in place
  } else if (!state.isManualMode) {
    if (config.geopoint != null && config.geopoint !== '') {
      applyFormGeopoint(config.geopoint)
    } else {
      startGpsWatch()
    }
  } else {
    useGpsBtn.style.display = 'inline-block'
    map.on('click', onMapClick)

    if (!state.gps) {
      updateStatus('loading', t('manual_prompt'))
    } else if (state.boundariesPending) {
      // A saved manual point will be checked again when the new boundary lands.
      updateStatus('loading', t('manual_placed'))
    } else if (!metadataWriteFailed) {
      runGeofenceCheck(state.gps.latitude, state.gps.longitude)
    }
  }

  // Show manual button if allowed. Pointless when there is nothing to check against.
  if (config.allowManualPoint && !state.isManualMode && !state.fatalError) {
    manualBtn.style.display = 'inline-block'
  }

  // Resize iframe to fit content (prevents Leaflet internals from inflating iframe height)
  initResizeWatcher()
}

// Drops a restored verdict that today's settings no longer allow, and rewrites
// the metadata so it no longer carries the discarded position or manual flag.
function discardRestoredDecision() {
  state.result = null
  if (hasVerdictToClear()) {
    clearVerdict()
  } else {
    saveState()
  }
}

// Paints the saved verdict and hides every control. Called on init and again
// when an asynchronously loaded boundary file lands.
function renderReadOnlyState() {
  if (!state.fatalError) {
    var overridden = state.override && state.override.applied
    if (state.isManualMode && !state.gps) {
      updateStatus('loading', t('manual_no_point'))
    } else if (!state.result && !overridden) {
      updateStatus('loading', t('readonly_no_answer'))
    }
    if (state.result) displayResult(state.result)
    if (overridden) displayOverride(state.override.reason)
  }

  // setupEventListeners() is never called in read-only mode, so hide every
  // control instead of leaving visible-but-inert buttons. displayResult() above
  // can reveal Continue/Override, so these must come after it.
  recheckBtn.style.display = 'none'
  manualBtn.style.display = 'none'
  useGpsBtn.style.display = 'none'
  continueBtn.style.display = 'none'
  overrideBtn.style.display = 'none'
  gpsBtn.style.display = 'none'
}

function initializeMap() {
  // An explicit height wins over the stylesheet's 300px. Set before the map is
  // created so Leaflet measures the right container.
  if (config.height != null && mapContainer) {
    mapContainer.style.height = config.height + 'px'
  }

  if (typeof setGestureControl === 'function') {
    setGestureControl(true)
    limitMapHeight()
    window.addEventListener('resize', function () {
      limitMapHeight()
      resizePluginHeight()
    })
  }

  map = L.map('map', {
    zoomControl: true,
    minZoom: 0,
    attributionControl: true
  }).setView([0, 0], 2)

  if (shouldFitOfflineVectors()) {
    // Listen in capture phase so zoom and location buttons count even when
    // Leaflet suppresses their events before they reach the map.
    var events = ['mousedown', 'touchstart', 'wheel', 'keydown', 'click']
    var markInteraction = function (event) {
      if (event.type === 'keydown' && (event.key === 'Tab' || event.key === 'Escape')) return
      offlineViewInteracted = true
      events.forEach(function (name) { mapContainer.removeEventListener(name, markInteraction, true) })
    }
    events.forEach(function (name) { mapContainer.addEventListener(name, markInteraction, true) })
  }

  // Deliberately show the boundary and fix on a plain map. Return before
  // either tile path runs and omit the notice used for a failed basemap.
  if (config.defaultLayer === 'none') {
    if (config.onlineUrl) {
      var onlineUrl = getPluginParameter('online_url')
      var urlParam = onlineUrl != null && onlineUrl !== '' ? 'online_url' : 'tile_url'
      console.warn("geofence: default_layer is 'none' — " + urlParam + ' is ignored and no tiles are loaded.')
    }
    tilesUnavailable = true
    return
  }

  // prefer=offline means offline tiles only: no online layer, no switcher. If
  // the offline tiles cannot be shown the map is plain and says why; the check
  // runs on the vectors alone either way.
  if (config.prefer === 'offline') {
    if (config.basemap === 'none') {
      showNoBasemapState(offlineLibrariesPresent() ? 'no_basemap' : 'offline_unsupported')
      return
    }
    loadOfflineBasemap()
    return
  }

  if (config.basemap !== 'none' && !offlineLibrariesPresent()) {
    console.warn('geofence: basemap is set, but the offline archive reader is not bundled in this build.')
  }

  // Base layers
  var streetsLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
    opacity: config.onlineOpacity
  })

  var satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community',
    maxZoom: 19,
    opacity: config.onlineOpacity
  })

  // Leaflet's layer control renders each name with `span.innerHTML = ' ' + name`
  // (Control.Layers._addItem), and these names are translatable through the
  // `strings` parameter. Escaping first makes innerHTML emit them as literal text.
  var streetsKey = escapeHtml(t('layer_streets'))
  var satelliteKey = escapeHtml(t('layer_satellite'))
  var customKey = escapeHtml(t('layer_custom'))

  var baseLayers = {}
  baseLayers[streetsKey] = streetsLayer
  baseLayers[satelliteKey] = satelliteLayer

  // A custom online_url (tile_url in 1.8.x) is a third option. Its attribution
  // is a form parameter and Leaflet's attribution control uses innerHTML, so it
  // is escaped like the layer names.
  if (config.onlineUrl) {
    var customLayer = L.tileLayer(config.onlineUrl, {
      attribution: escapeHtml(config.onlineAttribution || 'Custom tiles'),
      maxZoom: config.onlineMaxzoom,
      opacity: config.onlineOpacity
    })
    baseLayers[customKey] = customLayer
  }

  // Set the default visible layer
  if (['streets', 'satellite', 'custom'].indexOf(config.defaultLayer) < 0) {
    console.warn('geofence: unrecognised default_layer "' + config.defaultLayer + '" — using streets.')
  }
  var defaultLayer = config.defaultLayer === 'satellite' ? satelliteLayer
    : config.onlineUrl && config.defaultLayer === 'custom' ? baseLayers[customKey]
    : streetsLayer
  defaultLayer.addTo(map)

  // Add layer control
  L.control.layers(baseLayers, null, { position: 'topright' }).addTo(map)

  // Handle tile load errors gracefully.
  //
  // The listener MUST go on each tile layer, not on the map. Leaflet fires
  // `tileerror` on the GridLayer and does not propagate it to the map, so the
  // previous `map.on('tileerror', ...)` handler never ran once — verified by
  // instrumenting both: 9 layer events, 0 map events, for the same failed tiles.
  var layerName
  for (layerName in baseLayers) {
    if (Object.prototype.hasOwnProperty.call(baseLayers, layerName)) {
      baseLayers[layerName].on('tileerror', onTileError)
      baseLayers[layerName].on('tileload', onOnlineTileLoad)
    }
  }

  // Online first, offline as the fallback: a stalled connection — up but going
  // nowhere — produces neither tileload nor tileerror, so a timer covers it.
  if (offlineConfigured() && config.onlineTimeout > 0) {
    setTimeout(function () {
      if (!onlineTileLoaded && offlineState === 'idle') {
        console.warn('geofence: no online tile within ' + config.onlineTimeout + ' ms — loading the offline basemap.')
        loadOfflineBasemap()
      }
    }, config.onlineTimeout)
  }
}

function limitMapHeight() {
  // In web forms the plug-in's iframe gets its height from its own content.
  // Measure the containing viewport instead so reporting our height cannot
  // change the limit. A cross-origin iframe can still read the screen height.
  var viewportHeight
  try {
    viewportHeight = window.top.innerHeight
  } catch (e) {
    viewportHeight = window.screen.height
  }
  if (viewportHeight > 0) {
    // Leave room for gestures to begin outside the map, including in landscape.
    mapContainer.style.maxHeight = Math.max(1, viewportHeight - 96) + 'px'
  }
}

function onOnlineTileLoad() {
  onlineTileLoaded = true
  if (tilesUnavailable) {
    tilesUnavailable = false
    clearOfflineBasemapNotice()
    resizePluginHeight()
  }
}

// The state the map is in when no basemap can be shown at all: no tile layer,
// no layer switcher, a notice that says so, and the vectors framed on their own.
// Deliberate configuration, not a failure — nothing is logged as an error.
function showNoBasemapState(reasonKey) {
  tilesUnavailable = true
  // loadOverlays() fits the boundaries at load; a second refit would only
  // yank the map when the enumerator pans.
  offlineRefitDone = true
  showOfflineBasemapNotice(reasonKey || 'no_basemap')
}

// =============================================================================
// OFFLINE BASEMAP
// =============================================================================

function offlineLibrariesPresent() {
  return typeof loadOfflineArchive === 'function'
}

function offlineConfigured() {
  return config.basemap !== 'none' && offlineLibrariesPresent()
}

var basemapMediaProperties = { image: 'MEDIAIMAGE', audio: 'MEDIAAUDIO', video: 'MEDIAVIDEO' }

// Reserve only the selected slot, even for an unknown file. Keeping src out of
// the template prevents the host from issuing an image/audio/video request for
// the archive before its signature can be read.
function offlineMediaSlot() {
  var source = config.basemap
  if (source.kind !== 'media') return null
  var fp = typeof fieldProperties !== 'undefined' ? fieldProperties : {}
  if (source.slot !== 'any') return source.slot
  if (fp.MEDIAIMAGE) return 'image'
  if (fp.MEDIAAUDIO) return 'audio'
  if (fp.MEDIAVIDEO) return 'video'
  return null
}

function initializeAttachedMedia() {
  var slot = offlineMediaSlot()
  var media = document.querySelectorAll('[data-geofence-media]')
  for (var i = 0; i < media.length; i++) {
    var element = media[i]
    if (element.getAttribute('data-geofence-media') === slot) {
      element.parentNode.removeChild(element)
    } else {
      element.setAttribute('src', element.getAttribute('data-src'))
    }
  }
}

function offlineBasemapPath() {
  var source = config.basemap
  if (source === 'none') return null
  if (source.kind === 'url') return source.url
  if (source.kind === 'file') return PLUGIN_DIR + '/' + source.name
  var slot = offlineMediaSlot()
  return slot && typeof fieldProperties !== 'undefined' ? fieldProperties[basemapMediaProperties[slot]] || null : null
}

function errorText(e) {
  return e && e.message ? e.message : String(e)
}

function loadOfflineBasemap() {
  if (offlineState !== 'idle') return

  function fail(reason, detail) {
    offlineState = 'failed'
    offlineFailureReason = reason
    offlineSizeAdvisory = false
    if (detail) console.warn('geofence: offline basemap could not be read — ' + detail)
    if (config.prefer === 'offline') {
      showNoBasemapState(reason)
    } else if (!onlineTileLoaded || tilesUnavailable) {
      handleTilesUnavailable()
    } else {
      clearOfflineBasemapNotice()
    }
  }

  if (!offlineLibrariesPresent()) {
    fail('offline_unsupported', 'Offline archive reader is not bundled')
    return
  }
  var path = offlineBasemapPath()
  if (!path) {
    fail('offline_not_attached', 'The selected form attachment slot is empty')
    return
  }
  offlineState = 'loading'

  loadOfflineArchive(path, {
    path: path,
    wasmUrl: '{{PLUGINDIR}}/sql-wasm.wasm',
    hosted: config.basemap.kind === 'url',
    maxZoom: MAX_ZOOM,
    maxDataZoom: config.maxzoom,
    attribution: config.offlineAttribution,
    onLargeMbtiles: function () {
      if (offlineSizeAdvisory) return
      offlineSizeAdvisory = true
      showOfflineBasemapNotice('offline_archive_large')
    },
    zIndex: config.baseOrder[0] === 'offline' ? 0 : 2
  }).then(function (archive) {
    var layer = archive.layer
    var rasterPainted = false
    var tileFailure = null
    var bounds = layer.options.bounds
    function checkCoverage() {
      if (tileFailure || (config.prefer !== 'offline' && onlineTileLoaded)) return
      if (map.getZoom() < layer.options.minZoom) {
        clearOfflineBasemapNotice()
        return
      }
      var outsideBounds = bounds && !map.getBounds().overlaps(bounds)
      // Archives may have missing or broad bounds. After a raster viewport
      // settles, check the tiles that overlap the visible map as well.
      var emptyRasterView = layer.options.minNativeZoom != null && !layer.isLoading() &&
        !offlineRasterHasVisibleTile(layer, map.getContainer())
      if (outsideBounds || emptyRasterView) {
        showOfflineBasemapNotice('offline_outside_coverage')
      } else {
        clearOfflineBasemapNotice()
      }
    }
    layer.on('load', checkCoverage)
    layer.on('tileload', function (event) {
      if (!event.tile.geofenceRasterPainted || rasterPainted) return
      rasterPainted = true
      if (tileFailure === 'offline_failed') tileFailure = null
      console.log('geofence: first offline raster tile painted')
      resizePluginHeight()
    })
    layer.on('tileerror', function (event) {
      // A damaged tile must not affect the verdict or prevent other tiles painting.
      var reason = event.error && event.error.offlineReason
      if (reason || !rasterPainted) {
        tileFailure = reason || 'offline_failed'
        if (config.prefer === 'offline' || !onlineTileLoaded) showOfflineBasemapNotice(tileFailure)
      }
    })
    layer.addTo(map)
    map.on('moveend', checkCoverage)
    layer.once('remove', function () { map.off('moveend', checkCoverage) })
    offlineState = 'ready'
    var size = archive.bytes == null ? 'streamed' : archive.bytes + ' bytes'
    console.log('geofence: offline basemap loaded via ' + archive.via + ' (' + size + ', ' + archive.type + ')')
    checkCoverage()
    resizePluginHeight()
  }).catch(function (error) {
    fail(error.offlineReason || 'offline_failed', errorText(error))
  })
}

// Builds state.radius from the `center` / `radius_meters` parameters.
// Returns an error message when the pair is configured but unusable, so the
// caller can fail closed: a half-configured radius must never silently shrink
// the area being enforced.
function initRadiusZone() {
  var hasCenter = config.center != null && config.center !== ''
  if (!hasCenter && config.radiusMeters == null) return null

  if (!hasCenter) {
    return t('error_radius_no_center')
  }
  if (config.radiusMeters == null || config.radiusMeters <= 0) {
    return t('error_center_no_radius')
  }

  var pt = parseSCTOGeopoint(config.center)
  if (!pt) {
    return t('error_invalid_center')
  }

  state.radius = {
    latitude: pt.latitude,
    longitude: pt.longitude,
    radius_m: config.radiusMeters,
    label: config.centerLabel || t('radius_zone'),
    id: 'radius_zone',
    color: null // assigned at render time, after the polygon count is known
  }
  return null
}

// Path to the unpacked plug-in bundle. The host rewrites this token in script.js
// as well as in template.html and style.css.
var PLUGIN_DIR = '{{PLUGINDIR}}'

// SurveyCTO's own rule for filenames inside a plug-in zip: letters, digits, dot,
// dash, underscore; must start with a letter; at most 100 characters. Enforcing it
// here also means the value can never contain a slash, so it cannot address
// anything outside the bundle.
var BOUNDARY_FILE_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,99}$/

// Loads a boundary payload from a .js file bundled in the plug-in zip.
//
// Deliberately a <script> tag rather than fetch(). On Android and iOS Collect the
// plug-in is served from a file:// origin, where Chromium refuses fetch() and
// blocks XHR as cross-origin — script tags are exempt from both. Measured on
// Android Collect, not assumed.
function loadBoundaryFile(filename, done) {
  if (!BOUNDARY_FILE_NAME.test(filename) || filename.slice(-3) !== '.js') {
    done(null, t('error_boundary_file_name'))
    return
  }

  var script = document.createElement('script')

  script.onload = function () {
    if (typeof window.GEOFENCE_POLYGONS === 'undefined' || window.GEOFENCE_POLYGONS === null) {
      done(null, t('error_boundary_file_empty', { file: filename }))
      return
    }
    done(window.GEOFENCE_POLYGONS, null)
  }

  script.onerror = function () {
    done(null, t('error_boundary_file_missing', { file: filename }))
  }

  script.src = PLUGIN_DIR + '/' + filename
  document.head.appendChild(script)
}

function loadBoundaries() {
  var radiusError = initRadiusZone()
  if (radiusError) {
    showError(radiusError)
    return
  }

  // A bundled file wins over the parameter string: it is the more deliberate of
  // the two, and having both is a configuration mistake worth surfacing.
  if (config.polygonsFile) {
    if (getPluginParameter('polygons')) {
      console.warn('geofence: both polygons and polygons_file were given — using polygons_file.')
    }
    state.boundariesPending = true
    updateStatus('loading', t('loading_boundaries'))

    loadBoundaryFile(config.polygonsFile, function (payload, error) {
      state.boundariesPending = false
      if (error) {
        showError(error)
        resizePluginHeight()
        return
      }
      finishLoadingBoundaries(payload)
      // A fix may already have arrived while the file was in flight. Read-only
      // fields are excluded here too, so the intent is visible at the call site
      // and not only in runGeofenceCheck's guard.
      // positionVerified is checked here as well as inside runGeofenceCheck, so
      // the intent is visible at the call site: a file landing late must not
      // reclassify coordinates restored from a previous visit.
      if (state.gps && state.positionVerified &&
          !state.fatalError && !fieldProperties.READONLY) {
        runGeofenceCheck(state.gps.latitude, state.gps.longitude)
      }
    })
    return
  }

  var polygonParam = getPluginParameter('polygons')

  // Fallback: if no polygons parameter, try CURRENT_ANSWER (allows polygon data
  // to be passed via default value or a previous calculation in the form).
  // Skipped in radius mode, where CURRENT_ANSWER is our own 'true'/'false'.
  if (!polygonParam && !state.radius && fieldProperties.CURRENT_ANSWER) {
    polygonParam = fieldProperties.CURRENT_ANSWER
  }

  finishLoadingBoundaries(polygonParam)
}

function finishLoadingBoundaries(polygonParam) {
  // Guard parsing, precomputation and rendering together. The bundled-file
  // input can contain any live JavaScript object, so a parser's named error
  // takes precedence over the generic boundary failure below.
  try {
    if (polygonParam) {
      var geojson = detectAndParsePolygons(polygonParam)
      if (!geojson) {
        showError(t('error_invalid_boundary'))
        return
      }
      state.polygons = geojson
    } else if (!state.radius) {
      showError(t('error_no_polygons'))
      return
    }

    precomputeGeometry()
    loadOverlays()
  } catch (e) {
    // A parser that fails closed says why; anything else is a generic failure.
    if (e && e.boundaryReason) {
      showError(e.boundaryReason)
      return
    }
    console.error('geofence: boundary configuration could not be loaded:', e)
    showError(t('error_invalid_boundary'))
    return
  }

  state.boundaryFingerprint = boundaryFingerprint()
  // An override recorded on this visit before the boundary finished loading
  // takes the boundary it is now judged against.
  if (state.override.applied && !state.override.restored && !state.override.boundary) {
    state.override.boundary = state.boundaryFingerprint
  }
  checkRestoredOverride()

  if (fieldProperties.READONLY) {
    renderReadOnlyState()
  }
  saveState()
  resizePluginHeight()
}

// A short hash of everything that decides inside or outside: the boundaries as
// loaded, the radius zone and the buffer. Stored with an override, so a draft
// reopened against a different boundary can tell.
function boundaryFingerprint() {
  var r = state.radius
  var text = JSON.stringify([
    state.polygons || null,
    r ? [r.latitude, r.longitude, r.radius_m] : null,
    config.bufferMeters || 0
  ])
  var hash = 0x811c9dc5
  for (var i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0
  }
  return ('0000000' + hash.toString(16)).slice(-8)
}

// An override is a statement about one location, against one boundary, under one
// permission. A saved one stands only while all three are unchanged; otherwise it
// goes, with its reason, and the field checks afresh. Device GPS never gives the
// same location twice, so an override saved from it never carries over. A kept
// override still has to survive the fresh check of that location: storeResult()
// drops it if the result is now inside.
// Read-only records are left exactly as they are.
function checkRestoredOverride() {
  if (fieldProperties.READONLY || !state.override.applied || !state.override.restored) return
  state.override.restored = false

  var gps = state.gps
  var sameLocation = false
  if (gps && gps.source === 'manual') {
    sameLocation = state.isManualMode
  } else if (gps && gps.source === 'form_geopoint' && config.geopoint != null && config.geopoint !== '') {
    // Compared in the form saveState() writes positions 1 and 2, so an unchanged
    // draft matches however the form spells the same point.
    var supplied = parseSCTOGeopoint(config.geopoint)
    sameLocation = !!supplied &&
      String(supplied.latitude) === state.override.savedLat &&
      String(supplied.longitude) === state.override.savedLon
  }

  if (config.allowOverride && sameLocation && state.override.boundary === state.boundaryFingerprint) return

  state.override = { applied: false, reason: null, timestamp: null }
  discardRestoredDecision()
}

// Buffering and boundary-line extraction are by far the most expensive part of a
// check, and both depend only on the polygon set — which never changes after load.
// Doing them per GPS tick is what made large polygon sets unusable on low-end
// Android. Compute them once here so the tick path is only point-in-polygon and
// nearest-point-on-line.
//
// The radius zone needs no precomputation: its buffered form is the scalar
// `radius_m + bufferMeters`, and its distance test is O(1).
function precomputeGeometry() {
  var features = (state.polygons && state.polygons.features) || []

  geometryCache = features.map(function (feature, index) {
    var entry = { line: null, buffered: null, centroid: null }

    try {
      entry.line = turf.polygonToLine(feature)
    } catch (e) {
      console.warn('Boundary line extraction failed for polygon', index, e)
    }

    try {
      // [lon, lat] — GeoJSON order.
      entry.centroid = turf.centroid(feature).geometry.coordinates
    } catch (e) {
      console.warn('Centroid calculation failed for polygon', index, e)
    }

    if (config.bufferMeters > 0) {
      try {
        entry.buffered = turf.buffer(feature, config.bufferMeters, { units: 'meters' })
      } catch (e) {
        console.warn('Buffer failed for polygon', index, e)
      }
    }

    return entry
  })
}

// Accept an open ring for compatibility with exports that omit the closing
// vertex. Each ring still needs three distinct positions and valid coordinates.
function isValidPolygonCoordinates(coords) {
  if (!Array.isArray(coords) || coords.length === 0) return false

  for (var i = 0; i < coords.length; i++) {
    var ring = coords[i]
    if (!Array.isArray(ring) || ring.length < 3) return false

    var distinct = {}
    for (var j = 0; j < ring.length; j++) {
      var point = ring[j]
      if (!Array.isArray(point) || point.length < 2 || !isValidPosition(point[1], point[0])) return false
      distinct[point[0] + ',' + point[1]] = true
    }
    if (Object.keys(distinct).length < 3) return false
  }
  return true
}

function parseGeoJSON(input) {
  if (!input) return null

  var data
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input)
    } catch (e) {
      console.error('Failed to parse GeoJSON string:', e)
      return null
    }
  } else {
    data = input
  }

  // A payload from polygons_file is a live object rather than something that
  // survived JSON.parse, so nothing has established that it is even indexable.
  // Numbers, booleans and null all reach this line.
  if (!data || typeof data !== 'object') {
    console.error('geofence: boundary payload is not an object:', typeof data)
    return null
  }

  var features
  if (Array.isArray(data)) {
    features = data
  } else if (data.type === 'FeatureCollection') {
    features = Array.isArray(data.features) ? data.features : []
  } else if (data.type === 'GeometryCollection' && Array.isArray(data.geometries)) {
    features = data.geometries
  } else {
    features = [data]
  }

  // A malformed polygon or MultiPolygon part makes a verdict untrustworthy.
  // Points and lines have no area and can be ignored safely.
  var expanded = []
  for (var index = 0; index < features.length; index++) {
    var item = features[index]
    var feature = item && item.type === 'Feature'
      ? item
      : { type: 'Feature', geometry: item, properties: {} }
    var geometry = feature.geometry
    var n = index + 1
    if (!geometry) throw boundaryError(t('error_geojson_feature', { n: n }))
    if (['Point', 'MultiPoint', 'LineString', 'MultiLineString'].indexOf(geometry.type) >= 0) {
      console.warn('geofence: skipping GeoJSON ' + geometry.type + ' at feature ' + n + '.')
      continue
    }

    if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length) {
      for (var i = 0; i < geometry.coordinates.length; i++) {
        var polyCoords = geometry.coordinates[i]
        if (!isValidPolygonCoordinates(polyCoords)) {
          throw boundaryError(t('error_geojson_part', { n: n, part: i + 1 }))
        }
        var props = Object.assign({}, feature.properties || {})
        // Append sub-index to label/id if the MultiPolygon has multiple parts
        if (geometry.coordinates.length > 1) {
          if (props.label) props.label = props.label + ' (' + (i + 1) + ')'
          if (props.id) props.id = props.id + '_' + (i + 1)
          if (props.name || props.Name) {
            var srcName = props.name || props.Name
            props.label = props.label || srcName + ' (' + (i + 1) + ')'
          }
        }
        expanded.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: polyCoords },
          properties: props
        })
      }
    } else if (geometry.type === 'Polygon' && isValidPolygonCoordinates(geometry.coordinates)) {
      expanded.push(feature)
    } else {
      throw boundaryError(t('error_geojson_feature', { n: n }))
    }
  }

  if (expanded.length === 0) {
    console.error('No polygon features found in GeoJSON')
    return null
  }

  return normalizeFeatureCollection({ type: 'FeatureCollection', features: expanded })
}

// Leaflet renders a few strings through innerHTML that we cannot route around —
// the layer control's names in particular. Escaping first means innerHTML emits
// the literal characters instead of parsing them as markup.
function escapeHtml(text) {
  var div = document.createElement('div')
  div.textContent = text == null ? '' : String(text)
  return div.innerHTML
}

// Only a literal #RRGGBB is accepted. Named colours, rgb(), and 3-digit hex are
// rejected too — the point is a single narrow shape that cannot carry anything
// but a colour, not a best-effort CSS parser.
var HEX_COLOR = /^#[0-9a-fA-F]{6}$/

function safeColor(value, index) {
  if (typeof value === 'string' && HEX_COLOR.test(value)) return value
  if (value != null && value !== '') {
    console.warn('geofence: ignoring unusable colour ' + JSON.stringify(value) +
      ' — expected #RRGGBB.')
  }
  return defaultColors[index % defaultColors.length]
}

function normalizeFeatureCollection(fc) {
  fc.features = fc.features.map(function (feature, index) {
    if (!feature.properties) {
      feature.properties = {}
    }

    // Normalize label from common GIS property names
    if (!feature.properties.label) {
      feature.properties.label = feature.properties.name
        || feature.properties.Name
        || feature.properties.NAME
        || feature.properties.title
        || feature.properties.description
        || t('zone_fallback', { n: index + 1 })
    }

    if (!feature.properties.id) {
      feature.properties.id = feature.properties.ID
        || feature.properties.Id
        || 'zone_' + (index + 1)
    }

    // Normalize color from common GIS style properties
    // simplestyle-spec: fill, stroke, marker-color
    // QGIS: may use _color, color, or style properties
    //
    // Every candidate is validated: these values come from a form parameter and
    // end up in a style attribute and in Leaflet's SVG. Anything that is not a
    // plain #RRGGBB falls back to the palette.
    feature.properties.color = safeColor(
      feature.properties.color
        || feature.properties.fill
        || feature.properties.stroke
        || feature.properties['marker-color']
        || feature.properties._color,
      index
    )

    return feature
  })
  return fc
}

// =============================================================================
// SCTO FORMAT PARSERS
// =============================================================================

function parseSCTOGeopoint(value) {
  if (!value || typeof value !== 'string') return null
  var parts = value.trim().split(/\s+/)
  if (parts.length < 2 || parts.length > 4) return null
  var lat = parseDecimal(parts[0])
  var lon = parseDecimal(parts[1])
  if (!isValidPosition(lat, lon)) return null
  if (parts.length > 2 && parseDecimal(parts[2]) == null) return null
  var accuracy = parts.length > 3 ? parseDecimal(parts[3]) : 0
  if (accuracy == null || accuracy < 0) return null
  return {
    latitude: lat,
    longitude: lon,
    accuracy_m: accuracy,
    timestamp: new Date().toISOString(),
    source: 'form_geopoint'
  }
}

// A boundary that cannot be trusted must produce no verdict and a specific,
// translatable reason. Parsers throw this rather than returning null so the
// reason survives to finishLoadingBoundaries(), which shows it. Everything
// between is a plain rethrow: nothing may turn it back into a generic message.
function boundaryError(reason) {
  var err = new Error(reason)
  err.boundaryReason = reason
  return err
}

// One geostring — `lat lon [alt [acc]]` points joined with ';' — as a closed ring
// in GeoJSON order. This is the only place geoshape text is read, so the
// named-areas parser and the bare geoshape branch cannot drift apart.
//
// The old version took parseFloat() of the first two whitespace tokens and
// ignored the rest, so `…0 0|-33.9 18.4 0 0;…` (two areas joined with '|')
// parsed as ONE ring with both areas' vertices — a silently wrong boundary, not
// an error. The value may now contain only digits, '.', '-', whitespace and ';',
// and each lat/lon token must be a plain decimal.
var GEOSTRING_FOREIGN_CHAR = /[^0-9.\-\s;]/
var GEOSTRING_NUMBER = /^-?\d+(\.\d+)?$/

function parseGeostringRing(value) {
  var foreign = GEOSTRING_FOREIGN_CHAR.exec(value)
  if (foreign) {
    throw boundaryError(t('error_not_single_geoshape', { found: foreign[0] }))
  }

  var pointStrings = value.split(';')
  var coordinates = []
  var seen = {}
  var distinct = 0
  for (var i = 0; i < pointStrings.length; i++) {
    var pt = pointStrings[i].trim()
    if (!pt) continue
    var parts = pt.split(/\s+/)
    if (parts.length < 2) {
      throw boundaryError(t('error_not_single_geoshape', { found: pt }))
    }
    if (!GEOSTRING_NUMBER.test(parts[0])) {
      throw boundaryError(t('error_not_single_geoshape', { found: parts[0] }))
    }
    if (!GEOSTRING_NUMBER.test(parts[1])) {
      throw boundaryError(t('error_not_single_geoshape', { found: parts[1] }))
    }
    var lat = parseFloat(parts[0])
    var lon = parseFloat(parts[1])
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      throw boundaryError(t('error_geoshape_range', { point: parts[0] + ' ' + parts[1] }))
    }
    coordinates.push([lon, lat]) // GeoJSON uses [lon, lat]
    var key = lat + ',' + lon
    if (!seen[key]) {
      seen[key] = true
      distinct++
    }
  }

  // Three distinct vertices is the least that encloses anything. A closing
  // repeat of the first point does not count, and neither does a stuttered fix.
  if (distinct < 3) {
    throw boundaryError(t('error_geoshape_points'))
  }

  // Close the polygon if not already closed
  var first = coordinates[0]
  var last = coordinates[coordinates.length - 1]
  if (first[0] !== last[0] || first[1] !== last[1]) {
    coordinates.push([first[0], first[1]])
  }

  return coordinates
}

function parseSCTOGeoshape(value) {
  if (!value || typeof value !== 'string') return null
  var trimmed = value.trim()
  if (!trimmed) return null

  var coordinates = parseGeostringRing(trimmed)

  // Routed through normalizeFeatureCollection like every other parser. Without
  // it, geoshape input produced features with empty properties, so matched_label
  // (5), matched_id (6) and nearest_label (7) all came back empty in metadata
  // even though the map and legend showed "Zone 1".
  return normalizeFeatureCollection({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [coordinates]
      },
      properties: {}
    }]
  })
}

// =============================================================================
// NAMED AREAS PARSER
// =============================================================================
// A list of named areas in one line of text:
//
//   input     := record ('|' record)*
//   record    := name ':' colour ':' geostring | name ':' geostring | geostring
//   geostring := point (';' point)*        point := lat ' ' lon [' ' alt [' ' acc]]
//   colour    := '#' [0-9a-fA-F]{6}
//
// The geostring is always the last ':'-segment (a geostring contains no colon).
// The name becomes the label and, slugged, the id, so metadata 5/6/7 populate
// exactly as they do for GeoJSON. One bad record fails the WHOLE input: the
// plug-in does not validate some zones and quietly drop others.

// Lower-cased, with each run of whitespace or ASCII punctuation as one '_'.
// Letters outside ASCII are kept, so 'Área 3' is 'área_3', not 'rea_3'.
function slugify(name) {
  return String(name).toLowerCase()
    .replace(/[^a-z0-9 -￿]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function parseNamedAreas(value) {
  var records = value.split('|')
  var features = []
  var idsSeen = {}   // id -> { n, name } of the record that claimed it

  for (var i = 0; i < records.length; i++) {
    var n = i + 1
    var record = records[i].trim()
    if (!record) {
      throw boundaryError(t('error_record_empty', { n: n }))
    }

    var parts = record.split(':')
    if (parts.length > 3) {
      throw boundaryError(t('error_record_parts', { n: n }))
    }

    var name = null
    var colour = null
    if (parts.length >= 2) {
      name = parts[0].trim()
      if (!name) {
        throw boundaryError(t('error_record_name_empty', { n: n }))
      }
    }
    if (parts.length === 3) {
      colour = parts[1].trim()
      if (!HEX_COLOR.test(colour)) {
        throw boundaryError(t('error_record_colour', { n: n, name: name, colour: colour }))
      }
    }

    var ring
    try {
      ring = parseGeostringRing(parts[parts.length - 1].trim())
    } catch (e) {
      if (!e || !e.boundaryReason) throw e
      throw boundaryError(t('error_record_geostring', { n: n, detail: e.boundaryReason }))
    }

    // Bare records take the positional label and id in normalizeFeatureCollection,
    // the same as a geoshape. The id is still reserved here so a named record
    // cannot collide with it.
    var id = name != null ? (slugify(name) || ('zone_' + n)) : ('zone_' + n)
    if (idsSeen[id]) {
      throw boundaryError(t('error_record_duplicate', {
        n: n, name: name != null ? name : id, m: idsSeen[id].n, other: idsSeen[id].name
      }))
    }
    idsSeen[id] = { n: n, name: name != null ? name : id }

    var properties = {}
    if (name != null) {
      properties.label = name
      properties.id = id
    }
    if (colour) properties.color = colour

    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: properties
    })
  }

  return normalizeFeatureCollection({ type: 'FeatureCollection', features: features })
}

// =============================================================================
// KML PARSER
// =============================================================================

function parseKML(input) {
  if (!input || typeof input !== 'string') return null

  var parser = new DOMParser()
  var doc = parser.parseFromString(input, 'text/xml')

  var root = doc.documentElement
  if (!root || (root.localName !== 'kml' && root.localName !== 'Document') || doc.querySelector('parsererror')) {
    throw boundaryError(t('error_kml_invalid'))
  }

  // Collect all styles for color lookup
  var styles = parseKMLStyles(doc)

  var features = []
  var placemarks = doc.querySelectorAll('Placemark')

  for (var i = 0; i < placemarks.length; i++) {
    var pm = placemarks[i]
    var name = getKMLText(pm, 'name')
    var description = getKMLText(pm, 'description')
    var color = getKMLPlacemarkColor(pm, styles)

    // A MultiGeometry can hold several polygons in the same placemark.
    var polygonEls = pm.querySelectorAll('Polygon')
    var nonPolygon = pm.querySelector('Point, LineString, Model, Track, MultiTrack')
    if (nonPolygon) {
      console.warn('geofence: skipping KML non-polygon geometry at placemark ' + (i + 1) + '.')
    } else if (!polygonEls.length) {
      throw boundaryError(t('error_kml_placemark', { n: i + 1 }))
    }
    for (var j = 0; j < polygonEls.length; j++) {
      var coords = parseKMLPolygonCoords(polygonEls[j])
      if (!coords) throw boundaryError(t('error_kml_polygon', { n: i + 1, part: j + 1 }))

      var props = {}
      if (name) {
        props.label = (polygonEls.length > 1) ? name + ' (' + (j + 1) + ')' : name
      }
      if (description) props.description = description
      if (color) props.color = color

      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: coords },
        properties: props
      })
    }
  }

  if (features.length === 0) throw boundaryError(t('error_kml_invalid'))

  return normalizeFeatureCollection({ type: 'FeatureCollection', features: features })
}

function parseKMLPolygonCoords(polygonEl) {
  // A KML Polygon has outerBoundaryIs (required) and optionally innerBoundaryIs (holes)
  var rings = []

  var outerBoundaries = polygonEl.querySelectorAll('outerBoundaryIs')
  if (outerBoundaries.length !== 1) return null

  var outerRing = parseKMLCoordinateString(outerBoundaries[0])
  if (!outerRing) return null
  rings.push(outerRing)

  // Inner boundaries (holes)
  var innerBoundaries = polygonEl.querySelectorAll('innerBoundaryIs')
  for (var i = 0; i < innerBoundaries.length; i++) {
    var innerRing = parseKMLCoordinateString(innerBoundaries[i])
    if (!innerRing) return null
    rings.push(innerRing)
  }

  return isValidPolygonCoordinates(rings) ? rings : null
}

function parseKMLCoordinateString(boundaryEl) {
  var coordsEls = boundaryEl.querySelectorAll('LinearRing > coordinates')
  if (coordsEls.length !== 1) return null

  var text = coordsEls[0].textContent.trim()
  if (!text) return null

  // KML coordinates: "lon,lat,alt lon,lat,alt ..." (space or newline separated tuples)
  var tuples = text.split(/\s+/)
  var ring = []

  for (var i = 0; i < tuples.length; i++) {
    var parts = tuples[i].split(',')
    if (parts.length < 2 || parts.length > 3) return null
    var lon = parseDecimal(parts[0])
    var lat = parseDecimal(parts[1])
    if (!isValidPosition(lat, lon)) return null
    if (parts.length === 3 && parseDecimal(parts[2]) == null) return null
    ring.push([lon, lat]) // GeoJSON uses [lon, lat]
  }

  if (ring.length < 3) return null
  var first = ring[0]
  var last = ring[ring.length - 1]
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first)

  return ring
}

function parseKMLStyles(doc) {
  var styles = {}
  var styleEls = doc.querySelectorAll('Style')

  for (var i = 0; i < styleEls.length; i++) {
    var styleEl = styleEls[i]
    var id = styleEl.getAttribute('id')
    if (!id) continue

    var colorEl = styleEl.querySelector('PolyStyle color')
    if (colorEl) {
      styles['#' + id] = kmlColorToHex(colorEl.textContent.trim())
    }
  }

  // Also resolve StyleMaps to their normal style
  var styleMaps = doc.querySelectorAll('StyleMap')
  for (var j = 0; j < styleMaps.length; j++) {
    var sm = styleMaps[j]
    var smId = sm.getAttribute('id')
    if (!smId) continue

    var pairs = sm.querySelectorAll('Pair')
    for (var k = 0; k < pairs.length; k++) {
      var keyEl = pairs[k].querySelector('key')
      if (keyEl && keyEl.textContent.trim() === 'normal') {
        var styleUrl = pairs[k].querySelector('styleUrl')
        if (styleUrl && styles[styleUrl.textContent.trim()]) {
          styles['#' + smId] = styles[styleUrl.textContent.trim()]
        }
      }
    }
  }

  return styles
}

function getKMLPlacemarkColor(placemark, styles) {
  // Check for inline style first
  var inlineStyle = placemark.querySelector('Style')
  if (inlineStyle) {
    var colorEl = inlineStyle.querySelector('PolyStyle color')
    if (colorEl) return kmlColorToHex(colorEl.textContent.trim())
  }

  // Check styleUrl reference
  var styleUrl = placemark.querySelector('styleUrl')
  if (styleUrl) {
    var ref = styleUrl.textContent.trim()
    if (styles[ref]) return styles[ref]
  }

  return null
}

function kmlColorToHex(kmlColor) {
  // KML color format: aaBBGGRR (alpha, blue, green, red)
  // Convert to #RRGGBB
  if (!kmlColor || kmlColor.length < 8) return null
  // Validate before slicing: the input is arbitrary XML text, and an unchecked
  // substring would happily produce "#</style" and hand it straight to the DOM.
  if (!/^[0-9a-fA-F]{8}$/.test(kmlColor)) return null
  var rr = kmlColor.substring(6, 8)
  var gg = kmlColor.substring(4, 6)
  var bb = kmlColor.substring(2, 4)
  return '#' + rr + gg + bb
}

function getKMLText(element, tagName) {
  // Get direct child text content (not nested)
  var children = element.children
  for (var i = 0; i < children.length; i++) {
    if (children[i].tagName === tagName) {
      return children[i].textContent.trim()
    }
  }
  return ''
}

// =============================================================================
// REFERENCE POINTS (display only)
// =============================================================================
//
// The `points` parameter draws labelled markers on the map. It has NO effect on
// the inside/outside result or on any metadata field — it exists so enumerators
// can see landmarks (households, water points, the site office) alongside the
// boundary they are being checked against.

// Accepts a GeoJSON FeatureCollection / Feature / Point geometry / array, or the
// SurveyCTO shorthand `lat lon[ alt acc][;lat lon...]`.
function parsePoints(input) {
  if (!input) return []

  if (typeof input === 'object') return pointsFromGeoJSON(input)

  var trimmed = String(input).trim()
  if (!trimmed) return []

  if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
    try {
      return pointsFromGeoJSON(JSON.parse(trimmed))
    } catch (e) {
      console.warn('geofence: points is not valid GeoJSON — ignoring it.', e)
      return []
    }
  }

  // SurveyCTO shorthand: semicolon-separated, latitude-first.
  var out = []
  var chunks = trimmed.split(';')
  for (var i = 0; i < chunks.length; i++) {
    var chunk = chunks[i].trim()
    if (!chunk) continue
    var parsed = parseSCTOGeopoint(chunk)
    if (!parsed) {
      console.warn('geofence: points entry "' + chunk + '" is not a geopoint — skipped.')
      continue
    }
    out.push({ lat: parsed.latitude, lon: parsed.longitude, label: '', color: null })
  }
  return out
}

function pointsFromGeoJSON(data) {
  var features = []

  if (Array.isArray(data)) {
    features = data
  } else if (data && data.type === 'FeatureCollection') {
    features = data.features || []
  } else if (data && data.type === 'Feature') {
    features = [data]
  } else if (data && data.type === 'Point') {
    features = [{ type: 'Feature', geometry: data, properties: {} }]
  } else {
    console.warn('geofence: points must be GeoJSON Point features — ignoring it.')
    return []
  }

  var out = []
  features.forEach(function (feature, index) {
    if (!feature) return
    var geometry = feature.type === 'Point' ? feature : feature.geometry
    if (!geometry || geometry.type !== 'Point' || !geometry.coordinates) return

    var lon = parseFloat(geometry.coordinates[0])
    var lat = parseFloat(geometry.coordinates[1])
    if (!isFinite(lon) || !isFinite(lat)) return

    var props = feature.properties || {}
    out.push({
      lat: lat,
      lon: lon,
      label: props.label || props.name || props.Name || props.title || '',
      color: safeColor(props.color || props['marker-color'], index)
    })
  })
  return out
}

function loadPointMarkers(bounds) {
  pointMarkers.forEach(function (marker) { map.removeLayer(marker) })
  pointMarkers = []

  var points = parsePoints(config.points)

  points.forEach(function (point, index) {
    var color = point.color || defaultColors[index % defaultColors.length]

    var marker = L.circleMarker([point.lat, point.lon], {
      radius: 6,
      fillColor: color,
      color: '#fff',
      weight: 2,
      opacity: 1,
      fillOpacity: 0.9
    }).addTo(map)

    // The label is untrusted, and Leaflet's tooltip does `node.innerHTML = content`
    // for STRING content (DivOverlay._updateContent). Passing an element instead
    // takes the appendChild branch, so the label can never become markup.
    if (point.label) {
      var tip = document.createElement('span')
      tip.textContent = String(point.label)
      marker.bindTooltip(tip)
    }

    pointMarkers.push(marker)
    if (bounds) bounds.extend([point.lat, point.lon])
  })
}

// =============================================================================
// FORMAT DETECTION
// =============================================================================

function detectAndParsePolygons(input) {
  if (!input) return null

  // Already an object → GeoJSON
  if (typeof input === 'object') {
    return parseGeoJSON(input)
  }

  var trimmed = (typeof input === 'string') ? input.trim() : ''
  if (!trimmed) return null

  // Try JSON parse first — handles GeoJSON from any source
  try {
    var parsed = JSON.parse(trimmed)
    var result = parseGeoJSON(parsed)
    if (result) return result
  } catch (e) {
    // Not valid JSON — continue to other formats. A parser's own verdict on
    // untrustworthy data is not a JSON failure, and must not be swallowed here.
    if (e && e.boundaryReason) throw e
  }

  // Try KML (XML-based, starts with <?xml or <kml or <Document)
  if (trimmed.charAt(0) === '<') {
    var kmlResult = parseKML(trimmed)
    if (kmlResult) return kmlResult
  }

  // List of named areas (name:colour:geostring records joined with '|'). Anything
  // that declared itself JSON or XML above and failed stays with that verdict:
  // a broken KML file is not "record 1 contains '<'".
  var first = trimmed.charAt(0)
  if (first !== '<' && first !== '{' && first !== '[' &&
      (trimmed.indexOf('|') >= 0 || trimmed.indexOf(':') >= 0)) {
    return parseNamedAreas(trimmed)
  }

  // SurveyCTO geoshape format (semicolon-separated lat lon alt acc points)
  if (trimmed.indexOf(';') >= 0) {
    return parseSCTOGeoshape(trimmed)
  }

  return null
}

// Built with DOM APIs rather than innerHTML. The colour and the label both
// originate in a form parameter; string-interpolating them into markup put
// untrusted text inside a style attribute, where escapeHtml() does not help.
function addLegendItem(color, label) {
  var legendItem = document.createElement('div')
  legendItem.className = 'legend-item'

  var swatch = document.createElement('span')
  swatch.className = 'legend-color'
  // Assigning to style.backgroundColor cannot escape the property: the browser
  // silently drops anything that is not a valid colour.
  swatch.style.backgroundColor = HEX_COLOR.test(color) ? color : defaultColors[0]

  var text = document.createElement('span')
  text.textContent = label == null ? '' : String(label)

  legendItem.appendChild(swatch)
  legendItem.appendChild(text)
  legendEl.appendChild(legendItem)
}

function loadOverlays() {
  // Clear existing layers
  polygonLayers.forEach(function (layer) {
    map.removeLayer(layer)
  })
  polygonLayers = []
  if (radiusLayer) {
    map.removeLayer(radiusLayer)
    radiusLayer = null
  }
  legendEl.innerHTML = ''

  var features = (state.polygons && state.polygons.features) || []

  if (features.length === 0 && !state.radius) {
    showError(t('error_no_polygons_found'))
    return
  }

  var bounds = L.latLngBounds()

  features.forEach(function (feature, index) {
    var color = safeColor(feature.properties.color, index)
    var label = feature.properties.label || t('zone_fallback', { n: index + 1 })

    var layer = L.geoJSON(feature, {
      style: {
        color: color,
        fillColor: color,
        fillOpacity: 0.2,
        weight: 2
      }
    }).addTo(map)

    layer.featureData = feature
    layer.originalColor = color
    polygonLayers.push(layer)

    // Extend bounds
    bounds.extend(layer.getBounds())

    // Add to legend
    addLegendItem(color, label)
  })

  // Radius zone, drawn as a circle. This is display only — the inside test uses
  // a true distance comparison, never this polygonised circle.
  if (state.radius) {
    var radiusColor = defaultColors[features.length % defaultColors.length]
    state.radius.color = radiusColor

    radiusLayer = L.circle([state.radius.latitude, state.radius.longitude], {
      radius: state.radius.radius_m,
      color: radiusColor,
      fillColor: radiusColor,
      fillOpacity: 0.2,
      weight: 2
    }).addTo(map)
    radiusLayer.originalColor = radiusColor

    bounds.extend(radiusLayer.getBounds())
    addLegendItem(radiusColor, state.radius.label)
  }

  // Reference points are display only, but they are included in the auto-fit so
  // they are actually visible.
  loadPointMarkers(bounds)

  boundaryBounds = bounds.isValid() ? bounds : null

  // Fit map to the boundaries
  if (bounds.isValid()) {
    if (config.zoomLevel != null) {
      map.setView(bounds.getCenter(), config.zoomLevel)
    } else if (shouldFitOfflineVectors()) {
      fitVectorBounds()
    } else {
      map.fitBounds(bounds, { padding: [20, 20] })
    }
  }
}

// Returns every boundary layer to its unmatched styling.
function resetOverlayStyles() {
  polygonLayers.forEach(function (layer) {
    layer.setStyle({
      color: layer.originalColor,
      fillColor: layer.originalColor,
      fillOpacity: 0.2,
      weight: 2
    })
  })
  if (radiusLayer) {
    radiusLayer.setStyle({
      color: radiusLayer.originalColor,
      fillColor: radiusLayer.originalColor,
      fillOpacity: 0.2,
      weight: 2
    })
  }
}

// =============================================================================
// OFFLINE MAP HANDLING
// =============================================================================

function onTileError() {
  if (tileErrorTimer) return
  tileErrorTimer = setTimeout(function () {
    tileErrorTimer = null
    handleTilesUnavailable()
  }, TILE_ERROR_DEBOUNCE_MS)
}

function handleTilesUnavailable() {
  var firstTime = !tilesUnavailable
  tilesUnavailable = true

  // With offline tiles configured, a failing online layer is the cue to load
  // them; the notice and the refit are only for the case where that too fails.
  if (offlineConfigured() && offlineState === 'idle') {
    loadOfflineBasemap()
    return
  }
  if (offlineState === 'loading' || offlineState === 'ready') return

  if (firstTime) {
    console.warn('geofence: map tiles unavailable — the check still works, only the basemap is missing.')
  }

  showOfflineBasemapNotice(offlineFailureReason || 'offline_notice')

  // Refit once. Doing it on every tileerror would yank the map back whenever the
  // enumerator panned somewhere that also has no tiles.
  if (!offlineRefitDone) {
    offlineRefitDone = true
    fitVectorBounds()
  }
}

function showOfflineBasemapNotice(reason) {
  var previous = offlineNoticeReason
  offlineNoticeReason = reason
  var dismissed = reason === 'offline_archive_large' ? offlineSizeDismissed : offlineNoticeDismissed
  if (offlineText) offlineText.textContent = t(reason)
  if (offlineBanner) {
    var display = dismissed ? 'none' : 'flex'
    if (offlineBanner.style.display !== display || (!dismissed && previous !== reason)) {
      offlineBanner.style.display = display
      resizePluginHeight()
    }
  }
}

function clearOfflineBasemapNotice() {
  if (offlineSizeAdvisory) {
    showOfflineBasemapNotice('offline_archive_large')
  } else if (offlineBanner && offlineBanner.style.display !== 'none') {
    offlineBanner.style.display = 'none'
    resizePluginHeight()
  }
}

function shouldFitOfflineVectors() {
  return config.defaultLayer !== 'none' && config.zoomLevel == null && offlineConfigured()
}

// Fits everything the user can actually see without a basemap: the boundaries,
// plus their own position when there is one.
function fitVectorBounds() {
  if (!map || !boundaryBounds || !boundaryBounds.isValid()) return

  var bounds = L.latLngBounds(boundaryBounds.getSouthWest(), boundaryBounds.getNorthEast())
  if (state.gps && state.gps.latitude != null && state.gps.longitude != null) {
    bounds.extend([state.gps.latitude, state.gps.longitude])
  }
  map.fitBounds(bounds, { padding: [20, 20] })
}

function setupOfflineBanner() {
  if (!offlineDismissBtn || !offlineBanner) return
  offlineDismissBtn.addEventListener('click', function () {
    if (offlineNoticeReason === 'offline_archive_large') {
      offlineSizeDismissed = true
    } else {
      offlineNoticeDismissed = true
    }
    offlineBanner.style.display = 'none'
    resizePluginHeight()
  })
}

// =============================================================================
// GPS HANDLING
// =============================================================================

function startGpsWatch() {
  var generation = ++state.watchGeneration
  function currentWatch() {
    return generation === state.watchGeneration && !state.isManualMode
  }

  // Anything restored from a previous visit is unverified until a fix lands —
  // both the verdict and the coordinates it was computed from.
  clearUnverifiedVerdict()
  state.gpsVerifying = true
  state.positionVerified = false
  state.gpsUnavailableShown = false

  if (!navigator.geolocation || typeof navigator.geolocation.watchPosition !== 'function') {
    state.gpsVerifying = false
    handleGpsUnavailable()
    return
  }

  updateStatus('loading', t('acquiring'))
  startGpsWatchdog()

  var options = {
    enableHighAccuracy: true,
    timeout: 30000,
    maximumAge: 0
  }

  var id = navigator.geolocation.watchPosition(
    function (position) { if (currentWatch()) onGpsUpdate(position) },
    function (error) { if (currentWatch()) onGpsError(error) },
    options
  )
  // A host may deliver a denial before returning the watch ID.
  if (currentWatch()) state.watchId = id
  else clearHostWatch(id)
}

function stopGpsWatch() {
  // Even a missing ID or failed cleanup must retire both callbacks.
  state.watchGeneration++
  clearGpsWatchdog()
  state.gpsVerifying = false
  var id = state.watchId
  state.watchId = null
  clearHostWatch(id)
}

function clearHostWatch(id) {
  if (id == null) return
  try {
    if (navigator.geolocation && typeof navigator.geolocation.clearWatch === 'function') {
      navigator.geolocation.clearWatch(id)
    }
  } catch (e) {
    console.warn('geofence: could not stop the location watch.', e)
  }
}

// watchPosition is allowed to never call back at all — neither onGpsUpdate nor
// onGpsError — and its `timeout` option does not cover that case. Without this
// the field sits on "Acquiring GPS location..." forever and offers no fallback.
//
// The watch is left running on purpose: a late fix still recomputes normally.
// Only what the enumerator sees changes.
function startGpsWatchdog() {
  clearGpsWatchdog()
  if (!config.gpsTimeoutSeconds) return

  gpsWatchdogTimer = setTimeout(function () {
    gpsWatchdogTimer = null
    if (!state.gpsVerifying) return
    handleGpsUnavailable()
  }, config.gpsTimeoutSeconds * 1000)
}

function clearGpsWatchdog() {
  if (gpsWatchdogTimer) {
    clearTimeout(gpsWatchdogTimer)
    gpsWatchdogTimer = null
  }
}

function applyFormGeopoint(value) {
  var parsed = parseSCTOGeopoint(value)
  if (!parsed) {
    // The parameter is present but unusable, so nothing this session has
    // established where the device is. A verdict restored from a previous visit
    // therefore has nothing behind it: left alone it sits under the error banner
    // still satisfying `. = 'true'`, and the countdown displayResult() armed
    // carries the form past it without the enumerator touching anything.
    //
    // Deliberately the non-latching clear. An invalid geopoint is not a boundary
    // configuration failure, and handleGpsUnavailable() below offers manual
    // placement as the way out — that has to be able to produce an answer.
    clearUnverifiedVerdict()
    handleGpsUnavailable()
    gpsAccuracyEl.textContent = t('invalid_geopoint')
    return
  }

  state.gps = parsed
  // The form supplied this value on this visit, so it is verified for this
  // session in the same sense a live fix is.
  state.positionVerified = true
  state.gpsVerifying = false
  clearGpsWatchdog()
  updateGpsMarker(parsed.latitude, parsed.longitude, parsed.accuracy_m)

  var accText = parsed.accuracy_m > 0
    ? t('accuracy_value', { meters: Math.round(parsed.accuracy_m) })
    : t('no_accuracy_data')
  gpsAccuracyEl.textContent = t('location_from_form', { accuracy: accText })

  runGeofenceCheck(parsed.latitude, parsed.longitude)
}

function onGpsUpdate(position) {
  // A fix arrived, so verification is no longer pending — even if the accuracy
  // gate below goes on to suppress the check.
  state.gpsVerifying = false
  state.positionVerified = true
  state.gpsUnavailableShown = false
  clearGpsWatchdog()

  var lat = position.coords.latitude
  var lon = position.coords.longitude
  var accuracy = position.coords.accuracy

  state.gps = {
    latitude: lat,
    longitude: lon,
    accuracy_m: accuracy,
    timestamp: new Date().toISOString(),
    source: 'device_gps'
  }

  updateGpsMarker(lat, lon, accuracy)
  updateAccuracyDisplay(accuracy)

  runGeofenceCheck(lat, lon)
}

function formAccuracyMissing(gps) {
  return gps.source === 'form_geopoint' && gps.accuracy_m === 0
}

// Set while the latest position failed the accuracy check in strict mode, the
// one state besides an outside result that an override can be recorded for.
var accuracyBlocked = false

function passesAccuracyGate() {
  var passed = checkAccuracyGate()
  accuracyBlocked = !passed
  return passed
}

function checkAccuracyGate() {
  if (!state.gps || config.minAccuracy == null) return true
  // The manual exemption covers only a point the enumerator actually tapped.
  if (state.isManualMode && state.gps.source === 'manual') return true

  var accuracy = state.gps.accuracy_m
  var missing = config.mode === 'strict' && formAccuracyMissing(state.gps)
  var critical = missing || accuracy > config.minAccuracy * 2
  gpsAccuracyEl.className = 'gps-accuracy' + (critical ? ' critical' : (accuracy > config.minAccuracy ? ' warning' : ''))
  if (!critical || config.mode !== 'strict') return true

  // Keep a deliberate override, and otherwise offer the ways out even though
  // the check cannot run. Re-check and delayed boundaries use this same gate.
  if (!state.override.applied) {
    if (state.result) {
      invalidateStaleResult()
    } else if (!accuracyGateClearedAnswer) {
      clearUnverifiedVerdict()
    }
    accuracyGateClearedAnswer = true
    showAccuracyEscapeHatches(missing)
  }
  return false
}

function onGpsError(error) {
  if (state.fatalError || state.isManualMode) return

  console.error('GPS error:', error)
  if (error.code === 1) { // GeolocationPositionError.PERMISSION_DENIED
    // Clear the verdict before cleanup, so a denial always removes it.
    state.positionVerified = false
    clearUnverifiedVerdict()
    stopGpsWatch()
    handleGpsUnavailable('gps_permission_denied', 'gps_permission_denied_hint')
  } else if (state.gpsUnavailableShown) {
    // Keep the "GPS unavailable" guidance until a fix actually arrives.
  } else if (error.code === 3) { // GeolocationPositionError.TIMEOUT
    updateStatus('loading', t('gps_weak'))
  } else {
    updateStatus('loading', t('gps_error'))
  }
}

// A suppressed check must not leave the previous answer standing. The position
// has already moved on — state.gps was updated before the gate — so keeping the
// old result means a constraint like `. = 'true'` passes on a verdict computed
// for somewhere else, and any auto-advance timer still fires on it.
function invalidateStaleResult() {
  if (!state.result) return

  state.result = null
  saveState('')
  cancelAutoAdvance()
  resetOverlayStyles()
  distanceInfo.textContent = ''
  updateNavigateLink(null)
  continueBtn.style.display = 'none'
}

// Shown when mode='strict' + min_accuracy suppress the check. Offers whichever
// escape routes the form designer enabled, so the field is never a dead end.
function showAccuracyEscapeHatches(missing) {
  var options = []

  if (config.allowManualPoint) {
    manualBtn.style.display = 'inline-block'
    options.push(t('option_manual'))
  }
  if (config.allowOverride) {
    overrideBtn.style.display = 'inline-block'
    options.push(t('option_override'))
  }

  var key = missing ? 'accuracy_form_missing' : 'accuracy_low'
  updateStatus('loading', options.length
    ? t(key + '_with_options', { options: options.join(t('option_join')) })
    : t(key))

  resizePluginHeight()
}

function handleGpsUnavailable(statusKey, hintKey) {
  state.gpsUnavailableShown = true
  updateStatus('error', t(statusKey || 'gps_unavailable'))
  gpsAccuracyEl.className = 'gps-accuracy'
  gpsAccuracyEl.textContent = t(hintKey || 'gps_unavailable_hint')

  if (config.allowManualPoint) {
    manualBtn.style.display = 'inline-block'
    distanceInfo.textContent = t('gps_manual_hint')
  }
  resizePluginHeight()
}

function updateGpsMarker(lat, lon, accuracy) {
  var latlng = L.latLng(lat, lon)

  if (gpsMarker) {
    gpsMarker.setLatLng(latlng)
  } else {
    gpsMarker = L.circleMarker(latlng, {
      radius: 8,
      fillColor: '#1976d2',
      color: '#fff',
      weight: 3,
      opacity: 1,
      fillOpacity: 1
    }).addTo(map)
  }

  if (gpsAccuracyCircle) {
    gpsAccuracyCircle.setLatLng(latlng)
    gpsAccuracyCircle.setRadius(accuracy)
  } else {
    gpsAccuracyCircle = L.circle(latlng, {
      radius: accuracy,
      fillColor: '#1976d2',
      fillOpacity: 0.15,
      color: '#1976d2',
      weight: 1,
      opacity: 0.4
    }).addTo(map)
  }

  // Frame the first fix. With no basemap, zooming in to 15 shows a blank grey
  // square, so fit the vectors instead — they are the only landmarks left.
  if (!state.result) {
    if (tilesUnavailable || shouldFitOfflineVectors()) {
      fitVectorBounds()
    } else {
      map.setView(latlng, Math.max(map.getZoom(), 15))
    }
  }
}

// The pink marker is what distinguishes a tapped point from a measured one.
// Restoring a saved manual point with the blue GPS marker contradicted
// is_manual=true in the saved metadata, so the display disagreed with the data
// (device matrix, run 2).
function restoreGpsMarker(gpsData) {
  if (!gpsData || gpsData.latitude == null || gpsData.longitude == null) return

  if (state.isManualMode) {
    setManualMarker(L.latLng(gpsData.latitude, gpsData.longitude))
    // Read-only fields cannot be adjusted, so do not invite it.
    if (!fieldProperties.READONLY) gpsAccuracyEl.textContent = t('manual_adjust')
    return
  }

  updateGpsMarker(gpsData.latitude, gpsData.longitude, gpsData.accuracy_m || 10)
  updateAccuracyDisplay(gpsData.accuracy_m || 0)
}

// Shared by the map-click handler and the saved-state restore path, so both
// render a manual point identically.
function setManualMarker(latlng) {
  if (!map) return

  if (manualMarker) {
    manualMarker.setLatLng(latlng)
    return
  }

  manualMarker = L.marker(latlng, {
    icon: L.divIcon({
      className: 'manual-marker',
      html: '<div style="width:20px;height:20px;background:#e91e63;border:3px solid #fff;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>',
      iconSize: [26, 26],
      iconAnchor: [13, 13]
    })
  }).addTo(map)
}

function updateAccuracyDisplay(accuracy) {
  if (accuracy) {
    gpsAccuracyEl.textContent = t('accuracy', { meters: Math.round(accuracy) })
  }
}

// =============================================================================
// GEOFENCE CHECK
// =============================================================================

// Centroid of a boundary, by feature index. The radius zone's centroid is its
// configured centre, which is exact — no need to derive it from the drawn circle.
function centroidFor(index) {
  if (index == null) return null

  if (index === RADIUS_INDEX) {
    return state.radius
      ? { lat: state.radius.latitude, lon: state.radius.longitude }
      : null
  }

  var cached = geometryCache[index]
  if (!cached || !cached.centroid) return null
  return { lat: cached.centroid[1], lon: cached.centroid[0] }
}

function runGeofenceCheck(lat, lon) {
  // Boundary configuration already failed — keep the specific diagnosis on screen.
  if (state.fatalError) return

  // A read-only field displays the SAVED answer; recomputing it would overwrite
  // that. The polygons_file path loads asynchronously and its callback lands
  // after initialize()'s read-only return, so without this guard viewing a saved
  // 'override' would replace it with a freshly computed 'false'.
  if (fieldProperties.READONLY) return

  // The coordinates outlive a cleared verdict. Clearing the answer when a fresh
  // acquisition starts is not enough on its own: state.gps still holds the
  // position restored from saved metadata, and any entry point that classifies it
  // — Re-check, a polygons_file callback landing later, a re-render — would
  // re-derive exactly the `true` that was just cleared, this time with no banner
  // to contradict it. Guarding here rather than at each call site closes the path
  // for future callers too, the same reasoning as the read-only guard above.
  if (!state.positionVerified || !passesAccuracyGate()) return

  // A bundled boundary file is still loading. Bail quietly: calling showError()
  // here would latch fatalError before the polygons ever arrived.
  if (state.boundariesPending) return

  var features = (state.polygons && state.polygons.features) || []

  if (features.length === 0 && !state.radius) {
    showError(t('error_no_polygons_loaded'))
    return
  }

  var point = turf.point([lon, lat])


  var matches = []
  var nearestDist = Infinity
  var nearestLabel = ''
  var nearestId = ''
  var nearestIndex = null


  features.forEach(function (feature, index) {
    var cached = geometryCache[index] || {}
    var directInside = false
    var bufferInside = false
    var distToFeature = Infinity

    // Test against original (unbuffered) polygon
    try {
      directInside = turf.booleanPointInPolygon(point, feature)
    } catch (e) {
      console.warn('Point-in-polygon test failed for polygon', index, e)
    }

    // If not directly inside and buffer is configured, test the pre-buffered polygon
    if (!directInside && cached.buffered) {
      try {
        bufferInside = turf.booleanPointInPolygon(point, cached.buffered)
      } catch (e) {
        console.warn('Buffer test failed for polygon', index, e)
      }
    }

    // Calculate distance to actual boundary, using the pre-extracted line
    if (cached.line) {
      try {
        var nearest = turf.nearestPointOnLine(cached.line, point)
        distToFeature = turf.distance(point, nearest, { units: 'meters' })

        if (distToFeature < nearestDist) {
          nearestDist = distToFeature
          nearestLabel = feature.properties.label
          nearestId = feature.properties.id
          nearestIndex = index
        }
      } catch (e) {
        console.warn('Distance calculation failed for polygon', index, e)
      }
    }


    if (directInside || bufferInside) {
      matches.push({
        id: feature.properties.id,
        label: feature.properties.label,
        feature_index: index,
        via_buffer: bufferInside,
        distance_m: Math.round(distToFeature)
      })
    }
  })

  // Radius zone. Tested as a true great-circle distance against the centre —
  // NOT by polygonising the circle, which would introduce chord error at the
  // boundary and make the result depend on the number of segments drawn.
  if (state.radius) {
    var centerPoint = turf.point([state.radius.longitude, state.radius.latitude])
    var distToCenter = turf.distance(point, centerPoint, { units: 'meters' })
    var radius = state.radius.radius_m

    var insideRadius = distToCenter <= radius
    var insideRadiusBuffer = !insideRadius && config.bufferMeters > 0 &&
      distToCenter <= radius + config.bufferMeters

    // Distance to the circle's edge, unsigned — the same convention the polygon
    // branch uses (nearest boundary, whether you are inside it or outside it).
    var edgeDistance = Math.abs(distToCenter - radius)

    if (edgeDistance < nearestDist) {
      nearestDist = edgeDistance
      nearestLabel = state.radius.label
      nearestId = state.radius.id
      nearestIndex = RADIUS_INDEX
    }

    if (insideRadius || insideRadiusBuffer) {
      matches.push({
        id: state.radius.id,
        label: state.radius.label,
        feature_index: RADIUS_INDEX,
        via_buffer: insideRadiusBuffer,
        distance_m: Math.round(edgeDistance)
      })
    }
  }

  // Centroid of the zone this result is *about*: the first zone matched, or —
  // when outside everything — the nearest one. Gives the form a coordinate to
  // navigate to or to report, without having to re-parse the polygon data.
  var focusIndex = matches.length > 0 ? matches[0].feature_index : nearestIndex

  // Build result
  state.result = {
    inside: matches.length > 0,
    matched_polygons: matches,
    nearest_boundary: {
      polygon_id: nearestId,
      polygon_label: nearestLabel,
      distance_m: Math.round(nearestDist)
    },
    centroid: centroidFor(focusIndex)
  }

  // Nothing is left to override once the point is inside, whether or not the
  // save below succeeds.
  if (state.result.inside) {
    closeOverrideDialog()
    overrideBtn.style.display = 'none'
  }

  // Only a saved verdict may arm auto-advance or replace a save error.
  if (!storeResult(state.result)) return
  displayResult(state.result)

  // storeResult() either kept the override or cleared it. If it survived, the
  // banner displayResult() just painted describes the position but contradicts
  // the answer, so the override's own message goes back over it.
  if (state.override && state.override.applied) {
    displayOverride(state.override.reason)
  }

  updatePolygonHighlighting(matches)
}

function displayResult(result) {
  if (result.inside) {
    var labels = result.matched_polygons.map(function (m) { return m.label }).join(', ')
    updateStatus('inside', t('inside', { polygon: labels }))

    // Show distance when inside via buffer (outside actual boundary but within buffer)
    var bufferMatches = result.matched_polygons.filter(function (m) { return m.via_buffer })
    if (config.showDistance && bufferMatches.length > 0) {
      distanceInfo.textContent = t('within_buffer', {
        meters: bufferMatches[0].distance_m,
        polygon: bufferMatches[0].label,
        buffer: config.bufferMeters
      })
    } else {
      distanceInfo.textContent = ''
    }

    // Hide warning buttons
    continueBtn.style.display = 'none'
    overrideBtn.style.display = 'none'

    // Auto-advance if configured
    if (config.autoAdvance) {
      startAutoAdvance()
    }
  } else {
    // Cancel any in-flight auto-advance from a previous inside result
    cancelAutoAdvance()

    updateStatus('outside', t('outside'))

    if (config.showDistance && result.nearest_boundary) {
      distanceInfo.textContent = t('nearest_boundary', {
        polygon: result.nearest_boundary.polygon_label,
        meters: result.nearest_boundary.distance_m
      })
    }

    // Show appropriate buttons based on mode
    if (config.mode === 'warning') {
      continueBtn.style.display = 'inline-block'
    }
    if (config.allowOverride) {
      overrideBtn.style.display = 'inline-block'
    }
  }

  updateNavigateLink(result)

  resizePluginHeight()
}

// Renders an external directions link to the focus zone's centroid. Opt-in via
// show_navigate, because it leaves the form and needs connectivity.
function updateNavigateLink(result) {
  if (!navigateRow || !navigateLink) return

  var centroid = result && result.centroid
  if (!config.showNavigate || !centroid ||
      !isFinite(centroid.lat) || !isFinite(centroid.lon)) {
    navigateRow.style.display = 'none'
    return
  }

  var destination = centroid.lat + ',' + centroid.lon
  navigateLink.setAttribute('href',
    'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(destination))

  var label = result.inside
    ? (result.matched_polygons[0] && result.matched_polygons[0].label)
    : (result.nearest_boundary && result.nearest_boundary.polygon_label)
  navigateLink.textContent = label
    ? t('navigate_to', { polygon: label })
    : t('navigate_default')

  navigateRow.style.display = 'block'
}

function highlightLayer(layer, isMatched) {
  var originalColor = layer.originalColor
  layer.setStyle({
    color: isMatched ? '#2e7d32' : originalColor,
    fillColor: isMatched ? '#4caf50' : originalColor,
    fillOpacity: isMatched ? 0.4 : 0.2,
    weight: isMatched ? 3 : 2
  })
}

function updatePolygonHighlighting(matches) {
  var matchedIndices = matches.map(function (m) { return m.feature_index })

  polygonLayers.forEach(function (layer, index) {
    highlightLayer(layer, matchedIndices.indexOf(index) >= 0)
  })

  if (radiusLayer) {
    highlightLayer(radiusLayer, matchedIndices.indexOf(RADIUS_INDEX) >= 0)
  }
}

function storeResult(result) {
  // The GPS watch keeps running after an override is applied, so the next
  // ordinary fix arrives here and would overwrite 'override' with 'true' or
  // 'false' while state.override — and the metadata written from it — still
  // report override_applied=true. That revokes the enumerator's decision
  // silently: a constraint written as `. = 'true' or . = 'override'` starts
  // failing for someone who did exactly what the field asked of them, and the
  // answer no longer agrees with the reason stored beside it.
  //
  // While the point is still outside, the override stands. A fix that lands
  // inside makes it moot — there is nothing left to bypass — so it is cleared
  // rather than left in the data claiming a bypass that did not happen.
  if (result.inside && state.override && state.override.applied) {
    state.override = { applied: false, reason: null, timestamp: null }
  }

  var answer = state.override && state.override.applied ? 'override' : (result.inside ? 'true' : 'false')
  // Collect may evaluate plug-in-metadata() as soon as it receives the answer.
  return saveState(answer)
}

// =============================================================================
// STATE MANAGEMENT
// =============================================================================

// Any value that can contain user-supplied text must have the field delimiter
// stripped, otherwise it shifts every downstream index for item-at('|', ...) in
// the form. The item separator is stripped for the same reason one level down.
function sanitize (value) {
  return String(value == null ? '' : value).replace(/\|/g, ' ')
}

// Labels and ids, from every format. ':' goes as well: it is the record
// separator in a list of named areas (name:colour:geostring), and a name the form
// reads back out of metadata 5/6/7 may be fed straight into one of those
// records. Each reserved character becomes a space, then runs of whitespace
// collapse to one and the ends are trimmed, so 'Ward 7 | Block B' is stored as
// 'Ward 7 Block B' rather than 'Ward 7   Block B'.
var RESERVED_IN_NAMES = /[|:;]/g

function sanitizeItem (value) {
  return String(value == null ? '' : value)
    .replace(RESERVED_IN_NAMES, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function joinItems (matches, key) {
  if (!matches || matches.length === 0) return ''
  return matches.map(function (m) {
    return sanitizeItem(m[key])
  }).join(ITEM_SEPARATOR)
}

// A read-only field must never be written to: passive display was
// re-serialising restored metadata, so simply viewing a saved submission rewrote
// its coordinates (-15.50 came back as -15.5).
function saveState(answer) {
  if (fieldProperties.READONLY) return false

  // Pipe-delimited metadata for easy extraction via item-at() in SurveyCTO
  // Index: 0=inside, 1=lat, 2=lon, 3=accuracy, 4=source,
  //        5=matched_label, 6=matched_id, 7=nearest_label, 8=nearest_distance,
  //        9=via_buffer, 10=override_applied, 11=override_reason, 12=is_manual,
  //        13=centroid_lat, 14=centroid_lon, 15=override_boundary
  // Indices 0-12 are frozen: forms in the field read them by position. New
  // outputs are appended only.
  var gps = state.gps || {}
  var result = state.result || {}
  var matches = result.matched_polygons || []
  var nearest = result.nearest_boundary || {}
  var ovr = state.override || {}
  var centroid = result.centroid || {}

  var parts = [
    state.result ? (result.inside ? 'true' : 'false') : '',               // 0
    gps.latitude != null ? gps.latitude : '',                               // 1
    gps.longitude != null ? gps.longitude : '',                             // 2
    gps.accuracy_m != null ? gps.accuracy_m : '',                           // 3
    gps.source || '',                                                       // 4
    joinItems(matches, 'label'),                                            // 5
    joinItems(matches, 'id'),                                               // 6
    sanitizeItem(nearest.polygon_label),                                    // 7
    nearest.distance_m != null ? nearest.distance_m : '',                   // 8
    matches.length > 0 && matches[0].via_buffer ? 'true' : 'false',        // 9
    ovr.applied ? 'true' : 'false',                                        // 10
    sanitize(ovr.reason),                                                   // 11
    state.isManualMode ? 'true' : 'false',                                  // 12
    centroid.lat != null ? centroid.lat : '',                               // 13
    centroid.lon != null ? centroid.lon : ''                                // 14
  ]
  // 15=override_boundary, written only with an override, so metadata without
  // one keeps its 15 positions.
  if (ovr.applied) parts.push(ovr.boundary || '')

  try {
    setMetaData(parts.join('|'))
  } catch (e) {
    // The host can still accept a previous answer. A clear is the only
    // write allowed without current metadata. Keep the next fix/tap usable.
    console.error('geofence: metadata could not be written.', e)
    metadataWriteFailed = true
    cancelAutoAdvance()
    continueBtn.style.display = 'none'
    if (lastPublishedAnswer || fieldProperties.CURRENT_ANSWER) {
      setAnswer('')
      lastPublishedAnswer = ''
    }
    updateStatus('error', t('error_metadata_write'))
    return false
  }
  metadataWriteFailed = false
  if (answer !== undefined) {
    setAnswer(answer)
    lastPublishedAnswer = answer
  }
  return true
}

// CURRENT_ANSWER can be a snapshot taken when the field opened.
var lastPublishedAnswer = ''
var metadataWriteFailed = false

// =============================================================================
// UI HELPERS
// =============================================================================

function updateStatus(statusType, text) {
  // A denial or mode change can paint another message after a failed clear.
  if (metadataWriteFailed) {
    statusType = 'error'
    text = t('error_metadata_write')
  }
  statusBanner.className = 'status-banner status-' + statusType
  statusText.textContent = text
}

// A boundary-configuration failure is terminal: there is nothing to check against,
// so latch it. Without the latch, GPS keeps firing and runGeofenceCheck overwrites
// the specific diagnosis ("Invalid center value...") with a generic one.
function showError(message) {
  state.fatalError = true
  invalidateUnverifiableAnswer()
  updateStatus('error', message)
  recheckBtn.disabled = true
}

// A boundary configuration that cannot be parsed or loaded leaves nothing to
// check against, so any answer restored from a previous visit is now
// unverifiable. Leaving it in place let `constraint = . = 'true'` pass on a
// verdict this field can no longer compute — the P1.1 enforcement hole arriving
// by a different route. initialize() restores state.result and calls
// displayResult(), which also starts the auto-advance timer, so the form could
// advance on the stale answer without the enumerator touching anything.
//
// Read-only fields are the deliberate exception: they are a record of what was
// captured, not a live check, and must never be written to.
// True when there is any answer to clear, whether it came from this session, from
// restored metadata, or from the field itself.
function hasVerdictToClear() {
  if (state.result) return true
  if (state.override && state.override.applied) return true
  var answer = fieldProperties.CURRENT_ANSWER
  return answer != null && String(answer) !== ''
}

// Drops the verdict and any override, and removes both from the metadata. The
// recorded position, accuracy and source are deliberately left: they remain a
// true record of where the device was, and it is only the verdict that has become
// untrustworthy.
function clearVerdict() {
  accuracyBlocked = false
  state.result = null
  state.override = { applied: false, reason: null, timestamp: null }
  saveState('')
  cancelAutoAdvance()
  resetOverlayStyles()
  distanceInfo.textContent = ''
  updateNavigateLink(null)
  continueBtn.style.display = 'none'
  overrideBtn.style.display = 'none'
}

// A verdict restored from a previous visit has not been verified in this session.
// Starting a fresh GPS acquisition makes it provisional: until a fix arrives it is
// only a claim about where the device used to be. Leaving it in place let the form
// auto-advance on it, or let a manual Next satisfy `. = 'true'` even when
// the host never delivers a fresh fix.
//
// Unlike invalidateUnverifiableAnswer() this does not latch: a fix is expected
// shortly and will recompute normally.
function clearUnverifiedVerdict() {
  if (fieldProperties.READONLY) return
  // Re-check after a failed denial clear must also retry the metadata.
  if (!metadataWriteFailed && !hasVerdictToClear()) return
  clearVerdict()
}

function invalidateUnverifiableAnswer() {
  if (fieldProperties.READONLY) return
  if (answerInvalidated) return

  // The answer lives in the FIELD, not in this plug-in's metadata, so "nothing
  // restored from metadata" does not mean "nothing to clear". A non-blank
  // CURRENT_ANSWER with absent or malformed metadata still satisfies
  // `constraint = . = 'true'` if the enumerator navigates manually — reachable
  // from metadata written by an older version, a `default` on the field, or
  // externally edited response data.
  //
  // Checked rather than cleared unconditionally so a field that never had an
  // answer is not written to: stamping empty metadata onto every misconfigured
  // field would change what "never answered" looks like in the exported data.
  if (!hasVerdictToClear()) return

  answerInvalidated = true
  clearVerdict()
}

var HEIGHT_CAP_PX = 900
var contentExceedsCap = false

function getContentHeight() {
  // Sum offsetHeight of direct body children (stable, unlike getBoundingClientRect
  // which is viewport-relative and creates feedback loops when the iframe resizes).
  var children = document.body.children
  var totalHeight = 0
  for (var i = 0; i < children.length; i++) {
    var el = children[i]
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue
    if (el.offsetHeight === 0 || el.style.display === 'none') continue
    totalHeight += el.offsetHeight
    var style = window.getComputedStyle(el)
    totalHeight += parseInt(style.marginTop) || 0
    totalHeight += parseInt(style.marginBottom) || 0
  }
  var total = totalHeight + 16
  // Remember whether we had to clamp, so resizePluginHeight can turn on
  // internal scrolling instead of silently clipping the overflow away.
  contentExceedsCap = total > HEIGHT_CAP_PX
  return Math.min(total, HEIGHT_CAP_PX)
}

var lastSetHeight = 0
var parentIFrameReady = false

function resizePluginHeight() {
  var height = getContentHeight()

  // Set body height explicitly so any external height reader (iframeResizer)
  // sees our calculated height instead of Leaflet's inflated scrollHeight.
  // This MUST be set with "important" priority: style.css declares
  // `html, body { height: auto !important }`, and an important author
  // declaration beats a *normal* inline one. Without the priority flag the
  // height silently never applies, so the body is never constrained and the
  // overflow handling below has nothing to scroll.
  if (document.body.style.setProperty) {
    document.body.style.setProperty('height', height + 'px', 'important')
  } else {
    document.body.style.height = height + 'px'
  }

  // A long label, field media or a large legend can exceed the cap. Let the
  // body scroll internally in that case so nothing becomes unreachable; <html>
  // stays clipped, so Leaflet's inflated scrollHeight still cannot drive the
  // iframe height. Note this is driven by the measured total rather than by
  // scrollHeight, because overflow:clip forces scrollHeight === clientHeight.
  if (document.body.classList) {
    if (contentExceedsCap) {
      document.body.classList.add('content-overflow')
    } else {
      document.body.classList.remove('content-overflow')
    }
  }

  // Connect to iframeResizer as soon as it appears. This must run BEFORE the
  // unchanged-height early return below: iframeResizer normally loads after the
  // plug-in, so bailing out on a stable height meant auto-resize was never
  // disabled and the parent height was never set.
  if (window.parentIFrame) {
    var firstConnect = !parentIFrameReady
    parentIFrameReady = true
    if (typeof window.parentIFrame.autoResize === 'function') {
      window.parentIFrame.autoResize(false)
    }
    if (typeof window.parentIFrame.size === 'function' && (firstConnect || height !== lastSetHeight)) {
      window.parentIFrame.size(height)
    }
    lastSetHeight = height
    return
  }

  // Avoid thrashing — only resize if height actually changed
  if (height === lastSetHeight) return
  lastSetHeight = height

  if (window.frameElement) {
    window.frameElement.style.height = height + 'px'
  }
}

function initResizeWatcher() {
  // Immediate first resize
  resizePluginHeight()

  // Keep retrying until parentIFrame is available and we've set the height.
  // iframeResizer often loads after the plugin, so we must wait for it.
  var attempts = 0
  var interval = setInterval(function () {
    resizePluginHeight()
    attempts++
    // Stop once parentIFrame has been found and used, or after 30 seconds
    if (parentIFrameReady || attempts > 100) clearInterval(interval)
  }, 300)
}

// =============================================================================
// EVENT HANDLERS
// =============================================================================

function setupEventListeners() {
  // Re-check button
  recheckBtn.addEventListener('click', function () {
    // Only re-classify a position this session established. Otherwise Re-check
    // would turn a historical position back into a fresh-looking verdict, which
    // is the whole thing the clearing is meant to prevent — so re-acquire instead.
    if (state.gps && state.positionVerified) {
      runGeofenceCheck(state.gps.latitude, state.gps.longitude)
    } else if (!state.isManualMode) {
      stopGpsWatch()
      if (config.geopoint != null && config.geopoint !== '') {
        applyFormGeopoint(config.geopoint)
      } else {
        startGpsWatch()
      }
    }
  })

  // GPS center button
  gpsBtn.addEventListener('click', function () {
    if (state.gps) {
      map.setView([state.gps.latitude, state.gps.longitude], 17)
    }
  })

  // Manual point placement
  manualBtn.addEventListener('click', function () {
    enableManualMode()
  })

  useGpsBtn.addEventListener('click', function () {
    disableManualMode()
  })

  // Continue anyway (warning mode)
  continueBtn.addEventListener('click', function () {
    if (typeof goToNextField !== 'function') return

    // "Continue anyway" must NOT skip validation. Skipping it made mode='warning'
    // silently defeat the field's own constraint, so a form written with
    // `constraint = . = 'true'` still let an outside point through. The only
    // sanctioned bypass is an explicit override with a captured reason, which is
    // recorded in metadata and therefore auditable.
    var overrideCaptured = config.allowOverride &&
      state.override && state.override.applied && !!state.override.reason

    if (overrideCaptured) {
      goToNextField(true) // Skip validation — deliberate, reason-backed override
    } else {
      goToNextField() // Default validation: the form's constraint decides
    }
  })

  // Override
  overrideBtn.addEventListener('click', function () {
    if (!overrideAllowedNow()) {
      overrideBtn.style.display = 'none'
      return
    }
    overrideDialog.style.display = 'flex'
  })

  overrideCancelBtn.addEventListener('click', function () {
    overrideDialog.style.display = 'none'
    overrideReasonInput.value = ''
  })

  overrideConfirmBtn.addEventListener('click', function () {
    // The result may have turned inside while the dialog was open.
    if (!overrideAllowedNow()) {
      closeOverrideDialog()
      overrideBtn.style.display = 'none'
      return
    }
    var reason = overrideReasonInput.value.trim()
    if (reason) {
      applyOverride(reason)
      overrideDialog.style.display = 'none'
      overrideReasonInput.value = ''
    }
  })
}

function enableManualMode() {
  state.isManualMode = true
  accuracyBlocked = false
  stopGpsWatch()

  // Clear stale GPS result so a previous pass doesn't carry forward. The position
  // goes too: it may be a fix the accuracy rule rejected, and manual mode must not
  // let Re-check or a reopened draft classify it without a tap.
  state.result = null
  state.override = { applied: false, reason: null, timestamp: null }
  state.gps = null
  state.positionVerified = false
  saveState('')
  cancelAutoAdvance()
  gpsAccuracyEl.className = 'gps-accuracy'
  gpsAccuracyEl.textContent = ''

  manualBtn.style.display = 'none'
  useGpsBtn.style.display = 'inline-block'
  continueBtn.style.display = 'none'
  overrideBtn.style.display = 'none'
  distanceInfo.textContent = ''
  updateNavigateLink(null)
  updateStatus('loading', t('manual_prompt'))

  // Remove GPS marker
  if (gpsMarker) {
    map.removeLayer(gpsMarker)
    gpsMarker = null
  }
  if (gpsAccuracyCircle) {
    map.removeLayer(gpsAccuracyCircle)
    gpsAccuracyCircle = null
  }

  // Reset boundary highlighting
  resetOverlayStyles()

  // Enable map click
  map.on('click', onMapClick)
}

function disableManualMode() {
  state.isManualMode = false
  accuracyBlocked = false

  // Clear stale manual result so a previous pass doesn't carry forward. The
  // tapped point goes too, so the metadata never pairs it with GPS mode.
  state.result = null
  state.override = { applied: false, reason: null, timestamp: null }
  state.gps = null
  state.positionVerified = false
  saveState('')
  cancelAutoAdvance()

  useGpsBtn.style.display = 'none'
  manualBtn.style.display = config.allowManualPoint ? 'inline-block' : 'none'
  continueBtn.style.display = 'none'
  overrideBtn.style.display = 'none'
  distanceInfo.textContent = ''
  updateNavigateLink(null)
  updateStatus('loading', t('acquiring'))

  // Remove manual marker
  if (manualMarker) {
    map.removeLayer(manualMarker)
    manualMarker = null
  }

  // Reset boundary highlighting
  resetOverlayStyles()

  // Disable map click
  map.off('click', onMapClick)

  // A failed clear must remain visible until the next action.
  if (metadataWriteFailed) return

  // Reuse a supplied geopoint when leaving manual mode, including on older
  // Collect versions that cannot supply a device fix to the plug-in.
  if (config.geopoint != null && config.geopoint !== '') {
    applyFormGeopoint(config.geopoint)
  } else {
    startGpsWatch()
  }
}

function onMapClick(e) {
  var lat = e.latlng.lat
  var lon = e.latlng.lng

  state.gps = {
    latitude: lat,
    longitude: lon,
    accuracy_m: 0,
    timestamp: new Date().toISOString(),
    source: 'manual'
  }
  // Placed deliberately, here, now.
  state.positionVerified = true

  setManualMarker(e.latlng)

  gpsAccuracyEl.textContent = t('manual_adjust')

  runGeofenceCheck(lat, lon)
}

// An override can only be recorded for a result that is outside, or for a fix
// that failed the accuracy check.
function overrideAllowedNow() {
  if (!config.allowOverride || fieldProperties.READONLY) return false
  return (state.result && !state.result.inside) || (!state.result && accuracyBlocked)
}

function closeOverrideDialog() {
  overrideDialog.style.display = 'none'
  overrideReasonInput.value = ''
}

function applyOverride(reason) {
  state.override = {
    applied: true,
    reason: reason,
    timestamp: new Date().toISOString(),
    boundary: state.boundaryFingerprint || null
  }

  // Answer set to 'override' so the form can proceed when the constraint
  // allows it (e.g. `. = 'true' or . = 'override'`). Write the override details
  // before the answer so the host observes the same decision in both.
  if (saveState('override')) displayOverride(reason)
}

function displayOverride(reason) {
  var excerpt = reason.length > 50 ? reason.substring(0, 50) + '...' : reason
  updateStatus('override', t('override_applied', { reason: excerpt }))

  // Hide override buttons
  continueBtn.style.display = 'none'
  overrideBtn.style.display = 'none'
}

function cancelAutoAdvance() {
  if (autoAdvanceTimer) {
    clearInterval(autoAdvanceTimer)
    autoAdvanceTimer = null
    // Remove any visible countdown text
    var countdownEl = statusBanner.querySelector('.countdown-text')
    if (countdownEl) countdownEl.remove()
  }
}

function startAutoAdvance() {
  if (autoAdvanceTimer) return // Already running

  // Read-only fields render saved state passively. displayResult() is what paints
  // that state and it is also what starts auto-advance, so without this guard
  // simply LOOKING at a saved inside result navigated the form. Guarding here
  // rather than at the call site closes the path for any future caller too.
  if (fieldProperties.READONLY) return

  // A bundled boundary file is still in flight. Restoring a saved result paints
  // it — and would start this countdown — before the file has had a chance to
  // fail, which is a race the form could lose: advance on the old answer, then
  // discover there are no boundaries. Wait for the load to resolve; a successful
  // one runs a real check, which starts the countdown through the normal path.
  if (state.boundariesPending) return

  // Same reasoning for position: while a fresh fix is still being acquired there
  // is nothing verified to advance on. A completed check clears this flag first,
  // so the normal path is unaffected.
  if (state.gpsVerifying) return

  var countdown = 2
  var countdownEl = document.createElement('div')
  countdownEl.className = 'countdown-text'
  countdownEl.textContent = t('countdown', { seconds: countdown })
  statusBanner.appendChild(countdownEl)

  autoAdvanceTimer = setInterval(function () {
    countdown--
    if (countdown > 0) {
      countdownEl.textContent = t('countdown', { seconds: countdown })
    } else {
      clearInterval(autoAdvanceTimer)
      autoAdvanceTimer = null
      countdownEl.remove()
      if (typeof goToNextField === 'function') {
        goToNextField()
      }
    }
  }, 1000)
}

// =============================================================================
// REQUIRED SCTO CALLBACKS
// =============================================================================

function clearAnswer() {
  if (fieldProperties.READONLY) return

  accuracyBlocked = false
  closeOverrideDialog()
  state.result = null
  state.override = { applied: false, reason: null, timestamp: null }
  cancelAutoAdvance()

  // Leave manual mode as well. Without this the status below claims GPS is
  // being acquired while the field is still in manual mode with the old point
  // on the map.
  if (state.isManualMode) {
    state.isManualMode = false
    if (map) map.off('click', onMapClick)
  }
  if (manualMarker && map) {
    map.removeLayer(manualMarker)
    manualMarker = null
  }
  state.gps = null
  saveState('')

  // Reset boundary highlighting
  resetOverlayStyles()

  distanceInfo.textContent = ''
  updateNavigateLink(null)
  gpsAccuracyEl.textContent = ''
  gpsAccuracyEl.className = 'gps-accuracy'
  continueBtn.style.display = 'none'
  overrideBtn.style.display = 'none'
  useGpsBtn.style.display = 'none'

  if (state.fatalError) {
    // Nothing to check against; don't claim GPS is being acquired.
    manualBtn.style.display = 'none'
    resizePluginHeight()
    return
  }

  manualBtn.style.display = config.allowManualPoint ? 'inline-block' : 'none'
  updateStatus('loading', t('answer_cleared_acquiring'))

  // Actually restart acquisition so the status message above is true.
  // stopGpsWatch() first: clearAnswer can be called while a watch is already
  // running, and starting a second one would leak the first.
  stopGpsWatch()
  if (metadataWriteFailed) return
  if (config.geopoint != null && config.geopoint !== '') {
    applyFormGeopoint(config.geopoint)
  } else {
    startGpsWatch()
  }
}

function setFocus() {
  if (!map) return
  map.invalidateSize()
  if (shouldFitOfflineVectors()) {
    // Collect can assign the final field width before invoking this hook.
    // Refit untouched offline views at that size and keep an adjusted view.
    if (!offlineViewInteracted) fitVectorBounds()
    return
  }
  if (state.gps) {
    map.setView([state.gps.latitude, state.gps.longitude], 16)
  }
}

// Handle HTML entities in label/hint
function unEntity(str) {
  return str.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
}

if (fieldProperties.LABEL) {
  document.querySelector('.label').innerHTML = unEntity(fieldProperties.LABEL)
}
if (fieldProperties.HINT) {
  document.querySelector('.hint').innerHTML = unEntity(fieldProperties.HINT)
}

// =============================================================================
// START
// =============================================================================

// Wait for DOM and libraries to be ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize)
} else {
  initialize()
}
