'use strict';

// Tidelab project code. The bundled dependencies at the end of this file supply
// rendering and rigid-body contacts. All editor and buoyancy logic is below.
window.addEventListener('DOMContentLoaded', () => {
  try {
    startTidelab();
  } catch (error) {
    document.getElementById('state').textContent = '3D initialization failed';
    document.getElementById('status').textContent = error.message;
    console.error(error);
  }
});

function startTidelab() {
  const $ = id => document.getElementById(id);
  const toRad = Math.PI / 180;
  const timestep = 1 / 60;
  const maxObjects = 150;
  const minDimension = 0.25;
  const maxDimension = 10;
  const defaultIslandRadius = 12;
  const maxIslandRadius = 36;
  let islandRadius = defaultIslandRadius;
  const scene = new THREE.Scene();
  const SCENE_COLORS = {
    sky: '#a5d1d9', sand: '#dfc793', grass: '#82ad76', rock: '#7b776c',
    deep: '#236986', shallow: '#64c5bb', foam: '#dcfff0'
  };
  const SHAPES = {
    box:       { name: 'Box', glyph: '■', dimensions: { width: 1.8, height: 1.5, depth: 1.8 }, color: '#ffab52' },
    sphere:    { name: 'Sphere', glyph: '●', dimensions: { radius: 0.9 }, color: '#ee7568' },
    cylinder:  { name: 'Cylinder', glyph: '⬒', dimensions: { radius: 0.8, height: 1.8 }, color: '#58b9ed' },
    cone:      { name: 'Cone', glyph: '▲', dimensions: { radius: 1, height: 2 }, color: '#ffd677' },
    wedge:     { name: 'Wedge', glyph: '◢', dimensions: { width: 2.2, height: 1.4, depth: 1.8 }, color: '#e9a9ef' },
    pyramid:   { name: 'Pyramid', glyph: '◆', dimensions: { width: 2, height: 2, depth: 2 }, color: '#bb9bf4' },
    ragdoll:   { name: 'Ragdoll', glyph: '⚝', dimensions: { scale: 1 }, color: '#51cbb9' }
  };
  // All offsets and joint anchors are in torso-local meters at scale 1.
  const RAGDOLL_PARTS = [
    { type: 'box', dimensions: { width: 2, height: 2.6, depth: 1.14 }, offset: [0, 0, 0] },
    { type: 'sphere', dimensions: { radius: 0.68 }, offset: [0, 1.98, 0], anchor: [0, 1.3, 0], angle: 35 },
    ...[-1, 1].flatMap(side => [
      { type: 'box', dimensions: { width: 0.58, height: 1.76, depth: 0.68 },
        offset: [side * 1.36, 0.14, 0], anchor: [side * 1.10, 0.92, 0], angle: 80 },
      { type: 'box', dimensions: { width: 0.72, height: 2.14, depth: 0.84 },
        offset: [side * 0.54, -2.37, 0], anchor: [side * 0.54, -1.3, 0], angle: 60 }
    ])
  ];
  const ragdollHeightBelowTorso = 1.72;
  const view = $('view');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;
  view.append(renderer.domElement);
  scene.background = new THREE.Color(SCENE_COLORS.sky);
  scene.fog = new THREE.FogExp2(SCENE_COLORS.sky, 0.009);
  const camera = new THREE.PerspectiveCamera(41, 1, 0.1, 900);
  const target = new THREE.Vector3();
  let azimuth, elevation, distance;
  const axes = ['x', 'y', 'z'].map(key => {
    const group = $('axes').querySelector('[data-axis="' + key + '"]');
    const direction = new THREE.Vector3();
    direction[key] = 1;
    return { direction, line: group.querySelector('line'), tip: group.querySelector('circle'), label: group.querySelector('text') };
  });
  const inverseCamera = new THREE.Quaternion();
  const screenAxis = new THREE.Vector3();
  function updateAxes() {
    inverseCamera.copy(camera.quaternion).invert();
    for (const { direction, line, tip, label } of axes) {
      screenAxis.copy(direction).applyQuaternion(inverseCamera);
      const x = 40 + screenAxis.x * 24;
      const y = 40 - screenAxis.y * 24;
      line.setAttribute('x2', x);
      line.setAttribute('y2', y);
      tip.setAttribute('cx', x);
      tip.setAttribute('cy', y);
      label.setAttribute('x', 40 + screenAxis.x * 32);
      label.setAttribute('y', 40 - screenAxis.y * 32);
    }
  }
  function resetCamera() {
    target.set(0, 0, 0);
    azimuth = 0.66;
    elevation = 0.64;
    distance = 43 * Math.max(1, islandRadius / defaultIslandRadius);
    updateCamera();
  }
  function updateCamera() {
    camera.position.set(
      target.x + distance * Math.sin(azimuth) * Math.cos(elevation),
      target.y + distance * Math.sin(elevation),
      target.z + distance * Math.cos(azimuth) * Math.cos(elevation)
    );
    camera.lookAt(target);
    updateAxes();
  }
  resetCamera();
  new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = view;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }).observe(view);

  scene.add(new THREE.HemisphereLight('#f1ffff', '#718066', 2.25));
  const sun = new THREE.DirectionalLight('#fff1d7', 2.65);
  sun.position.set(-15, 25, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 65 });
  sun.shadow.normalBias = 0.045;
  scene.add(sun);

  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0), allowSleep: true });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.solver.iterations = 15;
  const groundMaterial = new CANNON.Material({ friction: 0.85, restitution: 0.55 });
  function addGround(shape, x, y, z, pitch = 0) {
    const body = new CANNON.Body({ mass: 0, shape, material: groundMaterial });
    body.position.set(x, y, z);
    body.quaternion.setFromEuler(pitch, 0, 0);
    world.addBody(body);
    return body;
  }
  const island = new THREE.Mesh(
    new THREE.CylinderGeometry(islandRadius, 13.2, 3.2, 64, 1),
    [SCENE_COLORS.rock, SCENE_COLORS.sand, SCENE_COLORS.rock].map(color => new THREE.MeshStandardMaterial({ color }))
  );
  island.position.y = -0.75;
  island.receiveShadow = true;
  scene.add(island);
  function createIslandCollider(radius) {
    const collider = new CANNON.Cylinder(radius, radius * 1.1, 3.2, 64);
    // The tapered coast uses its actual face normals for contact tests.
    collider.uniqueAxes = null;
    return addGround(collider, 0, -0.75, 0);
  }
  let islandBody = createIslandCollider(islandRadius);
  addGround(new CANNON.Plane(), 0, -10, 0, -Math.PI / 2);

  const meadow = new THREE.Mesh(new THREE.CircleGeometry(9.5, 96), new THREE.MeshStandardMaterial({ color: SCENE_COLORS.grass }));
  meadow.rotation.x = -Math.PI / 2;
  meadow.position.y = 0.854;
  meadow.receiveShadow = true;
  scene.add(meadow);

  // The plane uses procedural ripples and a shoreline based on distance to the island center.
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1800), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      time: { value: 0 },
      shoreline: { value: islandRadius * 1.0265625 },
      deep: { value: new THREE.Color(SCENE_COLORS.deep) },
      shallow: { value: new THREE.Color(SCENE_COLORS.shallow) },
      foam: { value: new THREE.Color(SCENE_COLORS.foam) },
      sky: { value: new THREE.Color(SCENE_COLORS.sky) }
    },
    vertexShader: `
      varying vec3 worldPoint;
      void main() {
        worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPoint, 1.0);
      }`,
    fragmentShader: `
      uniform float time, shoreline;
      uniform vec3 deep, shallow, foam, sky;
      varying vec3 worldPoint;
      void main() {
        vec2 p = worldPoint.xz;
        float shore = length(p) - shoreline;
        float wave = sin(p.x * 1.7 + p.y * 0.8 + time * 1.2)
                   + sin(p.x * 0.77 - p.y * 1.8 - time * 0.8);
        vec3 color = mix(shallow, deep, smoothstep(0.0, 34.0, shore));
        float shimmer = smoothstep(1.3, 2.0, wave);
        float retreat = shore - 0.29 - 0.18 * sin(time * 1.4 + p.x * 0.9);
        float surf = (1.0 - smoothstep(0.02, 0.20, abs(retreat))) * (0.60 + 0.20 * wave);
        color = mix(color, foam, 0.12 * shimmer + clamp(surf, 0.0, 0.83));
        color = mix(color, sky, smoothstep(44.0, 140.0, length(cameraPosition - worldPoint)));
        gl_FragColor = vec4(color, mix(0.77, 1.0, smoothstep(1.0, 22.0, shore)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  ocean.rotation.x = -Math.PI / 2;
  scene.add(ocean);

  // Thin inlaid rings mark distances without introducing physical obstacles.
  const rings = [];
  for (const radius of [3, 6, 9.13]) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius - 0.018, radius + 0.018, 96),
      new THREE.MeshBasicMaterial({ color: '#d9e9bc', transparent: true, opacity: 0.46, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.862;
    scene.add(ring);
    rings.push(ring);
  }

  function setIslandRadius(radius) {
    $('islandRadius').value = radius;
    if (radius === islandRadius) return;
    const previousRadius = islandRadius;
    islandRadius = radius;
    const scale = radius / defaultIslandRadius;
    island.scale.set(scale, 1, scale);
    meadow.scale.set(scale, scale, 1);
    for (const ring of rings) ring.scale.set(scale, scale, 1);
    ocean.material.uniforms.shoreline.value = radius * 1.0265625;
    world.removeBody(islandBody);
    islandBody = createIslandCollider(radius);
    distance = clamp(distance * radius / previousRadius, 5, maxCameraDistance());
    updateCamera();
    wakeObjects();
  }

  function maxCameraDistance() {
    return 132 * Math.max(1, islandRadius / defaultIslandRadius / 2);
  }

  function wakeObjects() {
    for (const entry of objects.values()) {
      for (const { body } of entry.parts) body.wakeUp();
    }
  }

  function shapeVolume(type, d) {
    switch (type) {
      case 'box': return d.width * d.height * d.depth;
      case 'sphere': return 4 * Math.PI * d.radius ** 3 / 3;
      case 'cylinder': return Math.PI * d.radius ** 2 * d.height;
      case 'cone': return Math.PI * d.radius ** 2 * d.height / 3;
      case 'wedge': return d.width * d.height * d.depth / 2;
      case 'pyramid': return d.width * d.height * d.depth / 3;
      case 'ragdoll':
        return RAGDOLL_PARTS.reduce((sum, part) => sum + shapeVolume(part.type, part.dimensions), 0) * d.scale ** 3;
    }
  }
  function polyhedron(type, d) {
    const x = d.width / 2;
    const z = d.depth / 2;
    const low = -d.height / (type === 'wedge' ? 3 : 4);
    const high = low + d.height;
    const offset = type === 'wedge' ? x / 3 : 0;
    const points = [[-x + offset, low, -z], [x + offset, low, -z], [x + offset, low, z], [-x + offset, low, z]];
    const faces = [[0, 1, 2, 3]];
    if (type === 'wedge') {
      points.push([-x + offset, high, -z], [-x + offset, high, z]);
      faces.push([0, 4, 1], [1, 4, 5, 2], [2, 5, 3], [3, 5, 4, 0]);
    } else {
      points.push([0, high, 0]);
      faces.push([0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0]);
    }
    // Fan triangulation uses the same outward-facing polygons as the collider.
    const triangles = [];
    for (const face of faces) {
      for (let i = 1; i < face.length - 1; i++) {
        triangles.push(...points[face[0]], ...points[face[i]], ...points[face[i + 1]]);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(triangles, 3));
    geometry.computeVertexNormals();
    return {
      geometry,
      collider: new CANNON.ConvexPolyhedron({ vertices: points.map(p => new CANNON.Vec3(...p)), faces })
    };
  }
  function buildShape(type, d) {
    switch (type) {
      case 'box': return {
        geometry: new THREE.BoxGeometry(d.width, d.height, d.depth),
        collider: new CANNON.Box(new CANNON.Vec3(d.width / 2, d.height / 2, d.depth / 2))
      };
      case 'sphere': return {
        geometry: new THREE.SphereGeometry(d.radius, 36, 24),
        collider: new CANNON.Sphere(d.radius)
      };
      case 'cylinder':
      case 'cone': {
        const topRadius = type === 'cone' ? 0 : d.radius;
        const geometry = new THREE.CylinderGeometry(topRadius, d.radius, d.height, 32);
        if (type === 'cylinder') {
          return { geometry, collider: new CANNON.Cylinder(d.radius, d.radius, d.height, 32) };
        }
        // Use a single apex in the collider to avoid a degenerate top face.
        geometry.translate(0, d.height / 4, 0);
        const segments = 32;
        const base = Array.from({ length: segments }, (_, index) => index);
        const vertices = base.map(index => {
          const angle = index * Math.PI * 2 / segments;
          return new CANNON.Vec3(-d.radius * Math.sin(angle), -d.height / 4, d.radius * Math.cos(angle));
        });
        vertices.push(new CANNON.Vec3(0, 3 * d.height / 4, 0));
        const sides = base.map(index => [index, segments, (index + 1) % segments]);
        const collider = new CANNON.ConvexPolyhedron({ vertices, faces: [base, ...sides] });
        return { geometry, collider };
      }
      default: return polyhedron(type, d);
    }
  }

  // Equal-volume samples approximate the submerged volume and its center.
  // Each sample supplies lift at its own point, which lets objects tip and right themselves.
  function buoyancySamples(type, d, geometry) {
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const resolution = 8;
    const dx = (max.x - min.x) / resolution;
    const dy = (max.y - min.y) / resolution;
    const dz = (max.z - min.z) / resolution;
    const samples = [];
    for (let i = 0; i < resolution; i++) {
      for (let j = 0; j < resolution; j++) {
        for (let k = 0; k < resolution; k++) {
          const x = min.x + (i + 0.5) * dx;
          const y = min.y + (j + 0.5) * dy;
          const z = min.z + (k + 0.5) * dz;
          const heightFraction = (y - min.y) / (max.y - min.y);
          let inside = true;
          if (type === 'sphere') inside = x*x + y*y + z*z <= d.radius ** 2;
          if (type === 'cylinder' || type === 'cone') {
            const radius = type === 'cone' ? d.radius * (1 - heightFraction) : d.radius;
            inside = x*x + z*z <= radius ** 2;
          }
          if (type === 'wedge') inside = x <= max.x - heightFraction * d.width;
          if (type === 'pyramid') inside = Math.abs(x) <= max.x * (1 - heightFraction) && Math.abs(z) <= max.z * (1 - heightFraction);
          if (inside) samples.push(new CANNON.Vec3(x, y, z));
        }
      }
    }
    return { samples, dx, dy, dz };
  }

  const objects = new Map();
  let nextId = 1;
  let selected = null;
  let playing = false;
  let checkpoint = null;
  let waterDensity = 1025;
  let accumulator = 0;
  const selectionBounds = new THREE.Box3();
  const selectionBox = new THREE.Box3Helper(selectionBounds, '#ffffff');
  selectionBox.frustumCulled = false;
  const resizeSliders = $('resizeSliders');
  const projectedCenter = new THREE.Vector3();
  const projectedCorner = new THREE.Vector3();
  selectionBox.visible = false;
  scene.add(selectionBox);

  function createPart(data, id, type, dimensions, mass) {
    const { geometry, collider } = buildShape(type, dimensions);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: data.color, roughness: 0.55 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.id = id;
    const body = new CANNON.Body({
      mass: data.fixed ? 0 : mass,
      shape: collider,
      material: new CANNON.Material({ friction: Math.sqrt(data.friction), restitution: Math.sqrt(data.bounce) }),
      linearDamping: 0.035,
      angularDamping: 0.12
    });
    const volume = shapeVolume(type, dimensions);
    const sampling = buoyancySamples(type, dimensions, geometry);
    world.addBody(body);
    return { mesh, body, volume, ...sampling };
  }

  function addObject(data, id = nextId++, previous) {
    const ragdoll = data.type === 'ragdoll';
    const parts = ragdoll ? createRagdollParts(data, id) : [
      createPart(data, id, data.type, data.dimensions, data.mass)
    ];
    const { body } = parts[0];
    body.position.set(...data.position);
    body.quaternion.setFromEuler(...data.rotation.map(value => value * toRad), 'XYZ');

    const joints = ragdoll ? connectRagdoll(data, parts) : [];
    const mesh = ragdoll ? new THREE.Group() : parts[0].mesh;
    if (ragdoll) mesh.add(...parts.map(part => part.mesh));
    if (previous && !data.fixed) {
      parts.forEach((part, index) => {
        part.body.velocity.copy(previous.parts[index].body.velocity);
        part.body.angularVelocity.copy(previous.parts[index].body.angularVelocity);
      });
    }
    scene.add(mesh);
    objects.set(id, { data, mesh, body, parts, joints });
    syncMesh(objects.get(id));
    return id;
  }
  function createRagdollParts(data, id) {
    const scale = data.dimensions.scale;
    const volume = shapeVolume('ragdoll', data.dimensions);
    return RAGDOLL_PARTS.map(part => {
      const dimensions = Object.fromEntries(Object.entries(part.dimensions).map(([key, size]) => [key, size * scale]));
      const mass = data.mass * shapeVolume(part.type, dimensions) / volume;
      return createPart(data, id, part.type, dimensions, mass);
    });
  }

  function connectRagdoll(data, parts) {
    const torso = parts[0].body;
    const scale = data.dimensions.scale;
    return parts.slice(1).map(({ body }, index) => {
      const part = RAGDOLL_PARTS[index + 1];
      const pose = data.limbPose?.[index];
      const offset = new CANNON.Vec3(...(pose?.offset ?? part.offset)).scale(scale);
      const rotation = pose ? new CANNON.Quaternion(...pose.rotation) : new CANNON.Quaternion();
      torso.pointToWorldFrame(offset, body.position);
      torso.quaternion.mult(rotation, body.quaternion);

      const pivotA = new CANNON.Vec3(...part.anchor).scale(scale);
      const pivotB = new CANNON.Vec3(...part.offset).scale(scale);
      pivotA.vsub(pivotB, pivotB);
      const axis = new CANNON.Vec3(...part.offset).unit();
      if (data.fixed) return null;
      const joint = new CANNON.ConeTwistConstraint(torso, body, {
        pivotA, pivotB, axisA: axis, axisB: axis,
        angle: part.angle * toRad, twistAngle: 35 * toRad, collideConnected: false
      });
      world.addConstraint(joint);
      return joint;
    }).filter(Boolean);
  }

  function captureLimbPose(entry) {
    const { body: torso, parts, data } = entry;
    const inverse = torso.quaternion.conjugate();
    return parts.slice(1).map(({ body }) => {
      const offset = torso.pointToLocalFrame(body.position).scale(1 / data.dimensions.scale);
      const rotation = inverse.mult(body.quaternion);
      return { offset: [offset.x, offset.y, offset.z], rotation: [rotation.x, rotation.y, rotation.z, rotation.w] };
    });
  }

  function removeObject(id) {
    const entry = objects.get(id);
    if (!entry) return;
    for (const joint of entry.joints) world.removeConstraint(joint);
    for (const { body, mesh } of entry.parts) {
      world.removeBody(body);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    scene.remove(entry.mesh);
    objects.delete(id);
  }
  function syncMesh({ parts }) {
    for (const { mesh, body } of parts) {
      mesh.position.copy(body.position);
      mesh.quaternion.copy(body.quaternion);
    }
  }
  const sampleOffset = new CANNON.Vec3();
  const lift = new CANNON.Vec3();
  const center = new CANNON.Vec3();
  const drag = new CANNON.Vec3();
  const flowVelocity = new CANNON.Vec3();
  const localUp = new CANNON.Vec3();
  const up = new CANNON.Vec3(0, 1, 0);
  const inverseRotation = new CANNON.Quaternion();
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function applyWater({ body, volume, samples, dx, dy, dz }) {
    if (body.type !== CANNON.Body.DYNAMIC || body.position.y - body.boundingRadius > 0 || waterDensity <= 0) return;
    let wetSamples = 0;
    center.setZero();
    body.quaternion.conjugate(inverseRotation).vmult(up, localUp);
    const sampleHeight = Math.abs(localUp.x)*dx + Math.abs(localUp.y)*dy + Math.abs(localUp.z)*dz;
    for (const sample of samples) {
      body.quaternion.vmult(sample, sampleOffset);
      const submerged = clamp(0.5 - (body.position.y + sampleOffset.y) / sampleHeight, 0, 1);
      wetSamples += submerged;
      center.x += sampleOffset.x * submerged;
      center.y += sampleOffset.y * submerged;
      center.z += sampleOffset.z * submerged;
    }
    if (wetSamples === 0) return;
    center.scale(1 / wetSamples, center);
    const fraction = wetSamples / samples.length;
    const displacedMass = waterDensity * volume * fraction;
    lift.set(0, displacedMass * -world.gravity.y, 0);
    body.applyForce(lift, center);
    body.angularVelocity.cross(center, flowVelocity);
    flowVelocity.vadd(body.velocity, flowVelocity);
    const dragRate = Math.min(displacedMass * 1.8, body.mass * 9);
    flowVelocity.scale(-dragRate, drag);
    body.applyForce(drag, center);
    body.angularVelocity.scale(1 - 0.025 * fraction, body.angularVelocity);
  }
  function tick() {
    for (const entry of objects.values()) {
      for (const part of entry.parts) applyWater(part);
    }
    world.step(timestep);
  }

  // Level files contain validated data only. Loading checks the whole file first.
  function numberInRange(value, min, max, label) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new Error(label + ' must be between ' + min + ' and ' + max + '.');
    }
    return value;
  }
  function validateObject(value) {
    if (!value || !Object.hasOwn(SHAPES, value.type)) throw new Error('Unknown shape.');
    const dimensions = {};
    for (const key of Object.keys(SHAPES[value.type].dimensions)) {
      dimensions[key] = numberInRange(value.dimensions?.[key], minDimension, maxDimension, key);
    }
    if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 48) throw new Error('Enter a name of 1–48 characters.');
    if (typeof value.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.color)) throw new Error('Invalid object color.');
    if (typeof value.fixed !== 'boolean' || !['density', 'mass'].includes(value.mode)) throw new Error('Invalid body settings.');
    for (const key of ['position', 'rotation']) {
      if (!Array.isArray(value[key]) || value[key].length !== 3) throw new Error('Invalid ' + key + '.');
      const limit = key === 'position' ? 1000000 : 3600;
      value[key].forEach(component => numberInRange(component, -limit, limit, key));
    }
    const volume = shapeVolume(value.type, dimensions);
    const amount = numberInRange(value[value.mode], 0.00001, 10000000000, value.mode);
    const limbPose = value.type === 'ragdoll' && value.limbPose !== undefined
      ? validateLimbPose(value.limbPose) : undefined;
    return {
      ...(limbPose && { limbPose }),
      type: value.type, name: value.name.trim(), dimensions, color: value.color,
      fixed: value.fixed, mode: value.mode,
      density: value.mode === 'density' ? amount : amount / volume,
      mass: value.mode === 'mass' ? amount : amount * volume,
      friction: numberInRange(value.friction, 0, 1, 'Friction'),
      bounce: numberInRange(value.bounce, 0, 1, 'Bounce'),
      position: [...value.position], rotation: [...value.rotation]
    };
  }
  function validateLimbPose(poses) {
    if (!Array.isArray(poses) || poses.length !== RAGDOLL_PARTS.length - 1) throw new Error('Invalid ragdoll pose.');
    return Array.from(poses, pose => {
      if (!Array.isArray(pose?.offset) || pose.offset.length !== 3 ||
          !Array.isArray(pose.rotation) || pose.rotation.length !== 4) throw new Error('Invalid ragdoll limb pose.');
      const offset = Array.from(pose.offset, value => numberInRange(value, -20, 20, 'Limb offset'));
      const rotation = Array.from(pose.rotation, value => numberInRange(value, -1.001, 1.001, 'Limb rotation'));
      const length = Math.hypot(...rotation);
      if (length < 0.99 || length > 1.01) throw new Error('Invalid ragdoll limb rotation.');
      return { offset, rotation: rotation.map(value => value / length) };
    });
  }

  function snapshot() {
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    return {
      format: 'tidelab', version: 1, gravity: -world.gravity.y, waterDensity, islandRadius,
      objects: Array.from(objects.values(), entry => ({
        ...entry.data,
        ...(entry.data.type === 'ragdoll' && { limbPose: captureLimbPose(entry) }),
        position: [entry.body.position.x, entry.body.position.y, entry.body.position.z],
        rotation: euler.setFromQuaternion(quaternion.copy(entry.body.quaternion), 'XYZ').toArray().slice(0, 3)
          .map(value => value / toRad)
      }))
    };
  }
  function validateLevel(level) {
    if (level?.format !== 'tidelab' || level.version !== 1 || !Array.isArray(level.objects)) {
      throw new Error('Choose a Tidelab version 1 level file.');
    }
    if (level.objects.length > maxObjects) throw new Error('This level exceeds the ' + maxObjects + ' object limit.');
    return {
      gravity: numberInRange(level.gravity, 0, 50, 'Gravity'),
      waterDensity: numberInRange(level.waterDensity, 0, 20000, 'Water density'),
      islandRadius: numberInRange(level.islandRadius === undefined ? defaultIslandRadius : level.islandRadius,
        2, maxIslandRadius, 'Island radius'),
      objects: level.objects.map(validateObject)
    };
  }
  function replaceLevel(level) {
    setPlaying(false);
    checkpoint = null;
    for (const id of objects.keys()) removeObject(id);
    nextId = 1;
    selected = null;
    world.gravity.y = -level.gravity;
    waterDensity = level.waterDensity;
    setIslandRadius(level.islandRadius);
    $('gravity').value = level.gravity;
    $('waterDensity').value = waterDensity;
    for (const data of level.objects) addObject(data);
    refreshEditor();
  }
  function downloadLevel() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tidelab-level.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status('Downloaded tidelab-level.json');
  }
  $('file').addEventListener('change', async event => {
    const input = event.currentTarget;
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('Level files must be under 2 MB.');
      const level = validateLevel(JSON.parse(await file.text()));
      replaceLevel(level);
      status('Loaded ' + file.name);
    } catch (error) {
      status('Load failed. ' + error.message);
    } finally {
      input.value = '';
    }
  });

  function defaults(type, overrides = {}) {
    return validateObject({
      type, name: SHAPES[type].name, color: SHAPES[type].color,
      dimensions: { ...SHAPES[type].dimensions }, mode: 'density', density: 650,
      position: [0, 4, 0], rotation: [0, 0, 0], fixed: false, friction: 0.55, bounce: 0.18,
      ...overrides
    });
  }
  function demoLevel() {
    return {
      gravity: 9.81, waterDensity: 1025, islandRadius: defaultIslandRadius,
      objects: [
        defaults('box', { name: 'Amber crate', position: [-3, 1.6, 1], rotation: [0, 18, 0] }),
        defaults('wedge', { name: 'Launch ramp', position: [1, 1.52, 2.6], rotation: [0, -16, 0], fixed: true, dimensions: { width: 4, height: 2, depth: 2.6 } }),
        defaults('sphere', { name: 'Bouncing ball', position: [-0.8, 4.7, 2.55], bounce: 0.78 }),
        defaults('cylinder', { name: 'Blue drum', position: [-4.3, 1.75, -3.4], density: 1400 }),
        defaults('pyramid', { name: 'Violet pyramid', position: [3.4, 1.35, -3] }),
        defaults('cone', { name: 'Yellow marker', position: [6.6, 1.35, 1.5] }),
        defaults('box', { name: 'Floating raft', position: [8.4, 0.16, 12.8], dimensions: { width: 3, height: 0.55, depth: 2 }, density: 380, color: '#79e5c2', rotation: [0, 21, 0] }),
        defaults('sphere', { name: 'Stone sink test', position: [13.2, 2.2, 4.2], density: 2300, color: '#d79be6' })
      ]
    };
  }

  // Editor and form helpers.
  function status(message) {
    $('status').textContent = message;
  }
  function selectObject(id) {
    selected = id;
    refreshEditor();
  }
  function canAdd() {
    if (objects.size < maxObjects) return true;
    status('The scene is limited to ' + maxObjects + ' objects.');
    return false;
  }
  for (const [type, shape] of Object.entries(SHAPES)) {
    const button = document.createElement('button');
    const glyph = document.createElement('span');
    glyph.className = 'glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = shape.glyph;
    button.append(glyph, shape.name);
    button.onclick = () => {
      if (!canAdd()) return;
      const x = clamp(target.x, -1000, 1000);
      const z = clamp(target.z, -1000, 1000);
      const spawnClearance = type === 'ragdoll' ? ragdollHeightBelowTorso + 0.2 : 1.6;
      let y = 3.2;
      // Stack spawns above any object already covering the spawn point.
      for (const entry of objects.values()) {
        for (const { body } of entry.parts) {
          body.updateAABB();
          const { lowerBound, upperBound } = body.aabb;
          if (x >= lowerBound.x - 1 && x <= upperBound.x + 1 && z >= lowerBound.z - 1 && z <= upperBound.z + 1) {
            y = Math.max(y, upperBound.y + spawnClearance);
          }
        }
      }
      selectObject(addObject(defaults(type, { name: shape.name + ' ' + nextId, position: [x, y, z] })));
      status('Added ' + shape.name.toLowerCase() + '.');
    };
    $('palette').append(button);
  }
  function field(label, key, options) {
    const wrapper = document.createElement('label');
    wrapper.append(label);
    if (options.wide) wrapper.className = 'wide';
    const input = document.createElement(options.choices ? 'select' : 'input');
    input.name = key;
    if (options.choices) {
      for (const [value, title] of options.choices) input.add(new Option(title, value));
    } else {
      input.type = options.type ?? 'number';
      input.required = true;
      if (input.type === 'number') {
        input.step = 'any';
        input.min = options.min;
        input.max = options.max;
      }
      if (input.type === 'text') input.maxLength = 48;
    }
    input.value = options.value;
    wrapper.append(input);
    $('fields').append(wrapper);
    return input;
  }
  function rounded(value) {
    return Number(value.toFixed(6));
  }
  function refreshEditor() {
    $('count').textContent = '(' + objects.size + ')';
    $('objects').replaceChildren();
    for (const [id, { data }] of objects) {
      const button = document.createElement('button');
      button.className = 'object';
      button.setAttribute('aria-pressed', String(id === selected));
      const color = document.createElement('span');
      color.className = 'swatch';
      color.style.backgroundColor = data.color;
      const name = document.createElement('span');
      name.textContent = data.name;
      const type = document.createElement('small');
      type.textContent = SHAPES[data.type].name + (data.fixed ? ' · Fixed' : '');
      button.append(color, name, type);
      button.onclick = () => selectObject(id);
      $('objects').append(button);
    }
    const entry = objects.get(selected);
    selectionBox.visible = Boolean(entry);
    $('empty').hidden = Boolean(entry);
    $('inspector').hidden = !entry;
    $('fields').replaceChildren();
    $('fields').oninput = null;
    refreshResizeSliders(entry);
    if (!entry) return;
    const { body, data } = entry;
    field('Name', 'name', { type: 'text', value: data.name, wide: true });
    field('Body', 'fixed', { choices: [['false', 'Dynamic'], ['true', 'Fixed']], value: String(data.fixed) });
    field('Color', 'color', { type: 'color', value: data.color });
    field('Mass control', 'mode', { choices: [['density', 'Density'], ['mass', 'Mass']], value: data.mode });
    for (const [key, value] of Object.entries(data.dimensions)) {
      field(dimensionLabel(key), key, { value, min: minDimension, max: maxDimension });
    }
    const density = field('Density (kg/m³)', 'density', { value: data.density, min: 0.00001, max: 10000000000 });
    const mass = field('Mass (kg)', 'mass', { value: data.mass, min: 0.00001, max: 10000000000 });
    field('Friction', 'friction', { value: data.friction, min: 0, max: 1 });
    field('Bounce', 'bounce', { value: data.bounce, min: 0, max: 1 });
    const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().copy(body.quaternion), 'XYZ');
    for (const axis of ['x', 'y', 'z']) {
      field(axis.toUpperCase() + ' position (m)', axis, { value: rounded(body.position[axis]), min: -1000000, max: 1000000 });
    }
    for (const axis of ['x', 'y', 'z']) {
      field(axis.toUpperCase() + ' rotation (°)', 'r' + axis, { value: rounded(euler[axis] / toRad), min: -3600, max: 3600 });
    }
    const form = $('inspector').elements;
    function updateReadout() {
      const sizes = Object.keys(data.dimensions);
      const volume = shapeVolume(data.type, Object.fromEntries(sizes.map(key => [key, form[key].valueAsNumber])));
      const byDensity = form.mode.value === 'density';
      density.disabled = !byDensity;
      mass.disabled = byDensity;
      if (byDensity) mass.value = Number.isFinite(volume * density.valueAsNumber) ? volume * density.valueAsNumber : '';
      else density.value = volume > 0 && Number.isFinite(mass.valueAsNumber) ? mass.valueAsNumber / volume : '';
      const tendency = waterDensity === 0 ? 'Water disabled'
        : density.valueAsNumber < waterDensity * 0.999 ? 'Floats'
        : density.valueAsNumber > waterDensity * 1.001 ? 'Sinks' : 'Near neutral';
      $('readout').textContent = volume > 0 ? volume.toFixed(3) + ' m³ · ' + (form.fixed.value === 'true' ? 'Fixed body' : tendency) : 'Enter valid dimensions.';
    }
    $('fields').oninput = updateReadout;
    updateReadout();
  }
  function dimensionLabel(key) {
    return key === 'scale' ? 'Scale (×)' : key[0].toUpperCase() + key.slice(1) + ' (m)';
  }
  function refreshResizeSliders(entry) {
    resizeSliders.replaceChildren();
    resizeSliders.hidden = true;
    if (!entry) return;
    for (const [key, value] of Object.entries(entry.data.dimensions)) {
      const label = document.createElement('label');
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = minDimension;
      slider.max = maxDimension;
      slider.step = 0.01;
      slider.value = value;
      slider.setAttribute('aria-label', dimensionLabel(key));
      const output = document.createElement('output');
      const unit = key === 'scale' ? '×' : ' m';
      output.value = rounded(value) + unit;
      slider.addEventListener('input', () => {
        resizeSelection(key, slider.valueAsNumber);
        output.value = slider.valueAsNumber + unit;
      });
      label.append(key[0].toUpperCase() + key.slice(1), slider, output);
      resizeSliders.append(label);
    }
  }
  function resizeSelection(key, size) {
    const entry = objects.get(selected);
    const { body, data } = entry;
    if (data.dimensions[key] === size) return;
    const rotation = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().copy(body.quaternion), 'XYZ');
    const resized = validateObject({
      ...data,
      dimensions: { ...data.dimensions, [key]: size }
    });
    resized.position = [body.position.x, body.position.y, body.position.z];
    resized.rotation = [rotation.x, rotation.y, rotation.z].map(value => value / toRad);
    if (data.type === 'ragdoll') resized.limbPose = captureLimbPose(entry);
    replaceObject(selected, resized, entry);
    $('inspector').elements[key].value = size;
    $('fields').oninput();
  }
  function replaceObject(id, data, previous) {
    removeObject(id);
    addObject(data, id, previous);
    world.broadphase.dirty = true;
  }
  function updateSelectionOverlay() {
    const entry = objects.get(selected);
    selectionBox.visible = Boolean(entry);
    if (!entry) {
      resizeSliders.hidden = true;
      return;
    }

    // Measure transformed vertices so rotating shapes and moving limbs both
    // affect the bounds. The helper reads this box during rendering.
    selectionBounds.setFromObject(entry.mesh, true);
    if (!$('showResizeSliders').checked) {
      resizeSliders.hidden = true;
      return;
    }

    camera.updateMatrixWorld();
    selectionBounds.getCenter(projectedCenter).project(camera);
    const { x, y, z } = projectedCenter;
    resizeSliders.hidden = Math.abs(x) > 1 || Math.abs(y) > 1 || z < -1 || z > 1;
    if (resizeSliders.hidden || resizeSliders.querySelector('input:active')) return;

    let bottom = y;
    const { min, max } = selectionBounds;
    for (const cx of [min.x, max.x]) {
      for (const cy of [min.y, max.y]) {
        for (const cz of [min.z, max.z]) {
          projectedCorner.set(cx, cy, cz).project(camera);
          if (projectedCorner.z >= -1 && projectedCorner.z <= 1) bottom = Math.min(bottom, projectedCorner.y);
        }
      }
    }
    const width = view.clientWidth;
    const height = view.clientHeight;
    const left = (x + 1) * width / 2 - resizeSliders.offsetWidth / 2;
    const top = (1 - bottom) * height / 2 + 6;
    resizeSliders.style.left = clamp(left, 6, width - resizeSliders.offsetWidth - 6) + 'px';
    resizeSliders.style.top = clamp(top, 6, height - resizeSliders.offsetHeight - 6) + 'px';
  }
  $('inspector').onsubmit = event => {
    event.preventDefault();
    const entry = objects.get(selected);
    const form = event.currentTarget.elements;
    const position = ['x', 'y', 'z'].map(key => form[key].valueAsNumber);
    const rotation = ['rx', 'ry', 'rz'].map(key => form[key].valueAsNumber);
    try {
      const data = validateObject({
        type: entry.data.type, name: form.name.value, color: form.color.value,
        fixed: form.fixed.value === 'true', mode: form.mode.value,
        density: form.density.valueAsNumber, mass: form.mass.valueAsNumber,
        friction: form.friction.valueAsNumber, bounce: form.bounce.valueAsNumber,
        dimensions: Object.fromEntries(Object.keys(entry.data.dimensions).map(key => [key, form[key].valueAsNumber])),
        position, rotation
      });
      // An untouched pose field follows the current simulated pose.
      ['x', 'y', 'z'].forEach((axis, index) => {
        if (!form[axis].dataset.edited) data.position[index] = entry.body.position[axis];
      });
      if (!['rx', 'ry', 'rz'].some(key => form[key].dataset.edited)) {
        const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().copy(entry.body.quaternion), 'XYZ');
        data.rotation = [euler.x, euler.y, euler.z].map(value => value / toRad);
      }
      if (data.type === 'ragdoll') data.limbPose = captureLimbPose(entry);
      replaceObject(selected, data, entry);
      refreshEditor();
      status('Updated ' + data.name + '.');
    } catch (error) {
      status(error.message);
    }
  };
  $('fields').addEventListener('input', event => {
    event.target.dataset.edited = 'true';
  });
  function deleteSelection() {
    if (!objects.has(selected)) return;
    removeObject(selected);
    selectObject(null);
    status('Deleted object.');
  }
  $('remove').onclick = deleteSelection;
  $('duplicate').onclick = () => {
    if (!canAdd()) return;
    const entry = objects.get(selected);
    const { body, data } = entry;
    const rotation = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().copy(body.quaternion), 'XYZ');
    const objectHeight = data.type === 'ragdoll'
      ? new THREE.Box3().setFromObject(entry.mesh).getSize(new THREE.Vector3()).y
      : body.boundingRadius * 2;
    selectObject(addObject({
      ...data, name: (data.name.slice(0, 43) + ' copy'),
      ...(data.type === 'ragdoll' && { limbPose: captureLimbPose(entry) }),
      position: [body.position.x, body.position.y + objectHeight + 0.25, body.position.z],
      rotation: [rotation.x / toRad, rotation.y / toRad, rotation.z / toRad]
    }));
    status('Duplicated object.');
  };
  for (const [id, max] of [['gravity', 50], ['waterDensity', 20000]]) {
    $(id).addEventListener('change', event => {
      const input = event.currentTarget;
      try {
        const value = numberInRange(input.valueAsNumber, 0, max, id === 'gravity' ? 'Gravity' : 'Water density');
        if (id === 'gravity') world.gravity.y = -value;
        else waterDensity = value;
        wakeObjects();
        $('fields').oninput?.();
      } catch (error) {
        input.value = id === 'gravity' ? -world.gravity.y : waterDensity;
        status(error.message);
      }
    });
  }

  $('islandRadius').addEventListener('change', event => {
    const input = event.currentTarget;
    try {
      setIslandRadius(numberInRange(input.valueAsNumber, 2, maxIslandRadius, 'Island radius'));
    } catch (error) {
      input.value = islandRadius;
      status(error.message);
    }
  });

  // Simulation transport and viewport interaction.
  function updateTransport() {
    $('play').textContent = playing ? 'Pause' : 'Run';
    $('state').textContent = playing ? '● Simulating' : 'Ⅱ Paused';
    $('step').disabled = playing;
    $('rewind').disabled = !checkpoint;
  }
  function setPlaying(value) {
    if (value && !checkpoint) checkpoint = snapshot();
    playing = value;
    accumulator = 0;
    updateTransport();
  }
  $('play').onclick = () => {
    setPlaying(!playing);
    if (!playing) refreshEditor();
  };
  $('step').onclick = () => {
    if (!checkpoint) checkpoint = snapshot();
    tick();
    refreshEditor();
    updateTransport();
  };
  $('rewind').onclick = () => {
    if (!checkpoint) return;
    replaceLevel(checkpoint);
    status('Restored the simulation starting layout.');
  };
  $('demo').onclick = () => {
    if (objects.size && !confirm('Replace the current layout with the demo?')) return;
    replaceLevel(demoLevel());
    status('Restored demo.');
  };
  $('clear').onclick = () => {
    if (objects.size && !confirm('Remove all objects from this level?')) return;
    replaceLevel({ ...snapshot(), objects: [] });
    status('Cleared the level.');
  };
  $('save').onclick = downloadLevel;
  $('load').onclick = () => $('file').click();
  $('camera').onclick = resetCamera;
  document.addEventListener('keydown', event => {
    if (event.repeat || event.target.closest('input, select, button, summary, textarea, [contenteditable]')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      $('play').click();
    }
    if (event.key === 'Delete') deleteSelection();
  });

  const canvas = renderer.domElement;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const cameraRight = new THREE.Vector3();
  const cameraUp = new THREE.Vector3();
  const cameraForward = new THREE.Vector3();
  const objectPosition = new THREE.Vector3();
  let dragStart = null;

  function objectUnderPointer(event) {
    const bounds = canvas.getBoundingClientRect();
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects([island, ...Array.from(objects.values(), entry => entry.mesh)], true);
    return hits[0]?.object.userData.id ?? null;
  }

  function dragObject(entry, dx, dy, moveInDepth) {
    const { body } = entry;
    camera.getWorldDirection(cameraForward);
    objectPosition.copy(body.position);
    const depth = objectPosition.sub(camera.position).dot(cameraForward);
    // Convert screen pixels to world units at the object's current depth.
    const unitsPerPixel = 2 * Math.max(camera.near, depth) * Math.tan(camera.fov * toRad / 2) / canvas.clientHeight;
    objectPosition.copy(body.position);
    if (moveInDepth) {
      // Keep the object's origin in front of the camera when pulling it closer.
      const travel = Math.max(camera.near * 2 - depth, -dy * unitsPerPixel);
      objectPosition.addScaledVector(cameraForward, travel);
    } else {
      cameraRight.setFromMatrixColumn(camera.matrixWorld, 0);
      cameraUp.setFromMatrixColumn(camera.matrixWorld, 1);
      objectPosition.addScaledVector(cameraRight, dx * unitsPerPixel);
      objectPosition.addScaledVector(cameraUp, -dy * unitsPerPixel);
    }

    objectPosition.clampScalar(-1000000, 1000000).sub(body.position);
    for (const part of entry.parts) {
      const partBody = part.body;
      partBody.position.x += objectPosition.x;
      partBody.position.y += objectPosition.y;
      partBody.position.z += objectPosition.z;
      partBody.aabbNeedsUpdate = true;
      partBody.wakeUp();
    }
    world.broadphase.dirty = true;
    syncMesh(entry);
    const form = $('inspector').elements;
    for (const axis of ['x', 'y', 'z']) {
      form[axis].value = rounded(body.position[axis]);
      delete form[axis].dataset.edited;
    }
  }
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    if (dragStart?.object) return;
    distance = clamp(distance * Math.exp(event.deltaY * 0.001), 5, maxCameraDistance());
    updateCamera();
  }, { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (dragStart) return;
    const object = !playing && event.button === 0 && event.pointerType === 'mouse'
      && selected !== null && objectUnderPointer(event) === selected ? objects.get(selected) : null;
    dragStart = { id: event.pointerId, x: event.clientX, y: event.clientY, button: event.button, moved: false, object };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (dragStart?.id !== event.pointerId) return;
    const dx = event.clientX - dragStart.x;
    const dy = event.clientY - dragStart.y;
    if (!dragStart.moved && Math.hypot(dx, dy) < 4) return;
    dragStart.moved = true;
    dragStart.x = event.clientX;
    dragStart.y = event.clientY;
    if (dragStart.object) {
      if (!playing && objects.get(selected) === dragStart.object) {
        canvas.style.cursor = 'grabbing';
        dragObject(dragStart.object, dx, dy, event.shiftKey);
      }
      return;
    }
    if (dragStart.button === 2 || dragStart.button === 1) {
      cameraRight.setFromMatrixColumn(camera.matrixWorld, 0);
      cameraUp.setFromMatrixColumn(camera.matrixWorld, 1);
      target.addScaledVector(cameraRight, -dx * distance * 0.0014);
      target.addScaledVector(cameraUp, dy * distance * 0.0014);
      target.clampScalar(-1000, 1000);
    } else {
      azimuth -= dx * 0.007;
      elevation = clamp(elevation + dy * 0.007, 0.08, 1.52);
    }
    updateCamera();
  });
  function endDrag() {
    dragStart = null;
    canvas.style.cursor = '';
  }
  canvas.addEventListener('pointerup', event => {
    if (dragStart?.id !== event.pointerId) return;
    if (!dragStart.moved && dragStart.button === 0) {
      selectObject(objectUnderPointer(event));
    }
    endDrag();
  });
  canvas.addEventListener('lostpointercapture', endDrag);

  import('./accounts.js').then(({ connectAccounts }) => connectAccounts(snapshot, level => replaceLevel(validateLevel(level)))).catch(error => status(error.message));
  replaceLevel(demoLevel());
  let lastFrame = performance.now();
  function animate(now) {
    const elapsed = Math.min((now - lastFrame) / 1000, 0.10);
    lastFrame = now;
    if (playing) {
      accumulator += elapsed;
      while (accumulator >= timestep) {
        tick();
        accumulator -= timestep;
      }
    }
    for (const entry of objects.values()) syncMesh(entry);
    updateSelectionOverlay();
    ocean.material.uniforms.time.value = now / 1000;
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}