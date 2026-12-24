이 프로젝트는 [Sync Engine](https://github.com/hesprs/sync-engine)의 포크입니다. 외부 모듈 다운로드와 로드 기능을 제거하고 아래 모듈을 하나의 번들로 빌드합니다.

- [S3](./packages/s3/)
- [S3 Attachment Offload](./packages/attachment-offload/)
- [Encryption](./packages/encryption/)
- [Smart Merge](./packages/smart-merge/)

기본 인터페이스 언어는 한국어입니다.

## 브랜치와 개발 문서

- `main`: 외부 모듈 다운로드 로직을 제거하고, 한국어만 번들한 브랜치입니다.
- `upstream`: 최신 upstream 저장용 브랜치입니다.

- [개발 및 업스트림 업데이트 지침](./AGENTS.md)
- [원본과의 차이](./DIFFERENCES.md)
