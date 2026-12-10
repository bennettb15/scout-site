import { readFile } from "node:fs/promises";
import path from "node:path";
import { TUTORIAL_FILES, TUTORIALS } from "../api-lib/tutorialCatalog.js";
import {
  authenticateRequest,
  methodAllowed,
  sendJson,
} from "./_reportPortalShared.js";

function requestedImage(req) {
  if (typeof req.query?.image === "string") return req.query.image;
  try {
    return new URL(req.url || "", "https://scout.local").searchParams.get("image") || "";
  } catch {
    return "";
  }
}

export default async function handler(req, res) {
  if (!methodAllowed(req, res, ["GET"])) return;
  const auth = await authenticateRequest(req);
  if (auth.error) return sendJson(res, 401, { error: auth.error });

  try {
    const image = requestedImage(req);
    if (!image) return sendJson(res, 200, { tutorials: TUTORIALS });
    if (!TUTORIAL_FILES.has(image)) return sendJson(res, 404, { error: "Tutorial image not found." });

    const data = await readFile(path.join(process.cwd(), "private", "tutorials", image));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Content-Length", String(data.length));
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(200).send(data);
  } catch {
    return sendJson(res, 500, { error: "Unable to load tutorials." });
  }
}
