// Makes prismarine-viewer's third-person camera follow the bot. Run once at image build, after npm ci.
//
// In third person (firstPerson: false) the viewer draws the bot as a player and gives the browser an orbit
// camera, but it places that camera once, on the first position, and never moves it: the bot walks out of
// the picture. After this patch the camera starts 8 blocks behind and 6 above the bot and moves with it,
// keeping whatever angle and zoom the viewer has dragged to.
//
// The client ships minified (public/index.js), so this replaces one exact statement of prismarine-viewer
// 1.33.0's lib/index.js and fails the build if it is not there. patch-package would have to carry the whole
// 1.2 MB line twice.
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'node_modules', 'prismarine-viewer', 'public', 'index.js');

// lib/index.js: if (pos.y > 0 && firstPositionUpdate) { controls.target.set(...); camera.position.set(x, y + 20, z + 20); ... }
const original = 'if(t.y>0&&s&&(h.target.set(t.x,t.y,t.z),u.camera.position.set(t.x,t.y+20,t.z+20),h.update(),s=!1),i){';
const patched =
  'if(s?t.y>0&&(h.target.set(t.x,t.y+1,t.z),u.camera.position.set(t.x,t.y+7,t.z+8),h.update(),s=!1)' +
  ':(u.camera.position.x+=t.x-h.target.x,u.camera.position.y+=t.y+1-h.target.y,u.camera.position.z+=t.z-h.target.z,' +
  'h.target.set(t.x,t.y+1,t.z),h.update()),i){';

const src = fs.readFileSync(file, 'utf8');
if (src.includes(patched)) {
  console.log('patch-viewer: already patched');
} else if (src.split(original).length === 2) {
  fs.writeFileSync(file, src.replace(original, patched));
  console.log('patch-viewer: the third-person camera follows the bot');
} else {
  console.error('patch-viewer: the camera code is not where prismarine-viewer 1.33.0 has it. Was the package upgraded?');
  process.exit(1);
}
