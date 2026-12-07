/**
 * 서버 주소 설정 — 여기 한 곳만 고치면 네 화면 모두에 적용됩니다.
 *
 * API_URL: 구글 앱스 스크립트를 '웹 앱'으로 배포한 뒤 받은 주소 (https://script.google.com/macros/s/..../exec)
 *          비워 두면 '시연 모드'로 동작합니다. 시연 모드는 서버 없이 이 브라우저 안에만 주문이 저장되며,
 *          같은 브라우저의 다른 탭(매대·안내판·관리자)과 연동됩니다.
 */
window.POS_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbxIQewAKJAs-6hHdc_h9DVh16h542DaAM8HRlKaWbR6pn6iawHjBDDIZRaKCy8QPC59/exec',

  // 화면이 서버에 상태를 물어보는 간격 (밀리초)
  POLL_STAFF_MS: 4000,      // 매대·안내판·관리자 태블릿
  POLL_GUEST_MIN_MS: 20000, // 손님 폰: 20~30초 사이에서 기기마다 흩어서
  POLL_GUEST_MAX_MS: 30000,
  GUEST_POLL_LIMIT_MIN: 30  // 손님 폰은 주문 후 30분이 지나면 자동 확인을 멈춤
};
