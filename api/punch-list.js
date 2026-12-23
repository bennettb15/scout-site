import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import PDFDocument from "pdfkit";
import {
  DELIVERABLES_BUCKET,
  ORIGINALS_BUCKET,
  SIGNED_URL_SECONDS,
  authenticateRequest,
  createServiceClient,
  enrichPhotoRowWithSnapshotMetadata,
  expectedOriginalJpgPreviewPath,
  friendlyOriginalDownloadFilename,
  friendlyPhotoDisplayName,
  getQueryValue,
  loadUserPortalPropertyAccess,
  loadSnapshotPhotoMetadata,
  loadSnapshotPhotoMetadataBatch,
  methodAllowed,
  originalIsBrowserPreviewable,
  originalNeedsJpgPreviewDerivative,
  originalPathIsExpected,
  portalAccessCanUseRole,
  sendJson,
  sortPhotoRowsBySnapshot,
  stampedPhotoFilename,
} from "./_reportPortalShared.js";
import { fieldResolutionStateFromActivity, latestStatusOverride, normalizedExplicitStatus, packageTimestamp } from "../api-lib/punchListStatus.js";
import { shouldWriteWorkflowActivity } from "../api-lib/punchListWorkflow.js";
import { requiresFieldResolutionReview } from "../api-lib/resolutionReviewPolicy.js";
import { drawIndexFlagIcon, drawPendingReviewIcon, drawCompleteCheckIcon } from "../api-lib/reportStatusIcons.js";
import { buildNotesReport, reportRowKey, filteredReportRows, notesCoverShot } from "../api-lib/notesReport.js";
import { filterPhotoNotes, latestDetailRows, photoNoteOptions } from "../api-lib/photoNotes.js";
import { mapWithConcurrency } from "../api-lib/mapWithConcurrency.js";
import { loadActiveAttributionEmails } from "../api-lib/activeAttributionEmails.js";
import { startPortalRequestTiming } from "../api-lib/portalRequestTiming.js";
import { TENANT_BUCKET, tenantPath } from "../api-lib/tenantComparison.js";
import { loadReportLogo } from "../api-lib/reportBranding.js";
import { selectCompleteReportSources, completeReportNoteRecords, wrapReportText, requiresCompletionApproval, isCompletionCapture, reportStatusColor } from "../api-lib/completePunchlistReport.js";
import { compactCompleteReportPhoto, completeReportPhotoByteLimit } from "../api-lib/completeReportPhoto.js";
import { canViewMapPreview } from "../api-lib/mapPreviewAccess.js";
import { mapIssueSummaryRows } from "../api-lib/mapIssueSummary.js";
import {
  PUNCH_LIST_WORK_ROLES,
  portalAccessCanReviewCompletion,
} from "../api-lib/punchListPermissions.js";
import {
  allowedPropertyIdsForPortalAccess,
} from "../api-lib/portalPropertyAccess.js";
import {
  SYSTEM_ACTOR_LABEL,
  activityActorEmail,
  actorIdsFromVisibleAttributionRows,
  capturedByEmailForReportPackage,
  capturedAttributionForPunchListRow,
  completionAttributionForPunchListRow,
  normalizeAuditEmail,
  profileEmailMap,
  publicActivityAttributionFields,
  reportPackageActorId,
  reportSessionActorId,
  submittedByEmailForCompletionActivity,
  workflowAttributionForPunchListRow,
} from "../api-lib/auditAttribution.js";
import {
  ensureUserProfile,
  isApprovedAdminEmail,
  readJsonBody,
  validateUuid,
} from "./_portalAdminShared.js";

const MAX_ROWS = 250;
const MAX_PREVIEW_URLS = 60;
const MAX_PDF_PREVIEW_URLS = 250;
const MAX_ACTIVITY_ROWS = 1000;
const MAX_NOTE_LENGTH = 1000;
const MAX_COMPLETION_PHOTO_BYTES = 25 * 1024 * 1024;
const ALL_VALUE = "all";
const PDF_REPORT_TITLE = "Punch List Report";
const SCOUT_NAVY = "#1C2742";
const ISSUE_PHOTO_SLOT_X = 12;
const ISSUE_PHOTO_SLOT_WIDTH = 430;
const ISSUE_PHOTO_SLOT_HEIGHT = 236;
const ISSUE_SIDEBAR_TEXT_GAP = 12;
const ISSUE_PAGE_RIGHT = 594;
const INDEX_ENTRIES_PER_PAGE = 24;
const PRIORITY_ORDER = ["critical", "high", "medium", "low"];
const PRIORITY_BORDER_COLORS = {
  critical: "#dc2626",
  high: "#f97316",
  medium: "#facc15",
  low: "#0ea5e9",
};
const PUNCHLIST_COORDINATION_NOTE =
  "This punch list is provided as a coordination aid for selected punch list items documented in the selected portal context. Field teams should verify scope, responsibility, sequencing, and completion requirements before work proceeds.";
const SCOUT_ONLY_LOGO_PATH = path.join(process.cwd(), "public", "Scout Only Logo Navy Dark NEW.png");
const WORKFLOW_ACTIVITY_FIELD_BY_TYPE = {
  priority_changed: "priority",
  status_changed: "status",
  due_date_changed: "dueDate",
  trade_changed: "trade",
};
const WORKFLOW_ACTIVITY_TYPE_BY_FIELD = {
  priority: "priority_changed",
  status: "status_changed",
  dueDate: "due_date_changed",
  trade: "trade_changed",
};
const COMPLETION_ACTIVITY_TYPES = new Set([
  "completion_submitted",
  "completion_approved",
  "completion_rejected",
]);
const FIELD_RESOLUTION_ACTIVITY_TYPE = "field_resolution_finalized";
const MAX_TRADE_NAME_LENGTH = 60;
const COMPLETION_PHOTO_PREFIX = "punchlist-completions";
const COMPLETION_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/pjpeg",
  "image/png",
  "image/heic",
  "image/heif",
  "image/webp",
]);
const PUNCHLIST_ACTIVITY_BASE_SELECT = [
  "id",
  "org_id",
  "property_id",
  "observation_id",
  "shot_id",
  "activity_type",
  "from_value",
  "to_value",
  "note",
  "created_by",
  "created_at",
  "deleted_at",
].join(",");
const PUNCHLIST_ACTIVITY_SELECT = [
  PUNCHLIST_ACTIVITY_BASE_SELECT,
  "storage_bucket",
  "storage_path",
  "filename",
  "mime_type",
  "byte_size",
].join(",");
const OPTIONAL_AUDIT_COLUMNS = [
  "completed_by",
  "completed_by_user_id",
  "completed_by_email",
  "uploaded_by",
  "uploaded_by_user_id",
  "uploaded_by_email",
  "captured_by_email",
  "created_by",
  "created_by_user_id",
  "created_by_email",
  "user_id",
  "user_email",
  "account_email",
];
const FIELD_REVIEW_ELEVATION_ORDER = ["front", "north", "east", "south", "west", "rear"];
const NATURAL_COLLATOR = new Intl.Collator("en-US", {
  numeric: true,
  sensitivity: "base",
});

function compactText(value) {
  const text = String(value || "").trim();
  return text || null;
}

function keyValue(value) {
  return compactText(value)?.toLowerCase() || "";
}

function sortableText(value) {
  return compactText(value) || "";
}

function readableSortText(value) {
  return sortableText(value)
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compareNatural(left, right) {
  const leftText = sortableText(left);
  const rightText = sortableText(right);
  if (leftText && !rightText) return -1;
  if (!leftText && rightText) return 1;
  return NATURAL_COLLATOR.compare(leftText, rightText);
}

function compareNumber(left, right) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  const leftValue = Number.isFinite(leftNumber) ? leftNumber : Number.POSITIVE_INFINITY;
  const rightValue = Number.isFinite(rightNumber) ? rightNumber : Number.POSITIVE_INFINITY;
  return leftValue - rightValue;
}

function propertySortText(property) {
  if (!property) return "";
  const cityState = [property.city, property.state].filter(Boolean).join(", ");
  return [property.name, property.addressLine1, cityState, property.postalCode]
    .map(sortableText)
    .filter(Boolean)
    .join(" ");
}

function compareElevation(left, right) {
  const leftText = keyValue(left);
  const rightText = keyValue(right);
  const leftIndex = FIELD_REVIEW_ELEVATION_ORDER.indexOf(leftText);
  const rightIndex = FIELD_REVIEW_ELEVATION_ORDER.indexOf(rightText);
  const leftKnown = leftIndex >= 0;
  const rightKnown = rightIndex >= 0;
  if (leftKnown && rightKnown && leftIndex !== rightIndex) return leftIndex - rightIndex;
  if (leftKnown !== rightKnown) return leftKnown ? -1 : 1;
  return compareNatural(leftText, rightText);
}

function compareShotOrder(left, right) {
  const shotKeyCompare = compareNatural(left.shotKey, right.shotKey);
  if (shotKeyCompare !== 0) return shotKeyCompare;
  const angleCompare = compareNumber(left.angleIndex, right.angleIndex);
  if (angleCompare !== 0) return angleCompare;
  return compareNatural(left.shotId || left.id, right.shotId || right.id);
}

function compareFieldReviewOrder(left, right) {
  const propertyCompare = compareNatural(propertySortText(left.property), propertySortText(right.property));
  if (propertyCompare !== 0) return propertyCompare;
  const buildingCompare = compareNatural(left.building, right.building);
  if (buildingCompare !== 0) return buildingCompare;
  const elevationCompare = compareElevation(left.elevation, right.elevation);
  if (elevationCompare !== 0) return elevationCompare;
  const detailCompare = compareNatural(readableSortText(left.detailType), readableSortText(right.detailType));
  if (detailCompare !== 0) return detailCompare;
  const shotCompare = compareShotOrder(left, right);
  if (shotCompare !== 0) return shotCompare;
  return compareNatural(left.capturedAt || left.updatedAt, right.capturedAt || right.updatedAt);
}

function compareCoverShotOrder(left, right) {
  const rankCompare = coverShotRank(left) - coverShotRank(right);
  if (rankCompare !== 0) return rankCompare;
  const stableCompare = compareNumber(left.__coverOrder, right.__coverOrder);
  if (stableCompare !== 0) return stableCompare;
  return compareFieldReviewOrder(
    publicShotRowSortProxy(left),
    publicShotRowSortProxy(right)
  );
}

function publicShotRowSortProxy(row) {
  return {
    id: row.id,
    shotId: row.id,
    property: { id: row.property_id },
    building: row.building,
    elevation: row.elevation,
    detailType: row.detail_type,
    angleIndex: row.angle_index,
    shotKey: row.shot_key,
    capturedAt: row.captured_at || row.created_at,
    updatedAt: row.updated_at,
  };
}

function coverShotRank(row) {
  const detail = keyValue(row?.detail_type).replace(/\s+/g, "_");
  if (detail === "overview") return 0;
  if (detail === "elevation") return 1;
  const text = [row?.detail_type, row?.shot_key, row?.logical_shot_identity, row?.reason]
    .map(readableSortText)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (text.includes("overview")) return 0;
  if (text.includes("elevation")) return 1;
  return 2;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

async function loadProfileEmailMap(service, userIds) {
  const ids = unique(userIds);
  if (!service || ids.length === 0) return new Map();
  try {
    const { data, error } = await service
      .from("users_profile")
      .select("id,email,deleted_at")
      .in("id", ids)
      .is("deleted_at", null);
    if (error) return new Map();
    return profileEmailMap(data || []);
  } catch {
    return new Map();
  }
}

async function mergeOptionalColumns(service, table, rows, columns) {
  const ids = unique((rows || []).map((row) => row?.id));
  if (!service || ids.length === 0) return rows || [];
  const byId = new Map((rows || []).map((row) => [row.id, row]));
  const columnRows = await mapWithConcurrency(columns, 4, async (column) => {
    try {
      const { data, error } = await service
        .from(table)
        .select(`id,${column}`)
        .in("id", ids);
      return error ? [] : data || [];
    } catch {
      // Optional audit columns are best-effort and must not affect Punch List loading.
      return [];
    }
  });
  for (let index = 0; index < columns.length; index += 1) {
    const column = columns[index];
    for (const row of columnRows[index]) {
      if (byId.has(row.id) && Object.prototype.hasOwnProperty.call(row, column)) {
        byId.get(row.id)[column] = row[column];
      }
    }
  }
  return rows || [];
}

function auditSafeAttribution(build) {
  try {
    return build() || null;
  } catch {
    return null;
  }
}

function normalizedStatus(value) {
  const text = keyValue(value);
  if (text === "resolved" || text === "closed") return "resolved";
  return "active";
}

function normalizedPriority(value) {
  const text = keyValue(value);
  if (["low", "medium", "high", "critical"].includes(text)) return text;
  return "medium";
}

function tradeKeyFromName(value) {
  return keyValue(value)
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizedTrade(value) {
  return tradeKeyFromName(value) || "general";
}

function normalizedDateOnly(value) {
  const text = compactText(value);
  if (!text) return null;
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return text;
}

function scopeId(req, name) {
  const value = compactText(getQueryValue(req, name));
  if (!value || value.toLowerCase() === ALL_VALUE) return "";
  return value;
}

function applyScope(query, scope) {
  let scopedQuery = query;
  if (scope.orgId) scopedQuery = scopedQuery.eq("org_id", scope.orgId);
  if (scope.propertyId) scopedQuery = scopedQuery.eq("property_id", scope.propertyId);
  return scopedQuery;
}

function toOrg(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    requireReviewForFieldResolutions: requiresFieldResolutionReview(row.require_review_for_field_resolutions),
  };
}

async function loadOrgFilterRows(service) {
  const query = (columns) => service.from("orgs").select(columns)
    .is("deleted_at", null).order("name", { ascending: true });
  const result = await query("id,name,require_review_for_field_resolutions");
  if (!result.error) return result;
  if (result.error.code === "42703" || result.error.code === "PGRST204") {
    return query("id,name");
  }
  return result;
}

function toProperty(row) {
  if (!row) return null;
  return {
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
  };
}

function toSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function safeObservationSelect() {
  return [
    "id",
    "org_id",
    "property_id",
    "session_id",
    "shot_id",
    "category",
    "status",
    "title",
    "detail",
    "first_seen_at",
    "last_seen_at",
    "resolved_at",
    "priority",
    "trade",
    "created_at",
    "updated_at",
    "deleted_at",
  ].join(",");
}

function shotSelect() {
  return [
    "id",
    "org_id",
    "property_id",
    "session_id",
    "building",
    "elevation",
    "detail_type",
    "angle_index",
    "shot_key",
    "logical_shot_identity",
    "captured_at",
    "created_at",
    "updated_at",
    "storage_bucket",
    "storage_path",
    "byte_size",
    "upload_state",
    "is_flagged",
    "issue_id",
    "issue_status",
    "trade",
    "reason",
    "priority",
    "image_width",
    "image_height",
    "position",
    "deleted_at",
  ].join(",");
}

async function safeRows(query) {
  const { data, error } = await query;
  if (error) return [];
  return data || [];
}

export async function pagedRowsResult(query) {
  const rows = [];
  if (typeof query.order === 'function') query.order('id', { ascending: true });
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query.range(offset, offset + 499);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if ((data || []).length < 500) return { data: rows, error: null };
  }
}
async function allRows(query) {
  const { data, error } = await pagedRowsResult(query);
  if (error) throw error;
  return data;
}

async function safePunchListActivityRows(buildQuery, complete = false) {
  const run = complete ? pagedRowsResult : (query) => query;
  const { data, error } = await run(buildQuery(PUNCHLIST_ACTIVITY_SELECT));
  if (!error) return data || [];

  const { data: fallbackData, error: fallbackError } = await run(buildQuery(PUNCHLIST_ACTIVITY_BASE_SELECT));
  if (fallbackError) { if (complete) throw fallbackError; return []; }
  return fallbackData || [];
}

export function reviewStatusSyncTargetFromSubmission(submission, observation = null) {
  const observationId = observation?.id || submission?.observation_id || null;
  if (!observationId) return null;
  return {
    id: observationId,
    shot_id: observation?.shot_id || submission?.shot_id || null,
  };
}

async function maybeServiceClient() {
  try {
    return createServiceClient();
  } catch {
    return null;
  }
}

async function deliverableObjectExists(service, path) {
  const parts = String(path || "").split("/").filter(Boolean);
  const filename = parts.pop();
  if (!service || !filename || parts.length === 0) return false;

  const { data, error } = await service.storage
    .from(DELIVERABLES_BUCKET)
    .list(parts.join("/"), { limit: 1, search: filename });

  if (error || !Array.isArray(data)) return false;
  return data.some((item) => item?.name === filename);
}

async function signedPreviewUrlForPhoto(service, row) {
  if (!service || row.storage_bucket !== ORIGINALS_BUCKET || !originalPathIsExpected(row)) {
    return null;
  }

  if (originalIsBrowserPreviewable(row)) {
    const { data } = await service.storage
      .from(ORIGINALS_BUCKET)
      .createSignedUrl(row.storage_path, SIGNED_URL_SECONDS);
    return data?.signedUrl || null;
  }

  if (!originalNeedsJpgPreviewDerivative(row)) return null;

  const previewPath = expectedOriginalJpgPreviewPath(row);
  if (!(await deliverableObjectExists(service, previewPath))) return null;

  const { data } = await service.storage
    .from(DELIVERABLES_BUCKET)
    .createSignedUrl(previewPath, SIGNED_URL_SECONDS);
  return data?.signedUrl || null;
}

export function prefetchPhotoPreviewUrls(service, shots) {
  const entries = shots.map((shot) => {
    let resolve;
    const promise = new Promise((next) => { resolve = next; });
    return { shot, promise, resolve };
  });
  void mapWithConcurrency(entries, 8, async ({ shot, resolve }) => {
    try {
      resolve({ value: await signedPreviewUrlForPhoto(service, shot) });
    } catch (error) {
      resolve({ error });
    }
  });
  return new Map(entries.map(({ shot, promise }) => [shot.id, promise]));
}

