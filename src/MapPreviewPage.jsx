import { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, RefreshCw, Search } from "lucide-react";
import { usePortalTab } from "./lib/usePortalTab";
import { readPortalContext, writePortalContext } from "./lib/portalContext";
import { cityMarkers, propertyMarkers } from "./lib/mapPreviewModel";
import { createMapGesture } from "./lib/mapGesture";
import { pointWorld, viewForGesture, worldPoint } from "./lib/mapProjection";
import { issueBreakdown } from "./lib/mapIssueBreakdown";
import { buildInsights, cityName } from "./lib/insightsModel";
import InsightsSections from "./InsightsPreviewPage";
import "./MapPreviewPage.css";

const TILE = 256;
const initialView = { latitude: 39.5, longitude: -98.35, zoom: 4 };

function mapTiles(view, size) {
  const center = worldPoint(view.latitude, view.longitude, view.zoom);
  const left = center.x - size.width / 2;
  const top = center.y - size.height / 2;
  const tileZoom = Math.round(view.zoom);
  const tileSize = TILE * 2 ** (view.zoom - tileZoom);
  const limit = 2 ** tileZoom;
  const tiles = [];
  for (let y = Math.floor(top / tileSize); y <= Math.floor((top + size.height) / tileSize); y++) {
    if (y < 0 || y >= limit) continue;
    for (let x = Math.floor(left / tileSize); x <= Math.floor((left + size.width) / tileSize); x++) {
      tiles.push({ x, y, left: x * tileSize - left, top: y * tileSize - top,
        url: `https://tile.openstreetmap.org/${tileZoom}/${((x % limit) + limit) % limit}/${y}.png` });
    }
  }
  return { tiles, left, top, tileSize, tileZoom };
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

function IssueBreakdownChart({ rows }) {
  const [showAll, setShowAll] = useState(false);
  const bars = useMemo(() => issueBreakdown(rows), [rows]);
  if (!bars.length) return <p className="map-chart-empty">No flagged issues recorded.</p>;
  return <><ol className="map-chart" aria-label="Flagged issues by detail">
    {bars.slice(0, showAll ? undefined : 5).map((bar) => <li key={bar.label}>
      <div className="map-chart-label"><span>{bar.label}</span><strong>{bar.count}</strong></div>
      <div className="map-chart-track" aria-hidden="true"><span style={{ width: `${bar.width}%` }} /></div>
    </li>)}
  </ol>{bars.length > 5 && <button type="button" className="map-chart-more" onClick={() => setShowAll(!showAll)}>
    {showAll ? "Show top 5" : `Show ${bars.length - 5} more details`}</button>}</>;
}

function MapCanvas({ markers, selectedId, onSelect, onReset, resetKey }) {
  const ref = useRef(null);
  const gesture = useMemo(() => createMapGesture(), []);
  const frame = useRef(0);
  const pendingPan = useRef(null);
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
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const visiblePoints = markers.map((marker) => marker.point);
  const pointKey = markers.map((marker) => `${marker.id}:${marker.point.latitude}:${marker.point.longitude}`).join("|");
  useEffect(() => { setView(fitView(visiblePoints, size)); }, [pointKey, size.width, size.height, resetKey]);
  const { tiles, left, top, tileSize, tileZoom } = mapTiles(view, size);
  function changeZoom(delta) { setView((current) => ({ ...current, zoom: Math.max(3, Math.min(17, current.zoom + delta)) })); }
  function pointerDown(event) {
    const captureIds = gesture.down(event, view, Boolean(event.target.closest("button")));
    for (const id of captureIds) {
      try { event.currentTarget.setPointerCapture(id); } catch { /* Pointer may have ended. */ }
    }
  }
  function pointerMove(event) {
    const movement = gesture.move(event);
    if (!movement) return;
    const rect = event.currentTarget.getBoundingClientRect();
    pendingPan.current = { movement, bounds: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } };
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      const { movement: next, bounds } = pendingPan.current;
      setView(viewForGesture(next, bounds));
      frame.current = 0;
    });
  }
  function pointerUp(event) { gesture.up(event); }
  return <div className="map-canvas" ref={ref} onPointerDown={pointerDown} onPointerMove={pointerMove}
    onPointerUp={pointerUp} onPointerCancel={pointerUp}>
    {tiles.map((tile) => <img key={`${tileZoom}-${tile.x}-${tile.y}`} src={tile.url} alt="" draggable="false"
      style={{ left: tile.left, top: tile.top, width: tileSize, height: tileSize }} />)}
    {markers.map((marker) => {
      const point = marker.point;
      const projected = worldPoint(point.latitude, point.longitude, view.zoom);
      const x = projected.x - left; const y = projected.y - top;
      if (x < -40 || y < -40 || x > size.width + 40 || y > size.height + 40) return null;
      const description = marker.kind === "city"
        ? `${marker.label}: ${marker.count} properties, ${marker.issueCount} flagged issues`
        : `${marker.label}: ${marker.count} flagged issues`;
      return <button key={marker.id} type="button" className={`map-pin ${marker.kind} ${selectedId === marker.id ? "selected" : ""}`}
        style={{ left: x, top: y }} title={description} aria-label={description}
        onClick={() => onSelect(marker.id)}><strong>{marker.count}</strong></button>;
    })}
    <div className="map-controls"><button type="button" className="map-reset" onClick={onReset}>Reset view</button>
      <button type="button" aria-label="Zoom in" onClick={() => changeZoom(1)}>+</button>
      <button type="button" aria-label="Zoom out" onClick={() => changeZoom(-1)}>−</button></div>
    <div className="map-attribution">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors</div>
  </div>;
}

