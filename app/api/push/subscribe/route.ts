import { NextResponse } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { db } from '@/lib/db';
import type { NextRequest } from 'next/server';
export async function POST(request:NextRequest){
 if(!isRequestAuthenticated(request))return NextResponse.json({error:'Unauthorized'},{status:401});
 try{const subscription=await request.json();if(!subscription?.endpoint||!subscription?.keys?.p256dh||!subscription?.keys?.auth)return NextResponse.json({error:'Invalid push subscription.'},{status:400});const {error}=await db().from('push_subscriptions').upsert({endpoint:subscription.endpoint,subscription},{onConflict:'endpoint'});if(error)throw error;return NextResponse.json({ok:true});}
 catch(error){return NextResponse.json({error:String(error)},{status:500});}
}
