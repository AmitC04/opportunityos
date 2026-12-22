import { NextResponse } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { sendNotice } from '@/lib/notify';
import type { NextRequest } from 'next/server';
export async function POST(request:NextRequest){
 if(!isRequestAuthenticated(request))return NextResponse.json({error:'Unauthorized'},{status:401});
 try{const results=await sendNotice({title:'OpportunityOS test notification',body:'Great! Your notification channel is connected. Future verified opportunity updates will arrive here.',url:'/',tag:'opportunityos-test'});const delivered=results.filter(x=>x.ok).map(x=>x.channel);if(!delivered.length)return NextResponse.json({error:'No notification channel accepted the test. Check your environment variables and device subscription.',results},{status:503});return NextResponse.json({ok:true,delivered,results});}
 catch(error){return NextResponse.json({error:String(error)},{status:500});}
}
