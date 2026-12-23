import { ONNXHTDemucs } from './assets/stems/onnx-htdemucs.js';
import { separateTracks } from './assets/stems/apply.js';
let model;
onmessage = async ({ data: { file, channels } }) => {
  try {
    if (!model) {
      const bytes = await file.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
        x.toString(16).padStart(2, '0'),
      ).join('');
      if (hash !== 'da9e5101ee0804d04933974b59d8aae9c862e80e14f2f24e7c74cae76bdbe748')
        throw Error('demucs@1.0.0의 htdemucs.onnx 파일을 선택하세요.');
      model = await ONNXHTDemucs.init(bytes);
    }
    const tracks = await separateTracks(model, { channelData: channels, sampleRate: 44100 }, (done, total) =>
      postMessage({ done, total }),
    );
    postMessage({ tracks }, [tracks.bass.channelData[0].buffer]);
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
