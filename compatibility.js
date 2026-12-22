'use strict';
(() => {
  const status = $('matchStatus'),
    out = $('matchResults');
  const show = (value) => (Number.isFinite(value) ? Math.round(value * 100) : '자료 부족');
  const add = (parent, tag, text, fn) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (fn) node.onclick = fn;
    parent.append(node);
    return node;
  };
  const preview = makePlayer(
    $('mixVolume'),
    () => {},
    (e) => (status.textContent = e?.message || '시험 연주 완료'),
    () => 0.72,
  );
  preview.reset = () => preview.stop();
  let worker;
  function finish() {
    worker?.terminate();
    worker = null;
    $('matchRun').disabled = false;
    $('matchCancel').hidden = true;
  }
  $('matchCancel').onclick = () => {
    finish();
    status.textContent = '분석을 취소했습니다.';
  };
  function setting(id, value) {
    $(id).value = value;
    $(id).dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function apply(files, r, clip) {
    if (
      (rewriteResult ||
        !$('songResult').hidden ||
        files.some((f, i) => parts[i].original && parts[i].original !== f)) &&
      !confirm(
        '선택한 파일과 설정을 적용하면 현재 생성 결과가 초기화될 수 있습니다. 필요한 프로젝트를 먼저 저장하세요. 계속할까요?',
      )
    )
      return;
    try {
      const parsed = await Promise.all(files.map(async (f) => parseMidi(await f.arrayBuffer())));
      stopAll();
      for (const [i, file] of files.entries())
        if (parts[i].original !== file) await parts[i].openFile(file, parsed[i]);
      const change = r.purpose === 5 ? 75 : 50,
        bass = r.purpose === 3 ? 'strong' : 'auto';
      if (clip) {
        setting('rewriteLength', r.length);
        modes.rewrite.forEach((c, i) => {
          c.restore([r.selected[i].id, r.segments[0].starts[i]]);
          c.render();
        });
        setting('balance', Math.round(100 * r.weight));
        setting('rewriteBpm', r.bpm);
        setting('changeAmount', change);
        $('rewriteBass').value = bass;
        $('manualHarmony').checked = !!r.trial && !!r.key;
        if ($('manualHarmony').checked) $('rewriteChords').value = r.trial.symbols.join(' ');
        settingsChanged('rewrite');
        $('clipConfig').open = true;
      } else {
        setting('songTempo', r.bpm);
        setting('songRatio', Math.round(r.weight * 100));
        setting('songChange', change);
        $('songBass').value = bass;
        $('songKey').value = arrangementEngine.scales.findIndex((k) => k.name === r.key?.name);
        $('songConfig').open = true;
      }
      location.hash = clip ? 'rewritePanel' : 'songPanel';
    } catch (e) {
      status.textContent = e.message;
    }
  }
  function render(r, files, index) {
    const box = add(out, 'article', '');
    const [first] = r.segments;
    add(box, 'h3', index + 1 + '. ' + files[1].name + ' · ' + show(r.score) + '점');
    add(
      box,
      'p',
      '분석 신뢰도 ' +
        show(r.confidence) +
        '/100 · A ' +
        first.starts[0] +
        ' / B ' +
        first.starts[1] +
        '마디부터 ' +
        r.length +
        '마디 · ' +
        r.bpm +
        ' BPM ' +
        (!r.a.bpm && !r.b.bpm ? '(기본값)' : '') +
        ' · ' +
        (r.key?.name || '조성 미확인'),
    );
    const reasons = [],
      warnings = [];
    const [h, , rhythm, t, roles] = r.metrics;
    if (h != null)
      (h > 0.68 ? reasons : warnings).push(
        h > 0.68 ? '이조 후 코드와 선율이 잘 맞습니다.' : '강박의 선율을 상대 코드에 맞춰 조정해 보세요.',
      );
    if (roles > 0.6) reasons.push('서로 다른 악기 역할을 보완합니다.');
    else warnings.push('겹치는 역할은 한쪽을 쉬게 하거나 음역을 나눠 보세요.');
    if (rhythm > 0.7) reasons.push('리듬의 강세와 반복이 잘 맞습니다.');
    if (
      rhythm < 0.55 ||
      r.a.meters.map((m) => m.numerator + '/' + m.denominator).join() !==
        r.b.meters.map((m) => m.numerator + '/' + m.denominator).join()
    )
      warnings.push('박자와 강세를 맞추고 반주를 단순화해 보세요.');
    if (r.half) warnings.push('하프·더블타임 관계를 반영했습니다. 실제 연주 속도를 확인하세요.');
    if (t != null && t < 0.6) warnings.push('템포 차이가 큽니다. 짧은 동기부터 결합해 보세요.');
    if (!r.clip) warnings.push('4/4 또는 트랙 길이 제한으로 전체 곡 설정만 적용할 수 있습니다.');
    add(box, 'p', reasons.concat(warnings).join(' '));
    const row = add(box, 'div', '');
    row.className = 'row';
    if (r.trial) {
      add(row, 'button', '시험 재작곡 듣기', () => {
        stopAll();
        preview.title = '시험 · ' + files[1].name;
        playBars(preview, r.trial.notes, r.bpm, r.length);
      });
      add(row, 'button', '정지', () => preview.stop());
    }
    if (r.clip) add(row, 'button', '구간 설정 적용', () => apply(files, r, true));
    add(row, 'button', '전체 곡 설정 적용', () => apply(files, r, false));
    const d = add(box, 'details', '');
    add(d, 'summary', '분석 근거와 추천 설정');
    const labels = [
      '화성',
      '조성',
      '리듬',
      '템포',
      '악기 보완',
      r.purpose === 5 ? '분위기 대비' : '분위기 추정',
    ];
    add(d, 'p', labels.map((l, i) => l + ' ' + show(r.metrics[i])).join(' · '));
    add(d, 'p', '전체 40% + 추천 구간 60% · 확인 가능한 항목만 계산 · 신뢰도는 자료량과 조성 단서 기준');
    add(
      d,
      'p',
      'A : B = ' +
        Math.round(r.weight * 100) +
        ' : ' +
        Math.round((1 - r.weight) * 100) +
        ' · 권장 이조 ' +
        (r.shift != null ? 'A 0 / B ' + r.shift + '반음' : '판단 보류') +
        ' · 역할과 이조는 엔진이 자동 결정합니다. 전체 곡에는 시작 마디가 적용되지 않습니다.',
    );
    r.roles.forEach((p, i) => {
      if (p)
        add(
          d,
          'div',
          ['멜로디', '반주', '베이스', '드럼·타악기'][i] +
            ' · ' +
            'AB'[p.file] +
            ' ' +
            p.name +
            ' (GM ' +
            p.program +
            ')',
        );
    });
    for (const s of r.segments)
      add(
        d,
        'p',
        'A ' +
          s.starts[0] +
          ' / B ' +
          s.starts[1] +
          '마디 · 화성 ' +
          show(s.metrics[0]) +
          ' · 리듬 ' +
          show(s.metrics[2]) +
          (s.metrics[0] == null
            ? ' · 리듬 위주 비교'
            : s.metrics[0] >= s.metrics[2]
              ? ' · 화성 우세'
              : ' · 리듬 우세') +
          '\n' +
          s.progressions.map((x, i) => 'AB'[i] + '  ' + x.join(' ')).join('\n'),
      );
    if (r.trial) {
      add(
        d,
        'p',
        '사전 ' +
          show(r.initial) +
          '점 · 시험 평가 ' +
          show(r.trial.score) +
          '점 (10% 반영)\n' +
          [
            '화성 분리',
            '음역 분리',
            '선율·코드',
            '베이스·코드',
            '리듬 분리',
            '파트 균형',
            '선율 방향 유지',
            '추적 가능한 선율 음높이 변경률',
          ]
            .map((l, i) => l + ' ' + (r.trial.metrics[i] ?? '자료 부족'))
            .join(' · '),
      );
    } else add(d, 'p', r.issue || '시험 평가는 사전 점수 상위 3곡에만 적용합니다.');
    [r.a, r.b].forEach((f, i) => {
      const more = add(d, 'details', '');
      add(more, 'summary', 'AB'[i] + ' · ' + files[i].name);
      add(
        more,
        'p',
        'MIDI 기록 · ' +
          (f.tempos.map((t) => Math.round(t.bpm)).join(' → ') || '미기록') +
          ' BPM · ' +
          (f.meters.map((m) => m.numerator + '/' + m.denominator).join(' → ') || '박자 미기록') +
          '\n계산 · ' +
          f.bars +
          '마디 · ' +
          formatTime(f.seconds) +
          ' · 추정 ' +
          (f.key?.name || '조성 미확인') +
          ' · 조성 단서 ' +
          show(f.key?.confidence) +
          ' · 코드 변화 ' +
          f.changes +
          '회 · 반복 동기 ' +
          f.motifs +
          '개 · 선율 화음 적합도 ' +
          show(f.fit) +
          (f.phraseLength
            ? '\n선율 ' +
              f.melodyDensity.toFixed(1) +
              '음/마디 · 프레이즈 평균 ' +
              f.phraseLength.toFixed(1) +
              '음'
            : '') +
          (f.nonChord != null ? ' · 비화성음 ' + show(f.nonChord) + '%' : '') +
          '\n구간 추정 · ' +
          f.keys.map(([start, key]) => start + '마디 ' + (key || '–')).join(' / '),
      );
      for (const p of f.parts)
        add(
          more,
          'div',
          p.name +
            ' · GM ' +
            p.program +
            ' · ' +
            p.range.join('–') +
            ' · ' +
            p.density.toFixed(1) +
            '음/마디 · 추정 ' +
            p.role,
        );
    });
  }
  $('matchRun').onclick = () => {
    if (worker) return;
    const base = $('referenceMidi').files[0] || parts[0].original;
    const candidates = Array.from($('candidateMidi').files);
    if (!candidates.length && parts[1].original) candidates.push(parts[1].original);
    if (!base || !candidates.length) {
      status.textContent = '기준과 후보 MIDI를 선택하세요.';
      return;
    }
    preview.stop();
    out.replaceChildren();
    $('matchRun').disabled = true;
    $('matchCancel').hidden = false;
    status.textContent = '기준 MIDI 분석 중…';
    const start = performance.now(),
      purposeName = $('matchPurpose').selectedOptions[0].textContent;
    try {
      worker = new Worker('./compatibility-worker.js');
      worker.onerror = () => {
        finish();
        status.textContent = '분석 모듈을 실행하지 못했습니다.';
      };
      worker.onmessage = ({ data }) => {
        if (data.message) {
          status.textContent = data.message;
          return;
        }
        finish();
        if (data.error) {
          status.textContent = data.error;
          return;
        }
        status.textContent =
          base.name +
          ' 기준 · ' +
          purposeName +
          ' · ' +
          data.results.length +
          '곡 · ' +
          ((performance.now() - start) / 1000).toFixed(2) +
          '초 · MIDI 추정치입니다. ' +
          data.errors.join(' / ');
        data.results.forEach((r, i) => render(r, [base, candidates[r.index]], i));
      };
      worker.postMessage({
        base,
        candidates,
        purpose: $('matchPurpose').selectedIndex,
        size: +$('matchBars').value,
      });
    } catch (e) {
      finish();
      status.textContent = e.message;
    }
  };
})();
