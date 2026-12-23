import { useEffect, useMemo, useState } from "react";
import { usePortalTab } from "./lib/usePortalTab";
import { readPortalContext, writePortalContext } from "./lib/portalContext";
import { buildInsights, cityName } from "./lib/insightsModel";
import "./InsightsPreviewPage.css";

const percent = (rate) => rate == null ? "—" : `${Math.round(rate * 100)}%`;

export default function InsightsPreviewPage() {
  const { session, reads, revision } = usePortalTab();
  const [orgs, setOrgs] = useState([]);
  const [orgId, setOrgId] = useState("");
  const [rows, setRows] = useState([]);
  const [inspections, setInspections] = useState({ inspectedPropertyIds: [], completedVisits: 0 });
  const [city, setCity] = useState("");
  const [detail, setDetail] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const token = session?.access_token;

  useEffect(() => {
    if (!token) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError("");
    reads.read("/api/map-preview").then(async (response) => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Unable to load organizations.");
      return body.orgs || [];
    }).then((items) => {
      if (!active) return;
      setOrgs(items);
      const saved = readPortalContext(session).orgId;
      setOrgId(items.find((item) => item.id === saved)?.id || items[0]?.id || "");
    }).catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reads, revision, session]);

  useEffect(() => {
    if (!orgId || !token) return;
    let active = true;
    setLoading(true); setError(""); setRows([]);
    setInspections({ inspectedPropertyIds: [], completedVisits: 0 });
    Promise.all([
      reads.read(`/api/punch-list?mode=map-summary&orgId=${encodeURIComponent(orgId)}`),
      reads.read(`/api/map-preview?mode=inspections&orgId=${encodeURIComponent(orgId)}`),
    ]).then(async (responses) => {
      const bodies = await Promise.all(responses.map((response) => response.json().catch(() => ({}))));
      const failed = responses.findIndex((response) => !response.ok);
      if (failed >= 0) throw new Error(bodies[failed].error || "Unable to load insights.");
      return bodies;
    }).then(([issues, inspectionData]) => {
      if (!active) return;
      setRows(issues.rows || []);
      setInspections(inspectionData);
    }).catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [orgId, token, reads, revision]);

  const org = orgs.find((item) => item.id === orgId);
  const properties = org?.properties || [];
  const all = useMemo(() => buildInsights(properties, rows, inspections.inspectedPropertyIds),
    [properties, rows, inspections]);
  const scopedProperties = useMemo(() => city ? properties.filter((property) => cityName(property) === city) : properties,
    [city, properties]);
  const scoped = useMemo(() => buildInsights(scopedProperties, rows, inspections.inspectedPropertyIds),
    [scopedProperties, rows, inspections]);
  const shownProperties = useMemo(() => scopedProperties.map((property) => ({
    ...property, issues: scoped.issues.filter((issue) => issue.propertyId === property.id && (!detail || issue.detail === detail)),
  })).filter((property) => !detail || property.issues.length).sort((a, b) => b.issues.length - a.issues.length ||
    (a.name || "").localeCompare(b.name || "")), [scopedProperties, scoped.issues, detail]);

  function openProperty(property) {
    writePortalContext(session, { orgId, propertyId: property.id });
  }

  if (!session) return <main className="insights-page"><div className="insights-shell"><h1>Portfolio insights</h1><p>Sign in to view the preview.</p><a href="/reports">Sign in</a></div></main>;
  return <main className="insights-page"><div className="insights-shell">
    <header className="insights-heading"><div><span className="insights-eyebrow">PRIVATE PREVIEW</span><h1>Portfolio insights</h1>
      <p>Find recurring capture details across properties and cities.</p></div>
      <a href="/map-preview">View property map <span aria-hidden="true">↗</span></a></header>
    <div className="insights-toolbar"><label>Organization<select value={orgId} onChange={(event) => { setOrgId(event.target.value); setCity(""); setDetail(""); }}>
      {orgs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label><label>City<select value={city} onChange={(event) => { setCity(event.target.value); setDetail(""); }}>
      <option value="">All cities</option>{all.cities.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
    </select></label></div>
    {error && <p className="insights-error" role="alert">{error}</p>}
    {loading ? <p className="insights-loading">Loading inspection and issue history…</p> : !error && <>
      <section className="insights-kpis" aria-label="Portfolio totals">
        <div><strong>{scoped.tracked}</strong><span>Tracked properties</span></div>
        <div><strong>{scoped.inspected}</strong><span>With completed reports</span></div>
        <div><strong>{scoped.affected}</strong><span>Inspected properties with flags</span></div>
        <div><strong>{scoped.issues.length}</strong><span>Recorded issues</span></div>
      </section>
      <div className="insights-grid">
        <section className="insights-card insights-details"><div className="insights-section-heading"><div><h2>What appears most often?</h2>
          <p>Properties affected by capture detail · all resolution statuses</p></div>{detail && <button type="button" onClick={() => setDetail("")}>Clear detail</button>}</div>
          {scoped.details.length ? <div className="insights-bars">{scoped.details.map((item) => <button type="button" key={item.name}
            className={detail === item.name ? "active" : ""} onClick={() => setDetail(detail === item.name ? "" : item.name)}>
            <span className="insights-bar-top"><strong>{item.name}</strong><b>{item.affected} <small>properties</small></b></span>
            <span className="insights-bar-track"><span style={{ width: `${item.rate == null ? 0 : item.rate * 100}%` }} /></span>
            <span className="insights-bar-bottom">{percent(item.rate)} of {scoped.inspected} inspected · {item.issues} issues · {item.cities} {item.cities === 1 ? "city" : "cities"}</span>
          </button>)}</div> : <p className="insights-empty">No flagged issues recorded for this selection.</p>}
        </section>
        <section className="insights-card insights-explainer"><h2>How to read this</h2>
          <p><strong>One issue across angles.</strong> Photos with the same issue ID count once. {scoped.unlinkedRows ? `${scoped.unlinkedRows} photo ${scoped.unlinkedRows === 1 ? "row has" : "rows have"} no issue link and may include multiple angles of one finding.` : "All displayed rows have an issue link."}</p>
          <p><strong>Rates use completed reports.</strong> The denominator is properties with at least one completed report. Affected properties are counted once per detail.</p>
          <p><strong>Capture detail is a provisional label.</strong> “Foundation,” “Siding,” and similar values come from photo capture. They are not yet reviewed defect categories.</p>
          <p><strong>History stays visible.</strong> Resolved issues remain in these totals.</p>
        </section>
      </div>
      <section className="insights-card insights-cities"><div className="insights-section-heading"><div><h2>Where are flags concentrated?</h2>
        <p>Select a city to compare capture details and inspect its properties.</p></div>{city && <button type="button" onClick={() => { setCity(""); setDetail(""); }}>All cities</button>}</div>
        <div className="insights-table-wrap"><table><thead><tr><th>City</th><th>Inspected</th><th>Affected</th><th>Share</th><th>Issues</th><th>Most recorded detail</th></tr></thead>
          <tbody>{all.cities.map((item) => <tr key={item.name} className={city === item.name ? "selected" : ""}>
            <th scope="row"><button type="button" onClick={() => { setCity(city === item.name ? "" : item.name); setDetail(""); }}>{item.name}</button></th>
            <td>{item.inspected}</td><td>{item.affected}</td><td><span className="insights-rate">{percent(item.rate)}</span></td>
            <td>{item.issues}</td><td>{item.topDetail}</td></tr>)}</tbody></table></div>
      </section>
      <section className="insights-card insights-properties"><div className="insights-section-heading"><div><h2>{detail ? `${detail} by property` : city ? `Properties in ${city}` : "Properties with the most flags"}</h2>
        <p>{shownProperties.length} {shownProperties.length === 1 ? "property" : "properties"} · counts include resolved issues</p></div></div>
        <div className="insights-property-grid">{shownProperties.map((property) => <a key={property.id} href="/punch-list" onClick={() => openProperty(property)}>
          <span><strong>{property.name || "Unnamed property"}</strong><small>{cityName(property)}</small></span>
          <b>{property.issues.length} <small>{property.issues.length === 1 ? "issue" : "issues"}</small></b><span aria-hidden="true">↗</span>
        </a>)}</div>
      </section>
      <p className="insights-footnote">Preview based on recorded flagged issues and completed reports. It does not yet measure repeat sightings over time or confirm which capture labels describe the same defect type.</p>
    </>}
  </div></main>;
}
