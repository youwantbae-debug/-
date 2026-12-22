'use strict';
// Labels are search terms and a local allowlist, never assigned to a track.
const genreExplorer = (() => {
  const categories = {
    팝: ['Pop', 'Dance Pop', 'Indie Pop', 'Pop Rock', 'Britpop', 'Teen Pop'],
    록: [
      'Rock',
      'Alternative Rock',
      'Hard Rock',
      'Classic Rock',
      'Indie Rock',
      'Punk Rock',
      'Rock & Roll',
      'Roots Rock',
    ],
    재즈: [
      'Jazz',
      'Smooth Jazz',
      'Contemporary Jazz',
      'Bebop',
      'Latin Jazz',
      'Big Band',
      'Jazz Fusion',
      'Swing',
      'Vocal Jazz',
    ],
    클래식: [
      'Classical',
      'Chamber Music',
      'Orchestral',
      'Baroque',
      'Opera',
      'Classical Crossover',
      'Early Music',
    ],
    힙합: [
      'Hip-Hop',
      'Rap',
      'Hip-Hop/Rap',
      'Alternative Rap',
      'East Coast Rap',
      'West Coast Rap',
      'Underground Rap',
      'Gangsta Rap',
    ],
    'R&B 및 소울': ['R&B', 'Soul', 'R&B/Soul', 'Neo-Soul', 'Contemporary R&B', 'Motown', 'Funk'],
    '전자 음악': [
      'Electronic',
      'Electronica',
      'House',
      'Techno',
      'Ambient',
      'Trance',
      'Downtempo',
      'Drum & Bass',
      'Dubstep',
    ],
    '인디 및 얼터너티브': [
      'Alternative',
      'Indie Rock',
      'Indie Pop',
      'Alternative Rock',
      'Indie Folk',
      'Grunge',
      'Post-Punk',
      'Shoegaze',
    ],
    메탈: [
      'Metal',
      'Heavy Metal',
      'Death Metal',
      'Black Metal',
      'Thrash Metal',
      'Metalcore',
      'Progressive Metal',
      'Death Metal/Black Metal',
    ],
    포크: ['Folk', 'Contemporary Folk', 'Traditional Folk', 'Indie Folk', 'Folk Rock', 'Folk-Rock'],
    블루스: [
      'Blues',
      'Chicago Blues',
      'Delta Blues',
      'Electric Blues',
      'Acoustic Blues',
      'Contemporary Blues',
      'Country Blues',
    ],
    컨트리: [
      'Country',
      'Contemporary Country',
      'Traditional Country',
      'Bluegrass',
      'Outlaw Country',
      'Americana',
      'Alternative Country',
    ],
    'K-Pop': ['K-Pop', 'Korean Pop', 'K-Pop Hits', 'K-Pop Classics'],
    'J-Pop': ['J-Pop', 'Japanese Pop', 'J-Pop Hits', 'J-Pop Classics'],
    레게: ['Reggae', 'Roots Reggae', 'Dub', 'Dancehall', 'Ska'],
  };
  const norm = (s) =>
    (s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s‐‑–-]+/g, '');
  const sessions = new Map();
  function session(label) {
    if (!sessions.has(label)) {
      const terms = categories[label];
      const genres = new Set(terms.filter((s) => !s.endsWith(' Hits') && !s.endsWith(' Classics')).map(norm));
      sessions.set(label, {
        terms,
        genres,
        index: 0,
        until: 0,
        pool: new Map(),
        seen: new Set(),
        songs: new Set(),
        counts: new Map(),
        last: null,
      });
    }
    return sessions.get(label);
  }
  function describe(t) {
    const artist = t.artistId || norm(t.artist);
    const title = t.title.replace(
      /\s*(?:[-–—]|\(|\[)\s*[^()\[\]]*(?:remaster|reissue|anniversary edition).*$/i,
      '',
    );
    return {
      track: t,
      artist,
      album: norm(t.album),
      decade: t.released?.slice(0, 3),
      genre: norm(t.genre),
      song: artist + '|' + norm(title || t.title),
    };
  }
  // Score a tentative selection before spending a second request. Commit only once.
  function select(s, limit, previous) {
    const pool = [...s.pool.values()].map((r) => r.item);
    const counts = new Map(),
      songs = new Set(),
      selected = [];
    const keys = ['artist', 'album', 'decade', 'genre'];
    function count(item) {
      for (const k of keys)
        if (item[k]) {
          const key = k + ':' + item[k];
          counts.set(key, (counts.get(key) || 0) + 1);
        }
    }
    for (const item of previous) count(item);
    while (selected.length < limit) {
      let best,
        score = Infinity;
      for (const item of pool) {
        if (songs.has(item.song)) continue;
        const n = counts.get('artist:' + item.artist) || 0;
        if (n >= 5) continue;
        let cost = n * 10000;
        for (const k of keys) {
          const key = k + ':' + item[k];
          cost += item[k] ? (counts.get(key) || 0) * (k === 'album' ? 100 : 2) + (s.counts.get(key) || 0) : 3;
        }
        if (cost < score) {
          best = item;
          score = cost;
        }
      }
      if (!best) break;
      songs.add(best.song);
      selected.push(best);
      count(best);
    }
    return selected;
  }
  async function next(label, search, append = false) {
    const s = session(label),
      limit = append ? 30 : 60;
    const previous = append ? s.previous || [] : [];
    for (const [id, row] of s.pool) if (row.expires <= Date.now()) s.pool.delete(id);
    let selected = select(s, limit, previous),
      warning = '';
    const stats = { received: 0, wrongGenre: 0, added: 0 };
    for (let attempt = 0; attempt < 2 && Date.now() >= s.until; attempt++) {
      if (selected.length === limit && new Set(selected.map((x) => x.artist)).size >= limit / 3) break;
      let rows;
      try {
        rows = await search(s.terms[s.index]);
      } catch (e) {
        if (!selected.length) throw e;
        warning = e.message;
        break;
      }
      s.index = (s.index + 1) % s.terms.length;
      if (!s.index) s.until = Date.now() + 60000;
      stats.received += rows.length;
      for (const track of rows) {
        if (!s.genres.has(norm(track.genre))) {
          stats.wrongGenre++;
          continue;
        }
        if (!track.artist || !track.title || s.seen.has(track.id) || s.pool.has(track.id)) continue;
        const item = describe(track);
        if (!s.songs.has(item.song)) s.pool.set(track.id, { item, expires: Date.now() + 60000 });
      }
      selected = select(s, limit, previous);
    }
    for (const item of selected) {
      s.seen.add(item.track.id);
      s.songs.add(item.song);
      for (const k of ['artist', 'album', 'genre', 'decade']) {
        const key = k + ':' + item[k];
        s.counts.set(key, (s.counts.get(key) || 0) + 1);
      }
    }
    for (const [id, row] of s.pool) if (s.songs.has(row.item.song)) s.pool.delete(id);
    const ids = selected.map((x) => x.track.id);
    if (ids.length) {
      s.previous = previous.concat(selected);
      s.last = s.previous.map((x) => x.track.id);
    }
    stats.added = ids.length;
    return { ids, stats, warning, exhausted: Date.now() < s.until };
  }
  // Artist discovery uses real song credits. Rotate terms across genres and languages.
  const terms = [
    'K-Pop',
    'Jazz',
    'Latin',
    'J-Pop',
    'Afrobeats',
    'Indie Rock',
    'Soul',
    '한국',
    'Bossa Nova',
    'Classical',
    'Hip-Hop',
    'Electronic',
    'Folk',
    'Reggae',
    'Country',
    'Blues',
    'Metal',
    '한국 발라드',
    'Bollywood',
    'Cantopop',
    'French Pop',
    'Mandopop',
    ...Object.values(categories).flat(),
  ];
  const rotation = [...new Set(terms)];
  // Shuffle search terms without replacement so adjacent subgenres don't dominate.
  for (let i = rotation.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rotation[i], rotation[j]] = [rotation[j], rotation[i]];
  }
  let cursor = 0,
    until = 0;
  const shown = new Set(),
    names = new Set(),
    supply = new Map();
  async function artists(search) {
    let warning = '';
    for (const [id, x] of supply) if (x.expires <= Date.now() || names.has(x.name)) supply.delete(id);
    for (let i = 0; i < 2 && Date.now() >= until; i++) {
      if (
        new Set([...supply.values()].map((x) => x.name)).size >= 30 &&
        (i > 0 || new Set([...supply.values()].map((x) => x.genre)).size >= 3)
      )
        break;
      const term = rotation[cursor % rotation.length];
      let rows;
      try {
        rows = await search(term);
      } catch (e) {
        if (!supply.size) throw e;
        warning = e.message;
        break;
      }
      cursor++;
      if (cursor % rotation.length === 0) until = Date.now() + 60000;
      for (const track of rows) {
        const id = track.artistId,
          name = norm(track.artist);
        if (!id || !name || shown.has(id) || names.has(name) || supply.has(id)) continue;
        supply.set(id, {
          id,
          name,
          artist: track.artist,
          genre: track.genre,
          decade: track.released?.slice(0, 3),
          expires: Date.now() + 60000,
        });
      }
    }
    const items = [],
      counts = new Map();
    while (items.length < 30) {
      let best,
        min = Infinity;
      for (const x of supply.values()) {
        if (names.has(x.name)) continue;
        const cost = (counts.get(x.genre) || 0) * 2 + (counts.get(x.decade) || 0);
        if (cost < min) {
          best = x;
          min = cost;
        }
      }
      if (!best) break;
      for (const key of [best.genre, best.decade]) counts.set(key, (counts.get(key) || 0) + 1);
      items.push(best);
      shown.add(best.id);
      names.add(best.name);
      supply.delete(best.id);
    }
    return { items, warning };
  }
  return {
    labels: Object.keys(categories),
    artists,
    next,
    last: (label) => session(label).last,
    retained: () => [...sessions.values()].flatMap((s) => [...s.pool.keys(), ...(s.last || [])]),
  };
})();
if (typeof module !== 'undefined') module.exports = genreExplorer;
