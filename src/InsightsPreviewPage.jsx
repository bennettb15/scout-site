import { useMemo } from "react";
import { buildInsights, cityName } from "./lib/insightsModel";
import "./InsightsPreviewPage.css";

export default function InsightsSections({ properties, rows, inspections, city }) {
  const scopedProperties = useMemo(() => city
    ? properties.filter((property) => cityName(property) === city) : properties, [city, properties]);
  const scoped = useMemo(() => buildInsights(scopedProperties, rows, inspections.inspectedPropertyIds),
    [scopedProperties, rows, inspections]);

  return <div className="insights-sections">
    <section className="insights-kpis" aria-label="Portfolio totals">
      <div><strong>{scoped.tracked}</strong><span>Tracked properties</span></div>
      <div><strong>{scoped.inspected}</strong><span>With completed reports</span></div>
      <div><strong>{scoped.affected}</strong><span>Inspected properties with flags</span></div>
      <div><strong>{scoped.issues.length}</strong><span>Recorded flags · all statuses</span></div>
    </section>
    <details className="insights-method"><summary>How these counts work</summary>
      <p>Photos linked to the same issue count once, even if captured from several angles. {scoped.unlinkedRows
        ? `${scoped.unlinkedRows} row${scoped.unlinkedRows === 1 ? " has" : "s have"} no issue link, so those may include multiple angles of one finding.`
        : "All displayed rows have an issue link."}</p>
      <p>Completed reports determine inspection coverage. Capture details currently describe photo locations or sections, so this page does not present them as defect-type trends. Resolved flags remain in the history.</p>
    </details>
  </div>;
}
