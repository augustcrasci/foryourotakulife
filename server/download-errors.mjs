export function downloadFailure(job) {
  const text = [job.error, job.message, ...(Array.isArray(job.logs) ? job.logs : [])].filter(Boolean).join('\n');
  if (/requested format is not available|challenge solving failed|nsig extraction failed/i.test(text)) return 'YouTube 재생 형식을 가져오지 못했습니다. 수집 환경 설치로 yt-dlp를 최신 버전으로 갱신한 뒤 다시 시도해 주세요.';
  if (/timed?\s*out|timeout|ETIMEDOUT|ECONNRESET/i.test(text)) return '네트워크 응답이 지연돼 다운로드를 완료하지 못했습니다. 다시 받기를 누르면 남은 부분부터 재시도합니다.';
  if (/ENOENT|not recognized|ffmpeg.*not found/i.test(text)) return '다운로드 실행 파일을 찾지 못했습니다. yt-dlp·ffmpeg 설치 경로를 확인해 주세요.';
  if (/record not found|request failed: 404|HTTP Error 404|playback context not found|not marked downloadable/i.test(text)) return '해당 회차의 재생 정보를 찾지 못했어요. 자료를 갱신한 뒤 원문에서 공개 기간과 회원 권한을 확인해 주세요.';
  if (/sign in|login|로그인|회원 권한|회원 본편|cookie|members.only|HTTP Error (401|403)|request failed: (401|403)|invalid_grant/i.test(text)) return '로그인 상태 또는 회원 이용 권한을 확인해 주세요.';
  if (/not found|unavailable|private video|copyright|利用できません|非公開/i.test(text)) return '원본이 비공개이거나 제공이 끝났을 수 있습니다. 원문에서 확인해 주세요.';
  return '저장하지 못한 회차가 있어요. 설정 → 작업 내역에서 상세 상태를 확인해 주세요.';
}
