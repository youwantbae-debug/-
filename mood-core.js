'use strict';
globalThis.moodCore = (() => {
  const tags = globalThis.moodTags;
  const patterns = [
    /낭만|로맨|사랑/,
    /몽환|꿈속|꿈꾸|우주|space|dreamlike/,
    /잔잔|차분|조용|편안|quiet|soft|slow/,
    /웅장|장엄|영화|majestic|movie/,
    /쓸쓸|외로|외롭|슬프|슬픈|혼자|lonely|alone/,
    /신나|신난|신남|신나는|exciting|high energy/,
    /신비|우주|space/,
    /감성|감동|moving/,
    /평화|평온/,
    /어두|어둡|어둠/,
    /희망/,
    /긴장|스릴/,
    /강렬|강한/,
    /따뜻|포근/,
    /아련|추억|nostalgia|memories/,
    /밝은|밝고|밝게|bright/,
    /경쾌|발랄/,
    /서사|대서사/,
    /비\s*오|비가\s*내|빗소리|빗속|rainy/,
    /밤|야경/,
    /산책|걷|걸으|walk/,
    /우주/,
    /카페|coffee|café/,
    /피아노/,
    /기타/,
    /어쿠스틱/,
    /재즈/,
    /록|락 음악/,
    /팝/,
    /클래식/,
    /전자 음악/,
    /보컬|노래하는/,
    /연주곡|가사 없/,
  ];
  function interpret(text) {
    const s = text.normalize('NFKC').toLowerCase();
    return Object.keys(tags).filter(
      (key, i) =>
        patterns[i].test(s) || tags[key].some((t) => new RegExp('(^|[^a-z])' + t + '([^a-z]|$)').test(s)),
    );
  }
  const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").trim().replace(/\s+/g, ' ');
  const key = (t) => JSON.stringify([norm(t.artist), norm(t.title)]);
  function match(t, rows) {
    return rows.find((x) => x.link && key(x) === key(t));
  }
  function rank(lists, groups, seen = new Set(), known = [], previous = [], past = []) {
    const map = new Map(),
      index = new Map(known.filter((t) => t.link).map((t) => [key(t), t]));
    for (const { tag, tracks } of lists)
      tracks.forEach((t, i) => {
        if (!/^https:\/\/musicbrainz\.org\/recording\/[a-f0-9-]{36}$/i.test(t.url)) return;
        const id = key(t);
        if (seen.has(id)) return;
        if (!map.has(id)) map.set(id, { ...t, id, tags: new Set(), strength: 0 });
        const item = map.get(id);
        if (!item.tags.has(tag)) {
          item.tags.add(tag);
          item.strength += 1 / (1 + i / 30);
        }
      });
    const pool = [];
    for (const item of map.values()) {
      item.tags = [...item.tags];
      item.hits = groups.filter((g) => tags[g].some((t) => item.tags.includes(t)));
      if (!item.hits.length) continue;
      item.full = item.hits.length === groups.length;
      item.apple = index.get(item.id);
      pool.push(item);
    }
    return select(pool, previous, past);
  }
  function metadata(rows, groups, seen, previous, past) {
    const pool = [],
      added = new Set(seen);
    for (const apple of rows) {
      if (!apple.link || !apple.artist || !apple.title) continue;
      const id = key(apple);
      if (added.has(id)) continue;
      const evidence = [],
        hits = [];
      for (const g of groups) {
        const words = [...tags[g], g];
        for (const [label, value] of [
          ['곡명', apple.title],
          ['앨범', apple.album],
          ['장르', apple.genre],
        ]) {
          if (!value) continue;
          const field = ' ' + norm(value).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
          const word = words.find((w) => field.includes(' ' + w + ' '));
          if (!word) continue;
          hits.push(g);
          evidence.push(label + ' · ' + word);
          break;
        }
      }
      if (!hits.length) continue;
      added.add(id);
      pool.push({
        id,
        title: apple.title,
        artist: apple.artist,
        apple,
        hits,
        evidence,
        tags: [],
        strength: 0,
        full: hits.length === groups.length,
      });
    }
    return select(pool, previous, past);
  }
  function select(pool, previous, past) {
    const counts = new Map(),
      out = [];
    const recentSongs = new Set(past.map((t) => t.id)),
      recentArtists = new Set(past.map((t) => norm(t.artist)));
    const attrs = (t) => [norm(t.artist), t.apple?.album, t.apple?.genre];
    function record(t) {
      attrs(t).forEach((v, i) => {
        if (v) counts.set(i + v, (counts.get(i + v) || 0) + 1);
      });
    }
    previous.forEach(record);
    while (pool.length && out.length < 30) {
      let best = -1,
        max = -Infinity;
      pool.forEach((t, i) => {
        const [artist, album, genre] = attrs(t).map((v, j) => counts.get(j + v) || 0);
        if (artist >= 3) return;
        const score =
          100 * t.hits.length -
          (recentSongs.has(t.id) ? 24 : 0) -
          (recentArtists.has(norm(t.artist)) ? 4 : 0) +
          2 * t.tags.length +
          t.strength +
          Number(!!t.apple) -
          10 * artist -
          3 * album -
          0.25 * genre;
        if (score > max) {
          best = i;
          max = score;
        }
      });
      if (best < 0) break;
      const t = pool.splice(best, 1)[0];
      record(t);
      out.push(t);
    }
    return out;
  }
  return { interpret, rank, key, match, metadata };
})();
