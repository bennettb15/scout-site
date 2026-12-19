import { test } from "node:test";
import assert from "node:assert/strict";
import { recoveries, recoveryPhotos, recoverySummary, recoveryPath, recoveryObject } from "../api-lib/galleryRecovery.js";
import { uniquePropertySessions, selectedGalleryPhotos } from "../src/lib/galleryData.js";

const sid = "12121212-1111-4222-8333-444444444444";
const id = "12121212-1111-4222-8333-555555555555";
const photo = { id, building: "B1", elevation: "N", detailType: "Overview", angleIndex: 3,
  capturedAt: "2026-12-01T12:00:00Z", sha256: "a".repeat(64), latitude: 9.0, isFlagged: true, detailNote: "Loose" };
const row = { session_id:sid, org_id:"org", property_id:"p", manifest:[photo], verified_at:"2026-12-10T12:00:00Z" };

test("Gallery preserves capture order and includes recovered originals in the normal selection", async () => {
  const sessions = uniquePropertySessions([recoverySummary(row),
    { id: "new", property:{id:"p"}, session:{id:"second"}, originalPhotoCount:1, sessionCompletedAt:"2026-12-08T12:00:00Z" }
  ], "p");
  assert.deepEqual(sessions.map(s => s.id), ["new",sid]);
  const service = { storage: { from(bucket) {
    assert.equal(bucket,"scoutcapture-recovered");
    return {createSignedUrls(paths) { return { data: paths.map(path=>({path,signedUrl:"signed"})) }; }};
  } } };
  const photos = await recoveryPhotos(service,row);
  assert.equal(photos[0].capturedAt,photo.capturedAt);
  assert.equal(photos[0].displayName,"B1 N Overview – Angle 3");
  assert.equal(photos[0].previewUrl,"signed");
  assert.equal(photos[0].latitude,undefined);
  assert.deepEqual(selectedGalleryPhotos(sessions,{[sid]:{photos}},{[sid]:[id]}),[{packageId:sid,photoId:id}]);
  assert.throws(()=>recoveryPath(sid,{...photo,id:"../other"}));
});

test("existing and late originals use their own buckets and reject foreign paths", async () => {
  const originalPath = `sessions/${sid}/shots/${id}/photo.jpg`;
  const first = {...photo, originalPath};
  const second = {...photo, id: "12121212-1111-4222-8333-666666666666"};
  const service = {storage:{from(bucket) {
    return {createSignedUrls(paths) {
      return {data:paths.map(path=>({path,signedUrl:bucket + "/" + path}))};
    }};
  }}};
  const photos = await recoveryPhotos(service, {...row, manifest:[first,second]});
  assert.equal(photos[0].previewUrl, "scoutcapture-originals/" + originalPath);
  assert.equal(photos[1].previewUrl, "scoutcapture-recovered/" + recoveryPath(sid,second));
  for (const path of [originalPath.replace(sid,id), originalPath.replace(id,second.id),
    originalPath + "/../bad", originalPath + "/%2fother", originalPath + "?other"]) {
    assert.throws(() => recoveryObject(sid, {...first, originalPath:path}));
  }
});

test("unfinished, cross-organization and cross-property recoveries stay out of Gallery", async () => {
  const query = { select(){ return this; }, eq(){ return this; }, not(){return this;}, order(){return this;},
    data: [row,{...row,verified_at:null},{...row,org_id:"other"},{...row,property_id:"other"}] };
  const items = await recoveries({from:()=>query},{id:"p",org_id:"org"});
  assert.deepEqual(items,[row]);
});
