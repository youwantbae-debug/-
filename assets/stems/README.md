# MIDI Room 음원 분리

PC의 최신 Chromium과 HTTPS 또는 localhost 환경에서 먼저 5초를 시험한다. Node.js가 설치된 Windows에서 빈 폴더를 열고 PowerShell로 실행한다.

```powershell
npm.cmd pack demucs@1.0.0 --ignore-scripts
tar -xf demucs-1.0.0.tgz package/htdemucs.onnx
```

분석 → 음원 분석 → 분석 시작 → AI MIDI 변환 → AI 음원 분리에서 위 파일을 선택한다. Worker가 파일 크기와 SHA-256을 확인한다. 44.1 kHz 스테레오, 7.8초 창, 25% 중첩과 삼각 가중 합산을 사용한다. 완성된 오디오와 최근 6개 채보는 탭 메모리에 있다. 음원을 바꾸면 사라진다. 프로젝트에는 현재 채보만 저장한다. 재사용하려면 개별 WAV를 저장한다. Worker는 완료 30초 뒤 종료한다. 긴 파일은 전체 결과 버퍼가 필요하며 300초는 입력 상한이고 안정 동작을 보장하는 길이가 아니다.

## 의존성과 선택 근거

- [Meta Demucs](https://github.com/facebookresearch/demucs) 및 [demucs-js](https://github.com/bakkot/demucs-js) npm demucs 1.0.0의 apply.js, dsp.js, wav-utils.js와 onnx-htdemucs.js 사용. 마지막 파일의 런타임을 브라우저용 단일 스레드 WASM으로 변경했다. 코드는 MIT. 변환본 제공자는 가중치를 개인 및 연구용으로 한정한다(LICENSE.md). 가중치를 재배포하지 않는다. 6그룹 버전은 피아노 분리 품질에 대한 원 개발자 경고가 있어 사용하지 않는다.
- [ONNX Runtime Web 1.23.2](https://github.com/microsoft/onnxruntime/tree/v1.23.2/js/web) MIT. ORT-LICENSE.txt 및 ThirdPartyNotices.txt 참고. WASM SIMD 사용. FFT와 역변환은 JS로 처리한다. WebGPU는 연산자 지원 및 메모리 검증 전이므로 활성화하지 않았다.
- [MDX-Net](https://github.com/kuielab/mdx-net)은 소스별 모델 조합에 따라 필요한 추론 수가 달라진다. [BS-RoFormer](https://github.com/asriverwang/BS-RoFormer)는 PyTorch와 별도 체크포인트를 사용한다. [Spleeter](https://github.com/deezer/spleeter)는 MIT 코드와 4그룹 TensorFlow 모델이 있으나 브라우저용 변환 검증이 필요하다. 세 대안은 동일 조건의 가중치 사용권, ONNX 호환성, 메모리, 크기, 품질을 검증하지 못했다. 따라서 성능 순위를 매기지 않았다.
- 로컬 Python은 설치와 파일 이동이 필요하지만 GPU 활용에 유리하다. 이번 버전은 별도 서버나 Python 서비스 없이 실행한다. Cloudflare는 음원을 받지 않는다.

## 재현

Playwright Python 및 Chromium으로 저장소 루트에서 정적 서버를 실행한 뒤 아래 테스트를 사용한다. 보컬 입력은 Spotify basic-pitch-ts의 test_data/vocal-da-80bpm.wav. UI 테스트에는 6초 이상 분석 가능한 파일을 사용한다.

```
python tests/stems_bench.py http://localhost:8550/ vocal-da-80bpm.wav htdemucs.onnx
python tests/stems_ui.py http://localhost:8550/ test.mp3 htdemucs.onnx
```

벤치마크는 저음(52 이하)을 베이스, 그 위를 피아노 정답과 대조한다. 원본 혼합물에서 실제 보컬도 피아노 후보에 섞여 오검출로 집계될 수 있다. 따라서 해당 파트를 단독 추출하는 목적의 지표이며 전체 악곡 채보 정확도가 아니다. 동일 음높이와 시작 ±50ms로 일대일 매칭하며 길이는 일치 음의 절대 오차로 별도 보고한다.
