import {
  authenticateRequest, createServiceClient, methodAllowed, sendJson,
} from "./_reportPortalShared.js";
import { canViewMapPreview } from "../api-lib/mapPreviewAccess.js";
import { approximatePropertyPoint } from "../api-lib/mapPostalPoints.js";

export default async function handler(req, res) {
  if (req.method === "OPTIONS") return methodAllowed(req, res, ["GET", "OPTIONS"]);
  if (!methodAllowed(req, res, ["GET", "OPTIONS"])) return;
  res.setHeader("Cache-Control", "private, no-store");
  const auth = await authenticateRequest(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });
  if (!canViewMapPreview(auth.user.email)) return sendJson(res, 403, { error: "Map preview access is restricted." });

  try {
    const service = createServiceClient();
    const [{ data: orgs, error: orgError }, { data: properties, error: propertyError }] = await Promise.all([
      service.from("orgs").select("id,name").is("deleted_at", null).order("name"),
      service.from("properties")
        .select("id,org_id,name,address_line1,city,state,postal_code")
        .is("deleted_at", null).order("name"),
    ]);
    if (orgError || propertyError) throw orgError || propertyError;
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
    return sendJson(res, 200, { orgs: (orgs || []).map((org) => ({
      id: org.id, name: org.name, properties: byOrg.get(org.id) || [],
    })) });
  } catch (error) {
    console.error("Map preview request failed", error);
    return sendJson(res, 500, { error: "Unable to load map preview." });
  }
}
