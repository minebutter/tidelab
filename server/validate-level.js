  const SHAPES = {
    box:       { name: 'Box', glyph: '■', dimensions: { width: 1.8, height: 1.5, depth: 1.8 }, color: '#ffab52' },
    sphere:    { name: 'Sphere', glyph: '●', dimensions: { radius: 0.9 }, color: '#ee7568' },
    cylinder:  { name: 'Cylinder', glyph: '⬒', dimensions: { radius: 0.8, height: 1.8 }, color: '#58b9ed' },
    cone:      { name: 'Cone', glyph: '▲', dimensions: { radius: 1, height: 2 }, color: '#ffd677' },
    wedge:     { name: 'Wedge', glyph: '◢', dimensions: { width: 2.2, height: 1.4, depth: 1.8 }, color: '#e9a9ef' },
    pyramid:   { name: 'Pyramid', glyph: '◆', dimensions: { width: 2, height: 2, depth: 2 }, color: '#bb9bf4' }
  };

const maxObjects = 150;
  function shapeVolume(type, d) {
    switch (type) {
      case 'box': return d.width * d.height * d.depth;
      case 'sphere': return 4 * Math.PI * d.radius ** 3 / 3;
      case 'cylinder': return Math.PI * d.radius ** 2 * d.height;
      case 'cone': return Math.PI * d.radius ** 2 * d.height / 3;
      case 'wedge': return d.width * d.height * d.depth / 2;
      case 'pyramid': return d.width * d.height * d.depth / 3;
    }
  }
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
      dimensions[key] = numberInRange(value.dimensions?.[key], 0.15, 15, key);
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
    return {
      type: value.type, name: value.name.trim(), dimensions, color: value.color,
      fixed: value.fixed, mode: value.mode,
      density: value.mode === 'density' ? amount : amount / volume,
      mass: value.mode === 'mass' ? amount : amount * volume,
      friction: numberInRange(value.friction, 0, 1, 'Friction'),
      bounce: numberInRange(value.bounce, 0, 1, 'Bounce'),
      position: [...value.position], rotation: [...value.rotation]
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
      objects: level.objects.map(validateObject)
    };
  }

export { validateLevel };
