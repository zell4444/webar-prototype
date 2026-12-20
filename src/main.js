// אב-טיפוס WebAR – מבחן מנוע B (Babylon.js + 3DTilesRendererJS)
// קורא שירות 3D Tiles של ArcGIS (3DTilesServer/tileset.json) ישירות, כולל שכבות Gaussian Splat.
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { DeviceOrientationCamera } from '@babylonjs/core/Cameras/deviceOrientationCamera.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { Observable } from '@babylonjs/core/Misc/observable.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { Vector3, Matrix, Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { WebXRDefaultExperience } from '@babylonjs/core/XR/webXRDefaultExperience.js';
import { WebXRHitTest } from '@babylonjs/core/XR/features/WebXRHitTest.js';
import { WebXRAnchorSystem } from '@babylonjs/core/XR/features/WebXRAnchorSystem.js';
import { WebXRDomOverlay } from '@babylonjs/core/XR/features/WebXRDOMOverlay.js';
import { WebXRState } from '@babylonjs/core/XR/webXRTypes.js';
import { GaussianSplattingMeshBase } from '@babylonjs/core/Meshes/GaussianSplatting/gaussianSplattingMeshBase.js';
import '@babylonjs/core/Meshes/GaussianSplatting/gaussianSplattingMesh.js';
import '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import '@babylonjs/core/Loading/loadingScreen.js';
import '@babylonjs/loaders/glTF/glTFFileLoader.js';
import '@babylonjs/loaders/glTF/2.0/index.js';
import '@babylonjs/loaders/SPLAT/splatFileLoader.js';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import { WebRequest } from '@babylonjs/core/Misc/webRequest.js';
import { FileToolsOptions } from '@babylonjs/core/Misc/fileTools.js';
import * as fflate from 'fflate';
import { Peer } from 'peerjs';
import QRCode from 'qrcode';
import { registeredGLTFExtensions } from '@babylonjs/loaders/glTF/2.0/glTFLoaderExtensionRegistry.js';
import { USDZExportAsync } from '@babylonjs/serializers/USDZ/usdzExporter.js';
const MeshBuilder = { CreateBox, CreateCylinder, CreateTorus };
import { TilesRenderer } from '3d-tiles-renderer/babylonjs';

const $ = id => document.getElementById(id);
const log = (msg, kind = '') => {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString('he-IL')}  ${msg}`;
  if (kind) li.className = kind;
  $('log').prepend(li);
  console.log('[webar]', msg);
};

// ---------- מנוע וסצנה ----------
const canvas = $('c');
const engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true, xrCompatible: true });
const scene = new Scene(engine);
scene.useRightHandedSystem = true;               // נדרש ע"י 3DTilesRendererJS
scene.clearColor = new Color4(0.09, 0.1, 0.11, 1);
const cam = new ArcRotateCamera('cam', -Math.PI / 2, 1.1, 8, Vector3.Zero(), scene);
cam.attachControl(canvas, true);
cam.minZ = 0.05; cam.maxZ = 20000; cam.wheelDeltaPercentage = 0.02; cam.pinchDeltaPercentage = 0.004;
new HemisphericLight('h', new Vector3(0, 1, 0), scene).intensity = 1.1;

// world = שורש התוכן; בזמן AR מזיזים/מסובבים/משנים קנה מידה רק אותו
const world = new TransformNode('world', scene);

// ---------- אובייקט בדיקה (מודל דמה, לא חוקוק) ----------
function buildTestObject() {
  const root = new TransformNode('test', scene);
  root.parent = world;
  const m1 = new StandardMaterial('m1', scene); m1.diffuseColor = new Color3(0.85, 0.55, 0.2);
  const m2 = new StandardMaterial('m2', scene); m2.diffuseColor = new Color3(0.9, 0.9, 0.9);
  const cube = MeshBuilder.CreateBox('cube1m', { size: 1 }, scene);
  cube.material = m1; cube.position.y = 0.5; cube.parent = root;
  const bar = MeshBuilder.CreateBox('bar1m', { width: 1, height: 0.02, depth: 0.05 }, scene);
  bar.material = m2; bar.position.set(0, 0.01, 0.9); bar.parent = root;
  const north = MeshBuilder.CreateCylinder('north', { height: 0.3, diameterTop: 0, diameterBottom: 0.12 }, scene);
  north.material = m2; north.rotation.x = -Math.PI / 2; north.position.set(0, 0.06, -0.9); north.parent = root;
  return root;
}
let testObj = null;

// ---------- מצב ----------
const P = new URLSearchParams(location.search);
const S = { url: P.get('tiles') || '', tiles: null, t0: 0, firstTileMs: null, splats: 0, meshes: 0,
  ext: [], latlon: null, mode: '3D', placed: false, scale: 1, xr: null, sessionStart: 0,
  fpsSamples: [], arFps: [] };

// ---------- ניתוח tileset (אבחון קידוד) ----------
async function inspectTileset(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status} בקריאת tileset.json`);
  const ts = await r.json();
  const cg = ts.extensions?.['3DTILES_content_gltf'] || {};
  S.ext = [...new Set([...(ts.extensionsUsed || []), ...(cg.extensionsUsed || []), ...(cg.extensionsRequired || [])])];
  const crs = ts.extensions?.ESRI_crs;
  $('d-ver').textContent = ts.asset?.version || 'אין מידע';
  $('d-ext').textContent = S.ext.join(', ') || 'אין';
  $('d-crs').textContent = crs ? `wkid ${crs.wkid ?? '?'} / vcs ${crs.vcsWkid ?? '?'}` : 'אין מידע';
  const isSplat = S.ext.some(e => e.startsWith('KHR_gaussian_splatting'));
  $('d-kind').textContent = isSplat ? 'Gaussian Splat (KHR_gaussian_splatting)' : 'Mesh / אחר';
  return ts;
}