function safeFilename(value) {
  return String(value || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .pop()
    ?.replace(/[^A-Za-z0-9._ -]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140) || "completion-photo.jpg";
}

function extensionForCompletionPhoto(filename, mimeType) {
  const extension = String(filename || "").split(".").pop()?.toLowerCase();
  if (["jpg", "jpeg", "png", "heic", "heif", "webp"].includes(extension || "")) {
    return extension === "jpeg" ? "jpg" : extension;
  }
  switch (String(mimeType || "").toLowerCase()) {
    case "image/png":
      return "png";
    case "image/heic":
      return "heic";
    case "image/heif":
      return "heif";
    case "image/webp":
      return "webp";
    case "image/jpeg":
    case "image/jpg":
    case "image/pjpeg":
    default:
      return "jpg";
  }
}

function normalizedCompletionMimeType(filename, mimeType) {
  const type = compactText(mimeType)?.toLowerCase() || "";
  const extension = String(filename || "").split(".").pop()?.toLowerCase();
  if (type === "image/jpg" || type === "image/pjpeg") return "image/jpeg";
  if (type && type !== "application/octet-stream") return type;
  if (extension === "png") return "image/png";
  if (extension === "heic") return "image/heic";
  if (extension === "heif") return "image/heif";
  if (extension === "webp") return "image/webp";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  return type;
}

function validateCompletionPhotoMetadata(input = {}) {
  const filename = safeFilename(input.filename || input.name);
  const mimeType = normalizedCompletionMimeType(filename, input.mimeType || input.type);
  const byteSize = Number(input.byteSize || input.size || 0);
  if (!COMPLETION_IMAGE_TYPES.has(mimeType)) {
    const error = new Error("Completion photo must be a JPEG, PNG, HEIC, HEIF, or WebP image.");
    error.statusCode = 400;
    throw error;
  }
  if (!Number.isFinite(byteSize) || byteSize <= 0 || byteSize > MAX_COMPLETION_PHOTO_BYTES) {
    const error = new Error("Completion photo must be 25 MB or smaller.");
    error.statusCode = 400;
    throw error;
  }
  return {
    filename,
    mimeType,
    byteSize: Math.round(byteSize),
    extension: extensionForCompletionPhoto(filename, mimeType),
  };
}

function completionUploadInputs(body) {
  if (Array.isArray(body?.uploads)) return body.uploads;
  if (Array.isArray(body?.files)) return body.files;
  if (body?.upload) return [body.upload];
  if (body?.file) return [body.file];
  return [];
}

function validateCompletionUploadReferences(body) {
  const uploads = completionUploadInputs(body);
  if (uploads.length === 0) {
    const error = new Error("Completion photo upload reference is required.");
    error.statusCode = 400;
    throw error;
  }
  return uploads.map((upload) => {
    const photoMetadata = validateCompletionPhotoMetadata(upload || {});
    const storageBucket = compactText(upload?.bucket);
    const storagePath = compactText(upload?.path);
    if (storageBucket !== DELIVERABLES_BUCKET || !storagePath) {
      const error = new Error("Completion photo upload reference is required.");
      error.statusCode = 400;
      throw error;
    }
    return {
      upload,
      photoMetadata,
      storageBucket,
      storagePath,
    };
  });
}

function completionPhotoPrefix(observation) {
  return [
    COMPLETION_PHOTO_PREFIX,
    "orgs",
    observation.org_id,
    "properties",
    observation.property_id,
    "observations",
    observation.id,
  ]
    .map((part) => String(part).toLowerCase())
    .join("/") + "/";
}

function completionPhotoPath(observation, uploadId, extension) {
  return `${completionPhotoPrefix(observation)}${String(uploadId).toLowerCase()}.${extension}`;
}

function completionPhotoPathIsExpected(observation, storagePath) {
  const value = String(storagePath || "").toLowerCase();
  return Boolean(
    value.startsWith(completionPhotoPrefix(observation)) &&
      !value.includes("..") &&
      value.split("/").filter(Boolean).length === 8
  );
}

async function signedCompletionPhotoUrl(service, activity) {
  const observationRef = activity
    ? {
        ...activity,
        id: activity.observation_id || activity.id,
      }
    : null;
  if (
    !service ||
    activity?.storage_bucket !== DELIVERABLES_BUCKET ||
    !activity?.storage_path ||
    !completionPhotoPathIsExpected(observationRef, activity.storage_path)
  ) {
    return null;
  }
  const { data } = await service.storage
    .from(DELIVERABLES_BUCKET)
    .createSignedUrl(activity.storage_path, SIGNED_URL_SECONDS);
  return data?.signedUrl || null;
}

function priorSessionDate(reportPackage, session) {
  return reportPackage?.session_completed_at || reportPackage?.completed_at || session?.completedAt || null;
}

function latestPackageBySession(packageRows) {
  const bySession = new Map();
  for (const row of packageRows) {
    const current = bySession.get(row.session_id);
    if (!current || String(packageTimestamp(row)).localeCompare(String(packageTimestamp(current))) > 0) {
      bySession.set(row.session_id, row);
    }
  }
  return bySession;
}

function locationKeyFromShot(row) {
  if (
    !compactText(row?.building) &&
    !compactText(row?.elevation) &&
    !compactText(row?.detail_type) &&
    row?.angle_index == null
  ) {
    return "";
  }
  return [
    keyValue(row?.property_id),
    keyValue(row?.building),
    keyValue(row?.elevation),
    keyValue(row?.detail_type),
    String(row?.angle_index ?? ""),
  ].join("|");
}

function addDedupKeys(set, row) {
  if (row?.shotId) set.add(`shot:${keyValue(row.shotId)}`);
  if (row?.issueId) set.add(`issue:${keyValue(row.issueId)}`);
  if (row?.locationKey) set.add(`loc:${row.locationKey}`);
}

function shotPhotoIdentity(row) {
  return [keyValue(row?.id), keyValue(row?.storage_path)].filter(Boolean).join("|");
}

function sameShotPhoto(left, right) {
  if (!left || !right) return false;
  const leftId = keyValue(left.id);
  const rightId = keyValue(right.id);
  if (leftId && rightId && leftId === rightId) return true;
  const leftPath = keyValue(left.storage_path);
  const rightPath = keyValue(right.storage_path);
  return Boolean(leftPath && rightPath && leftPath === rightPath);
}

function addHistoryShot(map, key, shot) {
  if (!key || !shot) return;
  const rows = map.get(key) || [];
  rows.push(shot);
  map.set(key, rows);
}

function rankedHistoryCandidates({
  shot,
  historyShotsByIssueId,
  historyShotsByLocationKey,
  candidateOrderByShotId,
}) {
  if (!shot) return [];
  const issueId = keyValue(shot.issue_id);
  const locationKey = locationKeyFromShot(shot);
  const seen = new Set();
  const candidates = [];
  const addCandidate = (candidate) => {
    const identity = shotPhotoIdentity(candidate);
    if (!identity || seen.has(identity)) return;
    seen.add(identity);
    candidates.push(candidate);
  };

  for (const candidate of issueId ? historyShotsByIssueId.get(issueId) || [] : []) {
    addCandidate(candidate);
  }
  for (const candidate of locationKey ? historyShotsByLocationKey.get(locationKey) || [] : []) {
    addCandidate(candidate);
  }

  const currentOrder = candidateOrderByShotId.get(keyValue(shot.id));
  return candidates
    .filter((candidate) => !sameShotPhoto(candidate, shot))
    .filter((candidate) => {
      const candidateOrder = candidateOrderByShotId.get(keyValue(candidate.id));
      if (Number.isFinite(currentOrder) && Number.isFinite(candidateOrder)) {
        return candidateOrder > currentOrder;
      }
      const currentTimestamp = Date.parse(shot.captured_at || shot.created_at || "");
      const candidateTimestamp = Date.parse(candidate.captured_at || candidate.created_at || "");
      if (Number.isFinite(currentTimestamp) && Number.isFinite(candidateTimestamp)) {
        return candidateTimestamp < currentTimestamp;
      }
      return true;
    })
    .sort((left, right) => {
      const leftOrder = candidateOrderByShotId.get(keyValue(left.id));
      const rightOrder = candidateOrderByShotId.get(keyValue(right.id));
      const safeLeft = Number.isFinite(leftOrder) ? leftOrder : Number.POSITIVE_INFINITY;
      const safeRight = Number.isFinite(rightOrder) ? rightOrder : Number.POSITIVE_INFINITY;
      return safeLeft - safeRight;
    });
}

export function publicPreview(row, previewUrl, reportPackage) {
  const canDownloadOriginal = Boolean(reportPackage?.id && row?.id && originalPathIsExpected(row));
  return {
    displayName: row ? friendlyPhotoDisplayName(row) : null,
    flagReason: compactText(row?.reason),
    previewUrl,
    previewExpiresInSeconds: previewUrl ? SIGNED_URL_SECONDS : null,
    originalDownload: canDownloadOriginal
      ? {
          available: true,
          apiPath: `/api/original-photo-download?packageId=${encodeURIComponent(
            reportPackage.id
          )}&photoId=${encodeURIComponent(row.id)}`,
          filename: friendlyOriginalDownloadFilename(row),
        }
      : { available: false },
    stampedFilename: row ? stampedPhotoFilename(row) : null,
  };
}

export async function publicHistoryPhotoForRow({
  row,
  shot,
  historyShotsByIssueId,
  historyShotsByLocationKey,
  candidateOrderByShotId,
  packageBySession,
  sessionById,
  previewForShot,
}) {
  if (!row?.preview?.previewUrl || !shot) return null;
  const candidates = rankedHistoryCandidates({
    shot,
    historyShotsByIssueId,
    historyShotsByLocationKey,
    candidateOrderByShotId,
  });
  const priorShot =
    row.status === "resolved"
      ? candidates.find((candidate) => !isResolvedShot(candidate))
      : candidates.find((candidate) => !isResolvedShot(candidate)) || candidates[0];
  if (!priorShot || sameShotPhoto(priorShot, shot)) return null;

  const reportPackage = packageBySession.get(priorShot.session_id) || null;
  const session = sessionById.get(priorShot.session_id) || null;
  const previewUrl = await previewForShot(priorShot);
  if (!previewUrl || previewUrl === row.preview?.previewUrl) return null;

  const capturedAt = priorShot.captured_at || priorShot.created_at || null;
  return {
    label: row.status === "resolved" || row.status === "pending_review" ? "Before" : "Previous",
    shotId: priorShot.id,
    packageId: reportPackage?.id || null,
    capturedAt,
    session,
    sessionDate: priorSessionDate(reportPackage, session) || capturedAt,
    isPriorSessionPhoto: true,
    preview: publicPreview(priorShot, previewUrl, reportPackage),
  };
}

async function publicCoverPhoto({
  candidateShots,
  packageBySession,
  orgById,
  propertyById,
  sessionById,
  previewForShot,
}) {
  const orderedCandidates = candidateShots
    .map((shot, index) => ({ ...shot, __coverOrder: index }))
    .sort(compareCoverShotOrder);
  const shot = orderedCandidates[0] || null;
  if (!shot) return null;

  const reportPackage = packageBySession.get(shot.session_id) || null;
  return {
    shotId: shot.id,
    previewUrl: await previewForShot(shot),
    org: orgById.get(shot.org_id) || null,
    property: propertyById.get(shot.property_id || reportPackage?.property_id) || null,
    session: sessionById.get(shot.session_id) || null,
  };
}

function publicActivityAttachment(row, previewUrl) {
  if (!row?.storage_path) return null;
  return {
    filename: compactText(row.filename) || "Completion photo",
    mimeType: compactText(row.mime_type),
    byteSize: Number.isFinite(Number(row.byte_size)) ? Number(row.byte_size) : null,
    previewUrl,
    previewExpiresInSeconds: previewUrl ? SIGNED_URL_SECONDS : null,
  };
}

function completionSubmissionGroupId(row) {
  if (!row || row.activity_type !== "completion_submitted") return "";
  return validateUuid(row.from_value) || validateUuid(row.id) || "";
}

function completionReviewGroupId(row) {
  if (!row || !COMPLETION_ACTIVITY_TYPES.has(row.activity_type)) return "";
  if (row.activity_type === "completion_submitted") return completionSubmissionGroupId(row);
  return validateUuid(row.from_value) || "";
}

function compareCompletionSubmissionOrder(groupId) {
  return (left, right) => {
    const leftPrimary = left?.id === groupId ? 0 : 1;
    const rightPrimary = right?.id === groupId ? 0 : 1;
    if (leftPrimary !== rightPrimary) return leftPrimary - rightPrimary;
    const dateCompare = String(left?.created_at || "").localeCompare(String(right?.created_at || ""));
    if (dateCompare !== 0) return dateCompare;
    return String(left?.id || "").localeCompare(String(right?.id || ""));
  };
}

function completionSubmissionRowsForGroup(rows, groupId) {
  if (!groupId) return [];
  return (rows || [])
    .filter(
      (row) =>
        row?.activity_type === "completion_submitted" &&
        (row.id === groupId || completionSubmissionGroupId(row) === groupId)
    )
    .sort(compareCompletionSubmissionOrder(groupId));
}

export function completionPhotoFromActivity(row, previewUrl, label) {
  if (!row?.storage_path || !previewUrl) return null;
  const groupId = completionSubmissionGroupId(row);
  return {
    label,
    activityId: row.id,
    submissionGroupId: groupId || null,
    capturedAt: row.created_at || null,
    submittedByEmail: submittedByEmailForCompletionActivity(row),
    note: compactText(row.note),
    preview: {
      displayName: compactText(row.filename) || "Completion photo",
      previewUrl,
      previewExpiresInSeconds: SIGNED_URL_SECONDS,
      originalDownload: { available: false },
      stampedFilename: null,
    },
  };
}

export function completionPhotosFromSubmissions(submissions, previewUrlByActivityId, label) {
  return (submissions || [])
    .map((row) =>
      completionPhotoFromActivity(
        row,
        previewUrlByActivityId.get(row.id) || null,
        label
      )
    )
    .filter(Boolean);
}

export function publicActivityRow(row, options = {}) {
  if (!row) return null;
  const canDelete = Boolean(options.canDelete);
  const canEdit = Boolean(options.canEdit);
  const attachment = publicActivityAttachment(row, options.attachmentPreviewUrl || null);
  const auditFields = publicActivityAttributionFields(row, options);
  const submissionGroupId = row.activity_type === "completion_submitted"
    ? completionSubmissionGroupId(row) || null
    : completionReviewGroupId(row) || null;
  return {
    id: row.id,
    activityType: row.activity_type,
    submissionGroupId,
    fromValue: row.from_value || null,
    toValue: row.to_value || null,
    note: compactText(row.note),
    createdBy: auditFields.createdBy,
    actorEmail: auditFields.actorEmail,
    createdAt: auditFields.createdAt,
    attachment,
    canEdit,
    canDelete,
    permissions: {
      canEdit,
      canDelete,
    },
  };
}

function activityRowsForObservation(activityByObservationId, observationId) {
  return activityByObservationId.get(observationId) || [];
}

function workflowStateFromActivity(rows) {
  const state = {};
  for (const row of rows || []) {
    const field = WORKFLOW_ACTIVITY_FIELD_BY_TYPE[row?.activity_type];
    if (!field || Object.prototype.hasOwnProperty.call(state, field)) continue;
    if (field === "priority") {
      state[field] = normalizedPriority(row.to_value);
    } else if (field === "status") {
      state[field] = normalizedStatus(row.to_value);
    } else if (field === "dueDate") {
      state[field] = normalizedDateOnly(row.to_value);
    } else if (field === "trade") {
      state[field] = normalizedTrade(row.to_value);
    }
  }
  return state;
}

function completionStatusFromActivityType(activityType) {
  if (activityType === "completion_submitted") return "pending_review";
  if (activityType === "completion_approved") return "resolved";
  if (activityType === "completion_rejected") return "active";
  return "";
}

function operationalStateFromActivity(rows) {
  for (const row of rows || []) {
    const fieldResolutionState = fieldResolutionStateFromActivity(row);
    if (fieldResolutionState) return fieldResolutionState;
    const completionStatus = completionStatusFromActivityType(row?.activity_type);
    if (completionStatus) {
      return {
        status: completionStatus,
        activity: row,
        source: "completion",
        groupId: completionReviewGroupId(row),
      };
    }
    if (row?.activity_type === "status_changed") {
      return {
        status: normalizedStatus(row.to_value),
        activity: row,
        source: "workflow",
        groupId: "",
      };
    }
  }
  return null;
}

function operationalStatusFromActivity(rows) {
  return operationalStateFromActivity(rows)?.status || "";
}

function completionStateFromActivity(rows) {
  const activityRows = rows || [];
  for (const row of activityRows) {
    const status = completionStatusFromActivityType(row?.activity_type);
    if (!status) continue;
    const groupId = completionReviewGroupId(row);
    const submissions = completionSubmissionRowsForGroup(activityRows, groupId);
    const submission = submissions[0] || null;
    return {
      status,
      activity: row,
      submission,
      submissions,
      groupId,
    };
  }
  return null;
}

function baseWorkflowState({ observation, update, shot }) {
  return {
    priority: normalizedPriority(observation?.priority || update?.priority || shot?.priority),
    status: normalizedStatus(update?.status || observation?.status || shot?.issue_status),
    dueDate: null,
    trade: normalizedTrade(observation?.trade || update?.trade || shot?.trade),
  };
}

function workflowOverride(workflowState, field, fallback) {
  if (workflowState && Object.prototype.hasOwnProperty.call(workflowState, field)) {
    return workflowState[field];
  }
  return fallback;
}

function rowTitle(...values) {
  return values.map(compactText).find(Boolean) || "Flagged observation";
}

function usesCarriedForwardObservationDisplay(observation, shot) {
  if (!observation || !shot) return false;
  const observationShotId = keyValue(observation.shot_id);
  const observationSessionId = keyValue(observation.session_id);
  const shotId = keyValue(shot.id);
  const shotSessionId = keyValue(shot.session_id);
  return Boolean(
    (observationShotId && shotId && observationShotId !== shotId) ||
      (observationSessionId && shotSessionId && observationSessionId !== shotSessionId)
  );
}

export function rowAuditAttribution({
  shot,
  reportPackage,
  operationalState,
  completionState,
  workflowActivityRows,
}) {
  return auditSafeAttribution(() =>
    completionAttributionForPunchListRow({ operationalState, completionState })
  ) ||
    auditSafeAttribution(() =>
      workflowAttributionForPunchListRow({ operationalState, workflowActivityRows })
    ) ||
    auditSafeAttribution(() => capturedAttributionForPunchListRow({ shot, reportPackage }));
}

export function publicObservationRow({
  observation,
  update,
  activity,
  canAddNote,
  canEditWorkflow,
  canReviewCompletion,
  workflowState,
  statusOverride,
  operationalState,
  completionState,
  completionPhoto,
  completionPhotos,
  completionPhotoIsPrimary,
  workflowActivityRows,
  shot,
  org,
  property,
  session,
  reportPackage,
  previewUrl,
}) {
  const baseState = baseWorkflowState({ observation, update, shot });
  const latestShotResolved = isResolvedShot(shot);
  const status = statusOverride ||
    (latestShotResolved ? "resolved" : workflowOverride(workflowState, "status", baseState.status));
  const scoutPreview = publicPreview(shot, previewUrl, reportPackage);
  const preview = completionPhotoIsPrimary && completionPhoto?.preview
    ? completionPhoto.preview
    : scoutPreview;
  const useLatestShotDisplay = usesCarriedForwardObservationDisplay(observation, shot);
  const title = useLatestShotDisplay
    ? rowTitle(shot?.reason)
    : rowTitle(observation.title, update?.message, shot?.reason, observation.detail);
  const priority = workflowOverride(
    workflowState,
    "priority",
    useLatestShotDisplay ? normalizedPriority(shot?.priority) : baseState.priority
  );
  const noteEditable = Boolean(canAddNote);
  const workflowEditable = Boolean(canEditWorkflow);
  return {
    id: `observation:${observation.id}`,
    source: "observation",
    observationId: observation.id,
    canAddNote: noteEditable,
    canEditWorkflow: workflowEditable,
    isEditable: noteEditable || workflowEditable,
    issueId: shot?.issue_id || null,
    org,
    property,
    session,
    shotId: shot?.id || observation.shot_id || null,
    packageId: reportPackage?.id || null,
    status,
    priority,
    trade: workflowOverride(workflowState, "trade", baseState.trade),
    dueDate: workflowOverride(workflowState, "dueDate", baseState.dueDate),
    title,
    reason: useLatestShotDisplay
      ? compactText(shot?.reason) || title
      : compactText(observation.detail || update?.note || shot?.reason) || title,
    building: compactText(shot?.building),
    elevation: compactText(shot?.elevation),
    detailType: compactText(shot?.detail_type),
    angleIndex: shot?.angle_index ?? null,
    shotKey: compactText(shot?.shot_key),
    // Match the date to the photo shown on the card, including portal
    // completion photos that temporarily replace the ScoutCapture thumbnail.
    capturedAt: (completionPhotoIsPrimary && completionPhoto?.capturedAt) ||
      shot?.captured_at || shot?.created_at || update?.captured_at ||
      observation.first_seen_at || observation.created_at,
    updatedAt: update?.updated_at || observation.updated_at,
    resolvedAt:
      observation.resolved_at ||
      (status === "resolved"
        ? (completionPhotoIsPrimary && completionPhoto?.capturedAt) ||
          (latestShotResolved && (shot?.updated_at || shot?.captured_at || shot?.created_at)) ||
          update?.updated_at ||
          observation.updated_at
        : null),
    locationKey: shot ? locationKeyFromShot({ ...shot, property_id: observation.property_id }) : "",
    preview,
    scoutPreview,
    attribution: rowAuditAttribution({
      shot,
      reportPackage,
      operationalState,
      completionState,
      workflowActivityRows,
    }),
    activity,
    fieldResolutionActivityId:
      status === "pending_review" && operationalState?.source === "field_resolution"
        ? operationalState.activity?.id || null
        : null,
    completionReview:
      status === "pending_review" && operationalState?.source !== "field_resolution" && completionState?.submission?.id
        ? {
            activityId: completionState.submission.id,
            groupId: completionState.groupId || completionState.submission.id,
            submittedAt: completionState.submission.created_at || null,
            note: compactText(completionState.submission.note),
            photos: completionPhotos || [],
          }
        : null,
    completionResolution:
      status === "resolved" && completionPhotoIsPrimary && completionState?.submission?.id
        ? {
            activityId: completionState.submission.id,
            groupId: completionState.groupId || completionState.submission.id,
            resolvedAt: completionState.activity?.created_at || null,
            note: compactText(completionState.submission.note),
            photos: completionPhotos || [],
          }
        : null,
    permissions: {
      canAddNote: noteEditable,
      canEditWorkflow: workflowEditable,
      canSubmitCompletion: noteEditable && status === "active",
      canReviewCompletion: Boolean(canReviewCompletion && status === "pending_review"),
    },
  };
}

export function publicShotRow({
  shot,
  org,
  property,
  session,
  reportPackage,
  previewUrl,
  canAddNote,
  canEditWorkflow,
  canReviewCompletion,
}) {
  const status = statusFromLatestShot(shot);
  const title = rowTitle(shot.reason);
  const noteEditable = Boolean(canAddNote);
  const workflowEditable = Boolean(canEditWorkflow);
  return {
    id: `shot:${shot.id}`,
    source: "flagged_shot",
    observationId: null,
    canAddNote: noteEditable,
    canEditWorkflow: workflowEditable,
    isEditable: noteEditable || workflowEditable,
    issueId: shot.issue_id || null,
    org,
    property,
    session,
    shotId: shot.id,
    packageId: reportPackage?.id || null,
    status,
    priority: normalizedPriority(shot.priority),
    trade: normalizedTrade(shot.trade),
    dueDate: null,
    title,
    reason: compactText(shot.reason) || title,
    building: compactText(shot.building),
    elevation: compactText(shot.elevation),
    detailType: compactText(shot.detail_type),
    angleIndex: shot.angle_index ?? null,
    shotKey: compactText(shot.shot_key),
    capturedAt: shot.captured_at || shot.created_at,
    updatedAt: shot.updated_at || shot.captured_at || shot.created_at,
    resolvedAt: status === "resolved" ? shot.updated_at || shot.captured_at || shot.created_at : null,
    locationKey: locationKeyFromShot(shot),
    preview: publicPreview(shot, previewUrl, reportPackage),
    attribution: capturedAttributionForPunchListRow({ shot, reportPackage }),
    activity: [],
    permissions: {
      canAddNote: noteEditable,
      canEditWorkflow: workflowEditable,
      canSubmitCompletion: noteEditable && status === "active",
      canReviewCompletion: Boolean(canReviewCompletion && status === "pending_review"),
    },
  };
}

async function noteWriterOrgIdSet(auth, orgIds) {
  const ids = unique(orgIds).filter(Boolean);
  if (ids.length === 0) return new Set();
  if (isApprovedAdminEmail(auth.user?.email)) return new Set(ids);

  const { data, error } = await auth.client
    .from("org_memberships")
    .select("org_id,role,access_scope,deleted_at")
    .in("org_id", ids)
    .eq("user_id", auth.user.id)
    .in("role", PUNCH_LIST_WORK_ROLES)
    .is("deleted_at", null);

  if (error) return new Set();
  return new Set(
    (data || [])
      .filter((row) => (row.access_scope || "org") === "org")
      .map((row) => row.org_id)
  );
}

async function workflowEditorOrgIdSet(auth, orgIds) {
  const ids = unique(orgIds).filter(Boolean);
  if (ids.length === 0) return new Set();
  if (isApprovedAdminEmail(auth.user?.email)) return new Set(ids);

  const { data, error } = await auth.client
    .from("org_memberships")
    .select("org_id,role,access_scope,deleted_at")
    .in("org_id", ids)
    .eq("user_id", auth.user.id)
    .in("role", PUNCH_LIST_WORK_ROLES)
    .is("deleted_at", null);

  if (error) return new Set();
  return new Set(
    (data || [])
      .filter((row) => (row.access_scope || "org") === "org")
      .map((row) => row.org_id)
  );
}

function validateNoteText(value) {
  const note = compactText(value);
  if (!note) {
    const error = new Error("Note text is required.");
    error.statusCode = 400;
    throw error;
  }
  if (note.length > MAX_NOTE_LENGTH) {
    const error = new Error(`Notes must be ${MAX_NOTE_LENGTH} characters or fewer.`);
    error.statusCode = 400;
    throw error;
  }
  return note;
}

function validateOptionalCompletionNote(value) {
  const note = compactText(value);
  if (!note) return null;
  if (note.length > MAX_NOTE_LENGTH) {
    const error = new Error(`Notes must be ${MAX_NOTE_LENGTH} characters or fewer.`);
    error.statusCode = 400;
    throw error;
  }
  return note;
}

function workflowFieldName(value) {
  const text = String(value || "").trim();
  if (text === "dueDate" || text === "due_date") return "dueDate";
  if (["priority", "status", "trade"].includes(text)) return text;
  return "";
}

function validateWorkflowValue(field, value) {
  if (field === "priority") {
    const priority = keyValue(value);
    if (["critical", "high", "medium", "low"].includes(priority)) return priority;
    const error = new Error("Priority must be Critical, High, Medium, or Low.");
    error.statusCode = 400;
    throw error;
  }

  if (field === "status") {
    const status = keyValue(value);
    if (["active", "resolved"].includes(status)) return status;
    const error = new Error("Status must be Active or Resolved.");
    error.statusCode = 400;
    throw error;
  }

  if (field === "dueDate") {
    if (value == null || compactText(value) === "") return null;
    const dueDate = normalizedDateOnly(value);
    if (dueDate) return dueDate;
    const error = new Error("Due date must be a valid date.");
    error.statusCode = 400;
    throw error;
  }

  if (field === "trade") {
    const trade = normalizedTrade(value);
    if (/^[a-z0-9][a-z0-9 _/-]{0,60}$/.test(trade)) return trade;
    const error = new Error("Trade is not valid.");
    error.statusCode = 400;
    throw error;
  }

  const error = new Error("Editable punch list field is required.");
  error.statusCode = 400;
  throw error;
}

function workflowActivityErrorMessage(error, field) {
  const message = String(error?.message || "");
  if (
    field === "dueDate" &&
    (error?.code === "23514" ||
      message.includes("punchlist_activity_type_check") ||
      message.includes("due_date_changed"))
  ) {
    return "Due date activity is not enabled yet. Apply supabase/migrations/202608260002_punchlist_activity_due_date.sql.";
  }
  return "Unable to update workflow field. Punch list activity may need to be configured.";
}

function completionActivityErrorMessage(error) {
  const message = String(error?.message || "");
  if (
    error?.code === "23514" ||
    error?.code === "PGRST204" ||
    message.includes("punchlist_activity_type_check") ||
    message.includes("completion_submitted") ||
    message.includes("storage_bucket") ||
    message.includes("storage_path") ||
    message.includes("mime_type") ||
    message.includes("byte_size")
  ) {
    return "Unable to submit completion. Apply the latest punch list completion migration, then try again.";
  }
  return "Unable to submit completion.";
}

function isFlaggedShot(row) {
  return Boolean(row?.is_flagged || row?.issue_id || compactText(row?.issue_status) || isResolvedShot(row));
}

function isResolvedShot(row) {
  return Boolean(row?.is_resolved_in_session || normalizedStatus(row?.issue_status) === "resolved");
}

function statusFromLatestShot(row) {
  if (normalizedExplicitStatus(row?.snapshot_issue_status || row?.issue_status) === "pending_review") {
    return "pending_review";
  }
  return isResolvedShot(row) ? "resolved" : "active";
}

function latestFlaggedShotForObservation(observation, shot, latestFlaggedShotByIssueId, latestFlaggedShotByLocationKey) {
  if (!shot) return null;
  const issueId = keyValue(shot.issue_id);
  if (issueId && latestFlaggedShotByIssueId.has(issueId)) {
    return latestFlaggedShotByIssueId.get(issueId);
  }

  const locationKey = locationKeyFromShot({ ...shot, property_id: observation.property_id || shot.property_id });
  if (locationKey && latestFlaggedShotByLocationKey.has(locationKey)) {
    return latestFlaggedShotByLocationKey.get(locationKey);
  }
  return null;
}

function promotedObservationStatus(shot) {
  return statusFromLatestShot(shot);
}

async function loadReadyReportPackageForShot(auth, shot, packageId) {
  let query = auth.client
    .from("report_packages")
    .select("id,org_id,property_id,session_id,snapshot_id,status,session_completed_at,completed_at")
    .eq("org_id", shot.org_id)
    .eq("session_id", shot.session_id)
    .eq("status", "ready")
    .is("deleted_at", null)
    .order("session_completed_at", { ascending: false })
    .limit(1);

  if (packageId) {
    query = query.eq("id", packageId);
  }

  if (shot.property_id) {
    query = query.eq("property_id", shot.property_id);
  }

  const { data, error } = await query.maybeSingle();
  if (error) return null;
  return data || null;
}

async function loadAccessibleFallbackShot(auth, service, shotId, packageId) {
  const { data: rawShot, error: shotError } = await auth.client
    .from("shots")
    .select(shotSelect())
    .eq("id", shotId)
    .is("deleted_at", null)
    .maybeSingle();

  if (shotError || !rawShot) return null;

  const reportPackage = await loadReadyReportPackageForShot(auth, rawShot, packageId);
  if (!reportPackage) return null;

  const snapshotMetadata = await loadSnapshotPhotoMetadata(service, reportPackage);
  const shot = enrichPhotoRowWithSnapshotMetadata(rawShot, snapshotMetadata);
  const propertyId = shot.property_id || reportPackage.property_id;
  if (!propertyId || reportPackage.org_id !== shot.org_id || reportPackage.session_id !== shot.session_id) {
    return null;
  }
  if (!isFlaggedShot(shot)) return null;

  return {
    ...shot,
    property_id: propertyId,
  };
}

async function findExistingObservationForShot(service, shot) {
  const { data, error } = await service
    .from("observations")
    .select(safeObservationSelect())
    .eq("org_id", shot.org_id)
    .eq("shot_id", shot.id)
    .is("deleted_at", null)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return null;
  return data || null;
}

async function createObservationForFallbackShot(service, auth, shot) {
  const status = promotedObservationStatus(shot);
  const seenAt = shot.captured_at || shot.created_at || null;
  const resolvedAt = status === "resolved" ? shot.updated_at || seenAt : null;
  const title = rowTitle(shot.reason);
  const { data, error } = await service
    .from("observations")
    .insert({
      org_id: shot.org_id,
      property_id: shot.property_id,
      session_id: shot.session_id,
      shot_id: shot.id,
      category: "condition",
      status,
      title,
      detail: compactText(shot.reason) || title,
      first_seen_session_id: shot.session_id,
      last_update_session_id: shot.session_id,
      resolved_session_id: status === "resolved" ? shot.session_id : null,
      first_seen_at: seenAt,
      last_seen_at: seenAt,
      resolved_at: resolvedAt,
      priority: compactText(shot.priority),
      trade: compactText(shot.trade),
      updated_by: auth.user.id,
      deleted_at: null,
    })
    .select(safeObservationSelect())
    .single();

  if (error) {
    throw new Error("Unable to prepare punch list item for notes.");
  }
  return data;
}

async function canWorkOnPunchList(auth, service, orgId, propertyId) {
  if (isApprovedAdminEmail(auth.user?.email)) return true;
  const portalAccess = await loadUserPortalPropertyAccess(service, auth.user);
  return portalAccessCanUseRole(portalAccess, PUNCH_LIST_WORK_ROLES, orgId, propertyId);
}

async function canReviewPunchListCompletion(auth, service, orgId, propertyId) {
  if (isApprovedAdminEmail(auth.user?.email)) return true;
  const portalAccess = await loadUserPortalPropertyAccess(service, auth.user);
  return portalAccessCanReviewCompletion(portalAccess, orgId, propertyId);
}

async function resolveNoteObservation(auth, service, { observationId, shotId, packageId }) {
  if (observationId) {
    const { data: observation, error: observationError } = await auth.client
      .from("observations")
      .select(safeObservationSelect())
      .eq("id", observationId)
      .is("deleted_at", null)
      .maybeSingle();

    if (observationError) {
      const error = new Error("Unable to load punch list item.");
      error.statusCode = 500;
      throw error;
    }
    if (!observation) {
      const error = new Error("Punch list item not found.");
      error.statusCode = 404;
      throw error;
    }
    if (!(await canWorkOnPunchList(auth, service, observation.org_id, observation.property_id))) {
      const error = new Error("Punch list work access is required to add notes.");
      error.statusCode = 403;
      throw error;
    }
    return observation;
  }

  if (!shotId) {
    const error = new Error("Valid observation or shot ID is required.");
    error.statusCode = 400;
    throw error;
  }

  const shot = await loadAccessibleFallbackShot(auth, service, shotId, packageId);
  if (!shot) {
    const error = new Error("Punch list photo not found.");
    error.statusCode = 404;
    throw error;
  }
  if (!(await canWorkOnPunchList(auth, service, shot.org_id, shot.property_id))) {
    const error = new Error("Punch list work access is required to add notes.");
    error.statusCode = 403;
    throw error;
  }

  const existing = await findExistingObservationForShot(service, shot);
  return existing || createObservationForFallbackShot(service, auth, shot);
}

async function resolveWorkflowObservation(auth, service, { observationId, shotId, packageId }) {
  if (observationId) {
    const { data: observation, error: observationError } = await auth.client
      .from("observations")
      .select(safeObservationSelect())
      .eq("id", observationId)
      .is("deleted_at", null)
      .maybeSingle();

    if (observationError) {
      const error = new Error("Unable to load punch list item.");
      error.statusCode = 500;
      throw error;
    }
    if (!observation) {
      const error = new Error("Punch list item not found.");
      error.statusCode = 404;
      throw error;
    }
    if (!(await canWorkOnPunchList(auth, service, observation.org_id, observation.property_id))) {
      const error = new Error("Punch list work access is required to edit workflow fields.");
      error.statusCode = 403;
      throw error;
    }
    return observation;
  }

  if (!shotId) {
    const error = new Error("Valid observation or shot ID is required.");
    error.statusCode = 400;
    throw error;
  }

  const shot = await loadAccessibleFallbackShot(auth, service, shotId, packageId);
  if (!shot) {
    const error = new Error("Punch list photo not found.");
    error.statusCode = 404;
    throw error;
  }
  if (!(await canWorkOnPunchList(auth, service, shot.org_id, shot.property_id))) {
    const error = new Error("Punch list work access is required to edit workflow fields.");
    error.statusCode = 403;
    throw error;
  }

  const existing = await findExistingObservationForShot(service, shot);
  return existing || createObservationForFallbackShot(service, auth, shot);
}

async function resolveReviewObservation(auth, service, { observationId, shotId, packageId }) {
  if (observationId) {
    const { data: observation, error: observationError } = await auth.client
      .from("observations")
      .select(safeObservationSelect())
      .eq("id", observationId)
      .is("deleted_at", null)
      .maybeSingle();

    if (observationError) {
      const error = new Error("Unable to load punch list item.");
      error.statusCode = 500;
      throw error;
    }
    if (!observation) {
      const error = new Error("Punch list item not found.");
      error.statusCode = 404;
      throw error;
    }
    return observation;
  }

  if (!shotId) {
    const error = new Error("Valid completion review target is required.");
    error.statusCode = 400;
    throw error;
  }

  const shot = await loadAccessibleFallbackShot(auth, service, shotId, packageId);
  if (!shot) {
    const error = new Error("Punch list photo not found.");
    error.statusCode = 404;
    throw error;
  }

  const existing = await findExistingObservationForShot(service, shot);
  return existing || createObservationForFallbackShot(service, auth, shot);
}

async function workflowStateForObservation(service, observationId) {
  const data = await safePunchListActivityRows((select) =>
    service
      .from("punchlist_activity")
      .select(select)
      .eq("observation_id", observationId)
      .in("activity_type", Object.keys(WORKFLOW_ACTIVITY_FIELD_BY_TYPE))
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(50)
  );
  return workflowStateFromActivity(data);
}

async function activityRowsForCompletionReview(service, observationId) {
  const { data, error } = await service
    .from("punchlist_activity")
    .select(PUNCHLIST_ACTIVITY_SELECT)
    .eq("observation_id", observationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) return [];
  return data || [];
}

function workflowValueForField({ observation, workflowState }, field) {
  const baseState = baseWorkflowState({ observation, update: null, shot: null });
  return workflowOverride(workflowState, field, baseState[field]) || null;
}

function publicTradeOption(row) {
  if (!row) return null;
  const key = compactText(row.trade_key) || normalizedTrade(row.name);
  if (!key) return null;
  return {
    id: key,
    key,
    name: compactText(row.name) || key,
    label: compactText(row.name) || key,
    isActive: row.is_active !== false,
  };
}

async function loadTradeOptions() {
  const service = await maybeServiceClient();
  if (!service) return [];
  const { data, error } = await service
    .from("punchlist_trade_options")
    .select("id,name,trade_key,is_active,deleted_at")
    .eq("is_active", true)
    .is("deleted_at", null)
    .order("name", { ascending: true });

  if (error) return [];
  return (data || []).map(publicTradeOption).filter(Boolean);
}

async function canAddTradeOption(auth) {
  if (isApprovedAdminEmail(auth.user?.email)) return true;
  const { data, error } = await auth.client
    .from("org_memberships")
    .select("id,role,access_scope,deleted_at")
    .eq("user_id", auth.user.id)
    .in("role", ["field", "manager", "owner"])
    .eq("access_scope", "org")
    .is("deleted_at", null)
    .limit(1);

  if (error) return false;
  return (data || []).length > 0;
}

async function tradeOptionExists(service, tradeKey) {
  const key = normalizedTrade(tradeKey);
  if (!key) return false;
  const { data, error } = await service
    .from("punchlist_trade_options")
    .select("id")
    .eq("trade_key", key)
    .eq("is_active", true)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) return false;
  return Boolean(data);
}

