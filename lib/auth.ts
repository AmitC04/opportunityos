import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
const COOKIE='opportunityos_session'; const MAX_AGE=60*60*24*30;
function signature(value:string){const secret=process.env.AUTH_SECRET;if(!secret)throw new Error('AUTH_SECRET is not configured.');return createHmac('sha256',secret).update(value).digest('base64url');}
function token(){const expiry=String(Math.floor(Date.now()/1000)+MAX_AGE);return `${expiry}.${signature(expiry)}`;}
function valid(value?:string){if(!value)return false;const [expiry,supplied]=value.split('.');if(!expiry||!supplied||Number(expiry)<Math.floor(Date.now()/1000))return false;const expected=signature(expiry);const a=Buffer.from(supplied);const b=Buffer.from(expected);return a.length===b.length&&timingSafeEqual(a,b);}
export function isRequestAuthenticated(request:NextRequest){return valid(request.cookies.get(COOKIE)?.value);}
export async function isPageAuthenticated(){const store=await cookies();return valid(store.get(COOKIE)?.value);}
export function createSessionCookie(){return {name:COOKIE,value:token(),httpOnly:true as const,secure:process.env.NODE_ENV==='production',sameSite:'lax' as const,path:'/',maxAge:MAX_AGE};}
export const clearSessionCookie={name:COOKIE,value:'',httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax' as const,path:'/',maxAge:0};
