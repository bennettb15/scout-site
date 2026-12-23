import { useMemo, useState } from "react";
import { buildInsights, cityName } from "./lib/insightsModel";
import "./InsightsPreviewPage.css";

const percent = (rate) => rate == null ? "—" : `${Math.round(rate * 100)}%`;

export default function InsightsSections({ properties, rows, inspections, city, onCityChange }) {
  const [showAllDetails, setShowAllDetails] = useState(false);
  const all = useMemo(() => buildInsights(properties, rows, inspections.inspectedPropertyIds),
    [properties, rows, inspections]);
  const scopedProperties = useMemo(() => city
    ? properties.filter((property) => cityName(property) === city) : properties, [city, properties]);
  const scoped = useMemo(() => buildInsights(scopedProperties, rows, inspections.inspectedPropertyIds),
    [scopedProperties, rows, inspections]);

  return <div className="insights-sections">
    <section className="insights-kpis" aria-label="Portfolio totals">
      <div><strong>{scoped.tracked}</strong><span>Tracked properties</span></div>
      <div><strong>{scoped.inspected}</strong><span>With completed reports</span></div>
      <div><strong>{scoped.affected}</strong><span>Inspected properties with flags</span></div>
      <div><strong>{scoped.issues.length}</strong><span>Recorded issues</span></div>
    </section>
    <div className="insights-grid">
      <section className="insights-card insights-details"><div className="insights-section-heading"><div>
        <h2>{city ? `What appears most in ${city}?` : "What appears most often?"}</h2>
        <p>Properties affected by capture detail · all resolution statuses</p></div></div>
        {scoped.details.length ? <div className="insights-bars">{scoped.details.slice(0, showAllDetails ? undefined : 5).map((item) => <div className="insights-bar" key={item.name}>
          <span className="insights-bar-top"><strong>{item.name}</strong><b>{item.affected} <small>properties</small></b></span>
          <span className="insights-bar-track"><span style={{ width: `${item.rate == null ? 0 : item.rate * 100}%` }} /></span>
          <span className="insights-bar-bottom">{percent(item.rate)} of {scoped.inspected} inspected · {item.issues} issues</span>
        </div>)}{scoped.details.length > 5 && <button type="button" className="insights-more" onClick={() => setShowAllDetails(!showAllDetails)}>
          {showAllDetails ? "Show top 5" : `Show ${scoped.details.length - 5} more details`}</button>}</div>
          : <p className="insights-empty">No flagged issues recorded for this selection.</p>}
      </section>
      <section className="insights-card insights-cities"><div className="insights-section-heading"><div>
        <h2>Compare cities</h2><p>Tap a city to filter the map and details.</p></div>
        {city && <button type="button" onClick={() => onCityChange("")}>All cities</button>}</div>
        <div className="insights-table-wrap"><table><thead><tr><th>City</th><th>Inspected</th><th>Affected</th><th>Share</th><th>Issues</th></tr></thead>
          <tbody>{all.cities.map((item) => <tr key={item.name} className={city === item.name ? "selected" : ""}>
            <th scope="row"><button type="button" onClick={() => onCityChange(city === item.name ? "" : item.name)}>{item.name}</button></th>
            <td>{item.inspected}</td><td>{item.affected}</td><td><span className="insights-rate">{percent(item.rate)}</span></td>
            <td>{item.issues}</td></tr>)}</tbody></table></div>
      </section>
    </div>
    <details className="insights-method"><summary>How these counts work</summary>
      <p>Photos linked to the same issue count once, even if captured from several angles. {scoped.unlinkedRows
        ? `${scoped.unlinkedRows} row${scoped.unlinkedRows === 1 ? " has" : "s have"} no issue link, so those may include multiple angles of one finding.`
        : "All displayed rows have an issue link."}</p>
      <p>Rates use properties with completed reports as the denominator. Capture details are provisional photo labels, not reviewed defect categories. Resolved issues remain in the history.</p>
    </details>
  </div>;
}
