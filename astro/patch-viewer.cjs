// Changes prismarine-viewer's browser client: a chase camera, the bot's outfit, and what it holds and wears.
// Run once at image build, after npm ci: `node astro/patch-viewer.cjs [public dir]` (the dir is for tests).
//
// Camera. In third person (firstPerson: false) the viewer draws the bot as a player and gives the browser an orbit
// camera, but it places that camera once, on the first position, and never moves it: the bot walks out of
// the picture. After this patch the camera stays behind the bot, 7 blocks back and 8 up, looking down on
// it (steep enough to see it under most tree canopies). It follows the bot and swings round behind it as it
// turns, easing a sixth of the way each update so a quick glance does not whip the view. Scroll zoom and
// the viewer's dragged height are kept. A drag pauses the swing: while someone drags the view, and for
// HOLD_MS after they let go, the camera keeps their angle and only moves with the bot. Then it eases back
// behind the bot. The OrbitControls fire 'start' on pointer or touch down and 'end' on release (and around
// a scroll zoom, which pauses the swing too).
//
// Equipment. The viewer never draws what a player holds or wears. astro/viewer-equipment.cjs does, for the bot:
// it is served as astro-equipment.js before the client, and two calls in the client hand it the socket (our
// patch to the viewer's server sends 'equipment' on it) and the bot's model.
//
// The client ships minified (public/index.js), so this replaces exact statements of prismarine-viewer
// 1.33.0's lib/index.js and fails the build if one is not there. patch-package would have to carry the whole
// 1.2 MB line twice. In those statements o is the socket, t the bot's position, r its yaw, h the
// OrbitControls, u the viewer, a the Entity class and e the bot's model. Mineflayer's yaw faces
// (-sin r, -cos r) on x and z, so behind the bot is (sin r, cos r).
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'node_modules', 'prismarine-viewer', 'public');

// lib/index.js: if (pos.y > 0 && firstPositionUpdate) { controls.target.set(...); camera.position.set(x, y + 20, z + 20); ... }
const original = 'if(t.y>0&&s&&(h.target.set(t.x,t.y,t.z),u.camera.position.set(t.x,t.y+20,t.z+20),h.update(),s=!1),i){';
const HOLD_MS = 5000;
const chase = [
  '(function(){',
  'var c=u.camera.position,g=h.target,dy=c.y-g.y,d=Math.hypot(c.x-g.x,c.z-g.z)||7,',
  'a=Math.atan2(c.x-g.x,c.z-g.z),b=typeof r=="number"?r:a,',
  'e=((b-a)%(2*Math.PI)+3*Math.PI)%(2*Math.PI)-Math.PI;',
  // Once: a drag holds the swing until HOLD_MS after it ends.
  'h.astroHold===void 0&&(h.astroHold=0,',
  'h.addEventListener("start",function(){h.astroHold=1/0}),',
  `h.addEventListener("end",function(){h.astroHold=Date.now()+${HOLD_MS}}));`,
  'Date.now()<h.astroHold||(a+=e/6);',
  'g.set(t.x,t.y+1,t.z);',
  'c.set(t.x+Math.sin(a)*d,t.y+1+dy,t.z+Math.cos(a)*d);',
  'h.update()',
  '})()',
].join('');
const patched =
  'if(s?t.y>0&&(h.target.set(t.x,t.y+1,t.z),' +
  'u.camera.position.set(t.x+Math.sin(r||0)*7,t.y+9,t.z+Math.cos(r||0)*7),h.update(),s=!1)' +
  `:${chase},i){`;

const edits = [
  { what: 'the third-person camera chases the bot', original, patched },
  {
    // const socket = io({ path: ... }); let firstPositionUpdate = true
    what: 'the equipment script gets the socket',
    original: 'o=i(8007)({path:window.location.pathname+"socket.io"});let s=!0;',
    patched: 'o=i(8007)({path:window.location.pathname+"socket.io"});let s=!0;window.astroView&&window.astroView.socket(o);',
  },
  {
    // if (!botMesh) { botMesh = new Entity('1.16.4', 'player', viewer.scene).mesh; viewer.scene.add(botMesh) }
    what: "the equipment script gets the bot's model",
    original: 'e||(e=new a("1.16.4","player",u.scene).mesh,u.scene.add(e))',
    patched: 'e||(e=new a("1.16.4","player",u.scene).mesh,u.scene.add(e),window.astroView&&window.astroView.botMesh(e))',
  },
  {
    // public/index.html: the equipment script loads first, so window.astroView is there when the client starts.
    file: 'index.html',
    what: 'the page loads the equipment script',
    original: '<script type="text/javascript" src="index.js"></script>',
    patched: '<script type="text/javascript" src="astro-equipment.js"></script>\n    <script type="text/javascript" src="index.js"></script>',
  },
];

function fail(message) {
  console.error(`patch-viewer: ${message}`);
  process.exit(1);
}

function patchViewer(publicDir = PUBLIC) {
  // The bot's outfit in the viewer: astro/skins/ACTIVE names a 64x64 skin in astro/skins (santa for Christmas).
  // Only the 3D view changes; the game itself sees an offline player.
  const skins = path.join(__dirname, 'skins');
  const active = fs.existsSync(path.join(skins, 'ACTIVE')) ? fs.readFileSync(path.join(skins, 'ACTIVE'), 'utf8').trim() : '';
  if (active && active !== 'default') {
    const skin = path.join(skins, `${active}.png`);
    if (!fs.existsSync(skin)) fail(`astro/skins/ACTIVE names ${active}, but astro/skins/${active}.png is missing`);
    fs.copyFileSync(skin, path.join(publicDir, 'textures', '1.16.4', 'entity', 'steve.png'));
    console.log(`patch-viewer: the bot wears the ${active} skin`);
  }

  fs.copyFileSync(path.join(__dirname, 'viewer-equipment.cjs'), path.join(publicDir, 'astro-equipment.js'));

  for (const edit of edits) {
    const file = path.join(publicDir, edit.file || 'index.js');
    const src = fs.readFileSync(file, 'utf8');
    if (src.includes(edit.patched)) {
      console.log(`patch-viewer: already patched: ${edit.what}`);
    } else if (src.split(edit.original).length === 2) {
      fs.writeFileSync(file, src.replace(edit.original, edit.patched));
      console.log(`patch-viewer: ${edit.what}`);
    } else {
      fail(`can't find where prismarine-viewer 1.33.0 has this (${edit.what}) in ${edit.file || 'index.js'}. Was the package upgraded?`);
    }
  }
}

if (require.main === module) patchViewer(process.argv[2]);

module.exports = { original, patched, chase, HOLD_MS, edits, patchViewer };
