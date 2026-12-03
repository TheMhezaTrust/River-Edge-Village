"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { toLocal, bbox, centroid } from "@/lib/geo";

// A 3D view of the estate, used by the staff plots page and the member portal.
// It is only ever loaded through next/dynamic({ ssr: false }) so three.js never
// reaches the server bundle or any page that does not show it.
//
// Every height here is illustrative. Plots are footprints pulled up by a nominal
// amount; houses are massing from what the owner entered, not a survey or a plan
// approval. The pages that use this say so beside it.
//
// props:
//   erven      [{ id, ring, color, height, outlineOnly, block, selectable }]
//   buildings  [{ ring, building }]   — massing for an erf, from PlotOwnerDetail.building
//   boundary   ring | null
//   features   [{ kind, ring }]
//   focusRing  ring | null           — frame the camera on this erf (the member's own)
//   pending    [ring]                — corners entered but not locked, drawn dashed
//   onSelect   (id) => void
const FEATURE_COLORS = { ROAD: 0xd9c3a0, DAM: 0x7fb0cf, OPEN_SPACE: 0xe2d3bf, SHADED_AREA: 0xdfe3e6, UNNUMBERED_ERF: 0xf1f5f9 };

export default function SiteModel3D({ erven = [], buildings = [], boundary = null, features = [], focusRing = null, pending = [], onSelect, height = 600 }) {
  const mountRef = useRef(null);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return undefined;
    const allPts = [boundary, ...erven.map((e) => e.ring)].filter(Boolean).flat();
    if (!allPts.length) return undefined;
    const [x0, y0, x1, y1] = bbox(allPts);
    const origin = [(x0 + x1) / 2, (y0 + y1) / 2];
    // three.js: x east, y up, z south.
    const V = (ll, h = 0) => { const [e, n] = toLocal(ll, origin); return new THREE.Vector3(e, h, -n); };
    const shapeOf = (ring) => new THREE.Shape(ring.slice(0, -1).map((ll) => { const [e, n] = toLocal(ll, origin); return new THREE.Vector2(e, n); }));

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdfeaf0);
    const w = mount.clientWidth;
    const h = mount.clientHeight;
    const camera = new THREE.PerspectiveCamera(40, w / h, 1, 5000);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    mount.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f6a, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    // Afternoon sun from the north-west, as it is in the Eastern Cape.
    sun.position.set(-300, 400, -250);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -450, right: 450, top: 450, bottom: -450, near: 10, far: 1500 });
    scene.add(sun);

    const flat = (ring, color, y, opacity = 1) => {
      const geo = new THREE.ShapeGeometry(shapeOf(ring));
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity }));
      m.position.y = y;
      m.receiveShadow = true;
      scene.add(m);
      return m;
    };
    const outline = (ring, color, y, dashed = false) => {
      const geo = new THREE.BufferGeometry().setFromPoints(ring.map((ll) => V(ll, y)));
      const mat = dashed ? new THREE.LineDashedMaterial({ color, dashSize: 2, gapSize: 1.2 }) : new THREE.LineBasicMaterial({ color });
      const line = new THREE.Line(geo, mat);
      if (dashed) line.computeLineDistances();
      scene.add(line);
    };
    const prism = (ring, depth, color, y = 0) => {
      const geo = new THREE.ExtrudeGeometry(shapeOf(ring), { depth, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
      m.position.y = y;
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
      return m;
    };

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: 0xb8c79a }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    ground.receiveShadow = true;
    scene.add(ground);
    if (boundary) {
      flat(boundary, 0xe9dfc9, 0);
      outline(boundary, 0x8d5a44, 0.08);
    }
    features.forEach((f, i) => FEATURE_COLORS[f.kind] && flat(f.ring, FEATURE_COLORS[f.kind], 0.02 + i * 0.001));

    const pickable = [];
    for (const e of erven) {
      if (e.outlineOnly) {
        flat(e.ring, e.color ?? 0xd6dccf, 0.05);
        outline(e.ring, 0x6b7280, 0.1);
      } else {
        const m = prism(e.ring, Math.max(0.2, e.height ?? 0.4), e.color ?? 0xcbd5d1);
        if (e.selectable && e.id != null) { m.userData.id = e.id; pickable.push(m); }
      }
      // A neighbour is shown as a plain block in the middle of its erf: there, but
      // saying nothing about who owns it or what they are building.
      if (e.block) {
        const c = centroid(e.ring);
        const b = new THREE.Mesh(new THREE.BoxGeometry(9, 6, 9), new THREE.MeshLambertMaterial({ color: 0xc9c4b8 }));
        b.position.copy(V(c, 3));
        b.rotation.y = edgeAngle(e.ring, origin);
        b.castShadow = true;
        b.receiveShadow = true;
        scene.add(b);
      }
    }
    for (const { ring, building } of buildings) addMassing(scene, ring, building, origin, V);
    for (const r of pending) outline(r, 0x9333ea, 0.3, true);

    // Frame the member's own erf when there is one, the whole farm otherwise.
    const target = focusRing ? V(centroid(focusRing)) : V(origin);
    const span = focusRing ? 70 : Math.max(toLocal([x1, y1], [x0, y0])[0], toLocal([x1, y1], [x0, y0])[1]);
    camera.position.set(target.x + span * 0.55, span * 0.75, target.z + span * 0.9);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(target);
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.enableDamping = true;
    controls.update();

    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down = null;
    const onDown = (ev) => { down = [ev.clientX, ev.clientY]; };
    const onUp = (ev) => {
      if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 5) return;
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(pickable, false)[0];
      if (hit) selectRef.current?.(hit.object.userData.id);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);

    const resize = () => {
      const W = mount.clientWidth;
      const H = mount.clientHeight;
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      renderer.setSize(W, H);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      });
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, [erven, buildings, boundary, features, focusRing, pending]);

  return <div ref={mountRef} className="w-full overflow-hidden rounded-xl border border-gray-200" style={{ height }} />;
}

