// Only the personal edition connects to the separate downloader.
export function radioAccountHelp(field) {
  return `<details class="setup-detail radio-account-help">
    <summary>개인 라디오 · 회원 회차용 쿠키와 로그인 안내</summary>
    <p>공개 편성표와 온센 즐겨찾기 가져오기에는 아래 쿠키가 필요 없어요. 회원 회차를 이용할 때만 해당 사이트에서 본인 계정으로 로그인하고 재생 권한을 확인하세요.</p>
    <p><strong>입력 형식</strong>　<code>이름=값</code> 또는 <code>이름=값; 이름2=값2</code> 형식의 해당 사이트 쿠키만 입력하세요. <code>Cookie:</code> 접두어, 비밀번호, 인증 JSON은 넣지 마세요.</p>
    <p class="cookie-notice">쿠키는 로그인 권한을 담고 있으며 이 PC의 앱 폴더에 평문으로 저장됩니다. 공용 PC에서는 저장하지 말고, 화면 캡처나 문의에 포함하지 마세요.</p>
    <div class="setup-grid">
      ${field('ONSEN_COOKIE','온센 쿠키','<a href="https://www.onsen.ag/" target="_blank" rel="noopener noreferrer">온센 ↗</a> 회원 계정의 <code>_session_id=값</code>을 사용하세요. 즐겨찾기용 임시 로그인은 여기로 이어지지 않아요.')}
      ${field('QLOVER_COOKIE','QloveR 쿠키','<a href="https://qlover.jp/" target="_blank" rel="noopener noreferrer">QloveR ↗</a> 로그인 쿠키를 입력하세요. 회원 인증에 필요한 <code>Auth JSON</code>은 기존 라디오 실행기의 QloveR 탭에서 관리하세요.')}
      ${field('AUDEE_COOKIE','AuDee 쿠키','<a href="https://audee-membership.jp/" target="_blank" rel="noopener noreferrer">AuDee Membership ↗</a> 로그인 쿠키를 입력하세요. 별도 인증이 필요한 회차는 다운로더의 <code>AUDEE_AUTH_JSON</code> 설정도 확인하세요.')}
    </div>
    <p>저장 여부만 표시하며 로그인은 검증하지 않아요. 이 앱에서 실행한 다운로더의 다음 작업부터 적용됩니다. 저장값을 삭제하면 기존 설정을 다시 사용합니다.</p>
    <details><summary>다른 방송처는 어디서 연결하나요?</summary>
      <dl class="service-notes">
        <dt>Culuchera</dt><dd>기존 라디오 실행기의 Culuchera 탭에서 로그인 쿠키와 필요한 경우 <code>tokenkey</code>를 설정하세요.</dd>
        <dt>YouTube</dt><dd>멤버십 계정으로 로그인한 브라우저 또는 본인의 쿠키 파일을 기존 실행기의 YouTube 탭에서 선택하세요.</dd>
        <dt>FANBOX</dt><dd>지원자 게시물은 해당 계정으로 로그인한 뒤 기존 실행기의 YouTube 탭에서 상세 입력의 <code>FANBOXSESSID</code> 설정을 확인하세요.</dd>
        <dt>Radiko</dt><dd>이 앱에는 로그인 입력칸이 없습니다. 원문에서 지역과 청취 기간을 확인하세요.</dd>
      </dl>
    </details>
  </details>`;
}