function validateTradeName(value) {
  const name = String(value || "").replace(/\s+/g, " ").trim();
  if (!name) {
    const error = new Error("Trade name is required.");
    error.statusCode = 400;
    throw error;
  }
  if (name.length > MAX_TRADE_NAME_LENGTH) {
    const error = new Error(`Trade names must be ${MAX_TRADE_NAME_LENGTH} characters or fewer.`);
    error.statusCode = 400;
    throw error;
  }
  const key = tradeKeyFromName(name);
  if (!key) {
    const error = new Error("Trade name is not valid.");
    error.statusCode = 400;
    throw error;
  }
  return { name, key };
}

async function handleAddNote(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid JSON body." });
  }

  const observationId = validateUuid(body.observationId);
  const shotId = validateUuid(body.shotId);
  const packageId = validateUuid(body.packageId);
  if (!observationId && !shotId) {
    return sendJson(res, 400, { error: "Valid observation or shot ID is required." });
  }

  let note = "";
  try {
    note = validateNoteText(body.note);
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const service = createServiceClient();
    await ensureUserProfile(service, auth.user, auth.user.id);
    const observation = await resolveNoteObservation(auth, service, { observationId, shotId, packageId });

    const { data: activity, error: activityError } = await service
      .from("punchlist_activity")
      .insert({
        org_id: observation.org_id,
        property_id: observation.property_id,
        observation_id: observation.id,
        shot_id: observation.shot_id || null,
        activity_type: "note_added",
        from_value: null,
        to_value: null,
        note,
        created_by: auth.user.id,
        deleted_at: null,
      })
      .select("id,activity_type,from_value,to_value,note,created_by,created_at")
      .single();

    if (activityError) {
      return sendJson(res, 500, {
        error: "Unable to add note. Punch list activity may need to be configured.",
      });
    }

    return sendJson(res, 200, {
      activity: publicActivityRow(activity, {
        actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
        canEdit: true,
        canDelete: true,
      }),
      observationId: observation.id,
    });
  } catch (error) {
    return sendJson(res, error.statusCode || 500, { error: error.message || "Unable to add note." });
  }
}

async function handleAddTradeOption(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid JSON body." });
  }

  let trade;
  try {
    trade = validateTradeName(body.name || body.trade || body.value);
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });
    if (!(await canAddTradeOption(auth))) {
      return sendJson(res, 403, { error: "Field or Manager access is required to add trades." });
    }

    const service = createServiceClient();
    await ensureUserProfile(service, auth.user, auth.user.id);

    const { data: existing, error: existingError } = await service
      .from("punchlist_trade_options")
      .select("id,name,trade_key,is_active,deleted_at")
      .eq("trade_key", trade.key)
      .is("deleted_at", null)
      .maybeSingle();

    if (existingError) {
      return sendJson(res, 500, { error: "Unable to check trade options." });
    }
    if (existing) {
      return sendJson(res, 200, {
        tradeOption: publicTradeOption(existing),
        created: false,
      });
    }

    const { data: inserted, error: insertError } = await service
      .from("punchlist_trade_options")
      .insert({
        name: trade.name,
        trade_key: trade.key,
        is_active: true,
        created_by: auth.user.id,
        deleted_at: null,
      })
      .select("id,name,trade_key,is_active,deleted_at")
      .single();

    if (insertError) {
      return sendJson(res, 500, { error: "Unable to add trade option." });
    }

    return sendJson(res, 200, {
      tradeOption: publicTradeOption(inserted),
      created: true,
    });
  } catch (error) {
    return sendJson(res, error.statusCode || 500, {
      error: error.message || "Unable to add trade option.",
    });
  }
}

async function handlePrepareCompletionUpload(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid JSON body." });
  }

  const observationId = validateUuid(body.observationId);
  const shotId = validateUuid(body.shotId);
  const packageId = validateUuid(body.packageId);
  if (!observationId && !shotId) {
    return sendJson(res, 400, { error: "Valid observation or shot ID is required." });
  }

  let photoMetadata;
  try {
    photoMetadata = validateCompletionPhotoMetadata(body.file || body);
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const service = createServiceClient();
    await ensureUserProfile(service, auth.user, auth.user.id);
    const observation = await resolveNoteObservation(auth, service, { observationId, shotId, packageId });
    const activityRows = await activityRowsForCompletionReview(service, observation.id);
    const currentStatus =
      operationalStatusFromActivity(activityRows) || normalizedStatus(observation.status);
    if (currentStatus === "resolved" || currentStatus === "pending_review") {
      return sendJson(res, 400, {
        error:
          currentStatus === "resolved"
            ? "Resolved punch list items cannot receive completion submissions."
            : "This punch list item is already pending review.",
      });
    }

    const uploadId = randomUUID();
    const storagePath = completionPhotoPath(observation, uploadId, photoMetadata.extension);
    const { data, error } = await service.storage
      .from(DELIVERABLES_BUCKET)
      .createSignedUploadUrl(storagePath);

    if (error || !data?.token) {
      return sendJson(res, 500, { error: "Unable to prepare completion photo upload." });
    }

    return sendJson(res, 200, {
      observationId: observation.id,
      upload: {
        bucket: DELIVERABLES_BUCKET,
        path: storagePath,
        token: data.token,
        signedUrl: data.signedUrl || null,
        filename: photoMetadata.filename,
        mimeType: photoMetadata.mimeType,
        byteSize: photoMetadata.byteSize,
      },
    });
  } catch (error) {
    return sendJson(res, error.statusCode || 500, {
      error: error.message || "Unable to prepare completion photo upload.",
    });
  }
}

async function handleSubmitCompletion(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid JSON body." });
  }

  const observationId = validateUuid(body.observationId);
  const shotId = validateUuid(body.shotId);
  const packageId = validateUuid(body.packageId);
  if (!observationId && !shotId) {
    return sendJson(res, 400, { error: "Valid observation or shot ID is required." });
  }

  let note = null;
  let uploadReferences;
  try {
    note = validateOptionalCompletionNote(body.note);
    uploadReferences = validateCompletionUploadReferences(body);
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const service = createServiceClient();
    await ensureUserProfile(service, auth.user, auth.user.id);
    const observation = await resolveNoteObservation(auth, service, { observationId, shotId, packageId });
    for (const reference of uploadReferences) {
      if (!completionPhotoPathIsExpected(observation, reference.storagePath)) {
        return sendJson(res, 400, { error: "Completion photo upload reference is not valid." });
      }
    }

    const activityRows = await activityRowsForCompletionReview(service, observation.id);
    const currentStatus =
      operationalStatusFromActivity(activityRows) || normalizedStatus(observation.status);
    if (currentStatus === "resolved" || currentStatus === "pending_review") {
      return sendJson(res, 400, {
        error:
          currentStatus === "resolved"
            ? "Resolved punch list items cannot receive completion submissions."
            : "This punch list item is already pending review.",
      });
    }

    for (const reference of uploadReferences) {
      if (!(await deliverableObjectExists(service, reference.storagePath))) {
        return sendJson(res, 400, { error: "Completion photo upload was not found." });
      }
    }

    const submissionGroupId = randomUUID();
    const activityInserts = uploadReferences.map((reference, index) => ({
      id: index === 0 ? submissionGroupId : randomUUID(),
      org_id: observation.org_id,
      property_id: observation.property_id,
      observation_id: observation.id,
      shot_id: observation.shot_id || null,
      activity_type: "completion_submitted",
      from_value: submissionGroupId,
      to_value: "pending_review",
      note: index === 0 ? note : null,
      storage_bucket: DELIVERABLES_BUCKET,
      storage_path: reference.storagePath,
      filename: reference.photoMetadata.filename,
      mime_type: reference.photoMetadata.mimeType,
      byte_size: reference.photoMetadata.byteSize,
      created_by: auth.user.id,
      deleted_at: null,
    }));

    const { data: activityRowsInserted, error: activityError } = await service
      .from("punchlist_activity")
      .insert(activityInserts)
      .select(PUNCHLIST_ACTIVITY_SELECT);

    if (activityError) {
      return sendJson(res, 500, {
        error: completionActivityErrorMessage(activityError),
      });
    }

    const submittedActivities = (activityRowsInserted || []).sort(compareCompletionSubmissionOrder(submissionGroupId));
    const previewUrls = new Map();
    for (const activity of submittedActivities) {
      const attachmentPreviewUrl = await signedCompletionPhotoUrl(service, activity);
      if (attachmentPreviewUrl) previewUrls.set(activity.id, attachmentPreviewUrl);
    }
    return sendJson(res, 200, {
      submitted: true,
      status: "pending_review",
      observationId: observation.id,
      activity: publicActivityRow(submittedActivities[0], {
        actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
        attachmentPreviewUrl: previewUrls.get(submittedActivities[0]?.id) || null,
      }),
      activities: submittedActivities.map((activity) =>
        publicActivityRow(activity, {
          actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
          attachmentPreviewUrl: previewUrls.get(activity.id) || null,
        })
      ),
    });
  } catch (error) {
    return sendJson(res, error.statusCode || 500, {
      error: error.message || "Unable to submit completion.",
    });
  }
}

