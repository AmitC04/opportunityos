import { NextResponse } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { db } from '@/lib/db';
export async function GET(request:import('next/server').NextRequest){
 if(!isRequestAuthenticated(request))return NextResponse.json({error:'Unauthorized'},{status:401});
 try{const {data,error}=await db().from('opportunities').select('*').eq('archived',false).order('application_deadline',{ascending:true,nullsFirst:false}).limit(500);if(error)throw error;return NextResponse.json({opportunities:data||[]});}
 catch(error){return NextResponse.json({error:String(error)},{status:500});}
}
