import type { EncryptionTranslations } from './setting';

export const ko: EncryptionTranslations = {
	considerMigratingRemote: '원격 데이터 마이그레이션 필요',
	considerMigratingRemoteDescription:
		'Sync Engine 변경으로 암호화 키 계산에 쓰이는 요소가 바뀌었습니다. 현재 암호화된 원격 파일은 2027년 4월 17일 이후 최신 버전과 호환되지 않습니다. 그 전에 원격 데이터를 수동으로 마이그레이션하세요.',
	critical: '중요',
	criticalLabelTooltip: '조치 필요',
	detail: '자세히',
	migrationExplanation: () =>
		createFragment((frag) => {
			frag.createEl('p', {
				text: 'Sync Engine의 URL 정규화 기준이 변경되었습니다. URL은 복호화 키 계산에 사용되므로 새 기준으로 전환하면 기존 암호화된 원격 파일을 복호화할 수 없습니다.',
			});
			const p = frag.createEl('p', {
				text: '호환 기간은 2027년 4월 17일 이후 종료됩니다. 그 전까지 암호화 기능을 계속 사용할 수 있지만 ',
			});
			p.createEl('a', {
				attr: { href: 'https://sync.consensia.cc/usage/remote-migration' },
				text: '원격 데이터 마이그레이션',
			});
			p.appendText('을 수행해야 합니다.');
			frag.createEl('p', {
				text: '동기화의 정확성을 위한 변경으로 일부 사용자에게 영향을 줍니다. 이 안내가 표시된다면 해당 변경의 영향을 받는 상태입니다.',
			});
			frag.createEl('p', {
				text: '새 기준으로 전환할 준비가 되었다면 “확인”을 누르세요. 이 작업은 되돌릴 수 없습니다.',
			});
		}),
	pleaseSetPassword: '암호화 비밀번호를 설정하세요!',
	encryption: '암호화',
	encryptionDescription:
		'업로드 전에 파일을 암호화하고 다운로드할 때 복호화합니다. 암호화 비밀번호는 Obsidian 키체인에 저장됩니다.',
	encryptionWarning: ({ enable, backend }) =>
		createFragment((frag) => {
			frag.createEl('p', {
				text: enable
					? '암호화를 활성화하기 전에 다음 사항을 확인하세요.'
					: '암호화를 비활성화하기 전에 다음 사항을 확인하세요.',
			});
			const ol = frag.createEl('ol');
			if (enable) {
				ol.createEl('li', { text: '이후 업로드하는 모든 파일이 암호화됩니다.' });
				ol.createEl('li', {
					text: '암호화 알고리즘은 복호화 키를 서버 식별 정보에 연결하여 보안을 높입니다. 따라서 암호화된 파일을 다른 서버로 옮기면 복호화할 수 없습니다.',
				});
				ol.createEl('li', {
					text: '암호화와 복호화가 제대로 작동하려면 모든 기기에서 같은 백엔드 계정 또는 ID를 사용하고, 동일한 비밀번호로 암호화를 활성화하세요.',
				});
				if (backend !== 'webdav' && backend !== 's3') {
					const li = ol.createEl('li', { text: 'Obsidian 키체인에 있는 기존 ' });
					li.createEl('code', { text: 'sync-engine-*' });
					li.appendText(' 비밀값 대신 새 암호화 비밀번호를 만드세요.');
				}
				ol.createEl('li', { text: '백엔드에서 암호화된 파일을 직접 관리하지 마세요.' });
			} else {
				ol.createEl('li', {
					text: '이후 업로드하는 모든 파일은 암호화되지 않은 평문입니다.',
				});
				ol.createEl('li', { text: '모든 기기에서 암호화가 비활성화되어 있어야 합니다.' });
			}
		}),
};
