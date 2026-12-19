import { authenticateRequest, createServiceClient, loadUserPortalPropertyAccess,
  methodAllowed, sendJson } from "./_reportPortalShared.js";
import { recoveries, recoveryPhotos, recoverySummary } from "../api-lib/galleryRecovery.js";

export default async function handler(req,res) {
  if (req.method === "OPTIONS") return methodAllowed(req,res,["GET","OPTIONS"]);
  if (!methodAllowed(req,res,["GET","OPTIONS"])) return;
  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res,401,{ error:auth.error });
    const { propertyId, sessionId } = req.query;
    const valid = (id) => typeof id === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
    if (!valid(propertyId) || (sessionId !== undefined && !valid(sessionId))) {
      return sendJson(res,400,{ error:"Invalid Gallery selection." });
    }
    const service = createServiceClient();
    const [access, { data: property, error }] = await Promise.all([
      loadUserPortalPropertyAccess(service, auth.user),
      service.from("properties").select("id,org_id").eq("id",propertyId).is("deleted_at",null).maybeSingle()
    ]);
    if (error) throw error;
    if (!property || !access.canAccessProperty(property.org_id,property.id)) {
      return sendJson(res,404,{ error:"Property unavailable." });
    }
    const rows = await recoveries(service,property,sessionId ? [sessionId] : null);
    if (!sessionId) return sendJson(res,200,{ sessions:rows.map(recoverySummary) });
    if (!rows.length) return sendJson(res,404,{ error:"Recovered visit unavailable." });
    return sendJson(res,200,{ photos:await recoveryPhotos(service,rows[0]) });
  } catch {
    return sendJson(res,500,{ error:"Could not load recovered photos." });
  }
}
