import { SignJWT, jwtVerify } from 'jose';

const secret = new TextEncoder().encode(process.env.TOKEN_SECRET);
if (secret.length < 32) throw new Error('TOKEN_SECRET needs at least 32 characters');
const ISSUER = 'https://accounts.example.com';

/** A token that other services accept as proof of who the user is. */
export function issueToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(secret);
}

export async function readToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER, algorithms: ['HS256'] });
    return payload.sub ?? null;
  } catch {
    return null;
  }
}