// מרכז ה-root ב-ECEF ומעבר למערכת מקומית ENU (X=מזרח, Y=מעלה, -Z=צפון)
function enuFromTileset(ts) {
  const bv = ts.root?.boundingVolume; let c;
  if (bv?.box) c = new Vector3(bv.box[0], bv.box[1], bv.box[2]);
  else if (bv?.sphere) c = new Vector3(bv.sphere[0], bv.sphere[1], bv.sphere[2]);
  else if (bv?.region) {
    const [w, s, e, n, h0, h1] = bv.region; const lon = (w + e) / 2, lat = (s + n) / 2, h = (h0 + h1) / 2;
    const a = 6378137, f = 1 / 298.257223563, e2 = f * (2 - f), N = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    c = new Vector3((N + h) * Math.cos(lat) * Math.cos(lon), (N + h) * Math.cos(lat) * Math.sin(lon), (N * (1 - e2) + h) * Math.sin(lat));
  } else return null;
  if (ts.root.transform && !bv.region) {
    const t = Matrix.FromArray(ts.root.transform); c = Vector3.TransformCoordinates(c, t);
  }
  if (c.length() < 1e6) return { c, local: true };   // tileset מקומי, לא גאוצנטרי
  // קו רוחב גאודטי (Bowring)
  const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f), e2 = f * (2 - f), ep2 = (a * a - b * b) / (b * b);
  const p = Math.hypot(c.x, c.y), th = Math.atan2(c.z * a, p * b);
  const lon = Math.atan2(c.y, c.x);
  const lat = Math.atan2(c.z + ep2 * b * Math.sin(th) ** 3, p - e2 * a * Math.cos(th) ** 3);
  const E = new Vector3(-Math.sin(lon), Math.cos(lon), 0);
  const U = new Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
  const N = Vector3.Cross(U, E);
  // p_local = (p - c) · [E, U, -N]   (Babylon: וקטורי שורה)
  const M = Matrix.FromValues(
    E.x, U.x, -N.x, 0,
    E.y, U.y, -N.y, 0,
    E.z, U.z, -N.z, 0,
    -Vector3.Dot(c, E), -Vector3.Dot(c, U), Vector3.Dot(c, N), 1);
  return { c, M, lat: lat * 180 / Math.PI, lon: lon * 180 / Math.PI };
}

async function loadTiles(url) {
  S.shareSrc = { k: 'tiles', u: url };
  S.t0 = performance.now();
  log(`טוען tileset: ${url}`);
  let ts;
  try { ts = await inspectTileset(url); }
  catch (e) { log(`כשל בקריאת tileset: ${e.message}`, 'bad'); $('d-status').textContent = 'נכשל'; return; }
  const enu = enuFromTileset(ts);
  const tiles = new TilesRenderer(url, scene);
  tiles.errorTarget = Number($('err').value) || 16;
  tiles.group.parent = world;
  if (enu?.M) {
    const s = new Vector3(), q = new Quaternion(), t = new Vector3();
    enu.M.decompose(s, q, t);
    tiles.group.scaling = s; tiles.group.rotationQuaternion = q; tiles.group.position = t;
    S.latlon = [enu.lat, enu.lon];
    $('d-ll').textContent = `${enu.lat.toFixed(6)}, ${enu.lon.toFixed(6)} (WGS84, מחושב ממרכז ה-boundingVolume)`;
  } else if (enu?.local) {
    tiles.group.position = enu.c.scale(-1);
    $('d-ll').textContent = 'tileset במערכת מקומית';
  }
  tiles.addEventListener('load-model', ({ scene: node }) => {
    if (S.firstTileMs == null) {
      S.firstTileMs = performance.now() - S.t0;
      $('d-first').textContent = `${(S.firstTileMs / 1000).toFixed(1)} שנ'`;
      log(`אריח ראשון הוצג אחרי ${(S.firstTileMs / 1000).toFixed(1)} שנ'`, 'ok');
    }
    for (const m of node.getChildMeshes()) {
      if (m instanceof GaussianSplattingMeshBase) { S.splats += m.splatCount || 0; $('d-dec').textContent = 'כן – GaussianSplattingMesh נוצר'; }
      else S.meshes++;
    }
  });
  tiles.addEventListener('load-error', ({ error, url: u }) => log(`שגיאת טעינה: ${error?.message || error} ${u || ''}`, 'bad'));
  tiles.addEventListener('tiles-load-end', () => {
    if (S.splats === 0 && S.meshes > 0) $('d-dec').textContent = 'נטען כ-mesh';
    if (S.splats === 0 && S.meshes === 0) $('d-dec').textContent = 'לא נוצרה גאומטריה – ראה יומן';
  });
  S.tiles = tiles;
  $('d-status').textContent = 'נטען';
  if (testObj) testObj.setEnabled(false);
  // מיקום מצלמה לפי גודל
  const bv = ts.root.boundingVolume; let r = 50;
  if (bv.box) r = Math.max(...[3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => Math.abs(bv.box[i])));
  if (bv.sphere) r = bv.sphere[3];
  cam.radius = r * 2.2; cam.target = Vector3.Zero(); cam.maxZ = r * 50;
}

