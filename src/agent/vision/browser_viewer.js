import settings from '../settings.js';
import prismarineViewer from 'prismarine-viewer';
const mineflayerViewer = prismarineViewer.mineflayer;

// Chunks around the bot that each page of the view loads (the viewer's default is 6). Every page gets its own
// copy of the world view in the bot's process, so a shorter one keeps many watchers from slowing the bot.
export const VIEW_DISTANCE = 4;

export function addBrowserViewer(bot, count_id) {
    if (settings.render_bot_view)
        mineflayerViewer(bot, { port: 3000+count_id, firstPerson: settings.render_bot_view_camera !== 'third', viewDistance: VIEW_DISTANCE });
}