async function syncObservationReviewStatus(service, observation, status, actorId) {
  const nextStatus = status === "resolved" ? "resolved" : "active";
  const now = new Date().toISOString();
  const patch = {
    status: nextStatus,
    resolved_at: nextStatus === "resolved" ? now : null,
    updated_by: actorId,
  };
  const { error: observationError } = await service
    .from("observations")
    .update(patch)
    .eq("id", observation.id)
    .is("deleted_at", null);
  if (observationError) {
    const syncError = new Error("Unable to update punch list item status.");
    syncError.statusCode = 500;
    throw syncError;
  }
  if (observation.shot_id) {
    const { error: shotError } = await service
      .from("shots")
      .update({ issue_status: nextStatus })
      .eq("id", observation.shot_id)
      .is("deleted_at", null);
    if (shotError) {
      const syncError = new Error("Unable to update punch list photo status.");
      syncError.statusCode = 500;
      throw syncError;
    }
  }
}

async function handleReviewCompletion(req, res, body = null) {
  if (!body) {
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: "Invalid JSON body." });
    }
  }

  const submissionId = validateUuid(body.activityId || body.submissionId);
  const fieldResolutionActivityId = validateUuid(body.fieldResolutionActivityId);
  const observationId = validateUuid(body.observationId);
  const shotId = validateUuid(body.shotId);
  const packageId = validateUuid(body.packageId);
  const action = keyValue(body.action);
  const reviewingPendingReviewState = keyValue(body.fromValue) === "pending_review";
  if ((!fieldResolutionActivityId && !submissionId && !observationId && !shotId) || !["approve", "reject"].includes(action)) {
    return sendJson(res, 400, { error: "Valid completion review action is required." });
  }

  let note = null;
  try {
    note = validateOptionalCompletionNote(body.note);
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const service = createServiceClient();
    await ensureUserProfile(service, auth.user, auth.user.id);
    if (fieldResolutionActivityId) {
      const { data: submission, error: submissionError } = await service
        .from("punchlist_activity")
        .select(PUNCHLIST_ACTIVITY_SELECT)
        .eq("id", fieldResolutionActivityId)
        .eq("activity_type", "field_resolution_finalized")
        .eq("to_value", "pending_review")
        .is("deleted_at", null)
        .maybeSingle();
      if (submissionError) throw submissionError;
      if (!submission) return sendJson(res, 404, { error: "Field resolution not found." });
      if (!(await canReviewPunchListCompletion(auth, service, submission.org_id, submission.property_id))) {
        return sendJson(res, 403, { error: "Review access is required to review completion submissions." });
      }
      const { data: review, error: reviewError } = await service.rpc("review_field_resolution_submission", {
        p_submission_activity_id: submission.id,
        p_reviewer_id: auth.user.id,
        p_action: action,
        p_note: note,
      });
      if (reviewError) {
        const staleReview = reviewError.code === "23514";
        const missingSubmission = reviewError.code === "P0002";
        return sendJson(res, missingSubmission ? 404 : staleReview ? 409 : 500, {
          error: missingSubmission
            ? "Field resolution not found. Refresh the item."
            : staleReview
              ? "This field resolution has changed or needs an uploaded completion photo for approval. Refresh the item before reviewing it."
              : "Unable to review field resolution.",
        });
      }
      return sendJson(res, 200, {
        reviewed: true,
        status: review?.status || (action === "approve" ? "resolved" : "active"),
        observationId: submission.observation_id,
        activity: publicActivityRow(review?.activity, {
          actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
        }),
      });
    }
    if (!submissionId) {
      const observation = await resolveReviewObservation(auth, service, {
        observationId,
        shotId,
        packageId,
      });
      if (!(await canReviewPunchListCompletion(auth, service, observation.org_id, observation.property_id))) {
        return sendJson(res, 403, {
          error: "Review access is required to review completion submissions.",
        });
      }

      const activityRows = await activityRowsForCompletionReview(service, observation.id);
      const currentStatus =
        operationalStatusFromActivity(activityRows) || normalizedStatus(observation.status);
      if (currentStatus !== "pending_review" && !reviewingPendingReviewState) {
        return sendJson(res, 400, { error: "This field-resolved item is not pending review." });
      }

      const reviewShotId = shotId || observation.shot_id;
      const reviewedShot = reviewShotId ? await loadAccessibleFallbackShot(auth, service, reviewShotId, packageId) : null;
      let linkedIssueId = null;
      if (reviewedShot && observation.shot_id && reviewedShot.id !== observation.shot_id && keyValue(reviewedShot.issue_id) !== keyValue(observation.id)) {
        const { data: originalIdentity } = await service.from('shots').select('issue_id')
          .eq('id', observation.shot_id).eq('org_id', observation.org_id).eq('property_id', observation.property_id).is('deleted_at', null).maybeSingle();
        linkedIssueId = originalIdentity?.issue_id || null;
      }
      const matchesItem = reviewedShot && reviewedShot.org_id === observation.org_id && reviewedShot.property_id === observation.property_id &&
        (keyValue(reviewedShot.issue_id) === keyValue(observation.id) || reviewedShot.id === observation.shot_id ||
          (linkedIssueId && keyValue(reviewedShot.issue_id) === keyValue(linkedIssueId)));
      if (action === 'approve' && (!matchesItem || !isCompletionCapture(reviewedShot) || reviewedShot.upload_state !== 'uploaded' || !originalPathIsExpected(reviewedShot))) {
        return sendJson(res, 400, { error: 'A completion capture is required for approval. Refresh the item and review its latest completion photo.' });
      }
      if (shotId && !matchesItem) return sendJson(res, 404, { error: 'Completion photo not found for this item.' });
      const nextStatus = action === "approve" ? "resolved" : "active";
      const { data: activity, error: activityError } = await service
        .from("punchlist_activity")
        .insert({
          org_id: observation.org_id,
          property_id: observation.property_id,
          observation_id: observation.id,
          shot_id: matchesItem ? reviewedShot.id : observation.shot_id || null,
          activity_type: action === "approve" ? "completion_approved" : "completion_rejected",
          from_value: "pending_review",
          to_value: nextStatus,
          note,
          created_by: auth.user.id,
          deleted_at: null,
        })
        .select(PUNCHLIST_ACTIVITY_SELECT)
        .single();

      if (activityError) {
        return sendJson(res, 500, { error: "Unable to review completion submission." });
      }

      await syncObservationReviewStatus(service, matchesItem ? { ...observation, shot_id: reviewedShot.id } : observation, nextStatus, auth.user.id);

      return sendJson(res, 200, {
        reviewed: true,
        status: nextStatus,
        observationId: observation.id,
        activity: publicActivityRow(activity, {
          actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
        }),
      });
    }

    const { data: submission, error: submissionError } = await service
      .from("punchlist_activity")
      .select(PUNCHLIST_ACTIVITY_SELECT)
      .eq("id", submissionId)
      .eq("activity_type", "completion_submitted")
      .is("deleted_at", null)
      .maybeSingle();

    if (submissionError) return sendJson(res, 500, { error: "Unable to load completion submission." });
    if (!submission) return sendJson(res, 404, { error: "Completion submission not found." });
    if (!(await canReviewPunchListCompletion(auth, service, submission.org_id, submission.property_id))) {
      return sendJson(res, 403, {
        error: "Review access is required to review completion submissions.",
      });
    }

    const activityRows = await activityRowsForCompletionReview(service, submission.observation_id);
    const completionState = completionStateFromActivity(activityRows);
    const submissionGroupId = completionSubmissionGroupId(submission) || submission.id;
    if (completionState?.status !== "pending_review" || completionState?.groupId !== submissionGroupId) {
      return sendJson(res, 400, { error: "This completion submission is not pending review." });
    }

    const nextStatus = action === "approve" ? "resolved" : "active";
    const { data: activity, error: activityError } = await service
      .from("punchlist_activity")
      .insert({
        org_id: submission.org_id,
        property_id: submission.property_id,
        observation_id: submission.observation_id,
        shot_id: submission.shot_id || null,
        activity_type: action === "approve" ? "completion_approved" : "completion_rejected",
        from_value: submissionGroupId,
        to_value: nextStatus,
        note,
        created_by: auth.user.id,
        deleted_at: null,
      })
      .select(PUNCHLIST_ACTIVITY_SELECT)
      .single();

    if (activityError) {
      return sendJson(res, 500, { error: "Unable to review completion submission." });
    }

    const reviewSyncTarget = reviewStatusSyncTargetFromSubmission(submission);
    if (reviewSyncTarget) {
      await syncObservationReviewStatus(service, reviewSyncTarget, nextStatus, auth.user.id);
    }

    return sendJson(res, 200, {
      reviewed: true,
      status: nextStatus,
      observationId: submission.observation_id,
      activity: publicActivityRow(activity, {
        actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
      }),
    });
  } catch (error) {
    return sendJson(res, error.statusCode || 500, {
      error: error.message || "Unable to review completion submission.",
    });
  }
}

async function handleUpdateNote(req, res, body = null) {
  if (!body) {
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: "Invalid JSON body." });
    }
  }

  const noteId = validateUuid(body.noteId || body.activityId);
  if (!noteId) {
    return sendJson(res, 400, { error: "Valid note ID is required." });
  }

  let note = "";
  try {
    note = validateNoteText(body.note);
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const { data: activity, error: activityError } = await auth.client
      .from("punchlist_activity")
      .select(PUNCHLIST_ACTIVITY_BASE_SELECT)
      .eq("id", noteId)
      .is("deleted_at", null)
      .maybeSingle();

    if (activityError) {
      return sendJson(res, 500, { error: "Unable to load note." });
    }
    if (!activity) {
      return sendJson(res, 404, { error: "Note not found." });
    }
    if (activity.activity_type !== "note_added") {
      return sendJson(res, 400, { error: "Only notes can be edited." });
    }

    const service = createServiceClient();
    const adminAllowed = isApprovedAdminEmail(auth.user?.email);
    const ownNoteWriterNote = activity.created_by === auth.user.id &&
      await canWorkOnPunchList(auth, service, activity.org_id, activity.property_id);
    if (!adminAllowed && !ownNoteWriterNote) {
      return sendJson(res, 403, { error: "You can only edit your own notes." });
    }

    if (compactText(activity.note) === note) {
      return sendJson(res, 200, {
        updated: true,
        unchanged: true,
        activity: publicActivityRow(activity, {
          actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
          canEdit: true,
          canDelete: adminAllowed || Boolean(ownNoteWriterNote),
        }),
      });
    }

    if (typeof body.previous === "string" && compactText(activity.note) !== body.previous) {
      return sendJson(res, 409, { error: "Note changed. Refresh before editing." });
    }
    const { data: updatedActivity, error: updateError } = await service
      .from("punchlist_activity")
      .update({
        note,
        from_value: activity.from_value || activity.note || null,
        to_value: note,
      })
      .eq("id", activity.id)
      .eq("note", activity.note)
      .is("deleted_at", null)
      .select("id,activity_type,from_value,to_value,note,created_by,created_at")
      .maybeSingle();

    if (!updateError && !updatedActivity) {
      return sendJson(res, 409, { error: "Note changed. Refresh before editing." });
    }
    if (updateError) {
      return sendJson(res, 500, { error: "Unable to edit note." });
    }

    return sendJson(res, 200, {
      updated: true,
      activity: publicActivityRow(updatedActivity, {
        actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
        canEdit: true,
        canDelete: adminAllowed || Boolean(ownNoteWriterNote),
      }),
    });
  } catch {
    return sendJson(res, 500, { error: "Unable to edit note." });
  }
}

async function handleUpdateWorkflowField(req, res, body = null) {
  if (!body) {
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: "Invalid JSON body." });
    }
  }

  const observationId = validateUuid(body.observationId);
  const shotId = validateUuid(body.shotId);
  const packageId = validateUuid(body.packageId);
  const field = workflowFieldName(body.field);
  if (!observationId && !shotId) {
    return sendJson(res, 400, { error: "Valid observation or shot ID is required." });
  }
  if (!field) {
    return sendJson(res, 400, { error: "Editable punch list field is required." });
  }

  let nextValue;
  try {
    nextValue = validateWorkflowValue(field, body.value);
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }
  const forceActivity =
    field === "status" &&
    body.forceActivity === true &&
    keyValue(body.fromValue) === "pending_review";
  const forcedFromValue = forceActivity ? "pending_review" : null;
  let note = null;
  try {
    note = forceActivity ? validateOptionalCompletionNote(body.note) : null;
  } catch (error) {
    return sendJson(res, error.statusCode || 400, { error: error.message });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const service = createServiceClient();
    await ensureUserProfile(service, auth.user, auth.user.id);
    const observation = await resolveWorkflowObservation(auth, service, { observationId, shotId, packageId });
    const activityRows = await activityRowsForCompletionReview(service, observation.id);
    if (field === "status" && operationalStatusFromActivity(activityRows) === "pending_review") {
      return sendJson(res, 400, {
        error: "Pending completion submissions must be approved or rejected from review.",
      });
    }
    const workflowState = await workflowStateForObservation(service, observation.id);
    const currentValue = field === "status"
      ? operationalStatusFromActivity(activityRows) || workflowValueForField({ observation, workflowState }, field)
      : workflowValueForField({ observation, workflowState }, field);
    if (!shouldWriteWorkflowActivity({
      field, currentValue, nextValue, displayedFromValue: body.fromValue, forceActivity,
    })) {
      return sendJson(res, 200, {
        updated: true,
        unchanged: true,
        observationId: observation.id,
      });
    }
    if (field === 'status' && requiresCompletionApproval(currentValue, nextValue)) {
      return sendJson(res, 400, { error: 'Resolve this item by submitting a completion photo and approving it from review.' });
    }
    if (field === "trade" && !(await tradeOptionExists(service, nextValue))) {
      return sendJson(res, 400, { error: "Trade must be an active punch list trade option." });
    }

    const activityType = WORKFLOW_ACTIVITY_TYPE_BY_FIELD[field];
    const { data: activity, error: activityError } = await service
      .from("punchlist_activity")
      .insert({
        org_id: observation.org_id,
        property_id: observation.property_id,
        observation_id: observation.id,
        shot_id: observation.shot_id || null,
        activity_type: activityType,
        from_value: forcedFromValue || currentValue || null,
        to_value: nextValue || null,
        note,
        created_by: auth.user.id,
        deleted_at: null,
      })
      .select("id,activity_type,from_value,to_value,note,created_by,created_at")
      .single();

    if (activityError) {
      return sendJson(res, 500, {
        error: workflowActivityErrorMessage(activityError, field),
      });
    }

    return sendJson(res, 200, {
      updated: true,
      activity: publicActivityRow(activity, {
        actorEmail: normalizeAuditEmail(auth.user?.email) || SYSTEM_ACTOR_LABEL,
      }),
      observationId: observation.id,
    });
  } catch (error) {
    return sendJson(res, error.statusCode || 500, {
      error: error.message || "Unable to update workflow field.",
    });
  }
}

async function handleDeleteNote(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid JSON body." });
  }

  const noteId = validateUuid(body.noteId || body.activityId);
  if (!noteId) {
    return sendJson(res, 400, { error: "Valid note ID is required." });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const { data: activity, error: activityError } = await auth.client
      .from("punchlist_activity")
      .select("id,org_id,property_id,observation_id,shot_id,activity_type,created_by,deleted_at")
      .eq("id", noteId)
      .is("deleted_at", null)
      .maybeSingle();

    if (activityError) {
      return sendJson(res, 500, { error: "Unable to load note." });
    }
    if (!activity) {
      return sendJson(res, 404, { error: "Note not found." });
    }
    if (activity.activity_type !== "note_added") {
      return sendJson(res, 400, { error: "Only notes can be deleted." });
    }

    const service = createServiceClient();
    const adminAllowed = isApprovedAdminEmail(auth.user?.email);
    const ownNoteWriterNote = activity.created_by === auth.user.id &&
      await canWorkOnPunchList(auth, service, activity.org_id, activity.property_id);
    if (!adminAllowed && !ownNoteWriterNote) {
      return sendJson(res, 403, { error: "You can only delete your own notes." });
    }

    const { error: updateError } = await service
      .from("punchlist_activity")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", activity.id)
      .is("deleted_at", null);

    if (updateError) {
      return sendJson(res, 500, { error: "Unable to delete note." });
    }

    return sendJson(res, 200, { deleted: true, noteId: activity.id });
  } catch {
    return sendJson(res, 500, { error: "Unable to delete note." });
  }
}

export function completeReportPairForPortalRow(row, sources = {}, shots = []) {
  const portalCompletion = row.status === 'resolved' ? row.completionResolution?.photos?.[0]
    : row.status === 'pending_review' ? row.completionReview?.photos?.[0] : null;
  const visiblePreview = portalCompletion?.preview?.previewUrl ? portalCompletion.preview : row.preview;
  const currentShot = shots.find((shot) => shot.id === row.shotId);
  const approved = row.status === 'resolved' && Boolean(
    (portalCompletion && row.completionResolution) ||
    (sources.approval?.shot_id && sources.approval.shot_id === row.shotId)
  );
  const visiblePhoto = visiblePreview?.previewUrl ? {
    shotId: portalCompletion?.shotId || row.shotId,
    activityId: portalCompletion?.activityId || null,
    capturedAt: portalCompletion?.capturedAt || row.capturedAt || currentShot?.captured_at || null,
    dateKind: portalCompletion ? 'Uploaded' : 'Captured',
    reason: portalCompletion?.note || row.reason || '',
    actorEmail: portalCompletion?.submittedByEmail || currentShot?.captured_by_email || '',
    kind: row.status === 'active' ? 'current_flagged' : approved ? 'approved_completion' : 'portal_photo',
    preview: visiblePreview,
  } : null;
  const scoutBefore = row.status !== 'active' && row.scoutPreview?.previewUrl &&
    row.scoutPreview.previewUrl !== visiblePreview?.previewUrl;
  const prior = scoutBefore ? {
    shotId: row.shotId, capturedAt: currentShot?.captured_at || currentShot?.created_at || row.capturedAt,
    preview: row.scoutPreview,
  } : row.photoHistory?.prior;
  const priorShot = prior && shots.find((shot) => shot.id === prior.shotId);
  const beforePhoto = prior?.preview?.previewUrl ? {
    shotId: prior.shotId, capturedAt: prior.capturedAt || priorShot?.captured_at || priorShot?.created_at || null,
    dateKind: 'Captured', reason: prior.preview.flagReason || priorShot?.reason || '',
    actorEmail: priorShot?.captured_by_email || '', preview: prior.preview,
  } : null;
  return {
    original: beforePhoto,
    current: row.status === 'active' ? visiblePhoto : null,
    completion: row.status === 'active' ? null : visiblePhoto,
    approvedAt: approved ? row.completionResolution?.resolvedAt || sources.approval?.created_at || null : null,
    hasApproval: approved,
  };
}

