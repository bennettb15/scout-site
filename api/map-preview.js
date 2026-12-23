import {
  authenticateRequest, createServiceClient, methodAllowed, sendJson,
} from "./_reportPortalShared.js";
import { canViewMapPreview } from "../api-lib/mapPreviewAccess.js";
import { approximatePropertyPoint } from "../api-lib/mapPostalPoints.js";

async function allActiveRows(service, table, columns) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await service.from(table).select(columns)
      .is("deleted_at", null).order("id").range(offset, offset + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 1000) return rows;
  }
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") return methodAllowed(req, res, ["GET", "OPTIONS"]);
  if (!methodAllowed(req, res, ["GET", "OPTIONS"])) return;
  res.setHeader("Cache-Control", "private, no-store");
  const auth = await authenticateRequest(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });
  if (!canViewMapPreview(auth.user.email)) return sendJson(res, 403, { error: "Map preview access is restricted." });

  try {
    const service = createServiceClient();
    if (req.query?.mode === "inspections") {
      const orgId = String(req.query.orgId || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId)) {
        return sendJson(res, 400, { error: "Valid organization ID is required." });
      }
      const inspectedPropertyIds = new Set();
      const visits = new Set();
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await service.from("report_packages")
          .select("id,property_id,session_id")
          .eq("org_id", orgId).eq("status", "ready").is("deleted_at", null)
          .order("id").range(offset, offset + 999);
        if (error) throw error;
        for (const row of data || []) {
          if (row.property_id) inspectedPropertyIds.add(row.property_id);
          visits.add(row.session_id || row.id);
        }
        if ((data || []).length < 1000) break;
      }
      return sendJson(res, 200, { inspectedPropertyIds: [...inspectedPropertyIds], completedVisits: visits.size });
    }
    const [orgs, properties] = await Promise.all([
      allActiveRows(service, "orgs", "id,name"),
      allActiveRows(service, "properties", "id,org_id,name,address_line1,city,state,postal_code"),
    ]);
    const byOrg = new Map();
    for (const property of properties || []) {
      const list = byOrg.get(property.org_id) || [];
      list.push({
        id: property.id, name: property.name, addressLine1: property.address_line1,
        city: property.city, state: property.state, postalCode: property.postal_code,
        point: approximatePropertyPoint(property),
      });
      byOrg.set(property.org_id, list);
    }
    return sendJson(res, 200, { orgs: (orgs || []).sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))).map((org) => ({
      id: org.id, name: org.name, properties: (byOrg.get(org.id) || [])
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))),
    })) });
  } catch (error) {
    console.error("Map preview request failed", error);
    return sendJson(res, 500, { error: "Unable to load map preview." });
  }
}
