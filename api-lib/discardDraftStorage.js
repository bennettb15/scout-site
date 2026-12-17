const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Validate the entire batch before the first Storage API call. Never accept
// paths from an HTTP request, a phone, or an editable shot metadata field.
function groupByBucket(job) {
  if (![job.session, job.org, job.property, job.token].every(
    (value) => typeof value === "string" && uuid.test(value)
  ) || !Array.isArray(job.objects) || job.objects.length > 200) {
    throw new Error("Invalid draft cleanup claim");
  }
  const root = `orgs/${job.org}/properties/${job.property}/sessions/${job.session}/`;
  const prefixes = new Map([
    ["scoutcapture-originals", `sessions/${job.session}/shots/`],
    ["scoutcapture-deliverables", root + "previews/original-jpg/"],
    ["scoutcapture-session-snapshots", root + "snapshots/draft/"],
  ]);
  const groups = new Map();
  for (const { bucket, path } of job.objects) {
    const prefix = prefixes.get(bucket);
    if (!prefix || typeof path !== "string" || !path.startsWith(prefix) ||
        /[\\%?#\p{Cc}]/u.test(path) ||
        path.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
      throw new Error("Unsafe draft storage path");
    }
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(path);
  }
  return groups;
}

export async function processDiscardedDraft(service, ticket) {
  if (typeof ticket !== "string" || !uuid.test(ticket)) return "invalid";
  const { data: job, error } = await service.rpc("claim_discarded_draft_files", { ticket });
  if (error) throw error;
  if (job === null) return "invalid";
  if (job?.blocked) return "blocked";
  for (const [bucket, paths] of groupByBucket(job)) {
    for (let offset = 0; offset < paths.length; offset += 50) {
      const result = await service.storage.from(bucket).remove(paths.slice(offset, offset + 50));
      if (result.error) throw result.error;
    }
  }
  const verified = await service.rpc("verify_discarded_draft_files", {
    target_session: job.session, claim_token: job.token,
  });
  if (verified.error) throw verified.error;
  return verified.data === true ? "completed" : "pending";
}
