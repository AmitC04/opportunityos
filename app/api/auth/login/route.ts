import { NextResponse } from 'next/server';
import { createSessionCookie } from '@/lib/auth';
export async function POST(request:Request){
 try{
  const {password}=await request.json();
  const expected=process.env.APP_ACCESS_PASSWORD;
  if(!expected||!process.env.AUTH_SECRET)return NextResponse.json({error:'Set APP_ACCESS_PASSWORD and AUTH_SECRET in the deployment environment.'},{status:503});
  if(typeof password!=='string'||password!==expected)return NextResponse.json({error:'Incorrect password.'},{status:401});
  const response=NextResponse.json({ok:true});response.cookies.set(createSessionCookie());return response;
 }catch{return NextResponse.json({error:'Unable to sign in.'},{status:400});}
}
