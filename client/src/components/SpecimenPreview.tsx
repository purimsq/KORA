import { useEffect, useRef, useState } from "react";
import type { AnatomyModuleMeta } from "@/anatomy/modules";

const PREVIEW_STYLE: Record<
  string,
  {
    colors: Record<string, number>;
    tint: string;
    context: Record<string, { color: number; opacity?: number; roughness?: number }>;
    doubleSided?: boolean;
    camOffset?: [number, number, number];
  }
> = {
  skeletal: {
    colors: { bone: 0xe6d9bf },
    tint: "bone",
    context: {
      cartilage: { color: 0xa8c7d3, opacity: 0.55 },
      disc: { color: 0x93b4c1, opacity: 0.6 },
      tooth: { color: 0xf4f0e8 },
    },
    camOffset: [0.35, 0.14, 1],
  },
  landmarks: {
    colors: { bone: 0xe3d7bd },
    tint: "bone",
    context: {
      bone: { color: 0xd5c8ac },
      tooth: { color: 0xf4f0e8 },
      cartilage: { color: 0xa8c7d3, opacity: 0.5 },
    },
    camOffset: [0.35, 0.14, 1],
  },
  muscular: {
    colors: { muscle: 0xc0574c },
    tint: "muscle",
    context: {
      bone: { color: 0xd8ccb2 },
      tendon: { color: 0xe9e1d2 },
      cartilage: { color: 0xa8c7d3, opacity: 0.55 },
      disc: { color: 0x93b4c1, opacity: 0.6 },
      tooth: { color: 0xf4f0e8 },
    },
    camOffset: [0.42, 0.14, 0.95],
  },
  joints: {
    colors: { lig: 0xb7a3ea, cap: 0xd4c9f2, mem: 0xd99ad0, deep: 0x7d5fd3, fc: 0xbfd3dc, fat: 0xe3cf8f },
    tint: "lig",
    doubleSided: true,
    context: {
      bone: { color: 0xbfae8e },
      cartilage: { color: 0xa8c7d3, opacity: 0.5 },
      tooth: { color: 0xe9e3d6 },
    },
    camOffset: [0.45, 0.16, 0.9],
  },
  brain: {
    colors: {},
    tint: "bone",
    context: {},
    camOffset: [0.95, 0.25, 0.45],
  },
  heart: {
    colors: {
      artery: 0xd0453a, vein: 0x4f6fc9, portal: 0x8a5fc4,
      pa: 0x5577cf, pv: 0xd8574a, heart: 0xbf6f66, valve: 0xf0e3cc, papillary: 0xa8564e,
    },
    tint: "artery",
    context: {
      bone: { color: 0xcfc3a8, opacity: 0.2 },
      tooth: { color: 0xe6dfd0, opacity: 0.2 },
      cns: { color: 0xd9b7b4, opacity: 0.3 },
      organ: { color: 0xe6e0d8, opacity: 0.25 },
    },
    camOffset: [0.3, 0.15, 1],
  },
  organs: {
    colors: {},
    tint: "bone",
    context: {
      bone: { color: 0xd8ccb2, opacity: 0.14 },
      muscle: { color: 0xb8705f, opacity: 0.18 },
      heart: { color: 0xa8403c },
    },
    camOffset: [0.32, 0.14, 1],
  },
  nerves: {
    colors: { nerve: 0xf3d55b, ganglion: 0xe8a84a },
    tint: "nerve",
    context: {
      bone: { color: 0xcfc3a8, opacity: 0.2 },
      tooth: { color: 0xe6dfd0, opacity: 0.2 },
      cns: { color: 0xd9b7b4, opacity: 0.28 },
      organ: { color: 0xe6e0d8, opacity: 0.22 },
    },
    camOffset: [0.35, 0.14, 1],
  },
  lymphatic: {
    colors: {
      node: 0x6fb36a, bignode: 0x6fb36a, duct: 0x9ccf6e,
      spleen: 0x8c3a55, thymus: 0xdcb4ad, tonsil: 0xd98a8a,
    },
    tint: "node",
    context: {
      bone: { color: 0xcfc3a8, opacity: 0.2 },
      tooth: { color: 0xe6dfd0, opacity: 0.2 },
      cns: { color: 0xd9b7b4, opacity: 0.25 },
      organ: { color: 0xe3cfc0, opacity: 0.22 },
      vessel: { color: 0xd9a0a0, opacity: 0.22 },
    },
    camOffset: [0.35, 0.14, 1],
  },
  dental: {
    colors: { incisor: 0xf4eee0, canine: 0xf2e8d2, premolar: 0xefe2c8, molar: 0xebdcbd },
    tint: "molar",
    context: {
      bone: { color: 0xc9bda4, opacity: 0.25 },
      cns: { color: 0xd9b7b4, opacity: 0.2 },
      organ: { color: 0xe3cfc0, opacity: 0.2 },
      vessel: { color: 0xd9a0a0, opacity: 0.2 },
    },
    camOffset: [0.55, 0.18, 0.85],
  },
};

