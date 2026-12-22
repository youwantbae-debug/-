# MIDI Room · MusicBrainz 추천 Worker

공개 녹음 검색에 별도 API 키가 필요하지 않습니다. 기존 midi-room-itunes Worker는 변경하지 않습니다. 배포 전 비상업적 사용 조건과 태그 데이터의 별도 라이선스, Cloudflare 사용 한도를 확인하세요.

1. ZIP 전체를 압축 해제합니다. mood-format.js, mood-tags.js와 mood-worker 폴더를 나란히 유지하세요.
2. mood-worker 폴더 안에서 파일 탐색기 주소창에 powershell을 입력하고 Enter를 누르세요. Node.js 22 이상을 사용하세요.
3. 아래 명령을 한 줄씩 실행합니다. Cloudflare 로그인 상태라면 첫 줄은 건너뛸 수 있습니다.

```powershell
npx.cmd wrangler@4.176.2 login
npx.cmd wrangler@4.176.2 deploy
node check.mjs
```

예상 배포 주소는 https://midi-room-moods.youwantbae.workers.dev 입니다. 주소가 다르면 node check.mjs 뒤에 실제 HTTPS 주소를 인수로 추가하고 사이트 moods.js의 endpoint도 실제 주소 뒤에 /tags를 붙여 수정합니다. 홈페이지 코드는 별도로 GitHub Pages에 배포해야 합니다.

check.mjs는 ambient 태그 한 개로 검색합니다. status 200, cors가 https://youwantbae-debug.github.io, count 1 이상이면 해당 태그가 확인된 곡을 최대 3개 출력합니다. received는 검색된 녹음 수, count는 반환된 태그로 검증한 수입니다. 주소창 직접 접근은 Origin이 없어 403이 발생할 수 있습니다. 429는 요청 제한 또는 일시적 과부하로 최소 1분 대기하세요. 502는 외부 API 오류입니다. 실제 곡이 없으면 다른 태그의 곡으로 채우지 않습니다.

고정된 GET /tags 요청을 받습니다. IP별 분당 24회 제한을 적용하고, 모든 요청을 동일한 Durable Object로 모읍니다. 객체는 MusicBrainz 요청 시작 간격을 최소 1.1초로 유지하고 다음 요청 가능 시간을 SQLite 저장소에 기록합니다. 동일 요청은 진행 중인 응답을 공유하고 다른 요청이 처리 중이면 429를 반환합니다. 이 버전을 처음 배포하면 Wrangler가 설정에 포함된 SQLite Durable Object 마이그레이션을 적용합니다.

- https://musicbrainz.org/doc/MusicBrainz_API/Search
- https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting
- https://musicbrainz.org/doc/About/Data_License
- https://developers.cloudflare.com/workers/platform/limits/
