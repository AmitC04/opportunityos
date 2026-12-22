import { redirect } from 'next/navigation';
import { isPageAuthenticated } from '@/lib/auth';
import Dashboard from '@/components/dashboard';
export const dynamic='force-dynamic';
export default async function Home(){if(!(await isPageAuthenticated()))redirect('/login');return <Dashboard/>;}
