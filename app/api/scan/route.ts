import { NextResponse } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { runDiscovery } from '@/lib/discovery';
import { runReminders } from '@/lib/reminders';
import type { NextRequest } from 'next/server';
export const maxDuration=60;
export async function POST(request:NextRequest){
 if(!isRequestAuthenticated(request))return NextResponse.json({error:'Unauthorized'},{status:401});
 try{const discovery=await runDiscovery();const reminders=await runReminders();return NextResponse.json({ok:true,discovery,reminders});}
 catch(error){return NextResponse.json({error:String(error)},{status:500});}
}
