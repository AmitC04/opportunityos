import { NextResponse } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import type { NextRequest } from 'next/server';
export async function GET(request:NextRequest){
 if(!isRequestAuthenticated(request))return NextResponse.json({error:'Unauthorized'},{status:401});
 return NextResponse.json({vapidPublicKey:process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY||null,channels:{webPush:!!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY&&!!process.env.VAPID_PRIVATE_KEY,email:!!process.env.RESEND_API_KEY&&!!process.env.NOTIFICATION_EMAIL_TO&&!!process.env.NOTIFICATION_EMAIL_FROM,telegram:!!process.env.TELEGRAM_BOT_TOKEN&&!!process.env.TELEGRAM_CHAT_ID},updateTime:'08:00 Asia/Kolkata'});
}
