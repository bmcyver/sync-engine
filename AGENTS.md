# AGENTS.md

이 저장소의 업스트림은 `./original`입니다.

## 관리 범위

- `packages/` 아래의 `plugin`, `shared`, `s3`, `encryption`, `smart-merge`, `attachment-offload`만 관리합니다.
- `attachment-offload`는 첨부 파일을 S3 원격 저장소에만 보관하는 다운스트림 전용 패키지입니다.
- 테스트 파일, 플러그인의 외부 모듈 획득·로드, Bun, Turbo, unplugin-solid는 제외합니다.

## 코드 원칙

- 관리 범위에서 `packages/attachment-offload`와 개발자가 명시한 변경 사항을 제외한 모든 코드는 업스트림(`./original`)과 1:1로 대응하도록 유지하는 것을 원칙으로 합니다. 예외는 명시된 변경 부분에만 적용하며, 같은 파일의 나머지 코드는 업스트림과 동일하게 유지합니다.
- 모든 모듈을 하나의 번들에 포함합니다. 다른 방식의 로드는 금지합니다.
- i18n은 `en.ts` 대신 `ko.ts`를 사용하고 한국어만 남깁니다.
- `modules.json`을 `packages/plugin/src/bundled-modules.ts`에 반영합니다.
- 의도된 차이는 `DIFFERENCES.md`를 참고합니다.

## 사전 승인

- 새 파일이나 폴더는 개발자가 명시적으로 허가한 경우에만 추가합니다.
- **서드파티 패키지 설치와 외부 패키지 업데이트에는 사용자의 명시적 허가가 필요합니다.**

## 보안

- npm 대신 pnpm을, pip 대신 uv를 사용합니다.
- 보안 제한과 pnpm의 `minimumReleaseAge`를 우회하지 않습니다.
- `.tgz` 업데이트 시 유효한 tarball인지 확인합니다.
- `.tgz` 업데이트나 업스트림 패치 적용 중 악성 코드를 발견하면 즉시 개발자에게 보고합니다.

## 업스트림 업데이트

개발자가 명시적으로 요청한 경우에만 다음 순서로 업데이트합니다.

1. `./original`을 원격 저장소와 동기화하고 패치를 다운스트림에 적용합니다.
2. `packages/attachment-offload`에 회귀가 있으면 개발자에게 보고하고 해당 패키지에서 우선 수정합니다. 불가피한 경우에만 `./original`을 최소한으로 수정합니다.

## 커밋

- 에이전트는 업스트림 업데이트를 완료한 경우에만 `git -c commit.gpgSign=false commit`으로 커밋합니다.
- 제목은 `up(short_commit, tag): <주요 업데이트 내용>` 형식으로 짧게 작성합니다.
- 본문에는 상세 변경 사항을 `*` 글머리 기호로 간략히 정리합니다.
