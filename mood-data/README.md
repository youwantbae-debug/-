# MIDI Room FMA 태그 인덱스

출처: Michaël Defferrard, Kirell Benzi, Pierre Vandergheynst, Xavier Bresson, FMA: A Dataset for Music Analysis (2017), https://github.com/mdeff/fma . 메타데이터는 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)에 따라 사용합니다.

제공된 FMA-tags-1.txt의 track.tags를 소문자로 정규화하고 앱에서 사용하는 태그만 추려 태그별 JSON으로 분할했습니다. fmaId는 원본 track_id이며 recorded는 녹음일입니다. 오디오는 포함하지 않습니다. 프로젝트 루트에서 다음 명령으로 별도의 빈 출력 폴더 대신 이 디렉터리의 인덱스와 해당 파일을 갱신합니다.

```sh
node -e "require('./mood-tags');require('./mood-core');require('child_process').execFileSync('python',['mood-data/build.py','FMA-tags-1.txt',...Object.keys(moodTags).flatMap(moodCore.localTags)],{stdio:'inherit'})"
```