// ---------- Splat בודד: קובץ מהמחשב או SuperSplat ----------
let splatCont = null;
function clearContent() {
  if (S.tiles) { S.tiles.dispose(); S.tiles = null; }
  if (splatCont) { splatCont.removeAllFromScene(); splatCont.dispose(); splatCont = null; }
  if (testObj) testObj.setEnabled(false);
  Object.assign(S, { firstTileMs: null, splats: 0, meshes: 0, ext: [], fpsSamples: [] });
  ['d-dec', 'd-first', 'd-ll', 'd-ext', 'd-crs', 'd-ver'].forEach(i => $(i).textContent = '—');
}
// מזהה סצנה מקישור SuperSplat: /scene/<id>, /view?id=<id>, /s?id=<id>, או מזהה בלבד
function superSplatId(v) {
  const m = v.match(/superspl\.at\/(?:scene\/|view\?id=|s\?id=)([0-9a-f]{6,})/i) || v.match(/^([0-9a-f]{8})$/i);
  return m ? m[1] : null;
}
const CDN = 'https://d28zzqy0iyovbz.cloudfront.net';
async function resolveSuperSplat(id) {
  // אתר SuperSplat לא מאפשר קריאה מאתר אחר, אבל קבצי הסצנה ב-CDN כן. מחפשים את הגרסה העדכנית.
  const names = ['lod-meta.json', 'meta.json'];
  const tries = [];
  for (let v = 1; v <= 12; v++) for (const n of names) tries.push(`${CDN}/${id}/v${v}/${n}`);
  const ok = await Promise.all(tries.map(u => fetch(u, { method: 'HEAD' }).then(r => r.ok ? u : null).catch(() => null)));
  const found = ok.filter(Boolean);
  if (!found.length) throw new Error('לא נמצאו קבצי סצנה ב-CDN של SuperSplat. אם הסצנה פרטית, הורידו אותה (Download) וטענו כקובץ.');
  const ver = u => Number(u.match(/\/v(\d+)\//)[1]);
  found.sort((a, b) => ver(b) - ver(a) || (a.includes('lod-meta') ? -1 : 1));
  return found[0];
}
async function loadSplat(source, label) {
  clearContent();
  S.url = typeof source === 'string' ? source : `file:${source.name}`;
  S.t0 = performance.now();
  $('src-label').textContent = label; $('d-status').textContent = 'טוען…';
  log(`טוען Splat: ${typeof source === 'string' ? source : source.name}`);
  const ext = (typeof source === 'string' ? source.split('?')[0] : source.name).match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase();
  try {
    splatCont = await LoadAssetContainerAsync(source, scene, { pluginExtension: ext, pluginOptions: { splat: { fflate } } });
  } catch (e) { log(`כשל בטעינת Splat: ${e.message || e}`, 'bad'); $('d-status').textContent = 'נכשל'; return; }
  const root = new TransformNode('splat-root', scene); root.parent = world;
  splatCont.addAllToScene();
  for (const m of splatCont.meshes) if (!m.parent) m.parent = root;
  splatCont.transformNodes.push(root);
  S.firstTileMs = performance.now() - S.t0;
  const gs = splatCont.meshes.filter(m => m instanceof GaussianSplattingMeshBase);
  S.splats = gs.reduce((a, m) => a + (m.splatCount || 0), 0);
  $('d-kind').textContent = /\.(glb|gltf|obj)$/.test(ext || '') ? `מודל תלת-ממדי (${ext})` : `Gaussian Splat (${ext || '?'})`;
  $('d-dec').textContent = gs.length ? 'כן – GaussianSplattingMesh נוצר' : (splatCont.meshes.length ? `מודל mesh (${splatCont.meshes.length} רשתות)` : 'לא נוצרה גאומטריה');
  $('d-first').textContent = `${(S.firstTileMs / 1000).toFixed(1)} שנ'`;
  $('d-ll').textContent = 'ללא גאורפרנס (קובץ מקומי). מיקום ידני ב-AR';
  $('d-status').textContent = 'נטען';
  // מרכוז: מרכז אופקי בראשית, תחתית על הרצפה (לפי תיבות העולם של רשתות ה-splat, אחרי המרת הצירים של הטוען)
  const frame = () => {
    root.position.setAll(0); root.computeWorldMatrix(true);
    let min = new Vector3(Infinity, Infinity, Infinity), max = min.scale(-1);
    for (const m of (gs.length ? gs : splatCont.meshes.filter(m => m.getTotalVertices() > 0))) { m.computeWorldMatrix(true); const bb = m.getBoundingInfo().boundingBox; min = Vector3.Minimize(min, bb.minimumWorld); max = Vector3.Maximize(max, bb.maximumWorld); }
    const ok = v => [v.x, v.y, v.z].every(Number.isFinite);
    if (!ok(min) || !ok(max) || max.subtract(min).length() === 0) return false;
    const c = min.add(max).scale(0.5), size = max.subtract(min).length();
    root.position = new Vector3(-c.x, -min.y, -c.z);
    cam.target = new Vector3(0, (max.y - min.y) / 2, 0); cam.radius = Math.max(size * 1.5, 0.3);
    cam.minZ = cam.radius / 1000; cam.maxZ = cam.radius * 100;
    $('d-ll').textContent = `ללא גאורפרנס. אלכסון התיבה: ${size.toFixed(2)} יחידות (בדרך כלל מטרים)`;
    return true;
  };
  if (!frame()) setTimeout(() => { if (!frame()) log('לא ניתן לחשב גבולות למרכוז', 'bad'); }, 2500);
  else setTimeout(frame, 2500);
  S.splatRoot = root;
  log(`המודל נטען: ${S.splats.toLocaleString('he-IL')} splats אחרי ${(S.firstTileMs / 1000).toFixed(1)} שנ'`, 'ok');
}
$('file').addEventListener('change', e => { const f = e.target.files?.[0]; if (f) { S.shareSrc = { k: 'local' }; S.share = () => f; loadSplat(f, `קובץ מהמחשב: ${f.name}`); } });
$('ss-go').addEventListener('click', async () => {
  const v = $('ss').value.trim(); if (!v) return;
  try {
    let url = v;
    const id = superSplatId(v);
    if (id) { log(`מחפש את סצנת SuperSplat ${id}…`); url = await resolveSuperSplat(id); log(`נמצא: ${url}`, 'ok'); }
    await loadSplat(url, `SuperSplat: ${id || 'קישור ישיר'}`);
    if (/^https:\/\//i.test(v)) S.shareSrc = { k: 'ss', u: v };
  } catch (e) { log(e.message || String(e), 'bad'); }
});
// תיקיית SOG מהמחשב: meta.json + קבצי webp, או תיקיית LOD עם lod-meta.json (הזרמה לפי מרחק)
const LOCAL = 'https://local-sog.invalid/';
let localMap = new Map();
const mapLocal = url => url.startsWith(LOCAL) ? (localMap.get(decodeURIComponent(url.slice(LOCAL.length))) || url) : url;
WebRequest.CustomRequestModifiers.push((_req, url) => url.startsWith(LOCAL) ? mapLocal(url) : undefined);
{ const prev = FileToolsOptions.PreprocessUrl; FileToolsOptions.PreprocessUrl = u => mapLocal(prev(u)); }
$('dir').addEventListener('change', async e => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  const rel = f => (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name;
  const entry = files.filter(f => /(^|\/)lod-meta\.json$/i.test(rel(f))).sort((a, b) => rel(a).length - rel(b).length)[0]
    || files.filter(f => /(^|\/)meta\.json$/i.test(rel(f))).sort((a, b) => rel(a).length - rel(b).length)[0];
  if (!entry) { log('בתיקייה אין lod-meta.json או meta.json של SOG', 'bad'); return; }
  const baseDir = rel(entry).includes('/') ? rel(entry).slice(0, rel(entry).lastIndexOf('/') + 1) : '';
  for (const u of localMap.values()) URL.revokeObjectURL(u);
  localMap = new Map();
  for (const f of files) { const r = rel(f); if (r.startsWith(baseDir)) localMap.set(r.slice(baseDir.length), URL.createObjectURL(f)); }
  const name = rel(entry).slice(baseDir.length);
  if (!/lod-meta/i.test(name)) {
    // SOG לא מוזרם: אורזים את meta.json וקבצי ה-webp ל-.sog אחד בזיכרון (zip) וטוענים כקובץ
    const z = {};
    for (const f of files) { const r = rel(f); if (r.startsWith(baseDir) && !r.slice(baseDir.length).includes('/')) z[r.slice(baseDir.length)] = new Uint8Array(await f.arrayBuffer()); }
    log(`תיקיית SOG: ${Object.keys(z).length} קבצים נארזו ל-.sog`);
    const sog = new File([fflate.zipSync(z, { level: 0 })], 'folder.sog'); S.share = () => sog;
    await loadSplat(sog, 'תיקיית SOG מהמחשב (בלי LOD)');
    return;
  }
  log(`תיקיית SOG: ${localMap.size} קבצים, נקודת כניסה ${name}`);
  S.share = async () => { const z = {}; for (const f of files) { const r = rel(f); if (r.startsWith(baseDir)) z[r.slice(baseDir.length)] = new Uint8Array(await f.arrayBuffer()); } return new File([fflate.zipSync(z, { level: 0 })], 'lod.zip'); };
  await loadSplat(LOCAL + name, `תיקיית SOG מהמחשב (${/lod-meta/i.test(name) ? 'עם LOD' : 'בלי LOD'})`);
});
// ---------- שליחה לנייד: העברה ישירה בין המכשירים (WebRTC דרך PeerJS), בלי אחסון ----------
const CHUNK = 64 * 1024;
const sendUI = (t, cls = '') => { $('send-st').textContent = t; $('send-st').className = 'note ' + cls; };
let sendPeer = null;
$('send').addEventListener('click', async () => {
  if (!S.share) { sendUI('קודם טוענים קובץ או תיקייה מהמחשב', 'bad'); return; }
  const file = await S.share();
  if (sendPeer) sendPeer.destroy();
  const id = 'webar-' + crypto.getRandomValues(new Uint32Array(2)).join('');
  sendPeer = new Peer(id);
  sendUI('מתחבר…');
  sendPeer.on('open', async () => {
    const url = `${location.origin}${location.pathname}#recv-${id}`;
    $('qr').innerHTML = await QRCode.toString(url, { type: 'svg', margin: 1, width: 220 });
    $('qr-url').textContent = url; $('qr-box').hidden = false;
    sendUI(`סרקו בנייד. השאירו את הדף הזה פתוח עד סוף ההעברה (${(file.size / 1048576).toFixed(1)} MB).`);
  });
  sendPeer.on('error', e => sendUI(`שגיאה: ${e.type || e.message}`, 'bad'));
  sendPeer.on('connection', conn => {
    conn.on('open', async () => {
      sendUI('הנייד התחבר. שולח…');
      conn.send({ t: 'meta', name: file.name, size: file.size });
      const dc = conn.dataChannel; dc.bufferedAmountLowThreshold = 1 << 20;
      for (let off = 0; off < file.size; off += CHUNK) {
        if (dc.bufferedAmount > 8 << 20) await new Promise(r => dc.addEventListener('bufferedamountlow', r, { once: true }));
        conn.send(await file.slice(off, off + CHUNK).arrayBuffer());
        if ((off / CHUNK) % 64 === 0) sendUI(`שולח… ${Math.round(off / file.size * 100)}%`);
      }
      conn.send({ t: 'end' });
      sendUI('נשלח. הנייד טוען את המודל.', 'ok'); log(`נשלח לנייד: ${file.name}`, 'ok');
    });
  });
});
async function receive(id) {
  $('src-label').textContent = 'מקבל קובץ מהמחשב…';
  const peer = new Peer();
  peer.on('error', e => log(`העברה נכשלה: ${e.type || e.message}`, 'bad'));
  peer.on('open', () => {
    const conn = peer.connect(id, { reliable: true });
    const parts = []; let meta = null, got = 0, last = 0;
    conn.on('open', () => log('מחובר למחשב, ממתין לקובץ…'));
    conn.on('data', async d => {
      if (d instanceof ArrayBuffer || ArrayBuffer.isView(d)) {
        const b = d instanceof ArrayBuffer ? d : d.buffer; parts.push(b); got += b.byteLength;
        if (meta && got - last > meta.size / 20) { last = got; $('src-label').textContent = `מקבל… ${Math.round(got / meta.size * 100)}%`; }
      } else if (d?.t === 'meta') { meta = d; log(`מקבל ${d.name} (${(d.size / 1048576).toFixed(1)} MB)`); }
      else if (d?.t === 'end') {
        peer.destroy();
        const file = new File(parts, meta.name);
        history.replaceState(null, '', location.pathname);
        if (/\.zip$/i.test(meta.name)) {
          const z = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()));
          for (const u of localMap.values()) URL.revokeObjectURL(u);
          localMap = new Map(Object.entries(z).map(([k, v]) => [k, URL.createObjectURL(new Blob([v]))]));
          await loadSplat(LOCAL + 'lod-meta.json', 'התקבל מהמחשב (LOD)');
        } else await loadSplat(file, `התקבל מהמחשב: ${meta.name}`);
      }
    });
  });
}
$('flip').addEventListener('click', () => { if (S.splatRoot) { S.splatRoot.rotation.z += Math.PI; log('היפוך 180°'); } });

// ---------- מדדים ----------
setInterval(() => {
  const fps = engine.getFps();
  $('m-fps').textContent = fps.toFixed(0); $('x-fps').textContent = fps.toFixed(0);
  if (S.mode === 'AR') S.arFps.push(fps); else S.fpsSamples.push(fps);
  if (S.tiles) {
    const st = S.tiles.stats;
    $('m-tiles').textContent = `${st.visible} גלויים · ${st.downloading} בהורדה · ${st.parsing} בפענוח · ${st.failed} כשלו`;
  }
  if (splatCont) S.splats = splatCont.meshes.reduce((a, m) => a + (m.splatCount || 0), 0);
  $('m-splats').textContent = S.splats ? S.splats.toLocaleString('he-IL') : '—';
  if (S.sessionStart) $('m-sess').textContent = fmtT((performance.now() - S.sessionStart) / 1000);
}, 1000);
const fmtT = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length) : 0;
const minP = a => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.05)] : 0;

