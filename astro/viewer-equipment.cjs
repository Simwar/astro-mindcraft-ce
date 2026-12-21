// Draws what the bot holds and wears in the browser's third-person view. Served to the page as astro-equipment.js.
//
// prismarine-viewer 1.33.0 draws every player as a bare model: it never sends or draws equipment. Our patch to its
// server (patches/prismarine-viewer+1.33.0.patch, lib/mineflayer.js) sends the item names on an 'equipment' socket
// event: { hand, head, chest, legs, feet }. astro/patch-viewer.cjs serves this file before the viewer's minified
// client and adds two calls to that client: window.astroView.socket(socket) when it connects, and
// window.astroView.botMesh(mesh) when it makes the bot's model. Only the browser view changes: the bot's own
// screenshots (src/agent/vision/camera.js) don't load this page.
//
// Armor is drawn the way Minecraft draws it: the body's boxes made a little bigger (1 pixel for helmet, chestplate
// and boots, half a pixel for leggings) and wearing the armor texture. cubeGeometry copies the viewer's own cube
// builder (viewer/lib/entity/Entity.js, addCube) so the armor lines up with the model; the boxes and their texture
// coordinates come from the player model (viewer/lib/entity/entities.json). The held item is the item's picture,
// flat, in the right hand; a block is a small cube.
(function () {
  const TEXTURES = 'textures/1.16.4';

  // The player model's boxes, in its pixel space: y up from the feet, the face on -z. The viewer draws the model
  // mirrored, so the boxes it calls right are on the bot's left (x negative) and the bot's right hand is at x 4 to 8.
  const PARTS = {
    head: { origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] },
    body: { origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] },
    rightArm: { origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 16] },
    leftArm: { origin: [4, 12, -2], size: [4, 12, 4], uv: [40, 16], mirror: true },
    rightLeg: { origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 16] },
    leftLeg: { origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [0, 16], mirror: true },
  };

  // Which boxes each armor slot covers, which of the two armor textures it uses and how much bigger it is.
  const SLOTS = {
    head: { layer: 1, inflate: 1, parts: ['head'] },
    chest: { layer: 1, inflate: 1, parts: ['body', 'rightArm', 'leftArm'] },
    legs: { layer: 2, inflate: 0.5, parts: ['body', 'rightLeg', 'leftLeg'] },
    feet: { layer: 1, inflate: 1, parts: ['rightLeg', 'leftLeg'] },
  };

  const LEATHER = 0xa06540; // undyed leather; the item name doesn't carry a dye

  /** The armor texture an item wears in a slot, or null if it isn't armor the model can show. */
  function armorTexture(item, slot) {
    if (!item || !SLOTS[slot]) return null;
    const layer = SLOTS[slot].layer;
    if (item === 'turtle_helmet') return slot === 'head' ? { url: `${TEXTURES}/models/armor/turtle_layer_1.png` } : null;
    const m = /^(leather|chainmail|iron|golden|diamond|netherite)_(helmet|chestplate|leggings|boots)$/.exec(item);
    if (!m) return null; // an elytra, a carved pumpkin, a head: not drawn
    const fits = { helmet: 'head', chestplate: 'chest', leggings: 'legs', boots: 'feet' }[m[2]];
    if (fits !== slot) return null;
    const material = m[1] === 'golden' ? 'gold' : m[1];
    const url = `${TEXTURES}/models/armor/${material}_layer_${layer}.png`;
    if (material !== 'leather') return { url };
    return { url, tint: LEATHER, overlay: `${TEXTURES}/models/armor/leather_layer_${layer}_overlay.png` };
  }

  /** Where an item's picture is, from the viewer's items_textures.json ('block/x' pictures live in blocks/). */
  function itemTexture(item, table) {
    const entry = table && table[item];
    let path = entry ? entry.replace(/^minecraft:/, '') : `items/${item}`;
    if (path.startsWith('block/')) path = `blocks/${path.slice('block/'.length)}`;
    return { url: `${TEXTURES}/${path}.png`, block: path.startsWith('blocks/') && !/torch|lantern|sapling|flower|rail|ladder/.test(item) };
  }

  // ---- The viewer's cube builder (Entity.js), without the skinning -------------------------------------------

  const FACES = {
    up: { dir: [0, 1, 0], u0: [0, 0, 1], v0: [0, 0, 0], u1: [1, 0, 1], v1: [0, 0, 1], corners: [[0, 1, 1, 0, 0], [1, 1, 1, 1, 0], [0, 1, 0, 0, 1], [1, 1, 0, 1, 1]] },
    down: { dir: [0, -1, 0], u0: [1, 0, 1], v0: [0, 0, 0], u1: [2, 0, 1], v1: [0, 0, 1], corners: [[1, 0, 1, 0, 0], [0, 0, 1, 1, 0], [1, 0, 0, 0, 1], [0, 0, 0, 1, 1]] },
    east: { dir: [1, 0, 0], u0: [0, 0, 0], v0: [0, 0, 1], u1: [0, 0, 1], v1: [0, 1, 1], corners: [[1, 1, 1, 0, 0], [1, 0, 1, 0, 1], [1, 1, 0, 1, 0], [1, 0, 0, 1, 1]] },
    west: { dir: [-1, 0, 0], u0: [1, 0, 1], v0: [0, 0, 1], u1: [1, 0, 2], v1: [0, 1, 1], corners: [[0, 1, 0, 0, 0], [0, 0, 0, 0, 1], [0, 1, 1, 1, 0], [0, 0, 1, 1, 1]] },
    north: { dir: [0, 0, -1], u0: [0, 0, 1], v0: [0, 0, 1], u1: [1, 0, 1], v1: [0, 1, 1], corners: [[1, 0, 0, 0, 1], [0, 0, 0, 1, 1], [1, 1, 0, 0, 0], [0, 1, 0, 1, 0]] },
    south: { dir: [0, 0, 1], u0: [1, 0, 2], v0: [0, 0, 1], u1: [2, 0, 2], v1: [0, 1, 1], corners: [[0, 0, 1, 0, 1], [1, 0, 1, 1, 1], [0, 1, 1, 0, 0], [1, 1, 1, 1, 0]] },
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  /** Positions, normals, texture coordinates and indices for boxes, as the viewer builds them. */
  function cubeGeometry(cubes, texWidth, texHeight) {
    const out = { positions: [], normals: [], uvs: [], indices: [] };
    for (const cube of cubes) {
      const inflate = cube.inflate || 0;
      for (const [name, face] of Object.entries(FACES)) {
        // A mirrored box (the left arm and leg) takes its sides' pictures from the opposite side, flipped.
        const picture = cube.mirror && (name === 'east' || name === 'west') ? FACES[name === 'east' ? 'west' : 'east'] : face;
        const first = out.positions.length / 3;
        const us = [];
        for (const pos of face.corners) {
          out.positions.push(
            cube.origin[0] + pos[0] * cube.size[0] + (pos[0] ? inflate : -inflate),
            cube.origin[1] + pos[1] * cube.size[1] + (pos[1] ? inflate : -inflate),
            cube.origin[2] + pos[2] * cube.size[2] + (pos[2] ? inflate : -inflate),
          );
          out.normals.push(...face.dir);
          us.push(cube.uv[0] + dot(pos[3] ? picture.u1 : picture.u0, cube.size));
          out.uvs.push(0, (cube.uv[1] + dot(pos[4] ? picture.v1 : picture.v0, cube.size)) / texHeight);
        }
        const [lo, hi] = [Math.min(...us), Math.max(...us)];
        us.forEach((u, i) => (out.uvs[(first + i) * 2] = (cube.mirror ? lo + hi - u : u) / texWidth));
        out.indices.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
      }
    }
    return out;
  }

  // ---- Drawing -------------------------------------------------------------------------------------------------

  const textures = {};
  function texture(url, flipY) {
    const key = `${url}|${flipY}`;
    if (!textures[key]) {
      const t = new THREE.TextureLoader().load(url);
      t.magFilter = THREE.NearestFilter;
      t.minFilter = THREE.NearestFilter;
      t.flipY = flipY;
      textures[key] = t;
    }
    return textures[key];
  }

  function armorMesh(slot, url, tint, offset) {
    const { inflate, parts } = SLOTS[slot];
    const g = cubeGeometry(parts.map((p) => ({ ...PARTS[p], inflate })), 64, 32);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(g.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(g.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(g.uvs, 2));
    geometry.setIndex(g.indices);
    const material = new THREE.MeshLambertMaterial({ map: texture(url, false), transparent: true, alphaTest: 0.1, color: tint ?? 0xffffff });
    // Leather's overlay sits on the dyed layer: pull it forward so the two don't flicker.
    if (offset) Object.assign(material, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    return new THREE.Mesh(geometry, material);
  }

  function heldMesh(item, table) {
    const { url, block } = itemTexture(item, table);
    if (block) {
      const material = new THREE.MeshLambertMaterial({ map: texture(url, true), transparent: true, alphaTest: 0.1 });
      const cube = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 6), material);
      cube.position.set(6, 10, -4); // in front of the right fist
      cube.rotation.y = Math.PI / 4;
      return cube;
    }
    const material = new THREE.MeshLambertMaterial({ map: texture(url, true), transparent: true, alphaTest: 0.1, side: THREE.DoubleSide });
    const sprite = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), material);
    // Turned mostly towards the back, so the chase camera behind the bot sees it: the picture's right (a tool's
    // head) points out to the bot's right and a little forward, and its bottom left (the handle, 1.5 pixels in
    // from the corner) sits in the fist at the bottom of the right arm (x 6, y 12, z 0).
    sprite.rotation.y = Math.PI / 6;
    sprite.position.set(6 + 4.5 * Math.cos(Math.PI / 6), 12 + 4.5, -4.5 * Math.sin(Math.PI / 6));
    return sprite;
  }

  let table = null; // items_textures.json as { name: texture }
  let model = null; // the bot's model, from the viewer
  let worn = null; // the last equipment the server sent
  let group = null; // what we added to the model

  function clear() {
    if (!group) return;
    group.parent?.remove(group);
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose(); // textures stay cached: the same few come back
    });
    group = null;
  }

  function draw() {
    clear();
    if (!model || !worn) return;
    group = new THREE.Group();
    group.scale.set(1 / 16, 1 / 16, 1 / 16); // the model is built in pixels, as the viewer's is
    for (const slot of Object.keys(SLOTS)) {
      const armor = armorTexture(worn[slot], slot);
      if (!armor) continue;
      group.add(armorMesh(slot, armor.url, armor.tint));
      if (armor.overlay) group.add(armorMesh(slot, armor.overlay, undefined, true));
    }
    if (worn.hand) group.add(heldMesh(worn.hand, table));
    model.add(group);
  }

  // In node (tests) there is no page: only the functions above are exported.
  if (typeof module !== 'undefined') module.exports = { armorTexture, itemTexture, cubeGeometry };
  if (typeof window === 'undefined') return;

  fetch(`${TEXTURES}/items_textures.json`)
    .then((r) => r.json())
    .then((list) => {
      table = Object.fromEntries(list.filter((e) => e.texture).map((e) => [e.name, e.texture]));
      draw();
    })
    .catch(() => {}); // without the table, items fall back to items/<name>.png

  window.astroView = {
    socket(socket) {
      socket.on('equipment', (e) => {
        worn = e;
        draw();
      });
      // The server turns pages away once too many watch (VIEWER_MAX_CONNECTIONS): say so instead of a blank view.
      socket.on('full', () => {
        const note = document.createElement('div');
        note.textContent = 'Too many people are watching right now. Reload in a minute.';
        note.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;' +
          'font:16px sans-serif;color:#fff;background:rgba(0,0,0,.7);z-index:10';
        document.body.appendChild(note);
      });
    },
    botMesh(mesh) {
      model = mesh;
      draw();
    },
  };
})();
