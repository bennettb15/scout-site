import { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, RefreshCw, Search } from "lucide-react";
import { usePortalTab } from "./lib/usePortalTab";
import { readPortalContext, writePortalContext } from "./lib/portalContext";
import { pointForState } from "./lib/mapStateCenters";
import "./MapPreviewPage.css";

const TILE = 256;
const initialView = { latitude: 39.5, longitude: -98.35, zoom: 4 };

function worldPoint(latitude, longitude, zoom) {
  const scale = TILE * 2 ** zoom;
  const lat = Math.max(-85.0511, Math.min(85.0511, latitude)) * Math.PI / 180;
  return {
    x: (longitude + 180) / 360 * scale,
    y: (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * scale,
  };
}

function pointWorld(x, y, zoom) {
  const scale = TILE * 2 ** zoom;
  return {
    longitude: x / scale * 360 - 180,
    latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI,
  };
}

function mapTiles(view, size) {
  const center = worldPoint(view.latitude, view.longitude, view.zoom);
  const left = center.x - size.width / 2;
  const top = center.y - size.height / 2;
  const limit = 2 ** view.zoom;
  const tiles = [];
  for (let y = Math.floor(top / TILE); y <= Math.floor((top + size.height) / TILE); y++) {
    if (y < 0 || y >= limit) continue;
    for (let x = Math.floor(left / TILE); x <= Math.floor((left + size.width) / TILE); x++) {
      tiles.push({ x, y, left: x * TILE - left, top: y * TILE - top,
        url: `https://tile.openstreetmap.org/${view.zoom}/${((x % limit) + limit) % limit}/${y}.png` });
    }
  }
  return { tiles, left, top };
}

function fitView(points, size) {
  if (!points.length) return initialView;
  for (let zoom = 14; zoom >= 3; zoom--) {
    const projected = points.map((point) => worldPoint(point.latitude, point.longitude, zoom));
    const xs = projected.map((point) => point.x);
    const ys = projected.map((point) => point.y);
    const minX = Math.min(...xs); const maxX = Math.max(...xs);
    const minY = Math.min(...ys); const maxY = Math.max(...ys);
    if (maxX - minX <= Math.max(100, size.width - 110) &&
        maxY - minY <= Math.max(100, size.height - 110)) {
      return { ...pointWorld((minX + maxX) / 2, (minY + maxY) / 2, zoom), zoom };
    }
  }
  return initialView;
}

function IssueTags({ rows }) {
  const counts = new Map();
  for (const row of rows) {
    const trade = String(row.trade || "General").trim() || "General";
    counts.set(trade, (counts.get(trade) || 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return top.length ? <div className="map-issue-tags">{top.map(([trade, count]) =>
    <span key={trade}>{trade} <strong>{count}</strong></span>)}</div>
    : <span className="map-empty-issues">No matching issues</span>;
}

function MapCanvas({ properties, points, selectedId, onSelect }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const [size, setSize] = useState({ width: 720, height: 490 });
  const [view, setView] = useState(initialView);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      setSize({ width: rect.width, height: rect.height });
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const visiblePoints = properties.map((property) => points[property.id]).filter(Boolean);
  const pointKey = properties.map((property) => `${property.id}:${points[property.id]?.latitude || ""}`).join("|");
  useEffect(() => { setView(fitView(visiblePoints, size)); }, [pointKey, size.width, size.height]);
  useEffect(() => {
    const point = points[selectedId];
    if (point) setView((current) => ({ ...current, latitude: point.latitude, longitude: point.longitude }));
  }, [selectedId]);
  const { tiles, left, top } = mapTiles(view, size);
  function changeZoom(delta) { setView((current) => ({ ...current, zoom: Math.max(3, Math.min(17, current.zoom + delta)) })); }
  function pointerDown(event) {
    if (event.target.closest("button")) return;
    drag.current = { x: event.clientX, y: event.clientY, view };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event) {
    if (!drag.current) return;
    const { x, y, view: start } = drag.current;
    const center = worldPoint(start.latitude, start.longitude, start.zoom);
    setView({ ...pointWorld(center.x - (event.clientX - x), center.y - (event.clientY - y), start.zoom), zoom: start.zoom });
  }
  return <div className="map-canvas" ref={ref} onPointerDown={pointerDown} onPointerMove={pointerMove}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
    {tiles.map((tile) => <img key={`${view.zoom}-${tile.x}-${tile.y}`} src={tile.url} alt="" draggable="false"
      style={{ left: tile.left, top: tile.top }} />)}
    {properties.map((property) => {
      const point = points[property.id];
      if (!point) return null;
      const projected = worldPoint(point.latitude, point.longitude, view.zoom);
      const x = projected.x - left; const y = projected.y - top;
      if (x < -40 || y < -40 || x > size.width + 40 || y > size.height + 40) return null;
      return <button key={property.id} type="button" className={`map-pin ${selectedId === property.id ? "selected" : ""}`}
        style={{ left: x, top: y }} title={`${property.name}: ${property.count} properties`} aria-label={`Filter ${property.name}, ${property.count} properties`}
        onClick={() => onSelect(property.id)}>{property.count}</button>;
    })}
    <div className="map-controls"><button type="button" aria-label="Zoom in" onClick={() => changeZoom(1)}>+</button>
      <button type="button" aria-label="Zoom out" onClick={() => changeZoom(-1)}>−</button></div>
    <div className="map-attribution">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors</div>
  </div>;
}

export default function MapPreviewPage() {
  const { session, reads, revision } = usePortalTab();
  const [orgs, setOrgs] = useState([]);
  const [orgId, setOrgId] = useState("");
  const [rows, setRows] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [state, setState] = useState("");
  const [city, setCity] = useState("");
  const [status, setStatus] = useState("open");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const token = session?.access_token;

  useEffect(() => {
    if (!token) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError("");
    reads.read("/api/map-preview").then(async (response) => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to load map preview.");
      return body.orgs || [];
    }).then((items) => {
      if (!active) return;
      setOrgs(items);
      const saved = readPortalContext(session).orgId;
      setOrgId(items.find((item) => item.id === saved)?.id || items[0]?.id || "");
    }).catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reads, revision]);

  const org = orgs.find((item) => item.id === orgId);
  const properties = org?.properties || [];
  useEffect(() => {
    if (!orgId || !token) return;
    let active = true;
    setRows([]);
    reads.read(`/api/punch-list?orgId=${encodeURIComponent(orgId)}`).then(async (response) => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to load issues.");
      return body.rows || [];
    }).then((items) => { if (active) setRows(items); })
      .catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [orgId, token, reads, revision]);

  const filteredRows = useMemo(() => rows.filter((row) => status === "all" ||
    (status === "open" ? row.status !== "resolved" : row.status === status)), [rows, status]);
  const issuesByProperty = useMemo(() => {
    const grouped = new Map();
    for (const row of filteredRows) {
      const id = row.property?.id;
      if (!id) continue;
      const list = grouped.get(id) || [];
      list.push(row); grouped.set(id, list);
    }
    return grouped;
  }, [filteredRows]);
  const cities = useMemo(() => {
    const grouped = new Map();
    for (const property of properties) {
      const name = [property.city, property.state].filter(Boolean).join(", ") || "City unavailable";
      const item = grouped.get(name) || { name, properties: [], issues: [] };
      item.properties.push(property);
      item.issues.push(...(issuesByProperty.get(property.id) || []));
      grouped.set(name, item);
    }
    return [...grouped.values()].sort((a, b) => b.issues.length - a.issues.length || a.name.localeCompare(b.name));
  }, [properties, issuesByProperty]);
  const states = useMemo(() => {
    const grouped = new Map();
    for (const property of properties) {
      const code = String(property.state || "").trim().toUpperCase();
      if (!pointForState(code)) continue;
      const item = grouped.get(code) || { id: code, name: code, count: 0 };
      item.count += 1;
      grouped.set(code, item);
    }
    return [...grouped.values()];
  }, [properties]);
  const points = useMemo(() => Object.fromEntries(states.map((item) => [item.id, pointForState(item.id)])), [states]);
  const shownProperties = properties.filter((property) => {
    const cityName = [property.city, property.state].filter(Boolean).join(", ") || "City unavailable";
    const haystack = `${property.name || ""} ${property.addressLine1 || ""} ${cityName}`.toLowerCase();
    return (!state || property.state?.toUpperCase() === state) &&
      (!city || city === cityName) && haystack.includes(query.trim().toLowerCase());
  });
  const selected = properties.find((property) => property.id === selectedId);
  const selectedIssues = selected ? issuesByProperty.get(selected.id) || [] : [];
  function openPunchList(property) {
    writePortalContext(session, { orgId, propertyId: property.id });
  }

  if (!session) return <main className="map-page"><div className="map-shell"><h1>Map preview</h1><p>Sign in to view the map.</p><a href="/reports">Sign in</a></div></main>;
  if (error && !orgs.length) return <main className="map-page"><div className="map-shell"><h1>Map preview</h1><p role="alert">{error}</p><a href="/reports">Back to Reports</a></div></main>;
  return <main className="map-page"><div className="map-shell">
    <div className="map-heading"><div><span className="map-eyebrow">PRIVATE PREVIEW</span><h1>Property map</h1>
      <p>See where your properties are and which issues appear most often.</p></div>
      <button type="button" className="map-refresh" onClick={() => location.reload()}><RefreshCw size={15} /> Refresh</button></div>
    <div className="map-toolbar">
      <label>Organization<select value={orgId} onChange={(event) => { setOrgId(event.target.value); setSelectedId(""); setCity(""); setState(""); }}>
        {orgs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Issues<select value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="open">Open + pending review</option><option value="active">Active only</option>
        <option value="pending_review">Pending review</option><option value="resolved">Resolved</option><option value="all">All statuses</option>
      </select></label>
      <label>City<select value={city} onChange={(event) => { setCity(event.target.value); setState(""); setSelectedId(""); }}>
        <option value="">All cities</option>{cities.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select></label>
    </div>
    {error && <p className="map-error" role="alert">{error}</p>}
    <div className="map-stats"><div><strong>{properties.length}</strong><span>Properties</span></div>
      <div><strong>{cities.length}</strong><span>Cities</span></div><div><strong>{filteredRows.length}</strong><span>Matching issues</span></div>
      <div><strong>{states.length}</strong><span>States on map</span></div></div>
    {loading ? <p className="map-loading">Loading preview…</p> : <div className="map-layout">
      <div className="map-main">
        <MapCanvas properties={states} points={points} selectedId={state} onSelect={(code) => { setState((current) => current === code ? "" : code); setCity(""); setSelectedId(""); }} />
        <p className="map-footnote">Markers show approximate state centers, not property addresses. Select a state to filter the city and property breakdowns. Issue totals use the current Punch List response.
          {state && <button type="button" onClick={() => setState("")}> Clear {state} filter</button>}</p>
        <section className="map-cities"><div className="map-section-title"><h2>Issues by city</h2><span>{status === "open" ? "Open + pending review" : status.replaceAll("_", " ")}</span></div>
          <div className="map-city-grid">{cities.filter((item) => (!city || item.name === city) && (!state || item.properties.some((property) => property.state?.toUpperCase() === state))).map((item) =>
            <button key={item.name} type="button" onClick={() => { setCity(item.name); setSelectedId(""); }} className="map-city-card">
              <span className="map-city-top"><strong>{item.name}</strong><b>{item.issues.length}</b></span>
              <small>{item.properties.length} {item.properties.length === 1 ? "property" : "properties"}</small>
              <IssueTags rows={item.issues} />
            </button>)}</div>
        </section>
      </div>
      <aside className="map-sidebar"><div className="map-section-title"><h2>{selected ? "Property details" : "Properties"}</h2><span>{shownProperties.length} shown</span></div>
        {selected ? <div className="map-selected"><button type="button" className="map-back" onClick={() => setSelectedId("")}>← All properties</button>
          <h3>{selected.name || "Unnamed property"}</h3><p>{[selected.addressLine1, selected.city, selected.state, selected.postalCode].filter(Boolean).join(", ")}</p>
          <div className="map-selected-count"><strong>{selectedIssues.length}</strong><span>matching issues</span></div>
          <IssueTags rows={selectedIssues} />
          <a className="map-open-link" href="/punch-list" onClick={() => openPunchList(selected)}>Open Punch List ↗</a>
        </div> : <><label className="map-search"><Search size={16} /><input type="search" placeholder="Search properties" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <div className="map-property-list">{shownProperties.map((property) => <button key={property.id} type="button" onClick={() => setSelectedId(property.id)}>
            <span className="map-property-icon"><MapPin size={16} /></span><span><strong>{property.name || "Unnamed property"}</strong>
              <small>{[property.city, property.state].filter(Boolean).join(", ") || "City unavailable"}</small></span>
            <b>{(issuesByProperty.get(property.id) || []).length}</b></button>)}
            {!shownProperties.length && <p className="map-empty-list">No properties match these filters.</p>}</div></>}
      </aside>
    </div>}
  </div></main>;
}
