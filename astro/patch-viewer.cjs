// Makes prismarine-viewer's third-person camera a chase camera. Run once at image build, after npm ci.
//
// In third person (firstPerson: false) the viewer draws the bot as a player and gives the browser an orbit
// camera, but it places that camera once, on the first position, and never moves it: the bot walks out of
// the picture. After this patch the camera stays behind the bot, 7 blocks back and 8 up, looking down on
// it (steep enough to see it under most tree canopies). It follows the bot and swings round behind it as it
// turns, easing a sixth of the way each update so a quick glance does not whip the view. Scroll zoom and
// the viewer's dragged height are kept; a sideways drag eases back behind the bot.
//
// The client ships minified (public/index.js), so this replaces one exact statement of prismarine-viewer
// 1.33.0's lib/index.js and fails the build if it is not there. patch-package would have to carry the whole
// 1.2 MB line twice. In that statement t is the bot's position, r its yaw, h the OrbitControls and u the
// viewer. Mineflayer's yaw faces (-sin r, -cos r) on x and z, so behind the bot is (sin r, cos r).
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'node_modules', 'prismarine-viewer', 'public', 'index.js');

// lib/index.js: if (pos.y > 0 && firstPositionUpdate) { controls.target.set(...); camera.position.set(x, y + 20, z + 20); ... }
const original = 'if(t.y>0&&s&&(h.target.set(t.x,t.y,t.z),u.camera.position.set(t.x,t.y+20,t.z+20),h.update(),s=!1),i){';
const chase = [
  '(function(){',
  'var c=u.camera.position,g=h.target,dy=c.y-g.y,d=Math.hypot(c.x-g.x,c.z-g.z)||7,',
  'a=Math.atan2(c.x-g.x,c.z-g.z),b=typeof r=="number"?r:a,',
  'e=((b-a)%(2*Math.PI)+3*Math.PI)%(2*Math.PI)-Math.PI;',
  'a+=e/6;',
  'g.set(t.x,t.y+1,t.z);',
  'c.set(t.x+Math.sin(a)*d,t.y+1+dy,t.z+Math.cos(a)*d);',
  'h.update()',
  '})()',
].join('');
const patched =
  'if(s?t.y>0&&(h.target.set(t.x,t.y+1,t.z),' +
  'u.camera.position.set(t.x+Math.sin(r||0)*7,t.y+9,t.z+Math.cos(r||0)*7),h.update(),s=!1)' +
  `:${chase},i){`;

// The bot's outfit in the viewer: astro/skins/ACTIVE names a 64x64 skin in astro/skins (santa for Christmas).
// Only the 3D view changes; the game itself sees an offline player.
const skins = path.join(__dirname, 'skins');
const active = fs.existsSync(path.join(skins, 'ACTIVE')) ? fs.readFileSync(path.join(skins, 'ACTIVE'), 'utf8').trim() : '';
if (active && active !== 'default') {
  const skin = path.join(skins, `${active}.png`);
  if (!fs.existsSync(skin)) {
    console.error(`patch-viewer: astro/skins/ACTIVE names ${active}, but astro/skins/${active}.png is missing`);
    process.exit(1);
  }
  fs.copyFileSync(skin, path.join(__dirname, '..', 'node_modules', 'prismarine-viewer', 'public', 'textures', '1.16.4', 'entity', 'steve.png'));
  console.log(`patch-viewer: the bot wears the ${active} skin`);
}

const src = fs.readFileSync(file, 'utf8');
if (src.includes(patched)) {
  console.log('patch-viewer: already patched');
} else if (src.split(original).length === 2) {
  fs.writeFileSync(file, src.replace(original, patched));
  console.log('patch-viewer: the third-person camera chases the bot');
} else {
  console.error('patch-viewer: the camera code is not where prismarine-viewer 1.33.0 has it. Was the package upgraded?');
  process.exit(1);
}

module.exports = { original, patched };
