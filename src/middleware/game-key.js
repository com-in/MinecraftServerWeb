const { safeCompare } = require('./security');
const { settingsStmts } = require('../models/db');

function validGameKey(key) {
    return typeof key === 'string' && /^[!-~]{32,256}$/.test(key);
}

function verifyGameKey(req) {
    // An invalid explicit override must never silently reactivate a previous key.
    const key = process.env.GAME_API_KEY || settingsStmts.get('game_api_key');
    return validGameKey(key) && safeCompare(req.headers['x-api-key'], key);
}

module.exports = { validGameKey, verifyGameKey };
