# MIDI Room 음원 분리

PC의 최신 Chromium과 HTTPS 또는 localhost 환경에서 먼저 5초를 시험한다. 분석 → 음원 분석 → 분석 시작 → AI MIDI 변환에서 다중 트랙을 고른다. 개인 및 연구용 사용 조건을 확인하고 동의하면 변환 시작 시 npm에서 demucs@1.0.0 패키지(약 98 MB)를 직접 받는다. 사이트는 가중치를 배포하지 않는다. 브라우저에서 고정된 파일 구간만 풀고 174,263,526바이트 ONNX의 SHA-256을 검사한다. 패키지 코드를 실행하지 않는다. 자동 다운로드한 모델만 Cache Storage에 보관하며 직접 모델 선택 메뉴에서 삭제할 수 있다. 저장 공간이나 브라우저 정책에 따라 재다운로드가 필요할 수 있다.

연결이 차단되면 배포자의 원본 .tgz를 직접 선택한다. 압축 해제가 지원되지 않으면 Node.js가 설치된 Windows에서 빈 폴더를 열고 PowerShell로 실행한다.

```powershell
npm.cmd pack demucs@1.0.0 --ignore-scripts
tar -xf demucs-1.0.0.tgz package/htdemucs.onnx
```

분석 → 음원 분석 → 분석 시작 → AI MIDI 변환 → AI 음원 분리에서 위 파일을 선택한다. Worker가 파일 크기와 SHA-256을 확인한다. 44.1 kHz 스테레오, 7.8초 창, 25% 중첩과 삼각 가중 합산을 사용한다. 완성된 오디오와 최근 6개 채보는 탭 메모리에 있다. 음원을 바꾸면 사라진다. 프로젝트에는 단일 채보 현재 버전과 다중 트랙의 추출본, 보정본, 수정본 및 트랙 설정을 저장한다. 원음과 분리 오디오는 저장하지 않는다. 재사용하려면 개별 WAV를 저장한다. 분리 Worker는 단독 작업 완료 30초 뒤 또는 일괄 채보 직전에 종료한다. 긴 파일은 전체 결과 버퍼가 필요하며 300초는 입력 상한이고 안정 동작을 보장하는 길이가 아니다.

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

## 다중 트랙 검증

저장소 루트에서 아래 순서로 실행한다. 테스트 경로 /tmp는 Linux 기준이다.

```
python tests/multi_fixture.py http://localhost:8550/ htdemucs.onnx
python tests/multi_ui.py http://localhost:8550/ /tmp/multi.wav htdemucs.onnx
python tests/multi_metrics.py
python tests/multi_roundtrip.py http://localhost:8550/
```

TimGM6mb의 합창 음색, 베이스, 피아노, 드럼을 각각 렌더링한다. 실제 가창 데이터가 아니다. SI-SDR은 같은 길이의 기준 신호에 대한 직교 투영 전력과 잔차 전력의 비율이다. A는 혼합 음원 기본 채보, B는 분리 후 동일 설정 채보, C는 그룹별 설정과 보정이다. 음높이가 같고 시작 차이가 50ms 이내인 음표를 한 번씩 매칭한다. 전체 평가는 드럼을 제외한 세 파트를 합산하므로 잘못된 그룹에 들어간 음도 일치할 수 있다. A의 그룹별 수치는 이 테스트의 알려진 음역으로 나눈 보조 지표다. pitch@onset은 시간 후보가 있는 기준음 중 같은 높이를 찾은 비율이다. 드럼은 별도 집계하며 기준 길이 340ms는 샘플의 실제 감쇠 길이를 의미하지 않는다.

실제 청취는 이용 권한이 있는 곡에서 타격이 뚜렷한 부분과 보컬이 겹치는 부분을 각각 선택한다. 같은 재생 위치에서 원음, 분리 믹스, MIDI를 전환한다. Solo로 베이스의 옥타브, 보컬의 음절 누락, 반주로 새어 들어간 음성, 하이햇의 열린 소리와 닫힌 소리를 점검한다. 최초 검출과 수정본을 비교하고 잘못된 타격을 선택해 수정한다. 미분류는 지정 전까지 저장하지 않는다. 드럼은 FFT 기반 추정이며 동시 타격 분해를 지원하지 않는다. 다성 채널의 피치 벤드는 다른 음에도 영향을 주므로 내보내기에서 제외한다.