function report() {
  return [
    `דו"ח מבחן מנוע B – ${new Date().toLocaleString('he-IL')}`,
    `מכשיר: ${navigator.userAgent}`,
    `WebXR immersive-ar: ${$('d-xr').textContent}`,
    `tileset: ${S.url || 'אובייקט בדיקה'}`,
    `סוג: ${$('d-kind').textContent}; הרחבות: ${S.ext.join(', ') || '—'}`,
    `פענוח: ${$('d-dec').textContent}`,
    `אריח ראשון: ${S.firstTileMs != null ? (S.firstTileMs / 1000).toFixed(1) + ' שנ\'' : '—'}`,
    `splats טעונים (מצטבר): ${S.splats}`,
    `FPS תלת-ממד: ממוצע ${avg(S.fpsSamples).toFixed(0)}, P5 ${minP(S.fpsSamples).toFixed(0)}`,
    `FPS ב-AR: ממוצע ${avg(S.arFps).toFixed(0)}, P5 ${minP(S.arFps).toFixed(0)} (${S.arFps.length} שנ' נדגמו)`,
    `משך סשן AR: ${$('m-sess').textContent}`,
  ].join('\n');
}
$('copy').addEventListener('click', async () => {
  const txt = report(); $('rep').textContent = txt;
  try { await navigator.clipboard.writeText(txt); log('הדו"ח הועתק', 'ok'); } catch { log('ההעתקה נחסמה – הדו"ח מוצג למטה', 'bad'); }
});

