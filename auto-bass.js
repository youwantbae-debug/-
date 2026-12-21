// File starts are independent; all candidate times below are relative to the arrangement.
const trackPolicies = new WeakMap();
const sectionPolicies = new Map();

function refreshBassCandidates(file) {
  const box = $('bassCandidates' + file);
  box.replaceChildren();
  for (const track of parts[file].tracks) {
    if (!track.fourFour || !track.notes.some(n => n.channel !== 9)) continue;
    const label = document.createElement('label'), select = document.createElement('select');
    label.append(track.name + ' ', select);
    for (const [name, value] of [['자동 판별','auto'],['후보에 포함','include'],['제외','exclude']]) {
      select.add(new Option(name, value));
    }
    select.onchange = () => { trackPolicies.set(track, select.value); invalidateRewrite(); };
    box.append(label);
  }
}

function showSectionPolicy() {
  const count = Math.ceil($('rewriteLength').valueAsNumber / 2);
  const input = $('bassSection');
  input.max = Number.isSafeInteger(count) && count > 0 ? count : 1;
  const valid = Number.isInteger(input.valueAsNumber) && input.valueAsNumber >= 1 && input.valueAsNumber <= count;
  const start = (input.valueAsNumber - 1) * 2;
  $('sectionRange').textContent = valid ? (start + 1) + '~' + Math.min(start + 2, $('rewriteLength').valueAsNumber) + '마디' : '범위 안의 구간 번호를 입력하세요.';
  $('sectionSource').disabled = !valid;
  $('sectionSource').value = sectionPolicies.get(start) || 'auto';
}
