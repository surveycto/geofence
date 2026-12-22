# Geofence: advanced usage

[← Back to the README](../../README.md)

The [README](../../README.md) covers the common case: a *geopoint* field, a boundary from a *calculate* field or a centre and a radius, and a *constraint* that enforces the result. This document covers everything else — every parameter in full, the boundary formats and how to ship large ones, audited overrides, and the complete metadata reference.

## Contents

* [Full parameter reference](#full-parameter-reference)
* [Privacy and security](#privacy-and-security)
* [Online imagery and attribution](#online-imagery-and-attribution)
* [Offline basemaps](#offline-basemaps)
* [Boundary sources](#boundary-sources)
  * [Polygon formats](#polygon-formats)
  * [Bundling a boundary file](#bundling-a-boundary-file)
  * [How much can a parameter carry?](#how-much-can-a-parameter-carry)
  * [Radius mode](#radius-mode)
* [Reference points](#reference-points)
* [Navigation link](#navigation-link)
* [Enforcing the check](#enforcing-the-check)
  * [Why *required* = yes matters](#why-required--yes-matters)
  * [Allowing an override](#allowing-an-override)
  * [The location-gate pattern](#the-location-gate-pattern)
* [Plug-in metadata](#plug-in-metadata)

See also [Translating the interface](translations.md) and [Known limitations](limitations.md).

## Full parameter reference

| Parameter | Required | Type | Default | Description |
|-----------|----------|------|---------|-------------|
| `polygons` | One of `polygons` / `polygons_file` / `center`+`radius_meters` is required | string | — | Polygon boundary data. Accepts GeoJSON, SurveyCTO geoshape, KML, or a [list of named areas](#list-of-named-areas) (auto-detected). See [Polygon formats](#polygon-formats) |
| `polygons_file` | See `polygons` | string | — | Filename of a `.js` boundary file bundled in the plug-in zip. Takes precedence over `polygons`. See [Bundling a boundary file](#bundling-a-boundary-file) |
| `center` | With `radius_meters` | string | — | Centre of a circular geofence, as a SurveyCTO geopoint string (`lat lon [alt accuracy]`). See [Radius mode](#radius-mode) |
| `lat`, `lng` | Alternative to `center` | number, number | — | The centre as two numbers. Supply both as numbers within latitude ±90 and longitude ±180. A valid pair takes precedence over `center` |
| `radius_meters` | With `center` | number | — | Radius of the circular geofence, in metres. Must be greater than 0 |
| `center_label` | No | string | `Radius zone` | Label for the radius zone in the legend and in `matched_label` / `nearest_label` |
| `geopoint` | For GPS checks on Collect versions older than 2.86.0, or when the field reports a permission denial | string | — | SurveyCTO geopoint string (`lat lon [alt accuracy]`). A supplied point takes precedence over device GPS. With strict mode and an explicit `min_accuracy`, a supplied point must include positive accuracy. See [Location and map gestures](limitations.md#location-and-map-gestures) |
| `mode` | No | string | `strict` | All modes record the result when the check can run. Only strict mode applies the accuracy gate. Warning mode also offers “Continue anyway”, and the constraint still applies. [Enforcing the check](#enforcing-the-check) |
| `buffer_meters` | No | number | `0` | Buffer distance in metres applied to polygons |
| `allow_manual_point` | No | boolean | `false` | Allow manual point placement on map. Choosing *Place manually* sets aside the previous location until a tap. Only a tapped point is exempt from `min_accuracy` |
| `allow_override` | No | boolean | `false` | Allow override with reason capture |
| `min_accuracy` | No | number | — | Accuracy threshold in metres for a device fix or a supplied geopoint. Use a non-negative number. `0` is honoured literally |
| `gps_timeout_seconds` | No | number | `25` | Seconds before the field reports that it has no device fix and offers any configured fallback. The watch keeps running so a late fix can update the result. `0` disables the timer |
| `online_url` (alias `tile_url`) | No | string | — | Raster XYZ tile URL template using `{z}`, `{x}` and `{y}`. When set, the layer switcher adds a Custom option. Set `default_layer='custom'` to load it initially. See [Online imagery and attribution](#online-imagery-and-attribution) |
| `online_maxzoom` | No | integer | `19` | Maximum zoom of the `online_url` layer, `1`-`22`. Streets and Satellite are fixed at 19 |
| `online_opacity` | No | number | `1` | Opacity of every online layer, `0` to `1` |
| `online_attribution` | No | string | `Custom tiles` | Attribution shown for the `online_url` layer. Rendered as literal text |
| `default_layer` | No | string | `streets` | `streets`, `satellite`, `custom` (requires `online_url`) or `none`. Case and surrounding spaces are ignored. Unrecognised values fall back to streets with a console warning when online layers are used. `none` disables online and offline tiles and the layer switcher, taking precedence over `online_url`, `tile_url`, `prefer` and `basemap`. See [Privacy and security](#privacy-and-security) |
| `height` | No | integer | stylesheet (`300`) | Requested map height in pixels, `200`-`1400`. Hosts with gesture control cap the visible height on short screens |
| `basemap` | No | string | `none` | MBTiles or PMTiles source. Set `media` to use the first populated field media slot in image, audio, video order, or choose one slot with `media:image`, `media:audio` or `media:video`. A filename bundled in the plug-in zip or an HTTP(S) URL also works. See [Offline basemaps](#offline-basemaps) |
| `prefer` | No | string | `online` | `online`: try online tiles first, then the configured archive if the online layer fails or stalls. `offline`: use only the configured archive and hide the layer switcher. If no basemap can be displayed, the location check still runs |
| `online_timeout` | No | number | `3000` | Milliseconds without any online tile before the offline tiles are loaded as the fallback (`prefer=online`). `0` disables the timer. Tile errors still trigger the fallback after a brief delay |
| `base_order` | No | string | `offline\|online` | Bottom-to-top stacking of the two base layers when both are present |
| `maxzoom` | No | integer | Archive maximum | Optional cap on offline data zoom, `0`–`22`. A value below the archive’s minimum shows a notice |
| `offline_attribution` | No | string | Archive attribution, otherwise `Offline map tiles` | Override the attribution displayed for the offline archive. Rendered as literal text |
| `show_distance` | No | boolean | `true` | Show distance to nearest boundary when outside |
| `points` | No | string | — | Reference markers to draw on the map. **Display only** — no effect on the result or metadata. See [Reference points](#reference-points) |
| `show_navigate` | No | boolean | `false` | Show a "Directions to …" link to the focus zone's centroid. Opens Google Maps **outside the form** and needs a connection — see [Navigation link](#navigation-link) |
| `zoom` (alias `zoom_level`) | No | integer | — | Initial map zoom level, `0`–`19`. The first fix, or the offline refit, re-frames the map afterwards |
| `auto_advance` | No | boolean | `false` | Auto-advance on successful check |
| `outside_label` | No | string | — | Custom outside status message. Shorthand for `strings.outside` |
| `inside_label` | No | string | — | Custom inside message (use the `{polygon}` placeholder, replaced everywhere it appears). Shorthand for `strings.inside` |
| `strings` | No | JSON object | — | Overrides for any user-facing text. See [Translating the interface](translations.md) |

**Pass `${field}` references unquoted** — `polygons=${area}`, not `polygons='${area}'`. SurveyCTO
does not expand a reference inside quotes; the plug-in would receive the literal text `${area}`
and refuse it with a visible error. Every example in these documents is written unquoted.

The numbers used for the verdict must be complete and finite. Use non-negative metres for `buffer_meters` and `min_accuracy`, a positive `radius_meters`, and both coordinates for `lat`/`lng`. A supplied `center` or `geopoint` must have the expected coordinate format. Latitude must be within ±90 and longitude within ±180. A supplied altitude must be numeric and a supplied accuracy must be non-negative. An invalid value, including a number with trailing units, leaves the verdict blank with a reason.

Display and timer settings log a console warning when corrected. Zoom, height and opacity use their documented bounds. Integer settings drop the fractional part. A malformed display value such as `height='400px'` uses the default. Negative or malformed timeouts also use the default. These adjustments preserve a saved position, accuracy and source.

**Aliases.** `tile_url` and `zoom_level` still work, as other names for `online_url` and
`zoom`. When both names for a parameter are given, `online_url` or `zoom` wins and the
plug-in logs a warning.

**Giving the centre.** `center` takes a SurveyCTO geopoint, latitude first, so a *geopoint*
field or a `pulldata()` column passes straight in. A value written as `lon,lat` is refused
(`Invalid center value`). `lat` and `lng` are an alternative for when the two numbers come
from separate fields. If you give both forms, a valid `lat` and `lng` pair wins.

**Note on boolean parameters.** `allow_manual_point`, `allow_override` and `auto_advance`
are enabled only by the exact string `'true'` — for example
`allow_manual_point='true'`. Any other value (`1`, `yes`, `TRUE`) is treated as `false`.

**An unrecognised `mode`** (a typo such as `'Strict'`) falls back to `strict` and logs a
console warning. It fails closed — it will not silently behave like `info`.

## Privacy and security

The background map is loaded from the internet as map tiles. Each tile request tells the tile provider the area on screen, and so the respondent's approximate location, along with the device's IP address. Set `default_layer='none'` to turn off all tile requests: the boundary, position and result still work on a plain background. OpenStreetMap's [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) may also block requests from a plug-in, so for production use consider `none` or your organisation's own tile server. See [Known limitations](limitations.md#privacy-map-tiles-disclose-the-respondents-approximate-location).

A boundary file bundled in the plug-in ZIP with `polygons_file` is loaded as a script and runs with the plug-in's trust. Bundle only files you wrote or have reviewed. See [Bundling a boundary file](#bundling-a-boundary-file).

## Online imagery and attribution

The layer switcher offers OpenStreetMap Streets, Esri World Imagery Satellite and, when you supply an `online_url`, Custom. `default_layer='custom'` opens your imagery first and leaves the built-in choices in the switcher. Choose `prefer='offline'` with a form attachment to skip all online layers, or `default_layer='none'` to skip all basemaps.

Esri’s World Imagery item lists its Master License Agreement and describes data collection and editing for ArcGIS apps. It directs offline imagery exports to a separate service intended for that purpose. For a Geofence deployment, use imagery covered by your organisation’s agreement and confirm whether your use needs a licensed account or credentials. [World Imagery item terms](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) · [Esri service terms](https://www.esri.com/en-us/legal/terms/web-site-service)

Supply your provider’s authorised keyed HTTPS raster template in `online_url`, with the key in the location your provider documents. Select `default_layer='custom'` and pass the provider’s current attribution text in `online_attribution`. A key in a tile URL is readable by the form client. Use a client-facing tile credential scoped for the deployment and test any referrer restrictions in Collect and web forms. [Esri API key credentials](https://developers.arcgis.com/documentation/security-and-authentication/api-key-authentication/api-key-credentials/location-platform/)

For a provider that accepts a `token` query parameter, use this appearance pattern with your authorised endpoint, key and credit.

```text
custom-geofence(polygons=${area}, default_layer='custom', online_url='https://tiles.example.org/{z}/{x}/{y}.png?token=YOUR_TILE_KEY', online_attribution='Provider credit')
```

Esri asks apps to credit Esri and the imagery providers. For a custom layer, get the current credit from the service’s `copyrightText` or `attribution` metadata. The built-in World Imagery service credits Esri, Vantor, Earthstar Geographics and the GIS User Community. [Esri attribution requirements](https://developers.arcgis.com/terms/attribution/) · [World Imagery service metadata](https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer)

## Offline basemaps

1. Upload the raster `.mbtiles` or `.pmtiles` archive as a form attachment.
2. Put its filename in `media:image` on the Geofence text field. Add `basemap='media', prefer='offline'` alongside the field's boundary and optional location parameters. The archive's media slot is used for the map. Other field media still display normally.
3. Download the form with its attachments and test it offline on your Collect devices. Web forms need a connection. With `prefer='offline'` they download and show the attached archive when the field opens. With the default they show online tiles and load the archive only if those fail. If no online tiles arrive before `online_timeout`, Geofence also tries the archive.

Leave `maxzoom` unset to use the archive’s maximum data zoom. Set it only to cap the detail available from that archive. You can zoom out to the world. Below the archive layer’s display range, the boundaries and position remain visible on a plain background. Geofence strips markup from the archive credit, displays up to 160 characters, and falls back to `Offline map tiles` when the credit is empty. Supply `offline_attribution='Your provider credit'` whenever you need to supply or override the credit.

Leave `default_layer` at its default `streets` to allow the archive to render. `prefer='offline'` skips the online layers. `default_layer='none'` disables all basemap loads, including the attached archive. Use `basemap='none'` to leave online tiles available without an offline source. The field shows a notice for an unusable archive or for a view outside its coverage at a zoom where tiles should be visible. An MBTiles file larger than the tested 27,561,984 bytes triggers a dismissible notice while loading continues. Larger files may be slow or fail on phones with less memory. Boundaries and the location check remain usable.

Both formats accept PNG, JPEG and WebP rasters. PMTiles v3 can also carry vector tiles. Convert PMTiles v2 to v3, and convert vector MBTiles (`pbf` or `mvt`) to PMTiles v3. Geofence detects the archive by its file signature. Use the standard `.mbtiles` or `.pmtiles` extension when uploading attachments.

Build the archive from your own tiles or from a source whose terms allow offline use and distribution with forms. The OpenStreetMap public raster tile service prohibits bulk downloads for offline use. Esri documents a separate World Imagery layer for offline export in ArcGIS applications. [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/#4-prohibited-bulk-downloading-scraping-and-offline-use) · [Esri World Imagery for Export](https://www.arcgis.com/home/item.html?id=226d23f076da478bba4589e7eae95952)

### Convert MBTiles to PMTiles on a computer

Install the Protomaps `pmtiles` CLI once. [Downloads](https://github.com/protomaps/go-pmtiles/releases)

Run the command locally with your input and output filenames.

```sh
pmtiles convert survey-area.mbtiles survey-area.pmtiles
```

Attach the resulting `.pmtiles` file to the form using the same `basemap` setup. Conversion changes the archive format and preserves the tiles. A PMTiles attachment still uses memory for the whole archive, but it avoids loading a SQLite database on the device. There is no guaranteed reduction in file size. For large archives, see [Offline archive size and memory](limitations.md#offline-archive-size-and-memory). [Protomaps CLI reference](https://docs.protomaps.com/pmtiles/cli)

## Boundary sources

### Polygon formats

The plug-in auto-detects the polygon format:

- If the value starts with `{` or `[`, it is parsed as **GeoJSON**
- If the value starts with `<`, it is parsed as **KML**
- If the value contains `|` or `:`, it is parsed as a **list of named areas** (`name:colour:geostring`)
- Otherwise, it is parsed as a single **SurveyCTO geoshape**

Whatever the format, a boundary the plug-in cannot trust produces **no answer and a specific,
visible reason** — never a partial or silently wrong boundary. See
[When boundary data is refused](#when-boundary-data-is-refused).

#### GeoJSON

Supply a FeatureCollection, a single Feature, or a bare Polygon or MultiPolygon. The reader skips point and line features with a console warning. One malformed polygon, including an invalid ring or MultiPolygon part, invalidates the whole input. If no usable polygons remain, the field gives no verdict. Coordinates use **longitude-first** order: `[lon, lat]`.

Each Feature can have these properties:

- `label` (string): Display name for the polygon
- `id` (string): Identifier for the polygon
- `color` (string): Polygon colour, **strictly `#RRGGBB`**. Named colours, `rgb()`,
  3-digit and 8-digit hex are rejected and fall back to the built-in palette, with a
  console warning. `fill`, `stroke`, `marker-color` and `_color` are accepted as aliases,
  under the same rule

Example:

```json
{
  "type": "FeatureCollection",
  "features": [{
    "type": "Feature",
    "properties": { "label": "Plot 3", "id": "plot_3", "color": "#3388ff" },
    "geometry": {
      "type": "Polygon",
      "coordinates": [[[28.28, -15.42], [28.29, -15.42], [28.29, -15.43], [28.28, -15.43], [28.28, -15.42]]]
    }
  }]
}
```

#### SurveyCTO geoshape

Semicolon-separated points with **latitude-first** coordinates: `lat lon alt accuracy;...`

Example:

```
-15.42 28.28 0 0;-15.42 28.29 0 0;-15.43 28.29 0 0;-15.43 28.28 0 0;-15.42 28.28 0 0
```

The plug-in automatically swaps lat/lon to GeoJSON order and closes the polygon if needed. You can pipe a *geoshape* or *geotrace* field value directly into the `polygons` parameter with no conversion needed.

A single geoshape describes one polygon and may contain only digits, `.`, `-`, whitespace and `;`; each latitude and
longitude must be a plain decimal within range; and there must be at least three distinct
points. Anything else is refused with a reason naming the offending token — for example
`Boundary data is not a single geoshape (found ",")` for comma-separated coordinates. To pass several areas, use a GeoJSON `FeatureCollection`
or the list of named areas below.

Because the format carries no names, each polygon is labelled positionally: `Zone 1` /
`zone_1`, `Zone 2` / `zone_2`, and so on. Those labels appear in the legend **and** in
metadata indices 5, 6 and 7. See
[Polygon names carry only as far as the input format allows](limitations.md#polygon-names-carry-only-as-far-as-the-input-format-allows).

#### List of named areas

One or more areas in a single line of text, each with a name and, if you want, a colour.
Separate the parts of a record with `:` and the records with `|`:

```
name:colour:geostring|name:colour:geostring|...
```

| Part | Rule |
|---|---|
| `name` | Trimmed; must not be empty; must be unique across the records (two names that collapse to the same id — `Area A` and `area-a` — also count as duplicates). May not contain `:` or `\|`, which are the separators. |
| `colour` | Exactly `#RRGGBB`. Optional: `name:geostring` takes a colour from the built-in palette. |
| `geostring` | `lat lon alt acc;...`, as a *geoshape* field stores it — the same rules as above. Always the last `:`-segment. |

A record may also be a bare geostring, so `geostring|geostring` is two positionally
labelled zones. The name becomes the label (metadata 5 and 7) and, lower-cased with runs of
spaces and ASCII punctuation replaced by `_`, the id (metadata 6): `South Field` → `south_field`.

Example with two areas:

```
Area A:#8e44ad:-33.909900 18.407100 0 0;-33.909900 18.417100 0 0;-33.919900 18.417100 0 0;-33.919900 18.407100 0 0|Area B:#16a085:-33.909900 18.431100 0 0;-33.909900 18.441100 0 0;-33.919900 18.441100 0 0;-33.919900 18.431100 0 0
```

**One bad record refuses the whole input.** The plug-in does not validate some zones and
quietly drop others, because a zone that is missing is a zone the check can never match. The
reason names the record: `Boundary record 2 ("North") duplicates record 1 ("North").`

#### KML

A KML document may mix polygon placemarks with pins and lines. The reader skips pins and lines with a console warning. A malformed polygon or ring invalidates the whole boundary. A document with only pins and lines gives no verdict. Coordinates are longitude first, with optional altitude. A placemark name becomes the zone label. This example defines one closed ring.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>Plot 3</name>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>28.28,-15.42,0 28.29,-15.42,0 28.29,-15.43,0 28.28,-15.43,0 28.28,-15.42,0</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>
```

Paste the text inside single quotes in the `calculation` cell of a `calculate` row named `assigned_area`, then pass `polygons=${assigned_area}`. For a bundled KML boundary, see [Bundling a boundary file](#bundling-a-boundary-file).

#### When boundary data is refused

Every parser fails closed: the field shows an error banner, writes **no answer**, and clears
any answer a previous visit left behind (so *required* = yes blocks the form — see
[Enforcing the check](#enforcing-the-check)). Where the plug-in can tell what went wrong it
says so, and every message is translatable through `strings`:

| Reason (`strings` key) | Shown when |
|---|---|
| `error_not_single_geoshape` — `Boundary data is not a single geoshape (found "…")` | a geoshape or record geostring contains a character or token that is not part of one — a `\|`, a comma, a letter, `-15.4.2` |
| `error_geoshape_points` | fewer than three distinct points |
| `error_geoshape_range` | a latitude outside ±90 or a longitude outside ±180 |
| `error_record_empty`, `error_record_name_empty`, `error_record_parts`, `error_record_colour`, `error_record_duplicate`, `error_record_geostring` | a record in a list of named areas is empty, has an empty name, more than three `:` parts, a colour that is not `#RRGGBB`, a repeated name, or a geostring that fails the rules above (`Boundary record 2: …`) |
| `error_geojson_feature`, `error_geojson_part` | a malformed feature, polygon ring or MultiPolygon part. The reason gives its position. Recognised point and line features are skipped |
| `error_kml_invalid`, `error_kml_placemark`, `error_kml_polygon` | a malformed KML document, placemark or polygon, including a polygon coordinate or ring. Pin and line placemarks are skipped |
| `error_invalid_boundary` | boundary data in no recognised format or another boundary loading error |
| `error_no_polygons`, `error_no_polygons_found` | nothing configured; a payload with no polygon geometry |
| `error_radius_no_center`, `error_center_no_radius`, `error_invalid_center` | a half-configured or unparseable radius zone |
| `error_boundary_file_name`, `error_boundary_file_missing`, `error_boundary_file_empty` | a `polygons_file` that is not a bundled `.js` name, cannot be loaded, or sets nothing |

### Bundling a boundary file

When the same boundary set applies to every submission — a district, a park, a national
administrative layer — you can ship it inside `geofence.fieldplugin.zip` instead of squeezing
it through a parameter string:

```
custom-geofence(polygons_file='districts.js', geopoint=${my_loc})
```

Extract the release ZIP and place your boundary JavaScript file alongside `script.js` at the root. Increase `version` in `manifest.json` so SurveyCTO refreshes its cached copy. Zip those files with no enclosing directory and attach the rebuilt `geofence.fieldplugin.zip` to the form.

**A boundary file is code, with the same trust as the plug-in.** It is executed, not read,
so it can run arbitrary JavaScript inside the form. Bundle only boundary files you authored
or have reviewed. See
[Security: a bundled boundary file is code](limitations.md#security-a-bundled-boundary-file-is-code).

The bundled file must be **JavaScript** that assigns the payload to a global:

```js
// districts.js — placed alongside script.js, inside geofence.fieldplugin.zip
window.GEOFENCE_POLYGONS = { "type": "FeatureCollection", "features": [ /* … */ ] }
```

The payload may be a GeoJSON **object**, or a **string** in any format `polygons` accepts —
so a KML file works by wrapping its text:

```js
window.GEOFENCE_POLYGONS = "<?xml version=\"1.0\"?><kml>…</kml>"
```

**Why JavaScript and not `.geojson`?** Android Collect testing confirmed that
`<script src>` loads bundled boundary files on the plug-in's `file://` origin. Direct
`fetch()` and `XMLHttpRequest` reads of those bundled boundary files failed in that test.
**`.kmz` is unsupported** because it is a
binary zip, and there is no CORS-exempt way to read bytes.

Notes:

- The filename must follow SurveyCTO's rule for files inside a plug-in zip — letters, digits,
  `.`, `-`, `_`, starting with a letter, at most 100 characters — and end in `.js`. Anything
  else (a path, a URL, a `.geojson`) is rejected with an error and no answer.
- If both `polygons` and `polygons_file` are given, the file wins and a console warning is
  logged.
- A missing file, a file that sets nothing, or a payload that is not usable boundary data
  all show an error and write **no answer**, clearing anything a previous visit left behind.
  That covers the wrong shape as well as unparseable text: the file is executed, so
  `window.GEOFENCE_POLYGONS` can be set to any JavaScript value at all, and one that is not
  recognisable boundary data is refused rather than half-loaded. Pair the field with
  *required* = yes.

### How much can a parameter carry?

The plug-in itself is not the constraint: 100 polygons × 500 vertices (1.2 MB of GeoJSON)
parses, buffers, draws and produces a first result in ~120 ms on desktop Chromium. The
transport is the constraint:

| Route | Practical ceiling |
|---|---|
| Literal string in a *calculate* | ~32,000 characters (Excel's cell limit) — roughly one 1,300-vertex polygon, or ~30 simple zones |
| `pulldata()` from a CSV column | no cell cap; comfortable to a few hundred KB |
| `polygons_file` | limited only by bundle size and device memory |

Whatever you pass is parsed, buffered and drawn on the UI thread before the first check, so a
low-end Android device will be several times slower than the figures above. Passing only the
polygons relevant to the current assignment is still the best advice. See
[Performance with many polygons](limitations.md#performance-with-many-polygons).

### Radius mode

For a simple "within N metres of this point" fence you do not need a polygon at all.
Give the plug-in a centre and a radius:

|type|name|label|appearance|constraint|required|
|:--|:--|:--|:--|:--|:--|
|geopoint|my_loc|Collect your location|maps||yes|
|text|at_site|Confirm you are on site|`custom-geofence(center=${site_point}, radius_meters='250', geopoint=${my_loc})`|`. = 'true'`|yes|

`center` takes a **SurveyCTO geopoint string** — `lat lon` with optional altitude and
accuracy, space-separated and latitude-first — so you can pipe a *geopoint* field or a
`pulldata()` column straight in:

```
-15.41 28.29 1280.0 5.0
```

The inside test is a true great-circle distance from the centre
(`turf.distance(point, center) <= radius_meters`). The circle drawn on the map is display
only; the result never depends on how many segments Leaflet uses to draw it.

**Radius and polygons compose.** Supply both and the point is inside when it is inside the
radius **or** inside any polygon. A radius match reports `matched_label` = `center_label`
(default `Radius zone`) and `matched_id` = `radius_zone`.

`buffer_meters` applies to the radius too, so a point between `radius_meters` and
`radius_meters + buffer_meters` matches with `via_buffer` = `true`.

`nearest_distance` is the distance to the circle's **edge** — `distance − radius` when
outside, `radius − distance` when inside — matching the unsigned convention used for
polygons. Use index 0 (`inside`) to tell the two apart.

**Half-configured radius fails closed.** `center` without a positive `radius_meters`,
`radius_meters` without `center`, or a `center` that is not a valid geopoint all produce an
error banner and **no answer**, rather than silently checking a smaller area than you
intended. Pair the field with *required* = yes so that empty answer blocks
(see [Enforcing the check](#enforcing-the-check)).

## Reference points

`points` draws labelled markers on the map so enumerators can see landmarks — households,
water points, the site office — alongside the boundary they are being checked against.

**It is display only.** It does not affect the inside/outside result, the answer, or any
metadata field.

Two formats are accepted:

```
points=${household_locations}                       # GeoJSON Point features
points='-15.415 28.285 0 0;-15.412 28.295 0 0'      # SurveyCTO geopoints, ';'-separated
```

GeoJSON `Point` features may carry `label` (or `name` / `Name` / `title`), shown as a tooltip
on tap, and `color`, subject to the same strict `#RRGGBB` rule as polygon colours. A single
`Feature`, a bare `Point` geometry and a plain array are all accepted as well as a
`FeatureCollection`.

Markers are included in the map's auto-fit, so they are visible without panning. Non-`Point`
geometries are ignored, and an unparseable entry is skipped with a console warning rather than
failing the check.

## Navigation link

With `show_navigate='true'` the plug-in renders a link under the legend pointing at the focus
zone's centroid:

```
https://www.google.com/maps/dir/?api=1&destination=<centroid_lat>,<centroid_lon>
```

Useful for "you are not at the right place — here is how to get there". Three caveats:

- It **leaves the form.** The link opens in an external browser or maps app; the enumerator
  has to come back to Collect afterwards.
- It **needs a connection**, unlike the rest of the plug-in. Offline the destination
  coordinate is still correct and still in metadata index 13/14 — only the link fails.
- Whether `target="_blank"` actually opens anything **depends on the host WebView**. This has
  not been confirmed on Android Collect or iOS Collect. If it does nothing on your devices,
  read indices 13 and 14 in the form instead and build your own instruction text.

The centroid is written to metadata whether or not `show_navigate` is on.

## Enforcing the check

SurveyCTO uses the field’s *required* setting to block a blank answer and its *constraint* to validate a recorded `true`, `false` or `override`. Strict mode can leave the field blank when a fix fails the accuracy gate. A required field then blocks advancement even if the form has no constraint.

**Strict — inside only.**

|type|name|label|appearance|constraint|constraint message|required|
|:--|:--|:--|:--|:--|:--|:--|
|text|geo_check|Verify your location|`custom-geofence(polygons=${area}, geopoint=${my_loc})`|`. = 'true'`|You must be inside your assigned area to continue.|yes|

### Why *required* = yes matters

An editable Geofence field leaves the answer blank in the following cases.

- The boundary is missing or has no polygons, a polygon or ring is malformed, or a geoshape or a list of named areas fails validation. The table above lists the individual parser errors. A rejected bundle filename, missing script, empty payload or invalid bundled boundary has the same effect.
- The radius or centre is missing from a radius zone, or a verdict parameter is invalid. This includes invalid `buffer_meters`, `min_accuracy`, `radius_meters`, `lat`/`lng`, `center` and `geopoint`.
- Leaflet or Turf fails to load.
- There is no usable position. A denied location request, a GPS watch still waiting for a fix, or manual placement awaiting a tap leaves the field unanswered.
- Strict mode suppresses a fix with accuracy worse than twice the configured `min_accuracy`. When the form sets that threshold explicitly, strict mode also refuses a supplied geopoint with missing or zero accuracy. Warning and info modes accept an otherwise valid supplied point with unknown accuracy. Omitting the threshold also accepts that point.
- An editable draft was saved in manual mode before a tap, or the form no longer allows manual placement. The field discards the saved manual decision. With manual placement still allowed it waits for a tap; otherwise it checks the supplied point or waits for a fresh device fix.
- An editable draft has an invalid saved latitude or longitude. The field discards the saved position and verdict and can evaluate a new valid position. When returning to a live-GPS field, it waits for a fresh device fix. A valid supplied point or saved manual point can be evaluated immediately.

The map can show an archive or online tile error while the boundary check continues. A read-only field displays the saved result without writing to the form.

A *constraint* in SurveyCTO is only evaluated **for a non-blank response**, so an empty field
sails straight past it — SurveyCTO's own guidance puts it as
"[it is possible to pass a field which is not required without recording an answer, which
would defeat a constraint](https://support.surveycto.com/hc/en-us/articles/360015295234-Guide-to-constraints-the-basics-on-rejecting-invalid-answers-part-1)".
So without *required* = yes, a broken polygon parameter degrades silently into "enumerator
taps Next and moves on", and the failure only shows up in your data as blank geofence
columns weeks later.

**Always set *required* = yes on the plug-in field.** Together with the *constraint* it gives
you: no answer → blocked by *required*; wrong answer → blocked by *constraint*.

One limit worth knowing, measured on Android Collect v2.81: the ⋮ menu's **Skip to Next**
advances past a *required* field without an answer. The *constraint* still governs every answer
that *is* written, so nothing produces a false `true` — but *required* is not an absolute
barrier to leaving the field blank, and a blank geofence column in your data should be treated
as "not verified", not "not visited".

### Allowing an override

Enable `allow_override='true'` and widen the *constraint*. The enumerator must type a reason,
which lands in metadata index 11 alongside `override_applied` at index 10, so every bypass is
attributable in your data.

|type|name|label|appearance|constraint|constraint message|required|
|:--|:--|:--|:--|:--|:--|:--|
|text|geo_check|Verify your location|`custom-geofence(polygons=${area}, geopoint=${my_loc}, mode='warning', allow_override='true')`|`. = 'true' or . = 'override'`|Enter an override reason, or move inside.|yes|

Pair this with a publishing check on `item-at('|', ${md}, 10)` so overrides surface in review
rather than passing silently.

With strict mode and `min_accuracy`, the override button also appears when a fix fails the
accuracy check. An override recorded then has no position verdict, so metadata index 0 is blank.

**An override is not frozen once it is applied.** Location tracking carries on, so the field
keeps classifying. While the enumerator is still outside, the answer stays `override` and the
reason stays attached to it — a later fix cannot quietly revoke a decision the field asked
them to make, which would otherwise leave `. = 'true' or . = 'override'` failing for someone
who did everything correctly. If they then move inside, the override has nothing left to
bypass: the answer becomes `true` and `override_applied` returns to `false`. Index 10
therefore reports the bypasses that actually stood, not every submission where the button was
pressed at some point.

**A saved override is checked again when the field is reopened.** With a supplied geopoint, a
saved override is kept only while the location, the boundary and `allow_override` are
unchanged. With the device's own GPS, the field checks again each time it is opened, so an
override is not carried over. A kept override is also dropped, and the new result recorded, if
a fresh check of the same location now finds it inside.

### The location-gate pattern

To keep enumerators out of a form entirely unless they are on site, make the geofence check
the **first** field and let it advance itself on success:

|type|name|label|appearance|constraint|constraint message|required|
|:--|:--|:--|:--|:--|:--|:--|
|geopoint|my_loc|Collect your location|maps|||yes|
|text|geo_gate|Confirming you are on site|`custom-geofence(polygons=${area}, geopoint=${my_loc}, auto_advance='true', show_distance='true')`|`. = 'true'`|You are not at the assigned site.|yes|

With `auto_advance='true'` the plug-in moves on ~2 seconds after a successful check, so an
enumerator who is in the right place barely notices the field, while one who is not cannot
get past it. Note `auto_advance` calls the host's normal "next" — validation still applies.

This is an approximation, not a hard gate: it stops progress through the form, but it cannot
stop the form from being opened, and an enumerator can still back out and start a different
form. There is no plug-in API to veto opening a form.

## Plug-in metadata

The plug-in saves metadata as a pipe-delimited string, accessible via
`plug-in-metadata(field_name)` in other fields. Use `item-at('|', field, index)` to extract
individual values.

**Format:** `inside|lat|lon|accuracy|source|matched_label|matched_id|nearest_label|nearest_distance|via_buffer|override_applied|override_reason|is_manual|centroid_lat|centroid_lon`

**Example:** `true|-15.41|28.29|5|form_geopoint|Lusaka Central|lusaka_central|Lusaka Central|42|false|false||false|-15.41|28.29`

| Index | Field | Description | Example values |
|-------|-------|-------------|----------------|
| 0 | `inside` | Whether point is inside any polygon | `true`, `false` |
| 1 | `lat` | GPS latitude | `-15.41` |
| 2 | `lon` | GPS longitude | `28.29` |
| 3 | `accuracy` | GPS accuracy in metres | `5`; `0` for manually placed points |
| 4 | `source` | GPS source | `device_gps`, `form_geopoint`, `manual` |
| 5 | `matched_label` | Matched polygon label(s), `;`-separated | `Lusaka Central` or `Zone A;Zone B` |
| 6 | `matched_id` | Matched polygon ID(s), `;`-separated | `lusaka_central` or `zone_a;zone_b` |
| 7 | `nearest_label` | Nearest boundary polygon label | `Lusaka Central` |
| 8 | `nearest_distance` | Distance to nearest boundary (metres), **approximate** — see below | `42` |
| 9 | `via_buffer` | Whether match was via buffer zone | `true`, `false` |
| 10 | `override_applied` | Whether override was used | `true`, `false` |
| 11 | `override_reason` | Free-text override reason | (empty if no override) |
| 12 | `is_manual` | Whether point was placed manually | `true`, `false` |
| 13 | `centroid_lat` | Latitude of the focus zone's centroid | `-15.41` |
| 14 | `centroid_lon` | Longitude of the focus zone's centroid | `28.29` |
| 15 | (reserved) | Reserved for the plug-in's own use | |

The **focus zone** is the first zone matched, or — when the point is outside everything — the
nearest one. In radius mode the centroid is the configured `center`, exactly as given.

**Indices 0–14 are frozen; later versions only append.** Index 15 is reserved for the plug-in's own use and appears only with an override. Labels and ids at 5, 6 and 7 have `|`, `:` and `;` replaced with a space and
whitespace collapsed before they are stored — see
[Reserved characters in polygon labels](limitations.md#reserved-characters-in-polygon-labels).

### Reading the values

Place the `calculate_here` immediately after the Geofence page. If Geofence is in a `field-list` group, put the row after `end group`. A new fix can change the metadata while the answer remains `true` or `false`. A plain `calculate` used for display can then show the previous fix because its answer dependency did not change. The `calculate_here` reads the metadata when the enumerator reaches its row.

For stored or exported metadata, use a separate plain `calculate` that reads `plug-in-metadata()` directly. The display row can retain an earlier fix when an enumerator revisits the map and jumps to the end to save without passing that row again. The separate calculation reads the field’s metadata when SurveyCTO evaluates it on save, independent of when the display row last ran.

|type|name|calculation|
|:--|:--|:--|
|calculate_here|raw_metadata_here|`plug-in-metadata(${geo_check})`|
|calculate|gps_accuracy_here|`item-at('\|', ${raw_metadata_here}, 3)`|
|calculate|raw_metadata|`plug-in-metadata(${geo_check})`|
|calculate|is_inside|`item-at('\|', ${raw_metadata}, 0)`|
|calculate|gps_accuracy|`item-at('\|', ${raw_metadata}, 3)`|
|calculate|gps_source|`item-at('\|', ${raw_metadata}, 4)`|
|calculate|matched_polygon|`item-at('\|', ${raw_metadata}, 5)`|
|calculate|nearest_polygon|`item-at('\|', ${raw_metadata}, 7)`|
|calculate|distance_m|`item-at('\|', ${raw_metadata}, 8)`|

Use `${gps_accuracy_here}` in the next page’s label. Export `raw_metadata` or the values derived from it.

### Reading multiple matches

When a point falls inside more than one polygon, indices 5 and 6 hold a `;`-separated list.
Because `;` can never appear inside an item (see
[Reserved characters in polygon labels](limitations.md#reserved-characters-in-polygon-labels)),
splitting is exact even for a label like `A, B`:

|type|name|calculation|
|:--|:--|:--|
|calculate|first_zone|`item-at(';', item-at('\|', ${raw_metadata}, 5), 0)`|
|calculate|second_zone|`item-at(';', item-at('\|', ${raw_metadata}, 5), 1)`|
|calculate|zone_count|`count-items(';', item-at('\|', ${raw_metadata}, 5))`|

### Distance is approximate for long edges

**`nearest_distance` is approximate for long boundary edges.** It is a great-circle distance
to the nearest point on the boundary, while the inside/outside verdict is decided in
coordinate space, where an edge is a straight line in lon/lat. For compact zones the two
agree closely. For an edge spanning a degree or more of longitude they diverge — a point
metres from the boundary can report a distance in the hundreds of metres. The `inside` result
at index 0 is unaffected and is what you should enforce on; treat index 8 as an indication,
not a measurement, unless your zones are small.
