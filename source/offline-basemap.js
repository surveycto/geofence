/* global L, pmtiles, protomapsL, initSqlJs */

// Largest database measured on both Collect platforms. The 27,561,984-byte
// archive increased settled Pixel renderer PSS by 63,248 KiB (Stage 4).
var OFFLINE_MBTILES_TESTED_BYTES = 27561984
var PMTILES_HEADER_BYTES = 127

// Archive parsing is independent of the geofence and of how the file was named.
function offlineArchiveType(buffer) {
  var bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16))
  var signature = String.fromCharCode.apply(null, bytes)
  if (signature.indexOf('SQLite format 3\x00') === 0) return 'MBTiles'
  if (bytes[0] === 31 && bytes[1] === 139) {
    throw offlineArchiveError('offline_gzip_archive', 'Basemap is wrapped in gzip')
  }
  if (signature.indexOf('PMTiles') === 0) {
    if (bytes.length < 8) throw offlineTruncatedError()
    if (bytes[7] !== 3) throw offlinePmtilesVersionError(bytes[7])
    return 'PMTiles'
  }
  // The legacy format uses a two-byte magic followed by a little-endian version.
  if (signature.indexOf('PM') === 0 && bytes[3] === 0 && (bytes[2] === 1 || bytes[2] === 2)) {
    throw offlinePmtilesVersionError(bytes[2])
  }
  throw offlineArchiveError('offline_unknown_format', 'No SQLite or PMTiles signature')
}

function offlineArchiveError(reason, detail) {
  var error = new Error(detail)
  error.offlineReason = reason
  return error
}

function offlinePmtilesVersionError(version) {
  return offlineArchiveError(version === 2 ? 'offline_pmtiles_v2' : 'offline_pmtiles_version',
    'PMTiles spec version ' + version)
}

function offlineTruncatedError() {
  return offlineArchiveError('offline_truncated', 'Archive ends before its declared data')
}

function adviseLargeMbtiles(bytes, options) {
  if (bytes > OFFLINE_MBTILES_TESTED_BYTES && options.onLargeMbtiles) options.onLargeMbtiles()
}

function checkMbtilesLength(buffer) {
  if (buffer.byteLength < 100) throw offlineTruncatedError()
  var header = new DataView(buffer)
  var pageSize = header.getUint16(16)
  if (pageSize === 1) pageSize = 65536
  // SQLite only trusts the header's database page count when these counters match.
  if (pageSize >= 512 && header.getUint32(24) === header.getUint32(92) &&
      pageSize * header.getUint32(28) > buffer.byteLength) {
    throw offlineTruncatedError()
  }
}

function readOfflineXhr(url) {
  return new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest()
    xhr.open('GET', url, true)
    xhr.responseType = 'arraybuffer'
    xhr.onload = function () {
      // Collect's file:// reads return status 0 with a valid body.
      if ((xhr.status === 200 || xhr.status === 0) && xhr.response) {
        resolve(xhr.response)
      } else {
        reject(new Error('XHR status ' + xhr.status))
      }
    }
    xhr.onerror = function () { reject(new Error('XHR network or security error')) }
    xhr.send()
  })
}

// Local assets can work with fetch in one host and XHR in another. WASM deliberately
// uses XHR alone because sql.js cannot fetch the file URL when Collect disallows it.
function readOfflineBytes(url) {
  return Promise.resolve().then(function () {
    return fetch(url).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return response.arrayBuffer()
    }).then(function (buffer) { return { buffer: buffer, via: 'fetch' } })
  }).catch(function (fetchError) {
    return readOfflineXhr(url).then(function (buffer) {
      return { buffer: buffer, via: 'XHR' }
    }, function (xhrError) {
      throw new Error('fetch: ' + fetchError.message + ' | XHR: ' + xhrError.message)
    })
  })
}

