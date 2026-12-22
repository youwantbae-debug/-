'use strict';
globalThis.moodFormat = (() => {
  const clean = (value) =>
    typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ') : '';
  const variants = new Map([['dream-pop', 'dream pop'], ['chill-out', 'chillout'], ['chill out', 'chillout'], ['café', 'cafe']]);
  const tag = (value) => {
    const name = clean(value).toLowerCase();
    return variants.get(name) || name;
  };
  const mbid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  function problem(file, source, field, expected, value, message = '데이터 형식 불일치') {
    const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
    console.warn('[MIDI Room]', { file, source, field, expected, actual });
    return Error(message + ' · ' + field);
  }
  function normalize(row, source, file, group = '') {
    const fail = (field, expected, value) =>
      problem(file, source, field, expected, value, value == null ? '필수 필드 누락' : '데이터 형식 불일치');
    if (!row || typeof row !== 'object') throw fail('track', 'object', row);
    const fma = source === 'FMA';
    const rawId =
      row.sourceId ??
      (fma ? row.fmaId : clean(row.url).replace(/^https:\/\/musicbrainz\.org\/recording\//, '') || row.id);
    const sourceId = String(rawId ?? '');
    if (!(fma ? /^\d+$/ : mbid).test(sourceId)) throw fail('sourceId', fma ? 'numeric ID' : 'MBID', rawId);
    const title = clean(row.title);
    let artist = clean(row.artist);
    const credits = row['artist-credit'];
    if (!artist && Array.isArray(credits) && credits.every((c) => clean(c?.name) || clean(c?.artist?.name)))
      artist = clean(
        credits
          .map(
            (c) =>
              (clean(c.name) || clean(c.artist.name)) +
              (typeof c.joinphrase === 'string' ? c.joinphrase : ''),
          )
          .join(''),
      );
    if (!title) throw fail('title', 'nonempty string', row.title);
    if (!artist) throw fail('artist', 'nonempty string or artist-credit', row.artist ?? credits);
    if (!Array.isArray(row.tags)) throw fail('tags', 'array', row.tags);
    const names = new Set(),
      counts = Object.create(null);
    for (const entry of row.tags) {
      const name = tag(typeof entry === 'string' ? entry : entry?.name);
      if (!name) {
        problem(file, source, 'tags[]', 'string or tag object', entry);
        continue;
      }
      const count =
        entry?.count ?? row.tagCounts?.[name] ?? (name === group && row.count !== 0 ? row.count : null);
      if (count != null) {
        if (!Number.isInteger(Number(count)) || Number(count) <= 0) continue;
        counts[name] = Math.max(counts[name] || 0, Number(count));
      }
      names.add(name);
    }
    if (!names.size) throw fail('tags', 'valid tag names', row.tags);
    const seconds = row.duration ?? (row.length == null ? null : Number(row.length) / 1000);
    return {
      id: (fma ? 'fma:' : 'mb:') + sourceId,
      source,
      sourceId,
      title,
      artist,
      album: clean(row.album),
      genre: clean(row.genre),
      duration: Number.isFinite(Number(seconds)) && Number(seconds) > 0 ? Number(seconds) : null,
      tags: [...names],
      tagCounts: counts,
      url: fma ? null : 'https://musicbrainz.org/recording/' + sourceId,
      license: clean(row.license) || null,
      apple: null,
    };
  }
  function list(rows, source, file, group) {
    if (!Array.isArray(rows))
      throw problem(
        file,
        source,
        'tracks',
        'array',
        rows,
        source === 'FMA' ? '데이터 형식 불일치' : 'Worker 응답 형식 오류',
      );
    const tracks = [];
    let issue = '';
    rows.forEach((row, i) => {
      try {
        const track = normalize(row, source, file + '#' + i, group);
        if (track.tags.includes(group)) tracks.push(track);
      } catch (e) {
        issue = e.message;
      }
    });
    return { tag: group, tracks, issue };
  }
  return { tag, normalize, list, problem };
})();