// The erf's longest side sets "along the plot", so an entered width and depth mean
// the same thing on a long narrow erf as on a square one.
function edgeAngle(ring, origin) {
  let best = 0;
  let ang = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay] = toLocal(ring[i], origin);
    const [bx, by] = toLocal(ring[i + 1], origin);
    const d = Math.hypot(bx - ax, by - ay);
    if (d > best) { best = d; ang = Math.atan2(by - ay, bx - ax); }
  }
  return ang;
}

function addMassing(scene, ring, b, origin, V) {
  if (!b || !(b.widthM > 0) || !(b.depthM > 0)) return;
  const storeys = b.storeys || 1;
  const wallH = b.heightM || storeys * 3;
  const along = edgeAngle(ring, origin);
  const rot = along + ((b.rotationDeg || 0) * Math.PI) / 180;
  const c = centroid(ring);
  const [ce, cn] = toLocal(c, origin);
  const ox = b.offsetXM || 0;
  const oy = b.offsetYM || 0;
  const e = ce + ox * Math.cos(along) - oy * Math.sin(along);
  const n = cn + ox * Math.sin(along) + oy * Math.cos(along);

  const group = new THREE.Group();
  group.position.set(e, 0, -n);
  group.rotation.y = rot;
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xf4efe6 });
  const roofMat = new THREE.MeshLambertMaterial({ color: 0x2f3439 });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(b.widthM, wallH, b.depthM), wallMat);
  walls.position.y = wallH / 2;
  group.add(walls);
  if (b.roof === "GABLE") {
    const rise = Math.min(b.depthM, b.widthM) * 0.3;
    const tri = new THREE.Shape([new THREE.Vector2(-b.depthM / 2, 0), new THREE.Vector2(b.depthM / 2, 0), new THREE.Vector2(0, rise)]);
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: b.widthM, bevelEnabled: false }), roofMat);
    roof.rotation.y = Math.PI / 2;
    roof.position.set(-b.widthM / 2, wallH, 0);
    group.add(roof);
  } else if (b.roof === "MONO") {
    const rise = b.depthM * 0.15;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(b.widthM + 0.6, 0.25, Math.hypot(b.depthM, rise) + 0.6), roofMat);
    slab.position.y = wallH + rise / 2;
    slab.rotation.x = Math.atan2(rise, b.depthM);
    group.add(slab);
  } else {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(b.widthM + 0.4, 0.3, b.depthM + 0.4), roofMat);
    slab.position.y = wallH + 0.15;
    group.add(slab);
  }
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(group);
}