function readHostedOfflineArchive(url, options) {
  // Read only the PMTiles header and root directory on a range-capable host.
  // When a host ignores Range, read the signature from its stream before choosing
  // whether the full download is necessary (SQLite) or unacceptable (large PMTiles).
  return fetch(url, { headers: { Range: 'bytes=0-16383' } }).then(function (response) {
    if (!response.ok) throw new Error('Basemap HTTP ' + response.status)
    if (response.status === 206) {
      return response.arrayBuffer().then(function (prefix) {
        var contentRange = response.headers.get('Content-Range') || ''
        var range = /^bytes 0-(\d+)\/(\d+|\*)$/.exec(contentRange)
        var total = range && range[2] !== '*' ? Number(range[2]) : null
        if (offlineArchiveType(prefix) === 'PMTiles') {
          if (prefix.byteLength < PMTILES_HEADER_BYTES) throw offlineTruncatedError()
          if (typeof pmtiles === 'undefined') {
            throw offlineArchiveError('offline_unsupported', 'PMTiles reader unavailable')
          }
          var remote = new pmtiles.FetchSource(url)
          var initial = {
            data: prefix,
            etag: response.headers.get('ETag') || undefined,
            cacheControl: response.headers.get('Cache-Control') || undefined,
            expires: response.headers.get('Expires') || undefined
          }
          return openPmtilesLayer({
            getKey: function () { return remote.getKey() },
            getBytes: function (offset, length, signal, etag) {
              if (initial && offset === 0 && length === 16384) {
                var first = initial
                initial = null
                return Promise.resolve(first)
              }
              return remote.getBytes(offset, length, signal, etag).then(function (result) {
                if (offset !== 0 && result.data.byteLength !== length) throw offlineTruncatedError()
                return result
              })
            }
          }, options, 'HTTP range requests', total, prefix)
        }
        adviseLargeMbtiles(total, options)
        if (range && Number(range[1]) + 1 === prefix.byteLength && total === prefix.byteLength) {
          return openOfflineBytes({ buffer: prefix, via: 'fetch' }, options)
        }
        return readOfflineBytes(url).then(function (asset) { return openOfflineBytes(asset, options) })
      })
    }
    var size = Number(response.headers.get('Content-Length'))
    if (size > 0 && size <= 16384 && !response.headers.get('Content-Encoding')) {
      return response.arrayBuffer().then(function (buffer) {
        return openOfflineBytes({ buffer: buffer, via: 'fetch' }, options)
      })
    }
    if (!response.body || typeof response.body.getReader !== 'function') {
      throw offlineArchiveError('offline_range_required', 'Hosted archive response cannot be inspected without byte ranges')
    }
    var reader = response.body.getReader()
    var prefix = new Uint8Array(16)
    var bytesRead = 0
    var total = 0
    var parts = []
    function readSignature() {
      return reader.read().then(function (chunk) {
        if (!chunk.done) {
          parts.push(chunk.value)
          total += chunk.value.length
          var part = chunk.value.subarray(0, prefix.length - bytesRead)
          prefix.set(part, bytesRead)
          bytesRead += part.length
          if (bytesRead < prefix.length) return readSignature()
        }
        try {
          if (offlineArchiveType(prefix.buffer.slice(0, bytesRead)) === 'PMTiles') {
            throw offlineArchiveError('offline_range_required', 'Hosted PMTiles did not return byte ranges')
          }
        } catch (error) {
          reader.cancel().catch(function () {})
          throw error
        }
        adviseLargeMbtiles(total, options)
        if (!response.headers.get('Content-Encoding')) adviseLargeMbtiles(size, options)
        return finishHostedMbtiles(reader, parts, total, options).then(function (buffer) {
          return openOfflineBytes({ buffer: buffer, via: 'fetch' }, options)
        })
      })
    }
    return readSignature()
  })
}