// ---------- AR ----------
let hitTest, anchors, lastHit = null, reticle;
async function setupXR() {
  const ok = !!navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
  $('d-xr').textContent = ok ? 'נתמך' : 'לא נתמך';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!ok) {
    $('ar').disabled = true;
    $('ar-note').textContent = ios
      ? 'ב-iPhone אין WebXR AR ב-Safari. מוצגת תצוגת תלת-ממד; ל-AR של אובייקט הבדיקה השתמשו ב-Quick Look.'
      : 'הדפדפן לא תומך ב-WebXR immersive-ar. בדקו ב-Chrome ל-Android עם ARCore, בכתובת HTTPS.';
    if (ios) $('ql').hidden = false;
    if (navigator.mediaDevices?.getUserMedia) { $('lite').hidden = false; $('e8w').hidden = false; }
    return;
  }
  const xr = await WebXRDefaultExperience.CreateAsync(scene, { disableDefaultUI: true, disableTeleportation: true, disableNearInteraction: true, disablePointerSelection: true });
  S.xr = xr;
  const fm = xr.baseExperience.featuresManager;
  hitTest = fm.enableFeature(WebXRHitTest, 'latest', { offsetRay: undefined, entityTypes: ['plane', 'point'] }, true, false);
  anchors = fm.enableFeature(WebXRAnchorSystem, 'latest', { doNotRemoveAnchorsOnSessionEnded: false }, true, false);
  fm.enableFeature(WebXRDomOverlay, 'latest', { element: '#xrui' }, true, false);
  reticle = MeshBuilder.CreateTorus('ret', { diameter: 0.25, thickness: 0.015, tessellation: 40 }, scene);
  const rm = new StandardMaterial('rm', scene); rm.emissiveColor = new Color3(1, 1, 1); rm.disableLighting = true; reticle.material = rm;
  reticle.isVisible = false; reticle.rotationQuaternion = new Quaternion();
  hitTest.onHitTestResultObservable.add(res => {
    if (res.length && !S.placed) {
      lastHit = res[0]; reticle.isVisible = true;
      res[0].transformationMatrix.decompose(undefined, reticle.rotationQuaternion, reticle.position);
      $('place').disabled = false;
    } else if (!S.placed) { reticle.isVisible = false; lastHit = null; $('place').disabled = true; }
  });
  xr.baseExperience.onStateChangedObservable.add(st => {
    if (st === WebXRState.IN_XR) {
      S.mode = 'AR'; S.sessionStart = performance.now(); S.placed = false; world.setEnabled(false);
      scene.clearColor = new Color4(0, 0, 0, 0); $('xrui').hidden = false; log('סשן AR התחיל', 'ok');
      xr.baseExperience.sessionManager.session.addEventListener('select', () => { if (!S.placed && lastHit) place(); });
    }
    if (st === WebXRState.NOT_IN_XR) {
      S.mode = '3D'; scene.clearColor = new Color4(0.09, 0.1, 0.11, 1); $('xrui').hidden = true;
      world.setEnabled(true); world.position.setAll(0); world.rotationQuaternion = null; world.rotation.setAll(0); setScale(1);
      log(`סשן AR הסתיים אחרי ${$('m-sess').textContent}`); S.sessionStart = 0;
    }
  });
}
async function place() {
  if (!lastHit) return;
  world.position.copyFrom(reticle.position);
  // סיבוב: ציר ה"צפון" של התוכן מופנה הרחק מהמצלמה
  const camPos = scene.activeCamera.globalPosition, d = world.position.subtract(camPos);
  world.rotationQuaternion = Quaternion.FromEulerAngles(0, Math.atan2(-d.x, -d.z), 0);
  world.setEnabled(true); reticle.isVisible = false; S.placed = true; $('place').disabled = true;
  try {
    if (anchors) {
      const a = await anchors.addAnchorPointUsingHitTestResultAsync(lastHit);
      log('anchor נוצר', 'ok');
      anchors.onAnchorAddedObservable.addOnce(an => { const p = world.position.clone(), q = world.rotationQuaternion.clone(); an.attachedNode = world; world.position = p; world.rotationQuaternion = q; });
      void a;
    }
  } catch (e) { log(`anchor לא נוצר: ${e.message}`, 'bad'); }
  log(`התוכן הוצב, קנה מידה 1:${Math.round(1 / S.scale)}`);
}
function setScale(s) { S.scale = s; world.scaling.setAll(s); $('scl').textContent = `1:${Math.round(1 / s)}`; }
$('ar').addEventListener('click', async () => {
  try { await S.xr.baseExperience.enterXRAsync('immersive-ar', 'local-floor', undefined, { optionalFeatures: ['hit-test', 'anchors', 'dom-overlay', 'depth-sensing', 'light-estimation'] }); }
  catch (e) { log(`כניסה ל-AR נכשלה: ${e.message}`, 'bad'); }
});
$('place').addEventListener('click', () => L.on ? litePlace() : place());
$('replace').addEventListener('click', () => { if (L.on) { litePlace(); return; } S.placed = false; world.setEnabled(false); log('מיקום מחדש'); });
$('exit').addEventListener('click', () => L.on ? liteStop() : S.xr?.baseExperience.exitXRAsync());
document.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => setScale(1 / Number(b.dataset.s))));
document.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => {
  world.rotationQuaternion = (world.rotationQuaternion || Quaternion.Identity()).multiply(Quaternion.FromEulerAngles(0, Number(b.dataset.r) * Math.PI / 180, 0));
}));
document.querySelectorAll('[data-h]').forEach(b => b.addEventListener('click', () => { world.position.y += Number(b.dataset.h); }));

