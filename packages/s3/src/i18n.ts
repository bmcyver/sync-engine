import type { S3Translations } from './setting';

export const ko: S3Translations = {
	accessKeyId: '액세스 키 ID',
	accessKeyIdDescription: 'S3 액세스 키 ID를 입력하세요.',
	accessKeyIdPlaceholder: '예: AKIAI...',
	bucket: '버킷 이름',
	bucketDescription: 'S3 버킷 이름을 입력하세요.',
	bucketPlaceholder: 'my-bucket',
	endpoint: '엔드포인트 URL',
	endpointDescription: 'S3 엔드포인트 URL을 입력하세요.',
	endpointPlaceholder: '예: https://s3.ap-northeast-2.amazonaws.com',
	prefix: '키 접두사',
	prefixDescription:
		'보관함을 동기화할 키 접두사를 설정하세요. “/”는 버킷의 루트 폴더를 뜻합니다.',
	prefixPlaceholder: '예: my-vault/',
	proxyUrl: '프록시 URL',
	proxyUrlDescription: '선택 사항인 프록시 URL을 통해 S3 요청을 전송합니다.',
	proxyUrlPlaceholder: '예: https://proxy.example.com',
	region: '리전',
	regionDescription: 'S3 버킷의 리전을 입력하세요.',
	regionPlaceholder: '예: ap-northeast-2',
	s3: 'S3',
	secretAccessKey: '비밀 액세스 키',
	secretAccessKeyDescription: 'Obsidian 키체인에 저장할 S3 비밀 액세스 키를 입력하세요.',
	sessionToken: '세션 토큰',
	sessionTokenDescription:
		'필요한 경우 AWS 세션 토큰을 설정하세요. 토큰은 Obsidian 키체인에 저장됩니다.',
	urlStyle: 'URL 방식',
	urlStyleDescription: () =>
		createFragment((frag) => {
			frag.appendText('S3 서비스의 URL 방식을 선택하세요. 가상 호스트 방식: ');
			frag.createEl('code', { text: 'https://bucket.s3.amazonaws.com' });
			frag.appendText('. 경로 방식: ');
			frag.createEl('code', { text: 'https://s3.amazonaws.com/bucket' });
			frag.appendText('. 일부 S3 호환 서비스는 경로 방식을 요구합니다.');
		}),
	urlStylePath: '경로 방식',
	urlStyleVirtualHosted: '가상 호스트 방식',
};