function finishHostedMbtiles(reader, parts, total, options) {
  return reader.read().then(function (chunk) {
    if (!chunk.done) {
      var nextTotal = total + chunk.value.length
      if (total <= OFFLINE_MBTILES_TESTED_BYTES) adviseLargeMbtiles(nextTotal, options)
      parts.push(chunk.value)
      return finishHostedMbtiles(reader, parts, nextTotal, options)
    }
    var buffer = new Uint8Array(total)
    var offset = 0
    parts.forEach(function (part) {
      buffer.set(part, offset)
      offset += part.length
    })
    return buffer.buffer
  })
}

function loadOfflineArchive(path, options) {
  return Promise.resolve().then(function () {
    if (options.hosted) return readHostedOfflineArchive(path, options)
    return readOfflineBytes(path).then(function (asset) { return openOfflineBytes(asset, options) })
  })
}

function openOfflineBytes(asset, options) {
  var buffer = asset.buffer
  var type = offlineArchiveType(buffer)
  if (type === 'MBTiles') {
    var bytes = buffer.byteLength
    var via = asset.via
    adviseLargeMbtiles(bytes, options)
    checkMbtilesLength(buffer)
    var pending = openMbtilesLayer(buffer, options)
    asset.buffer = buffer = null
    return pending.then(function (layer) {
      return { type: type, layer: layer, via: via, bytes: bytes }
    })
  }
  if (buffer.byteLength < PMTILES_HEADER_BYTES) throw offlineTruncatedError()
  var source = {
    getKey: function () { return options.path },
    getBytes: function (offset, length) {
      // Refuse directory ranges pointing outside an in-memory archive.
      // The reader probes the first 16 KiB even for a smaller valid archive.
      if (offset < 0 || length < 0 || (offset !== 0 && offset + length > buffer.byteLength)) {
        return Promise.reject(offlineTruncatedError())
      }
      return Promise.resolve({ data: buffer.slice(offset, offset + length) })
    }
  }
  return openPmtilesLayer(source, options, asset.via, buffer.byteLength, buffer)
}

function archiveAttribution(options, declared) {
  // Remove tag tokens without using an HTML parser that might load resources.
  var credit = typeof declared === 'string'
    ? declared.replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^"'<>])*>|<!--[\s\S]*?-->/gi, '').trim()
    : ''
  credit = options.attribution || credit || t('offline_attribution_default')
  // Keep complete Unicode code points when shortening the attribution control.
  return escapeHtml(credit.match(/^(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]){0,160}/)[0])
}

function archiveBounds(bounds) {
  if (bounds && bounds.length === 4 && bounds.every(isFinite) &&
      bounds[0] >= -180 && bounds[2] <= 180 && bounds[1] >= -90 && bounds[3] <= 90 &&
      bounds[0] < bounds[2] && bounds[1] < bounds[3]) {
    return L.latLngBounds([bounds[1], bounds[0]], [bounds[3], bounds[2]])
  }
  return null
}

function archiveMaxDataZoom(max, options) {
  return options.maxDataZoom == null ? max : Math.min(max, options.maxDataZoom)
}