// ---------- סיור 3DVista: מקישור או מתיקיית סיור מפורסם במחשב ----------
const vistaShow = src => {
  $('vista-frame').src = src; $('vista').hidden = false; $('vista-btn').hidden = false; $('xr-vista').hidden = false; S.vista = src;
  log(`סיור 3DVista נפתח: ${src}`, 'ok');
};
$('vista-close').addEventListener('click', () => { $('vista').hidden = true; });
$('vista-btn').addEventListener('click', () => { if (S.vista) $('vista').hidden = false; });
$('xr-vista').addEventListener('click', () => { if (S.vista) $('vista').hidden = false; });
$('vista-go').addEventListener('click', () => {
  const v = $('vista-url').value.trim();
  if (!/^https:\/\//i.test(v)) { log('נדרש קישור HTTPS לסיור (index.htm)', 'bad'); return; }
  vistaShow(v); S.shareVista = v;
});
const MIME = { htm: 'text/html', html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', xml: 'application/xml', txt: 'text/plain',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', pdf: 'application/pdf', bin: 'application/octet-stream' };
$('vista-dir').addEventListener('change', async e => {
  const files = [...(e.target.files || [])]; if (!files.length) return;
  if (!('serviceWorker' in navigator)) { log('הדפדפן לא תומך ב-Service Worker, אי אפשר להציג סיור מקומי', 'bad'); return; }
  const rel = f => (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name;
  const idx = files.filter(f => /(^|\/)index\.html?$/i.test(rel(f))).sort((a, b) => rel(a).length - rel(b).length)[0];
  if (!idx) { log('בתיקייה אין index.htm. בחרו את תיקיית הסיור המפורסם (Publish)', 'bad'); return; }
  const base = rel(idx).includes('/') ? rel(idx).slice(0, rel(idx).lastIndexOf('/') + 1) : '';
  try {
    await navigator.serviceWorker.register('sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    await caches.delete('vtour-v1');
    const c = await caches.open('vtour-v1');
    const root = new URL('vtour/', location.href).href;
    let n = 0, bytes = 0;
    for (const f of files) {
      const r = rel(f); if (!r.startsWith(base)) continue;
      const ext = r.split('.').pop().toLowerCase();
      await c.put(root + r.slice(base.length).split('/').map(encodeURIComponent).join('/'), new Response(f, { headers: { 'Content-Type': MIME[ext] || 'application/octet-stream' } }));
      n++; bytes += f.size;
      if (n % 200 === 0) $('src-label').textContent = `מייבא סיור… ${n} קבצים`;
    }
    log(`סיור 3DVista יובא: ${n} קבצים, ${(bytes / 1048576).toFixed(0)} MB (נשמר רק בדפדפן הזה)`, 'ok');
    vistaShow(root + rel(idx).slice(base.length));
  } catch (err) { log(`ייבוא הסיור נכשל: ${err.message || err}`, 'bad'); }
});

// ---------- AR קליל (בלי WebXR, למשל iPhone): מצלמה ברקע + חיישני תנועה ----------
// המודל לא נעוץ ברצפה: הוא מסתובב לפי כיוון הטלפון, אבל לא מזהה תזוזה של המשתמש.
const L = { on: false, stream: null, cam: null, dist: 3 };
// מנוע 8th Wall (SLAM בינארי של Niantic Spatial, רישיון XR Engine License Agreement) נטען רק בלחיצה
const XR8_SRC = 'https://cdn.jsdelivr.net/npm/@8thwall/engine-binary@1.0.0/dist/xr.js';
function loadXR8() {
  if (window.XR8) return Promise.resolve(window.XR8);
  window.BABYLON = window.BABYLON || { Matrix, Observable, Quaternion, Vector3, VertexData };
  return new Promise((res, rej) => {
    window.addEventListener('xrloaded', () => res(window.XR8), { once: true });
    const sc = document.createElement('script');
    sc.src = XR8_SRC; sc.async = true; sc.crossOrigin = 'anonymous'; sc.setAttribute('data-preload-chunks', 'slam');
    sc.onerror = () => rej(new Error('טעינת מנוע 8th Wall נכשלה'));
    document.head.appendChild(sc);
    setTimeout(() => window.XR8 ? res(window.XR8) : rej(new Error('מנוע 8th Wall לא נטען תוך 30 שנ\'')), 30000);
  });
}
async function liteStart(kind = 'lite') {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') { log('לא ניתנה הרשאה לחיישני התנועה', 'bad'); return; }
    }
    if (kind === 'lite') L.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  } catch (e) { log(`אין גישה למצלמה או לחיישנים: ${e.message || e}`, 'bad'); return; }
  L.kind = kind;
  if (kind === 'lite') { const v = $('vid'); v.srcObject = L.stream; await v.play().catch(() => {}); }
  document.body.classList.add('lite'); if (kind === '8w') document.body.classList.add('e8w');
  $('xrui').hidden = false; $('place').disabled = false; $('place').textContent = 'הצבה מולי';
  scene.clearColor = new Color4(0, 0, 0, 0);
  if (kind === '8w') {
    $('src-label').textContent = 'טוען מנוע 8th Wall…';
    let XR8;
    try { XR8 = await loadXR8(); } catch (e) { log(e.message, 'bad'); document.body.classList.remove('lite', 'e8w'); $('xrui').hidden = true; return; }
    L.cam = new FreeCamera('e8w', new Vector3(0, 1.6, 0), scene);
    L.cam.minZ = 0.05; L.cam.maxZ = 5000;
    scene.activeCamera = L.cam;
    L.beh = XR8.Babylonjs.xrCameraBehavior({ allowedDevices: XR8.XrConfig.device().ANY }, {});
    L.cam.addBehavior(L.beh);
    $('src-label').textContent = 'AR עם מעקב (8th Wall). זוזו מעט עם הטלפון לכיול.';
    log('8th Wall: SLAM הופעל', 'ok');
  } else {
    L.cam = new DeviceOrientationCamera('lite', new Vector3(0, 1.6, 0), scene);
    L.cam.minZ = 0.05; L.cam.maxZ = 5000; L.cam.fov = 1.0;
    L.cam.attachControl(canvas, true);
    scene.activeCamera = L.cam;
    log('AR קליל התחיל (מצלמה + חיישני תנועה)', 'ok');
  }
  L.on = true; S.mode = 'AR'; S.sessionStart = performance.now(); S.arFps = [];
  engine.resize();
  setTimeout(litePlace, kind === '8w' ? 2500 : 600);
}
function litePlace() {
  if (!L.on) return;
  const f = L.cam.getDirection(Vector3.Forward(scene.useRightHandedSystem)); f.y = 0;
  if (f.length() < 1e-3) f.set(0, 0, -1); f.normalize();
  world.position = new Vector3(f.x * L.dist, 0, f.z * L.dist);
  world.rotationQuaternion = Quaternion.FromEulerAngles(0, Math.atan2(f.x, f.z), 0);
  world.setEnabled(true);
}
function liteStop() {
  L.on = false; L.stream?.getTracks().forEach(t => t.stop()); L.stream = null;
  if (L.beh) { try { L.cam.removeBehavior(L.beh); } catch {} L.beh = null; scene.autoClear = true; }
  document.body.classList.remove('lite', 'e8w'); $('xrui').hidden = true; $('place').textContent = 'הצבה כאן';
  scene.activeCamera = cam; L.cam?.dispose(); L.cam = null;
  scene.clearColor = new Color4(0.09, 0.1, 0.11, 1); S.mode = '3D';
  world.position.setAll(0); world.rotationQuaternion = null; world.rotation.setAll(0); setScale(1);
  log(`AR קליל הסתיים אחרי ${$('m-sess').textContent}`); S.sessionStart = 0; engine.resize();
}
$('lite').addEventListener('click', () => liteStart('lite'));
$('e8w').addEventListener('click', () => liteStart('8w'));
document.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => { L.dist = Math.max(0.5, L.dist + Number(b.dataset.d)); litePlace(); }));

