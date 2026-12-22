'use strict';
globalThis.moodCore = (() => {
  const tags = globalThis.moodTags;
  const patterns = [
    /낭만|로맨|사랑/,
    /몽환|꿈속|꿈꾸|우주|space|dreamlike/,
    /잔잔|차분|조용|편안|quiet|soft|slow/,
    /웅장|장엄|majestic|movie/,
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
  const supporting = new Set([
    'love',
    'dream pop',
    'ambient',
    'atmospheric',
    'orchestral',
    'symphonic',
    'soundtrack',
    'cinematic',
    'dance',
    'chillout',
    'gothic',
    'dark ambient',
    'space ambient',
  ]);
  const synonyms = {
    몽환적인: ['dream-like'],
    잔잔한: ['relaxed', 'relax'],
    쓸쓸한: ['melancholy', 'melancholic music', 'sadness'],
    신비로운: ['mystical'],
    평화로운: ['tranquil'],
    아련한: ['nostalgia'],
    밝은: ['joyful', 'happiness'],
  };
  const localTags = (group) => tags[group].concat(synonyms[group] || []);
  function tiers(group) {
    return localTags(group).filter((tag) => !supporting.has(tag));
  }
  function parse(text) {
    const negative =
      /(?:너무\s*)?([가-힣]+)지\s*않[가-힣]*|\b(?:not|without|no)\s+(?:too\s+)?([a-z]+(?: pop| rock)?)/gi;
    const excluded = new Set();
    const positive = text.replace(negative, (_, ko, en) => {
      for (const group of interpret(ko || en)) excluded.add(group);
      return ' ';
    });
    return { groups: interpret(positive).filter((group) => !excluded.has(group)), excluded: [...excluded] };
  }
  const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").trim().replace(/\s+/g, ' ');
  const key = (t) => JSON.stringify([norm(t.artist), norm(t.title)]);
  function match(t, rows) {
    return rows.find((x) => x.link && key(x) === key(t));
  }
  const moods = Object.keys(tags).slice(0, 18);
  function rank(lists, groups, seen = new Set(), known = [], previous = [], past = [], excluded = []) {
    const map = new Map(),
      index = new Map(known.filter((t) => t.link).map((t) => [key(t), t]));
    for (const { tag, tracks } of lists)
      tracks.forEach((t) => {
        const fma = t.source === 'FMA' && /^\d+$/.test(t.sourceId ?? t.fmaId) && t.tags?.includes(tag);
        if (!fma && !/^https:\/\/musicbrainz\.org\/recording\/[a-f0-9-]{36}$/i.test(t.url)) return;
        const id = t.id || (fma ? 'fma:' + t.fmaId : t.url);
        if (seen.has(key(t))) return;
        if (seen.has(id)) return;
        if (!map.has(id)) map.set(id, { ...t, id, tags: new Set(), counted: new Set(), strength: 0 });
        const item = map.get(id);
        if (!item.counted.has(tag)) {
          item.counted.add(tag);
          item.tags.add(tag);
          item.strength += Math.log1p(Math.max(0, Number(t.tagCounts?.[tag] ?? t.count) || 0));
        }
        for (const actual of t.tags || []) if (typeof actual === 'string') item.tags.add(actual);
      });
    const pool = [];
    for (const item of map.values()) {
      item.tags = [...item.tags];
      item.hits = groups.filter((g) => localTags(g).some((t) => item.tags.includes(t)));
      if (excluded.some((g) => localTags(g).some((tag) => item.tags.includes(tag)))) continue;
      item.core = item.hits.filter((g) => tiers(g).some((tag) => item.tags.includes(tag))).length;
      const moodsMatched = moods.filter((g) => tiers(g).some((tag) => item.tags.includes(tag)));
      if (item.source === 'FMA' && moodsMatched.length >= 8) continue;
      if (groups.some((g) => moods.includes(g)) && !moodsMatched.some((g) => groups.includes(g))) continue;
      item.relevant = item.tags.filter((tag) => groups.some((g) => localTags(g).includes(tag)));
      item.extraMoods = moodsMatched.filter((g) => !groups.includes(g)).length;
      if (!item.core) continue;
      item.full = item.core === groups.length;
      item.apple = index.get(key(item));
      pool.push(item);
    }
    return select(pool, previous, past);
  }
  function select(pool, previous, past) {
    const counts = new Map(),
      out = [];
    const recentSongs = new Set(past.map((t) => t.id)),
      recentArtists = new Set(past.map((t) => norm(t.artist)));
    const attrs = (t) => [norm(t.artist), t.apple?.album || t.album, t.apple?.genre || t.genre];
    function record(t) {
      attrs(t).forEach((v, i) => {
        if (v) counts.set(i + v, (counts.get(i + v) || 0) + 1);
      });
    }
    previous.forEach(record);
    const recordings = new Set(previous.map(key));
    while (pool.length && out.length < 30) {
      let best = -1,
        max = -Infinity;
      pool.forEach((t, i) => {
        const [artist, album, genre] = attrs(t).map((v, j) => counts.get(j + v) || 0);
        if (artist >= 3 || recordings.has(key(t))) return;
        const score =
          10000 * Number(t.full) +
          500 * t.core +
          100 * t.hits.length -
          (recentSongs.has(t.id) ? 24 : 0) -
          (recentArtists.has(norm(t.artist)) ? 4 : 0) +
          2 * t.relevant.length -
          2 * t.extraMoods +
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
      recordings.add(key(t));
      out.push(t);
    }
    return out;
  }
  return { interpret, rank, key, match, parse, tiers, localTags };
})();