function openPmtilesLayer(source, options, via, bytes, prefix) {
  if (typeof pmtiles === 'undefined') {
    throw offlineArchiveError('offline_unsupported', 'PMTiles reader unavailable')
  }
  // Validate section boundaries before the library tries to decode the root directory.
  if (bytes != null) {
    var declared = pmtiles.bytesToHeader(prefix)
    if (['rootDirectory', 'jsonMetadata', 'leafDirectory', 'tileData'].some(function (section) {
      return declared[section + 'Length'] > 0 && declared[section + 'Offset'] + declared[section + 'Length'] > bytes
    })) {
      throw offlineTruncatedError()
    }
  }
  var archive = new pmtiles.PMTiles(source)
  var header, max
  return archive.getHeader().then(function (result) {
    header = result
    if (header.rootDirectoryLength <= 0 || header.minZoom > header.maxZoom || header.maxZoom > 30) {
      throw new Error('Invalid PMTiles header')
    }
    max = archiveMaxDataZoom(header.maxZoom, options)
    if (max < header.minZoom) {
      throw offlineArchiveError('offline_zoom_range', 'Configured maxzoom is below the archive minimum')
    }
    return header.jsonMetadataLength ? archive.getMetadata() : {}
  }).then(function (metadata) {
    var bounds = archiveBounds([header.minLon, header.minLat, header.maxLon, header.maxLat])
    var attribution = archiveAttribution(options, metadata && metadata.attribution)
    var layer
    if (header.tileType === pmtiles.TileType.Mvt) {
      if (typeof protomapsL === 'undefined') {
        throw offlineArchiveError('offline_unsupported', 'PMTiles vector renderer unavailable')
      }
      layer = protomapsL.leafletLayer({
        url: archive,
        flavor: 'light',
        minZoom: Math.max(0, header.minZoom - 2),
        // A single-zoom archive only has places to draw at its sole tile zoom.
        levelDiff: header.minZoom === max ? 0 : 1,
        maxDataZoom: max,
        maxZoom: Math.max(options.maxZoom, max),
        noWrap: true,
        bounds: bounds,
        attribution: attribution,
        zIndex: options.zIndex
      })
    } else {
      var mime = {}
      mime[pmtiles.TileType.Png] = 'image/png'
      mime[pmtiles.TileType.Jpeg] = 'image/jpeg'
      mime[pmtiles.TileType.Webp] = 'image/webp'
      var contentType = mime[header.tileType]
      if (!contentType) {
        throw offlineArchiveError('offline_unsupported_tile_format', 'Unsupported PMTiles tile type: ' + header.tileType)
      }
      layer = offlineRasterLayer(options, header.minZoom, max, bounds, attribution, function (coords) {
        return archive.getZxy(coords.z, coords.x, coords.y).then(function (tile) {
          return tile && { data: tile.data, mime: contentType }
        })
      })
    }
    return { type: 'PMTiles', layer: layer, via: via, bytes: bytes }
  })
}

function mbtilesZoom(value) {
  return /^\d{1,2}$/.test(String(value)) && Number(value) <= 30 ? Number(value) : null
}

