'use strict';
function formatTime(value) {
  const t = Math.round(value);
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}
const icons = {
  search: 'M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15 15l6 6',
  heart: 'M12 21L3 12C-2 5 7 0 12 7C17 0 26 5 21 12Z',
  wave: 'M2 10v4M6 6v12M10 2v20M14 8v8M18 5v14M22 10v4',
  folder: 'M3 6Q3 4 5 4H10L13 7H20Q21 7 21 9V18Q21 20 19 20H5Q3 20 3 18Z M3 10H21',
  mix: 'M3 8H8M12 8H21M3 16H13M17 16H21M8 6H12V10H8ZM13 14H17V18H13Z',
  cut: 'M3 5V19M21 5V19M7 10V14M10 7V17M14 9V15M17 11V13',
  song: 'M9 17V5L20 3V15M9 17a3 3 0 1 1-3-3H9M20 15a3 3 0 1 1-3-3H20M9 9L20 7',
  upload: 'M12 16V3M6 9L12 3L18 9M4 15V20H20V15',
  play: 'M7 4L20 12L7 20Z',
  pause: 'M6 5H9V19H6ZM15 5H18V19H15Z',
  stop: 'M6 6H18V18H6Z',
  volume: 'M3 9H7L12 5V19L7 15H3ZM16 9Q19 12 16 15M19 6Q25 12 19 18',
  arrow: 'M4 12H20M14 6L20 12L14 18',
};
function icon(el, name) {
  el.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + icons[name] + '"/></svg>';
}
document.querySelectorAll('[data-icon]').forEach((el) => icon(el, el.dataset.icon));
const tabs = [...document.querySelectorAll('#productionTabs a')];
let lastStudioTab = tabs[0];
function switchPanel() {
  const direct = tabs.find((tab) => tab.hash === location.hash);
  const active = direct || lastStudioTab;
  lastStudioTab = active;
  const space =
    direct || location.hash === '#studio'
      ? 'studio'
      : location.hash === '#favorites'
        ? 'favorites'
        : 'discover';
  if (space !== document.body.dataset.space) {
    if (space !== 'studio') stopAll();
    document.body.dataset.space = space;
    document.querySelector('footer').hidden = space !== 'studio';
    for (const link of document.querySelectorAll('#spaces a')) {
      const selected = link.hash === '#' + space;
      $(link.hash.slice(1)).hidden = !selected;
      link.setAttribute('aria-current', selected ? 'page' : 'false');
    }
    window.dispatchEvent(new CustomEvent('spacechange', { detail: space }));
  }
  tabs.forEach((tab, i) => {
    $(i ? tab.hash.slice(1) : 'library').hidden = tab !== active;
    tab.setAttribute('aria-current', tab === active ? 'page' : 'false');
  });
  document.body.dataset.panel = active.hash.slice(1);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', switchPanel);
document.querySelectorAll('a[href^="#"]').forEach(
  (link) =>
    (link.onclick = (e) => {
      e.preventDefault();
      history.pushState(null, '', link.hash);
      switchPanel();
    }),
);
switchPanel();
function refreshLibrary() {
  const ready = parts.every((p) => p.tracks.length);
  $('required').hidden = ready;
  $('next').hidden = !ready;
  [...$('files').children].forEach((panel, i) => {
    const loaded = !!parts[i].tracks.length;
    panel.classList.toggle('loaded', loaded);
    panel.querySelector('.drop small').textContent = loaded ? '파일 교체' : '클릭하거나 여기에 놓으세요';
  });
  $('songName').textContent = parts.map((p) => p.name.replace(/\.midi?$/i, '')).join(' × ');
}
const onFiles = window.songFilesChanged;
window.songFilesChanged = () => {
  onFiles();
  refreshLibrary();
};
refreshLibrary();
document.querySelectorAll('.drop').forEach((label, i) => {
  const input = label.querySelector('input');
  label.ondragover = (e) => {
    e.preventDefault();
    label.classList.add('over');
  };
  label.ondragleave = () => label.classList.remove('over');
  label.ondrop = (e) => {
    e.preventDefault();
    label.classList.remove('over');
    if (!e.dataTransfer.files.length) return;
    input.files = e.dataTransfer.files;
    input.dispatchEvent(new Event('change'));
  };
  const ctx = label.querySelector('canvas').getContext('2d');
  for (let x = 0; x < 800; x += 8) {
    const phase = x / 800;
    const gain = Math.abs(Math.sin(phase * 10 + i * 2.5) * Math.cos(phase * 5 + i));
    const h = 3 + gain * (42 + 26 * Math.sin(x * 41)) * Math.sin(Math.PI * phase);
    ctx.fillStyle = 'rgba(185,242,116,' + (0.2 + gain * 0.65) + ')';
    ctx.beginPath();
    ctx.roundRect(x, 80 - h, 4, 2 * h, 2);
    ctx.fill();
  }
});
$('balance').oninput = () => {
  const v = +$('balance').value;
  $('balanceValue').textContent = v + ' : ' + (100 - v);
  settingsChanged('rewrite');
};

$('redoClip').onclick = () => {
  priorClip = rewriteResult;
  clipSeed += 6;
  invalidateRewrite();
  $('rewritePlay').click();
};
$('clipSeek').oninput = () => {
  const at = +$('clipSeek').value;
  if (transport?.player !== rewrite || playbackLabel !== '재작곡') $('rewritePlay').click();
  if (transport?.player === rewrite) transport.seek(at);
};
$('clipPause').onclick = () => {
  if (transport?.player === rewrite && playbackLabel === '재작곡') $('toggle').click();
  else $('rewritePlay').click();
};
$('mixVolume').oninput = () => transport?.player.refreshVolume();
$('scrub').oninput = () => {
  if (transport) transport.seek(+$('scrub').value);
  else {
    $('songSeek').value = $('scrub').value;
    $('songSeek').oninput();
  }
};
$('toggle').onclick = () => {
  if (!transport) return $('songPause').click();
  if (transport.player.isSong) $('songPause').click();
  else if (audio.state === 'running') audio.suspend();
  else audio.resume();
};
let lastMode;
function syncDock() {
  const player = transport?.player;
  const pausedSong = !player && $('songPause').textContent === '이어서 재생';
  const playing = !!player && audio?.state === 'running';
  const mode = playing ? 'pause' : 'play';
  if (lastMode !== mode) {
    icon($('toggle').firstElementChild, mode);
    $('toggle').setAttribute('aria-label', playing ? '일시정지' : '재생');
    lastMode = mode;
  }
  $('toggle').disabled = !player && !pausedSong;
  $('scrub').disabled = $('toggle').disabled;
  $('now').textContent = pausedSong
    ? '전체 곡 재작곡'
    : !player
      ? '재생 대기'
      : player === rewrite
        ? playbackLabel === '재작곡'
          ? $('clipName').textContent
          : playbackLabel
        : player === mix
          ? '합쳐 듣기'
          : player.isSong
            ? $('songName').textContent
            : typeof player.title === 'function'
              ? player.title()
              : player.title;
  const pos = pausedSong ? +$('songSeek').value : player?.position || 0;
  const end = pausedSong ? +$('songSeek').max : transport?.to || 0;
  $('scrub').min = transport?.from || 0;
  $('scrub').max = end;
  if (!$('scrub').matches(':active')) $('scrub').value = pos;
  $('elapsed').textContent = formatTime(pos);
  $('endTime').textContent = formatTime(end);
  const clip = player === rewrite && playbackLabel === '재작곡';
  if (clip && !$('clipSeek').matches(':active')) $('clipSeek').value = pos;
  $('clipPause').textContent = clip && playing ? '일시정지' : '재생';
}
setInterval(syncDock, 200);
syncDock();
