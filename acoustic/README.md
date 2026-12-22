# AcousticBrainz 분석 인덱스

[공식 서버 저장소의 분석 자료](https://github.com/metabrainz/acousticbrainz-server/tree/3b92d44b30f8c7bf918acae1cf2a100352943eb4/db/test_data) 중 다음 녹음의 수치와 태그 일부만 추출했다.

- 0dad432b-16cc-4bf0-8961-fd31d124b01b.json 및 같은 이름의 _highlevel.json
- e8afe383-1478-497e-90b1-7885c7f37f6e.json

[AcousticBrainz 데이터 이용 조건](https://github.com/metabrainz/acousticbrainz-server/blob/3b92d44b30f8c7bf918acae1cf2a100352943eb4/webserver/templates/index/index.html)에서 CC0를 확인했다. 서버 코드는 포함하지 않는다. 음원과 iTunes 결과도 저장하지 않는다.

## 데이터 확장

[공식 다운로드 안내](https://github.com/metabrainz/acousticbrainz-server/blob/master/webserver/templates/index/downloads.html)의 sample JSON 또는 low-level JSON 압축을 별도 폴더에 해제한다. rhythm과 tonal 파일만으로는 곡명과 아티스트를 확인할 수 없다. high-level 자료는 동일한 제출 건을 확인한 경우에만 같은 폴더에 대응하는 _highlevel.json으로 둔다.

저장소 루트에서 `node acoustic/build.cjs /path/to/json /tmp/new-index` 실행 후 오류와 중복 수를 검토하고 acoustic 폴더의 생성 JSON만 교체한다. 원본은 게시하지 않는다. BPM 30~300 및 장단조를 모두 확인한 녹음만 채택한다. 중복 MBID는 조성 추정 강도가 높은 분석을 선택한다. 강도는 정확도 확률이 아니다.

한 파일에 최대 200곡, 기준 템포와 하프·더블타임에 가까운 최대 6개 파일을 불러온다. 아티스트와 제목 검색은 별도 64분할 색인에서 시작한다. 서버 API나 비밀키는 필요 없다.
