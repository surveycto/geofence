# Geofence

<img src="extras/readme-images/inside.png" width="300px" alt="A location inside the assigned area">

|<img src="extras/readme-images/outside.png" width="200px" alt="A location outside the boundary">|<img src="extras/readme-images/radius.png" width="200px" alt="A radius around a point">|
|:---:|:---:|
|Outside the boundary|A radius around a point|

## Description

With this field plug-in, a location is checked against boundaries you define, and the field records whether that location falls inside or outside them. For example, you can check whether an enumerator is in the assigned village, facility or plot before the interview continues.

The field takes a GPS fix, or uses a location passed in from a *geopoint* field, and shows the position and the boundary on a map. The boundary usually comes from a [*calculate* field](https://docs.surveycto.com/02-designing-forms/01-core-concepts/03zb.field-types-calculate.html), such as a `pulldata()` lookup of the enumerator's assigned area. For a simple "within N metres of this point" check, give a centre point and a radius instead.

> **Important:** this field plug-in does not block the form by itself. It records `true` or `false`. To stop the enumerator from continuing while outside the area, give the field the *constraint* `. = 'true'` and set *required* to "yes". See [Getting started](#getting-started) below.

[![Download](extras/readme-images/download-button.png)](https://github.com/surveycto/geofence/raw/main/geofence.fieldplugin.zip)

## Features

* Check a location against one or more polygon boundaries, or against a circle defined by a centre point and a radius.
* Accepts boundaries as GeoJSON, a SurveyCTO *geoshape*, KML, or a [list of named areas](extras/other-docs/advanced-usage.md#list-of-named-areas). The format is detected automatically.
* Shows a map with the boundary, the enumerator's position and the accuracy of the fix, and reports the distance to the nearest boundary when outside.
* Refuses a boundary or location it cannot read, shows the reason, and leaves the answer blank rather than recording a wrong one.
* Optional buffer for poor GPS, manual point placement, and an override that records a written reason.
* Works offline in SurveyCTO Collect, on a plain background or with an attached offline map.
* All visible text can be translated.

### Requirements

SurveyCTO Collect 2.86.0 or later on Android or iOS, with location permission granted to Collect. Web forms use the browser's location permission and need an internet connection.

On older versions of Collect, the plug-in cannot get its own GPS fix. Add a [*geopoint* field](https://docs.surveycto.com/02-designing-forms/01-core-concepts/03j.field-types-geopoint.html) before it and pass the location in, for example with `geopoint=${my_location}` (see [Parameters](#parameters)).

If the field says location permission is denied even though Collect already has it, pass the location in the same way, with `geopoint=${my_location}`. See [Location and map gestures](extras/other-docs/limitations.md#location-and-map-gestures).

## Data format

This field plug-in requires the `text` field type.

The field value is `true` (inside a boundary), `false` (outside all of them), or `override` (the enumerator gave a reason for continuing). If the form allows overrides, an enumerator can also record one after a failed accuracy check, and position `0` of the metadata is then blank.

Other details of the check are stored in the field plug-in metadata. Use `item-at()` to read one of them. For example, this expression returns the name of the boundary the location fell in:

    item-at('|', plug-in-metadata(${geo_check}), 5)

|Position|Value|Example|
|:--|:--|:--|
|`0`|Whether the location was inside any boundary|`true`|
|`3`|Accuracy of the fix, in metres|`6`|
|`5`|Name of the boundary that matched|`Lusaka Central`|
|`7`|Name of the nearest boundary|`Lusaka Central`|
|`8`|Distance to the nearest boundary edge, in metres|`719`|

There are 15 values in all, at positions 0 to 14, including the coordinates used, whether the point was placed by hand, and any override reason. Position 15 is reserved for the plug-in's own use. See the full metadata reference in [Advanced usage](extras/other-docs/advanced-usage.md#plug-in-metadata).

## How to use

### Getting started

*To use this plug-in as is:*

1. Download the [sample form](https://github.com/surveycto/geofence/raw/main/extras/sample-form/Geofence%20field%20plug-in%20sample%20form.xlsx) and the [geofence.fieldplugin.zip](https://github.com/surveycto/geofence/raw/main/geofence.fieldplugin.zip) file from this repo.
1. Upload the sample form to your SurveyCTO server with the ZIP attached, unchanged. Keep the attachment's filename as `geofence.fieldplugin.zip`: SurveyCTO builds the appearance name `custom-geofence` from it.
1. Open the form in SurveyCTO Collect 2.86.0 or later, or as a web form, and capture your location. The form passes it to both checks with `geopoint=${my_location}` and checks it against a 100-metre circle around that point, so the first check says *Inside*.
1. To see an *Outside* result, tap *Place manually* and tap the map outside the circle. Try this on each check: the second check starts afresh, and it stops the form until the point is inside. *Use GPS* returns to the location you captured. To update that location, go back and capture it again.

The sample centres the area on your own location so that it always starts inside. In a real form the boundary comes from the enumerator's assignment, not from the captured point, and manual placement is optional.

*To add the check to your own form:*

|type|name|label|appearance|constraint|constraint message|required|
|:--|:--|:--|:--|:--|:--|:--|
|calculate|assigned_area||||||
|text|geo_check|Confirm you are in your assigned area|`custom-geofence(polygons=${assigned_area})`|`. = 'true'`|You must be inside your assigned area to continue.|yes|

Give `assigned_area` a *calculation* that returns the boundary. For a fixed boundary, put a *geoshape* value in single quotes:

    '-15.42 28.28 0 0;-15.42 28.29 0 0;-15.43 28.29 0 0;-15.43 28.28 0 0;-15.42 28.28 0 0'

To give each enumerator their own area, look the boundary up from an attached CSV file instead:

    pulldata('assignments', 'boundary', 'enumerator_id', ${enumerator_id})

### Parameters

At least one boundary must be given: `polygons`, a bundled boundary file with `polygons_file` (see [Advanced usage](extras/other-docs/advanced-usage.md#bundling-a-boundary-file)), or a centre with `radius_meters`. Pass field references without quotes: `polygons=${assigned_area}`, not `polygons='${assigned_area}'`.

|Name|Description|
|:--|:--|
|`polygons`|The boundary or boundaries to check against, as GeoJSON, a SurveyCTO *geoshape*, KML, or a [list of named areas](extras/other-docs/advanced-usage.md#list-of-named-areas). Usually a reference to a *calculate* field.|
|`center`|The centre of a circular area, as a SurveyCTO geopoint (latitude first, for example `-15.4167 28.2833`). Use with `radius_meters`. You can give the centre as two numbers with `lat` and `lng` instead.|
|`radius_meters`|The radius of the circular area, in metres. Use with `center`.|
|`geopoint` (optional)|A location from a *geopoint* field, such as `geopoint=${my_location}`. It is used instead of the device's GPS. Needed on Collect versions before 2.86.0, and when the field reports that location permission is denied.|
|`mode` (optional)|`strict` (the default), `warning` or `info`. All three record the result when the check can run. Only `strict` applies `min_accuracy`: it leaves the answer blank for a fix worse than twice that threshold, and for a supplied location without a positive accuracy. `warning` also offers a *Continue anyway* button, and the form's constraint still applies.|
|`buffer_meters` (optional)|Widens every boundary by this many metres, so a fix that is just outside still counts as inside. Defaults to `0`.|
|`allow_manual_point` (optional)|Set to `'true'` to let the enumerator place their location on the map by hand. Manually placed points are flagged in the metadata. Only a point the enumerator taps is exempt from `min_accuracy`.|
|`allow_override` (optional)|Set to `'true'` to let the enumerator continue by typing a reason, from outside the area or after a failed accuracy check. The field value becomes `override` and the reason is stored in the metadata.|
|`default_layer` (optional)|The background map: `streets` (the default, from OpenStreetMap), `satellite`, or `none` for no background map and no tile requests. See [Privacy and security](extras/other-docs/advanced-usage.md#privacy-and-security).|

More parameters, including bundled boundary files, accuracy thresholds, reference points, custom and offline maps, and translations, are in the full parameter table in [Advanced usage](extras/other-docs/advanced-usage.md#full-parameter-reference).

### Offline maps

The location check works offline in SurveyCTO Collect. To show a background map offline, attach a raster `.mbtiles` or `.pmtiles` file to the form. See [Offline basemaps](extras/other-docs/advanced-usage.md#offline-basemaps).

If you already use [raster MBTiles in Collect](https://docs.surveycto.com/02-designing-forms/02-additional-topics/04b.collecting-gps-data.html), attach the same file to the form. Put its filename in `media:image` and add `basemap='media', prefer='offline'` to the appearance.

## Default SurveyCTO feature support

| Feature / Property | Support |
| --- | --- |
| Supported field type(s) | `text` |
| Default values | Yes |
| Constraint message | Uses default behavior |
| Required message | Uses default behavior |
| Read only | Yes |
| media:image | Yes |
| media:audio | Yes |
| media:video | Yes |

## More resources

* **Advanced usage**  
Every parameter, boundary formats and files, offline maps, overrides, and the full metadata reference.  
[extras/other-docs/advanced-usage.md](extras/other-docs/advanced-usage.md)

* **Known limitations**  
What to check before using the plug-in in the field.  
[extras/other-docs/limitations.md](extras/other-docs/limitations.md)

* **Translating the interface**  
How to replace any of the plug-in's visible text.  
[extras/other-docs/translations.md](extras/other-docs/translations.md)

* **Developer documentation**  
Instructions and resources for developing your own field plug-ins.  
[https://github.com/surveycto/Field-plug-in-resources](https://github.com/surveycto/Field-plug-in-resources)

* **User documentation**  
How to get started using field plug-ins in your SurveyCTO form.  
[https://docs.surveycto.com/02-designing-forms/03-advanced-topics/06.using-field-plug-ins.html](https://docs.surveycto.com/02-designing-forms/03-advanced-topics/06.using-field-plug-ins.html)
