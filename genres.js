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
    const artist = norm(t.artist).split(/ feat\.|featuring|feat\./)[0];
    return {
      artist,
      album: norm(t.album),
      decade: t.released?.slice(0, 3),
      genre: norm(t.genre),
      song: artist + '|' + norm(t.title.replace(/\s*[(\[][^)\]]*remaster[^)\]]*[)\]]/gi, '')),
    };
  }
  // Greedily balance this page and previously exposed artists, albums and eras.
  function choose(s) {
    const pool = [...s.pool.values()].map(({ track }) => ({ track, ...describe(track) }));
    const used = new Set(),
      counts = new Map(),
      ids = [];
    const keys = ['artist', 'album', 'decade', 'genre'];
    while (ids.length < 10) {
      let best,
        score = Infinity;
      for (const item of pool) {
        if (
          (s.counts.get('artist:' + item.artist) || 0) >= 2 ||
          s.seen.has(item.track.id) ||
          s.songs.has(item.song) ||
          used.has(item.artist) ||
          (item.album && used.has('album:' + item.album))
        )
          continue;
        let cost = 0;
        keys.forEach((k, i) => {
          const key = k + ':' + item[k];
          cost += item[k] ? (counts.get(key) || 0) * 3 + (s.counts.get(key) || 0) * [6, 4, 1, 1][i] : 2;
        });
        if (cost < score) {
          score = cost;
          best = item;
        }
      }
      if (!best) break;
      ids.push(best.track.id);
      s.seen.add(best.track.id);
      s.songs.add(best.song);
      used.add(best.artist);
      if (best.album) used.add('album:' + best.album);
      for (const k of keys)
        if (best[k]) {
          const key = k + ':' + best[k];
          for (const map of [counts, s.counts]) map.set(key, (map.get(key) || 0) + 1);
        }
    }
    for (const [id, { track }] of s.pool)
      if (
        (s.counts.get('artist:' + describe(track).artist) || 0) >= 2 ||
        s.seen.has(id) ||
        s.songs.has(describe(track).song)
      )
        s.pool.delete(id);
    return ids;
  }
  async function next(label, search) {
    const s = session(label);
    for (const [id, row] of s.pool) if (row.expires <= Date.now()) s.pool.delete(id);
    const artists = new Set([...s.pool.values()].map((r) => norm(r.track.artist)));
    if (artists.size < 5 && Date.now() >= s.until) {
      const term = s.terms[s.index];
      const rows = await search(term);
      s.index = (s.index + 1) % s.terms.length;
      if (!s.index) s.until = Date.now() + 60000;
      for (const track of rows)
        if (track.artist && track.title && s.genres.has(norm(track.genre)) && !s.seen.has(track.id))
          s.pool.set(track.id, { track, expires: Date.now() + 60000 });
    }
    const ids = choose(s);
    if (ids.length) s.last = ids;
    return { ids, exhausted: Date.now() < s.until && !s.pool.size };
  }
  return {
    labels: Object.keys(categories),
    next,
    last: (label) => session(label).last,
    retained: () => [...sessions.values()].flatMap((s) => [...s.pool.keys(), ...(s.last || [])]),
  };
})();
if (typeof module !== 'undefined') module.exports = genreExplorer;