export default function MapPreviewPage() {
  const { session, reads, revision } = usePortalTab();
  const [orgs, setOrgs] = useState([]);
  const [orgId, setOrgId] = useState("");
  const [rows, setRows] = useState([]);
  const [inspections, setInspections] = useState({ inspectedPropertyIds: [], completedVisits: 0 });
  const [loadedDataOrgId, setLoadedDataOrgId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [city, setCity] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [resetKey, setResetKey] = useState(0);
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
  }, [token, reads, revision, refreshKey]);

  const org = orgs.find((item) => item.id === orgId);
  const properties = org?.properties || [];
  useEffect(() => {
    if (!orgId || !token) return;
    let active = true;
    setRows([]);
    setInspections({ inspectedPropertyIds: [], completedVisits: 0 });
    setLoadedDataOrgId("");
    setError("");
    Promise.all([
      reads.read(`/api/punch-list?mode=map-summary&orgId=${encodeURIComponent(orgId)}`),
      reads.read(`/api/map-preview?mode=inspections&orgId=${encodeURIComponent(orgId)}`),
    ]).then(async (responses) => {
      const bodies = await Promise.all(responses.map((response) => response.json().catch(() => ({}))));
      const failed = responses.findIndex((response) => !response.ok);
      if (failed >= 0) throw new Error(bodies[failed].error || "Unable to load portfolio data.");
      return bodies;
    }).then(([issues, inspectionData]) => {
      if (active) { setRows(issues.rows || []); setInspections(inspectionData); }
    })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoadedDataOrgId(orgId); });
    return () => { active = false; };
  }, [orgId, token, reads, revision, refreshKey]);

  const insights = useMemo(() => buildInsights(properties, rows, inspections.inspectedPropertyIds),
    [properties, rows, inspections]);
  const distinctRows = useMemo(() => insights.issues.map((issue) => ({ ...issue, detailType: issue.detail })), [insights]);
  const issuesByProperty = useMemo(() => {
    const grouped = new Map();
    for (const row of distinctRows) {
      const id = row.propertyId;
      if (!id) continue;
      const list = grouped.get(id) || [];
      list.push(row); grouped.set(id, list);
    }
    return grouped;
  }, [distinctRows]);
  const cities = useMemo(() => {
    const grouped = new Map();
    for (const property of properties) {
      const name = cityName(property);
      const item = grouped.get(name) || { name, properties: [], issues: [] };
      item.properties.push(property);
      item.issues.push(...(issuesByProperty.get(property.id) || []));
      grouped.set(name, item);
    }
    return [...grouped.values()].sort((a, b) => b.issues.length - a.issues.length || a.name.localeCompare(b.name));
  }, [properties, issuesByProperty]);
  const activeCity = cities.find((item) => item.name === city);
  const markers = useMemo(() => activeCity
    ? propertyMarkers(activeCity.properties, issuesByProperty)
    : cityMarkers(cities), [activeCity, issuesByProperty, cities]);
  const shownProperties = properties.filter((property) => {
    const name = cityName(property);
    const haystack = `${property.name || ""} ${property.addressLine1 || ""} ${name}`.toLowerCase();
    return (!city || city === name) && haystack.includes(query.trim().toLowerCase());
  });
  const selected = properties.find((property) => property.id === selectedId);
  const selectedIssues = selected ? issuesByProperty.get(selected.id) || [] : [];
  function openPunchList(property) {
    writePortalContext(session, { orgId, propertyId: property.id });
  }

  if (!session) return <main className="map-page"><div className="map-shell"><h1>Map preview</h1><p>Sign in to view the map.</p><a href="/reports">Sign in</a></div></main>;
  if (error && !orgs.length) return <main className="map-page"><div className="map-shell"><h1>Map preview</h1><p role="alert">{error}</p><a href="/reports">Back to Reports</a></div></main>;
  return <main className="map-page"><div className="map-shell">
    <div className="map-heading"><div><span className="map-eyebrow">PRIVATE PREVIEW</span><h1>Portfolio map &amp; insights</h1>
      <p>Explore property locations, flagged issues, and patterns across cities.</p></div>
      <button type="button" className="map-refresh" onClick={() => { reads.clear(); setRefreshKey((key) => key + 1); }}><RefreshCw size={15} /> Refresh</button></div>
    <div className="map-toolbar">
      <label>Organization<select value={orgId} onChange={(event) => {
        const nextOrgId = event.target.value;
        writePortalContext(session, { orgId: nextOrgId, propertyId: "" });
        setOrgId(nextOrgId); setSelectedId(""); setCity("");
      }}>
        {orgs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div>
    {error && <p className="map-error" role="alert">{error}</p>}
    {loading || (orgId && loadedDataOrgId !== orgId)
      ? <p className="map-loading">Loading property and issue history…</p> : !error && <>
    <div className="map-layout">
      <div className="map-main">
        <MapCanvas markers={markers} selectedId={city ? selectedId : ""} resetKey={resetKey}
          onReset={() => { setCity(""); setSelectedId(""); setQuery(""); setResetKey((key) => key + 1); }} onSelect={(id) => {
          if (city) setSelectedId(selectedId === id ? "" : id);
          else { setCity(id); setSelectedId(""); }
        }} />
        <p className="map-footnote">{city
          ? `Showing ${city}. Tap a number for property details.`
          : "Numbers show properties by city. Tap one to explore its properties."}
          {city && <button type="button" onClick={() => { setCity(""); setSelectedId(""); }}> Show all cities</button>}
          <span> Use two fingers to move or pinch. Locations are approximate.</span></p>
        <details className="map-notes"><summary>Map data notes</summary><p>Locations use <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a> postal data. Issue counts include recorded flags at every resolution status.</p></details>
      </div>
      <aside className="map-sidebar"><div className="map-section-title"><h2>{selected ? "Property details" : city ? `Properties in ${city}` : "Properties"}</h2><span>{shownProperties.length} shown</span></div>
        {selected ? <div className="map-selected"><button type="button" className="map-back" onClick={() => setSelectedId("")}>← All properties</button>
          <h3>{selected.name || "Unnamed property"}</h3><p>{[selected.addressLine1, selected.city, selected.state, selected.postalCode].filter(Boolean).join(", ")}</p>
          <div className="map-selected-count"><strong>{selectedIssues.length}</strong><span>flagged issues, any resolution</span></div>
          <h4 className="map-chart-heading">Issues by detail</h4><IssueBreakdownChart rows={selectedIssues} />
          <a className="map-open-link" href="/punch-list" onClick={() => openPunchList(selected)}>Open Punch List ↗</a>
        </div> : <><label className="map-search"><Search size={16} /><input type="search" placeholder="Search properties" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <div className="map-property-list">{shownProperties.map((property) => <button key={property.id} type="button" onClick={() => {
            setCity(cityName(property));
            setSelectedId(property.id);
          }}>
            <span className="map-property-icon"><MapPin size={16} /></span><span><strong>{property.name || "Unnamed property"}</strong>
              <small>{[property.city, property.state].filter(Boolean).join(", ") || "City unavailable"}</small></span>
            <b>{(issuesByProperty.get(property.id) || []).length}</b></button>)}
            {!shownProperties.length && <p className="map-empty-list">No properties match these filters.</p>}</div></>}
      </aside>
    </div>
    <InsightsSections properties={properties} rows={rows} inspections={inspections} city={city}
      onCityChange={(name) => { setCity(name); setSelectedId(""); }} />
    </>}
  </div></main>;
}
