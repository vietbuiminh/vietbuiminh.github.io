// Maps for _includes/map.html. Each .subsite-map element carries its settings,
// written by the include, as JSON in its data-map attribute.

import { GeologyPanel } from "./geology-panel.js";

const TERRAIN_EXAGGERATION = 2.5; // 1 is true height; more makes hills stand out at road-trip zoom levels
const TERRAIN_TILES = "https://tiles.mapterhorn.com/tilejson.json";
const SATELLITE_TILES = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg";
const SATELLITE_CREDIT =
    '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2020)';

// Other maps the map can switch to, each with a button (see LayerButtons below).
// The hiking map is Maptoolkit's free style; its terms ask for its logo on the map.
const HIKING_STYLE = "https://styles.maptoolkit.org/hiking.json";
const MAPTOOLKIT_LOGO = "https://unpkg.com/@maptoolkit/maplibre-logo-control@1.1.2/dist/maplibre-logo-control";
const MAPLIBRE_CREDIT = '<a href="https://maplibre.org/" target="_blank">MapLibre</a>'; // as in MapLibre's default credits
const GEOLOGY_TILES = "https://tiles.macrostrat.org/carto/{z}/{x}/{y}.png";
const GEOLOGY_CREDIT =
    'Geology from <a href="https://macrostrat.org">Macrostrat</a> and its <a href="https://macrostrat.org/maps">source maps</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>)';
const LAYER_CHOICES = [
    { id: "hiking", title: "Hiking map: trails and contour lines" },
    { id: "geology", title: "Geologic map: rock units and faults" },
];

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

// The geologic map, as a layer of the usual style, hidden until its button is pressed (a
// hidden layer downloads no tiles). It has no labels of its own, so it goes under the
// roads and labels and, with satellite, under the hill shading too, so the relief shows.
export function addGeology(style, visible = false) {
    style.sources = {
        ...style.sources,
        geology: { type: "raster", tiles: [GEOLOGY_TILES], tileSize: 512, attribution: GEOLOGY_CREDIT },
    };
    const hills = style.layers.findIndex((layer) => layer.id === "hills");
    const firstRoad = style.layers.findIndex((layer) => layer["source-layer"] === "transportation");
    const below = hills !== -1 ? hills : firstRoad !== -1 ? firstRoad : style.layers.length;
    style.layers.splice(below, 0, {
        id: "geology", type: "raster", source: "geology",
        layout: { visibility: visible ? "visible" : "none" }, paint: { "raster-opacity": 0.85 },
    });
    return style;
}

// Switching to or from the hiking map loads a whole other style. This keeps the reader's
// choices from the one before: globe or flat, and 3D terrain on or off (with the terrain
// source the terrain button needs).
export function keepViewChoices(previous, style) {
    if (!previous) return style;
    if (previous.projection) style.projection = previous.projection;
    else delete style.projection;
    if (previous.sources?.terrain) style.sources = { ...style.sources, terrain: previous.sources.terrain };
    if (previous.terrain) style.terrain = previous.terrain;
    else delete style.terrain;
    return style;
}

// Maptoolkit's logo control, loaded with its stylesheet the first time the hiking map shows.
let maptoolkitLogo;
function loadMaptoolkitLogo() {
    if (!maptoolkitLogo) {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = `${MAPTOOLKIT_LOGO}.css`;
        document.head.append(css);
        maptoolkitLogo = import(`${MAPTOOLKIT_LOGO}.js`);
    }
    return maptoolkitLogo;
}

// A group of buttons, with the other map controls, one for each map in LAYER_CHOICES.
// One shows at a time; pressing the lit button again goes back to the map as it started.
// onPick(id) switches the map (id is null for the usual map) and returns false if it
// can't yet, while a style is still loading.
class LayerButtons {
    constructor(onPick) {
        this.onPick = onPick;
    }