function mbtilesImageType(data) {
  if (data[0] === 137 && data[1] === 80 && data[2] === 78 && data[3] === 71) return 'image/png'
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg'
  if (String.fromCharCode.apply(null, data.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode.apply(null, data.subarray(8, 12)) === 'WEBP') return 'image/webp'
  return null
}

function openMbtilesLayer(buffer, options) {
  if (typeof WebAssembly === 'undefined') {
    throw offlineArchiveError('offline_webassembly_required', 'WebAssembly unavailable')
  }
  if (typeof initSqlJs !== 'function') {
    throw offlineArchiveError('offline_browser_sqlite', 'SQLite reader unavailable in this browser')
  }
  return readOfflineXhr(options.wasmUrl).then(function (wasm) {
    var binary = new Uint8Array(wasm)
    // A damaged binary would otherwise abort inside sql.js as an uncaught error.
    // Report it through the same map notice as any other unreadable archive.
    if (typeof WebAssembly.validate === 'function' && !WebAssembly.validate(binary)) {
      throw offlineArchiveError('offline_failed', 'The SQLite WebAssembly binary is not valid')
    }
    return initSqlJs({ wasmBinary: binary })
  }).then(function (SQL) {
    var db = new SQL.Database(new Uint8Array(buffer))
    buffer = null
    var statement
    try {
      var metadata = Object.create(null)
      var tables = db.exec("SELECT name FROM sqlite_master WHERE name = 'metadata' COLLATE NOCASE")
      if (tables.length) {
        var rows = db.exec('SELECT name, value FROM metadata')
        if (rows.length) {
          rows[0].values.forEach(function (row) { metadata[String(row[0]).toLowerCase()] = row[1] })
        }
      }
      var mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
      var format = String(metadata.format || '').trim().toLowerCase()
      if (format === 'pbf' || format === 'mvt') {
        throw offlineArchiveError('offline_vector_mbtiles', 'MBTiles contains vector tiles')
      }
      var sample = db.exec('SELECT tile_data FROM tiles WHERE tile_data IS NOT NULL LIMIT 1')
      if (!sample.length) throw new Error('MBTiles is empty')
      if (format ? !Object.prototype.hasOwnProperty.call(mime, format) : !mbtilesImageType(sample[0].values[0][0])) {
        throw offlineArchiveError('offline_unsupported_tile_format', 'MBTiles does not declare a supported raster format')
      }

      var min = mbtilesZoom(metadata.minzoom)
      var max = mbtilesZoom(metadata.maxzoom)
      if (min == null || max == null || max < min) {
        var extent = db.exec('SELECT MIN(zoom_level), MAX(zoom_level) FROM tiles')[0].values[0]
        min = mbtilesZoom(extent[0])
        max = mbtilesZoom(extent[1])
      }
      if (min == null || max == null || max < min) throw new Error('Invalid MBTiles zoom levels')
      max = archiveMaxDataZoom(max, options)
      if (max < min) {
        throw offlineArchiveError('offline_zoom_range', 'Configured maxzoom is below the archive minimum')
      }

      var bounds = typeof metadata.bounds === 'string'
        ? archiveBounds(metadata.bounds.split(',').map(function (coordinate) {
          return coordinate.trim() ? Number(coordinate) : NaN
        }))
        : null
      statement = db.prepare('SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ? LIMIT 1')
      var layer = offlineRasterLayer(options, min, max, bounds, archiveAttribution(options, metadata.attribution), function (coords) {
        var row = Math.pow(2, coords.z) - 1 - coords.y
        var data
        try {
          statement.bind([coords.z, coords.x, row])
          if (statement.step()) data = statement.get()[0]
        } finally {
          statement.reset()
        }
        if (data == null) return null
        var tileType = mbtilesImageType(data)
        if (!tileType) throw new Error('Invalid MBTiles raster data')
        return { data: data, mime: tileType }
      })
      layer.once('remove', function () {
        statement.free()
        db.close()
      })
      return layer
    } catch (error) {
      if (statement) statement.free()
      db.close()
      throw error
    }
  })
}

function offlineRasterLayer(options, min, max, bounds, attribution, getTile) {
  var settings = {
    minZoom: Math.max(0, min - 2),
    minNativeZoom: min,
    maxNativeZoom: max,
    maxZoom: Math.max(options.maxZoom, max),
    noWrap: true,
    bounds: bounds,
    attribution: attribution,
    zIndex: options.zIndex
  }
  var layer = L.gridLayer(settings)
  layer.createTile = function (coords, done) {
    var canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    // Always complete asynchronously, including no-data tiles. Leaflet registers
    // the tile only after createTile returns.
    Promise.resolve().then(function () { return getTile(coords) }).then(function (payload) {
      if (!payload) {
        done(null, canvas)
        return
      }
      var image = new Image()
      var url = URL.createObjectURL(new Blob([payload.data], { type: payload.mime }))
      image.onload = function () {
        URL.revokeObjectURL(url)
        try {
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
          canvas.geofenceRasterPainted = true
        } catch (error) {
          done(error, canvas)
          return
        }
        done(null, canvas)
      }
      image.onerror = function () {
        URL.revokeObjectURL(url)
        done(new Error('Could not decode archive raster tile'), canvas)
      }
      image.src = url
    }).catch(function (error) { done(error, canvas) })
    return canvas
  }
  return layer
}

function offlineRasterHasVisibleTile(layer, mapContainer) {
  var container = layer.getContainer()
  if (!container) return false
  var viewport = mapContainer.getBoundingClientRect()
  var tiles = container.getElementsByTagName('canvas')
  for (var i = 0; i < tiles.length; i++) {
    if (!tiles[i].geofenceRasterPainted) continue
    var tile = tiles[i].getBoundingClientRect()
    if (tile.left < viewport.right && tile.right > viewport.left &&
        tile.top < viewport.bottom && tile.bottom > viewport.top) return true
  }
  return false
}