async function loadPunchListRows(auth, scope, { maxPreviewUrls = MAX_PREVIEW_URLS, includeCoverPhoto = false, timing = null, complete = false, forNotes = false } = {}) {
  const loadRows = complete ? allRows : safeRows;
  const { client } = auth;
  const service = await maybeServiceClient();
  const queryClient = service || client;
  const [portalAccess, packageRows, observations] = await Promise.all([
    service ? loadUserPortalPropertyAccess(service, auth.user) : null,
    loadRows(
      applyScope(
        queryClient
          .from("report_packages")
          .select("id,org_id,property_id,session_id,snapshot_id,status,session_completed_at,completed_at")
          .eq("status", "ready")
          .is("deleted_at", null),
        scope
      )
        .order("session_completed_at", { ascending: false })
        .limit(100)
    ),
    loadRows(
      applyScope(
        queryClient
          .from("observations")
          .select(safeObservationSelect())
          .is("deleted_at", null),
        scope
      )
        .order("updated_at", { ascending: false })
        .limit(MAX_ROWS)
    ),
  ]);
  timing?.mark("access_packages_observations");
  const scopedPropertyIds = unique([
    ...packageRows.map((row) => row.property_id),
    ...observations.map((row) => row.property_id),
  ]);
  const propertyRows = scopedPropertyIds.length
    ? await loadRows(
        queryClient
          .from("properties")
          .select("id,org_id,name,address_line1,city,state,postal_code")
          .in("id", scopedPropertyIds)
          .is("deleted_at", null)
      )
    : [];
  const currentPropertyIdsByOrg = new Map();
  for (const property of propertyRows) {
    const rows = currentPropertyIdsByOrg.get(property.org_id) || [];
    rows.push(property.id);
    currentPropertyIdsByOrg.set(property.org_id, rows);
  }
  const currentPropertyIds = new Set(propertyRows.map((row) => row.id));
  const allowedPropertyIdsByOrg = new Map();
  function canSeeCurrentProperty(orgId, propertyId) {
    if (!portalAccess) return currentPropertyIds.has(propertyId);
    if (!allowedPropertyIdsByOrg.has(orgId)) {
      allowedPropertyIdsByOrg.set(
        orgId,
        allowedPropertyIdsForPortalAccess(
          portalAccess,
          orgId,
          currentPropertyIdsByOrg.get(orgId) || []
        )
      );
    }
    return allowedPropertyIdsByOrg.get(orgId).has(propertyId);
  }

  const visiblePackageRows = packageRows.filter((row) =>
    canSeeCurrentProperty(row.org_id, row.property_id)
  );
  const visibleObservations = observations.filter((row) =>
    canSeeCurrentProperty(row.org_id, row.property_id)
  );
  if (service) {
    await mergeOptionalColumns(service, "report_packages", visiblePackageRows, OPTIONAL_AUDIT_COLUMNS);
  }

  timing?.mark("properties_and_package_audit");
  const observationIds = visibleObservations.map((row) => row.id);
  const [observationUpdates, punchListActivity] = await Promise.all([
    observationIds.length
      ? loadRows(
          queryClient
            .from("observation_updates")
            .select("id,org_id,property_id,observation_id,session_id,shot_id,update_type,status,message,note,priority,trade,captured_at,created_at,updated_at,deleted_at")
            .in("observation_id", observationIds)
            .is("deleted_at", null)
            .order("updated_at", { ascending: false })
            .limit(MAX_ROWS * 3)
        )
      : [],
    observationIds.length
      ? safePunchListActivityRows((select) =>
          queryClient
            .from("punchlist_activity")
            .select(select)
            .in("observation_id", observationIds)
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .limit(MAX_ACTIVITY_ROWS),
          complete
        )
      : [],
  ]);

  timing?.mark("updates_and_activity");
  const packageBySession = latestPackageBySession(visiblePackageRows);
  const sessionIds = unique([
    ...visiblePackageRows.map((row) => row.session_id),
    ...visibleObservations.map((row) => row.session_id),
    ...observationUpdates.map((row) => row.session_id),
  ]);
  const shotIds = unique([
    ...visibleObservations.map((row) => row.shot_id),
    ...observationUpdates.map((row) => row.shot_id),
  ]);

  const [packageSessionShots, observationShots] = await Promise.all([
    sessionIds.length
      ? loadRows(
          queryClient
            .from("shots")
            .select(shotSelect())
            .in("session_id", sessionIds)
            .eq("storage_bucket", ORIGINALS_BUCKET)
            .eq("upload_state", "uploaded")
            .is("deleted_at", null)
            .not("storage_path", "is", null)
            .order("position", { ascending: true, nullsFirst: false })
            .order("captured_at", { ascending: true })
            .limit(5000)
        )
      : [],
    shotIds.length
      ? loadRows(
          queryClient
            .from("shots")
            .select(shotSelect())
            .in("id", shotIds)
            .is("deleted_at", null)
            .limit(shotIds.length)
        )
      : [],
  ]);

  timing?.mark("shots");
  const snapshotMetadataByPackageId = new Map();
  if (service) {
    const metadataRows = await loadSnapshotPhotoMetadataBatch(service, visiblePackageRows);
    for (let index = 0; index < visiblePackageRows.length; index += 1) {
      const reportPackage = visiblePackageRows[index];
      const metadata = metadataRows[index];
      if (metadata) snapshotMetadataByPackageId.set(reportPackage.id, metadata);
      reportPackage.captured_by_email = metadata?.capturedByEmail || null;
    }
  }

  timing?.mark("snapshots");
  const shotsById = new Map();
  const shotsBySession = new Map();
  for (const rawShot of [...packageSessionShots, ...observationShots]) {
    const reportPackage = packageBySession.get(rawShot.session_id);
    const snapshotMetadata = reportPackage
      ? snapshotMetadataByPackageId.get(reportPackage.id)
      : null;
    const row = enrichPhotoRowWithSnapshotMetadata(rawShot, snapshotMetadata);
    if (!row.property_id && reportPackage?.property_id) {
      row.property_id = reportPackage.property_id;
    }
    if (!canSeeCurrentProperty(row.org_id, row.property_id)) continue;
    if (!originalPathIsExpected(row)) continue;
    shotsById.set(row.id, row);
    const rows = shotsBySession.get(row.session_id) || [];
    rows.push(row);
    shotsBySession.set(row.session_id, rows);
  }

  const orgIds = unique([
    ...visiblePackageRows.map((row) => row.org_id),
    ...visibleObservations.map((row) => row.org_id),
    ...Array.from(shotsById.values()).map((row) => row.org_id),
  ]);
  const [{ data: orgRows }, { data: sessionRows }] =
    await Promise.all([
      orgIds.length
        ? queryClient.from("orgs").select("id,name").in("id", orgIds).is("deleted_at", null)
        : { data: [] },
      sessionIds.length
        ? queryClient
            .from("sessions")
            .select("id,org_id,property_id,title,started_at,completed_at")
            .in("id", sessionIds)
            .is("deleted_at", null)
        : { data: [] },
    ]);
  if (service) {
    await mergeOptionalColumns(service, "sessions", sessionRows || [], OPTIONAL_AUDIT_COLUMNS);
  }

  timing?.mark("orgs_sessions_audit");
  const profileEmailById = await loadProfileEmailMap(
    service,
    actorIdsFromVisibleAttributionRows([
      ...punchListActivity,
      ...Array.from(snapshotMetadataByPackageId.values())
        .map((metadata) => ({ created_by: metadata.firstPhotoActorId })),
      ...visiblePackageRows.map((row) => ({ created_by: reportPackageActorId(row) })),
      ...(sessionRows || []).map((row) => ({ created_by: reportSessionActorId(row) })),
    ])
  );
  const attributedPunchListActivity = punchListActivity.map((row) => ({
    ...row,
    actorEmail: auditSafeAttribution(() => activityActorEmail(row, profileEmailById)) || SYSTEM_ACTOR_LABEL,
  }));
  const rawSessionById = new Map((sessionRows || []).map((row) => [row.id, row]));
  const rawReportAttribution = visiblePackageRows.map((reportPackage) =>
    capturedByEmailForReportPackage({
      packageRow: reportPackage,
      sessionRow: rawSessionById.get(reportPackage.session_id) || null,
      snapshotMetadata: snapshotMetadataByPackageId.get(reportPackage.id) || null,
      profileEmailById,
    })
  );
  const activeProfileEmails = service
    ? await loadActiveAttributionEmails(service, [
        ...rawReportAttribution,
        ...Array.from(shotsById.values()).flatMap((shot) => [
          shot.captured_by_email, shot.uploaded_by_email, shot.actor_email,
        ]),
      ])
    : null;
  if (activeProfileEmails) {
    for (const shot of shotsById.values()) {
      for (const field of ["captured_by_email", "uploaded_by_email", "actor_email"]) {
        const email = normalizeAuditEmail(shot[field]);
        if (email && !activeProfileEmails.has(email)) shot[field] = "Deleted user";
      }
    }
  }
  for (const reportPackage of visiblePackageRows) {
    const snapshotMetadata = snapshotMetadataByPackageId.get(reportPackage.id) || null;
    reportPackage.captured_by_email = capturedByEmailForReportPackage({
      packageRow: reportPackage,
      sessionRow: rawSessionById.get(reportPackage.session_id) || null,
      snapshotMetadata,
      profileEmailById,
      activeProfileEmails,
    });
  }

  timing?.mark("profiles");
  const orgById = new Map((orgRows || []).map((row) => [row.id, toOrg(row)]));
  const propertyById = new Map((propertyRows || []).map((row) => [row.id, toProperty(row)]));
  const sessionById = new Map((sessionRows || []).map((row) => [row.id, toSession(row)]));
  const [noteWriterOrgIds, workflowEditorOrgIds] = await Promise.all([
    noteWriterOrgIdSet(auth, orgIds),
    workflowEditorOrgIdSet(auth, orgIds),
  ]);
  timing?.mark("permissions");
  const adminAllowed = isApprovedAdminEmail(auth.user?.email);
  const canAddNoteForProperty = (orgId, propertyId) =>
    adminAllowed ||
    noteWriterOrgIds.has(orgId) ||
    portalAccessCanUseRole(portalAccess, PUNCH_LIST_WORK_ROLES, orgId, propertyId);
  const canEditWorkflowForProperty = (orgId, propertyId) =>
    adminAllowed ||
    workflowEditorOrgIds.has(orgId) ||
    portalAccessCanUseRole(portalAccess, PUNCH_LIST_WORK_ROLES, orgId, propertyId);
  const canReviewCompletionForProperty = (orgId, propertyId) =>
    adminAllowed ||
    portalAccessCanReviewCompletion(portalAccess, orgId, propertyId);
  const latestUpdateByObservationId = new Map();
  for (const update of observationUpdates) {
    if (!latestUpdateByObservationId.has(update.observation_id)) {
      latestUpdateByObservationId.set(update.observation_id, update);
    }
  }
  const activityByObservationId = new Map();
  const rawActivityByObservationId = new Map();
  const workflowActivityByObservationId = new Map();
  const completionPreviewUrlByActivityId = new Map();
  for (const activityRow of attributedPunchListActivity) {
    const rows = rawActivityByObservationId.get(activityRow.observation_id) || [];
    rows.push(activityRow);
    rawActivityByObservationId.set(activityRow.observation_id, rows);
  }
  const completionActivities = attributedPunchListActivity.filter(
    (activityRow) => activityRow.activity_type === "completion_submitted"
  );
  const completionPreviewUrls = await mapWithConcurrency(completionActivities, 4, (activityRow) =>
    signedCompletionPhotoUrl(service, activityRow)
  );
  timing?.mark("completion_previews");
  for (let index = 0; index < completionActivities.length; index += 1) {
    const previewUrl = completionPreviewUrls[index];
    if (previewUrl) completionPreviewUrlByActivityId.set(completionActivities[index].id, previewUrl);
  }
  for (const activityRow of attributedPunchListActivity) {
    const workflowField = WORKFLOW_ACTIVITY_FIELD_BY_TYPE[activityRow.activity_type];
    if (workflowField) {
      const rows = workflowActivityByObservationId.get(activityRow.observation_id) || [];
      rows.push(activityRow);
      workflowActivityByObservationId.set(activityRow.observation_id, rows);
    }
    if (
      activityRow.activity_type !== "note_added" &&
      activityRow.activity_type !== FIELD_RESOLUTION_ACTIVITY_TYPE &&
      !COMPLETION_ACTIVITY_TYPES.has(activityRow.activity_type) &&
      !workflowField
    ) {
      continue;
    }
    const ownNoteWriterNote =
      activityRow.activity_type === "note_added" &&
      canAddNoteForProperty(activityRow.org_id, activityRow.property_id) &&
      activityRow.created_by === auth.user.id;
    const publicRow = publicActivityRow(activityRow, {
      canEdit: activityRow.activity_type === "note_added" && (adminAllowed || ownNoteWriterNote),
      canDelete: activityRow.activity_type === "note_added" && (adminAllowed || ownNoteWriterNote),
      attachmentPreviewUrl: completionPreviewUrlByActivityId.get(activityRow.id) || null,
    });
    if (!publicRow) continue;
    if (activityRow.activity_type === "note_added" && !publicRow.note) continue;
    const rows = activityByObservationId.get(activityRow.observation_id) || [];
    rows.push(publicRow);
    activityByObservationId.set(activityRow.observation_id, rows);
  }

  const previewCache = new Map();
  let prefetchedPreviewByShotId = new Map();
  async function previewForShot(shot) {
    if (!shot) return null;
    if (previewCache.has(shot.id)) return previewCache.get(shot.id);
    if (previewCache.size >= maxPreviewUrls) return null;
    const prefetched = prefetchedPreviewByShotId.get(shot.id);
    const result = prefetched
      ? await prefetched
      : { value: await signedPreviewUrlForPhoto(service, shot) };
    if (Object.prototype.hasOwnProperty.call(result, "error")) throw result.error;
    previewCache.set(shot.id, result.value);
    return result.value;
  }

  const candidateShots = [];
  for (const reportPackage of visiblePackageRows) {
    const sessionShots = shotsBySession.get(reportPackage.session_id) || [];
    candidateShots.push(...sortPhotoRowsBySnapshot(sessionShots));
  }
  const candidateOrderByShotId = new Map();
  candidateShots.forEach((shot, index) => {
    const shotId = keyValue(shot.id);
    if (shotId && !candidateOrderByShotId.has(shotId)) {
      candidateOrderByShotId.set(shotId, index);
    }
  });
  const latestFlaggedShotByIssueId = new Map();
  const latestFlaggedShotByLocationKey = new Map();
  const historyShotsByIssueId = new Map();
  const historyShotsByLocationKey = new Map();
  for (const shot of candidateShots) {
    if (!isFlaggedShot(shot)) continue;
    const issueId = keyValue(shot.issue_id);
    const locationKey = locationKeyFromShot(shot);
    if (issueId && !latestFlaggedShotByIssueId.has(issueId)) {
      latestFlaggedShotByIssueId.set(issueId, shot);
    }
    if (locationKey && !latestFlaggedShotByLocationKey.has(locationKey)) {
      latestFlaggedShotByLocationKey.set(locationKey, shot);
    }
    addHistoryShot(historyShotsByIssueId, issueId, shot);
    addHistoryShot(historyShotsByLocationKey, locationKey, shot);
  }

  if (service && !includeCoverPhoto) {
    const prefetchShots = [];
    const prefetchedIds = new Set();
    const addPrefetchShot = (shot) => {
      if (!shot?.id || prefetchedIds.has(shot.id) || prefetchShots.length >= maxPreviewUrls) return;
      prefetchedIds.add(shot.id);
      prefetchShots.push(shot);
    };
    for (const observation of visibleObservations) {
      const observationShot = observation.shot_id ? shotsById.get(observation.shot_id) : null;
      const shot =
        latestFlaggedShotForObservation(
          observation,
          observationShot,
          latestFlaggedShotByIssueId,
          latestFlaggedShotByLocationKey
        ) || observationShot;
      addPrefetchShot(shot);
      if (shot) {
        const historyCandidates = rankedHistoryCandidates({
          shot,
          historyShotsByIssueId,
          historyShotsByLocationKey,
          candidateOrderByShotId,
        });
        addPrefetchShot(historyCandidates.find((candidate) => !isResolvedShot(candidate)) || historyCandidates[0]);
      }
      if (prefetchShots.length >= maxPreviewUrls) break;
    }
    if (visibleObservations.length === 0) {
      for (const shot of candidateShots) {
        if (prefetchShots.length >= maxPreviewUrls) break;
        if (isFlaggedShot(shot)) addPrefetchShot(shot);
      }
    }
    prefetchedPreviewByShotId = prefetchPhotoPreviewUrls(service, prefetchShots);
  }

  const coverPhoto = includeCoverPhoto
    ? await publicCoverPhoto({
        candidateShots,
        packageBySession,
        orgById,
        propertyById,
        sessionById,
        previewForShot,
      })
    : null;

  const rows = [];
  const dedupKeys = new Set();
  for (const observation of visibleObservations) {
    const rawActivityRows = activityRowsForObservation(rawActivityByObservationId, observation.id);
    const operationalState = operationalStateFromActivity(rawActivityRows);
    const completionState = completionStateFromActivity(rawActivityRows);
    const completionPhotos = completionPhotosFromSubmissions(
      completionState?.submissions || [],
      completionPreviewUrlByActivityId,
      completionState?.status === "resolved" ? "Resolved" : "Pending Review"
    );
    const completionPhoto = completionState?.submission
      ? completionPhotos[0] || null
      : null;
    const observationShot = observation.shot_id ? shotsById.get(observation.shot_id) : null;
    const shot =
      latestFlaggedShotForObservation(
        observation,
        observationShot,
        latestFlaggedShotByIssueId,
        latestFlaggedShotByLocationKey
      ) || observationShot;
    const reportPackage = packageBySession.get(shot?.session_id || observation.session_id) || null;
    const statusOverride = latestStatusOverride({
      operationalState,
      shot,
      reportPackage,
    });
    const completionPhotoIsPrimary = Boolean(
      completionPhoto &&
        statusOverride === operationalState?.status &&
        operationalState?.source === "completion" &&
        ["pending_review", "resolved"].includes(operationalState.status) &&
        operationalState.groupId &&
        completionState?.groupId === operationalState.groupId
    );
    const row = publicObservationRow({
      observation,
      update: latestUpdateByObservationId.get(observation.id) || null,
      activity: activityRowsForObservation(activityByObservationId, observation.id),
      canAddNote: canAddNoteForProperty(observation.org_id, observation.property_id),
      canEditWorkflow: canEditWorkflowForProperty(observation.org_id, observation.property_id),
      canReviewCompletion: canReviewCompletionForProperty(observation.org_id, observation.property_id),
      workflowState: workflowStateFromActivity(
        activityRowsForObservation(workflowActivityByObservationId, observation.id)
      ),
      statusOverride,
      operationalState,
      completionState,
      completionPhoto,
      completionPhotos,
      completionPhotoIsPrimary,
      workflowActivityRows: activityRowsForObservation(workflowActivityByObservationId, observation.id),
      shot,
      org: orgById.get(observation.org_id) || null,
      property: propertyById.get(observation.property_id || shot?.property_id) || null,
      session: sessionById.get(shot?.session_id || observation.session_id) || null,
      reportPackage,
      previewUrl: await previewForShot(shot),
    });
    if (forNotes) {
      row.observationReason = compactText(observation.title) || compactText(observation.detail);
      if (row.status === "resolved") {
        row.resolvedAt = operationalState?.status === "resolved"
          ? operationalState.activity?.created_at || observation.resolved_at
          : observation.resolved_at;
      }
      addDedupKeys(dedupKeys, row);
      rows.push(row);
      continue;
    }
    const historyPhoto = await publicHistoryPhotoForRow({
      row,
      shot,
      historyShotsByIssueId,
      historyShotsByLocationKey,
      candidateOrderByShotId,
      packageBySession,
      sessionById,
      previewForShot,
    });
    if (historyPhoto) {
      row.photoHistory = { prior: historyPhoto };
    }
    const completionHistoryPhotos = rawActivityRows
      .filter((activityRow) => activityRow.activity_type === "completion_submitted")
      .filter(
        (activityRow) =>
          completionSubmissionGroupId(activityRow) !== completionState?.groupId ||
          !completionPhotoIsPrimary
      )
      .filter((activityRow) =>
        rawActivityRows.some(
          (reviewRow) =>
            reviewRow.activity_type === "completion_approved" &&
            completionReviewGroupId(reviewRow) === completionSubmissionGroupId(activityRow)
        )
      )
      .map((activityRow) =>
        completionPhotoFromActivity(
          activityRow,
          completionPreviewUrlByActivityId.get(activityRow.id) || null,
          "Previous completion"
        )
      )
      .filter(Boolean);
    if (completionHistoryPhotos.length > 0) {
      row.photoHistory = {
        ...(row.photoHistory || {}),
        photos: completionHistoryPhotos,
      };
    }
    addDedupKeys(dedupKeys, row);
    rows.push(row);
  }

  for (const shot of candidateShots) {
    const isFlagged = isFlaggedShot(shot);
    if (!isFlagged) continue;
    const candidate = {
      shotId: shot.id,
      issueId: shot.issue_id,
      locationKey: locationKeyFromShot(shot),
    };
    const duplicate =
      (candidate.shotId && dedupKeys.has(`shot:${keyValue(candidate.shotId)}`)) ||
      (candidate.issueId && dedupKeys.has(`issue:${keyValue(candidate.issueId)}`)) ||
      ((!complete || !candidate.issueId) && candidate.locationKey && dedupKeys.has(`loc:${candidate.locationKey}`));
    if (duplicate) continue;

    const reportPackage = packageBySession.get(shot.session_id) || null;
    const row = publicShotRow({
      shot,
      org: orgById.get(shot.org_id) || null,
      property: propertyById.get(shot.property_id || reportPackage?.property_id) || null,
      session: sessionById.get(shot.session_id) || null,
      reportPackage,
      previewUrl: await previewForShot(shot),
      canAddNote: canAddNoteForProperty(shot.org_id, shot.property_id || reportPackage?.property_id),
      canEditWorkflow: canEditWorkflowForProperty(shot.org_id, shot.property_id || reportPackage?.property_id),
      canReviewCompletion: canReviewCompletionForProperty(
        shot.org_id,
        shot.property_id || reportPackage?.property_id
      ),
    });
    const historyPhoto = await publicHistoryPhotoForRow({
      row,
      shot,
      historyShotsByIssueId,
      historyShotsByLocationKey,
      candidateOrderByShotId,
      packageBySession,
      sessionById,
      previewForShot,
    });
    if (historyPhoto) {
      row.photoHistory = { prior: historyPhoto };
    }
    addDedupKeys(dedupKeys, row);
    rows.push(row);
    if (!complete && rows.length >= MAX_ROWS) break;
  }

  if (!forNotes && (includeCoverPhoto || complete)) {
    const sourceShots = Array.from(shotsById.values());
    await mapWithConcurrency(rows, 4, async (row) => {
      const sources = selectCompleteReportSources({ status: row.status, issueId: row.issueId, observationId: row.observationId,
        shotId: row.shotId, orgId: row.org?.id, propertyId: row.property?.id, shots: sourceShots,
        activity: attributedPunchListActivity.filter((event) => event.observation_id === row.observationId) });
      row.originalReason = sources.original?.reason || row.reason;
      row.updatedReason = sourceShots.find((shot) => shot.id === row.shotId)?.reason || row.reason;
      if (!complete) return;
      row.reportPair = completeReportPairForPortalRow(row, sources, sourceShots);
      row.originalReason = row.reportPair.original?.reason || row.reason;
    });
  }
  rows.sort(compareFieldReviewOrder);
  const limitedRows = complete ? rows : rows.slice(0, MAX_ROWS);
  timing?.mark("build_rows_and_previews");
  return includeCoverPhoto ? { rows: limitedRows, coverPhoto } : limitedRows;
}

