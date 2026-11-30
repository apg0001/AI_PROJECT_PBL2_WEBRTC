// 카메라, 마이크, 화면 공유 획득 (#15, #62)
// - 폰 카메라와 마이크는 https(보안 출처)에서만 열린다. http면 navigator.mediaDevices가 없다.
// - 화면 공유(getDisplayMedia)는 PC 브라우저만 지원한다. iOS는 지원하지 않는다.

// 화질 프로파일 (docs/05-test-plan.md): A = 고화질, B = 저화질
export const PROFILES = {
  A: { label: '고화질 1080p 30fps', width: 1920, height: 1080, frameRate: 30, maxBitrate: 2_500_000 },
  B: { label: '저화질 480p 15fps', width: 854, height: 480, frameRate: 15, maxBitrate: 500_000 },
};

export function mediaSupport() {
  return {
    secure: window.isSecureContext,
    camera: !!navigator.mediaDevices?.getUserMedia,
    screen: !!navigator.mediaDevices?.getDisplayMedia,
  };
}

export async function getCamera({ facingMode = 'environment', profile = 'B' } = {}) {
  const p = PROFILES[profile] ?? PROFILES.B;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: p.width },
      height: { ideal: p.height },
      frameRate: { ideal: p.frameRate },
    },
    audio: false,
  });
  return stream.getVideoTracks()[0];
}

// 카메라 전환 (팀 통합: C 파트 MediaController의 방식을 가져옴)
// - 폰은 카메라 두 개를 동시에 못 여는 경우가 있어 이전 카메라를 먼저 끈다
// - facingMode를 '정확히'로 요청하고, 무시되면(같은 카메라가 다시 열리면) 다른 카메라를 장치 번호로 연다
// - 전환에 실패하면 이전 카메라를 다시 열어 영상이 끊기지 않게 한다 (err.restored에 되살린 트랙)
export async function flipCamera({ prev, facingMode, profile = 'B' }) {
  const p = PROFILES[profile] ?? PROFILES.B;
  const size = { width: { ideal: p.width }, height: { ideal: p.height }, frameRate: { ideal: p.frameRate } };
  const open = async (video) => (await navigator.mediaDevices.getUserMedia({ video: { ...size, ...video }, audio: false })).getVideoTracks()[0];
  const prevSettings = prev?.getSettings?.() ?? {};
  const prevId = prevSettings.deviceId;
  const prevFacing = prevSettings.facingMode;
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const other = cams.find((d) => d.deviceId && d.deviceId !== prevId);
  prev?.stop();
  try {
    let track;
    try {
      track = await open({ facingMode: { exact: facingMode } });
    } catch {
      if (!other) throw new Error('다른 카메라를 찾지 못했습니다');
      track = await open({ deviceId: { exact: other.deviceId } });
    }
    if (prevId && track.getSettings().deviceId === prevId && other) {
      track.stop();
      track = await open({ deviceId: { exact: other.deviceId } });
    }
    const f = track.getSettings().facingMode;
    return { track, facing: f === 'user' || f === 'environment' ? f : facingMode };
  } catch (err) {
    try {
      err.restored = await open(prevId ? { deviceId: { exact: prevId } } : { facingMode: { ideal: prevFacing ?? 'environment' } });
    } catch {}
    throw err;
  }
}

// 카메라 확대·축소 (팀 통합: C 파트). 지원하는 기기(주로 Android Chrome)에서만 보인다. iOS Safari는 지원하지 않는다
export function zoomInfo(track) {
  const cap = track?.getCapabilities?.().zoom;
  if (!cap || cap.max <= cap.min) return null;
  return { min: cap.min, max: cap.max, step: cap.step || 0.1, value: track.getSettings().zoom ?? cap.min };
}

export async function setZoom(track, value) {
  const z = zoomInfo(track);
  if (!z) return;
  await track.applyConstraints({ advanced: [{ zoom: Math.min(z.max, Math.max(z.min, value)) }] });
}

export async function getMic() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
    video: false,
  });
  return stream.getAudioTracks()[0];
}

export async function getScreen() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 15, max: 30 } },
    audio: false,
  });
  const track = stream.getVideoTracks()[0];
  // 글자와 선이 많은 화면(도면, 매뉴얼)은 선명함을 우선한다
  if ('contentHint' in track) track.contentHint = 'detail';
  return track;
}

// 사용자가 이해할 수 있는 오류 문구
export function mediaErrorText(err) {
  switch (err?.name) {
    case 'NotAllowedError':
      return '권한이 거부되었습니다. 주소창의 권한 설정에서 허용하세요';
    case 'NotFoundError':
      return '장치를 찾지 못했습니다';
    case 'NotReadableError':
      return '다른 앱이 장치를 쓰고 있습니다';
    case 'OverconstrainedError':
      return '요청한 화질을 장치가 지원하지 않습니다';
    default:
      return err?.message ?? String(err);
  }
}
