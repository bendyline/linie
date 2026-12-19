const SERVICE = 'https://photos.example.com';
const CLIENT = process.env.PHOTOS_CLIENT_ID;
const SECRET = process.env.PHOTOS_CLIENT_SECRET;
const BACK = 'https://book.example.com/connect/done';

/** Where a member allows us to see their pictures. They come back with a code. */
export function permissionUrl(state) {
  const query = new URLSearchParams({ client_id: CLIENT, redirect_uri: BACK, response_type: 'code', state });
  return `${SERVICE}/oauth/authorize?${query}`;
}

export async function accountFor(code) {
  const answer = await fetch(`${SERVICE}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      ...{ grant_type: 'authorization_code', code, redirect_uri: BACK },
      ...{ client_id: CLIENT, client_secret: SECRET },
    }),
  });
  if (!answer.ok) throw new Error(`The photo service said ${answer.status}`);
  const { account, refresh_token: token } = await answer.json();
  return { account, token };
}