const cache = new Map<string, { buf: ArrayBuffer; data: any }>();

export function SpecimenPreview({ mod }: { mod: AnatomyModuleMeta }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latestModRef = useRef<AnatomyModuleMeta>(mod);
  latestModRef.current = mod;

  const [loading, setLoading] = useState(true);
  const [displayedSlug, setDisplayedSlug] = useState<string>("");

  const engineRef = useRef<{
    loadSpecimen: (m: AnatomyModuleMeta) => void;
    dispose: () => void;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let rafId = 0;

    async function init() {
      const THREE = await import("three");
      const [{ GLTFLoader }, { OrbitControls }, { RoomEnvironment }, { MeshoptDecoder }] =
        await Promise.all([
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/controls/OrbitControls.js"),
          import("three/examples/jsm/environments/RoomEnvironment.js"),
          import("three/examples/jsm/libs/meshopt_decoder.module.js"),
        ]);

      if (disposed || !container || !canvas) return;

      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.setClearColor(0x000000, 0);

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.65;

      const camera = new THREE.PerspectiveCamera(32, 1, 0.005, 40);
      const key = new THREE.DirectionalLight(0xfff4e4, 1.9);
      key.position.set(1.1, 1.4, 1.2);
      const rim = new THREE.DirectionalLight(0x5eead4, 1.15);
      rim.position.set(-1.3, 0.6, -1.2);
      camera.add(key, rim);
      scene.add(camera);
      scene.add(new THREE.HemisphereLight(0xeef4f8, 0x1a2430, 0.65));

      const controls = new OrbitControls(camera, canvas);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.autoRotate = true;
      controls.autoRotateSpeed = 3.8;

      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);

      let currentRoot: any = null;
      let loadSeq = 0;

      const clearCurrent = () => {
        if (!currentRoot) return;
        scene.remove(currentRoot);
        currentRoot.traverse((obj: any) => {
          if (obj.geometry) obj.geometry.dispose();
          if (obj.material) {
            if (Array.isArray(obj.material)) obj.material.forEach((m: any) => m.dispose());
            else obj.material.dispose();
          }
        });
        currentRoot = null;
        setDisplayedSlug("");
      };

      const resize = () => {
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      resize();

      const ro = new ResizeObserver(resize);
      ro.observe(container);

      const tick = () => {
        if (disposed) return;
        controls.update();
        renderer.render(scene, camera);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);

      const loadSpecimen = async (target: AnatomyModuleMeta) => {
        const seq = ++loadSeq;
        // Immediately clear any previous model so a mismatched specimen never lingers
        clearCurrent();
        setLoading(true);

        try {
          let cached = cache.get(target.slug);
          if (!cached) {
            const base = `/anatomy/modules/${target.slug}/`;
            const [res, dataMod] = await Promise.all([
              fetch(base + target.model),
              import(/* @vite-ignore */ `${new URL(base + "data.js", window.location.origin).href}`),
            ]);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const buf = await res.arrayBuffer();
            cached = { buf, data: dataMod.default };
            if (cache.size >= 5) {
              const firstKey = cache.keys().next().value;
              if (firstKey) cache.delete(firstKey);
            }
            cache.set(target.slug, cached);
          }

          if (disposed || seq !== loadSeq || latestModRef.current.slug !== target.slug) return;

          loader.parse(
            cached.buf.slice(0),
            "",
            (gltf) => {
              if (disposed || seq !== loadSeq || latestModRef.current.slug !== target.slug) {
                gltf.scene.traverse((obj: any) => {
                  if (obj.geometry) obj.geometry.dispose();
                });
                return;
              }
              clearCurrent();

              const data = cached!.data;
              const style = PREVIEW_STYLE[target.id] || PREVIEW_STYLE.skeletal;
              const pieceById = Object.fromEntries((data.bones || []).map((b: any) => [b.id, b]));
              const unitById = data.units || {};
              const ctxById = data.context || {};
              const palette = data.palette;
              const matCache = new Map<string, any>();

              const getMat = (color: number | string, opacity = 1, r = 0.5, m = 0) => {
                const key = `${color}|${opacity}|${r}|${m}`;
                let mat = matCache.get(key);
                if (!mat) {
                  mat = new THREE.MeshStandardMaterial({
                    color,
                    roughness: r,
                    metalness: m,
                    transparent: opacity < 1,
                    opacity,
                    depthWrite: opacity >= 1,
                    side: style.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
                  });
                  matCache.set(key, mat);
                }
                return mat;
              };

              const root = gltf.scene;
              root.traverse((o: any) => {
                if (!o.isMesh) return;
                const id = o.name;
                if (id.startsWith("pk_") || id === "shell") {
                  o.visible = false;
                  return;
                }
                const b = pieceById[id];
                if (b) {
                  if (b.sex && b.sex === "F") {
                    o.visible = false;
                    return;
                  }
                  const u = unitById[b.unit] || {};
                  const p = palette && b.mat ? palette[b.mat] : null;
                  const col =
                    b.color ??
                    u.color ??
                    (p ? p.c : style.colors[u.tint || style.tint] ?? 0xe6d9bf);
                  o.material = getMat(col, 1, p ? p.r : 0.48, p ? p.m : 0);
                  return;
                }
                const c = ctxById[id];
                if (c) {
                  const cfg = style.context[c.kind];
                  if (!cfg) {
                    o.visible = false;
                    return;
                  }
                  const op = cfg.opacity ?? 1;
                  o.material = getMat(cfg.color, op, cfg.roughness ?? 0.65, 0);
                  if (op < 1) o.renderOrder = -1;
                  return;
                }
                o.visible = false;
              });

              scene.add(root);
              currentRoot = root;

              const box = new THREE.Box3().setFromObject(root);
              const sphere = box.getBoundingSphere(new THREE.Sphere());
              const dir = new THREE.Vector3(...(style.camOffset || [0.35, 0.14, 1])).normalize();
              const fovRad = THREE.MathUtils.degToRad(camera.fov / 2);
              const dist = (sphere.radius / Math.sin(fovRad)) * 1.15;
              controls.target.copy(sphere.center);
              camera.position.copy(sphere.center).add(dir.multiplyScalar(dist));
              controls.update();

              setDisplayedSlug(target.slug);
              setLoading(false);
            },
            (err) => {
              if (!disposed && seq === loadSeq) {
                console.warn("Specimen preview parse error:", err);
                setLoading(false);
              }
            }
          );
        } catch (err) {
          if (!disposed && seq === loadSeq) {
            console.warn("Specimen preview fetch error:", err);
            setLoading(false);
          }
        }
      };

      engineRef.current = {
        loadSpecimen,
        dispose: () => {
          disposed = true;
          cancelAnimationFrame(rafId);
          ro.disconnect();
          clearCurrent();
          controls.dispose();
          pmrem.dispose();
          renderer.dispose();
        },
      };

      // Always load whatever system is currently active once Three.js finishes initializing
      loadSpecimen(latestModRef.current);
    }

    void init();

    return () => {
      disposed = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      engineRef.current?.loadSpecimen(mod);
    }, 80);
    return () => clearTimeout(timer);
  }, [mod]);

  const isReady = !loading && displayedSlug === mod.slug;

  return (
    <div ref={containerRef} className="relative w-full h-full min-h-[180px] max-h-[340px] xl:max-h-[380px] select-none">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-12 bottom-3 top-8 rounded-full bg-[radial-gradient(closest-side,hsl(var(--primary)/0.14),transparent)] blur-xl"
      />
      <canvas
        ref={canvasRef}
        className={`relative z-10 w-full h-full cursor-grab active:cursor-grabbing transition-opacity duration-200 ${
          isReady ? "opacity-100" : "opacity-0"
        }`}
        aria-label={`Interactive 3D preview of ${mod.title}`}
      />
      {!isReady && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-primary/40 border-t-primary rounded-full animate-spin" />
        </div>
      )}
      <div className="pointer-events-none absolute bottom-2 left-0 right-0 flex items-center justify-center">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground/70">
          {isReady ? "Drag to rotate" : `Loading ${mod.shortTitle}…`}
        </span>
      </div>
    </div>
  );
}