// ---------- iOS: Quick Look לאובייקט הבדיקה ----------
$('ql').addEventListener('click', async () => {
  try {
    if (!testObj) testObj = buildTestObject();
    const data = await USDZExportAsync(scene, {}, m => m.isDescendantOf(testObj));
    const url = URL.createObjectURL(new Blob([data], { type: 'model/vnd.usdz+zip' }));
    const a = document.createElement('a'); a.rel = 'ar'; a.href = url;
    a.appendChild(document.createElement('img')); document.body.appendChild(a); a.click();
    log('USDZ נוצר ונשלח ל-Quick Look', 'ok');
  } catch (e) { log(`Quick Look נכשל: ${e.message}`, 'bad'); }
});

// ---------- טעינה ----------
$('go').addEventListener('click', async () => {
  const u = $('url').value.trim(); if (!u) return;
  clearContent(); S.url = u;
  $('src-label').textContent = 'שכבת 3D Tiles מ-ArcGIS';
  await loadTiles(u);
});
document.querySelectorAll('[data-u]').forEach(b => b.addEventListener('click', () => { $('url').value = b.dataset.u; }));


// ---------- שיתוף קישור לבודק (WhatsApp / מייל): פותח טיוטה באפליקציה של המשתמש, לא שולח בעצמו ----------
function shareUrl() {
  const u = new URL(location.origin + location.pathname);
  if ($('sh-inc').checked) {
    const s = S.shareSrc;
    if (s?.k === 'tiles') u.searchParams.set('tiles', s.u);
    if (s?.k === 'ss') u.searchParams.set('ss', s.u);
    if (S.shareVista) u.searchParams.set('vista', S.shareVista);
  }
  return u.href;
}
function shareText(url) {
  const what = !$('sh-inc').checked ? '' : S.shareSrc?.k === 'tiles' ? ' (שכבת ArcGIS)' : S.shareSrc?.k === 'ss' ? ' (מודל SuperSplat)' : S.shareVista ? ' (סיור 3DVista)' : '';
  return `שלום, זה קישור לאב-טיפוס WebAR לבדיקה בטלפון${what}.\nפתחו בדפדפן: Android ב-Chrome, iPhone ב-Safari. אם הקישור נפתח בתוך WhatsApp, בחרו "פתיחה בדפדפן".\n${url}`;
}
function shareRefresh() {
  const url = shareUrl(); $('sh-url').textContent = url;
  $('sh-warn').style.color = S.shareSrc?.k === 'local' && $('sh-inc').checked ? 'var(--warn,#f5b041)' : '';
  return url;
}
$('sh-inc').addEventListener('change', shareRefresh);
$('sh-wa').addEventListener('click', () => { const url = shareRefresh(); window.open('https://wa.me/?text=' + encodeURIComponent(shareText(url)), '_blank', 'noopener'); log('נפתחה טיוטת WhatsApp', 'ok'); });
$('sh-mail').addEventListener('click', () => { const url = shareRefresh();
  location.href = 'mailto:?subject=' + encodeURIComponent('קישור לבדיקת אב-טיפוס WebAR') + '&body=' + encodeURIComponent(shareText(url)); log('נפתחה טיוטת מייל', 'ok'); });