function priorityRank(value) {
  const index = PRIORITY_ORDER.indexOf(normalizedPriority(value));
  return index >= 0 ? index : PRIORITY_ORDER.length;
}

function comparePunchReportRows(left, right) {
  const priorityCompare = priorityRank(left.priority) - priorityRank(right.priority);
  if (priorityCompare !== 0) return priorityCompare;
  return compareFieldReviewOrder(left, right);
}

function formatPdfDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  }).format(date);
}

function formatPdfTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function clockMinutes(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return Number(parts.find((part) => part.type === 'hour').value) * 60 + Number(parts.find((part) => part.type === 'minute').value);
}

function formatPdfDateTime(value) {
  const date = formatPdfDate(value);
  const time = formatPdfTime(value);
  return [date, time].filter(Boolean).join(" ");
}

function formatPdfLongDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const dateText = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
  const timeText = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  return `${dateText} · ${timeText}`;
}

function formatPdfMonthYear(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "long",
    year: "numeric",
  }).format(date);
}

function localDateOnly(value) {
  const text = compactText(value);
  if (!text) return null;
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function todayDateOnlyString() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (type) => parts.find((part) => part.type === type)?.value || "";
  return [value("year"), value("month"), value("day")].join("-");
}

function formatPdfDueDate(value) {
  const date = localDateOnly(value);
  if (!date || Number.isNaN(date.getTime())) return "Not set";
  const formatted = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
  return String(value) < todayDateOnlyString() ? `${formatted} (Overdue)` : formatted;
}

function titleCaseWords(value) {
  return compactText(value)
    ?.replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => {
      if (word.toLowerCase() === "hvac") return "HVAC";
      return `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`;
    })
    .join(" ") || "";
}

function tradeLabelFromOptions(value, tradeOptions) {
  const key = normalizedTrade(value);
  const option = tradeOptions.find((item) => item.key === key || item.id === key);
  return option?.label || option?.name || titleCaseWords(key) || "General";
}

function propertyName(row) {
  return compactText(row?.property?.name) || "Property";
}

function propertyAddress(row) {
  const property = row?.property;
  if (!property) return "";
  const cityState = [property.city, property.state].filter(Boolean).join(", ");
  return [property.addressLine1, property.addressLine2, cityState, property.postalCode].filter(Boolean).join(" ");
}

function locationCode(row) {
  if (!row) return "";
  const angle = row.angleIndex ? `A${row.angleIndex}` : "";
  const line = [row.building, row.elevation, row.detailType, angle]
    .map((value) => compactText(value)?.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" | ")
    .toUpperCase();
  return line || compactText(row.shotKey)?.toUpperCase() || row.shotId?.slice(0, 8).toUpperCase() || "ISSUE";
}

function safeFilenamePart(value) {
  return (compactText(value) || "Punch_List")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "Punch_List";
}

export function punchListReportFilename(rows, complete = false) {
  const first = rows[0] || {};
  const property = propertyName(first);
  return `${safeFilenamePart(property)}_${complete ? "Property_Punchlist" : "Punch_List_Report"}.pdf`;
}

function validatePdfScope(body) {
  const orgId = validateUuid(body.orgId);
  const propertyId =
    body.propertyId && String(body.propertyId).toLowerCase() !== ALL_VALUE
      ? validateUuid(body.propertyId)
      : "";

  if (!orgId) {
    const error = new Error("Valid organization is required.");
    error.statusCode = 400;
    throw error;
  }
  if (body.propertyId && String(body.propertyId).toLowerCase() !== ALL_VALUE && !propertyId) {
    const error = new Error("Valid property is required.");
    error.statusCode = 400;
    throw error;
  }
  return { orgId, propertyId };
}

export function validateCompletePdfStatuses(value) {
  if (value == null) return ["active", "pending_review", "resolved"];
  const allowed = new Set(["active", "pending_review", "resolved"]);
  if (!Array.isArray(value) || value.length === 0 || value.length > allowed.size || value.some((status) => !allowed.has(status))) {
    const error = new Error("Select one or more valid punch list statuses.");
    error.statusCode = 400;
    throw error;
  }
  return [...new Set(value)];
}

function validateSelectedTrades(value, tradeOptions) {
  if (!Array.isArray(value)) {
    const error = new Error("At least one trade is required.");
    error.statusCode = 400;
    throw error;
  }
  const activeTradeKeys = new Set(tradeOptions.map((option) => option.key).filter(Boolean));
  const selected = unique(value.map(normalizedTrade)).filter(Boolean);
  if (selected.length === 0) {
    const error = new Error("At least one trade is required.");
    error.statusCode = 400;
    throw error;
  }
  if (selected.length > activeTradeKeys.size) {
    const error = new Error("Too many trades selected.");
    error.statusCode = 400;
    throw error;
  }
  const invalid = selected.find((trade) => !activeTradeKeys.has(trade));
  if (invalid) {
    const error = new Error("Selected trades must be active punch list trade options.");
    error.statusCode = 400;
    throw error;
  }
  return selected;
}

async function imageBufferFromUrl(url, maxBytes = null) {
  if (!url || typeof fetch !== "function") return null;
  let buffer;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const type = response.headers.get("content-type") || "";
    if (!type.includes("image/jpeg") && !type.includes("image/png")) return null;
    buffer = Buffer.from(await response.arrayBuffer());
  } catch {
    return null;
  }
  return maxBytes ? compactCompleteReportPhoto(buffer, maxBytes) : buffer;
}

function collectPdf(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}

function scoutLogoPath() {
  if (fs.existsSync(SCOUT_ONLY_LOGO_PATH)) return SCOUT_ONLY_LOGO_PATH;
  const error = new Error(`Required Scout logo asset missing. Looked in: ${SCOUT_ONLY_LOGO_PATH}`);
  error.statusCode = 500;
  throw error;
}

function drawReportLogo(doc, x, y, width, height) {
  doc.image(doc._orgReportLogo || scoutLogoPath(), x, y, {
    fit: [width, height], align: "center", valign: "center",
  });
}

function drawSecondaryReportLogo(doc) {
  drawReportLogo(doc, 221, doc._orgReportLogo ? 20 : 22, 170, doc._orgReportLogo ? 48 : 34);
}

function footerPropertyLine(row) {
  return [propertyName(row), propertyAddress(row)].map((value) => singleLine(value)).filter(Boolean).join(" · ");
}

function tradePageTitle(tradeLabel) {
  const label = singleLine(tradeLabel, "General");
  return `${label} Trade Items`;
}

function addReportPage(doc, pageTitle = PDF_REPORT_TITLE, footerRow = null) {
  doc.addPage({ size: "LETTER", margin: 42 });
  drawSecondaryReportLogo(doc);
  doc
    .font("Helvetica-Bold")
    .fontSize(11)
    .fillColor(SCOUT_NAVY)
    .text(pageTitle, 18, 18, { width: 220, height: 16 });
  doc
    .font("Helvetica")
    .fontSize(9)
    .fillColor("#111827")
    .text(footerPropertyLine(footerRow) || "Unknown property", 64, doc._orgReportLogo ? 734 : 748, { width: 380, height: 12 });
}

export function issuePhotoFitRect(doc, imageBuffer, x, y, width, height) {
  if (imageBuffer) {
    try {
      const image = doc.openImage(imageBuffer);
      // PDFKit rotates EXIF-oriented JPEGs when drawing them. Fit the displayed
      // dimensions so portrait photos are not stretched into landscape boxes.
      const quarterTurn = image.orientation >= 5 && image.orientation <= 8;
      const displayedSize = quarterTurn
        ? { width: image.height, height: image.width }
        : { width: image.width, height: image.height };
      const fitted = aspectFitBox(displayedSize, { x, y, width, height });
      return {
        ...fitted,
        hasImage: true,
        isLandscape: displayedSize.width >= displayedSize.height,
      };
    } catch {
      return { x, y, width, height, hasImage: false, isLandscape: false };
    }
  }
  return { x, y, width, height, hasImage: false, isLandscape: false };
}

function drawIssuePhoto(doc, imageBuffer, x, y, width, height, options = {}) {
  const radius = options.radius ?? 0;
  const borderColor = options.borderColor || "#d8dee8";
  const backgroundColor = options.backgroundColor || "#f1f5f9";
  const { x: drawX, y: drawY, width: drawWidth, height: drawHeight } = issuePhotoFitRect(
    doc,
    imageBuffer,
    x,
    y,
    width,
    height
  );

  doc.save();
  if (imageBuffer) {
    try {
      if (radius > 0) {
        doc.roundedRect(drawX, drawY, drawWidth, drawHeight, radius).clip();
      } else {
        doc.rect(drawX, drawY, drawWidth, drawHeight).clip();
      }
      doc.image(imageBuffer, drawX, drawY, { width: drawWidth, height: drawHeight });
    } catch {
      doc.rect(x, y, width, height).fill(backgroundColor);
      doc
        .font("Helvetica")
        .fontSize(10)
        .fillColor("#64748b")
        .text("Photo unavailable", x, y + height / 2 - 6, { width, align: "center" });
    }
  } else {
    doc.rect(x, y, width, height).fill(backgroundColor);
    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor("#64748b")
      .text("Photo unavailable", x, y + height / 2 - 6, { width, align: "center" });
  }
  doc.restore();
  doc.lineWidth(options.borderWidth ?? 1).strokeColor(borderColor);
  if (radius > 0) {
    doc.roundedRect(drawX, drawY, drawWidth, drawHeight, radius).stroke();
  } else {
    doc.rect(drawX, drawY, drawWidth, drawHeight).stroke();
  }
}

function aspectFitBox(imageSize, container) {
  const imageWidth = Number(imageSize?.width);
  const imageHeight = Number(imageSize?.height);
  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    container.width <= 0 ||
    container.height <= 0
  ) {
    return container;
  }

  const scale = Math.min(container.width / imageWidth, container.height / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return {
    x: container.x + (container.width - width) / 2,
    y: container.y + (container.height - height) / 2,
    width,
    height,
  };
}

function singleLine(value, fallback = "") {
  return (compactText(value) || fallback).replace(/\s+/g, " ").trim();
}

