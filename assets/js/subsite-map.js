// Maps for _includes/map.html. Each .subsite-map element carries its settings,
// written by the include, as JSON in its data-map attribute.

const TERRAIN_EXAGGERATION = 1.5; // 1 is true height; more makes hills stand out at road-trip zoom levels
const TERRAIN_TILES = "https://tiles.mapterhorn.com/tilejson.json";
const SATELLITE_TILES = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg";
const SATELLITE_CREDIT =
    '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2020)';

// "35.08, -106.65" (latitude, longitude), [lat, lng] or lat/lng fields -> [lng, lat] for MapLibre
export function toLngLat(loc) {
    const parts = loc.coords == null ? [loc.lat, loc.lng]
        : Array.isArray(loc.coords) ? loc.coords : String(loc.coords).split(",");
    const [lat, lng] = parts.map((v) => (v == null || String(v).trim() === "" ? NaN : Number(v)));
    const ok = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    return ok ? [lng, lat] : null;
}

// Hybrid look, after MapLibre's "Display a hybrid satellite map with terrain elevation" example:
// satellite photos and hill shading go under the style's roads and labels, plus 3D terrain.
export function addSatelliteAndTerrain(_previousStyle, style) {
    style.projection = { type: "globe" };
    style.sources = {
        ...style.sources,
        satellite: { type: "raster", tiles: [SATELLITE_TILES], tileSize: 256, maxzoom: 15, attribution: SATELLITE_CREDIT },
        terrain: { type: "raster-dem", url: TERRAIN_TILES },
        hillshade: { type: "raster-dem", url: TERRAIN_TILES },
    };
    style.terrain = { source: "terrain", exaggeration: TERRAIN_EXAGGERATION };
    style.sky = { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 2, 0] };
    const firstRoad = style.layers.findIndex((layer) => layer["source-layer"] === "transportation");
    style.layers.splice(firstRoad === -1 ? style.layers.length : firstRoad, 0,
        { id: "satellite", type: "raster", source: "satellite" },
        { id: "hills", type: "hillshade", source: "hillshade", paint: { "hillshade-shadow-color": "#473B24" } },
    );
    return style;
}

function buildMap(maplibregl, container, config) {
    const pitch = Number(config.pitch) || 0;
    const points = [];
    for (const loc of config.locations ?? []) {
        const lngLat = toLngLat(loc);
        if (lngLat) points.push({ ...loc, lngLat });
        else console.warn(`map: skipped "${loc.name ?? "unnamed"}": coords should be "latitude, longitude", got`, loc.coords ?? [loc.lat, loc.lng]);
    }
    let bounds;
    if (points.length > 1) {
        bounds = new maplibregl.LngLatBounds(points[0].lngLat, points[0].lngLat);
        for (const p of points) bounds.extend(p.lngLat);
    }
    const map = new maplibregl.Map({
        container,
        style: config.style,
        transformStyle: config.satellite ? addSatelliteAndTerrain : undefined,
        center: points.length ? points[0].lngLat : [0, 20],
        zoom: points.length ? Number(config.zoom) || 9 : 1,
        pitch,
        maxPitch: 85,
        bounds,
        fitBoundsOptions: { padding: 60, maxZoom: 12, pitch },
        cooperativeGestures: true,
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.GlobeControl(), "top-right"); // switch between globe and flat map
    if (config.satellite) {
        map.addControl(new maplibregl.TerrainControl({ source: "terrain", exaggeration: TERRAIN_EXAGGERATION }), "top-right");
    }
    const pinColor = getComputedStyle(document.documentElement).getPropertyValue("--linkcolor").trim() || "#3fb1ce";
    for (const p of points) {
        const marker = new maplibregl.Marker({ color: pinColor }).setLngLat(p.lngLat);
        const content = document.createElement("div");
        if (p.name) {
            const title = document.createElement("strong");
            title.textContent = p.name;
            content.append(title);
            marker.getElement().setAttribute("aria-label", p.name);
        }
        if (p.note) content.insertAdjacentHTML("beforeend", p.note);
        if (content.childNodes.length) {
            marker.setPopup(new maplibregl.Popup({ offset: 25, maxWidth: "min(280px, 60%)" }).setDOMContent(content));
        }
        marker.addTo(map);
    }
    return map;
}

// A module runs once per page however many maps include it, so set up every map here.
const maps = [];
for (const el of document.querySelectorAll(".subsite-map[data-map]")) {
    try {
        maps.push([el, JSON.parse(el.dataset.map)]);
    } catch (error) {
        console.error("map: could not read the map settings", error);
    }
}
if (maps.length) {
    const maplibregl = await import(maps[0][1].maplibre);
    for (const [el, config] of maps) {
        try {
            buildMap(maplibregl, el, config);
        } catch (error) {
            console.error("map: could not draw the map", error);
        }
    }
}
