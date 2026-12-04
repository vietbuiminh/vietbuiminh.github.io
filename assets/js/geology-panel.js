// Click-to-inspect for the geologic map in subsite-map.js. While the geologic map shows,
// a click on the map asks Macrostrat (https://macrostrat.org/api) what is there and shows,
// stacked at the top left of the map:
//   - a bar: the rock at the surface, with its period and age
//   - under it, the column: the rock units stacked under that spot, youngest on top,
//     each in its rock type's colour and pattern (USGS/FGDC patterns, public domain)
// Styles are in assets/css/main.css ("geology panel").

const API = "https://macrostrat.org/api/v2";
const PATTERNS = "https://unpkg.com/geologic-patterns@2.0.0-dev1/assets/svg"; // {fill}.svg, CC0

async function getData(path) {
    const response = await fetch(API + path);
    if (!response.ok) throw new Error(`${response.status} from ${path}`);
    return (await response.json()).success.data;
}

// Rock-type patterns and the list of periods are the same for every click, so they load
// once per page, on the first click. A failed load is tried again on the next click.
let lookups;
function loadLookups() {
    lookups ??= Promise.all([
        getData("/defs/lithologies?all"),
        getData("/defs/intervals?timescale=international%20periods"),
    ]).then(([liths, periods]) => ({ fills: new Map(liths.map((l) => [l.lith_id, l.fill])), periods }),
        (error) => { lookups = undefined; throw error; });
    return lookups;
}

// Ages are in millions of years (Ma): 2500 -> "2,500 Ma", 0.0117 -> "11,700 yr", 0 -> "now"
const formatAge = (ma) => ma === 0 ? "now"
    : ma >= 1 ? `${ma.toLocaleString("en-US", { maximumFractionDigits: 1 })} Ma`
    : `${Math.round(ma * 1e6).toLocaleString("en-US")} yr`;

// oldest first, as geologists write it: "100.5–72.2 Ma"
function ageRange(older, younger) {
    const [a, b] = [formatAge(older), formatAge(younger)];
    return a.endsWith(" Ma") && b.endsWith(" Ma") ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}

function timeSpan(ma) {
    return ma >= 1000 ? `${(ma / 1000).toFixed(1)} Gyr` : ma >= 1 ? `${Math.round(ma)} Myr` : `${Math.round(ma * 1000)} kyr`;
}

// The period(s) a unit's ages fall in, e.g. "Cretaceous" or "Paleogene–Neogene". Ages older
// than the list (the Archean) fall back to the unit's own interval names.
function periodOf(older, younger, periods, fallback) {
    const first = periods.find((p) => p.t_age < older && older <= p.b_age);
    const last = periods.find((p) => p.t_age <= younger && younger < p.b_age) ?? first;
    if (!first) return { name: fallback, colors: ["#ddd", "#ddd"] };
    return { name: first === last ? first.name : `${first.name}–${last.name}`, colors: [first.color, last.color] };
}

// Words that say what kind of unit it is rather than which one, so "Kaibab Formation" on
// the map and "Kaibab Limestone" in the column both come down to "kaibab".
const RANK_WORDS = /\b(supergroup|group|gp|formation|fm|member|mbr|beds?|unit|lower|middle|upper|shale|sandstone|limestone|dolomite|granite|conglomerate|quartzite|schist|gneiss|tuff|basalt|clay|sand|gravel|siltstone|mudstone|of|the|and)\b/g;
const plainWords = (text) => ` ${(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}']+/gu, " ").trim()} `;

// Which column units are the rock at the surface where the map was clicked: the ones
// Macrostrat links to it (by unit or by stratigraphic name), or that share its name. If
// none do, the units of the same age stand in, and exact is false.
function surfaceUnits(surface, place, units) {
    if (!surface) return { matches: new Set(), exact: true };
    const unitIds = new Set(surface.macro_units ?? []);
    const nameIds = new Set(surface.strat_names ?? []);
    // "Coosawhatchie Formation of Hawthorn Group" is two names
    const names = [surface.strat_name, ...(place.macrostrat?.strat_names ?? []).map((s) => s.name)]
        .flatMap((name) => (name ?? "").split(/\s+of\s+/i))
        .map((name) => plainWords(name).replace(RANK_WORDS, " ").replace(/\s+/g, " "))
        .filter((name) => name.trim().length >= 3);
    const linked = units.filter((unit) => unitIds.has(unit.unit_id) || nameIds.has(unit.strat_name_id)
        || names.some((name) => plainWords(`${unit.unit_name} ${unit.strat_name_long ?? ""}`).includes(name)));
    if (linked.length || surface.b_int_age == null) return { matches: new Set(linked), exact: true };
    const sameAge = units.filter((unit) => unit.t_age < surface.b_int_age && unit.b_age > surface.t_int_age);
    return { matches: new Set(sameAge), exact: false };
}

