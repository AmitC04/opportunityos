import { NextResponse } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { db } from '@/lib/db';
import type { NextRequest } from 'next/server';
export async function PATCH(request:NextRequest,context:{params:Promise<{id:string}>}){
 if(!isRequestAuthenticated(request))return NextResponse.json({error:'Unauthorized'},{status:401});
 try{const {id}=await context.params;const body=await request.json();if(typeof body.archived!=='boolean')return NextResponse.json({error:'Only the archived flag can be updated.'},{status:400});const {error}=await db().from('opportunities').update({archived:body.archived}).eq('id',id);if(error)throw error;return NextResponse.json({ok:true});}
 catch(error){return NextResponse.json({error:String(error)},{status:500});}
}