if (navigator.share) { $('sh-native').hidden = false;
  $('sh-native').addEventListener('click', async () => { const url = shareRefresh();
    try { await navigator.share({ title: 'אב-טיפוס WebAR', text: shareText(url).replace(url, '').trim(), url }); } catch (e) { if (e.name !== 'AbortError') log(e.message, 'bad'); } }); }
$('sh-copy').addEventListener('click', async () => { const url = shareRefresh();
  try { await navigator.clipboard.writeText(url); log('הקישור הועתק', 'ok'); } catch { log('ההעתקה נחסמה; סמנו את הקישור והעתיקו ידנית', 'bad'); } });
$('sh-qr').addEventListener('click', async () => { const url = shareRefresh();
  $('sh-qr-box').innerHTML = await QRCode.toString(url, { type: 'svg', margin: 1, width: 220 }); $('sh-qr-box').hidden = false; });

// ---------- PWA: התקנה למסך הבית + כפתור אפליקציה מתקדמת (שלב 2) ----------
// קישורי החנות יוזנו כשתהיה אפליקציה (TestFlight / Google Play בדיקה פנימית). ריק = עדיין בפיתוח.
const APP_LINKS = { android: '', ios: '' };
const UA = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(UA);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let deferredInstall = null;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(e => log(`Service Worker: ${e.message}`, 'bad'));
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('pwa-st').textContent = 'אפשר להתקין: לחצו "התקנה למסך הבית".'; });
addEventListener('appinstalled', () => { deferredInstall = null; $('pwa-st').textContent = 'הותקן. האייקון "פיילוט AR" במסך הבית.'; log('הותקן כ-PWA', 'ok'); });
if (standalone) { $('pwa-install').hidden = true; $('pwa-st').textContent = 'פועל כאפליקציה מותקנת (PWA).'; }
$('pwa-install').addEventListener('click', async () => {
  if (deferredInstall) { deferredInstall.prompt(); const r = await deferredInstall.userChoice; log(r.outcome === 'accepted' ? 'ההתקנה אושרה' : 'ההתקנה בוטלה'); deferredInstall = null; return; }
  $('pwa-st').textContent = isIOS
    ? 'ב-iPhone: ב-Safari לוחצים על כפתור השיתוף (ריבוע עם חץ) ← "הוספה למסך הבית". הערה: גם כאפליקציה מותקנת, ב-iPhone פועל AR קליל / 8th Wall ולא WebXR.'
    : isAndroid ? 'ב-Android: בתפריט של Chrome (⋮) ← "התקנת אפליקציה" או "הוספה למסך הבית".'
    : 'במחשב: סמל ההתקנה בשורת הכתובת של Chrome/Edge. לשימוש בשטח מתקינים בטלפון.';
});
$('app-adv').addEventListener('click', () => {
  const link = isIOS ? APP_LINKS.ios : isAndroid ? APP_LINKS.android : '';
  if (link) { location.href = link; return; }
  const box = $('app-box'); box.hidden = !box.hidden; if (box.hidden) return;
  box.innerHTML = '';
  const h = document.createElement('b'); h.textContent = 'שלב ב׳: אפליקציה להורדה (בפיתוח)'; box.append(h);
  const ul = document.createElement('ul'); ul.style.margin = '6px 0'; ul.style.paddingInlineStart = '20px';
  ['עיגון מדויק לפי מיקום וסקר RTK, ושחזור מיקום בין ביקורים',
   'AR מלא גם ב-iPhone (ARKit), כולל עיגון לרצפה ולקירות',
   'הורדת תוכן מראש לשימוש באתר בלי קליטה',
   'שכבות splat גדולות יותר וביצועים טובים יותר'].forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.append(li); });
  const p = document.createElement('p'); p.className = 'note';
  p.textContent = isIOS ? 'כשהאפליקציה תהיה מוכנה, הכפתור יפתח את ההורדה ב-App Store / TestFlight. בינתיים: AR קליל או 8th Wall.'
    : isAndroid ? 'כשהאפליקציה תהיה מוכנה, הכפתור יפתח את ההורדה ב-Google Play. בינתיים: "כניסה ל-AR" (WebXR) עובד כבר עכשיו.'
    : 'פתחו את הדף בטלפון כדי לקבל את קישור ההורדה המתאים למכשיר.';
  box.append(ul, p);
});
scene.onBeforeRenderObservable.add(() => S.tiles?.update());
engine.runRenderLoop(() => scene.render());
addEventListener('resize', () => engine.resize());

(async () => {
  const gx = [...registeredGLTFExtensions.keys()].filter(k => k.includes('gaussian'));
  $('d-eng').textContent = gx.length ? gx.join(', ') : 'לא רשום';
  if (window.self !== window.top) $('framed').hidden = false;
  await setupXR().catch(e => log(`WebXR: ${e.message}`, 'bad'));
  const rm = location.hash.match(/^#recv-(webar-\d+)$/);
  if (rm) await receive(rm[1]);
  else if (S.url) { $('url').value = S.url; $('src-label').textContent = 'שכבת 3D Tiles מ-ArcGIS'; await loadTiles(S.url); }
  else if (/^https:\/\//i.test(P.get('ss') || '')) { $('ss').value = P.get('ss'); $('ss-go').click(); }
  else { testObj = buildTestObject(); $('src-label').textContent = 'אובייקט בדיקה: קובייה 1 מ\' – לא מודל של חוקוק'; $('d-status').textContent = 'אובייקט בדיקה'; }
  const pv = P.get('vista') || '';
  if (/^https:\/\//i.test(pv)) { $('vista-url').value = pv; S.shareVista = pv; vistaShow(pv); }
  shareRefresh();
  window.__webar = { S, scene, engine, report, gx };
})();