function truncatedLine(value, maxLength = 130) {
  const text = singleLine(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trim()}...`;
}

function truncateTextForLines(doc, value, { width, maxLines, font = "Helvetica", fontSize = 8 }) {
  const text = singleLine(value);
  if (!text) return "";
  doc.font(font).fontSize(fontSize);
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (doc.widthOfString(candidate) <= width) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (lines.length >= maxLines) break;
  }
  if (lines.length < maxLines && current) lines.push(current);
  const consumed = lines.join(" ").split(/\s+/).filter(Boolean).length;
  if (consumed < words.length && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 0 && doc.widthOfString(`${last}...`) > width) {
      last = last.slice(0, -1).trim();
    }
    lines[lines.length - 1] = `${last || lines[lines.length - 1].slice(0, 1)}...`;
  }
  return lines.slice(0, maxLines).join("\n");
}

function noteSummary(row) {
  const notes = (Array.isArray(row.activity) ? row.activity : [])
    .filter((activity) => activity?.activityType === "note_added" && compactText(activity.note))
    .slice(0, 2)
    .map((note) => {
      const date = formatPdfDateTime(note.createdAt) || "Recent";
      return `${date}: ${singleLine(note.note)}`;
    });
  return notes.join("  |  ");
}

function priorityBorderColor(priority) {
  return PRIORITY_BORDER_COLORS[normalizedPriority(priority)] || PRIORITY_BORDER_COLORS.medium;
}

function drawCaptionFlagIcon(doc, x, y, color = '#dc2626') {
  const scale = 0.55;
  doc.save();
  doc.translate(x - 2.6, y - 3.3).scale(scale);
  doc
    .path("M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z")
    .fillColor(color)
    .fill();
  doc.restore();
}

function drawPriorityCaptionLine(doc, row, x, y, width) {
  const priorityKey = normalizedPriority(row.priority);
  const priority = titleCaseWords(priorityKey);
  const title = singleLine(row.title);
  const fallbackReason = title && title.toLowerCase() !== "flagged observation" ? title : "No reason recorded";
  const reason = singleLine(row.reason, fallbackReason);
  const reasonText = row.status === "pending_review"
    ? `Pending Review - ${reason}`
    : reason;
  const dotSize = 7;
  const gap = 5;
  const flagWidth = 9;
  const separator = " · ";

  doc.font("Helvetica").fontSize(10);
  const priorityWidth = doc.widthOfString(priority);
  const separatorWidth = doc.widthOfString(separator);
  const prefixWidth = dotSize + gap + priorityWidth + separatorWidth + flagWidth + gap;
  const reasonLineWidth = Math.min(width, 340) - prefixWidth;
  const reasonLines = truncateTextForLines(doc, reasonText, {
    width: reasonLineWidth,
    maxLines: 2,
    font: "Helvetica",
    fontSize: 10,
  }).split("\n").map((line) => truncateTextToWidth(doc, line, reasonLineWidth));
  const totalWidth = prefixWidth + doc.widthOfString(reasonLines[0]);
  let currentX = x + Math.max(0, (width - totalWidth) / 2);

  doc.circle(currentX + dotSize / 2, y + 3.8, dotSize / 2).fillColor(priorityBorderColor(priorityKey)).fill();
  currentX += dotSize + gap;
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor("#111827")
    .text(priority, currentX, y, { width: priorityWidth + 1, height: 14, lineBreak: false });
  currentX += priorityWidth;
  doc.text(separator, currentX, y, { width: separatorWidth + 1, height: 14, lineBreak: false });
  currentX += separatorWidth;
  if (row.status === 'resolved') drawCompleteCheckIcon(doc, currentX, y, reportStatusColor(row.status));
  else if (row.status === 'pending_review') drawPendingReviewIcon(doc, currentX, y, reportStatusColor(row.status));
  else drawCaptionFlagIcon(doc, currentX, y, reportStatusColor(row.status));
  currentX += flagWidth + gap;
  doc.font("Helvetica").fontSize(10).fillColor(reportStatusColor(row.status));
  reasonLines.forEach((line, index) => {
    const lineX = index === 0 ? currentX : x + Math.max(0, (width - doc.widthOfString(line)) / 2);
    doc.text(line, lineX, y + index * 14, { width: width - (lineX - x), height: 14, lineBreak: false });
  });
  return reasonLines.length;
}

function drawSidebarItem(doc, label, value, x, y, width, options = {}) {
  const fontSize = options.fontSize || 9.5;
  doc
    .font("Helvetica-Bold")
    .fontSize(fontSize)
    .fillColor("#000000")
    .text(label || "", x, y, { width, height: 11, lineBreak: false });
  doc
    .font(options.font || "Helvetica")
    .fontSize(fontSize)
    .fillColor(options.color || "#111827")
    .text(value || "None", x, y + 12, {
      width,
      height: options.height || 20,
      lineGap: options.lineGap ?? 1,
      ellipsis: true,
    });
}

function drawIssueSidebar(doc, row, tradeLabel, x, y, width, height) {
  const dueDate = formatPdfDueDate(row.dueDate);
  const original = compactText(row.originalReason);
  const updated = compactText(row.updatedReason);
  const activityNotes = noteSummary(row);
  const noteEntries = [
    ...(original ? [`Original issue: ${original}`] : []),
    ...(updated && updated !== original ? [`Updated note: ${updated}`] : []),
    ...(activityNotes ? [activityNotes] : []),
  ];
  if (noteEntries.length === 0) noteEntries.push("No notes recorded.");
  let remainingNoteLines = 7;
  const notes = noteEntries.flatMap((entry, index) => {
    const reservedLines = noteEntries.length - index - 1;
    const maxLines = Math.max(1, remainingNoteLines - reservedLines);
    const lines = truncateTextForLines(doc, entry, {
      width,
      maxLines,
      font: "Helvetica",
      fontSize: 9.5,
    }).split("\n");
    remainingNoteLines -= lines.length;
    return lines;
  }).join("\n");

  doc.save();
  doc
    .lineWidth(0.5)
    .strokeColor("#cbd5e1")
    .moveTo(x - 6, y + 4)
    .lineTo(x - 6, y + height - 4)
    .stroke();
  doc.restore();

  drawSidebarItem(doc, row.pdfStatusGroup ? "Status / Trade" : "Trade", row.pdfStatusGroup ? `${row.status === "pending_review" ? "Pending Review" : row.pdfStatusGroup} / ${tradeLabel}` : tradeLabel, x, y + 4, width, { height: 32 });
  drawSidebarItem(doc, "Due Date", dueDate, x, y + 52, width, { height: 36 });
  drawSidebarItem(doc, "Notes", notes, x, y + 101, width, {
    height: 118,
    lineGap: 1.15,
  });
}

function reportTradeGroups(rows) {
  const rowsByTrade = new Map();
  for (const row of rows) {
    const tradeKey = normalizedTrade(row.trade);
    const key = row.pdfStatusGroup ? `${row.pdfStatusGroup}|${tradeKey}` : tradeKey;
    const group = rowsByTrade.get(key) || [];
    group.push(row);
    rowsByTrade.set(key, group);
  }
  return Array.from(rowsByTrade.values()).map((tradeRows) => ({ tradeKey: normalizedTrade(tradeRows[0].trade), statusGroup: tradeRows[0].pdfStatusGroup, rows: tradeRows }));
}

function indexEntryText(row) {
  const monthYear = formatPdfMonthYear(row?.capturedAt || (!row?.pdfStatusGroup ? row?.updatedAt : null));
  const status = row.pdfStatusGroup || (row.status === "pending_review" ? "Pending Review" : "");
  return [status, locationCode(row), monthYear].filter(Boolean).join(" | ");
}

function truncateTextToWidth(doc, value, width) {
  const text = singleLine(value);
  if (!text) return "";
  if (doc.widthOfString(text) <= width) return text;
  let truncated = text;
  while (truncated.length > 1 && doc.widthOfString(`${truncated}...`) > width) {
    truncated = truncated.slice(0, -1).trim();
  }
  return `${truncated || text.slice(0, 1)}...`;
}

function indexEntriesForGroups(tradeGroups, indexPageCount) {
  const entries = [];
  let issuePageNumber = 2 + indexPageCount;
  for (const group of tradeGroups) {
    for (let index = 0; index < group.rows.length; index += 2) {
      const pageRows = group.rows.slice(index, index + 2);
      pageRows.forEach((row) => entries.push({ row, pageNumber: issuePageNumber }));
      issuePageNumber += 1;
    }
  }
  return entries;
}

function drawIndexPage(doc, entries, pageIndex = 0) {
  doc.addPage({ size: "LETTER", margin: 42 });
  drawSecondaryReportLogo(doc);
  doc
    .font("Helvetica-Bold")
    .fontSize(23)
    .fillColor("#000000")
    .text("Documentation Index", 40, 86, { width: 532, height: 28, lineBreak: false });
  doc
    .font("Helvetica-Bold")
    .fontSize(10.5)
    .fillColor("#000000")
    .text(pageIndex === 0 ? "Flagged Items" : "Flagged Items Continued", 40, 118, {
      width: 532,
      height: 12,
      lineBreak: false,
    });

  let y = 143;
  const textX = 49;
  const textWidth = 454;
  entries.forEach((entry) => {
    if (entry.row.status === 'resolved') drawCompleteCheckIcon(doc, 39, y, reportStatusColor(entry.row.status));
    else if (entry.row.status === 'pending_review') drawPendingReviewIcon(doc, 40, y, reportStatusColor(entry.row.status));
    else drawIndexFlagIcon(doc, 40, y, reportStatusColor(entry.row.status));
    doc.font("Helvetica").fontSize(9.5).fillColor("#000000");
    const label = truncateTextToWidth(doc, indexEntryText(entry.row), textWidth);
    doc.text(label, textX, y, { width: textWidth, height: 11, lineBreak: false });
    doc.text(String(entry.pageNumber), 516, y, { width: 56, height: 11, align: "right", lineBreak: false });
    y += 15;
  });
}

function drawIndexPages(doc, tradeGroups) {
  const rowCount = tradeGroups.reduce((total, group) => total + group.rows.length, 0);
  const indexPageCount = Math.max(1, Math.ceil(rowCount / INDEX_ENTRIES_PER_PAGE));
  const entries = indexEntriesForGroups(tradeGroups, indexPageCount);
  for (let index = 0; index < indexPageCount; index += 1) {
    drawIndexPage(
      doc,
      entries.slice(index * INDEX_ENTRIES_PER_PAGE, (index + 1) * INDEX_ENTRIES_PER_PAGE),
      index
    );
  }
}

function issuePageSidebarX(doc, rows, imageBuffers) {
  const landscapeRightEdges = rows
    .map((row) =>
      issuePhotoFitRect(
        doc,
        imageBuffers.get(row.id),
        ISSUE_PHOTO_SLOT_X,
        0,
        ISSUE_PHOTO_SLOT_WIDTH,
        ISSUE_PHOTO_SLOT_HEIGHT
      )
    )
    .filter((rect) => rect.hasImage && rect.isLandscape)
    .map((rect) => rect.x + rect.width);
  const referenceRight =
    landscapeRightEdges.length > 0
      ? Math.max(...landscapeRightEdges)
      : ISSUE_PHOTO_SLOT_X + ISSUE_PHOTO_SLOT_WIDTH;
  return Math.min(450, referenceRight + ISSUE_SIDEBAR_TEXT_GAP);
}

function drawIssueBlock(
  doc,
  row,
  tradeLabel,
  imageBuffer,
  y,
  sidebarX = ISSUE_PHOTO_SLOT_X + ISSUE_PHOTO_SLOT_WIDTH + ISSUE_SIDEBAR_TEXT_GAP
) {
  const sidebarWidth = Math.max(120, ISSUE_PAGE_RIGHT - sidebarX);
  const photoCaptionGap = 8;
  const captionY = y + ISSUE_PHOTO_SLOT_HEIGHT + photoCaptionGap;
  drawIssuePhoto(doc, imageBuffer, ISSUE_PHOTO_SLOT_X, y, ISSUE_PHOTO_SLOT_WIDTH, ISSUE_PHOTO_SLOT_HEIGHT, {
    radius: 12,
    borderColor: row.status === "pending_review" ? reportStatusColor(row.status) : priorityBorderColor(row.priority),
    borderWidth: 2,
    backgroundColor: "#f2f2f2",
  });
  drawIssueSidebar(doc, row, tradeLabel, sidebarX, y, sidebarWidth, ISSUE_PHOTO_SLOT_HEIGHT);

  doc
    .font("Helvetica-Bold")
    .fontSize(11)
    .fillColor("#111827")
    .text(locationCode(row), ISSUE_PHOTO_SLOT_X, captionY, {
      width: ISSUE_PHOTO_SLOT_WIDTH,
      align: "center",
      height: 14,
    });
  const captionLines = drawPriorityCaptionLine(doc, row, ISSUE_PHOTO_SLOT_X, captionY + 14, ISSUE_PHOTO_SLOT_WIDTH);
  doc
    .font("Helvetica")
    .fontSize(9.5)
    .fillColor("#111827")
    .text(formatPdfLongDateTime(row.capturedAt || (!row.pdfStatusGroup ? row.updatedAt : null)) || "Unknown", ISSUE_PHOTO_SLOT_X, captionY + 29 + (captionLines - 1) * 14, {
      width: ISSUE_PHOTO_SLOT_WIDTH,
      align: "center",
      height: 14,
    });
}

function coverServiceWindow(rows, coverPhoto) {
  const contextSession = coverPhoto?.session || rows.find((row) => row.session)?.session || null;
  const candidates = contextSession?.startedAt || contextSession?.completedAt
    ? [contextSession.startedAt, contextSession.completedAt]
    : rows.map((row) => row.capturedAt);
  const dates = candidates
    .filter(Boolean)
    .map((value) => ({ raw: value, date: new Date(value) }))
    .filter((entry) => !Number.isNaN(entry.date.getTime()))
    .sort((left, right) => left.date.getTime() - right.date.getTime());
  const first = dates[0] || null;
  const last = dates[dates.length - 1] || null;
  if (!first) return { serviceDate: "", timeWindow: "" };

  const serviceDate = formatPdfDate(first.raw);
  if (!last || first.raw === last.raw) {
    return { serviceDate, timeWindow: formatPdfTime(first.raw) };
  }

  const firstClock = clockMinutes(first.raw);
  const lastClock = clockMinutes(last.raw);
  const firstDate = formatPdfDate(first.raw);
  const lastDate = formatPdfDate(last.raw);
  if (firstDate === lastDate && firstClock != null && lastClock != null && lastClock < firstClock) {
    return { serviceDate, timeWindow: formatPdfTime(first.raw) };
  }
  if (firstDate !== lastDate) {
    return {
      serviceDate,
      timeWindow: `${formatPdfTime(first.raw)} to ${formatPdfDateTime(last.raw)}`,
    };
  }
  return { serviceDate, timeWindow: `${formatPdfTime(first.raw)} to ${formatPdfTime(last.raw)}` };
}

function coverContext(rows, coverPhoto) {
  const first = rows[0] || {};
  return {
    property: coverPhoto?.property || first.property || null,
    org: coverPhoto?.org || first.org || null,
    session: coverPhoto?.session || first.session || null,
    packageId: first.packageId || null,
  };
}

function drawCoverMetadataRow(doc, label, value, y) {
  const lineX = 72;
  const lineWidth = 468;
  const labelText = label || "";
  const valueText = value || "None";
  doc.font("Helvetica-Bold").fontSize(11);
  const labelWidth = doc.widthOfString(labelText);
  doc.font("Helvetica").fontSize(11);
  const valueWidth = valueText ? doc.widthOfString(valueText) : 0;
  const totalWidth = Math.ceil(labelWidth + (valueText ? 4 : 0) + valueWidth);
  const startX = lineX + Math.max(0, (lineWidth - totalWidth) / 2);

  doc
    .font("Helvetica-Bold")
    .fontSize(11)
    .fillColor("#000000")
    .text(labelText, startX, y, { width: labelWidth + 1, height: 16, lineBreak: false });
  if (valueText) {
    doc
      .font("Helvetica")
      .fontSize(11)
      .fillColor("#000000")
      .text(valueText, startX + labelWidth + 4, y, { width: lineX + lineWidth - startX, height: 16, lineBreak: false });
  }
}

function drawCoverCenteredText(doc, value, y, options = {}) {
  doc
    .font(options.bold ? "Helvetica-Bold" : "Helvetica")
    .fontSize(options.fontSize || 11)
    .fillColor(options.color || "#000000")
    .text(value || "", 72, y, {
      width: 468,
      height: options.height || 16,
      align: "center",
      lineBreak: false,
    });
}

function drawCoverStatusLine(doc, rows, selectedStatuses, y) {
  const parts = [
    { status: "active", label: "Open", color: "#dc2626" },
    { status: "pending_review", label: "Pending Review", color: "#6d28d9" },
    { status: "resolved", label: "Resolved", color: "#15803d" },
  ].filter(({ status }) => selectedStatuses.includes(status)).map((part) => ({
    ...part,
    text: `${part.label}: ${rows.filter((row) => row.status === part.status).length}`,
  }));
  doc.font("Helvetica-Bold").fontSize(12);
  const gap = 22;
  const widths = parts.map(({ text }) => doc.widthOfString(text));
  const totalWidth = widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, parts.length - 1);
  let x = 306 - totalWidth / 2;
  parts.forEach((part, index) => {
    doc.fillColor(part.color).text(part.text, x, y, { width: widths[index] + 1, height: 17, lineBreak: false });
    x += widths[index] + gap;
  });
}

function drawCoverPage(doc, rows, coverImageBuffer, coverPhoto, complete = false, selectedStatuses = ["active", "pending_review", "resolved"]) {
  const context = coverContext(rows, coverPhoto);
  const contextRow = { property: context.property, org: context.org, session: context.session };
  const { serviceDate, timeWindow } = coverServiceWindow(rows, coverPhoto);

  doc.addPage({ size: "LETTER", margin: 42 });
  drawReportLogo(doc, 72, 80, 468, 80);

  drawIssuePhoto(doc, coverImageBuffer, 126, 178, 360, 182, {
    radius: 12,
    borderColor: "#d3dae5",
    borderWidth: 0.5,
    backgroundColor: "#ffffff",
  });
  doc
    .font("Helvetica-Bold")
    .fontSize(20)
    .fillColor("#000000")
    .text(complete ? "Property Punchlist" : PDF_REPORT_TITLE, 72, 386, { width: 468, align: "center", height: 28 });

  if (complete) drawCoverStatusLine(doc, rows, selectedStatuses, 424);
  let y = complete ? 460 : 440;
  const photoDates = rows.flatMap((row) => row.reportPair ? [row.reportPair.original?.capturedAt, row.reportPair.current?.capturedAt, row.reportPair.completion?.capturedAt, row.reportPair.latestObservation?.capturedAt] : [row.capturedAt])
    .filter((value) => value && Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(a) - Date.parse(b));
  const coverRows = [
    ["Property Name:", propertyName(contextRow)],
    ["Property Address:", propertyAddress(contextRow)],
    ...(complete ? [["Photo Date Range:", [formatPdfDate(photoDates[0]), formatPdfDate(photoDates.at(-1))].filter(Boolean).join(" to ") || "Unknown"]] : [["Date of Service:", serviceDate], ["Time Window:", timeWindow]]),
    ["Organization:", context.org?.name || ""],
    ...(!complete ? [["Open Issues:", String(rows.filter((row) => row.status !== "resolved").length)]] : []),
    ["Report Reference ID:", context.packageId],
    ["Report Date:", formatPdfDate(new Date())],
  ];
  for (const [label, value] of coverRows) {
    drawCoverMetadataRow(doc, label, value, y);
    y += 18;
  }

  y += 12;
  drawCoverCenteredText(doc, "Prepared by:", y, { bold: true, fontSize: 11 });
  drawCoverCenteredText(doc, context.org?.name || "Organization not specified", y + 26, { fontSize: 11 });
  drawCoverCenteredText(doc, "Clear, time-stamped visual documentation of observable property conditions.", y + 46, {
    fontSize: 11,
  });
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor("#475569")
    .text(PUNCHLIST_COORDINATION_NOTE, 94, y + 70, { width: 424, height: 42, align: "center", lineGap: 2 });
}

export function completeReportPagePlans(doc, rows) {
  return rows.map((row) => {
    const lines = completeReportNoteRecords(row).flatMap((record) => [
      ...wrapReportText(doc, [record.label, record.createdAt ? formatPdfLongDateTime(record.createdAt) : '', record.actorEmail].filter(Boolean).join(' | '), 500, 9)
        .map((text) => ({ text, kind: 'meta' })),
      ...wrapReportText(doc, record.note, 500, 10).map((text) => ({ text, kind: 'body' })),
      { text: '', kind: 'space' },
    ]);
    const pages = [];
    let offset = 0;
    do {
      const capacity = pages.length ? 46 : 9;
      let end = Math.min(lines.length, offset + capacity);
      // Keep a note's metadata with at least its first body line.
      if (end < lines.length) {
        while (end > offset && lines[end - 1].kind === 'meta') end--;
      }
      if (end === offset) end = Math.min(lines.length, offset + capacity);
      pages.push(lines.slice(offset, end));
      offset = end;
    } while (offset < lines.length);
    return { row, pages };
  });
}

function completeStatus(row) {
  if (row.status === 'resolved') return { label: 'Resolved', ink: reportStatusColor(row.status), background: '#f0fdf4' };
  if (row.status === 'pending_review') return { label: 'Pending Review', ink: reportStatusColor(row.status), background: '#f5f3ff' };
  return { label: 'Open', ink: reportStatusColor(row.status), background: '#fef2f2' };
}

function drawCompleteItemHeader(doc, row, tradeOptions, continued = false) {
  addReportPage(doc, 'Property Punchlist', row);
  doc.font('Helvetica').fontSize(9).fillColor('#475569')
    .text([propertyName(row), propertyAddress(row)].filter(Boolean).join(' | '), 42, 74, { width: 528, height: 14, align: 'center', ellipsis: true });
  doc.font('Helvetica-Bold').fontSize(11).fillColor(SCOUT_NAVY)
    .text(`${locationCode(row)}${continued ? ' | Notes continued' : ''}`, 42, 95, { width: 528, height: 17, align: 'center', ellipsis: true });
  const status = completeStatus(row);
  doc.roundedRect(42, 119, 136, 23, 6).fill(status.background);
  if (row.status === 'resolved') drawCompleteCheckIcon(doc, 53, 131, status.ink);
  else if (row.status === 'pending_review') drawPendingReviewIcon(doc, 52, 127, status.ink);
  else drawCaptionFlagIcon(doc, 51, 126, status.ink);
  doc.font('Helvetica-Bold').fontSize(9).fillColor(status.ink).text(status.label.toUpperCase(), 68, 126, { width: 104, height: 12 });
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('TRADE', 193, 117, { width: 215, height: 11 });
  doc.font('Helvetica-Bold').fontSize(11).fillColor(SCOUT_NAVY)
    .text(tradeLabelFromOptions(row.trade, tradeOptions), 193, 130, { width: 215, height: 15, ellipsis: true });
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('PRIORITY', 430, 117, { width: 140, height: 11 });
  doc.circle(435, 136, 4).fill(priorityBorderColor(row.priority));
  doc.font('Helvetica-Bold').fontSize(11).fillColor(SCOUT_NAVY)
    .text(titleCaseWords(row.priority), 447, 130, { width: 123, height: 15, ellipsis: true });
  doc.font('Helvetica').fontSize(7).fillColor('#64748b')
    .text('Photo and note dates shown in Eastern Time.', 42, 712, { width: 528, height: 10, align: 'center' });
}

function drawCompletePhoto(doc, source, buffer, x, placeholder, borderColor) {
  if (buffer) {
    const frame = issuePhotoFitRect(doc, buffer, x, 180, 255, 340);
    drawIssuePhoto(doc, buffer, x, 180, 255, 340, { radius: 10, borderColor, borderWidth: 2.5, backgroundColor: '#ffffff' });
    return frame;
  }
  doc.save();
  doc.roundedRect(x, 180, 255, 340, 10).fill('#f8fafc');
  doc.dash(4, { space: 3 }).roundedRect(x, 180, 255, 340, 10).stroke('#cbd5e1').undash();
  doc.font('Helvetica').fontSize(11).fillColor('#64748b').text(source ? 'Photo unavailable' : placeholder, x + 12, 338, { width: 231, height: 44, align: 'center' });
  doc.restore();
  return { x, y: 180, width: 255, height: 340 };
}

function drawCompletePhotoCaption(doc, row, source, x, original, frame) {
  const latestObservation = !original && source?.kind === 'latest_observation';
  const currentFlagged = !original && source?.kind === 'current_flagged';
  const status = original ? 'active' : row.status;
  const color = reportStatusColor(status);
  const reason = singleLine(source?.reason, original ? singleLine(row.originalReason || row.reason) : '');
  const label = status === 'pending_review' ? 'Pending Review' : latestObservation ? 'Latest photo' : currentFlagged ? 'Current' : status === 'resolved' ? 'Resolved' : 'Open';
  const note = original ? (reason || 'Flagged') : [label, reason].filter(Boolean).join(' - ');
  const noteY = Math.min(528, frame.y + frame.height + 7);
  if (source) {
    const lines = truncateTextForLines(doc, note, { width: 230, maxLines: 2, font: 'Helvetica-Bold', fontSize: 9.5 }).split('\n');
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#111827');
    lines.forEach((line, index) => {
      const textWidth = doc.widthOfString(line);
      const showStatusIcon = index === 0 && (!latestObservation || status === 'pending_review');
      const iconWidth = showStatusIcon ? 13 : 0;
      const startX = x + Math.max(0, (255 - textWidth - iconWidth) / 2);
      if (showStatusIcon) {
        if (status === 'resolved') drawCompleteCheckIcon(doc, startX, noteY, color);
        else if (status === 'pending_review') drawPendingReviewIcon(doc, startX, noteY, color);
        else drawCaptionFlagIcon(doc, startX, noteY, color);
      }
      doc.text(line, startX + iconWidth, noteY + index * 11.5, { width: 255 - (startX - x) - iconWidth, height: 12, lineBreak: false });
    });
  }
  const date = source?.capturedAt ? (source.dateKind || 'Captured') + ': ' + formatPdfLongDateTime(source.capturedAt)
    : original ? 'No photo available' : row.status === 'active' ? 'No completion photo submitted' : 'No photo available';
  doc.font('Helvetica').fontSize(9).fillColor('#64748b')
    .text(date, x, noteY + 26, { width: 255, height: 14, align: 'center', ellipsis: true });
}

function drawCompleteNoteLines(doc, lines, y) {
  for (const line of lines) {
    doc.font('Helvetica').fontSize(line.kind === 'meta' ? 9 : 10).fillColor(line.kind === 'meta' ? '#64748b' : SCOUT_NAVY)
      .text(line.text || ' ', 56, y, { width: 500, height: 12, lineBreak: false });
    y += 12;
  }
}

function drawCompleteItemPages(doc, plan, buffers, tradeOptions) {
  const { row, pages } = plan;
  const pair = row.reportPair || {};
  const rightPhoto = pair.current || pair.completion || pair.latestObservation;
  drawCompleteItemHeader(doc, row, tradeOptions);
  const leftLabel = 'Original flagged photo';
  const rightLabel = pair.current ? 'Current flagged photo' : pair.completion?.kind === 'portal_photo' && row.status === 'resolved'
    ? 'Resolved photo' : row.status === 'resolved' ? 'Approved completion photo'
      : row.status === 'pending_review' ? 'Latest submitted photo' : 'Completion photo';
  for (const [x, label] of [[42, leftLabel], [315, rightLabel]]) {
    doc.font('Helvetica-Bold').fontSize(11).fillColor(SCOUT_NAVY).text(label, x, 155, { width: 255, height: 16, align: 'center' });
  }
  const originalFrame = drawCompletePhoto(doc, pair.original, buffers?.original, 42,
    pair.current ? 'No previous flagged photo' : 'Flagged photo unavailable', reportStatusColor('active'));
  const completionFrame = drawCompletePhoto(doc, rightPhoto, buffers?.completion, 315,
    pair.current ? 'Current flagged photo unavailable' : row.status === 'resolved' ? 'Resolved photo unavailable'
      : row.status === 'pending_review' ? 'Submitted completion photo unavailable' : 'Awaiting completion photo',
    reportStatusColor(row.status));
  drawCompletePhotoCaption(doc, row, pair.original, 42, true, originalFrame);
  drawCompletePhotoCaption(doc, row, rightPhoto, 315, false, completionFrame);
  doc.roundedRect(42, 568, 528, 142, 8).fillAndStroke('#f8fafc', '#e2e8f0');
  doc.font('Helvetica-Bold').fontSize(11).fillColor(SCOUT_NAVY).text('Notes & tracking', 56, 579, { width: 170, height: 14 });
  if (pair.approvedAt && pair.completion) {
    doc.font('Helvetica').fontSize(8).fillColor('#166534').text(`Approved: ${formatPdfLongDateTime(pair.approvedAt)}`, 232, 580, { width: 324, height: 13, align: 'right' });
  }
  drawCompleteNoteLines(doc, pages[0], 598);
  for (const lines of pages.slice(1)) {
    drawCompleteItemHeader(doc, row, tradeOptions, true);
    drawCompleteNoteLines(doc, lines, 156);
  }
}

export async function buildPunchListPdf(rows, tradeOptions, coverPhoto = null, complete = false, orgLogo = null, selectedStatuses = ["active", "pending_review", "resolved"]) {
  const doc = new PDFDocument({ autoFirstPage: false, bufferPages: true, size: "LETTER", margin: 42 });
  doc._orgReportLogo = orgLogo;
  doc.info.Title = complete ? 'Property Punchlist' : PDF_REPORT_TITLE;
  const result = collectPdf(doc);
  const imageBuffers = new Map();
  const pairedBuffers = new Map();
  const imageCache = new Map();
  const maxImageBytes = complete ? completeReportPhotoByteLimit(rows.length) : null;
  const getImage = (url) => {
    if (!url) return Promise.resolve(null);
    if (!imageCache.has(url)) imageCache.set(url, imageBufferFromUrl(url, maxImageBytes));
    return imageCache.get(url);
  };
  const coverImagePromise = getImage(coverPhoto?.previewUrl);
  await mapWithConcurrency(rows, complete ? 2 : 4, async (row) => {
      if (complete) {
        const [original, completion] = await Promise.all([
          getImage(row.reportPair?.original?.preview?.previewUrl),
          getImage((row.reportPair?.current || row.reportPair?.completion || row.reportPair?.latestObservation)?.preview?.previewUrl),
        ]);
        pairedBuffers.set(row.id, { original, completion });
        if (original) imageBuffers.set(row.id, original);
        return;
      }
      const buffer = await getImage(row.preview?.previewUrl);
      if (buffer) imageBuffers.set(row.id, buffer);
  });
  const coverImageBuffer = await coverImagePromise;

  drawCoverPage(doc, rows, coverImageBuffer || imageBuffers.get(rows[0]?.id) || null, coverPhoto, complete, selectedStatuses);
  if (complete) {
    const plans = completeReportPagePlans(doc, rows);
    const indexCount = Math.max(1, Math.ceil(rows.length / INDEX_ENTRIES_PER_PAGE));
    let pageNumber = 2 + indexCount;
    const entries = plans.map((plan) => {
      const entry = { row: plan.row, pageNumber };
      pageNumber += plan.pages.length;
      return entry;
    });
    for (let i = 0; i < indexCount; i++) drawIndexPage(doc, entries.slice(i * INDEX_ENTRIES_PER_PAGE, (i + 1) * INDEX_ENTRIES_PER_PAGE), i);
    for (const plan of plans) drawCompleteItemPages(doc, plan, pairedBuffers.get(plan.row.id), tradeOptions);
  } else {
    const tradeGroups = reportTradeGroups(rows);
    drawIndexPages(doc, tradeGroups);
    const reportSidebarX = issuePageSidebarX(doc, rows, imageBuffers);
    for (const { tradeKey, statusGroup, rows: tradeRows } of tradeGroups) {
      const label = tradeLabelFromOptions(tradeKey, tradeOptions);
      for (let index = 0; index < tradeRows.length; index += 2) {
        const pageRows = tradeRows.slice(index, index + 2);
        addReportPage(doc, statusGroup ? `${statusGroup} Items - ${label}` : tradePageTitle(label), pageRows[0]);
        pageRows.forEach((row, offset) => {
          const blockY = offset === 0 ? 98 : 410;
          drawIssueBlock(doc, row, label, imageBuffers.get(row.id) || null, blockY, reportSidebarX);
        });
      }
    }
  }

  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    if (orgLogo) {
      const attribution = "Generated with";
      doc.font("Helvetica").fontSize(8).fillColor("#475569")
        .text(attribution, 64, 752, { width: 70, height: 12, lineBreak: false });
      doc.image(scoutLogoPath(), 64 + doc.widthOfString(attribution) + 4, 749, { fit: [50, 12] });
    }
    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor("#111827")
      .text(`Page ${index + 1}`, 500, orgLogo ? 734 : 748, { width: 58, height: 12, align: "right", lineBreak: false });
  }

  doc.end();
  return result;
}

export function completePunchListRows(rows, selectedStatuses = ["active", "pending_review", "resolved"]) {
  const included = new Set(selectedStatuses);
  const rank = (row) => row.status === 'resolved' ? 2 : row.status === 'pending_review' ? 1 : 0;
  return rows.filter((row) => included.has(row.status)).map((row) => ({ ...row, pdfStatusGroup: row.status === 'resolved' ? 'Resolved' : row.status === 'pending_review' ? 'Pending Review' : 'Open' }))
    .sort((a, b) => rank(a) - rank(b) ||
      normalizedTrade(a.trade).localeCompare(normalizedTrade(b.trade)) || comparePunchReportRows(a, b));
}

async function handleGeneratePdf(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid JSON body." });
  }

  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const scope = validatePdfScope(body);
    const tradeOptions = await loadTradeOptions();
    const complete = body.scope === "all_items";
    const selectedStatuses = complete ? validateCompletePdfStatuses(body.statuses) : null;
    if (complete && !scope.propertyId) return sendJson(res, 400, { error: "Choose one property for the complete punchlist." });
    const selectedTrades = complete ? tradeOptions.map((option) => option.key) : validateSelectedTrades(body.trades, tradeOptions);
    const selectedTradeSet = new Set(selectedTrades);
    const punchListData = await loadPunchListRows(auth, scope, {
      maxPreviewUrls: complete ? Number.MAX_SAFE_INTEGER : MAX_PDF_PREVIEW_URLS + 1,
      includeCoverPhoto: true,
      complete,
    });
    const { rows, coverPhoto } = punchListData;
    const activeRows = complete ? rows : rows.filter((row) => row.status === "active");
    const openTradeSet = new Set(activeRows.map((row) => normalizedTrade(row.trade)));
    const reportTradeOrder = tradeOptions
      .map((option) => option.key)
      .filter((key) => selectedTradeSet.has(key) && openTradeSet.has(key));

    const reportRows = complete ? completePunchListRows(rows, selectedStatuses) : reportTradeOrder.flatMap((trade) =>
      activeRows
        .filter((row) => normalizedTrade(row.trade) === trade)
        .sort(comparePunchReportRows)
    );

    if (reportRows.length === 0) {
      return sendJson(res, 400, { error: complete ? "No punch list items match the selected statuses for this property." : "No open punch list issues found for the selected trades." });
    }

    let orgLogo = null;
    try {
      orgLogo = await loadReportLogo(createServiceClient(), scope.orgId);
    } catch (error) {
      console.error("Report logo unavailable; using Scout default.", error?.message || error);
    }
    const reportCoverPhoto = complete && selectedStatuses.length < 3 ? null : coverPhoto;
    const pdf = await buildPunchListPdf(reportRows, tradeOptions, reportCoverPhoto, complete, orgLogo, selectedStatuses || undefined);
    const filename = punchListReportFilename(reportRows, complete);
    if (complete) {
      const service = createServiceClient();
      const access = await loadUserPortalPropertyAccess(service, auth.user);
      if (!access.canAccessProperty(scope.orgId, scope.propertyId)) return sendJson(res, 404, { error: "Property not found." });
      const row = { id: randomUUID(), org_id: scope.orgId, property_id: scope.propertyId,
        requested_by: auth.user.id, kind: 'punchlist_all', status: 'generating', filename, locked_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() };
      row.storage_path = tenantPath(row);
      const { error: recordError } = await service.from('on_demand_report_requests').insert(row);
      if (recordError) throw recordError;
      const { error: uploadError } = await service.storage.from(TENANT_BUCKET).upload(row.storage_path, pdf, { contentType: 'application/pdf', upsert: false });
      if (uploadError) {
        await service.from('on_demand_report_requests').update({ status: 'failed', locked_at: null }).eq('id', row.id);
        throw uploadError;
      }
      const { error: readyError } = await service.from('on_demand_report_requests').update({ status: 'ready', locked_at: null }).eq('id', row.id);
      if (readyError) throw readyError;
      const { data, error } = await service.storage.from(TENANT_BUCKET).createSignedUrl(row.storage_path, 300, { download: filename });
      if (error) throw error;
      return sendJson(res, 200, { downloadUrl: data.signedUrl, filename });
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.status(200).send(pdf);
  } catch (error) {
    return sendJson(res, error.statusCode || 500, {
      error: error.message || "Unable to generate punch list PDF.",
    });
  }
}

async function handleFilters(req, res, timing) {
  try {
    const auth = await authenticateRequest(req);
    timing.mark("auth");
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const service = createServiceClient();
    const [portalAccess, { data: allOrgRows, error: orgError }, { data: allPropertyRows, error: propertyError }, tradeOptions, tradeOptionEditable] = await Promise.all([
      loadUserPortalPropertyAccess(service, auth.user),
      loadOrgFilterRows(service),
      service.from("properties")
        .select("id,org_id,name,address_line1,address_line2,city,state,postal_code")
        .is("deleted_at", null)
        .order("name", { ascending: true }),
      loadTradeOptions(),
      canAddTradeOption(auth),
    ]);
    timing.mark("access_and_filter_sources");
    if (orgError || propertyError) throw orgError || propertyError;
    const orgRows = (allOrgRows || []).filter((row) =>
      portalAccess.orgWideOrgIds === null ||
      portalAccess.orgWideOrgIds.has(row.id) ||
      portalAccess.rows.some((access) => access.org_id === row.id)
    );
    const visibleOrgIds = new Set(orgRows.map((row) => row.id));
    const propertyRows = (allPropertyRows || []).filter((row) =>
      visibleOrgIds.has(row.org_id) && portalAccess.canAccessProperty(row.org_id, row.id)
    );
    return sendJson(res, 200, {
      orgs: (orgRows || []).map(toOrg),
      properties: (propertyRows || []).map(toProperty),
      tradeOptions,
      permissions: {
        canAddTradeOption: Boolean(tradeOptionEditable),
      },
    });
  } catch {
    return sendJson(res, 500, { error: "Unable to load punch list filters." });
  }
}


export function isGuidedNotePhoto(shot, includeHistory = false) {
  // Older Android captures did not always set is_guided.
  return !shot.deleted_at && !shot.hidden_from_gallery && !shot.is_flagged && !shot.issue_id &&
    (shot.is_guided || !compactText(shot.reason)) &&
    !["active", "resolved", "pending_review", "resolution_required"].includes(shot.issue_status?.toLowerCase()) &&
    !["resolved_capture", "follow_up_capture", "reference", "reclassified"].includes(shot.capture_kind?.toLowerCase()) &&
    (!shot.lifecycle_state || shot.lifecycle_state === "active" ||
      (includeHistory && shot.lifecycle_state === "superseded")) &&
    shot.upload_state === "uploaded" && shot.storage_bucket === ORIGINALS_BUCKET && originalPathIsExpected(shot);
}

// Photos are already scoped to one property and ready reports. Match by issue
// identity, never by a similar location that might have an unrelated problem.
function latestIssueReasons(photos) {
  const byIssue = new Map();
  const byShot = new Map();
  const time = (value) => Date.parse(value) || 0;
  const compare = (a, b) =>
    time(a.captured_at || a.created_at) - time(b.captured_at || b.created_at) ||
    time(a.created_at) - time(b.created_at);
  for (const shot of photos) {
    // A field resolution is a fresh photo with its own reason, even while
    // pending review. Portal review comments live in activity, not shots.
    if (!compactText(shot.reason) || shot.deleted_at || shot.hidden_from_gallery ||
        (shot.lifecycle_state && shot.lifecycle_state !== "active") ||
        !isFlaggedShot(shot) || shot.capture_kind === "reference") continue;
    byShot.set(shot.id, shot);
    const key = keyValue(shot.issue_id);
    if (!key) continue;
    const previous = byIssue.get(key);
    if (!previous || compare(shot, previous) > 0 ||
        (compare(shot, previous) === 0 && shot.id > previous.id)) byIssue.set(key, shot);
  }
  return (row) => {
    const current = byShot.get(row.shotId);
    const latest = byIssue.get(keyValue(row.issueId || row.observationId));
    const source = current && (!latest || compare(current, latest) >= 0) ? current : latest;
    return compactText(source?.reason) || row.observationReason || null;
  };
}

// Only a later ready session retires a resolution. A portal approval can
// happen after the field visit, and a reissued report is still the same visit.
function pastResolutions(issues, packages) {
  const sessions = latestPackageBySession(packages);
  const byPackage = new Map(packages.map((pkg) => [pkg.id, pkg.session_id]));
  let latest = 0;
  for (const report of sessions.values()) {
    latest = Math.max(latest, Date.parse(packageTimestamp(report)) || 0);
  }
  const retired = new Set();
  for (const row of issues) {
    if (row.status !== "resolved") continue;
    const report = sessions.get(byPackage.get(row.packageId));
    const through = Math.max(
      Date.parse(packageTimestamp(report)) || 0,
      Date.parse(row.capturedAt) || 0,
      Date.parse(row.resolvedAt) || 0,
    );
    if (through && latest > through) retired.add(row.id);
  }
  return retired;
}

export function photoNoteRows(issues, photos, notes, { userId, admin, canAdd, packages = [] }) {
  const byPhoto = new Map();
  for (const note of notes) {
    if (note.deleted_at) continue;
    const list = byPhoto.get(note.shot_id) || [];
    list.push({
      id: note.id, note: note.note, createdAt: note.created_at,
      fromValue: note.from_value, createdBy: note.created_by,
      canEdit: admin || (canAdd && note.created_by === userId),
    });
    byPhoto.set(note.shot_id, list);
  }
  const guided = photos.filter((shot) => isGuidedNotePhoto(shot, true)).map((shot) => ({
    id: `guided:${shot.id}`, kind: "Guided", status: "regular", shotId: shot.id,
    building: shot.building, elevation: shot.elevation, detailType: shot.detail_type,
    angleIndex: shot.angle_index, capturedAt: shot.captured_at || shot.created_at,
    canAddNote: canAdd, notes: byPhoto.get(shot.id) || [],
  }));
  const reasonFor = latestIssueReasons(photos);
  const issueRows = issues.filter((row) => ["active", "pending_review", "resolved"].includes(row.status))
    .map((row) => ({
      id: row.id, kind: "Active Issue", status: row.status, shotId: row.shotId,
      flagReason: reasonFor(row),
      observationId: row.observationId, packageId: row.packageId,
      building: row.building, elevation: row.elevation, detailType: row.detailType,
      angleIndex: row.angleIndex, capturedAt: row.capturedAt, canAddNote: row.canAddNote,
      reviewPhoto: row.status !== "active" ? row.preview?.previewUrl : null,
      notes: row.activity.filter((item) => item.note &&
        (item.activityType === "note_added" || COMPLETION_ACTIVITY_TYPES.has(item.activityType))),
    }));
  // Retire after grouping so an old photo cannot resurface in its place.
  // A later capture still inherits the entire note history.
  const retired = pastResolutions(issues, packages);
  return latestDetailRows([...guided, ...issueRows], photos).filter((row) => !retired.has(row.id));
}

async function sendNotesReport(req, res, { service, auth, orgId, propertyId, property, rows, photoFor, coverShot }) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "Invalid report request." });
  }
  if (!Array.isArray(body?.keys) || !body.keys.length) {
    return sendJson(res, 400, { error: "No photos match these filters." });
  }
  const selected = filteredReportRows(rows, body.keys);
  if (!selected) return sendJson(res, 409, {
    error: "Photos or notes have changed. Refresh Notes before generating the report.",
  });

  const sources = new Map(rows.map((row) => [row.id, row]));
  const limit = completeReportPhotoByteLimit(Math.ceil(selected.length / 2));
  const [org, logo] = await Promise.all([
    service.from("orgs").select("name").eq("id", orgId).is("deleted_at", null).maybeSingle(),
    loadReportLogo(service, orgId).catch(() => null),
  ]);
  if (org.error || !org.data) return sendJson(res, 404, { error: "Organization unavailable." });
  await mapWithConcurrency(selected, 3, async (item) => {
    const url = await photoFor(sources.get(item.id));
    item.image = await imageBufferFromUrl(url, limit);
  });
  if (selected.some((row) => !row.image)) {
    return sendJson(res, 409, { error: "A photo is unavailable. Refresh Notes or narrow your photo filters." });
  }
  const coverRow = coverShot && selected.find((item) => item.shotId === coverShot.id && !sources.get(item.id).reviewPhoto);
  const coverImage = coverRow?.image || (coverShot &&
    await imageBufferFromUrl(await signedPreviewUrlForPhoto(service, coverShot), limit));
  const context = { property: toProperty(property) };
  const pdf = await buildNotesReport({
    coverImage, coverCapturedAt: coverShot?.captured_at || coverShot?.created_at,
    coverStatus: coverRow?.status || (coverShot?.is_flagged ? statusFromLatestShot(coverShot) : null),
    rows: selected, name: truncatedLine(propertyName(context)), address: truncatedLine(propertyAddress(context)),
    orgName: truncatedLine(org.data.name), logo, scoutLogo: scoutLogoPath(),
  });
  if (pdf.length > 4_300_000) return sendJson(res, 413, { error: "This PDF is too large. Narrow the photo filters and try again." });
  const access = await loadUserPortalPropertyAccess(service, auth.user);
  if (!access.canAccessProperty(orgId, propertyId)) return sendJson(res, 403, { error: "Property unavailable." });
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${safeFilenamePart(propertyName(context))}_Property_Report_with_Notes.pdf"`);
  return res.status(200).send(pdf);
}