    onAdd(map) {
        this.map = map;
        this.shown = null;
        this.container = document.createElement("div");
        this.container.className = "maplibregl-ctrl maplibregl-ctrl-group";
        this.buttons = LAYER_CHOICES.map(({ id, title }) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = `subsite-map-layer subsite-map-${id}`;
            button.title = title;
            button.setAttribute("aria-label", title);
            button.setAttribute("aria-pressed", "false");
            button.innerHTML = '<span class="maplibregl-ctrl-icon" aria-hidden="true"></span>';
            button.addEventListener("click", () => this.pick(this.shown === id ? null : id));
            this.container.append(button);
            return button;
        });
        return this.container;
    }

    onRemove() {
        this.container.remove();
        this.map = undefined;
    }

    pick(id) {
        if (this.onPick(id) === false) return;
        this.shown = id;
        LAYER_CHOICES.forEach((choice, i) => this.buttons[i].setAttribute("aria-pressed", String(choice.id === id)));
    }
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
    // the style as set up in the include, with the geologic map hidden or shown
    const usualStyle = (geologyVisible) => (previous, style) =>
        keepViewChoices(previous, addGeology(config.satellite ? addSatelliteAndTerrain(previous, style) : style, geologyVisible));
    const map = new maplibregl.Map({
        container,
        style: config.style,
        transformStyle: usualStyle(false),
        attributionControl: false, // added below, so it can be swapped for Maptoolkit's terms
        center: points.length ? points[0].lngLat : [0, 20],
        zoom: points.length ? Number(config.zoom) || 9 : 1,
        pitch,
        maxPitch: 85,
        bounds,
        fitBoundsOptions: { padding: 60, maxZoom: 12, pitch },
        cooperativeGestures: true,
    });
    // Full screen fills the browser window. iPhones can't do that for part of a page, so
    // there MapLibre pins the map over the page instead (its maplibregl-pseudo-fullscreen class).
    map.addControl(new maplibregl.FullscreenControl(), "top-right");
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    // Shows where the reader is, as in MapLibre's "Locate the user" example. The browser
    // asks their permission first. The map then follows them as they move, until they
    // move the map themselves.
    map.addControl(new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
    }), "top-right");
    map.addControl(new maplibregl.GlobeControl(), "top-right"); // switch between globe and flat map
    if (config.satellite) {
        map.addControl(new maplibregl.TerrainControl({ source: "terrain", exaggeration: TERRAIN_EXAGGERATION }), "top-right");
    }
    let credits = new maplibregl.AttributionControl();
    map.addControl(credits);

    // Maptoolkit's terms: while its hiking map shows, its logo is on the map and the credits
    // stay open instead of folding behind the (i) button. Otherwise the credits are
    // MapLibre's default: folded, with a MapLibre link. Only an AttributionControl made
    // with no options gets those defaults; any options object, even {}, replaces them.
    let logo = null;
    let wantLogo = false;
    const maptoolkitTerms = async (on) => {
        map.removeControl(credits);
        credits = new maplibregl.AttributionControl(on ? { compact: false, customAttribution: MAPLIBRE_CREDIT } : undefined);
        map.addControl(credits);
        wantLogo = on;
        if (!on && logo) {
            map.removeControl(logo);
            logo = null;
        } else if (on && !logo) {
            try {
                const { LogoControl } = await loadMaptoolkitLogo();
                if (wantLogo && !logo) map.addControl((logo = new LogoControl()));
            } catch (error) {
                console.error("map: could not load the Maptoolkit logo", error);
            }
        }
    };

    // with the geologic map on, a click shows the rock column there (geology-panel.js)
    const geology = new GeologyPanel(maplibregl, map);
    let current = null; // the extra map showing: "hiking", "geology" or null
    const showMap = (id) => {
        if (id === "hiking" || current === "hiking") {
            // MapLibre waits for a style still loading before it starts the next one
            map.setStyle(id === "hiking" ? HIKING_STYLE : config.style, {
                diff: false,
                transformStyle: id === "hiking" ? keepViewChoices : usualStyle(id === "geology"),
            });
            maptoolkitTerms(id === "hiking");
        } else if (map.getLayer("geology")) {
            map.setLayoutProperty("geology", "visibility", id === "geology" ? "visible" : "none");
        } else {
            return false; // the usual style is still loading
        }
        current = id;
        geology.setActive(id === "geology");
    };
    map.addControl(new LayerButtons(showMap), "top-right");
    const pinColor = getComputedStyle(document.documentElement).getPropertyValue("--linkcolor").trim() || "#3fb1ce";
    // Places at the same spot, such as the start of one trip and the end of another, share
    // a pin: a second one would cover the first.
    const spots = new Map();
    for (const p of points) {
        const spot = p.lngLat.join();
        if (spots.has(spot)) spots.get(spot).push(p);
        else spots.set(spot, [p]);
    }
    for (const places of spots.values()) {
        const marker = new maplibregl.Marker({ color: places[0].color || pinColor }).setLngLat(places[0].lngLat);
        const content = document.createElement("div");
        const names = new Set();
        for (const p of places) {
            if (p.name && !names.has(p.name)) {
                names.add(p.name);
                const title = document.createElement("strong");
                title.textContent = p.name;
                content.append(title);
            }
            if (p.trip) {
                const trip = document.createElement("p");
                const dot = document.createElement("span");
                dot.className = "subsite-map-dot";
                if (p.color) dot.style.setProperty("--trip-color", p.color);
                trip.append(dot, p.trip);
                content.append(trip);
            }
            if (p.note) content.insertAdjacentHTML("beforeend", p.note);
        }
        if (names.size) marker.getElement().setAttribute("aria-label", [...names].join(", "));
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
