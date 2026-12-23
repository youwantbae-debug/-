import { weights } from './model-loader.js';
import { ONNXHTDemucs } from './assets/stems/onnx-htdemucs.js';
import { separateTracks } from './assets/stems/apply.js';
let model;
onmessage = async ({ data: { file, channels, allow } }) => {
  try {
    if (!model) {
      const bytes = await weights(file, allow);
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
