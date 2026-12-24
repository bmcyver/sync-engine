export type SmartMergeTranslations = {
	conflictOursMarkers: string;
	conflictOursMarkersDescription: string;
	conflictTheirsMarkers: string;
	conflictTheirsMarkersDescription: string;
	deletionMarkers: string;
	deletionMarkersDescription: string;
	smartMerge: string;
	start: string;
	end: string;
};

export const ko: SmartMergeTranslations = {
	conflictOursMarkers: '로컬 충돌 표식',
	conflictOursMarkersDescription:
		'병합 충돌에서 로컬 변경 영역의 앞뒤에 표시할 표식을 설정합니다.',
	conflictTheirsMarkers: '원격 충돌 표식',
	conflictTheirsMarkersDescription:
		'병합 충돌에서 원격 변경 영역의 앞뒤에 표시할 표식을 설정합니다.',
	deletionMarkers: '삭제 충돌 표식',
	deletionMarkersDescription:
		'한쪽에서 삭제하고 다른 쪽에서 수정한 영역의 앞뒤에 표시할 표식을 설정합니다.',
	end: '끝',
	smartMerge: '스마트 병합',
	start: '시작',
};
