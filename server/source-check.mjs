import {sourceEnvironment} from './source-settings.mjs';

// Only a fixed provider endpoint can receive the ID. Never echo request or response bodies.
export async function checkMal(config, input, request=fetch) {
  const id = input.value === undefined || input.value === '' ? sourceEnvironment(config,'anime').MAL_CLIENT_ID : input.value;
  const fail = message => ({ok:false,message});
  if(typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(id)) return fail('MyAnimeList에서 발급받은 Client ID를 입력해 주세요.');
  try {
    const response=await request('https://api.myanimelist.net/v2/anime/1?fields=id',{
      headers:{'X-MAL-CLIENT-ID':id,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)
    });
    if([400,401,403].includes(response.status))return fail('인증이 거절됐어요. Client ID와 앱 승인 상태를 확인해 주세요.');
    if(response.status===429)return fail('요청이 많아요. 잠시 후 다시 확인해 주세요.');
    if(response.ok && (await response.json()).id===1)return {ok:true,message:'MyAnimeList 연결을 확인했어요. 애니메이션 갱신을 사용할 수 있습니다.'};
  } catch {}
  return fail('MyAnimeList 응답을 확인할 수 없어요. 네트워크 상태를 확인하고 다시 시도해 주세요.');
}
