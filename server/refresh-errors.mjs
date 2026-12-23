// Only fixed messages reach the UI; raw logs can contain credentials or local paths.
export function refreshFailure(source, text = '') {
  if (/로그인.*만료|ログイン期限|invalid_grant|HTTP 401|request failed: 401/i.test(text)) return { failureCode: 'auth-expired', message: '로그인 정보가 만료되었습니다. 설정 → 서비스 연결 또는 다운로드에서 인증을 갱신해 주세요.' };
  if (/HTTP 404|request failed: 404|fetch failed: 404/.test(text)) return { failureCode: 'source-url', message: '수집 주소에서 404 응답을 받았습니다. 사이트 API 변경 여부를 확인해야 합니다. 기존 자료는 유지됩니다.' };
  if (/구조|형식.*변경|schema changed|다음 방송표 경로/.test(text)) return { failureCode: 'source-format', message: '원본 사이트의 자료 구조를 해석하지 못했습니다. 수집기 업데이트가 필요합니다. 기존 자료는 유지됩니다.' };
  if (/HTTP 429|Too Many Requests|rate.?limit/i.test(text)) return { failureCode: 'rate-limit', message: '원본 사이트의 요청 제한에 걸렸습니다. 잠시 뒤 다시 갱신해 주세요.' };
  if (/fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT|timeout|시간.*초과/i.test(text)) return { failureCode: 'network', message: '원본 사이트에 연결하지 못했거나 응답 시간이 초과됐습니다. 기존 자료는 유지됩니다.' };
  return null;
}
