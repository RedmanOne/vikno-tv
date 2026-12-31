"use strict";

// IPTV: playlists of TV channels (M3U files) that the person adds by address.

const fetch = require('node-fetch');
const store = require('./store.js');

const LOAD_TIMEOUT_MS = 20000;
const MAX_PLAYLIST_BYTES = 30 * 1024 * 1024;
const CACHE_MS = 10 * 60 * 1000;

const cache = {};   // playlist id -> { time, channels }

// Exported for tests.
function parseM3u(text) {
    const channels = [];
    const lines = String(text).split(/\r?\n/);
    let pending = null;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        if (line.indexOf('#EXTINF') === 0) {
            // The name follows the first comma after the quoted attributes; it may hold commas itself.
            const bare = line.replace(/"[^"]*"/g, m => m.replace(/,/g, ' '));
            const comma = bare.indexOf(',');
            const logo = /tvg-logo="([^"]*)"/i.exec(line);
            const group = /group-title="([^"]*)"/i.exec(line);
            pending = {
                name: comma !== -1 ? line.slice(comma + 1).trim() : '',
                group: group ? group[1].trim() : '',
                logo: logo && /^https?:\/\//i.test(logo[1]) ? logo[1] : ''
            };
        } else if (line.indexOf('#EXTGRP:') === 0) {
            if (pending && !pending.group) pending.group = line.slice(8).trim();
        } else if (line.charAt(0) !== '#') {
            if (/^https?:\/\//i.test(line)) {
                const channel = pending || { name: '', group: '', logo: '' };
                channel.url = line;
                if (!channel.name) channel.name = 'Канал ' + (channels.length + 1);
                channels.push(channel);
            }
            pending = null;
        }
    }
    return channels;
}

function find(id) {
    const lists = store.getIptv();
    for (let i = 0; i < lists.length; i++) {
        if (lists[i].id === String(id)) return lists[i];
    }
    return null;
}

function channels(id) {
    const list = find(id);
    if (!list) return Promise.reject(new Error('Такого списку немає'));
    const cached = cache[list.id];
    if (cached && Date.now() - cached.time < CACHE_MS) return Promise.resolve({ name: list.name, channels: cached.channels });
    return fetch(list.url, { timeout: LOAD_TIMEOUT_MS, size: MAX_PLAYLIST_BYTES }).then(res => {
        if (!res.ok) throw new Error('Сервер відповів помилкою ' + res.status);
        return res.text();
    }).then(text => {
        const parsed = parseM3u(text);
        if (!parsed.length) throw new Error('У цьому файлі немає каналів');
        cache[list.id] = { time: Date.now(), channels: parsed };
        return { name: list.name, channels: parsed };
    });
}

function add(url, name) {
    if (!/^https?:\/\/\S+$/i.test(url || '')) return null;
    return store.addIptv(url, name || url.replace(/^https?:\/\//i, '').split('/')[0]);
}

function remove(id) {
    delete cache[String(id)];
    return store.removeIptv(String(id));
}

module.exports = { parseM3u, channels, add, remove, lists: store.getIptv };
