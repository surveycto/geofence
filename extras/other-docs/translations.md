# Geofence: translating the interface

[← Back to the README](../../README.md)

Geofence’s interface strings, including status messages, buttons, the override dialog,
offline notices and map layer names, can be replaced through the `strings` JSON parameter.
Omitted keys use English. Set your form labels and hints in the XLSForm and custom map
credits in `online_attribution` or `offline_attribution`.

|type|name|label|appearance|calculation|
|:--|:--|:--|:--|:--|
|calculate|ui_fr||| `'{"inside":"✓ Vous êtes dans : {polygon}","outside":"⚠ En dehors des limites","btn_recheck":"Revérifier","btn_manual":"Placer manuellement","dialog_title":"Motif de la dérogation","btn_cancel":"Annuler"}'` |
|text|geo_check|Vérifiez votre position|`custom-geofence(polygons=${area}, geopoint=${my_loc}, strings=${ui_fr})`||

Two things to get right:

- **The JSON goes in *calculation*, not *appearance*.** A *calculate* row's expression always
  lives in *calculation*; *appearance* is for visible fields.
- **Quoting.** SurveyCTO string literals have no escape character — the documented approach is
  to switch quote types
  ([Working with strings](https://docs.surveycto.com/02-designing-forms/01-core-concepts/09.expressions.html#working-with-strings)).
  JSON needs double quotes, so wrap the whole cell in **single** quotes, as above.

  That leaves one trap: an ASCII apostrophe inside a translation (`à l'intérieur`) would end
  the literal early, and you cannot switch the wrapper to double quotes because the JSON is
  already using them. Either phrase around it (`Vous êtes dans`), or use the typographic
  apostrophe `U+2019` (`à l’intérieur`), which is an ordinary character and not a delimiter.

To switch language with the form, key the *calculate* off `${language}` or your own language
field.

An unknown key logs a console warning and is ignored, so typos are visible rather than
silent. Invalid JSON logs a warning and the whole override is discarded — the plug-in
falls back to English rather than failing.

## Placeholders

Some strings take `{placeholder}` variables. **Every** occurrence is substituted, so you can
repeat one if the target language needs it:

| Key | Placeholders |
|---|---|
| `inside` | `{polygon}` |
| `nearest_boundary` | `{polygon}`, `{meters}` |
| `within_buffer` | `{meters}`, `{polygon}`, `{buffer}` |
| `accuracy`, `accuracy_value` | `{meters}` |
| `location_from_form` | `{accuracy}` |
| `accuracy_low_with_options`, `accuracy_form_missing_with_options` | `{options}` |
| `override_applied` | `{reason}` |
| `countdown` | `{seconds}` |
| `zone_fallback` | `{n}` |
| `navigate_to` | `{polygon}` |
| `error_numeric_parameter` | `{parameter}` |
| `error_geojson_feature`, `error_kml_placemark` | `{n}` |
| `error_geojson_part`, `error_kml_polygon` | `{n}`, `{part}` |
| `error_boundary_file_missing`, `error_boundary_file_empty` | `{file}` |
| `error_not_single_geoshape` | `{found}` |
| `error_geoshape_range` | `{point}` |
| `error_record_geostring` | `{n}`, `{detail}` |
| `error_record_empty`, `error_record_name_empty`, `error_record_parts` | `{n}` |
| `error_record_colour` | `{n}`, `{name}`, `{colour}` |
| `error_record_duplicate` | `{n}`, `{name}`, `{m}`, `{other}` |

## Full key list

`initializing`, `acquiring`, `inside`, `outside`, `nearest_boundary`, `within_buffer`,
`accuracy`, `accuracy_value`, `no_accuracy_data`, `location_from_form`, `gps_unavailable`,
`gps_unavailable_hint`, `gps_permission_denied`, `gps_permission_denied_hint`,
`gps_manual_hint`, `gps_weak`, `gps_error`, `invalid_geopoint`, `accuracy_low`,
`accuracy_low_with_options`, `option_manual`, `option_override`, `option_join`,
`accuracy_form_missing`, `accuracy_form_missing_with_options`, `manual_no_point`,
`readonly_no_answer`, `manual_prompt`, `manual_placed`, `manual_adjust`, `override_applied`, `countdown`,
`answer_cleared`, `answer_cleared_acquiring`, `zone_fallback`, `radius_zone`, `offline_notice`,
`no_basemap`, `offline_unsupported`, `offline_not_attached`, `offline_failed`,
`offline_unknown_format`, `offline_vector_mbtiles`, `offline_unsupported_tile_format`,
`offline_range_required`, `offline_zoom_range`, `offline_webassembly_required`,
`offline_browser_sqlite`, `offline_archive_large`, `offline_truncated`,
`offline_outside_coverage`, `offline_gzip_archive`, `offline_pmtiles_v2`,
`offline_pmtiles_version`, `offline_attribution_default`, `navigate_to`, `navigate_default`,
`error_leaflet_unavailable`, `error_turf_unavailable`, `error_numeric_parameter`,
`error_host_api`, `error_metadata_write`, `error_geojson_feature`, `error_geojson_part`, `error_kml_invalid`, `error_kml_placemark`,
`error_kml_polygon`, `error_saved_position`, `error_no_polygons`, `error_invalid_boundary`,
`error_no_polygons_found`, `error_no_polygons_loaded`, `error_radius_no_center`,
`error_center_no_radius`, `error_invalid_center`, `error_boundary_file_name`,
`error_boundary_file_missing`, `error_boundary_file_empty`, `error_not_single_geoshape`,
`error_geoshape_points`, `error_geoshape_range`, `error_record_geostring`,
`error_record_empty`, `error_record_name_empty`, `error_record_parts`, `error_record_colour`,
`error_record_duplicate`, `loading_boundaries`, `btn_recheck`, `btn_manual`, `btn_use_gps`,
`btn_continue`, `btn_override`, `btn_center_title`, `btn_dismiss`, `dialog_title`,
`dialog_prompt`, `dialog_placeholder`, `btn_cancel`, `btn_confirm_override`, `layer_streets`,
`layer_satellite`, `layer_custom`

Offline archive notices distinguish an unrecognised archive (`offline_unknown_format`),
vector MBTiles (`offline_vector_mbtiles`), an unsupported tile format
(`offline_unsupported_tile_format`), missing HTTP byte-range support (`offline_range_required`),
a configured `maxzoom` below the archive's minimum (`offline_zoom_range`), a file the plug-in
cannot read (`offline_failed`), and MBTiles on a client without WebAssembly
(`offline_webassembly_required`). Other messages identify a browser or WebView that cannot
load the MBTiles reader (`offline_browser_sqlite`), an MBTiles archive above the tested file
size, which Geofence still opens but which may be slow or fail on phones with less memory
(`offline_archive_large`), a truncated archive (`offline_truncated`), and a view
outside the archive’s coverage (`offline_outside_coverage`). Gzip compression and unsupported
PMTiles versions have their own keys (`offline_gzip_archive`, `offline_pmtiles_v2` and
`offline_pmtiles_version`). The default credit `offline_attribution_default` applies when
neither `offline_attribution` nor the archive supplies attribution.

A read-only field with no saved check shows `readonly_no_answer`. `error_host_api` and
`error_metadata_write` appear when the host cannot save the field's result.

The location-permission message uses `gps_permission_denied` and
`gps_permission_denied_hint`. Collect or the browser translates its own permission prompts.

## Two keys affect your data

- `zone_fallback` (default `Zone {n}`) supplies labels for unnamed zones, including geoshapes and unnamed GeoJSON or KML features. The generated IDs at index 6 stay `zone_1`, `zone_2` and so on.
- `radius_zone` (default `Radius zone`) supplies the radius label when you omit `center_label`. The radius ID at index 6 stays `radius_zone`.

Both labels can reach metadata indices 5 and 7. Use the stable IDs at index 6 when downstream logic needs a language-independent match.

The `inside_label` and `outside_label` parameters take precedence over `strings.inside` and
`strings.outside`.