async function handlePhotoNotes(req, res) {
  const report = getQueryValue(req, "mode") === "notes-report";
  if (report && req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
  if (!["GET", "POST", "PATCH"].includes(req.method)) return sendJson(res, 405, { error: "Method not allowed." });
  const orgId = validateUuid(scopeId(req, "orgId"));
  const propertyId = validateUuid(scopeId(req, "propertyId"));
  if (!orgId || !propertyId) return sendJson(res, 400, { error: "Choose a property." });
  const scope = { orgId, propertyId };
  try {
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });
    const service = createServiceClient();
    const access = await loadUserPortalPropertyAccess(service, auth.user);
    if (!access.canAccessProperty(orgId, propertyId)) return sendJson(res, 403, { error: "Property unavailable." });
    const { data: property, error } = await service.from("properties")
      .select(report ? "id,org_id,name,address_line1,address_line2,city,state,postal_code" : "id")
      .eq("org_id", orgId).eq("id", propertyId).is("deleted_at", null).maybeSingle();
    if (error) throw error;
    if (!property) return sendJson(res, 404, { error: "Property unavailable." });
    const admin = isApprovedAdminEmail(auth.user.email);
    const canAdd = admin || portalAccessCanUseRole(access, PUNCH_LIST_WORK_ROLES, orgId, propertyId);
    const userId = auth.user.id;
    const scoped = (table, columns) => applyScope(service.from(table).select(columns), scope).is("deleted_at", null);
    const shots = () => scoped("shots", shotSelect() + ",is_guided,capture_kind,lifecycle_state,hidden_from_gallery,supersedes_shot_id");
    const reports = () => scoped("report_packages", "id,session_id,session_completed_at,completed_at").eq("status", "ready");
    const notes = () => scoped("guided_photo_notes", "id,shot_id,note,created_by,created_at,from_value");
    if (!report && req.method !== "GET") {
      if (!canAdd) return sendJson(res, 403, { error: "Note access required." });
      let body, note;
      try {
        body = await readJsonBody(req);
        note = validateNoteText(body.note);
      } catch { return sendJson(res, 400, { error: "Enter a note of 1–1,000 characters." }); }
      const shotId = validateUuid(body.shotId);
      if (!shotId) return sendJson(res, 400, { error: "Choose a photo." });
      const [shot] = await allRows(shots().eq("id", shotId));
      if (!shot || !isGuidedNotePhoto(shot, req.method === "PATCH") || !(await allRows(reports().eq("session_id", shot.session_id))).length) {
        return sendJson(res, 404, { error: "Photo unavailable." });
      }
      if (req.method === "POST") {
        await ensureUserProfile(service, auth.user, userId);
        const result = await service.from("guided_photo_notes").insert({
          shot_id: shotId, org_id: orgId, property_id: propertyId, created_by: userId, note,
        });
        if (result.error) throw result.error;
      } else {
        const id = validateUuid(body.noteId);
        if (!id || typeof body.previous !== "string") return sendJson(res, 400, { error: "Choose a note." });
        let update = service.from("guided_photo_notes").update({ note })
          .eq("id", id).eq("shot_id", shotId).eq("org_id", orgId).eq("property_id", propertyId)
          .eq("note", body.previous).is("deleted_at", null);
        if (!admin) update = update.eq("created_by", userId);
        const result = await update.select("id").maybeSingle();
        if (result.error) throw result.error;
        if (!result.data) return sendJson(res, 409, { error: "Note changed or unavailable. Refresh before editing." });
      }
      return sendJson(res, 200, { saved: true });
    }

    const [issues, photos, packages, annotations] = await Promise.all([
      loadPunchListRows(auth, scope, { complete: true, maxPreviewUrls: 0, forNotes: true }),
      allRows(shots().eq("upload_state", "uploaded")),
      allRows(reports()),
      allRows(notes().order("created_at", { ascending: false })),
    ]);
    const ready = new Set(packages.map((pkg) => pkg.session_id));
    const byId = new Map(photos.map((shot) => [shot.id, shot]));
    const kind = getQueryValue(req, "kind");
    const onlyNotes = getQueryValue(req, "annotated") === "1";
    const details = photoNoteRows(issues, photos.filter((shot) => ready.has(shot.session_id)), annotations,
      { userId, admin, canAdd, packages });
    const rows = filterPhotoNotes(details, {
      status: getQueryValue(req, "status"), kind, onlyNotes,
      elevation: getQueryValue(req, "elevation"), detail: getQueryValue(req, "detail"),
    });
    const photoFor = (row) => {
      const shot = byId.get(row.shotId);
      return row.reviewPhoto ||
        (shot && !shot.hidden_from_gallery ? signedPreviewUrlForPhoto(service, shot) : null);
    };
    if (report) {
      return await sendNotesReport(req, res, {
        service, auth, orgId, propertyId, property, rows, photoFor,
        coverShot: notesCoverShot(photos, packages),
      });
    }
    const offset = Math.max(0, Number.parseInt(getQueryValue(req, "offset"), 10) || 0);
    const visibleRows = rows.slice(offset, offset + 24);
    // Resolve only the authors of visible notes. Punch List usually supplies its own attribution.
    const missingAuthors = visibleRows.flatMap((row) => row.notes)
      .filter((note) => note.createdBy && !normalizeAuditEmail(note.actorEmail));
    const emails = await loadProfileEmailMap(service, missingAuthors.map((note) => note.createdBy));
    for (const row of visibleRows) {
      for (const note of row.notes) {
        const ownEmail = note.createdBy === userId ? normalizeAuditEmail(auth.user.email) : "";
        note.actorEmail = note.createdBy === null ? "Deleted user" :
          ownEmail || normalizeAuditEmail(note.actorEmail) || emails.get(note.createdBy) || "Author unavailable";
      }
    }
    const page = await mapWithConcurrency(visibleRows, 5, async (row) => ({
      ...row, photo: await photoFor(row), reportKey: reportRowKey(row),
    }));
    return sendJson(res, 200, { rows: page, total: rows.length, options: photoNoteOptions(details) });
  } catch {
    if (report) return sendJson(res, 500, { error: "Unable to create the report. Please try again." });
    return sendJson(res, 500, { error: req.method === "GET" ? "Unable to load photo notes." : "Unable to save the note." });
  }
}

export default async function handler(req, res) {
  if (!methodAllowed(req, res, ["GET", "POST", "PATCH", "DELETE", "OPTIONS"])) return;

  if (["notes", "notes-report"].includes(getQueryValue(req, "mode"))) return handlePhotoNotes(req, res);
  if (req.method === "GET" && getQueryValue(req, "mode") === "map-summary") {
    res.setHeader("Cache-Control", "private, no-store");
    const auth = await authenticateRequest(req);
    if (auth.error) return sendJson(res, 401, { error: auth.error });
    if (!canViewMapPreview(auth.user.email)) return sendJson(res, 403, { error: "Map preview access is restricted." });
    const orgId = validateUuid(scopeId(req, "orgId"));
    if (!orgId) return sendJson(res, 400, { error: "Valid organization ID is required." });
    try {
      const rows = await loadPunchListRows(auth, { orgId, propertyId: "" }, {
        complete: true, maxPreviewUrls: 0, forNotes: true,
      });
      return sendJson(res, 200, { rows: mapIssueSummaryRows(rows) });
    } catch (error) {
      console.error("Map issue summary failed", error);
      return sendJson(res, 500, { error: "Unable to load map issue summary." });
    }
  }
  if (req.method === "POST") {
    if (getQueryValue(req, "mode") === "pdf") {
      return handleGeneratePdf(req, res);
    }
    if (getQueryValue(req, "mode") === "trade-options") {
      return handleAddTradeOption(req, res);
    }
    if (getQueryValue(req, "mode") === "completion-upload") {
      return handlePrepareCompletionUpload(req, res);
    }
    if (getQueryValue(req, "mode") === "completion-submit") {
      return handleSubmitCompletion(req, res);
    }
    return handleAddNote(req, res);
  }
  if (req.method === "PATCH") {
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: "Invalid JSON body." });
    }
    if (getQueryValue(req, "mode") === "completion-review") {
      return handleReviewCompletion(req, res, body);
    }
    if (body.noteId != null || body.activityId != null) {
      return handleUpdateNote(req, res, body);
    }
    return handleUpdateWorkflowField(req, res, body);
  }
  if (req.method === "DELETE") {
    return handleDeleteNote(req, res);
  }

  const mode = getQueryValue(req, "mode") === "filters" ? "filters" : "rows";
  const timing = startPortalRequestTiming(res, "punch_list", mode);
  if (mode === "filters") {
    return handleFilters(req, res, timing);
  }

  try {
    const auth = await authenticateRequest(req);
    timing.mark("auth");
    if (auth.error) return sendJson(res, 401, { error: auth.error });

    const rows = await loadPunchListRows(auth, {
      orgId: scopeId(req, "orgId"),
      propertyId: scopeId(req, "propertyId"),
    }, { timing });

    return sendJson(res, 200, { rows });
  } catch {
    return sendJson(res, 500, { error: "Unable to load punch list." });
  }
}