// dark text on light colours, white on dark ones
function textOn(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    return 0.299 * r + 0.587 * g + 0.114 * b > 0.55 ? "#222" : "#fff";
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

function closeButton(onClick) {
    const button = el("button", "geo-close", "×");
    button.type = "button";
    button.setAttribute("aria-label", "Close");
    button.addEventListener("click", onClick);
    return button;
}

function link(href, text) {
    const a = el("a", null, text);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
}

export class GeologyPanel {
    constructor(maplibregl, map) {
        this.map = map;
        this.active = false;
        this.request = 0; // only the newest click's answer is shown
        this.marker = new maplibregl.Marker({ color: "#333", scale: 0.75 });
        this.container = map.getContainer();

        this.column = el("div", "geo-column");
        this.column.setAttribute("role", "region");
        this.column.setAttribute("aria-label", "Rock column");
        this.column.hidden = true;

        this.bar = el("div", "geo-bar");
        this.bar.setAttribute("role", "status");
        this.bar.hidden = true;
        this.barContent = el("div", "geo-bar-content");
        this.bar.append(this.barContent, closeButton(() => this.clear()));

        // the hint at the top left when the geologic map comes on; the first click replaces it
        this.hint = el("div", "geo-hint-box");
        this.hint.setAttribute("role", "status");
        this.hint.hidden = true;
        this.hint.append(el("span", null, "Click the map to see the rock layers there."),
            closeButton(() => (this.hint.hidden = true)));

        // one stack at the top left: the hint before the first click, then the bar and column
        this.side = el("div", "geo-side");
        this.side.append(this.hint, this.bar, this.column);
        this.container.append(this.side);

        // A click on a pin opens its popup instead. The reader's own location (the locate
        // button's dot and accuracy circle) is drawn with markers too, but has no popup, so
        // a click there still shows the rock.
        const PINS = ".maplibregl-marker:not(.maplibregl-user-location-dot, .maplibregl-user-location-accuracy-circle)";
        map.on("click", (event) => {
            if (!this.active || event.originalEvent.target.closest?.(PINS)) return;
            this.inspect(event.lngLat.wrap());
        });
    }

    // Called by the layer buttons when the geologic map is turned on or off.
    setActive(on) {
        this.active = on;
        this.container.classList.toggle("geo-active", on);
        this.clear();
        this.hint.hidden = !on;
    }

    clear() {
        this.request++;
        this.marker.remove();
        this.column.hidden = true;
        this.bar.hidden = true;
        this.hint.hidden = true;
    }

    showBar(...content) {
        this.barContent.replaceChildren(...content);
        this.bar.hidden = false;
    }

    showColumn(...content) {
        this.column.replaceChildren(...content);
        this.column.hidden = false;
        this.column.scrollTop = 0;
    }

    async inspect(lngLat) {
        const request = ++this.request;
        this.hint.hidden = true;
        this.marker.setLngLat(lngLat).addTo(this.map);
        this.showBar(el("span", "geo-hint", "Loading…"));
        this.column.hidden = true;
        const where = `lat=${lngLat.lat.toFixed(5)}&lng=${lngLat.lng.toFixed(5)}`;
        try {
            const [place, units, columns, { fills, periods }] = await Promise.all([
                getData(`/mobile/map_query?${where}&z=${Math.round(this.map.getZoom())}`),
                getData(`/units?${where}&response=long`),
                getData(`/columns?${where}`),
                loadLookups(),
            ]);
            if (request !== this.request) return; // a newer click, or close, took over
            // the first map unit with a name or an age (out at sea there's one with neither)
            const surface = place.burwell?.find((unit) => unit.name || unit.b_int_age != null);
            this.renderBar(surface, periods);
            this.renderColumn(columns[0], units, surface, fills, surfaceUnits(surface, place, units));
            this.keepInView(lngLat);
        } catch (error) {
            if (request !== this.request) return;
            console.error("geology:", error);
            this.column.hidden = true;
            this.showBar(el("span", "geo-hint", "Couldn't reach Macrostrat. Try again in a moment."));
        }
    }

    // The surface rock: name, then a chip with its period and age.
    renderBar(surface, periods) {
        if (!surface) {
            this.showBar(el("span", "geo-hint", "No geologic map here."));
            return;
        }
        const name = el("strong", "geo-name", surface.name || surface.strat_name || "Unnamed rock unit");
        const older = surface.b_int_age, younger = surface.t_int_age;
        if (older == null || younger == null) {
            this.showBar(name);
            return;
        }
        const fallback = surface.b_int_name === surface.t_int_name ? surface.b_int_name : `${surface.b_int_name}–${surface.t_int_name}`;
        const period = periodOf(older, younger, periods, fallback);
        const chip = el("span", "geo-period", period.name);
        chip.style.background = `linear-gradient(to right, ${period.colors.join(", ")})`;
        chip.style.color = textOn(period.colors[0]);
        chip.append(el("span", "geo-age", ageRange(older, younger)));
        chip.title = `${fallback} (million years ago: Ma)`;
        this.showBar(name, chip);
    }

    renderColumn(column, units, surface, fills, { matches, exact }) {
        if (!column && !surface) {
            this.column.hidden = true; // nothing here at all (the sea, say); the bar says so
            return;
        }
        const parts = [];
        if (column && units.length) {
            const head = el("div", "geo-column-head");
            const oldest = Math.max(...units.map((u) => u.b_age));
            const youngest = Math.min(...units.map((u) => u.t_age));
            head.append(el("div", "geo-column-name", column.col_name),
                el("div", "geo-column-span", `${units.length} units spanning ${timeSpan(oldest - youngest)}`));
            if (!exact && matches.size) head.append(el("div", "geo-column-key", "Dashed: same age as the surface rock"));
            const list = el("ol", "geo-units");
            for (const unit of units) {
                list.append(this.unitBlock(unit, fills, matches.has(unit) ? (exact ? "geo-match" : "geo-same-age") : null));
            }
            parts.push(head, list);
        } else {
            parts.push(el("p", "geo-note", "No rock column here. Macrostrat's columns cover mostly North America."));
        }
        // Macrostrat's terms: credit Macrostrat and the map each unit comes from
        const credit = el("p", "geo-credit");
        credit.append(link(column ? `https://macrostrat.org/columns/${column.col_id}` : "https://macrostrat.org", "Macrostrat"));
        if (surface?.ref?.url) {
            const ref = surface.ref;
            credit.append(". Surface map: ", link(ref.url, `${ref.name || ref.ref_title}${ref.ref_year ? ` (${ref.ref_year})` : ""}`));
        }
        parts.push(credit);
        this.showColumn(...parts);
        // scroll the outlined unit to the middle of the panel
        const outlined = this.column.querySelector(".geo-match, .geo-same-age");
        if (outlined) this.column.scrollTop = outlined.offsetTop - (this.column.clientHeight - outlined.offsetHeight) / 2;
    }

    // One unit: its main rock type's pattern over the unit's colour, its name on top.
    // highlight is geo-match (the rock at the surface), geo-same-age or null.
    unitBlock(unit, fills, highlight) {
        const block = el("li", highlight);
        const main = [...(unit.lith ?? [])].sort((a, b) => (b.prop ?? 0) - (a.prop ?? 0))[0];
        const fill = main && fills.get(main.lith_id);
        block.style.setProperty("--unit-color", unit.color || "#ccc");
        block.style.setProperty("--unit-text", unit.text_color || "#000");
        if (fill) block.style.backgroundImage = `url("${PATTERNS}/${fill}.svg")`;
        block.append(el("span", null, unit.unit_name));
        const rocks = [...new Set((unit.lith ?? []).map((l) => l.name))].join(", ");
        const interval = unit.b_int_name === unit.t_int_name ? unit.b_int_name : `${unit.b_int_name}–${unit.t_int_name}`;
        const note = { "geo-match": "The rock at the surface here", "geo-same-age": "Same age as the rock at the surface here" }[highlight];
        block.title = [unit.strat_name_long || unit.unit_name, rocks, `${interval}, ${ageRange(unit.b_age, unit.t_age)}`, note]
            .filter(Boolean).join("\n");
        return block;
    }

    // If the clicked spot ended up under the bar or the column, pan it to the middle of the
    // open part of the map: right of the column and below the bar.
    keepInView(lngLat) {
        const box = this.container.getBoundingClientRect();
        const point = this.map.project(lngLat);
        const rect = (node) => {
            if (node.hidden) return null;
            const r = node.getBoundingClientRect();
            return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top };
        };
        const bar = rect(this.bar), column = rect(this.column);
        const covered = [bar, column].some((r) => r && point.x > r.left - 30 && point.x < r.right + 30
            && point.y > r.top - 30 && point.y < r.bottom + 30);
        if (!covered) return;
        const left = column?.right ?? 0, top = bar?.bottom ?? 0;
        this.map.panBy([point.x - (left + box.width) / 2, point.y - (top + box.height) / 2]);
    }
}
