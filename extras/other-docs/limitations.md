# Geofence: known limitations

[← Back to the README](../../README.md)

Please read these before deploying to the field. Each carries the measurement behind it, so
you can judge whether it applies to your deployment rather than taking the summary on trust.

## Contents

* [Privacy: map tiles disclose the respondent's approximate location](#privacy-map-tiles-disclose-the-respondents-approximate-location)
* [Security: a bundled boundary file is code](#security-a-bundled-boundary-file-is-code)
* [Online map tiles require an internet connection](#online-map-tiles-require-an-internet-connection)
* [Offline archive size and memory](#offline-archive-size-and-memory)
* [Location and map gestures](#location-and-map-gestures)
* [The legend is bounded with large boundary sets](#the-legend-is-bounded-with-large-boundary-sets)
* [Polygon names carry only as far as the input format allows](#polygon-names-carry-only-as-far-as-the-input-format-allows)
* [Reserved characters in polygon labels](#reserved-characters-in-polygon-labels)
* [`min_accuracy` with `mode='strict'`](#min_accuracy-with-modestrict)
* [Performance with many polygons](#performance-with-many-polygons)
* [Other notes](#other-notes)

## Privacy: map tiles disclose the respondent's approximate location

Online tile requests send the tile provider the area on screen and the device's IP
address. When the map first frames a fix at zoom 14, tiles are about 2.4 km across at
Lusaka's latitude. The GPS button zooms to 17 (about 300 m), and the enumerator can
zoom further. Opening a completed form for review can send requests for the saved
position from the reviewer's device.

OpenStreetMap provides the default `streets` layer, Esri (ArcGIS Online) provides
`satellite`, and `online_url` (alias `tile_url`) sets the custom provider. A hosted
basemap archive exposes the device's IP address and archive URL to the host. Hosted
PMTiles also exposes the byte ranges requested as the map draws. To keep basemap use
within the form, attach the archive and set `prefer='offline'`.

**`default_layer='none'` disables both tile paths.** It takes precedence over
`online_url`, `tile_url`, `basemap` and `prefer`. The map draws the boundaries, the
respondent's marker and the accuracy circle on a plain background without a layer
switcher. The result, distance and metadata values still work. Use this
setting to disable basemap traffic. `basemap='none'` only disables the offline
tile source.

The [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
requires a distributed app to send its own distinct, stable User-Agent and says traffic with
generic defaults may be blocked without notice. A field plug-in cannot set a User-Agent from
inside Collect's WebView. To use a provider your organisation has an agreement with,
configure `online_url`. To disable basemap traffic, use `default_layer='none'`.

The optional [navigation link](advanced-usage.md#navigation-link) (`show_navigate`) opens
Google Maps with the zone's centre as the destination when the enumerator taps it.

## Security: a bundled boundary file is code

`polygons_file` loads through a `<script>` tag. The file runs with the same trust as the
plug-in and can execute arbitrary JavaScript inside the form, including reading or changing
the answer or metadata. Bundle only boundary files you authored or have reviewed.

What the plug-in does guarantee is that a file of the wrong *shape* cannot produce a verdict.
The global it sets can be any JavaScript value; anything that is not a GeoJSON object, an
array of features or geometries, or a boundary string in a supported format fails closed —
an error on screen and no answer, clearing any previous one. The acceptance suite checks
eleven wrong shapes (numbers, booleans, functions, empty and unknown objects, empty arrays,
arrays of nulls or Points, arbitrary strings, a Symbol). That is a guard against mistakes,
not against a malicious file, which runs before the plug-in ever looks at its result.

## Online map tiles require an internet connection

**Location checks and boundary rendering work offline in Android and iOS Collect.** Leaflet and Turf.js ship inside the bundle,
so point-in-polygon testing, radius distance, buffering, distance-to-boundary, the centroid,
polygon rendering, the GPS marker, the accuracy circle, `setAnswer` and all metadata
values work with no connection at all. Device GPS also works offline (a cold fix may simply
take longer without assisted GPS).

**Online imagery needs a connection or cached tiles.** Tiles come from OpenStreetMap,
Esri satellite or your `online_url` (alias `tile_url`). See
[Privacy](#privacy-map-tiles-disclose-the-respondents-approximate-location) for what each
request discloses. With no connection, cached tiles or usable offline archive, the map
is a blank grey canvas with the polygons, GPS marker and legend drawn on top of it.

When that happens the plug-in says so, once, in a dismissable notice above the map, and
**fits the map to the boundaries and your position** instead of zooming in to a featureless
grey square — so the polygon outlines remain usable as the only landmarks available.

The navigation link opens Google Maps and requires connectivity.
See [Navigation link](advanced-usage.md#navigation-link).

## Offline archive size and memory

For phones comparable to the tested Pixel 10 Pro XL and iPhone 17 Pro Max, **keep attached raster MBTiles under 25 MB** (decimal) as an initial field target. In device tests, both phones painted the 27.56 MB test archive offline. The 25 MB target leaves a small margin below the largest file tested. Test the intended area and zoom range on your lowest-memory phone.

Web forms need a connection. With `prefer='offline'` they download and show the attached archive when the field opens. With the default they show online tiles and load the archive only if those fail. If no online tiles arrive before `online_timeout`, Geofence also tries the archive. In tests on hosted Chrome, the 9.2 MB and 27.6 MB test archives took 15–61 seconds to show their first tile.

Geofence reads a form attachment or a file bundled in the plug-in zip into memory
once per field render. MBTiles also requires an in-memory SQLite database and a
client with WebAssembly support. Geofence releases the downloaded MBTiles buffer after opening the database. For MBTiles larger than 27,561,984 bytes, the field shows a dismissible notice and proceeds with opening the database. Larger files can load slowly or fail on phones with less memory. If the browser or WebView cannot load the MBTiles reader, the location check continues and the notice gives the reason.

Hosted MBTiles still needs the full database. For hosted PMTiles, choose a server
that supports HTTP byte ranges so Geofence can read only parts of the archive.
With no range support, the plug-in can read a whole PMTiles response up to 16 KiB
when the server reports its uncompressed length. An HTTP(S) archive requires network
access. Use a form attachment for disconnected Collect devices.

Converting MBTiles to PMTiles avoids the SQLite overhead, and the resulting
attachment still has to fit in device memory. Limit the exported area and zoom
range to what your enumerators need, and test the actual archive on the lowest-memory
device in use. [Offline basemap setup and conversion](advanced-usage.md#offline-basemaps)

## Location and map gestures

| Feature | Android Collect | iOS Collect | Web forms |
|---|---|---|---|
| Basemap use | Offline maps from attachments downloaded with the form | Offline maps from attachments downloaded with the form | Connection required. Attached archive on open with `prefer='offline'` or as a fallback when online tiles fail with the default. |
| GPS inside the Geofence field | 2.86.0+ with location permission already granted to Collect | 2.86.0+ with location permission already granted to Collect | Browser geolocation with site permission. The browser can prompt. |
| Form host hands map gestures to the plug-in | 2.86.0+ | 2.86.0+ exposes the API. iOS already passes map gestures to the plug-in. | Server 2.86.0+ prevents screen swipe navigation for gestures starting in the plug-in. |
| A supplied `geopoint=` value | Available on older versions | Available on older versions | Available on older servers |

See the [field plug-in API](https://github.com/surveycto/field-plug-in-resources/blob/master/docs/api-reference.md), [Android Collect release notes](https://docs.surveycto.com/collect/release-notes-android), [iOS Collect release notes](https://docs.surveycto.com/collect/release-notes-ios), and [server release notes](https://docs.surveycto.com/release-notes/).

Collect 2.86.0 needs Android 8 or later. Devices on Android 4.4 through 7.1 stay on
Collect 2.81.8. On Collect versions before 2.86.0, collect GPS in a native *geopoint*
field and pass the value to Geofence.

Collect uses its existing location permission for the plug-in and never prompts
on the plug-in’s behalf. If access is denied, the field asks you to grant location to
Collect or have the form designer add a native *geopoint* field earlier in the form.
On Android, the field has also reported a denial while Collect already had location
permission. Passing a native *geopoint* with `geopoint=${my_location}` works in that case.
Collect can show its own permission notice before the field opens. With location
denied, the Pixel blocked both blank and saved test forms before the plug-in ran.
The iPhone also intercepted reopening a saved draft with location denied.

A native *geopoint* field can prompt for permission. Pass its captured value to Geofence
as the source for the check on any version.

|type|name|label|appearance|
|:--|:--|:--|:--|
|geopoint|my_loc|Collect your location|maps|
|text|check|Verify your location|`custom-geofence(polygons=${area}, geopoint=${my_loc})`|

If the device watch never responds, the field shows “GPS unavailable” after
`gps_timeout_seconds` (25 seconds by default). A late fix can still complete the check.
If the form enables `allow_manual_point='true'`, an enumerator can place the point
manually. Metadata records `source=manual`, `accuracy=0` and `is_manual=true`
(indices 4, 3 and 12). See [Plug-in metadata](advanced-usage.md#plug-in-metadata).
Choosing *Place manually* sets aside the previous location, so the field has no answer
until the enumerator taps the map. Only a tapped point is exempt from `min_accuracy`.

On hosts with gesture control, start a drag outside the Geofence field to scroll
the form. Geofence caps the map height on short screens even when the form specifies
a taller `height`. Older hosts retain their existing gesture and sizing behavior.

## The legend is bounded with large boundary sets

Every configured zone appears in the legend, but the legend itself is capped at a fixed height
and scrolls internally past roughly four rows. This is deliberate: the action buttons sit below
it, and an unbounded legend would push them past the field's height cap where they could not be
reached at all — with 100 zones a *required* geofence field would become unanswerable and the
form unfinishable. The capped legend was confirmed on a device with 100 zones. If you need
every zone visible at a glance, pass fewer of them; `pulldata()` keyed on the current
assignment is the usual way.

## Polygon names carry only as far as the input format allows

The SurveyCTO *geoshape* format (`lat lon alt acc;...`) carries coordinates only — it has no
place to put a name, ID or colour. It is given the same generic labels as every other
parser (`Zone 1`, `zone_1`, …) so the map, the legend and the metadata always agree, but
those labels are positional: they tell you *which* polygon in the list matched, not what it
is called.

| Input format | `matched_label` (5) | `matched_id` (6) |
|---|---|---|
| GeoJSON | from `label` / `name` / `Name` / `NAME` / `title` / `description`, else `Zone N` | from `id` / `ID` / `Id`, else `zone_N` |
| KML | from `<name>`, else `Zone N` | **synthesised** as `zone_1`, `zone_2`, … — the KML parser does not read an ID |
| List of named areas (`name:colour:geostring`) | the record's `name`; a bare record gets `Zone N` | the name lower-cased, with runs of spaces and ASCII punctuation as `_` (`South Field` → `south_field`); a bare record gets `zone_N` |
| SurveyCTO geoshape | `Zone N` | `zone_N` |
| Radius mode | `center_label` (default `Radius zone`) | `radius_zone` |

**If you need a stable, meaningful polygon ID in your data, use GeoJSON with an explicit
`id` property on each feature, or a list of named areas.** With geoshape or KML input, an ID
is only stable as long as the order of the polygons you pass in is stable.

## Reserved characters in polygon labels

Three characters are reserved in labels and IDs and are replaced with a space before anything
is stored, after which runs of whitespace collapse to one space and the ends are trimmed:

| Character | Why | Affects |
|---|---|---|
| `\|` | the metadata field delimiter — a stray pipe would shift every `item-at('\|', …)` index | labels, IDs, override reasons |
| `;` | the separator **within** `matched_label` and `matched_id` when several polygons match | labels, IDs |
| `:` | the separator inside a [list of named areas](advanced-usage.md#list-of-named-areas) (`name:colour:geostring`) — a label read back out of metadata may be fed straight into such a list | labels, IDs |

So `Ward 7 \| Block B` is recorded as `Ward 7 Block B`, and `Ward 7; Block B` as
`Ward 7 Block B`. Choose labels without any of the three if the exact text matters
downstream. The override reason (index 11) has only `\|` replaced.

Because `;` can never appear inside an item, splitting a multiple match is exact — see
[Reading multiple matches](advanced-usage.md#reading-multiple-matches).

## `min_accuracy` with `mode='strict'`

When `min_accuracy` is set and `mode` is `strict`, a fix worse than twice the threshold stops
the check from running at all, so **no answer is written**. The plug-in surfaces whichever
escape routes you enabled — the "Place manually" and "Override with reason" buttons appear and
the status message names them — but if you enabled neither, an enumerator whose GPS never
settles has no way forward. **Enable `allow_manual_point='true'` or `allow_override='true'`
alongside `min_accuracy`.**

In strict mode with an explicit `min_accuracy`, a supplied geopoint needs a positive accuracy. An omitted or zero accuracy means the form supplied no usable accuracy, and the field explains why it cannot check the point. Omit the threshold to accept a supplied point with unknown accuracy. Warning and info modes also accept that point.

A threshold of zero suppresses all positive accuracy readings in strict mode. A device fix reporting zero can still pass. A supplied point reporting zero falls under the unknown-accuracy rule above.

## Performance with many polygons

Buffering, boundary-line extraction and centroids — the expensive parts — are computed
**once at load** and cached, so a GPS update costs only a point-in-polygon test and a
nearest-point-on-line distance per polygon.

**Every eligible GPS fix is evaluated.** The field waits for valid boundaries and a usable position. Invalid verdict parameters, malformed boundaries, missing Leaflet or Turf, and the strict accuracy gate can leave an editable field blank. Invalid saved coordinates discard the previous verdict. A read-only field displays the saved observation. [Conditions that leave the answer blank](advanced-usage.md#why-required--yes-matters)
Skipping a check requires proving the point cannot have crossed a boundary, and that proof
cannot be built from a distance measurement: `booleanPointInPolygon` classifies in
**coordinate space** — a polygon edge is a straight line in lon/lat — while
`nearestPointOnLine` measures **great-circle** distance. Those are different surfaces, and
they diverge as an edge lengthens. On a two-degree-wide rectangle the gap was measured at
2.4 m of apparent clearance for a boundary only 0.56 m away, with nothing failing to signal
it. Re-running the classification is the only unambiguous test, and that is exactly the work
a skip was trying to avoid.

Measured on desktop Chromium, 20 driven fixes per track.
**Boundary init** is parsing, buffering, line extraction, centroids and drawing; **to first
result** additionally includes acquiring the first fix and classifying it; **per fix** is the
median cost of one check thereafter, and is paid on every GPS update.

Ranges are across two independent runs; the small configurations are noise-dominated on this
hardware, so treat their per-fix figures as an order of magnitude rather than a number.

| Polygons × vertices | Buffer | Boundary init | To first result | Per fix |
|---|---|---|---|---|
| 10 × 500 | none | 20–33 ms | 45–65 ms | 5–9 ms |
| 10 × 500 | 50 m | 34–37 ms | 59–64 ms | 4–6 ms |
| 100 × 500 | none | 49–53 ms | 114–122 ms | 33–39 ms |
| 100 × 500 | 50 m | 110–119 ms | 183–197 ms | 39–42 ms |

Per-fix cost is independent of how fast the device is moving. How much it costs *per second*
depends on how often `watchPosition` fires, which varies by device, platform and fix quality —
one fix per second is common but not guaranteed. A low-end Android device will be several
times slower on every column.

The remaining cost is the one-off load: a large polygon set still has to be parsed, buffered
and drawn before the first check, and that happens on the UI thread. Prefer passing only the
polygons relevant to the current assignment (for example via `pulldata()`) rather than a
national boundary file. See also
[How much can a parameter carry?](advanced-usage.md#how-much-can-a-parameter-carry).

## Other notes

- If `polygons` is omitted (and no `center`/`radius_meters` are given), the plug-in falls
  back to the field's current answer, which will not parse; the error shown is "Invalid
  boundary data" rather than "no polygons configured".
