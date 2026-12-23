# AcousticBrainz 분석 인덱스

[공식 서버 저장소의 분석 자료](https://github.com/metabrainz/acousticbrainz-server/tree/3b92d44b30f8c7bf918acae1cf2a100352943eb4/db/test_data) 중 다음 녹음의 수치와 태그 일부만 추출했다.

- 0dad432b-16cc-4bf0-8961-fd31d124b01b.json 및 같은 이름의 _highlevel.json
- e8afe383-1478-497e-90b1-7885c7f37f6e.json

[AcousticBrainz 데이터 이용 조건](https://github.com/metabrainz/acousticbrainz-server/blob/3b92d44b30f8c7bf918acae1cf2a100352943eb4/webserver/templates/index/index.html)에서 CC0를 확인했다. 서버 코드는 포함하지 않는다. 음원과 iTunes 결과도 저장하지 않는다.

## 추가한 10,000개 녹음

[MediaEval 분석 자료 사본](https://github.com/MarcSM/music-classification-acousticbrainz/tree/1dbb4a3715a35d1635446da60c596009672ce3c9/Data%20Files)의 AcousticBrainz 수치 CSV(33,870,285바이트)와 high-level 디렉터리(디스크 약 2.1 GiB)를 사용했다. CC0 적용 범위는 AcousticBrainz 공개 데이터다. 외부 TSV 분류, 연구 코드와 음원은 포함하지 않는다. 원본 태그는 제출자가 입력한 정보로 공식 카탈로그와 다를 수 있다.

CSV와 JSON 파일명, recordingid가 같고 길이 차이가 2초 이하인 녹음만 연결한다. 동일한 분석 제출 건임을 보증하지는 않는다. 장르와 크레딧은 첫 태그를 쓰며 분위기는 모델의 긍정 판정만 사용한다. 조성 강도와 스펙트럼 중심값은 CSV에 없어 null이다. 곡명과 아티스트가 빠진 건은 제외한다. 향후에는 MusicBrainz 공개 덤프의 recording.gid와 artist_credit을 오프라인 결합할 수 있다.

## Windows PowerShell에서 추가하기

저장소 루트에서 Git, Python 3.10 이상, Node.js 22 이상을 사용한다. 임시 공간은 최소 5 GiB를 권장한다. 이미 자료가 있다면 복제 단계를 건너뛴다.

```powershell
$repo = Join-Path $env:TEMP 'ab-media'
git clone --depth 1 https://github.com/MarcSM/music-classification-acousticbrainz.git $repo
git -C $repo rev-parse HEAD
$src = Join-Path $repo 'Data Files'
$out = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
py -3 acoustic/extract.py "$src\acousticbrainz-mediaeval2017-train-amplab2019-selected-features-mbid.csv" "$src\acousticbrainz-mediaeval-train-intersection-highlevel" $out --limit 10000
node acoustic/build.cjs $out
node tests/external.cjs
```

위 링크의 커밋과 HEAD를 비교한다. 명령이 실패하면 그 단계에서 중단한다. 두 번째 구축부터는 기존 MBID를 병합하므로 같은 자료를 다시 넣어도 수량이 배로 늘지 않는다. 충돌 시 조성 강도 우선, 동률이면 분위기 자료 유무로 한 기록만 선택한다. 검증 중 잘못된 입력 5건을 거부하는 로그는 의도한 테스트다. 원본과 임시 자료는 저장소 밖에 둔다. --limit 50000 또는 100000으로 늘리더라도 실제 유효 건수와 아티스트별 12개, 아티스트·앨범별 4개, 장르별 목표의 15% 상한에 따라 부족할 수 있다.

[공식 덤프 안내](https://github.com/metabrainz/acousticbrainz-server/blob/3b92d44b30f8c7bf918acae1cf2a100352943eb4/webserver/templates/index/downloads.html)의 low-level JSON도 압축 해제 후 build.cjs에 폴더를 전달할 수 있다. 대응하는 동일 제출의 high-level 파일은 같은 경로에 _highlevel.json 접미사로 둔다. CC0 출처가 확인된 입력만 사용한다.

곡 파일은 BPM 순으로 최대 128곡씩 분할한다. 추천은 원속도와 절반·두 배 속도부터 한 번에 최대 12개 파일을 검사한다. iTunes 매칭은 아티스트 색인 64개 중 하나부터 확인한다. 직접 곡 검색 시에만 search.json 전체를 받는다. 10만 곡에서는 이 색인을 먼저 분할하거나 D1의 서버 측 검색을 검토한다. D1은 전송량을 줄일 수 있지만 별도 Worker와 쿼리 사용량 관리가 필요하다.
