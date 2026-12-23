// Pinned demucs@1.0.0 npm tarball. Read only the ONNX entry, never execute package code.
const cacheName = 'room-htdemucs-1.0.0',
  key = new URL('./htdemucs.onnx', location.href).href;
export async function weights(file, allow) {
  const size = 174263526,
    offset = 56320;
  const cache = await self.caches?.open(cacheName).catch(() => null);
  let bytes;
  if (file?.size === size) bytes = await file.arrayBuffer();
  else {
    if (!file && !allow) throw Error('개인·연구용 사용 조건을 확인하거나 모델 파일을 선택하세요.');
    const hit = !file && (await cache?.match(key));
    if (hit) bytes = await hit.arrayBuffer();
    else {
      const r = file
        ? new Response(file)
        : await fetch('https://registry.npmjs.org/demucs/-/demucs-1.0.0.tgz', {
            credentials: 'omit',
            cache: 'no-store',
          }).catch(() => {
            throw Error('모델 다운로드 실패 · 연결을 확인하거나 직접 .tgz 또는 .onnx 파일을 선택하세요.');
          });
      if (!r.ok) throw Error('모델 다운로드 HTTP ' + r.status);
      if (!self.DecompressionStream)
        throw Error('압축 해제를 지원하지 않는 브라우저입니다. .onnx 파일을 직접 선택하세요.');
      const reader = r.body.pipeThrough(new DecompressionStream('gzip')).getReader();
      const output = new Uint8Array(size);
      let pos = 0,
        last = -1;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const a = Math.max(0, offset - pos),
          b = Math.min(value.length, offset + size - pos);
        if (b > a) output.set(value.subarray(a, b), pos + a - offset);
        pos += value.length;
        if (pos > offset + size + 1048576) throw Error('패키지 길이 오류');
        const pct = Math.min(100, Math.floor((100 * pos) / (offset + size)));
        if (pct !== last) postMessage({ download: (last = pct) });
      }
      bytes = output.buffer;
    }
  }
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
  if (hash !== 'da9e5101ee0804d04933974b59d8aae9c862e80e14f2f24e7c74cae76bdbe748') {
    if (!file) await cache?.delete(key);
    throw Error('무결성 검사 실패 · demucs@1.0.0의 htdemucs.onnx를 선택하세요.');
  }
  if (!file && cache && !(await cache.match(key))) await cache.put(key, new Response(bytes)).catch(() => {});
  postMessage({ loading: true });
  return bytes;
}
