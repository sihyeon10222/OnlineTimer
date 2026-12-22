// User-facing names and error messages.
import { MAX_NAME } from '../../shared/timer-model.js';

export const siteTitle = 'Online Timer | 웹 타이머';

export const statusNames = { ready: '시작 전', running: '진행 중', paused: '일시정지', waiting: '시작 대기 중', finished: '종료됨' };

export const modeNames = { duration: '타이머', deadline: '종료 시점 타이머', immediate: '스톱워치', scheduled: '예약 스톱워치' };

export const errors = {
    invalidDuration: '1초 이상으로 설정하세요.',
    tooLong: '9,999,999시간까지 설정할 수 있습니다.',
    invalidDate: '날짜와 시간을 확인하세요.',
    futureRequired: '종료 시각은 현재보다 뒤로 설정하세요.',
    conflict: '다른 기기의 변경을 반영했습니다. 다시 조작할 수 있습니다.',
    invalidAction: '현재 상태에서 이 조작을 적용할 수 없습니다.',
    forbidden: '이 링크에는 조작 권한이 없습니다.',
    missingBackend: '실시간 서버가 설정되지 않았습니다.',
    invalidPin: '조작 암호는 숫자 4~12자리로 입력하세요.',
    tooLongName: `이름은 ${MAX_NAME}자까지 쓸 수 있습니다.`,
    rateLimited: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
    blocked: '한 시간에 만들 수 있는 개수(60개)를 넘었습니다. 잠시 후 다시 시도하세요.',
    captchaCancelled: '사람인지 확인해야 만들 수 있습니다.',
    captchaUnavailable: '사람인지 확인하지 못했습니다. 연결을 확인하고 다시 시도하세요.'
};

export function message(error, fallback) {
    const key = error?.data ?? error?.message;
    if (key === 'blocked' && error.retryAt) {
        const time = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' }).format(error.retryAt);
        return `한 시간에 만들 수 있는 개수(60개)를 넘었습니다. ${time} 이후에 다시 만들 수 있습니다.`;
    }
    return errors[key] ?? fallback;
}
